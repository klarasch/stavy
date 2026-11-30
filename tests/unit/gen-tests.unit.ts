import { describe, expect, it } from "vitest"
import { spawnSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { transformSync } from "esbuild"

const script = fileURLToPath(new URL("../../scripts/gen-tests.mjs", import.meta.url))

// An installed layout: the script at scripts/stavy/gen-tests.mjs, the manifest at public/stavy.json,
// run exactly as the stavy:tests npm script runs it.
function repo(manifest: unknown) {
  const dir = mkdtempSync(join(tmpdir(), "stavy-gen-"))
  mkdirSync(join(dir, "scripts/stavy"), { recursive: true })
  mkdirSync(join(dir, "public"))
  copyFileSync(script, join(dir, "scripts/stavy/gen-tests.mjs"))
  writeFileSync(join(dir, "public/stavy.json"), JSON.stringify(manifest))
  return dir
}
const run = (dir: string) =>
  spawnSync("node", ["scripts/stavy/gen-tests.mjs", "public/stavy.json", "--out", "tests/stavy"], { cwd: dir, encoding: "utf8" })

const base = (over: Record<string, unknown> = {}, step: Record<string, unknown> = {}, pageOver: Record<string, unknown> = {}) => ({
  version: "0.1",
  product: { name: "Acme" },
  pages: [{ id: "inbox", label: "Inbox", url: "/inbox", fidelity: "interactive", ...pageOver }],
  scenarios: [
    {
      id: "flow",
      label: "Flow",
      steps: [
        { page: "inbox", title: "Open", target: "Go" },
        { page: "inbox", title: "Saving", via: "click", target: "Saved", ...step },
        { page: "inbox", title: "Done" },
      ],
      ...over,
    },
  ],
})
const PAYLOAD = "import(`node:fs`).then(f=>f.writeFileSync(`PWNED`,`1`))//"
function check(dir: string, name = "flow") {
  const text = readFileSync(join(dir, `tests/stavy/${name}.spec.ts`), "utf8")
  expect(() => transformSync(text, { loader: "ts" })).not.toThrow()
  for (const line of text.split("\n")) expect(line.trimStart().startsWith("import(`node")).toBe(false)
  return text
}

describe("gen-tests", () => {
  it("reads the manifest path from its first argument (installed layout)", () => {
    const dir = repo(base())
    const r = run(dir)
    expect(r.status, r.stderr).toBe(0)
    expect(existsSync(join(dir, "tests/stavy/flow.spec.ts"))).toBe(true)
  })

  for (const sep of ["\n", "\r", " ", " "]) {
    it(`a step title with ${JSON.stringify(sep)} stays inside the comment/literal`, () => {
      const dir = repo(base({}, { title: `Saving${sep}${PAYLOAD}` }))
      expect(run(dir).status).toBe(0)
      check(dir)
    })
  }

  it("a page url with a quote and code stays a string", () => {
    const dir = repo(base({}, {}, { url: `");${PAYLOAD};("` }))
    expect(run(dir).status).toBe(0)
    check(dir)
  })

  it("a refs entry with a newline stays in its comment", () => {
    const dir = repo(base({ refs: [`a\n${PAYLOAD}`] }))
    expect(run(dir).status).toBe(0)
    check(dir)
  })

  it("a label and a note cannot leave their literals", () => {
    const dir = repo(base({ label: `x"\n${PAYLOAD}\n"` }, { note: `n"+${PAYLOAD}+"` }))
    expect(run(dir).status).toBe(0)
    check(dir)
  })

  it("skips a scenario whose id is not plain words, exits non-zero, writes nothing outside --out", () => {
    const dir = repo(base({ id: "../../escaped-id" }))
    const r = run(dir)
    expect(r.status).not.toBe(0)
    expect(r.stderr).toContain("skipped")
    expect(existsSync(join(dir, "escaped-id.spec.ts"))).toBe(false)
    expect(existsSync(join(dir, "tests/escaped-id.spec.ts"))).toBe(false)
    expect(readdirSync(dir).sort()).toEqual(["public", "scripts", "tests"])
    expect(readdirSync(join(dir, "tests/stavy"))).toEqual([])
  })

  it("still writes the good scenarios when one is skipped", () => {
    const m = base()
    m.scenarios.push({ ...m.scenarios[0], id: "Bad Id" })
    const dir = repo(m)
    expect(run(dir).status).not.toBe(0)
    expect(existsSync(join(dir, "tests/stavy/flow.spec.ts"))).toBe(true)
  })
})
