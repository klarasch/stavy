import { describe, it, expect } from "vitest"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { planCopy, planCatalog, copyTextProblem } from "../../scripts/lib/tweak.mjs"

const at = { line: 1, col: 1 }
const text = (src: string, to: string, from: string, field = "children", a: any = at): any => planCopy(src, a, { type: "text", field, from, to })
const refused = (r: any, code?: string) => {
  expect(r.ok, JSON.stringify(r)).toBe(false)
  if (code) expect(r.code).toBe(code)
}

describe("copyTextProblem: plain text only", () => {
  const bad = ["a{b", "a}b", "a<b", "a>b", "a`b", "a${b}", "a\nb", "a\r\nb", "a\tb", "a b", "a b", "a‮b", "a⁦b", "a‎b", "a​b", "a﻿b", "a\u0000b", "a\u0085b", "\ud800", "x\udc00", "", "   ", "x".repeat(301), 5, null, undefined, {}, ["a"]]
  for (const t of bad) it(`refuses ${JSON.stringify(t)?.slice(0, 40)}`, () => expect(copyTextProblem(t)).toEqual(expect.any(String)))
  const good = ["Save", "Tom & Jerry's “quotes” \"x\"", "Zurück zu den Ausgaben", "日本語のテキスト", "😀 ok", "a  b", "x".repeat(300), "Évaluation — 5 %", "аррӏе", "a‍b"]
  for (const t of good) it(`allows ${JSON.stringify(t).slice(0, 40)}`, () => expect(copyTextProblem(t)).toBeNull())
  it("a line break only when the caller says the old text had one", () => {
    expect(copyTextProblem("a\nb", { allowNewline: true })).toBeNull()
    expect(copyTextProblem("a\u0000b", { allowNewline: true })).toEqual(expect.any(String))
  })
})

describe("planCopy: the rewrite", () => {
  it("changes only the text node, keeps everything else byte for byte", () => {
    const src = `<Button  variant="outline" onClick={() => go("a")} {...rest} data-x='1'><X /> Send it {/* c */}</Button>`
    const r = text(src, "Ship it", "Send it")
    expect(r.ok).toBe(true)
    expect(r.text).toBe(src.replace("Send it", "Ship it"))
    expect(r.line).toBe(1)
  })
  it("keeps the whitespace around the text, and rewrites split lines as one", () => {
    const src = "<p>\n  Hello\n  world\n</p>"
    const r = text(src, "Bye", "Hello world")
    expect(r.text).toBe("<p>\n  Bye\n</p>")
  })
  it("escapes & and quotes as entities", () => {
    const r = text("<p>old</p>", "Tom & Jerry's \"x\"", "old")
    expect(r.text).toBe("<p>Tom &amp; Jerry&apos;s &quot;x&quot;</p>")
  })
  it("typing an entity writes it as literal text", () => {
    expect(text("<p>old</p>", "a &amp; b", "old").text).toBe("<p>a &amp;amp; b</p>")
  })
  it("trims the ends of the new text", () => expect(text("<p>old</p>", "  new  ", "old").text).toBe("<p>new</p>"))
  it("unicode text is fine", () => expect(text("<p>old</p>", "Zurück 😀", "old").text).toBe("<p>Zurück 😀</p>"))
  it("a self-written same text is refused as already as asked", () => refused(text("<p>old</p>", "old", "old"), "nothing"))
  it("fragments around and inside", () => {
    expect(text("<><p>a</p></>", "z", "a", "children", { line: 1, col: 3 }).text).toBe("<><p>z</p></>")
    expect(text("<div><>x</>Hi</div>", "Yo", "Hi").text).toBe("<div><>x</>Yo</div>")
  })
  it("the right element among siblings on one line", () => {
    expect(text("<a>Save</a><b>Save</b>", "Keep", "Save", "children", { line: 1, col: 12 }).text).toBe("<a>Save</a><b>Keep</b>")
  })
  it("a string expression child, plain and with quotes refused", () => {
    expect(text('<p>{"Hi"}</p>', "Yo", "Hi").text).toBe('<p>{"Yo"}</p>')
    refused(text('<p>{"Hi"}</p>', 'Say "yo"', "Hi"), "unsupported")
    refused(text("<p>{'Hi'}</p>", "Don't", "Hi"), "unsupported")
  })
  it("props: a JSX string, a {\"string\"}, and the others in the table", () => {
    expect(text('<Input placeholder="Search" disabled />', "Find", "Search", "placeholder").text).toBe('<Input placeholder="Find" disabled />')
    expect(text("<Input placeholder='Search' />", "It's", "Search", "placeholder").text).toBe("<Input placeholder='It&apos;s' />")
    expect(text("<Input placeholder={'Search'} />", "Find", "Search", "placeholder").text).toBe("<Input placeholder={'Find'} />")
    for (const f of ["title", "aria-label", "alt", "label"]) expect(text(`<X ${f}="a" y={1} />`, "b", "a", f).text).toBe(`<X ${f}="b" y={1} />`)
    expect(text('<Chip children="a" />', "b", "a", "children").text).toBe('<Chip children="b" />')
  })
  it("a prop value with & is written as an entity", () => expect(text('<X title="a" />', "R&D", "a", "title").text).toBe('<X title="R&amp;D" />'))
})

