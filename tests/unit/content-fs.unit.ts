import { describe, it, expect, beforeEach } from "vitest"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, linkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { allowedName, deleteContentFile, writeContentFile } from "../../scripts/lib/content-fs.mjs"

let root: string, content: string, outside: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "stavy-cf-"))
  content = join(root, "stavy-content")
  outside = join(root, "outside")
  mkdirSync(content, { recursive: true })
  mkdirSync(outside)
})

describe("content writer", () => {
  it("writes a normal file, creating folders", () => {
    writeContentFile(content, join(content, "boards/a.json"), "{}")
    expect(readFileSync(join(content, "boards/a.json"), "utf8")).toBe("{}")
  })
  it("takes only data and raster-image names (an allowlist on the last segment)", () => {
    for (const n of ["a.json", "a.md", "a.txt", "a.png", "a.jpg", "a.JPEG", "a.webp", "a.gif", "boards/x-1_2.json", "My notes.md"]) expect(allowedName(n)).toBe(true)
  })
  // R3 N2: each of these was accepted by the old denylist, and the browser ran script from most of them.
  it.each([
    ["x.xht", "served as application/xhtml+xml"],
    ["x.xsl", "served as application/xml"],
    ["x.xslt", "served as application/xml"],
    ["x.svgz", "served as image/svg+xml"],
    ["x.html ", "trailing space, served as text/html"],
    ["noext", "no type, sniffed"],
    ["x.mht", "unknown type, sniffed"],
    ["x.shtml", "served as text/html"],
    ["x.html.", "trailing dot"],
    ["x.ｈtml", "full-width letter"],
    ["x.pdf", "not data"],
    ["x.wasm", "not data"],
    ["x.css", "not data"],
    ["x.jsx", "not data"],
    ["x.html", "old denylist"],
    ["x.svg", "old denylist"],
    ["x.js", "old denylist"],
    [".json", "no name, only a dot"],
    ["a..json", "two dots"],
    ["a\u0007.json", "control character"],
    ["ä.json", "non-ASCII"],
    ["x.json\u200b", "zero-width after the extension"],
  ])("refuses %j (%s)", (n) => {
    const name = n
    expect(allowedName(name)).toBe(false)
    expect(() => writeContentFile(content, join(content, name), "<script>alert(1)</script>")).toThrow(/can not be written/)
    expect(existsSync(join(content, name))).toBe(false)
  })
  it("refuses to write through a symlinked folder", () => {
    symlinkSync(outside, join(content, "boards"))
    expect(() => writeContentFile(content, join(content, "boards/pre-commit"), "x")).toThrow(/outside|link/)
    expect(() => writeContentFile(content, join(content, "boards/deeper/new.json"), "{}")).toThrow()
    expect(existsSync(join(outside, "pre-commit"))).toBe(false)
    expect(existsSync(join(outside, "deeper"))).toBe(false)
  })
  it("refuses a symlinked file, inside or outside", () => {
    writeFileSync(join(outside, "target.json"), "keep")
    symlinkSync(join(outside, "target.json"), join(content, "link.json"))
    expect(() => writeContentFile(content, join(content, "link.json"), "{}")).toThrow(/symbolic link/)
    expect(readFileSync(join(outside, "target.json"), "utf8")).toBe("keep")
    expect(() => deleteContentFile(content, join(content, "link.json"))).toThrow(/symbolic link/)
    expect(existsSync(join(outside, "target.json"))).toBe(true)
  })
  it("refuses to write a hard link, and still lets one be deleted", () => {
    writeFileSync(join(outside, "target.json"), "keep")
    linkSync(join(outside, "target.json"), join(content, "hard.json"))
    expect(() => writeContentFile(content, join(content, "hard.json"), "{}")).toThrow(/hard link/)
    expect(readFileSync(join(outside, "target.json"), "utf8")).toBe("keep")
    deleteContentFile(content, join(content, "hard.json"))
    expect(readFileSync(join(outside, "target.json"), "utf8")).toBe("keep")
  })
  it("refuses a dangling symlink", () => {
    symlinkSync(join(outside, "nope.json"), join(content, "dangling.json"))
    expect(() => writeContentFile(content, join(content, "dangling.json"), "{}")).toThrow()
    expect(existsSync(join(outside, "nope.json"))).toBe(false)
  })
  it("refuses when stavy-content itself is not where the path says (outside the folder)", () => {
    expect(() => writeContentFile(content, join(root, "other.json"), "{}")).toThrow(/inside/)
  })
  it("deletes a plain file and tolerates a missing one", () => {
    writeContentFile(content, join(content, "a.md"), "x")
    deleteContentFile(content, join(content, "a.md"))
    expect(existsSync(join(content, "a.md"))).toBe(false)
    expect(() => deleteContentFile(content, join(content, "gone.md"))).not.toThrow()
  })
})
