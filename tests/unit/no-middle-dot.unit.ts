import { execFileSync } from "node:child_process"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"

/*
 * House rule: the middle dot (U+00B7) is never a separator, in the viewer's
 * strings, the scripts' printed output, the skill, the docs or the changelog.
 * Use a comma, a dash, a slash or spacing. Written as an escape here so this
 * file passes its own check.
 */
const DOT = "·"
const ROOT = join(__dirname, "..", "..")
const SCAN = ["src/stavy", "scripts", "skill", "docs", "CHANGELOG.md", "README.md", "SPEC.md"]
const TEXT = /\.(tsx?|mjs|js|cjs|css|md|json|csv|html|txt)$/

/**
 * Files that may contain the character, with the reason. Empty today: the one
 * place that has to recognise it (scripts/lib/checkpoint.mjs, which still reads
 * log lines written with the old separator) spells it as an escape.
 */
const ALLOW: Record<string, string> = {}

function walk(p: string, out: string[]) {
  const s = statSync(p)
  if (s.isDirectory()) {
    for (const n of readdirSync(p)) if (n !== "node_modules" && !n.startsWith(".")) walk(join(p, n), out)
  } else if (TEXT.test(p)) out.push(p)
}

describe("no middle dot", () => {
  it(`no ${JSON.stringify(SCAN)} file contains U+00B7`, () => {
    // Tracked files only, so a person's untracked scratch notes or reports do not fail the build;
    // outside a git checkout (a release tree) fall back to walking the folders.
    let files: string[] = []
    try {
      const out = execFileSync("git", ["ls-files", "-z", "--", ...SCAN], { cwd: ROOT, encoding: "utf8" })
      files = out.split("\0").filter((f) => f && TEXT.test(f)).map((f) => join(ROOT, f))
    } catch {
      files = []
    }
    if (!files.length) {
      for (const s of SCAN) {
        try {
          walk(join(ROOT, s), files)
        } catch {
          /* a folder an install may not have */
        }
      }
    }
    expect(files.length).toBeGreaterThan(20)
    const hits = files.flatMap((f) => {
      const rel = relative(ROOT, f)
      if (ALLOW[rel]) return []
      return readFileSync(f, "utf8")
        .split("\n")
        .flatMap((line, i) => (line.includes(DOT) ? [`${rel}:${i + 1}: ${line.trim().slice(0, 100)}`] : []))
    })
    expect(hits).toEqual([])
  })
})
