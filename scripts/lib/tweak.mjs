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

export const validToken = (t) => typeof t === "string" && t.length > 0 && t.length <= MAX_TOKEN && TOKEN.test(t)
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
