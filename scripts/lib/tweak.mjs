// Tweak: rewrite one literal in one JSX opening tag — the logic behind the
// viewer's "Apply" (docs/INSPECT-ADAPTERS.md §tweak). Pure: text in, text out.
//
// The rule is "exact literal or refuse". Given where an element was written
// (line and column of its `<`) and an edit, it changes only a value that is
// written out in the code: a `className="…"` string, or a prop like
// `variant="outline"`. A computed value (`className={cn(…)}`, a variable, a
// template with `${…}`), a spread that might carry the prop, a token that
// appears twice, or a position that does not point at the expected tag all
// come back as a refusal with a reason; the viewer then offers a change
// request comment instead. Nothing here guesses.
//
//   edit = { type: "class", remove: string[], add: string[], expect?: string }
//            (`expect`: the class string the page rendered; the code must say exactly that)
//            drop the `remove` tokens from the class string and put the `add`
//            tokens where the first removed one stood (or at the end)
//        | { type: "prop", name: string, from: string | null, to: string }
//            `from` is the value the app renders now (null: the prop is unset)

import { setAt, spanAt } from "./jsonEdit.mjs"

const WS = /\s/

/** Index just past the string, template or comment starting at i, or -1 if i starts none. */
function skipLiteral(text, i) {
  const c = text[i]
  if (c === '"' || c === "'") {
    for (let j = i + 1; j < text.length; j++) {
      if (text[j] === "\\") j++
      else if (text[j] === c) return j + 1
    }
    return text.length
  }
  if (c === "`") {
    for (let j = i + 1; j < text.length; j++) {
      if (text[j] === "\\") j++
      else if (text[j] === "`") return j + 1
      else if (text[j] === "$" && text[j + 1] === "{") j = skipBalanced(text, j + 1) - 1
    }
    return text.length
  }
  if (c === "/" && text[i + 1] === "*") {
    const e = text.indexOf("*/", i + 2)
    return e < 0 ? text.length : e + 2
  }
  if (c === "/" && text[i + 1] === "/") {
    const e = text.indexOf("\n", i)
    return e < 0 ? text.length : e
  }
  return -1
}

/** Index just past the `{…}` that opens at i. */
function skipBalanced(text, i) {
  let depth = 0
  for (let j = i; j < text.length; ) {
    const lit = skipLiteral(text, j)
    if (lit > 0) {
      j = lit
      continue
    }
    if (text[j] === "{") depth++
    else if (text[j] === "}" && --depth === 0) return j + 1
    j++
  }
  return text.length
}

/**
 * Read the opening tag whose `<` is at `at`.
 * @returns {{ name: string, nameEnd: number, attrs: Attr[], spread: boolean, end: number } | { error: string }}
 * Attr: { name, kind: "string" | "expr" | "bare", from, to (the whole attribute), valueFrom, valueTo (the literal's text, no quotes) | null }
 */
export function readTag(text, at) {
  const m = /^<([A-Za-z_$][\w$.:-]*)/.exec(text.slice(at, at + 200))
  if (!m) return { error: "no tag at this position" }
  const name = m[1]
  const nameEnd = at + m[0].length
  let i = nameEnd
  if (text[i] === "<") return { error: "generic components are not rewritten" }
  const attrs = []
  let spread = false
  while (i < text.length) {
    while (i < text.length && WS.test(text[i])) i++
    const lit = text[i] === "/" ? skipLiteral(text, i) : -1
    if (lit > 0) {
      i = lit
      continue
    }
    if (text[i] === ">") return { name, nameEnd, attrs, spread, end: i }
    if (text[i] === "/" && text[i + 1] === ">") return { name, nameEnd, attrs, spread, end: i }
    if (text[i] === "{") {
      spread = true
      i = skipBalanced(text, i)
      continue
    }
    const a = /^[\w$:-]+/.exec(text.slice(i, i + 100))
    if (!a) return { error: "unexpected character in the tag" }
    const attr = { name: a[0], kind: "bare", from: i, to: i + a[0].length, valueFrom: null, valueTo: null }
    i += a[0].length
    let j = i
    while (j < text.length && WS.test(text[j])) j++
    if (text[j] === "=") {
      j++
      while (j < text.length && WS.test(text[j])) j++
      if (text[j] === '"' || text[j] === "'") {
        const e = skipLiteral(text, j)
        Object.assign(attr, { kind: "string", valueFrom: j + 1, valueTo: e - 1, to: e })
      } else if (text[j] === "{") {
        const e = skipBalanced(text, j)
        const inner = text.slice(j + 1, e - 1)
        const lead = inner.length - inner.trimStart().length
        const body = inner.trim()
        const q = body[0]
        const simple = (q === '"' || q === "'" || q === "`") && skipLiteral(body, 0) === body.length && !(q === "`" && body.includes("${"))
        Object.assign(attr, simple ? { kind: "string", valueFrom: j + 1 + lead + 1, valueTo: j + 1 + lead + body.length - 1 } : { kind: "expr" }, { to: e })
      } else return { error: "unsupported attribute value" }
      i = attr.to
    }
    attrs.push(attr)
  }
  return { error: "the tag never closes" }
}

