import { describe, it, expect } from "vitest"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { tmpdir } from "node:os"
import { join } from "node:path"
// @ts-expect-error plain ES module
import { checksumLine, findSymlinks, verifyBlock } from "../../scripts/lib/release-check.mjs"

describe("release integrity", () => {
  it("finds symlinks, including through directories, and nothing else", () => {
    const d = mkdtempSync(join(tmpdir(), "stavy-rel-"))
    try {
      mkdirSync(join(d, "a/b"), { recursive: true })
      writeFileSync(join(d, "a/b/f.txt"), "x")
      expect(findSymlinks(d)).toEqual([])
      symlinkSync("/etc/hosts", join(d, "a/b/link"))
      symlinkSync("..", join(d, "up"))
      expect(findSymlinks(d)).toEqual(["a/b/link", "up"])
    } finally {
      rmSync(d, { recursive: true, force: true })
    }
  })

  it("writes a line `shasum -a 256 -c` accepts", () => {
    const d = mkdtempSync(join(tmpdir(), "stavy-rel-"))
    try {
      writeFileSync(join(d, "stavy.tgz"), "bytes")
      const line = checksumLine(join(d, "stavy.tgz"), "stavy.tgz")
      expect(line).toBe(`${createHash("sha256").update("bytes").digest("hex")}  stavy.tgz\n`)
    } finally {
      rmSync(d, { recursive: true, force: true })
    }
  })

  it("puts the hash and a version-tagged URL in the notes", () => {
    const n = verifyBlock({ version: "0.5.0", hash: "abc123", nightly: false })
    expect(n).toContain("abc123")
    expect(n).toContain("/releases/download/v0.5.0/stavy.tgz")
    expect(n).toContain("shasum -a 256 -c")
    expect(verifyBlock({ version: "0.5.0-nightly.1.x", hash: "h", nightly: true })).toContain("/download/nightly/stavy.tgz")
  })
})

describe("download snippets in the docs", () => {
  const read = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8")
  it("never download into the app repo, and show the nightly variant", () => {
    for (const f of ["README.md", "docs/ADOPTION.md", "docs/MONDAY.md", "docs/UPDATING.md"]) {
      const text = read(f)
      for (const block of text.match(/```bash\n[\s\S]*?```/g) ?? []) {
        if (!block.includes("curl -fL")) continue
        expect(block, f).toMatch(/cd \.\.|not inside the repo/)
        expect(block, f).not.toMatch(/-o stavy-nightly/)
      }
      expect(text, f).toMatch(/V=nightly/)
    }
  })
})
