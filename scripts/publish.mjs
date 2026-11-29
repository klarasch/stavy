#!/usr/bin/env node
// Stavy publish — make a static build that carries its own snapshots.
//
// Snapshots are a cache and stay out of git, so a deployable build has to make
// them: build the app, serve the build on a local port, capture every state
// against it (the same scan the dev viewer uses, `--all`), and write the
// snapshots into the build output. The result is plain static files — the
// prototype, the viewer, stavy.json, stavy-content/ and snapshots/ — that any
// static host serves. The published viewer is read-only: editing needs the dev
// server; reviewers' comments stay in their browser and travel as a link or a
// .md file the designer imports locally.
//
//   node scripts/stavy/publish.mjs [--build "npm run build"] [--dist dist] [--base /] [--port 4179] [--skip-build]
//
//   --build       the app's build command (default: npm run build)
//   --dist        the build output folder (default: dist)
//   --base        path the app is served under, as in the build's base (default: /)
//   --port        local port for the capture (default: 4179)
//   --skip-build  capture against an existing build
//   --include-reviews  keep rounds/, log/ and changes/*.md in stavy-content/ (by default they are removed
//                 from the build: they hold names, commit ids, comment URLs and the agent's notes)
//   --dry-run     build nothing: list what the build output would contain, what would be removed
//                 and what the leak scan finds
//   --allow <rule>  let a leak-scan rule pass (repeatable): git-name git-email homedir cwd localhost
//                 private-ip aws-key github-token jwt private-key extension symlink
//   --from-cache  don't capture: copy the local snapshot cache (.stavy/snapshots) into the
//                 build. Fast and needs no browser; the pictures are as fresh as your last scan.
// Any other flags go to scan (e.g. --workers 6, --strict).
import { createServer } from "node:http"
import { createReadStream, existsSync, statSync, cpSync, rmSync, mkdirSync, writeFileSync } from "node:fs"
import { extname, join, resolve, sep, dirname } from "node:path"
import { spawnSync, spawn, execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { homedir } from "node:os"
import { RULES, dirSize, kb, listTree, scanLeaks, stripReviews, summariseTree } from "./lib/publish-check.mjs"

const argv = process.argv.slice(2)
const OWN = new Set(["--build", "--dist", "--base", "--port", "--allow"])
const opt = (name, def) => {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : def
}
const buildCmd = opt("--build", "npm run build")
const dist = resolve(opt("--dist", "dist"))
const base = ("/" + opt("--base", "/").replace(/^\/+|\/+$/g, "")).replace(/\/$/, "") // "" or "/x"
const port = Number(opt("--port", 4179))
const skipBuild = argv.includes("--skip-build")
const fromCache = argv.includes("--from-cache")
const includeReviews = argv.includes("--include-reviews")
const dryRun = argv.includes("--dry-run")
const allow = argv.flatMap((a, i) => (a === "--allow" && argv[i + 1] ? [argv[i + 1]] : []))
const passThrough = argv.filter((a, i) => !OWN.has(a) && !OWN.has(argv[i - 1]) && !["--skip-build", "--from-cache", "--include-reviews", "--dry-run"].includes(a))

const say = (s) => console.log(`publish: ${s}`)

for (const a of allow) {
  if (!RULES.includes(a)) {
    console.error(`publish: unknown --allow ${a}. Rules: ${RULES.join(", ")}`)
    process.exit(2)
  }
}

const gitOut = (...args) => {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
  } catch {
    return ""
  }
}

/** Remove review history from the build (unless asked to keep it) and scan it; exits non-zero on a leak. */
function checkBuild({ dry }) {
  const { removed, kept } = stripReviews(dist, { include: includeReviews, dryRun: dry })
  const verb = dry ? "would remove" : "removed"
  if (includeReviews) say("--include-reviews: review history (rounds/, log/, changes/*.md) stays in the build")
  else if (removed.length) say(`${verb} review history from stavy-content/: ${removed.length} file(s), ${kb(dirSize(removed))} (rounds/, log/, changes/*.md). Keep it with --include-reviews.`)
  else say("no review history in stavy-content/ to remove")
  const keptShown = summariseTree(kept).map((e) => `${e.name} ${e.files} file(s) ${kb(e.bytes)}`)
  if (keptShown.length) say(`stavy-content/ keeps: ${keptShown.join("; ")}`)
  if (dry) {
    const gone = new Set(removed.map((f) => f.path))
    const tree = listTree(dist).filter((f) => !gone.has(f.path))
    say(`the build would contain ${tree.length} file(s), ${kb(dirSize(tree))}:`)
    for (const e of summariseTree(tree)) console.log(`  ${e.name.padEnd(28)} ${String(e.files).padStart(5)} file(s)  ${kb(e.bytes)}`)
  }
  const ctx = { name: gitOut("config", "user.name"), email: gitOut("config", "user.email"), home: homedir(), cwd: process.cwd() }
  const leaks = scanLeaks(dist, ctx, allow).filter((l) => !(dry && removed.some((r) => r.path === l.file)))
  if (leaks.length) {
    console.error(`publish: the build is not safe to deploy. The leak scan found ${leaks.length} thing(s):`)
    for (const l of leaks.slice(0, 40)) console.error(`  [${l.rule}] ${l.file}  ${l.detail}`)
    if (leaks.length > 40) console.error(`  … and ${leaks.length - 40} more`)
    console.error(`Fix the source, or accept one on purpose with --allow <rule> (${[...new Set(leaks.map((l) => l.rule))].join(", ")}).`)
    process.exit(3)
  }
  say(`leak scan: nothing found in ${dist}${allow.length ? ` (allowed: ${allow.join(", ")})` : ""}`)
}

