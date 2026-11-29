import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
// @ts-expect-error plain ES module shipped to adopters as-is
import { scanLeaks, stripReviews, listTree } from "../../scripts/lib/publish-check.mjs"

const root = fileURLToPath(new URL("../..", import.meta.url))
let dist: string
const put = (rel: string, text: string | Buffer = "x") => {
  mkdirSync(dirname(join(dist, rel)), { recursive: true })
  writeFileSync(join(dist, rel), text)
}
beforeEach(() => {
  dist = mkdtempSync(join(tmpdir(), "stavy-pub-"))
})
afterEach(() => rmSync(dist, { recursive: true, force: true }))

describe("review history in a build", () => {
  beforeEach(() => {
    put("stavy-content/index.json", "{}")
    put("stavy-content/boards/a.json", "{}")
    put("stavy-content/docs/d.md", "# d")
    put("stavy-content/rounds/2026-01-01-ana.json", "{}")
    put("stavy-content/log/2026-01-01.md", "- x")
    put("stavy-content/changes/2026-01-01-v1.md", "note")
    put("stavy-content/changes/2026-01-01-v1/a.webp", "img")
    put("stavy-content/changes/2026-01-01-v1.json", "{}")
  })

  it("removes rounds/, log/ and changes/*.md, and says what it kept", () => {
    const { removed, kept } = stripReviews(dist)
    expect(removed.map((f: { path: string }) => f.path).sort()).toEqual(["stavy-content/changes/2026-01-01-v1.md", "stavy-content/log/2026-01-01.md", "stavy-content/rounds/2026-01-01-ana.json"])
    expect(kept.map((f: { path: string }) => f.path)).toContain("stavy-content/boards/a.json")
    expect(existsSync(join(dist, "stavy-content/rounds"))).toBe(false)
    expect(existsSync(join(dist, "stavy-content/log"))).toBe(false)
    expect(existsSync(join(dist, "stavy-content/changes/2026-01-01-v1.md"))).toBe(false)
    expect(existsSync(join(dist, "stavy-content/docs/d.md"))).toBe(true)
  })

  it("keeps everything with include, and deletes nothing in a dry run", () => {
    expect(stripReviews(dist, { include: true }).removed).toEqual([])
    expect(existsSync(join(dist, "stavy-content/rounds/2026-01-01-ana.json"))).toBe(true)
    expect(stripReviews(dist, { dryRun: true }).removed).toHaveLength(3)
    expect(existsSync(join(dist, "stavy-content/rounds/2026-01-01-ana.json"))).toBe(true)
  })
})

describe("the leak scan", () => {
  const ctx = { name: "Ada Lovelace", email: "ada@corp.example", home: "/Users/adal", cwd: "/Users/adal/work/proto" }
  const rules = (f: Array<{ rule: string }>) => [...new Set(f.map((x) => x.rule))].sort()

  it("passes a clean build", () => {
    put("index.html", "<div>hello</div>")
    put("assets/app.js", "console.log(1)")
    put("stavy-content/index.json", '{"product":{"name":"Demo"}}')
    put("snapshots/a.webp", Buffer.from([1, 2, 3]))
    expect(scanLeaks(dist, ctx)).toEqual([])
  })

  it("finds the git identity, paths, local hosts, private ranges and credentials", () => {
    put("a.json", '{"author":"Ada Lovelace","by":"ada@corp.example"}')
    put("b.js", 'const p="/Users/adal/work/proto/src/App.tsx";fetch("http://localhost:5173/x");const h="10.1.2.3"')
    put("c.txt", "AKIAABCDEFGHIJKLMNOP ghp_" + "a".repeat(36) + " eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghij")
    put("d.md", "-----BEGIN RSA PRIVATE KEY-----\nMIIE")
    const found = scanLeaks(dist, ctx)
    expect(rules(found)).toEqual(["aws-key", "cwd", "git-email", "git-name", "github-token", "homedir", "jwt", "localhost", "private-ip", "private-key"])
    const secrets = found.filter((f: { rule: string }) => ["aws-key", "github-token", "jwt"].includes(f.rule)).map((f: { detail: string }) => f.detail).join(" ")
    expect(secrets).not.toContain("ABCDEFGHIJKLMNOP")
  })

  it("flags files outside the extension allowlist and symlinks, unless allowed", () => {
    put("run.sh", "echo")
    put("page.php", "<?php")
    symlinkSync("/etc/hosts", join(dist, "hosts.txt"))
    const found = scanLeaks(dist, ctx)
    expect(found.filter((f: { rule: string }) => f.rule === "extension").map((f: { file: string }) => f.file).sort()).toEqual(["page.php", "run.sh"])
    expect(rules(found)).toContain("symlink")
    expect(rules(scanLeaks(dist, ctx, ["extension", "symlink"]))).toEqual([])
  })

  it("--allow <rule> lets exactly that rule pass", () => {
    put("app.js", 'fetch("http://localhost:3000")')
    expect(rules(scanLeaks(dist, ctx))).toEqual(["localhost"])
    expect(scanLeaks(dist, ctx, ["localhost"])).toEqual([])
  })

  it("lists a tree without following links", () => {
    put("a/b.txt", "x")
    expect(listTree(dist).map((f: { path: string }) => f.path)).toEqual(["a/b.txt"])
  })
})

describe("stavy:publish --dry-run", () => {
  it("lists the tree, builds nothing and removes nothing", () => {
    const d = mkdtempSync(join(tmpdir(), "stavy-pubcli-"))
    try {
      mkdirSync(join(d, "dist/stavy-content/rounds"), { recursive: true })
      writeFileSync(join(d, "dist/stavy-content/rounds/r.json"), "{}")
      writeFileSync(join(d, "dist/stavy.json"), "{}")
      writeFileSync(join(d, "dist/index.html"), "<p>x</p>")
      const out = execFileSync("node", [join(root, "scripts/publish.mjs"), "--dry-run", "--dist", join(d, "dist")], { cwd: d, encoding: "utf8" })
      expect(out).toContain("would remove")
      expect(out).toContain("leak scan: nothing found")
      expect(existsSync(join(d, "dist/stavy-content/rounds/r.json"))).toBe(true)
    } finally {
      rmSync(d, { recursive: true, force: true })
    }
  })
})
