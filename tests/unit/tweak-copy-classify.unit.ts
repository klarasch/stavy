import { describe, it, expect } from "vitest"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { classifyCopy } from "../../scripts/lib/tweak.mjs"

// Where does the visible text of one element come from? Read-only; never guesses.

const CAT = { "en-US": { "jobs.download": "Download", "jobs.dup": "Same", "x.vars": "Hello {name}", nested: { deep: "no" } }, "de-DE": { "jobs.download": "Herunterladen", "jobs.dup": "Same" } }
const at = { line: 1, col: 1 }
const c = (src: string, q: Record<string, unknown>, a: any = at): any => classifyCopy(src, a, { field: "children", catalog: CAT, ...q })

describe("classifyCopy: written here", () => {
  it("a single static text child, with its position", () => {
    const r = c("<button className=\"a\">Save changes</button>", { rendered: "Save changes" })
    expect(r).toMatchObject({ ok: true, kind: "literal", text: "Save changes", line: 1, col: 23 })
  })
  it("text with other elements around it is still one text node", () => {
    expect(c("<Button><X /> Send it</Button>", { rendered: "Send it" })).toMatchObject({ kind: "literal", text: "Send it" })
  })
  it("text split across lines reads as JSX reads it", () => {
    expect(c("<p>\n  Hello\n  world\n</p>", { rendered: "Hello world" })).toMatchObject({ kind: "literal", text: "Hello world", line: 2 })
  })
  it("entities are decoded", () => {
    expect(c("<p>Tom &amp; Jerry&apos;s</p>", { rendered: "Tom & Jerry's" })).toMatchObject({ kind: "literal", text: "Tom & Jerry's" })
  })
  it("a string expression child {\"text\"}", () => {
    expect(c('<p>{"Hi"}</p>', { rendered: "Hi" })).toMatchObject({ kind: "literal", text: "Hi" })
    expect(c("<p>{'Hi'}</p>", { rendered: "Hi" })).toMatchObject({ kind: "literal", text: "Hi" })
  })
  it("a comment next to the text does not matter", () => {
    expect(c("<p>{/* note */}Hi</p>", { rendered: "Hi" })).toMatchObject({ kind: "literal" })
  })
  it("the element is found by its position, not by the text", () => {
    const src = "<a>Save</a><b>Save</b>"
    expect(c(src, { rendered: "Save" }, { line: 1, col: 12 })).toMatchObject({ kind: "literal", col: 15 })
  })
  it("string props: placeholder, title, aria-label, alt, label", () => {
    for (const name of ["placeholder", "title", "aria-label", "alt", "label"]) {
      const r = classifyCopy(`<Input ${name}="Search…" />`, at, { field: name, rendered: "Search…", catalog: null })
      expect(r, name).toMatchObject({ ok: true, kind: "literal", text: "Search…" })
    }
    expect(classifyCopy("<Input placeholder={'x y'} />", at, { field: "placeholder", rendered: "x y", catalog: null })).toMatchObject({ kind: "literal" })
  })
  it("children given as a string prop", () => {
    expect(classifyCopy('<Chip children="Hi" />', at, { field: "children", rendered: "Hi", catalog: null })).toMatchObject({ kind: "literal", text: "Hi" })
  })
})

describe("classifyCopy: catalog key", () => {
  it("t(\"key\") as the child, locale on screen", () => {
    expect(c('<Button>{t("jobs.download")}</Button>', { rendered: "Herunterladen", locale: "de-DE" })).toMatchObject({ kind: "catalog", key: "jobs.download", locale: "de-DE" })
  })
  it("any call shape with exactly one string argument; single quotes too", () => {
    expect(c("<p>{copy.get('jobs.download')}</p>", { rendered: "Download", locale: "en-US" })).toMatchObject({ kind: "catalog", key: "jobs.download" })
  })
  it("in a prop", () => {
    expect(classifyCopy('<Input placeholder={t("jobs.download")} />', at, { field: "placeholder", rendered: "Download", locale: "en-US", catalog: CAT })).toMatchObject({ kind: "catalog", key: "jobs.download" })
  })
  it("no locale given: the one locale whose entry matches what is shown", () => {
    expect(c('<p>{t("jobs.download")}</p>', { rendered: "Herunterladen" })).toMatchObject({ kind: "catalog", locale: "de-DE" })
  })
  it("no locale given and several match: says it can't tell", () => {
    expect(c('<p>{t("jobs.dup")}</p>', { rendered: "Same" })).toMatchObject({ kind: "data", reason: expect.stringMatching(/locale/) })
  })
  it("a key the catalog lacks, a key missing in the shown locale, hostile keys", () => {
    expect(c('<p>{t("nope")}</p>', { rendered: "nope", locale: "en-US" })).toMatchObject({ kind: "data", reason: expect.stringMatching(/not in the catalog/) })
    expect(c('<p>{t("x.vars")}</p>', { rendered: "Hello Ann", locale: "de-DE" })).toMatchObject({ kind: "data" })
    for (const k of ["__proto__", "constructor", "toString", "nested", "hasOwnProperty"]) expect(c(`<p>{t("${k}")}</p>`, { rendered: "x", locale: "en-US" }), k).toMatchObject({ kind: "data" })
  })
  it("text that differs from the catalog value (placeholders, fallback) is not claimed", () => {
    expect(c('<p>{t("x.vars")}</p>', { rendered: "Hello Ann", locale: "en-US" })).toMatchObject({ kind: "data", reason: expect.stringMatching(/differs/) })
  })
  it("a call with values or two arguments is data", () => {
    expect(c('<p>{t("jobs.download", { n: 1 })}</p>', { rendered: "Download", locale: "en-US" })).toMatchObject({ kind: "data" })
  })
  it("no catalog at all", () => {
    expect(c('<p>{t("jobs.download")}</p>', { rendered: "Download", catalog: null })).toMatchObject({ kind: "data" })
  })
})

