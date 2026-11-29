import { describe, it, expect } from "vitest"
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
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
