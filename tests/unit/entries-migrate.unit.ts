import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
// @ts-expect-error plain ES module shipped to adopters as-is
import { splitLegacy, planKind, applyPlan } from "../../scripts/lib/entries-migrate.mjs"
// @ts-expect-error plain ES module shipped to adopters as-is
import { listEntryNames } from "../../scripts/lib/entries-fs.mjs"
// @ts-expect-error plain ES module shipped to adopters as-is
import { composeLog } from "../../scripts/lib/entries.mjs"

const script = fileURLToPath(new URL("../../scripts/migrate.mjs", import.meta.url))
const DECISIONS = `# Decisions

Design decisions made in conversation.

## 2026-10-17 — Rejecting an expense always asks for a reason

**Why:** Employees resubmitted.
**Alternatives:** An optional comment.
**Status:** decided

## 2026-10-12 — Managers approve up to 500

**Why:** Matches policy.
**Status:** decided

## No date here

**Why:** older
`
const CHANGELOG = `# Changelog

## 2026-10-18

- **Approval story** board added.

## 2026-10-18

- Second section, same day.

## 2026-10-14

- Status filter board.
`
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "stavy-mig-"))
  mkdirSync(join(dir, "stavy-content"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))
const c = () => join(dir, "stavy-content")
const run = (...args: string[]) => spawnSync("node", [script, ...args, "--dir", c()], { encoding: "utf8", cwd: dir })

describe("splitting a legacy file", () => {
  it("makes one entry per ## section, dated from the heading", () => {
    const e = splitLegacy("decisions", DECISIONS)
    expect(e.map((x: any) => [x.date, x.title])).toEqual([
      ["2026-10-17", "Rejecting an expense always asks for a reason"],
      ["2026-10-12", "Managers approve up to 500"],
      [null, "No date here"],
    ])
    expect(e[0].body).toContain("**Why:** Employees resubmitted.")
  })
  it("a changelog section that is only a date becomes 'Changes' on that date", () => {
    expect(splitLegacy("changelog", CHANGELOG).map((x: any) => [x.date, x.title])).toEqual([["2026-10-18", "Changes"], ["2026-10-18", "Changes"], ["2026-10-14", "Changes"]])
  })
})

