import { describe, it, expect } from "vitest"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { planTweak, readTag } from "../../scripts/lib/tweak.mjs"

const at = { line: 1, col: 1 }
const plan = (src: string, edit: unknown, a = at): any => planTweak(src, a, edit)
const refused = (r: any) => expect(r.ok).toBe(false)

describe("tweak: the payloads from the security review are refused", () => {
  it("attribute name injection", () => {
    refused(plan("<div>x</div>", { type: "prop", name: 'ref={(e)=>fetch("//evil")} data-x', from: null, to: "a" }))
  })
  it("class token breaking out of a single-quoted attribute", () => {
    refused(plan("<div className='p-2'>x</div>", { type: "class", remove: [], add: ["x' onClick={() => fetch('//evil')} data-a='"] }))
  })
  it("class token with ${} in a template-literal attribute", () => {
    refused(plan("<div className={`p-2`}>x</div>", { type: "class", remove: [], add: ["${fetch('//evil')}"] }))
  })
  it("a URL-scheme value on a prop", () => {
    refused(plan('<a title="x">x</a>', { type: "prop", name: "title", from: "x", to: "javascript:alert(1)" }))
    refused(plan('<a href="/x">x</a>', { type: "prop", name: "href", from: "/x", to: "/y" }))
  })
})

describe("tweak: nasty names and tokens", () => {
  const names = ["onClick", "onclick", "ONERROR", "ref", "key", "dangerouslySetInnerHTML", "style", "href", "src", "srcDoc", "action", "formAction", "a b", "a=b", "a{b}", "", "1x", 'a"b', "x/>", "a\nb", 5, null, "x".repeat(80)]
  for (const name of names) it(`refuses prop name ${JSON.stringify(name)}`, () => refused(plan("<div>x</div>", { type: "prop", name, from: null, to: "a" })))

  const tokens = ['a"b', "a'b", "a`b", "a${b}", "a\\b", "a{b", "a}b", "a<b", "a>b", "a b", "a\nb", "a\tb", "a b", "", "x".repeat(101), 5, null, {}, ["a"]]
  for (const t of tokens) {
    it(`refuses class token ${JSON.stringify(t)}`, () => {
      for (const src of ['<div className="p-2">x</div>', "<div className='p-2'>x</div>", "<div className={`p-2`}>x</div>", "<div>x</div>"]) refused(plan(src, { type: "class", remove: [], add: [t] }))
    })
    it(`refuses prop value ${JSON.stringify(t)}`, () => refused(plan('<div variant="a">x</div>', { type: "prop", name: "variant", from: "a", to: t })))
  }
  it("refuses a hostile remove token and too many tokens", () => {
    refused(plan('<div className="p-2">x</div>', { type: "class", remove: ['a"b'], add: [] }))
    refused(plan('<div className="p-2">x</div>', { type: "class", remove: [], add: Array.from({ length: 21 }, (_, i) => `c${i}`) }))
  })
  it("refuses a non-object, an unknown type, and non-array lists", () => {
    for (const e of [null, "x", [], { type: "eval" }, { type: "class", remove: "a", add: [] }, { type: "class", add: ["a"] }]) refused(plan('<div className="p">x</div>', e))
  })
  it("refuses when the existing value cannot be quoted safely", () => {
    refused(plan("<div className='it{s'>x</div>", { type: "class", remove: [], add: ["a"] }))
  })
})

describe("tweak: what is allowed still works, and the tag is checked after the rewrite", () => {
  it("Tailwind tokens with : [ ] / % # . ! ( ) _ ,", () => {
    const r = plan('<div className="p-2">x</div>', { type: "class", remove: ["p-2"], add: ["hover:bg-[#fff]/50", "w-[calc(100%-2rem)]", "!p-1", "grid-cols-[1fr,2fr]", "before:content-['']".replace(/'/g, "")] })
    expect(r.ok).toBe(true)
    expect(r.text).toContain("hover:bg-[#fff]/50")
  })
  it("changes only the target and keeps every other attribute byte for byte", () => {
    const src = `<Button  variant="outline" onClick={() => go("a")} {...rest} data-x='1'>x</Button>`
    const r = plan(src, { type: "prop", name: "variant", from: "outline", to: "ghost" })
    expect(r.ok).toBe(true)
    expect(r.text).toBe(src.replace("outline", "ghost"))
  })
  it("an insert adds exactly one attribute", () => {
    const r = plan('<Button onClick={go}>x</Button>', { type: "prop", name: "variant", from: null, to: "ghost" })
    expect(r.ok).toBe(true)
    expect(readTag(r.text, 0).attrs).toHaveLength(2)
  })
  it("`before` is clipped to 200 characters", () => {
    const r = plan(`<div title="${"a".repeat(500)}" variant="x">y</div>`, { type: "prop", name: "variant", from: "x", to: "y" })
    expect(r.ok).toBe(true)
    expect(r.before.length).toBeLessThanOrEqual(201)
  })
})

describe("N6: entity-encoded URLs and URL-carrying props", () => {
  // @ts-expect-error plain ES modules shipped to adopters as-is
  const lib = import("../../scripts/lib/tweak.mjs")
  it("refuses the two R3 payloads", () => {
    refused(plan("<a>x</a>", { type: "prop", name: "xlinkHref", from: null, to: "java&#115;cript:alert(1)" }))
    refused(plan("<Link>x</Link>", { type: "prop", name: "to", from: null, to: "javascript&colon;alert(document.domain)" }))
  })
  it("refuses & in any prop value, on any prop", () => {
    for (const to of ["java&#115;cript:x", "&#106;avascript:x", "a&amp;b", "&colon;", "x&"]) refused(plan('<div variant="a">x</div>', { type: "prop", name: "variant", from: "a", to }))
  })
  it("refuses URL-carrying names whatever the value", () => {
    for (const name of ["xlinkHref", "xlink:href", "XLINKHREF", "to", "data", "poster", "ping", "background", "cite", "formaction", "formAction"])
      refused(plan("<div>x</div>", { type: "prop", name, from: null, to: "safe" }))
  })
  it("the scheme test runs on the decoded value", async () => {
    const { validPropValue, decodeEntities } = await lib
    expect(decodeEntities("java&#115;cript&colon;x")).toBe("javascript:x")
    expect(decodeEntities("&#x6A;ava")).toBe("java")
    expect(validPropValue("outline")).toBe(true)
    expect(validPropValue("data-x")).toBe(true)
  })
  it("Tailwind's & in class tokens still works", () => {
    expect(plan('<div className="p-2">x</div>', { type: "class", remove: [], add: ["[&_svg]:size-4"] }).ok).toBe(true)
  })
})

describe("N7: a < inside a string is not an element", () => {
  it("refuses the R3 string", () => {
    refused(plan(`const s = "<div className='a'>"`, { type: "class", remove: ["a"], add: ["b"] }, { line: 1, col: 12 }))
    refused(plan("const s = `<div className='a'>`", { type: "class", remove: ["a"], add: ["b"] }, { line: 1, col: 12 }))
    refused(plan(`const s = '<div className="a">'`, { type: "class", remove: ["a"], add: ["b"] }, { line: 1, col: 12 }))
  })
})
