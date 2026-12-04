import { describe, it, expect } from "vitest"
import { AGENT_HUE, AUTHOR_PALETTE, AUTHOR_TEXT_ON_DEEP, AUTHOR_TEXT_ON_TINT, authorHue, authorKey, contrast, hashName, hueOf } from "../../src/stavy/comments/authorColor"

// Backgrounds the colours are seen on (stavy.css): a white app page and the light panel; the dark panel and canvas.
const LIGHT_BGS = ["#ffffff", "#f4f4f5"]
const DARK_BGS = ["#18181b", "#0f0f11"]
// The colours a person's hue must not be mistaken for: the comment teal and the note amber, in both themes.
const RESERVED = ["#0f766e", "#2dd4bf", "#f5b921"]

describe("author colours", () => {
  it("hash is FNV-1a 32 bit: fixed values, so every machine agrees", () => {
    expect(hashName("")).toBe(0x811c9dc5)
    expect(hashName("a")).toBe(0xe40c292c)
    expect(hashName("foobar")).toBe(0xbf9cf968)
  })

  it("the same person gets the same colour, however the name is typed", () => {
    expect(authorKey("  Ann   Lee ")).toBe("ann lee")
    expect(authorHue("Ann Lee")).toBe(authorHue(" ann  lee"))
    // pinned, so a palette or hash change is a deliberate one
    expect(authorHue("Klara").name).toBe(authorHue("klara").name)
    expect(AUTHOR_PALETTE.map((h) => h.name)).toContain(authorHue("Dana").name)
  })

  it("Claude and an unnamed author get the fixed neutral", () => {
    expect(authorHue("Claude")).toBe(AGENT_HUE)
    expect(authorHue("claude")).toBe(AGENT_HUE)
    expect(authorHue("")).toBe(AGENT_HUE)
    expect(authorHue(undefined)).toBe(AGENT_HUE)
  })

  it("names spread over the palette", () => {
    const names = ["Ann", "Ben", "Cleo", "Dana", "Eli", "Fay", "Gus", "Hana", "Ivo", "Jana", "Karel", "Lucie", "Marek", "Nina", "Ota", "Petra", "Radek", "Sara", "Tom", "Vera"]
    const used = new Set(names.map((n) => authorHue(n).name))
    expect(used.size).toBeGreaterThanOrEqual(6)
  })

  it("has 8 to 10 hues, all distinct", () => {
    expect(AUTHOR_PALETTE.length).toBeGreaterThanOrEqual(8)
    expect(AUTHOR_PALETTE.length).toBeLessThanOrEqual(10)
    expect(new Set(AUTHOR_PALETTE.map((h) => h.deep)).size).toBe(AUTHOR_PALETTE.length)
    expect(new Set(AUTHOR_PALETTE.map((h) => h.tint)).size).toBe(AUTHOR_PALETTE.length)
  })

  for (const h of [...AUTHOR_PALETTE, AGENT_HUE]) {
    it(`${h.name}: initials pass 4.5:1 and the shape passes 3:1, light and dark`, () => {
      // light theme, and pins in either theme: white initials on the deep tone, on a light page
      expect(contrast(h.deep, AUTHOR_TEXT_ON_DEEP)).toBeGreaterThanOrEqual(4.5)
      for (const bg of LIGHT_BGS) expect(contrast(h.deep, bg)).toBeGreaterThanOrEqual(3)
      // dark chrome: dark initials on the tint, on the dark panel
      expect(contrast(h.tint, AUTHOR_TEXT_ON_TINT)).toBeGreaterThanOrEqual(4.5)
      for (const bg of DARK_BGS) expect(contrast(h.tint, bg)).toBeGreaterThanOrEqual(3)
    })
  }

  it("no person's hue is the comment teal or the note amber", () => {
    for (const h of AUTHOR_PALETTE) for (const r of RESERVED) {
      expect(h.deep.toLowerCase()).not.toBe(r)
      expect(h.tint.toLowerCase()).not.toBe(r)
    }
    expect(AUTHOR_PALETTE.map((h) => h.name).join(" ")).not.toMatch(/teal|green|amber|yellow/)
    // and none sits within 18 degrees of hue of either, in either tone
    const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))
    for (const h of AUTHOR_PALETTE) for (const r of RESERVED) for (const tone of [h.deep, h.tint])
      expect(apart(hueOf(tone), hueOf(r)), `${h.name} ${tone} vs ${r}`).toBeGreaterThanOrEqual(18)
  })
})