describe("npm run stavy:migrate -- --decisions / --changelog", () => {
  it("is a dry run by default: nothing is written, names are shown", () => {
    writeFileSync(join(c(), "decisions.md"), DECISIONS)
    const r = run("--decisions")
    expect(r.status).toBe(0)
    expect(r.stdout).toContain("dry run")
    expect(r.stdout).toContain("2026-10-17-rejecting-an-expense-always-asks-for-a-reason.md")
    expect(r.stdout).toContain("no date in the heading")
    expect(existsSync(join(c(), "decisions"))).toBe(false)
    expect(existsSync(join(c(), "decisions.md"))).toBe(true)
  })
  it("--write splits it, keeps the old file as decisions.md.migrated, and the log reads the same afterwards", () => {
    writeFileSync(join(c(), "decisions.md"), DECISIONS)
    const r = run("--decisions", "--write")
    expect(r.status, r.stderr).toBe(0)
    expect(existsSync(join(c(), "decisions.md"))).toBe(false)
    expect(readFileSync(join(c(), "decisions.md.migrated"), "utf8")).toBe(DECISIONS)
    const names = listEntryNames(c(), "decisions")
    // the undated section stays last: it is dated like the entry above it
    expect(names).toEqual(["2026-10-17-rejecting-an-expense-always-asks-for-a-reason.md", "2026-10-12-managers-approve-up-to-500.md", "2026-10-12-no-date-here.md"])
    expect(names).toHaveLength(3)
    expect(readFileSync(join(c(), "decisions", names[0]), "utf8")).toBe("# Rejecting an expense always asks for a reason\n\n**Why:** Employees resubmitted.\n**Alternatives:** An optional comment.\n**Status:** decided\n")
    const md = composeLog("decisions", names.map((name: string) => ({ name, text: readFileSync(join(c(), "decisions", name), "utf8") })))
    expect(md).toContain("**Why:** Matches policy.")
  })
  it("same-day sections get a hash suffix, never a counter, and a re-run finds nothing to do", () => {
    writeFileSync(join(c(), "changelog.md"), CHANGELOG)
    expect(run("--changelog", "--write").status).toBe(0)
    const names = listEntryNames(c(), "changelog")
    expect(names).toHaveLength(3)
    expect(names.filter((n: string) => n.startsWith("2026-10-18-changes"))).toHaveLength(2)
    expect(names.some((n: string) => /-(2|02|1)\.md$/.test(n))).toBe(false)
    expect(names.some((n: string) => /^2026-10-18-changes-[a-z0-9]{4}\.md$/.test(n))).toBe(true)
    const again = run("--changelog", "--write")
    expect(again.stdout).toContain("nothing to do")
    expect(listEntryNames(c(), "changelog")).toEqual(names)
  })
  it("the dry run names exactly the files a write creates", () => {
    writeFileSync(join(c(), "changelog.md"), CHANGELOG)
    const plan = planKind(c(), "changelog", "2026-12-03").entries.map((e: any) => e.name).sort()
    run("--changelog", "--write")
    expect(listEntryNames(c(), "changelog").sort()).toEqual(plan)
  })
  it("never overwrites an entry file that exists, and refuses when decisions.md.migrated is already there", () => {
    writeFileSync(join(c(), "decisions.md"), DECISIONS)
    mkdirSync(join(c(), "decisions"))
    writeFileSync(join(c(), "decisions", "2026-10-12-managers-approve-up-to-500.md"), "# mine\n")
    expect(run("--decisions", "--write").status).toBe(0)
    expect(readFileSync(join(c(), "decisions", "2026-10-12-managers-approve-up-to-500.md"), "utf8")).toBe("# mine\n")
    expect(listEntryNames(c(), "decisions")).toHaveLength(4)
    writeFileSync(join(c(), "decisions.md"), DECISIONS)
    const r = run("--decisions", "--write")
    expect(r.status).toBe(1)
    expect(r.stderr).toContain("already exists")
  })
  it("needs a clean git tree to write, or --allow-dirty", () => {
    const git = (...a: string[]) => execFileSync("git", ["-c", "user.email=a@b.c", "-c", "user.name=t", ...a], { cwd: dir, stdio: "ignore" })
    git("init", "-q")
    writeFileSync(join(c(), "decisions.md"), DECISIONS)
    git("add", "."), git("commit", "-q", "-m", "x")
    writeFileSync(join(c(), "decisions.md"), DECISIONS + "\n## 2026-10-20 — Late\n\n**Why:** w\n")
    const bad = run("--decisions", "--write")
    expect(bad.status).toBe(1)
    expect(bad.stderr).toContain("uncommitted")
    expect(existsSync(join(c(), "decisions.md"))).toBe(true)
    expect(readdirSync(c())).not.toContain("decisions")
    expect(run("--decisions", "--write", "--allow-dirty").status).toBe(0)
  })
  it("with nothing to migrate it says so, and a file with no sections stays where it is", () => {
    expect(run("--decisions").stdout).toContain("nothing to do")
    writeFileSync(join(c(), "decisions.md"), "# Decisions\n\nnone yet\n")
    run("--decisions", "--write")
    expect(existsSync(join(c(), "decisions.md"))).toBe(true)
  })
})

describe("publish drops the *.migrated backups", () => {
  it("is covered with the strip step", async () => {
    // @ts-expect-error plain ES module
    const { stripReviews } = await import("../../scripts/lib/publish-check.mjs")
    const dist = mkdtempSync(join(tmpdir(), "stavy-pub-"))
    mkdirSync(join(dist, "stavy-content"), { recursive: true })
    writeFileSync(join(dist, "stavy-content/decisions.md.migrated"), "x")
    writeFileSync(join(dist, "stavy-content/index.json"), "{}")
    stripReviews(dist, { include: true })
    expect(existsSync(join(dist, "stavy-content/decisions.md.migrated"))).toBe(false)
    expect(existsSync(join(dist, "stavy-content/index.json"))).toBe(true)
    rmSync(dist, { recursive: true, force: true })
  })
})
