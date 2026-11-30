import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
// @ts-expect-error plain ES module shipped to adopters as-is
import { scanLeaks, scanWarnings, stripReviews, listTree, isReviewFile, createDistServer, listenLocal, RULES } from "../../scripts/lib/publish-check.mjs"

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

describe("N12: what the strip and the scan used to miss", () => {
  const ctx = { name: "Ada Lovelace", email: "ada@corp.example", home: "/Users/adal", cwd: "/Users/adal/work/proto" }
  const rules = (f: Array<{ rule: string }>) => [...new Set(f.map((x) => x.rule))].sort()

  it("removes the old comments.json and matches review paths in any case", () => {
    put("stavy-content/comments.json", '{"comments":[{"author":"Dana"}]}')
    put("stavy-content/Rounds/2026-01-01-ana.json", "{}")
    put("stavy-content/LOG/2026-01-01.md", "- x")
    put("stavy-content/changes/2026-01-01-v1.MD", "note")
    put("stavy-content/boards/a.json", "{}")
    const { removed } = stripReviews(dist)
    expect(removed.map((f: { path: string }) => f.path).sort()).toEqual(["stavy-content/LOG/2026-01-01.md", "stavy-content/Rounds/2026-01-01-ana.json", "stavy-content/changes/2026-01-01-v1.MD", "stavy-content/comments.json"].sort())
    expect(isReviewFile("stavy-content/comments.json")).toBe(true)
    expect(isReviewFile("stavy-content/COMMENTS.JSON")).toBe(true)
    expect(listTree(join(dist, "stavy-content")).map((f: { path: string }) => f.path)).toEqual(["boards/a.json"])
  })

  it("--strip-changes also drops changes/*.json, the checkpoint pictures and build.json", () => {
    put("stavy-content/changes/2026-01-01-v1.json", '{"commit":"abc"}')
    put("stavy-content/changes/2026-01-01-v1/a.webp", "img")
    put("stavy-content/build.json", '{"branch":"secret-feature"}')
    put("stavy-content/index.json", "{}")
    const keep = stripReviews(dist)
    expect(keep.kept.map((f: { path: string }) => f.path)).toEqual(expect.arrayContaining(["stavy-content/changes/2026-01-01-v1.json", "stavy-content/changes/2026-01-01-v1/a.webp", "stavy-content/build.json"]))
    const gone = stripReviews(dist, { stripChanges: true })
    expect(listTree(join(dist, "stavy-content")).map((f: { path: string }) => f.path)).toEqual(["index.json"])
    expect(gone.removed).toHaveLength(3)
  })

  it("flags .map files unless --allow sourcemap", () => {
    put("assets/app.js.map", '{"sources":["src/App.tsx"]}')
    expect(rules(scanLeaks(dist, ctx))).toEqual(["sourcemap"])
    expect(scanLeaks(dist, ctx, ["sourcemap"])).toEqual([])
    expect(RULES).toContain("sourcemap")
  })

  const hits: Array<[string, string]> = [
    ["github-token", "github_pat_" + "A1b2C3d4E5".repeat(3) + "_xx"],
    ["token", "sk-ant-api03-" + "a1B2c3D4".repeat(4)],
    ["token", "sk-proj-" + "a1B2c3D4e5".repeat(3)],
    ["token", "xoxb-1234567890-abcdefghij"],
    ["token", "AIza" + "SyA-1234567890abcdefghijklmnopqrstu".slice(0, 35)],
    ["token", "glpat-" + "abcdEFGH1234ijklMNOP"],
    ["token", "npm_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8".slice(0, 36)],
    ["bearer", 'headers: {"Authorization": "Bearer abcdef0123456789xyz"}'],
    ["connection-string", "postgres://app:hunter2pw@db.internal:5432/prod"],
    ["private-key", "-----BEGIN PGP PRIVATE KEY BLOCK-----\nlQdG"],
    ["secret", 'const cfg = {password: "hunter2-long"}'],
    ["secret", "api_key=abcd1234efgh"],
    ["secret", 'clientSecret: "s3cr3t-value"'],
    ["localhost", 'fetch("http://localhost/api")'],
  ]
  for (const [rule, text] of hits)
    it(`finds ${rule}: ${text.slice(0, 24)}…`, () => {
      put("a.js", text)
      const f = scanLeaks(dist, ctx)
      expect(rules(f)).toContain(rule)
      const full = text.match(/[A-Za-z0-9_-]{24,}/)?.[0]
      if (full && rule !== "localhost") expect(f.map((x: { detail: string }) => x.detail).join(" ")).not.toContain(full)
    })

  it("does not flag design-token props, and real secret shapes in a token field still hit", () => {
    for (const ok of ['<Box token="primary-500"/>', '<i data-token="spacing-4"/>', 'designToken="color-primary"', 'const a={token: "--ps-accent"}', "t.ProgressType=t.ProgressToken=t.createMessageConnection=t.NullLogger"])
      {
        put("a.js", ok)
        expect(scanLeaks(dist, ctx), ok).toEqual([])
      }
    for (const bad of ['const a={token: "a1B2c3D4e5F6g7H8i9"}', "authToken=Zx9Yw8Vu7Ts6Rq5Po4Nm", 'csrfToken: "AbCd1234EfGh5678IjKl"']) {
      put("a.js", bad)
      const f = scanLeaks(dist, ctx)
      expect(rules(f), bad).toContain("secret")
      const detail = f.map((x: { detail: string }) => x.detail).join(" ")
      expect(detail).toMatch(/token/i)
      expect(detail).not.toMatch(/a1B2c3D4|Zx9Yw8|AbCd1234/)
    }
    put("a.js", 'const cfg = {password: "hunter2-long"}')
    expect(scanLeaks(dist, ctx)[0].detail).toContain("password")
  })

  it("does not flag ordinary minified UI code", () => {
    put("a.js", 'const a={type:"password",label:"Password",token:e.token,password:r.password,placeholder:"Enter your password",skeleton:"sk-circle"};x.secret=y')
    expect(scanLeaks(dist, ctx)).toEqual([])
  })

  it("matches the git name in any case, and warns when it is too short to scan for", () => {
    put("a.json", '{"by":"ADA LOVELACE"}')
    expect(rules(scanLeaks(dist, ctx))).toEqual(["git-name"])
    expect(scanWarnings({ name: "Al", email: "a@b" })).toEqual([expect.stringMatching(/git user\.name.*shorter than 4/)])
    expect(scanWarnings(ctx)).toEqual([])
    expect(scanWarnings({ name: "", email: "a@b" })).toEqual([expect.stringMatching(/no git user\.name/)])
  })

  it("the capture server listens on 127.0.0.1 only", async () => {
    put("index.html", "<p>x</p>")
    const server = createDistServer(dist, "")
    await listenLocal(server, 0)
    try {
      expect(server.address().address).toBe("127.0.0.1")
    } finally {
      server.close()
    }
  })
})

