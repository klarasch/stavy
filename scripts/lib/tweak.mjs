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
const quote = (s) => (s.includes('"') ? null : `"${s}"`)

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
  const off = offsetOf(text, at.line, at.col)
  if (off < 0 || text[off] !== "<") return refuse("position", "the source moved since this page loaded — reload and select again")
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
  const lineOf = (t, o) => t.slice(t.lastIndexOf("\n", o - 1) + 1, (t.indexOf("\n", o) + 1 || t.length + 1) - 1)
  const where = attr ? attr.valueFrom ?? attr.from : tag.nameEnd
  return { ok: true, text: result.text, before: lineOf(text, where).trim(), after: lineOf(result.text, where).trim(), line: text.slice(0, where).split("\n").length }
}