/** Offset of (line, col), both 1-based, or -1. */
export function offsetOf(text, line, col) {
  let off = 0
  for (let l = 1; l < line; l++) {
    const n = text.indexOf("\n", off)
    if (n < 0) return -1
    off = n + 1
  }
  return off + col - 1
}

const refuse = (code, reason) => ({ ok: false, code, reason })

/* ------------------------------------------------ what a request may carry
 * Everything the viewer sends ends up as source code, so nothing is taken on
 * trust: names and tokens have a fixed shape, and after the rewrite the one tag
 * is read again and must differ only where the edit says. */

const MAX_TOKENS = 20
const MAX_TOKEN = 100
/**
 * Characters a person does not see but a program (or a language model) reads: bidi controls, line/paragraph separators,
 * zero-width and joiner characters, invisible operators, BOM, soft hyphen, combining grapheme joiner, Hangul and Khmer
 * fillers, Mongolian selectors, variation selectors, braille blank; and (astral) Unicode tag characters and musical
 * formatting characters. Same set as untrusted.mjs HIDDEN.
 */
const INVISIBLE = new RegExp("[\\u00ad\\u034f\\u061c\\u115f\\u1160\\u17b4\\u17b5\\u180b-\\u180f\\u200b\\u200e\\u200f\\u202a-\\u202e\\u2028\\u2029\\u2060-\\u2064\\u2066-\\u2069\\u2800\\u3164\\ufe00-\\ufe0f\\ufeff\\uffa0]")
const INVISIBLE_ASTRAL = new RegExp("[\\u{E0000}-\\u{E0FFF}\\u{1D173}-\\u{1D17A}]", "u")
/** True when the text has a character from the invisible set. */
export const hasInvisible = (s) => INVISIBLE.test(s) || INVISIBLE_ASTRAL.test(s)
const CONTROL = new RegExp("[\\u0000-\\u001f\\u007f-\\u009f]")
/** A class token or a prop value: no whitespace, quotes, backtick, `$`, backslash, braces or angle brackets (Tailwind's `:[]/%#.!()_,` are fine). */
export const TOKEN = /^[^\s"'`$\\{}<>]+$/
const ATTR_NAME = /^[A-Za-z][\w:-]*$/
/** Attributes that are code or load things (URLs included, e.g. a router's `to`): never written by a tweak. */
const FORBIDDEN_ATTR = /^(on.*|ref|key|dangerouslySetInnerHTML|style|href|src|srcDoc|srcSet|action|formAction|xlinkHref|xlink:href|to|data|poster|ping|background|cite)$/i
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i

const NAMED = { colon: ":", tab: "\t", newline: "\n", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", sol: "/", bsol: "\\", lpar: "(", rpar: ")", period: ".", comma: "," }
/** HTML entities decoded as JSX decodes them in a string attribute (numeric, and the names that matter for a scheme test). */
export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (m, e) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m
    }
    return NAMED[e.toLowerCase()] ?? m
  })
}

export const validToken = (t) => typeof t === "string" && t.length > 0 && t.length <= MAX_TOKEN && TOKEN.test(t) && !CONTROL.test(t) && !hasInvisible(t)
/**
 * A prop value a tweak may write: one token, no `&` (JSX decodes HTML entities in
 * string attributes, so `java&#115;cript:` would become a URL), and not a URL
 * with a scheme, tested again after decoding and dropping control characters
 * and spaces, as a browser would read it.
 */
export const validPropValue = (t) =>
  validToken(t) && !t.includes("&") && !URL_SCHEME.test(t) && !URL_SCHEME.test(decodeEntities(t).replace(/[\u0000-\u0020\u007f-\u009f]/g, ""))
export const validAttrName = (n) => typeof n === "string" && n.length <= 60 && ATTR_NAME.test(n) && !FORBIDDEN_ATTR.test(n)

/** The shape of an edit, nothing about the source. Returns a refusal or null. */
export function checkEdit(edit) {
  if (!edit || typeof edit !== "object" || Array.isArray(edit)) return refuse("unsupported", "no edit given")
  if (edit.type === "class") {
    for (const k of ["remove", "add"]) {
      const list = edit[k]
      if (!Array.isArray(list) || list.length > MAX_TOKENS) return refuse("unsupported", `${k} must be a list of at most ${MAX_TOKENS} class names`)
      if (!list.every(validToken)) return refuse("unsupported", `a class name in ${k} has a character that is not allowed`)
    }
    if (edit.expect != null && (typeof edit.expect !== "string" || edit.expect.length > 2000)) return refuse("unsupported", "expect must be a string")
    return null
  }
  if (edit.type === "prop") {
    if (!validAttrName(edit.name)) return refuse("unsupported", "this property can not be changed from here")
    if (!validPropValue(edit.to)) return refuse("unsupported", "the value has a character that is not allowed")
    if (edit.from != null && (typeof edit.from !== "string" || edit.from.length > 2000)) return refuse("unsupported", "from must be a string")
    return null
  }
  return refuse("unsupported", "unknown edit")
}

