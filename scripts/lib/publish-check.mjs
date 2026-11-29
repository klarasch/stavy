// What `stavy:publish` may put on a public URL: drop review history by
// default, then scan the finished build for things that should not leave the
// machine. Pure file-system functions, no build, no network.
import { existsSync, lstatSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs"
import { extname, join, relative, sep } from "node:path"

const posix = (p) => p.split(sep).join("/")

/** Every file under `root` as { path (posix, relative), bytes }, sorted. Symlinks are listed, not followed. */
export function listTree(root) {
  const out = []
  const go = (d) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name)
      const st = lstatSync(p)
      if (st.isDirectory()) go(p)
      else out.push({ path: posix(relative(root, p)), bytes: st.size, link: st.isSymbolicLink() })
    }
  }
  if (existsSync(root)) go(root)
  return out
}

/** Review history inside a build's stavy-content/: rounds/, log/ and the written checkpoint notes changes/*.md. */
export const isReviewFile = (rel) => /^stavy-content\/(rounds\/|log\/|changes\/[^/]+\.md$)/.test(rel)

/**
 * Remove review history from `dist/stavy-content/` unless `include`. With `dryRun` nothing is deleted.
 * Returns { removed, kept } (lists of { path, bytes } under stavy-content/).
 */
export function stripReviews(dist, { include = false, dryRun = false } = {}) {
  const all = listTree(join(dist, "stavy-content")).map((f) => ({ ...f, path: `stavy-content/${f.path}` }))
  const removed = include ? [] : all.filter((f) => isReviewFile(f.path))
  const kept = all.filter((f) => !removed.includes(f))
  if (!dryRun) {
    for (const f of removed) rmSync(join(dist, f.path), { force: true })
    for (const d of ["rounds", "log"]) {
      const p = join(dist, "stavy-content", d)
      if (!include && existsSync(p) && !listTree(p).length) rmSync(p, { recursive: true, force: true })
    }
  }
  return { removed, kept }
}

export const ALLOWED_EXTENSIONS = new Set([".js", ".css", ".html", ".json", ".md", ".webp", ".png", ".jpg", ".jpeg", ".gif", ".svg", ".woff2", ".woff", ".txt", ".ico", ".map"])
const BINARY = new Set([".webp", ".png", ".jpg", ".jpeg", ".gif", ".woff2", ".woff", ".ico"])

/** Rule names, as `--allow <name>` takes them. */
export const RULES = ["git-name", "git-email", "homedir", "cwd", "localhost", "private-ip", "aws-key", "github-token", "jwt", "private-key", "extension", "symlink"]

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const PATTERNS = [
  ["localhost", /\b(?:localhost|127\.0\.0\.1):\d/],
  ["private-ip", /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/],
  ["aws-key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["github-token", /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ["jwt", /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/],
  ["private-key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
]

/**
 * Scan a finished build. `ctx`: { name, email, home, cwd } (any may be empty),
 * `allow`: rule names to ignore. Returns findings { file, rule, detail } (at
 * most 3 per file and rule), nothing read from outside `dist`.
 */
export function scanLeaks(dist, ctx = {}, allow = []) {
  const skip = new Set(allow)
  const rules = [...PATTERNS]
  if (ctx.email) rules.push(["git-email", new RegExp(esc(ctx.email), "i")])
  if (ctx.name && ctx.name.length >= 4) rules.push(["git-name", new RegExp(esc(ctx.name))])
  if (ctx.home && ctx.home.length > 3 && ctx.home !== "/") rules.push(["homedir", new RegExp(esc(ctx.home))])
  if (ctx.cwd && ctx.cwd.length > 3 && ctx.cwd !== "/") rules.push(["cwd", new RegExp(esc(ctx.cwd))])
  const findings = []
  for (const f of listTree(dist)) {
    const ext = extname(f.path).toLowerCase()
    if (f.link && !skip.has("symlink")) findings.push({ file: f.path, rule: "symlink", detail: "a symbolic link in the build" })
    if (!ALLOWED_EXTENSIONS.has(ext) && !skip.has("extension")) findings.push({ file: f.path, rule: "extension", detail: ext || "(no extension)" })
    if (f.link || BINARY.has(ext)) continue
    let text
    try {
      text = readFileSync(join(dist, f.path), "utf8")
    } catch {
      continue
    }
    const seen = {}
    for (const [rule, re] of rules) {
      if (skip.has(rule)) continue
      const m = re.exec(text)
      if (!m) continue
      const global = new RegExp(re.source, re.flags.includes("i") ? "gi" : "g")
      for (const hit of text.matchAll(global)) {
        if ((seen[rule] = (seen[rule] ?? 0) + 1) > 3) break
        const line = text.slice(0, hit.index).split("\n").length
        // Never print a secret in full: the first characters say what it was.
        const shown = ["aws-key", "github-token", "jwt", "private-key"].includes(rule) ? hit[0].slice(0, 8) + "…" : hit[0]
        findings.push({ file: f.path, rule, detail: `line ${line}: ${shown}` })
      }
    }
  }
  return findings
}

export const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`)
export const dirSize = (files) => files.reduce((n, f) => n + f.bytes, 0)

/** Count of files and bytes under each top-level folder of the tree. */
export function summariseTree(files) {
  const by = new Map()
  for (const f of files) {
    const top = f.path.includes("/") ? f.path.split("/")[0] + "/" : f.path
    const e = by.get(top) ?? { files: 0, bytes: 0 }
    e.files++
    e.bytes += f.bytes
    by.set(top, e)
  }
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([name, e]) => ({ name, ...e }))
}
export const isDir = (p) => existsSync(p) && statSync(p).isDirectory()
