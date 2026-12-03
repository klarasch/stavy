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
//   --include-reviews  keep rounds/, log/, comments.json and changes/*.md in stavy-content/ (by default they are
//                 removed from the build, right after it is made and before anything is served: they hold
//                 names, commit ids, comment URLs and the agent's notes)
//   --strip-changes  also remove changes/*.json, the checkpoint pictures (changes/<name>/) and build.json
//                 (commit, tag, hashes, branch name). They stay by default: the viewer's "what changed" needs them.
//   --dry-run     build nothing: list what the build output would contain, what would be removed
//                 and what the leak scan finds
//   --allow <rule>  let a leak-scan rule pass (repeatable): git-name git-email homedir cwd localhost
//                 private-ip aws-key github-token jwt private-key token bearer connection-string secret
//                 sourcemap extension symlink
//   --from-cache  don't capture: copy the local snapshot cache (.stavy/snapshots) into the
//                 build. Fast and needs no browser; the pictures are as fresh as your last scan.
// Any other flags go to scan (e.g. --workers 6, --strict).
import { existsSync, cpSync, rmSync, mkdirSync, writeFileSync } from "node:fs"
import { join, resolve, dirname } from "node:path"
import { spawnSync, spawn, execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { homedir } from "node:os"
import { buildEntriesIndex } from "./lib/entries-fs.mjs"
import { RULES, createDistServer, dirSize, kb, listenLocal, listTree, scanLeaks, scanWarnings, stripReviews, summariseTree } from "./lib/publish-check.mjs"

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
const stripChanges = argv.includes("--strip-changes")
const dryRun = argv.includes("--dry-run")
const allow = argv.flatMap((a, i) => (a === "--allow" && argv[i + 1] ? [argv[i + 1]] : []))
const passThrough = argv.filter((a, i) => !OWN.has(a) && !OWN.has(argv[i - 1]) && !["--skip-build", "--from-cache", "--include-reviews", "--strip-changes", "--dry-run"].includes(a))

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

/** Remove review history from the build (unless asked to keep it). Safe to call twice. */
function strip({ dry }) {
  const r = stripReviews(dist, { include: includeReviews, dryRun: dry, stripChanges })
  const verb = dry ? "would remove" : "removed"
  if (includeReviews) say("--include-reviews: review history (rounds/, log/, comments.json, changes/*.md) stays in the build")
  else if (r.removed.length) say(`${verb} review history from stavy-content/: ${r.removed.length} file(s), ${kb(dirSize(r.removed))} (rounds/, log/, comments.json, changes/*.md${stripChanges ? ", changes/, build.json" : ""}). Keep it with --include-reviews.`)
  else say("no review history in stavy-content/ to remove")
  return r
}

/** Scan the stripped build; exits non-zero on a leak. */
function checkBuild({ dry, removed, kept }) {
  const keptShown = summariseTree(kept).map((e) => `${e.name} ${e.files} file(s) ${kb(e.bytes)}`)
  if (keptShown.length) say(`stavy-content/ keeps: ${keptShown.join("; ")}`)
  if (!stripChanges && kept.some((f) => /^stavy-content\/(changes\/|build\.json$)/i.test(f.path)))
    say("kept on purpose and public if you deploy this: changes/*.json (commit ids, tag, hashes), the checkpoint pictures in changes/<name>/ (screenshots of every changed state) and build.json (branch name). Drop them with --strip-changes.")
  if (dry) {
    const gone = new Set(removed.map((f) => f.path))
    const tree = listTree(dist).filter((f) => !gone.has(f.path))
    say(`the build would contain ${tree.length} file(s), ${kb(dirSize(tree))}:`)
    for (const e of summariseTree(tree)) console.log(`  ${e.name.padEnd(28)} ${String(e.files).padStart(5)} file(s)  ${kb(e.bytes)}`)
  }
  const ctx = { name: gitOut("config", "user.name"), email: gitOut("config", "user.email"), home: homedir(), cwd: process.cwd() }
  for (const w of scanWarnings(ctx)) say(`warning: ${w}`)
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
  checkBuild({ dry: true, ...strip({ dry: true }) })
  process.exit(0)
}

if (!skipBuild) {
  say(`building — ${buildCmd}`)
  const r = spawnSync(buildCmd, { shell: true, stdio: "inherit" })
  if (r.status !== 0) process.exit(r.status ?? 1)
}
// Review history goes first, before anything is served or captured: from here on no step can leave it in dist/.
if (existsSync(dist)) strip({ dry: false })
const manifest = join(dist, "stavy.json")
if (!existsSync(manifest)) {
  console.error(`publish: ${manifest} not found — is --dist right, and does the build copy public/ (stavy.json, stavy/, stavy-content/)?`)
  process.exit(1)
}

// The viewer finds the per-entry decision and changelog files (stavy-content/decisions/, changelog/) through a
// listing, as a static host can not list a folder. Made here from what is really in dist/, after the strip.
mkdirSync(join(dist, "stavy-content"), { recursive: true })
writeFileSync(join(dist, "stavy-content", "entries.json"), JSON.stringify(buildEntriesIndex(join(dist, "stavy-content"))))

// Stamp the build with the commit and branch it was made from, so a comment
// made on the published viewer records the version it was made on.
if (!stripChanges) {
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
  checkBuild({ dry: false, ...stripReviews(dist, { include: includeReviews, stripChanges }) })
  say(`copied ${cache} into ${out} — deploy ${dist}. The viewer is at ${base || ""}/stavy/ (read-only there).`)
  process.exit(0)
}

/* ---------------- a minimal static server for the build (127.0.0.1 only) ---------------- */
const server = createDistServer(dist, base)
await listenLocal(server, port)
say(`serving ${dist} at http://localhost:${port}${base || "/"} (this computer only)`)

/* ---------------- capture every state into the build ---------------- */
const here = dirname(fileURLToPath(import.meta.url))
const scan = existsSync(join(here, "scan.mjs")) ? join(here, "scan.mjs") : resolve("scripts/stavy/scan.mjs")
const args = [scan, manifest, "--url", `http://localhost:${port}`, ...(base ? ["--app", base] : []), "--out", join(dist, "snapshots"), "--all", ...passThrough]
let code
try {
  code = await new Promise((ok) => spawn(process.execPath, args, { stdio: "inherit" }).on("close", ok))
} finally {
  server.close()
  stripReviews(dist, { include: includeReviews, stripChanges }) // belt and braces: whatever the capture did, no review history stays
}
if (code !== 0) {
  console.error("publish: the capture failed — the build is not ready to deploy")
  process.exit(code ?? 1)
}
checkBuild({ dry: false, ...stripReviews(dist, { include: includeReviews, stripChanges }) })
say(`done — deploy ${dist} to any static host. The viewer is at ${base || ""}/stavy/ (read-only there).`)
