import { describe, it, expect } from "vitest"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
// @ts-expect-error plain ES module shipped to adopters as-is
import { copiedFiles, plan } from "../../scripts/lib/install.mjs"

const root = fileURLToPath(new URL("../..", import.meta.url))
const skill = readFileSync(join(root, "skill/SKILL.md"), "utf8")

describe("the skill", () => {
  // Every model call re-sends the whole file: it is kept short on purpose (CHANGELOG says "about 750 words").
  it("stays under its word budget", () => {
    expect(skill.split(/\s+/).filter(Boolean).length).toBeLessThanOrEqual(760)
  })

  it("does not tell the agent to read STAVY.md again: CLAUDE.md's @STAVY.md import loads it", () => {
    expect(skill).not.toMatch(/\bRead `STAVY\.md`/i)
    expect(skill).toContain("@STAVY.md")
    expect(readFileSync(join(root, "scripts/init.mjs"), "utf8")).toContain('that import is what loads the rules')
  })

  it("every file in its 'Load when asked for' table exists", () => {
    const table = skill.split("## Load when asked for")[1].split("\n## ")[0]
    const files = [...table.matchAll(/`(reference\/[^`]+)`/g)].map((m) => m[1])
    expect(files.length).toBeGreaterThanOrEqual(5)
    for (const f of files) expect(existsSync(join(root, "skill", f)), f).toBe(true)
  })

  it("shows --as in the address command line and does not say both to write and not to write local rules", () => {
    expect(skill).toContain("[--as Claude]")
    expect(readFileSync(join(root, "skill/reference/recipes.md"), "utf8")).toMatch(/local\s+rules other than "Where things live"/)
  })
})

describe("what a release carries", () => {
  it("every file init copies has its source in the repo, and the install plan lists them all", () => {
    const dist = join(root, "node_modules")
    const p = plan({ src: root, target: join(root, ".none"), dist, dir: "stavy", version: "v-test" })
    const installed = new Set(Object.keys(p.files instanceof Map ? Object.fromEntries(p.files) : p.files))
    for (const [to, from] of Object.entries(copiedFiles()) as Array<[string, string]>) {
      if (from.startsWith("dist-viewer")) continue
      expect(existsSync(join(root, from)), from).toBe(true)
      expect(installed.has(to), to).toBe(true)
    }
  })
})
