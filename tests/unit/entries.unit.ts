import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { composeLog, entryName, parseEntryFile, parseEntryName, renderDecision, slugify, sortEntryNames } from "../../scripts/lib/entries.mjs"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { buildEntriesIndex, listEntryNames, writeEntry } from "../../scripts/lib/entries-fs.mjs"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { contentRefusal, isReviewPath } from "../../scripts/lib/content-fs.mjs"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { stripReviews } from "../../scripts/lib/publish-check.mjs"
import { parseDecision } from "../../src/stavy/home/sections"

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "stavy-entries-"))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))
const put = (rel: string, text = "x") => {
  mkdirSync(dirname(join(root, rel)), { recursive: true })
  writeFileSync(join(root, rel), text)
}

describe("entry names", () => {
  it("slugs are lowercase ASCII with hyphens, at most 60 characters", () => {
    expect(slugify("Rejecting an expense always asks for a reason")).toBe("rejecting-an-expense-always-asks-for-a-reason")
    expect(slugify("Škoda: č → c, ß & Ünï?!")).toBe("skoda-c-c-uni")
    expect(slugify("---")).toBe("entry")
    const long = slugify("word ".repeat(40))
    expect(long.length).toBeLessThanOrEqual(60)
    expect(long).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  })
  it("a collision gets a random 4-character suffix, never a counter", () => {
    const taken = new Set(["2026-10-17-pick-a.md"])
    const n = entryName("2026-10-17", "Pick A", taken)
    expect(n).toMatch(/^2026-10-17-pick-a-[a-z0-9]{4}\.md$/)
    // a second collision draws again
    const seq = ["aaaa", "bbbb"]
    const t2 = new Set(["2026-10-17-pick-a.md", "2026-10-17-pick-a-aaaa.md"])
    expect(entryName("2026-10-17", "Pick A", t2, () => seq.shift() as string)).toBe("2026-10-17-pick-a-bbbb.md")
  })
  it("sorts newest date first, ties by slug, and drops what is not an entry", () => {
    expect(sortEntryNames(["2026-10-09-b.md", "2026-10-17-z.md", "2026-10-17-a.md", "notes.md", "2026-10-09-a.md", "2026-10-17-a.md.bak"])).toEqual([
      "2026-10-17-a.md",
      "2026-10-17-z.md",
      "2026-10-09-a.md",
      "2026-10-09-b.md",
    ])
    expect(parseEntryName("2026-10-17-a-b.md")).toEqual({ date: "2026-10-17", slug: "a-b" })
    expect(parseEntryName("../2026-10-17-a.md")).toBeNull()
  })
})

describe("entry files", () => {
  it("a decision file round-trips through the viewer's parser", () => {
    const text = renderDecision({ title: "Rejecting asks for a reason", why: "Resubmitted unchanged", alternatives: "Optional comment", status: "superseded", supersededBy: "2026-10-20-two-approvers" })
    expect(text).toBe("# Rejecting asks for a reason\n\n**Why:** Resubmitted unchanged\n**Alternatives:** Optional comment\n**Status:** superseded\n**Superseded by:** 2026-10-20-two-approvers\n")
    const e = parseEntryFile(text, "2026-10-17-x.md")
    expect(e.title).toBe("Rejecting asks for a reason")
    const d = parseDecision({ title: `2026-10-17 — ${e.title}`, body: e.body })
    expect(d).toMatchObject({ date: "2026-10-17", why: "Resubmitted unchanged", alternatives: "Optional comment", status: "superseded", supersededBy: "2026-10-20-two-approvers" })
  })
  it("free text cannot add a heading or a field line", () => {
    const t = renderDecision({ title: "# T\n## x", why: "a\n**Status:** open\n## H" })
    expect(t.split("\n").filter((l) => l.startsWith("#"))).toHaveLength(1)
    expect(t.split("\n").filter((l) => l.startsWith("**Status:**"))).toHaveLength(1)
  })
  it("an entry without a heading gets its title from the name", () => {
    expect(parseEntryFile("- just a line\n", "2026-10-17-status-filter-board.md")).toEqual({ title: "status filter board", body: "- just a line" })
  })
  it("composes the log newest first, then the legacy file under 'Earlier'", () => {
    const md = composeLog("decisions", [{ name: "2026-10-17-b.md", text: "# B\n\n**Why:** y\n" }, { name: "2026-10-09-a.md", text: "# A\n" }], "# Decisions\n\nintro\n\n## 2026-10-01 — Old\n\n**Why:** z\n")
    expect(md.indexOf("2026-10-17 — B")).toBeLessThan(md.indexOf("2026-10-09 — A"))
    expect(md.indexOf("2026-10-09 — A")).toBeLessThan(md.indexOf("Earlier"))
    expect(md).toContain("## 2026-10-01 — Old")
    expect(composeLog("changelog", [], null)).toBe("# Changelog\n")
  })
})