describe("planCopy: hostile text never reaches the file", () => {
  const hostile = ["{evil()}", "</p><script>x</script>", "a<b", "a>b", "`x`", "${x}", "a\nb", "a\r\nb", "a b", "a‮b", "x".repeat(301), "", "  ", "a\tb", "&lt;script&gt;"]
  for (const to of hostile) {
    it(`children: ${JSON.stringify(to).slice(0, 30)}`, () => {
      const r = text("<p>old</p>", to, "old")
      if (to === "&lt;script&gt;") {
        // plain text with an & is fine: it is escaped, so it can only ever read as that text
        expect(r.text).toBe("<p>&amp;lt;script&amp;gt;</p>")
        return
      }
      refused(r, "unsupported")
    })
    it(`prop: ${JSON.stringify(to).slice(0, 30)}`, () => {
      if (to === "&lt;script&gt;") return
      refused(text('<X title="old" />', to, "old", "title"), "unsupported")
    })
  }
  it("fields that carry code or URLs are never written", () => {
    for (const f of ["href", "onClick", "style", "dangerouslySetInnerHTML", "src", "key", "ref", "to", "a b", "", 5]) refused(text('<a href="old">x</a>', "new", "old", f as string), "unsupported")
  })
  it("a bad edit shape", () => {
    for (const e of [null, "x", [], { type: "class" }, { type: "text", field: "title", to: "a" }, { type: "text", field: "title", from: 1, to: "a" }, { type: "text", field: "title", from: "x", to: 5 }]) refused(planCopy('<X title="x" />', at, e))
  })
})

describe("planCopy: refuses what it can't prove", () => {
  it("text next to an expression", () => {
    refused(text("<p>Hello {name}</p>", "Bye", "Hello Ann"), "computed")
    refused(text("<p>{a} tail</p>", "Bye", "x tail"), "computed")
  })
  it("a variable, a template, a conditional, a call", () => {
    for (const src of ["<p>{label}</p>", "<p>{`Hi ${n}`}</p>", '<p>{ok ? "a" : "b"}</p>', "<p>{fmt(x)}</p>"]) refused(text(src, "Bye", "a"), "computed")
  })
  it("a catalog call is not rewritten here", () => refused(text('<p>{t("jobs.x")}</p>', "Bye", "a"), "catalog"))
  it("text split by another element", () => refused(text("<p>Hello <b>x</b> world</p>", "Bye", "Hello world"), "computed"))
  it("a self-closing tag and a tag without text", () => {
    refused(text("<Icon />", "x", "y"), "computed")
    refused(text("<p><b>x</b></p>", "z", "x"), "computed")
  })
  it("the page shows something else than the code says", () => refused(text("<p>Hello</p>", "Bye", "Goodbye"), "mismatch"))
  it("a prop written twice, an expression prop, a missing prop, a spread", () => {
    refused(text('<X title="a" title="b" />', "c", "b", "title"), "computed")
    refused(text("<X title={label} />", "c", "b", "title"), "computed")
    refused(text("<X />", "c", "b", "title"), "computed")
    refused(text("<X {...p} />", "c", "b", "title"), "computed")
  })
  it("a position that is not an element, a string, or the wrong tag", () => {
    refused(text("const a = 1", "x", "y"), "position")
    refused(text('const s = "<p>old</p>"', "x", "old", "children", { line: 1, col: 12 }), "position")
    refused(text("<p>old</p>", "x", "old", "children", { line: 1, col: 1, tag: "div" } as any), "position")
    refused(text("<p>old", "x", "old"), "position")
  })
  it("CRLF files and U+2028 inside the code are read, not tripped over", () => {
    const r = text("<p>\r\n  old\r\n</p>", "new", "old")
    expect(r.text).toBe("<p>\r\n  new\r\n</p>")
  })
})

