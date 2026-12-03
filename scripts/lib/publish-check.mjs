// What `stavy:publish` may put on a public URL: drop review history by
// default, then scan the finished build for things that should not leave the
// machine. Pure file-system functions, no build, no network.
import { createServer } from "node:http"
import { createReadStream, existsSync, lstatSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs"
import { extname, join, relative, resolve, sep } from "node:path"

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

/**
 * Review history inside a build's stavy-content/: rounds/, log/, the written checkpoint notes changes/*.md and the
 * old single comments.json. Matched in any letter case (a case-insensitive disk makes `Rounds/` the same folder).
 * With `stripChanges` also the checkpoint facts and pictures (changes/) and build.json (the branch name).
 */
export const isReviewFile = (rel, { stripChanges = false } = {}) =>
  /^stavy-content\/(rounds\/|log\/|changes\/[^/]+\.md$|comments\.json$)/i.test(rel) || (stripChanges && /^stavy-content\/(changes\/|build\.json$)/i.test(rel))

/**
 * Remove review history from `dist/stavy-content/` unless `include`. With `dryRun` nothing is deleted.
 * Returns { removed, kept } (lists of { path, bytes } under stavy-content/).
 */
export function stripReviews(dist, { include = false, dryRun = false, stripChanges = false } = {}) {
  const content = join(dist, "stavy-content")
  const all = listTree(content).map((f) => ({ ...f, path: `stavy-content/${f.path}` }))
  const removed = include ? [] : all.filter((f) => isReviewFile(f.path, { stripChanges }))
  // The old decisions.md / changelog.md that stavy:migrate keeps as *.migrated: its entries are public as files now.
  const backups = all.filter((f) => /^stavy-content\/(decisions|changelog)\.md\.migrated$/i.test(f.path))
  const kept = all.filter((f) => !removed.includes(f) && !backups.includes(f))
  if (!dryRun) {
    for (const f of backups) rmSync(join(dist, f.path), { force: true })
    for (const f of removed) rmSync(join(dist, f.path), { force: true })
    if (!include && existsSync(content))
      for (const name of readdirSync(content)) {
        const p = join(content, name)
        if (/^(rounds|log|changes)$/i.test(name) && lstatSync(p).isDirectory() && !listTree(p).length) rmSync(p, { recursive: true, force: true })
      }
  }
  return { removed, kept }
}

export const ALLOWED_EXTENSIONS = new Set([".js", ".css", ".html", ".json", ".md", ".webp", ".png", ".jpg", ".jpeg", ".gif", ".svg", ".woff2", ".woff", ".txt", ".ico"])
const BINARY = new Set([".webp", ".png", ".jpg", ".jpeg", ".gif", ".woff2", ".woff", ".ico"])

/** Rule names, as `--allow <name>` takes them. */
export const RULES = ["git-name", "git-email", "homedir", "cwd", "localhost", "private-ip", "aws-key", "github-token", "jwt", "private-key", "token", "bearer", "connection-string", "secret", "sourcemap", "extension", "symlink"]

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const PATTERNS = [
  ["localhost", /\b(?:localhost|127\.0\.0\.1)(?::\d|\/)/],
  ["private-ip", /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/],
  ["aws-key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["github-token", /\bgh[pousr]_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{22,}/],
  // sk- keys: needs a digit so CSS class names like "sk-fading-circle-dot" pass. Slack, Google, GitLab and npm tokens.
  ["token", /\bsk-ant-[\w-]{20,}|\bsk-(?=[\w-]*\d)[\w-]{20,}|\bxox[abpr]-[A-Za-z0-9-]{10,}|\bAIza[\w-]{35}|\bglpat-[\w-]{20,}|\bnpm_[A-Za-z0-9]{36}\b/],
  ["bearer", /\bAuthorization["']?\s*[:=]\s*["']?Bearer\s+[\w.~+/-]{8,}/i],
  ["connection-string", /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@"'<>]+:[^\s@/"'<>]{3,}@[^\s"'<>]+/i],
  // A name that holds a secret, then a quoted value of 6+ characters without spaces, or an unquoted one with a digit
  // (so `token:e.token` and `type:"password"` in a bundle pass). The first group is the name; findings print it, never the value.
  ["secret", /(\w*(?:password|passwd|secret|api[_-]?key))["']?\s*[:=]\s*(?:["'][^"'\s]{6,}["']|(?=[\w+/=-]*\d)[\w+/=-]{8,})/i],
  // A bare `token` is also a design-token prop (token="primary-500", data-token, token: "--ps-accent"), so its value must look
  // like a secret: 16+ characters of one run (no "-"-separated words), with a letter and a digit.
  ["secret", /(\w*token)["']?\s*[:=]\s*(?:["'](?=[\w+/=.]*\d)(?=[\w+/=.]*[A-Za-z])[\w+/=.]{16,}["']|(?=[\w+/]*\d)(?=[\w+/]*[A-Za-z])[\w+/]{16,}(?![\w+/.=-]))/i],
  ["jwt", /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/],
  ["private-key", /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/],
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
  if (ctx.name && ctx.name.length >= 4) rules.push(["git-name", new RegExp(esc(ctx.name), "i")])
  if (ctx.home && ctx.home.length > 3 && ctx.home !== "/") rules.push(["homedir", new RegExp(esc(ctx.home))])
  if (ctx.cwd && ctx.cwd.length > 3 && ctx.cwd !== "/") rules.push(["cwd", new RegExp(esc(ctx.cwd))])
  const findings = []
  for (const f of listTree(dist)) {
    const ext = extname(f.path).toLowerCase()
    if (f.link && !skip.has("symlink")) findings.push({ file: f.path, rule: "symlink", detail: "a symbolic link in the build" })
    if (ext === ".map" && !skip.has("sourcemap")) findings.push({ file: f.path, rule: "sourcemap", detail: "a source map ships the app's source" })
    else if (!ALLOWED_EXTENSIONS.has(ext) && ext !== ".map" && !skip.has("extension")) findings.push({ file: f.path, rule: "extension", detail: ext || "(no extension)" })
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
        const shown = rule === "secret" ? `${String(hit[1] ?? "").slice(0, 40)} = …` : ["aws-key", "github-token", "jwt", "private-key", "token", "bearer", "connection-string", "secret"].includes(rule) ? hit[0].slice(0, 8) + "…" : hit[0]
        findings.push({ file: f.path, rule, detail: `line ${line}: ${shown}` })
      }
    }
  }
  return findings
}

/** Things the scan cannot do with the context it has; printed before the result. */
export function scanWarnings(ctx = {}) {
  const out = []
  if (!ctx.name) out.push("no git user.name is set, so the build is not checked for your name")
  else if (ctx.name.length < 4) out.push(`git user.name "${ctx.name}" is shorter than 4 characters, so the build is not checked for it`)
  if (!ctx.email) out.push("no git user.email is set, so the build is not checked for your email")
  return out
}

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".md": "text/markdown; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8",
}

/** A minimal static server for the build, for the capture. Does not listen yet: use `listenLocal`. */
export function createDistServer(dist, base = "") {
  dist = resolve(dist)
  return createServer((req, res) => {
    let path
    try {
      path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname)
    } catch {
      return res.writeHead(400).end()
    }
    if (base && path.startsWith(base)) path = path.slice(base.length) || "/"
    let file = resolve(dist, "." + path)
    if (file !== dist && !file.startsWith(dist + sep)) return res.writeHead(403).end()
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html")
    // Client-side routes fall back to the app's index, as a static host's SPA rewrite would.
    if (!existsSync(file)) file = extname(path) ? "" : join(dist, "index.html")
    if (!file || !existsSync(file)) return res.writeHead(404).end()
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" })
    createReadStream(file).pipe(res)
  })
}

/** Listen on the loopback address only: the build is served for the capture and must not be reachable from the network. */
export const listenLocal = (server, port) => new Promise((ok, fail) => (server.once("error", fail), server.listen(port, "127.0.0.1", ok)))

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
