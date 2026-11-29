import { describe, it, expect } from "vitest"
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { applyOps, roundFile } from "../../scripts/lib/rounds-fs.mjs"

const comment = { id: "c1", body: "hi", page: "home", x: 1, y: 2 }

describe("rounds: nothing is written outside rounds/", () => {
  it("a traversal date writes nothing outside rounds/", () => {
    const root = mkdtempSync(join(tmpdir(), "stavy-rt-"))
    const content = join(root, "a", "b", "stavy-content")
    mkdirSync(content, { recursive: true })
    const { written } = applyOps(content, [{ author: "x", date: "../../../pwned", op: { op: "comment", comment } }])
    expect(written).toHaveLength(1)
    expect(written[0]).toMatch(/^\d{4}-\d{2}-\d{2}-x$/)
    expect(existsSync(join(root, "pwned-x.json"))).toBe(false)
    expect(existsSync(join(root, "a", "pwned-x.json"))).toBe(false)
    expect(readdirSync(root)).toEqual(["a"])
    expect(readdirSync(join(content, "rounds")).every((f) => !f.includes(".."))).toBe(true)
  })
  it("takes a plain date as it is", () => {
    const content = mkdtempSync(join(tmpdir(), "stavy-rt-"))
    expect(applyOps(content, [{ author: "x", date: "2026-01-02", op: { op: "comment", comment } }]).written).toEqual(["2026-01-02-x"])
  })
  it("refuses ids a round file can not have", () => {
    for (const id of ["../x", "a/b", "index", ".hidden", "a..b", "", "x\\y"]) expect(() => roundFile("/tmp/r", id)).toThrow()
    expect(roundFile("/tmp/r", "2026-01-02-x")).toMatch(/2026-01-02-x\.json$/)
  })
})
