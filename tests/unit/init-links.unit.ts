import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const repoRoot = fileURLToPath(new URL("../..", import.meta.url))
let tmp: string
let rel: string // an unpacked release, as the download gives it
let app: string
let outside: string

const put = (root: string, p: string, text: string) => {
  mkdirSync(dirname(join(root, p)), { recursive: true })
  writeFileSync(join(root, p), text)
}
const init = (...args: string[]) => spawnSync("node", [join(rel, "scripts/init.mjs"), app, ...args], { encoding: "utf8" })
const tree = (d: string): string[] => (existsSync(d) ? readdirSync(d, { recursive: true }).map(String).sort() : [])

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "stavy-init-"))
  rel = join(tmp, "stavy")
  for (const d of ["scripts", "skill", "docs", "spec"]) cpSync(join(repoRoot, d), join(rel, d), { recursive: true })
  for (const f of ["SPEC.md", "CHANGELOG.md", "LICENSE", "package.json"]) cpSync(join(repoRoot, f), join(rel, f))
  put(rel, "dist-viewer/index.html", "<div id=root></div>")
  put(rel, "RELEASE.json", JSON.stringify({ version: "0.0.0", commit: "a".repeat(40) }))
  app = join(tmp, "app")
  put(app, "package.json", JSON.stringify({ name: "acme-app", scripts: {} }))
  outside = join(tmp, "outside")
  mkdirSync(outside)
})
afterEach(() => rmSync(tmp, { recursive: true, force: true }))

describe("init does not write its create-once files through a link (G4)", () => {
  const cases: Array<[string, () => void]> = [
    ["public/stavy.json -> outside (dangling)", () => { mkdirSync(join(app, "public")); symlinkSync(join(outside, "manifest.json"), join(app, "public/stavy.json")) }],
    ["public/stavy-content -> outside", () => { mkdirSync(join(app, "public")); symlinkSync(join(outside, "content"), join(app, "public/stavy-content")) }],
    [".gitignore -> outside", () => { put(outside, "rc.txt", "keep\n"); symlinkSync(join(outside, "rc.txt"), join(app, ".gitignore")) }],
  ]
  for (const [name, setup] of cases)
    for (const dry of [false, true])
      it(`${name}${dry ? " (dry run)" : ""}`, () => {
        setup()
        const before = tree(outside)
        const text = existsSync(join(outside, "rc.txt")) ? readFileSync(join(outside, "rc.txt"), "utf8") : null
        const r = init(...(dry ? ["--dry-run"] : []))
        expect(r.status, r.stdout + r.stderr).not.toBe(0)
        expect(r.stderr).toMatch(/symbolic link/)
        expect(tree(outside)).toEqual(before)
        if (text !== null) expect(readFileSync(join(outside, "rc.txt"), "utf8")).toBe(text)
        expect(existsSync(join(app, "STAVY.md"))).toBe(false)
      })
})

describe("init says what it kept (D4)", () => {
  it("names an existing stavy:scan it did not replace, with the line it would have written, and a base left unused", () => {
    put(app, "package.json", JSON.stringify({ name: "acme-app", scripts: { "stavy:scan": "echo my own scan" } }))
    put(app, "vite.config.ts", 'export default { base: "/proto/" }\n')
    const r = init()
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toContain("kept your existing stavy:scan")
    expect(r.stdout).toContain("it would have written: node scripts/stavy/scan.mjs public/stavy.json --url http://localhost:5173 --app /proto/")
    expect(r.stdout).toMatch(/base path \/proto\/.*not used/)
    expect(JSON.parse(readFileSync(join(app, "package.json"), "utf8")).scripts["stavy:scan"]).toBe("echo my own scan")
  })
  it("says nothing about scan when it wrote it", () => {
    const r = init()
    expect(r.stdout).not.toContain("kept your existing")
  })
})
