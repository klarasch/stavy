import { describe, it, expect, beforeEach } from "vitest"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { blockedExt, deleteContentFile, writeContentFile } from "../../scripts/lib/content-fs.mjs"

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
  it("refuses extensions a browser would run", () => {
    for (const n of ["x.html", "x.HTM", "x.js", "x.mjs", "x.cjs", "x.xml", "x.xhtml", "x.svg", "x.SVG"]) {
      expect(blockedExt(n)).toBe(true)
      expect(() => writeContentFile(content, join(content, n), "<script>")).toThrow(/can not be written/)
      expect(existsSync(join(content, n))).toBe(false)
    }
    for (const n of ["a.json", "a.md", "a.png", "a.webp", "a"]) expect(blockedExt(n)).toBe(false)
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