describe("on disk", () => {
  it("lists entries newest first, ignores other names and non-files", () => {
    put("decisions/2026-10-09-a.md", "# A")
    put("decisions/2026-10-17-b.md", "# B")
    put("decisions/readme.md", "x")
    mkdirSync(join(root, "decisions/2026-10-18-folder.md"))
    expect(listEntryNames(root, "decisions")).toEqual(["2026-10-17-b.md", "2026-10-09-a.md"])
    expect(listEntryNames(root, "changelog")).toEqual([])
    put("changelog/2026-10-01-c.md", "# C")
    expect(buildEntriesIndex(root)).toEqual({ decisions: ["2026-10-17-b.md", "2026-10-09-a.md"], changelog: ["2026-10-01-c.md"], changes: [] })
  })
  it("lists checkpoint notes (changes/*.md) newest first, not the facts, folders or other names", () => {
    put("changes/2026-11-14-rbac-v1.md", "# v1")
    put("changes/2026-11-20-rbac-v2.md", "# v2")
    put("changes/2026-11-20-rbac-v2.json", "{}")
    put("changes/notes.md", "x")
    mkdirSync(join(root, "changes/2026-11-21-folder.md"))
    expect(buildEntriesIndex(root).changes).toEqual(["2026-11-20-rbac-v2.md", "2026-11-14-rbac-v1.md"])
  })
  it("writes a new file, never overwrites, and suffixes a same-day same-title entry", () => {
    const a = writeEntry(root, "decisions", "2026-10-17", "Same title", "# one\n")
    const b = writeEntry(root, "decisions", "2026-10-17", "Same title", "# two\n")
    expect(a.name).toBe("2026-10-17-same-title.md")
    expect(b.name).toMatch(/^2026-10-17-same-title-[a-z0-9]{4}\.md$/)
    expect(readFileSync(a.file, "utf8")).toBe("# one\n")
  })
})

describe("the dev writer and publish treat the new folders as ordinary content", () => {
  it("allows decisions/ and changelog/ files, and keeps them out of the review-only paths", () => {
    mkdirSync(join(root, "stavy-content"), { recursive: true })
    const c = join(root, "stavy-content")
    for (const rel of ["decisions/2026-10-17-x.md", "changelog/2026-10-17-x.md", "decisions.md"]) {
      expect(contentRefusal(c, join(c, rel)), rel).toBeNull()
      expect(isReviewPath(c, join(c, rel)), rel).toBe(false)
    }
  })
  it("a build keeps decisions/ and changelog/ when it strips review history", () => {
    put("stavy-content/decisions/2026-10-17-x.md")
    put("stavy-content/changelog/2026-10-17-x.md")
    put("stavy-content/rounds/r.json")
    const r = stripReviews(root, {})
    expect(r.removed.map((f: { path: string }) => f.path)).toEqual(["stavy-content/rounds/r.json"])
    expect(existsSync(join(root, "stavy-content/decisions/2026-10-17-x.md"))).toBe(true)
    expect(existsSync(join(root, "stavy-content/changelog/2026-10-17-x.md"))).toBe(true)
  })
})

