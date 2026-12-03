import { describe, expect, it } from "vitest"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { addState, formatAdded } from "../../scripts/state.mjs"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { appendAt } from "../../scripts/lib/jsonEdit.mjs"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { UNTRUSTED_HEADER } from "../../scripts/lib/untrusted.mjs"

const repo = fileURLToPath(new URL("../..", import.meta.url))

describe("appendAt", () => {
  it("adds an item one per line, inline, or to an empty array, in the array's own style", () => {
    const multi = '{\n  "l": [\n    { "id": "a", "url": "/a" }\n  ]\n}\n'
    expect(appendAt(multi, ["l"], { id: "b", url: "/b" })).toBe('{\n  "l": [\n    { "id": "a", "url": "/a" },\n    { "id": "b", "url": "/b" }\n  ]\n}\n')
    expect(appendAt('{ "l": [1, 2] }', ["l"], 3)).toBe('{ "l": [1, 2, 3] }')
    expect(appendAt('{ "l": [] }', ["l"], { a: 1 })).toBe('{ "l": [{ "a": 1 }] }')
    expect(() => appendAt('{ "l": 1 }', ["l"], 1)).toThrow()
  })
})

const manifest = `{
  "version": "0.1",
  "pages": [
    {
      "id": "contacts",
      "url": "/contacts",
      "states": [
        { "id": "empty", "url": "/contacts?scene=empty" }
      ]
    },
    { "id": "plain", "url": "/plain" },
    { "id": "dim", "url": "/d?r={r}", "dimensions": { "r": ["a"] } }
  ]
}
`

describe("addState", () => {
  it("adds one entry and changes nothing else", () => {
    const r = addState(manifest, "contacts", { id: "error", url: "/contacts?scene=error", note: "Bad input" })
    expect(r.text).toBe(manifest.replace('{ "id": "empty", "url": "/contacts?scene=empty" }', '{ "id": "empty", "url": "/contacts?scene=empty" },\n        { "id": "error", "url": "/contacts?scene=error", "note": "Bad input" }'))
    expect(r.key).toBe("contacts/error")
    expect(r.warnings).toEqual([])
  })

  it("starts a states list on a screen that has none, but not on a dimensions screen", () => {
    expect(JSON.parse(addState(manifest, "plain", { id: "filled", url: "/plain?scene=filled", label: "Filled" }).text).pages[1].states).toEqual([{ id: "filled", url: "/plain?scene=filled", label: "Filled" }])
    expect(() => addState(manifest, "dim", { id: "x", url: "/x" })).toThrow(/dimensions/)
  })

  it("refuses a duplicate id, an unknown screen, a bad id and a missing URL", () => {
    expect(() => addState(manifest, "contacts", { id: "empty", url: "/x" })).toThrow(/already has a state "empty"/)
    expect(() => addState(manifest, "nope", { id: "a", url: "/x" })).toThrow(/Screens: contacts, plain, dim/)
    expect(() => addState(manifest, "contacts", { id: "a/b", url: "/x" })).toThrow(/must be letters/)
    expect(() => addState(manifest, "contacts", { id: "a", url: "" })).toThrow(/--url is required/)
  })

  it("warns about sequential-looking ids, a repeated URL and a URL that is not a path, and still adds", () => {
    for (const id of ["state-3", "v2", "3", "variant_4", "Step 1".replace(" ", "-")]) expect(addState(manifest, "contacts", { id, url: "/y" }).warnings.join()).toContain("sequence number")
    expect(addState(manifest, "contacts", { id: "again", url: "/contacts?scene=empty" }).warnings.join()).toContain("already has this URL")
    expect(addState(manifest, "contacts", { id: "odd", url: "contacts" }).warnings.join()).toContain("does not start with /")
    expect(addState(manifest, "contacts", { id: "loading", url: "/y" }).warnings).toEqual([])
  })

  it("frames its output as untrusted and cleans manifest text", () => {
    const r = addState(manifest, "contacts", { id: "error", url: "/e" })
    const out = formatAdded(r, { screen: "contacts", id: "error", url: "/e‮evil", dryRun: false })
    expect(out.split("\n")[0]).toBe(`(${UNTRUSTED_HEADER})`)
    expect(out).not.toContain("‮")
    expect(out).toContain("next: npm run stavy:scan -- --keys contacts/error")
    expect(formatAdded(r, { screen: "contacts", id: "error", url: "/e", dryRun: true })).toContain("would add")
  })
})

describe("stavy:state command", () => {
  const dir = mkdtempSync(join(tmpdir(), "stavy-state-"))
  const file = join(dir, "stavy.json")
  const run = (...a: string[]) => spawnSync(process.execPath, [join(repo, "scripts/state.mjs"), "--manifest", file, ...a], { encoding: "utf8" })

  it("--dry-run changes nothing, a real run writes, a second run refuses the duplicate", () => {
    writeFileSync(file, manifest)
    const dry = run("contacts", "error", "--url", "/e", "--dry-run")
    expect(dry.status).toBe(0)
    expect(dry.stdout).toContain("would add")
    expect(readFileSync(file, "utf8")).toBe(manifest)
    expect(run("contacts", "error", "--url", "/e", "--label", "Error").status).toBe(0)
    expect(JSON.parse(readFileSync(file, "utf8")).pages[0].states.map((s: any) => s.id)).toEqual(["empty", "error"])
    const again = run("contacts", "error", "--url", "/e")
    expect(again.status).toBe(1)
    expect(again.stderr).toContain("already has a state")
    expect(run("contacts", "error").status).toBe(2) // no --url: usage
  })
})