describe("classifyCopy: from data or computed, with the reason", () => {
  const data = (src: string, rendered: string, re: RegExp, extra: Record<string, unknown> = {}) => expect(c(src, { rendered, ...extra })).toMatchObject({ ok: true, kind: "data", reason: expect.stringMatching(re) })
  it("a variable", () => data("<p>{label}</p>", "Hi", /variable or expression/))
  it("a member of a fixture", () => data("<p>{expense.merchant}</p>", "Acme", /variable or expression/))
  it("a template literal", () => data("<p>{`Hi ${name}`}</p>", "Hi Ann", /template/))
  it("conditional text", () => data('<p>{ok ? "Yes" : "No"}</p>', "Yes", /variable or expression/))
  it("text next to an expression", () => data("<p>Hello {name}</p>", "Hello Ann", /next to/))
  it("two expressions", () => data("<p>{a}{b}</p>", "xy", /several/))
  it("text split by another element", () => data("<p>Hello <b>big</b> world</p>", "Hello world", /split/))
  it("the page shows something else than the code says", () => data("<p>Hello</p>", "Bye", /differs/))
  it("no text written on the element", () => data("<p><b>x</b></p>", "x", /not written/))
  it("a self-closing tag has no children", () => data("<Icon />", "x", /not written/))
  it("a prop that is an expression, a bare prop, or missing", () => {
    expect(classifyCopy("<Input placeholder={label} />", at, { field: "placeholder", rendered: "x", catalog: null })).toMatchObject({ kind: "data", reason: expect.stringMatching(/variable or expression/) })
    expect(classifyCopy("<Input placeholder />", at, { field: "placeholder", rendered: "x", catalog: null })).toMatchObject({ kind: "data" })
    expect(classifyCopy("<Input {...rest} />", at, { field: "placeholder", rendered: "x", catalog: null })).toMatchObject({ kind: "data", reason: expect.stringMatching(/spread|default/) })
  })
  it("a prop written twice is ambiguous", () => {
    expect(classifyCopy('<Input title="a" title="b" />', at, { field: "title", rendered: "b", catalog: null })).toMatchObject({ kind: "data", reason: expect.stringMatching(/twice/) })
  })
  it("fragments and nested elements are read, not guessed", () => {
    expect(c("<div><>a</><b>x</b>Hi</div>", { rendered: "Hi" })).toMatchObject({ kind: "literal", text: "Hi" })
  })
})

describe("classifyCopy: bad positions and shapes", () => {
  it("not a tag", () => expect(c("const a = 1", { rendered: "x" })).toMatchObject({ ok: false, code: "position" }))
  it("inside a string", () => expect(c("\"<p>Hi</p>\"", { rendered: "Hi" }, { line: 1, col: 2 })).toMatchObject({ ok: false }))
  it("a tag that never closes", () => expect(c("<p>Hi", { rendered: "Hi" })).toMatchObject({ ok: false }))
  it("a closing tag with another name", () => expect(c("<p>Hi</q>", { rendered: "Hi" })).toMatchObject({ ok: false }))
  it("the expected tag name is checked", () => expect(c("<p>Hi</p>", { rendered: "Hi" }, { line: 1, col: 1, tag: "div" })).toMatchObject({ ok: false, code: "position" }))
  it("deeply nested junk does not blow the stack", () => {
    const src = "<p>" + "<a>".repeat(5000) + "x"
    expect(c(src, { rendered: "x" })).toMatchObject({ ok: false })
  })
  it("a field name that is not allowed", () => expect(classifyCopy('<a href="/x">y</a>', at, { field: "href", rendered: "/x", catalog: null })).toMatchObject({ ok: false }))
})