describe("stavy:decide", () => {
  // @ts-expect-error plain ES module
  const load = () => import("../../scripts/decide.mjs")
  it("writes the file, refuses nothing it should keep, and prints no sequence number", async () => {
    const { decide } = await load()
    const now = new Date(2026, 9, 17, 10, 0)
    const r = decide(root, { title: "Rejecting an expense always asks for a reason", why: "Resubmitted unchanged", alternatives: "Optional comment", now })
    expect(r.name).toBe("2026-10-17-rejecting-an-expense-always-asks-for-a-reason.md")
    expect(readFileSync(r.file, "utf8")).toContain("**Status:** decided")
    const again = decide(root, { title: "Rejecting an expense always asks for a reason", why: "x", now })
    expect(again.name).toMatch(/-[a-z0-9]{4}\.md$/)
    expect(readFileSync(r.file, "utf8")).toContain("Resubmitted unchanged") // not overwritten
  })
  it("validates input", async () => {
    const { decide } = await load()
    expect(() => decide(root, { title: " ", why: "x" })).toThrow(/title/)
    expect(() => decide(root, { title: "t", why: "" })).toThrow(/--why/)
    expect(() => decide(root, { title: "t", why: "x", status: "maybe" })).toThrow(/--status/)
    expect(() => decide(root, { title: "t", why: "x", supersededBy: "../../etc" })).toThrow(/--superseded-by/)
    expect(decide(root, { title: "t", why: "x", supersededBy: "2026-10-20-new" }) && readFileSync(join(root, "decisions", listEntryNames(root, "decisions")[0]), "utf8")).toContain("**Status:** superseded")
  })
  it("refuses to write through a link out of the content folder", async () => {
    const { decide } = await load()
    const { symlinkSync } = await import("node:fs")
    const outside = mkdtempSync(join(tmpdir(), "stavy-out-"))
    symlinkSync(outside, join(root, "decisions"))
    expect(() => decide(root, { title: "t", why: "x" })).toThrow(/link|outside/)
    rmSync(outside, { recursive: true, force: true })
  })
})

describe("referencing a decision without a number", () => {
  it("resolves the full id or the bare slug; a slug that fits several lists them", async () => {
    // @ts-expect-error plain ES module
    const { resolveEntryRef, entryId } = await import("../../scripts/lib/entries.mjs")
    const names = ["2026-10-17-pick-a.md", "2026-10-09-pick-a.md", "2026-10-12-two-approvers.md"]
    expect(resolveEntryRef("2026-10-12-two-approvers", names)).toEqual({ kind: "match", name: "2026-10-12-two-approvers.md" })
    expect(resolveEntryRef("Two-Approvers.md", names)).toEqual({ kind: "match", name: "2026-10-12-two-approvers.md" })
    expect(resolveEntryRef("2026-10-09-pick-a", names)).toEqual({ kind: "match", name: "2026-10-09-pick-a.md" })
    expect(resolveEntryRef("pick-a", names)).toEqual({ kind: "ambiguous", names: ["2026-10-17-pick-a.md", "2026-10-09-pick-a.md"] })
    expect(resolveEntryRef("nope", names)).toEqual({ kind: "none" })
    expect(entryId("2026-10-17-pick-a.md")).toBe("2026-10-17-pick-a")
  })
  it("the composed document shows each id, and stavy:compose prints it without writing anything", async () => {
    // @ts-expect-error plain ES module
    const { composeFromDisk } = await import("../../scripts/compose.mjs")
    put("decisions/2026-10-17-b.md", "# B\n\n**Why:** y\n")
    put("decisions.md", "# Decisions\n\n## 2026-10-01 — Old\n\n**Why:** z\n")
    const md = composeFromDisk(root, "decisions")
    expect(md).toContain("`2026-10-17-b`")
    expect(md.indexOf("— B")).toBeLessThan(md.indexOf("Earlier"))
    const { spawnSync } = await import("node:child_process")
    const script = new URL("../../scripts/compose.mjs", import.meta.url).pathname
    const run = (...a: string[]) => spawnSync("node", [script, ...a, "--dir", root], { encoding: "utf8" })
    const before = readdirSync(root).sort()
    const r = run("decisions")
    expect(r.status).toBe(0)
    expect(r.stdout).toContain("## 2026-10-17 — B")
    expect(readdirSync(root).sort()).toEqual(before)
    expect(run("decisions", "--ref", "b").stdout).toContain("# B")
    put("decisions/2026-10-18-b.md", "# B again\n")
    const amb = run("decisions", "--ref", "b")
    expect(amb.status).toBe(2)
    expect(amb.stderr).toContain("2026-10-17-b")
    expect(amb.stderr).toContain("2026-10-18-b")
    const out = join(root, "out.md")
    expect(run("changelog", "--out", out).status).toBe(0)
    expect(run("changelog", "--out", out).status).toBe(2) // never overwrites
  })
})