describe("N12: a failed capture leaves no unstripped build", () => {
  it("strips review files before serving, and they are gone when the capture fails", () => {
    const d = mkdtempSync(join(tmpdir(), "stavy-pubfail-"))
    try {
      mkdirSync(join(d, "dist/stavy-content/rounds"), { recursive: true })
      writeFileSync(join(d, "dist/stavy-content/rounds/r.json"), '{"author":"Dana"}')
      writeFileSync(join(d, "dist/stavy-content/comments.json"), '{"author":"Dana"}')
      writeFileSync(join(d, "dist/stavy.json"), "{ not json")
      writeFileSync(join(d, "dist/index.html"), "<p>x</p>")
      let status = 0
      try {
        execFileSync("node", [join(root, "scripts/publish.mjs"), "--skip-build", "--dist", join(d, "dist"), "--port", String(45000 + Math.floor(Math.random() * 10000))], { cwd: d, encoding: "utf8", stdio: "pipe", timeout: 60000 })
      } catch (e: any) {
        status = e.status
      }
      expect(status).not.toBe(0)
      expect(existsSync(join(d, "dist/stavy-content/rounds"))).toBe(false)
      expect(existsSync(join(d, "dist/stavy-content/comments.json"))).toBe(false)
    } finally {
      rmSync(d, { recursive: true, force: true })
    }
  })
})