if (dryRun) {
  if (!existsSync(dist)) {
    say(`--dry-run: ${dist} does not exist yet; nothing to list. A real run would build with — ${buildCmd}`)
    process.exit(0)
  }
  say(`--dry-run: nothing is built, written or removed. Listing the existing ${dist}.`)
  checkBuild({ dry: true })
  process.exit(0)
}

if (!skipBuild) {
  say(`building — ${buildCmd}`)
  const r = spawnSync(buildCmd, { shell: true, stdio: "inherit" })
  if (r.status !== 0) process.exit(r.status ?? 1)
}
const manifest = join(dist, "stavy.json")
if (!existsSync(manifest)) {
  console.error(`publish: ${manifest} not found — is --dist right, and does the build copy public/ (stavy.json, stavy/, stavy-content/)?`)
  process.exit(1)
}

// Stamp the build with the commit and branch it was made from, so a comment
// made on the published viewer records the version it was made on.
{
  const git = (...args) => {
    try {
      return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
    } catch {
      return ""
    }
  }
  const commit = git("rev-parse", "--short", "HEAD")
  const branch = git("rev-parse", "--abbrev-ref", "HEAD")
  const stamp = { ...(commit ? { commit } : {}), ...(branch && branch !== "HEAD" ? { branch } : {}), builtAt: new Date().toISOString() }
  mkdirSync(join(dist, "stavy-content"), { recursive: true })
  writeFileSync(join(dist, "stavy-content", "build.json"), JSON.stringify(stamp, null, 2) + "\n")
  say(commit ? `stamped the build with ${commit}${stamp.branch ? ` (${stamp.branch})` : ""}` : "not a git repo: the build carries no commit")
}

if (fromCache) {
  const cache = [resolve(".stavy/snapshots"), resolve("public/snapshots")].find((d) => existsSync(join(d, "index.json")))
  if (!cache) {
    console.error("publish: no snapshot cache (.stavy/snapshots/index.json) — run npm run stavy:scan first, or publish without --from-cache")
    process.exit(1)
  }
  const out = join(dist, "snapshots")
  if (resolve(cache) !== resolve(out)) {
    rmSync(out, { recursive: true, force: true })
    cpSync(cache, out, { recursive: true })
  }
  checkBuild({ dry: false })
  say(`copied ${cache} into ${out} — deploy ${dist}. The viewer is at ${base || ""}/stavy/ (read-only there).`)
  process.exit(0)
}

/* ---------------- a minimal static server for the build ---------------- */
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".md": "text/markdown; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8",
}
const server = createServer((req, res) => {
  let path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname)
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
await new Promise((ok) => server.listen(port, ok))
say(`serving ${dist} at http://localhost:${port}${base || "/"}`)

/* ---------------- capture every state into the build ---------------- */
const here = dirname(fileURLToPath(import.meta.url))
const scan = existsSync(join(here, "scan.mjs")) ? join(here, "scan.mjs") : resolve("scripts/stavy/scan.mjs")
const args = [scan, manifest, "--url", `http://localhost:${port}`, ...(base ? ["--app", base] : []), "--out", join(dist, "snapshots"), "--all", ...passThrough]
const code = await new Promise((ok) => spawn(process.execPath, args, { stdio: "inherit" }).on("close", ok))
server.close()
if (code !== 0) {
  console.error("publish: the capture failed — the build is not ready to deploy")
  process.exit(code ?? 1)
}
checkBuild({ dry: false })
say(`done — deploy ${dist} to any static host. The viewer is at ${base || ""}/stavy/ (read-only there).`)