/** A value that is safe inside any of the quotings an attribute can have (", ', `, {"…"}). */
const quote = (s) => (typeof s === "string" && !/["'`\n\r\\{}<>]|\$\{/.test(s) ? `"${s}"` : null)

/** Apply a class edit to a literal string; returns the new string, or a refusal. */
export function editClasses(value, remove, add) {
  const tokens = [...value.matchAll(/\S+/g)].map((m) => ({ t: m[0], at: m.index }))
  const rm = new Set(remove)
  const hits = tokens.filter((x) => rm.has(x.t))
  if (new Set(hits.map((h) => h.t)).size !== hits.length) return refuse("ambiguous", `“${hits.find((h, i) => hits.findIndex((o) => o.t === h.t) !== i).t}” appears twice in the class list`)
  const present = new Set(tokens.map((x) => x.t))
  const fresh = add.filter((t) => !present.has(t) || rm.has(t))
  if (hits.length === 0 && fresh.length === 0) return { ok: true, value }
  // Rebuild around the original spacing: first hit becomes the new tokens, other hits vanish with one space.
  let out = ""
  let last = 0
  hits.forEach((h, k) => {
    if (k === 0) {
      out += value.slice(last, h.at) + fresh.join(" ")
      last = h.at + h.t.length
    } else {
      const before = value.slice(last, h.at).replace(/\s+$/, "")
      out += before
      last = h.at + h.t.length
    }
  })
  if (hits.length) {
    out += value.slice(last)
    out = out.replace(/ {2,}/g, " ")
    if (fresh.length === 0) out = out.trim()
    return { ok: true, value: out }
  }
  return { ok: true, value: value.trim() ? `${value.replace(/\s+$/, "")} ${fresh.join(" ")}` : fresh.join(" ") }
}

/**
 * @param {string} text   the file
 * @param {{ line: number, col: number, tag?: string }} at   where the element's `<` is; `tag` (a host element's name) is checked when given
 * @param {{ type: "class", remove: string[], add: string[] } | { type: "prop", name: string, from: string | null, to: string }} edit
 */
export function planTweak(text, at, edit) {
  const bad = checkEdit(edit)
  if (bad) return bad
  const off = offsetOf(text, at.line, at.col)
  if (off < 0 || text[off] !== "<") return refuse("position", "the source moved since this page loaded — reload and select again")
  // A `<` right after a quote is text in a string, not an element.
  if (off > 0 && /["'`]/.test(text[off - 1])) return refuse("position", "that place is inside a string, not an element")
  const tag = readTag(text, off)
  if ("error" in tag) return refuse("position", tag.error)
  if (at.tag && tag.name !== at.tag) return refuse("position", `expected <${at.tag} at that position, found <${tag.name}>`)

  const attrName = edit.type === "class" ? (tag.attrs.some((a) => a.name === "class") && !tag.attrs.some((a) => a.name === "className") ? "class" : "className") : edit.name
  const found = tag.attrs.filter((a) => a.name === attrName)
  if (found.length > 1) return refuse("ambiguous", `${attrName} is written twice on this tag`)
  const attr = found[0]
  const replaceValue = (next) => {
    if (!quote(next)) return refuse("unsupported", "the value contains a double quote")
    return { ok: true, text: text.slice(0, attr.valueFrom) + next + text.slice(attr.valueTo) }
  }
  const insert = (value) => {
    if (tag.spread) return refuse("computed", "a spread on this tag may set it — can’t tell what would win")
    const q = quote(value)
    if (!q) return refuse("unsupported", "the value contains a double quote")
    return { ok: true, text: text.slice(0, tag.nameEnd) + ` ${attrName}=${q}` + text.slice(tag.nameEnd) }
  }

  let result
  if (edit.type === "class") {
    if (!attr) {
      const add = edit.add.filter(Boolean)
      if (!add.length) return refuse("nothing", "nothing to change")
      result = insert(add.join(" "))
    } else if (attr.kind !== "string") return refuse("computed", `${attrName} is computed here, not a plain string`)
    else {
      const value = text.slice(attr.valueFrom, attr.valueTo)
      if (value.includes("\\")) return refuse("unsupported", "the class string has escapes")
      if (edit.expect != null && edit.expect !== value) return refuse("mismatch", "the class string in the code is not what the page rendered")
      const e = editClasses(value, edit.remove, edit.add)
      if (!e.ok) return e
      if (e.value === value) return refuse("nothing", "already as asked")
      result = replaceValue(e.value)
    }
  } else if (edit.type === "prop") {
    if (!attr) {
      if (edit.from != null) return refuse("computed", `${edit.name} is not written on this tag — it comes from a default or a spread`)
      result = insert(edit.to)
    } else if (attr.kind !== "string") return refuse("computed", `${edit.name} is ${attr.kind === "bare" ? "a bare attribute" : "computed"} here, not a plain string`)
    else {
      const value = text.slice(attr.valueFrom, attr.valueTo)
      if (edit.from != null && value !== edit.from) return refuse("mismatch", `the code says “${value}”, the page rendered “${edit.from}”`)
      if (value === edit.to) return refuse("nothing", "already as asked")
      if (/["\\`$]/.test(edit.to)) return refuse("unsupported", "the value has characters that need escaping")
      result = replaceValue(edit.to)
    }
  } else return refuse("unsupported", "unknown edit")

  if (!result.ok) return result
  const verdict = verifyRewrite(text, result.text, off, tag, attr, attrName, edit)
  if (verdict) return verdict
  const lineOf = (t, o) => t.slice(t.lastIndexOf("\n", o - 1) + 1, (t.indexOf("\n", o) + 1 || t.length + 1) - 1)
  const where = attr ? attr.valueFrom ?? attr.from : tag.nameEnd
  const clip = (l) => (l.length > 200 ? l.slice(0, 200) + "…" : l)
  return { ok: true, text: result.text, before: clip(lineOf(text, where).trim()), after: clip(lineOf(result.text, where).trim()), line: text.slice(0, where).split("\n").length }
}

/**
 * Read the one tag again in the new text and check the rewrite did only what
 * was asked: same tag, same attributes byte for byte except the target (one more
 * only for an insert), nothing changed after the tag, and no `{` in the new
 * attribute unless the old one had one. Returns a refusal, or null.
 */
function verifyRewrite(oldText, newText, off, oldTag, oldAttr, attrName, edit) {
  const fail = (why) => refuse("unsafe", `the rewrite did not pass its own check (${why}); nothing written`)
  if (newText.slice(0, off) !== oldText.slice(0, off)) return fail("text before the tag changed")
  const tag = readTag(newText, off)
  if ("error" in tag) return fail("the tag no longer reads")
  if (tag.name !== oldTag.name || tag.spread !== oldTag.spread) return fail("tag name or spread changed")
  if (newText.slice(tag.end) !== oldText.slice(oldTag.end)) return fail("text after the tag changed")
  const insert = !oldAttr
  if (tag.attrs.length !== oldTag.attrs.length + (insert ? 1 : 0)) return fail("attribute count changed")
  const same = (a, b, ta, tb) => ta.slice(a.from, a.to) === tb.slice(b.from, b.to)
  const target = tag.attrs.filter((a) => a.name === attrName)
  if (target.length !== 1 || target[0].kind !== "string") return fail("target attribute is not a plain string")
  const rest = tag.attrs.filter((a) => a !== target[0])
  const oldRest = oldTag.attrs.filter((a) => a !== oldAttr)
  if (rest.length !== oldRest.length || !rest.every((a, i) => a.name === oldRest[i].name && same(a, oldRest[i], newText, oldText))) return fail("another attribute changed")
  const span = newText.slice(target[0].from, target[0].to)
  const had = oldAttr ? oldText.slice(oldAttr.from, oldAttr.to).includes("{") : false
  if (span.includes("{") && !had) return fail("code appeared in the value")
  if (/\$\{/.test(span) && !oldText.slice(oldAttr?.from ?? 0, oldAttr?.to ?? 0).includes("${")) return fail("code appeared in the value")
  const value = newText.slice(target[0].valueFrom, target[0].valueTo)
  if (edit.type === "prop" && value !== edit.to) return fail("value is not what was asked")
  return null
}

/* ======================================================================
 * Copy: the visible text of one element, where it comes from, and the one
 * way it may be edited (docs/INSPECT-ADAPTERS.md, "Editing copy").
 *
 * Three sources, told apart from the code at the element's recorded place and
 * checked against what the page rendered; nothing is guessed:
 *   literal  one static JSX text child, `{"text"}`, or a plain string prop
 *            (placeholder, title, aria-label, alt, label, children)
 *   catalog  `{t("key")}`, any call with one string argument, whose key exists
 *            in the string catalog and whose entry is what the page shows
 *   data     everything else (a variable, a template, text next to an
 *            expression, split by elements, different from the code) with the
 *            reason; the viewer offers a change request instead.
 * A literal is rewritten by planCopy (a new action, apart from class/prop); a
 * catalog entry by planCatalog. Both accept plain text only.
 * ==================================================================== */

export const COPY_FIELDS = ["children", "placeholder", "title", "aria-label", "alt", "label"]
const MAX_COPY = 300
const MAX_DEPTH = 60
const BLOCKED_KEYS = new Set(["__proto__", "constructor", "prototype"])

/**
 * Plain text a copy edit may write, or the reason it may not (null: fine). No
 * braces, angle brackets, backticks, control or invisible characters; no
 * newline unless `allowNewline` (a catalog entry that already has one); at most
 * 300 characters; not empty; no lone surrogates.
 */
export function copyTextProblem(s, { allowNewline = false } = {}) {
  if (typeof s !== "string") return "the text must be a string"
  if (s.trim() === "") return "the text is empty"
  if (s.length > MAX_COPY) return `the text is longer than ${MAX_COPY} characters`
  if (/[{}<>`]/.test(s)) return "the text has a character that is code in a file: { } < > or a backtick"
  if (s.includes("${")) return "the text has ${"
  if (hasInvisible(s)) return "the text has an invisible or direction-changing character"
  const body = allowNewline ? s.replace(/\r?\n/g, "") : s
  if (CONTROL.test(body)) return allowNewline ? "the text has a control character" : "the text has a line break, a tab or another control character"
  if (/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s)) return "the text has a broken character"
  return null
}

const norm = (s) => String(s).replace(/\s+/g, " ").trim()
const STRICT_NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" }
/** Entities as JSX decodes them: with the semicolon only. */
const decodeJsx = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m
    }
    return STRICT_NAMED[e.toLowerCase()] ?? m
  })
/** The text a JSXText node renders: lines trimmed and joined by one space, entities decoded. */
function jsxTextValue(raw) {
  const lines = raw.split(/\r\n|\n|\r/)
  const parts = []
  lines.forEach((l, i) => {
    let s = l.replace(/\t/g, " ")
    if (i > 0) s = s.replace(/^ +/, "")
    if (i < lines.length - 1) s = s.replace(/ +$/, "")
    if (s) parts.push(s)
  })
  return decodeJsx(parts.join(" "))
}

class Bail extends Error {}

/** Children of an element whose open tag ends before `start`, up to its closing tag. Throws Bail when the markup is not what this reads. */
function parseChildren(text, start, closeName, depth) {
  if (depth > MAX_DEPTH) throw new Bail("the elements are nested too deeply to read")
  const out = []
  let i = start
  let textFrom = start
  const flush = (to) => {
    if (to > textFrom) out.push({ kind: "text", from: textFrom, to })
  }
  while (i < text.length) {
    const ch = text[i]
    if (ch === "{") {
      flush(i)
      const e = skipBalanced(text, i)
      if (text[e - 1] !== "}" || e <= i + 1) throw new Bail("an expression never closes")
      out.push({ kind: "expr", from: i, to: e })
      i = textFrom = e
    } else if (ch === "<") {
      flush(i)
      if (text[i + 1] === "/") {
        const m = /^<\/\s*([A-Za-z_$][\w$.:-]*)?\s*>/.exec(text.slice(i, i + 200))
        if (!m || (m[1] ?? "") !== closeName) throw new Bail("the element does not close where expected")
        return { children: out, end: i + m[0].length }
      }
      const e = skipElement(text, i, depth + 1)
      out.push({ kind: "element", from: i, to: e })
      i = textFrom = e
    } else i++
  }
  throw new Bail("the element never closes")
}
function skipElement(text, i, depth) {
  if (text.startsWith("<>", i)) return parseChildren(text, i + 2, "", depth).end
  const tag = readTag(text, i)
  if ("error" in tag) throw new Bail(tag.error)
  if (text[tag.end] === "/") return tag.end + 2
  return parseChildren(text, tag.end + 1, tag.name, depth).end
}

/** Only whitespace and block comments (a linear scan: a regex for this backtracks exponentially on many `/**\/`). */
function commentOnly(s) {
  let i = 0
  for (;;) {
    while (i < s.length && /\s/.test(s[i])) i++
    if (i >= s.length) return true
    if (!s.startsWith("/*", i)) return false
    const end = s.indexOf("*/", i + 2)
    if (end < 0) return false
    i = end + 2
  }
}
const STR_LIT = /^(?:"([^"\\\n]*)"|'([^'\\\n]*)')$/
const CALL_ONE_STRING = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\s*\(\s*(?:"([^"\\\n]*)"|'([^'\\\n]*)')\s*\)$/

/** What an expression's code (between its braces) is. */
function readExpr(inner) {
  const body = inner.trim()
  if (commentOnly(inner)) return { type: "comment" }
  const s = STR_LIT.exec(body)
  if (s) return { type: "string", value: s[1] ?? s[2], offset: inner.indexOf(body) + 1, length: body.length - 2 }
  const c = CALL_ONE_STRING.exec(body)
  if (c) return { type: "call", key: c[1] ?? c[2] }
  if (body[0] === "`") return { type: "other", why: "a template" }
  return { type: "other", why: "a variable or expression" }
}

const posOf = (text, off) => ({ line: text.slice(0, off).split("\n").length, col: off - (text.lastIndexOf("\n", off - 1) + 1) + 1 })

const NOT_WRITTEN_PROP = (spread) => `not written on this tag: ${spread ? "a spread, " : ""}a default or the component supplies it`

/**
 * Read one field of the element whose `<` is at `off`.
 * @returns {{ kind: "literal", text: string, form: string, from: number, to: number, children?: object[] }
 *          | { kind: "call", key: string } | { kind: "data", reason: string }}
 *   (spans are the editable bytes: the text node without its surrounding whitespace, or the inside of the quotes)
 */
function readField(text, off, tag, field) {
  const attrs = tag.attrs.filter((a) => a.name === field)
  if (field !== "children" || attrs.length) {
    if (attrs.length > 1) return { kind: "data", reason: `${field} is written twice on this tag` }
    const a = attrs[0]
    if (!a) return { kind: "data", reason: NOT_WRITTEN_PROP(tag.spread) }
    if (a.kind === "bare") return { kind: "data", reason: `${field} is a bare attribute here, not text` }
    if (a.kind === "string") {
      const isExpr = text[a.to - 1] === "}"
      const raw = text.slice(a.valueFrom, a.valueTo)
      if (isExpr && raw.includes("\\")) return { kind: "data", reason: "the string in the code has escapes" }
      return { kind: "literal", text: isExpr ? raw : decodeJsx(raw), form: isExpr ? "str-expr" : "jsx-attr", from: a.valueFrom, to: a.valueTo, quote: text[a.valueFrom - 1] }
    }
    const open = text.indexOf("{", a.from + field.length)
    const e = readExpr(text.slice(open + 1, a.to - 1))
    return e.type === "call" ? { kind: "call", key: e.key } : { kind: "data", reason: e.why ?? "a variable or expression" }
  }
  if (text[tag.end] === "/") return { kind: "data", reason: "not written on this element: it has no content in the code" }
  const { children } = parseChildren(text, tag.end + 1, tag.name, 0)
  const texts = children.filter((c) => c.kind === "text" && text.slice(c.from, c.to).trim() !== "")
  const exprs = children.filter((c) => c.kind === "expr").map((c) => ({ c, e: readExpr(text.slice(c.from + 1, c.to - 1)) })).filter((x) => x.e.type !== "comment")
  if (texts.length === 0 && exprs.length === 0) return { kind: "data", reason: "not written on this element: the text comes from a component inside it, a default or a spread" }
  if (exprs.length > 1) return { kind: "data", reason: "several expressions make up the text" }
  if (exprs.length === 1 && texts.length > 0) return { kind: "data", reason: "text next to an expression: only part of it is written here" }
  if (texts.length > 1) return { kind: "data", reason: "the text is split into pieces by other elements" }
  if (exprs.length === 1) {
    const { c, e } = exprs[0]
    if (e.type === "call") return { kind: "call", key: e.key }
    if (e.type === "string") {
      const from = c.from + 1 + e.offset
      return { kind: "literal", text: e.value, form: "str-expr", from, to: from + e.length, quote: text[from - 1], children }
    }
    return { kind: "data", reason: e.why }
  }
  const t = texts[0]
  const raw = text.slice(t.from, t.to)
  const lead = raw.length - raw.trimStart().length
  const from = t.from + lead
  return { kind: "literal", text: jsxTextValue(raw.trim()), form: "jsx-text", from, to: t.from + raw.trimEnd().length, children }
}

/** The key's entry in a locale's table: only an own string, never an inherited or reserved one. */
const entry = (catalog, locale, key) => {
  const table = catalog && Object.hasOwn(catalog, locale) ? catalog[locale] : null
  if (!table || typeof table !== "object" || Array.isArray(table) || BLOCKED_KEYS.has(key) || !Object.hasOwn(table, key)) return null
  return typeof table[key] === "string" ? table[key] : null
}

/** A `t("key")` the catalog can account for: the key exists and its entry is what the page shows. */
function resolveCatalogCall(catalog, key, rendered, locale) {
  if (!catalog || typeof catalog !== "object" || Array.isArray(catalog)) return { kind: "data", reason: "a catalog call, but this workspace has no string catalog to check it against" }
  const locales = Object.keys(catalog).filter((l) => catalog[l] && typeof catalog[l] === "object" && !Array.isArray(catalog[l]) && !BLOCKED_KEYS.has(l))
  if (!locales.some((l) => entry(catalog, l, key) != null)) return { kind: "data", reason: "that key is not in the catalog" }
  const shown = norm(rendered)
  let use = locale && locales.includes(locale) ? [locale] : locales.filter((l) => entry(catalog, l, key) != null && norm(entry(catalog, l, key)) === shown)
  if (use.length > 1) return { kind: "data", reason: "more than one locale has this text, so the locale on screen can’t be told" }
  if (use.length === 0) return { kind: "data", reason: "what the page shows differs from the catalog entry (a filled-in value, a fallback or a transform)" }
  const value = entry(catalog, use[0], key)
  if (value == null) return { kind: "data", reason: "that key is missing in the locale on screen; the page falls back to another locale" }
  if (norm(value) !== shown) return { kind: "data", reason: "what the page shows differs from the catalog entry (a filled-in value, a fallback or a transform)" }
  return { kind: "catalog", key, locale: use[0], text: value }
}

/** Find and read the tag a copy request points at; same checks as planTweak's. */
function openTag(text, at) {
  const off = offsetOf(text, at.line, at.col)
  if (off < 0 || text[off] !== "<") return refuse("position", "the source moved since this page loaded — reload and select again")
  if (off > 0 && /["'`]/.test(text[off - 1])) return refuse("position", "that place is inside a string, not an element")
  const tag = readTag(text, off)
  if ("error" in tag) return refuse("position", tag.error)
  if (at.tag && tag.name !== at.tag) return refuse("position", `expected <${at.tag} at that position, found <${tag.name}>`)
  return { ok: true, off, tag }
}

/**
 * Where the text of one field of an element comes from. Read-only.
 * @param {string} text   the file
 * @param {{ line: number, col: number, tag?: string }} at   where the element's `<` is
 * @param {{ field: string, rendered: string, catalog?: object | null, locale?: string }} q
 *   `rendered`: the text the page shows for that field; `catalog`: the parsed string catalog ({ locale: { key: text } }); `locale`: the one on screen
 * @returns {{ ok: true, kind: "literal", field, text, line, col } | { ok: true, kind: "catalog", field, key, locale, text } | { ok: true, kind: "data", field, reason } | { ok: false, code, reason }}
 */
export function classifyCopy(text, at, q) {
  if (!q || !COPY_FIELDS.includes(q.field)) return refuse("unsupported", "this field can not be read from here")
  const open = openTag(text, at)
  if (!open.ok) return open
  let r
  try {
    r = readField(text, open.off, open.tag, q.field)
  } catch (e) {
    if (e instanceof Bail) return refuse("position", e.message)
    throw e
  }
  const field = q.field
  const rendered = typeof q.rendered === "string" ? q.rendered : ""
  if (r.kind === "call") return { ok: true, field, ...resolveCatalogCall(q.catalog ?? null, r.key, rendered, q.locale) }
  if (r.kind === "data") return { ok: true, kind: "data", field, reason: r.reason }
  if (norm(r.text) !== norm(rendered)) return { ok: true, kind: "data", field, reason: "what the page shows differs from the text in the code (it is computed, or the source changed)" }
  return { ok: true, kind: "literal", field, text: r.text, ...posOf(text, r.from) }
}

/** The text as it is written in a given place, or null when that place can't hold it. */
function escapeFor(form, s) {
  if (form === "jsx-text" || form === "jsx-attr") return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&apos;")
  return /[\\"'`\n\r]/.test(s) ? null : s
}

/**
 * Rewrite the one literal an element's text field is written as.
 * @param {string} text
 * @param {{ line: number, col: number, tag?: string }} at
 * @param {{ type: "text", field: string, from: string, to: string }} edit  `from`: what the page shows now
 */
export function planCopy(text, at, edit) {
  if (!edit || edit.type !== "text" || !COPY_FIELDS.includes(edit.field)) return refuse("unsupported", "this text can not be changed from here")
  if (typeof edit.from !== "string" || edit.from.length > 2000) return refuse("unsupported", "from must be a string")
  const bad = copyTextProblem(edit.to)
  if (bad) return refuse("unsupported", bad)
  const to = edit.to.trim()
  const open = openTag(text, at)
  if (!open.ok) return open
  let r
  try {
    r = readField(text, open.off, open.tag, edit.field)
  } catch (e) {
    if (e instanceof Bail) return refuse("position", e.message)
    throw e
  }
  if (r.kind === "call") return refuse("catalog", `this text comes from the string catalog (${r.key}): change it there`)
  if (r.kind === "data") return refuse("computed", r.reason)
  if (norm(r.text) !== norm(edit.from)) return refuse("mismatch", "the text in the code is not what the page shows — reload and select again")
  if (r.text === to) return refuse("nothing", "already as asked")
  const written = escapeFor(r.form, to)
  if (written === null) return refuse("unsupported", "this text is written as a code string here, and the new text has a quote, a backslash or a line break")
  const next = text.slice(0, r.from) + written + text.slice(r.to)
  // Check the rewrite: only that span changed, and the element reads again with the same shape and the new text.
  const fail = (why) => refuse("unsafe", `the rewrite did not pass its own check (${why}); nothing written`)
  if (next.slice(0, r.from) !== text.slice(0, r.from) || next.slice(r.from + written.length) !== text.slice(r.to)) return fail("more than the text changed")
  const tag = readTag(next, open.off)
  if ("error" in tag || tag.name !== open.tag.name || tag.spread !== open.tag.spread || tag.attrs.length !== open.tag.attrs.length) return fail("the tag changed")
  let again
  try {
    again = readField(next, open.off, tag, edit.field)
  } catch (e) {
    if (e instanceof Bail) return fail("the element no longer reads")
    throw e
  }
  if (again.kind !== "literal" || again.text !== to) return fail("the text is not what was asked")
  if (r.children && (!again.children || again.children.length !== r.children.length || again.children.some((c, i) => c.kind !== r.children[i].kind))) return fail("the children changed")
  const lineOf = (t, o) => t.slice(t.lastIndexOf("\n", o - 1) + 1, (t.indexOf("\n", o) + 1 || t.length + 1) - 1)
  const clip = (l) => (l.length > 200 ? l.slice(0, 200) + "…" : l)
  return { ok: true, text: next, before: clip(lineOf(text, r.from).trim()), after: clip(lineOf(next, r.from).trim()), line: posOf(text, r.from).line }
}

/**
 * Change one entry of the string catalog text ({ "<locale>": { "<key>": "text" } }).
 * Only a key that exists in that locale as a plain string, only to plain text
 * (copyTextProblem), and the file is read again afterwards: nothing else may differ.
 * @param {string} text   the catalog file
 * @param {{ type: "catalog", key: string, locale: string, from: string, to: string }} edit   `from`: the entry as it is now
 */
export function planCatalog(text, edit) {
  if (!edit || edit.type !== "catalog") return refuse("unsupported", "unknown edit")
  const { key, locale, from, to } = edit
  const name = (s) => typeof s === "string" && s.length > 0 && s.length <= 200 && !BLOCKED_KEYS.has(s) && !CONTROL.test(s) && !hasInvisible(s)
  if (!name(key) || !name(locale)) return refuse("key", "that catalog key or locale can not be edited from here")
  if (typeof from !== "string") return refuse("unsupported", "from must be a string")
  const bad = copyTextProblem(to, { allowNewline: from.includes("\n") })
  if (bad) return refuse("unsupported", bad)
  let catalog
  try {
    catalog = JSON.parse(text)
  } catch {
    return refuse("unsupported", "the catalog is not valid JSON")
  }
  if (!catalog || typeof catalog !== "object" || Array.isArray(catalog)) return refuse("unsupported", "the catalog is not { locale: { key: text } }")
  const current = entry(catalog, locale, key)
  if (current == null) return refuse("key", "that key is not a text entry in this locale of the catalog")
  if (current !== from) return refuse("mismatch", "the catalog entry is not what the page showed — reload and select again")
  if (current === to) return refuse("nothing", "already as asked")
  let next
  try {
    next = setAt(text, [locale, key], to)
  } catch (e) {
    return refuse("unsafe", `the catalog could not be rewritten (${e.message}); nothing written`)
  }
  // Only that one value may differ.
  const fail = (why) => refuse("unsafe", `the rewrite did not pass its own check (${why}); nothing written`)
  let after
  try {
    after = JSON.parse(next)
  } catch {
    return fail("the result is not JSON")
  }
  if (entry(after, locale, key) !== to) return fail("the value is not what was asked")
  const expected = JSON.parse(text)
  expected[locale][key] = to
  if (JSON.stringify(after) !== JSON.stringify(expected)) return fail("something else changed")
  if (next.split("\n").length !== text.split("\n").length) return fail("the line count changed")
  // The preview comes from where the value really is, not the first place the same text occurs.
  let at
  try {
    at = spanAt(next, [locale, key]).start
  } catch {
    return fail("the value can not be found again")
  }
  const lineOf = (t, o) => t.slice(t.lastIndexOf("\n", o - 1) + 1, (t.indexOf("\n", o) + 1 || t.length + 1) - 1)
  const clip = (l) => (l.length > 200 ? l.slice(0, 200) + "…" : l)
  return { ok: true, text: next, before: clip(lineOf(text, at).trim()), after: clip(lineOf(next, at).trim()), line: next.slice(0, at).split("\n").length }
}

/**
 * A copy change request (a comment, never written to code by the viewer): { type: "copy", field, from, to, key?, locale? }.
 * The new text must be plain text by the same rule as an edit; key and locale are short names. Returns a refusal or null.
 */
export function checkCopySuggestion(e) {
  if (!e || typeof e !== "object" || Array.isArray(e) || e.type !== "copy") return refuse("unsupported", "not a copy suggestion")
  if (!COPY_FIELDS.includes(e.field)) return refuse("unsupported", "unknown field")
  if (typeof e.from !== "string" || e.from.length > 2000) return refuse("unsupported", "from must be a string")
  const bad = copyTextProblem(e.to)
  if (bad) return refuse("unsupported", bad)
  const name = (v) => v === undefined || (typeof v === "string" && v.length > 0 && v.length <= 200 && !CONTROL.test(v) && !hasInvisible(v) && !BLOCKED_KEYS.has(v))
  if (!name(e.key) || !name(e.locale)) return refuse("unsupported", "bad key or locale")
  return null
}