const CAT = '{\n  "en-US": {\n    "jobs.download": "Download",\n    "multi": "a\\nb",\n    "x.vars": "Hello {name}",\n    "nested": { "deep": "no" }\n  },\n  "de-DE": { "jobs.download": "Herunterladen" }\n}\n'
const cat = (edit: any, src = CAT): any => planCatalog(src, { type: "catalog", ...edit })

describe("planCatalog: the catalog entry for a key, in one locale", () => {
  it("changes only that value and keeps the file's format", () => {
    const r = cat({ key: "jobs.download", locale: "en-US", from: "Download", to: "Get it" })
    expect(r.ok).toBe(true)
    expect(r.text).toBe(CAT.replace('"Download"', '"Get it"'))
  })
  it("the other locale is not touched", () => {
    const r = cat({ key: "jobs.download", locale: "de-DE", from: "Herunterladen", to: "Laden" })
    expect(r.text).toBe(CAT.replace("Herunterladen", "Laden"))
  })
  it("quotes and backslashes are JSON-escaped; unicode kept", () => {
    const r = cat({ key: "jobs.download", locale: "en-US", from: "Download", to: 'Say "hi" \\ Zürich' })
    expect(JSON.parse(r.text)["en-US"]["jobs.download"]).toBe('Say "hi" \\ Zürich')
  })
  it("a newline only when the entry already has one", () => {
    expect(cat({ key: "multi", locale: "en-US", from: "a\nb", to: "c\nd" }).ok).toBe(true)
    refused(cat({ key: "jobs.download", locale: "en-US", from: "Download", to: "a\nb" }), "unsupported")
  })
  it("missing key, missing locale, wrong from, nested value, dotted path into nested", () => {
    refused(cat({ key: "nope", locale: "en-US", from: "x", to: "y" }), "key")
    refused(cat({ key: "jobs.download", locale: "fr-FR", from: "x", to: "y" }), "key")
    refused(cat({ key: "jobs.download", locale: "en-US", from: "Other", to: "y" }), "mismatch")
    refused(cat({ key: "nested", locale: "en-US", from: "x", to: "y" }), "key")
    refused(cat({ key: "nested.deep", locale: "en-US", from: "no", to: "y" }), "key")
    refused(cat({ key: "x.vars", locale: "de-DE", from: "Hello {name}", to: "y" }), "key")
  })
  it("a value with a placeholder can't be rewritten: braces are not plain text", () => refused(cat({ key: "x.vars", locale: "en-US", from: "Hello {name}", to: "Hello {name}!" }), "unsupported"))
  it("hostile keys and locales", () => {
    const src = '{ "en-US": { "__proto__": "x", "constructor": "y", "a": "b" }, "__proto__": { "k": "v" } }'
    for (const key of ["__proto__", "constructor", "prototype", "toString", "hasOwnProperty", "a\u0000", 5, null, "x".repeat(300)]) refused(cat({ key, locale: "en-US", from: "x", to: "y" }, src))
    for (const locale of ["__proto__", "constructor", "toString", 5, null]) refused(cat({ key: "k", locale, from: "v", to: "w" }, src))
  })
  it("hostile text is refused as in the source rewrite", () => {
    for (const to of ["{x}", "<b>", "`x`", "a‮b", "x".repeat(301), ""]) refused(cat({ key: "jobs.download", locale: "en-US", from: "Download", to }), "unsupported")
  })
  it("invalid JSON and arrays are refused; a duplicated key edits the one JSON.parse reads", () => {
    refused(cat({ key: "a", locale: "en-US", from: "b", to: "c" }, "{ nope"))
    refused(cat({ key: "a", locale: "en-US", from: "b", to: "c" }, '[{ "a": "b" }]'))
    const d = cat({ key: "a", locale: "en-US", from: "b", to: "c" }, '{ "en-US": { "a": "z", "a": "b" } }')
    expect(d.ok).toBe(true)
    expect(JSON.parse(d.text)["en-US"].a).toBe("c")
  })
  it("already as asked", () => refused(cat({ key: "jobs.download", locale: "en-US", from: "Download", to: "Download" }), "nothing"))
})
