#!/usr/bin/env node
// Install Stavy into another repo — as an overlay — and update it later with
// the same command. Nothing under the target's src/ is touched: the viewer is
// a static folder in public/, the manifest a JSON file next to it, and the
// checks are a few scripts.
//
//   node /path/to/stavy/scripts/init.mjs ../my-prototype-repo [options]
//
//   --dir <name>   viewer folder under public/ (default: stavy, or what the lock says)
//   --name <text>  what this workspace covers: the product area or feature ("Event search"),
//                  not the repo. Only used for a new stavy.json.
//   --rebuild      rebuild the viewer even if dist-viewer/ matches this commit
//   --dry-run      report what would change, write nothing
//   --check        only report owned files the repo has edited (exit 1 if any);
//                  cheap enough for CI or a pre-commit hook
//   --force        take upstream's copy of edited files too
//   --allow-dirty  allow an uncommitted Stavy checkout, or an uncommitted target repo
//
// Stavy owns (replaced on every update, listed in .stavy/lock.json):
//   public/<dir>/                  the built viewer
//   scripts/stavy/                 validate, scan, migrate, gen-tests, the shared model (lib/), the dev
//                                  plugin (vite-plugin.mjs), the schemas
//   .claude/skills/<name>/SKILL.md the agent skill, composed with .stavy/SKILL.local.md
//   STAVY.md                       the rules, composed with .stavy/RULES.local.md
//   docs/STAVY-SPEC.md, docs/STAVY-UPDATING.md
// The repo owns everything else — public/stavy.json, public/stavy-content/ (boards, docs; scaffolded
// once, never overwritten), the snapshots cache (a .gitignore entry is added once) and
// .stavy/*.local.md included. See docs/UPDATING.md.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { dirname, relative, resolve, join } from "node:path"
import { fileURLToPath } from "node:url"
import {
  apply,
  assertNoLinks,
  changelogForUpdate,
  compareVersions,
  detectEdits,
  git,
  gitShow,
  isPrerelease,
  InstallRefused,
  LOCK,
  detectBase,
  initPathOf,
  updateScript,
  plan,
  readLock,
  safeDir,
  readRelease,
  RULES_LOCAL,
  SKILL_LOCAL,
  walk,
} from "./lib/install.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const src = resolve(here, "..")
const argv = process.argv.slice(2)
const opt = (name) => {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}
const flag = (name) => argv.includes(name)
const known = new Set(["--dir", "--name", "--rebuild", "--dry-run", "--check", "--force", "--allow-dirty"])
for (const a of argv) {
  if (a.startsWith("--") && !known.has(a)) {
    console.error(`init: unknown option ${a}`)
    process.exit(2)
  }
}
const check = flag("--check")
const dryRun = flag("--dry-run") || check
const force = flag("--force")
const positional = argv.filter((a, i) => !a.startsWith("--") && argv[i - 1] !== "--dir" && argv[i - 1] !== "--name")
const target = resolve(positional[0] ?? ".")
const say = (s = "") => console.log(s)
const die = (s) => {
  console.error(`\ninit: ${s}`)
  process.exit(1)
}

if (target === src) die("run this against the prototype repo, not the Stavy repo itself.")
if (!existsSync(join(target, "package.json"))) die(`no package.json in ${target} — point init at the prototype repo.`)

const lock = readLock(target)
const dir = (opt("--dir") ?? lock?.dir ?? "stavy").replace(/^\/+|\/+$/g, "")
if (!safeDir(dir)) die(`the viewer folder name ${JSON.stringify(dir)} is not allowed: use letters, digits, "." "_" "-" only (no slashes).`)
if (lock?.rejected?.length) {
  console.error(`\nwarning: ${LOCK} lists ${lock.rejected.length} entr${lock.rejected.length === 1 ? "y" : "ies"} Stavy does not own; they are ignored and will be dropped from the lock:`)
  for (const r of lock.rejected.slice(0, 10)) console.error(`  ${r}`)
  if (lock.rejected.length > 10) console.error(`  … and ${lock.rejected.length - 10} more`)
  console.error("  A real lock only lists files under public/<dir>/, scripts/stavy/, .claude/skills/<name>/, STAVY.md, docs/STAVY-* and .stavy/. Check the file's history in git.\n")
}
const legacy = !lock && existsSync(join(target, `public/${dir}/VERSION`))

// ---- which Stavy is this ---------------------------------------------------
// An unpacked release (RELEASE.json) is used as is: prebuilt, no git, no npm.
// A git checkout is where Stavy is developed, and builds its viewer.
const release = readRelease(src)
const pkgVersion = release?.version ?? JSON.parse(readFileSync(join(src, "package.json"), "utf8")).version
const commit = release ? release.commit : git(src, "rev-parse", "HEAD")
const upDirty = !release && commit ? !!git(src, "status", "--porcelain", "--untracked-files=no") : false
if (!release && !commit && !check) {
  die(`${src} is neither a Stavy release (no RELEASE.json) nor a git checkout. Download a release:
https://github.com/klarasch/stavy/releases (use a version tag, and check stavy.tgz.sha256)`)
}
if (upDirty && !flag("--allow-dirty") && !check) {
  die(`the Stavy checkout at ${src} has uncommitted changes. There is no commit to record,
so the next update couldn't show what changed. Commit first, or pass --allow-dirty.`)
}
const short = release ? `${pkgVersion} (${commit.slice(0, 12)})` : commit.slice(0, 12) + (upDirty ? "-dirty" : "")
const nightly = isPrerelease(pkgVersion)
const upstream = { version: pkgVersion, commit: commit + (upDirty ? "-dirty" : ""), ...(release ? { release: true } : {}), ...(nightly ? { channel: "nightly" } : {}) }

say(`${lock || legacy ? "Updating" : "Installing"} Stavy in ${target}`)
say(`  from ${src} @ ${short}${lock?.upstream?.commit ? ` (last taken: ${lock.upstream.commit.slice(0, 12)})` : ""}`)
if (nightly) say(`  nightly build ${pkgVersion} — not a release`)

const targetDirty = !check && git(target, "status", "--porcelain", "--untracked-files=no")
if (targetDirty) {
  if (!dryRun && !flag("--allow-dirty")) {
    die(`the repo at ${target} has uncommitted changes. The update rewrites the files Stavy owns
(including the composed skill/rules), so an uncommitted repo can't be told apart from your own
edits afterwards. Commit first, or pass --allow-dirty.`)
  }
  say("\n  Note: this repo has uncommitted changes. Commit first and the update is reviewable on its own.")
}

const last = lock?.upstream?.commit?.replace(/-dirty$/, "")
if (!check && release && lock && last !== commit && existsSync(join(src, "CHANGELOG.md"))) {
  const since = lock.upstream?.version
  const { sections, unreleased } = changelogForUpdate(readFileSync(join(src, "CHANGELOG.md"), "utf8"), since, pkgVersion)
  if (since && compareVersions(pkgVersion, since) < 0) say(`\n  Note: ${pkgVersion} is OLDER than the ${since} you last took.`)
  else if (sections.length || unreleased) {
    say(`\n  Stavy changes since ${since ?? "your last update"}:`)
    const lines = (body) => body.split("\n").forEach((l) => say(`    ${l}`))
    if (unreleased) {
      say("\n    ## Unreleased (not in any release yet)")
      lines(unreleased)
    }
    for (const s of sections) {
      say(`\n    ${s.heading}`)
      lines(s.body)
    }
    say("\n  Some of these may let you delete something local: a workaround Stavy has since absorbed.")
  }
} else if (!check && !release && last && last !== commit) {
  const log = git(src, "log", "--oneline", "--no-merges", `${last}..HEAD`)
  say(`\n  Stavy changes since ${last.slice(0, 12)}:`)
  if (log == null) say("    (can't reach that commit from this checkout — was it rewritten?)")
  else {
    const lines = log.split("\n").filter(Boolean)
    for (const l of lines.slice(0, 40)) say(`    ${l}`)
    if (lines.length > 40) say(`    … and ${lines.length - 40} more`)
    say("  Some of these may let you delete something local: a workaround Stavy has since absorbed.")
  }
}

// ---- the viewer: built from this commit ------------------------------------
const dist = join(src, "dist-viewer")
const stamp = join(src, "dist-viewer.commit")
const built = existsSync(stamp) ? readFileSync(stamp, "utf8").trim() : null
if (!check && !release && (flag("--rebuild") || !existsSync(join(dist, "index.html")) || upDirty || built !== commit)) {
  if (existsSync(join(src, "node_modules"))) {
    say("\n  building the viewer (vite build -c vite.viewer.config.ts)…")
    execFileSync("npx", ["vite", "build", "-c", "vite.viewer.config.ts", "--logLevel", "error"], { cwd: src, stdio: "inherit" })
    if (commit && !upDirty) writeFileSync(stamp, commit + "\n")
  } else if (existsSync(join(dist, "index.html"))) {
    say(`\n  Note: no node_modules in ${src}, so dist-viewer/ can't be rebuilt; using it as is.`)
  } else die(`no dist-viewer/ and no node_modules in ${src} to build one — run npm install there first.`)
}
if (!check && !existsSync(join(dist, "index.html"))) die(`no built viewer at ${dist} — run npm run build:viewer in ${src}.`)

// ---- what this release owns, and what the repo has changed -----------------
const p = plan({ src, target, dist, dir, version: short })
const edits = detectEdits({
  target,
  lock,
  want: p.files,
  dir,
  legacyShow: release ? null : (c, path) => gitShow(src, c, path),
  known: release && existsSync(join(src, "known-hashes.json")) ? JSON.parse(readFileSync(join(src, "known-hashes.json"), "utf8")) : null,
})

const whereItGoes = () => {
  say("  Where an edit belongs instead (docs/STAVY-UPDATING.md):")
  say(`    .claude/skills/*/SKILL.md → ${SKILL_LOCAL}   name, description, standing orders`)
  say(`    STAVY.md                  → ${RULES_LOCAL}   rules for this repo`)
  say("    public/<dir>/             → public/stavy.json (viewer.inspect, viewer.*) or a viewer.inspect.module")
  say("    scripts/stavy/*           → a script of your own that calls them")
  say("  If none of those can express it, that's a gap to report to Stavy, not to edit around.")
}

if (check) {
  const all = [...edits.edited, ...edits.unknown]
  if (!lock) say(`\n  No ${LOCK} yet — this repo was installed by an older init.`)
  if (!all.length) {
    say("\ninit --check: clean — no file Stavy owns is edited in this repo.")
    process.exit(0)
  }
  say("\ninit --check: this repo has edited files that Stavy owns:")
  for (const f of edits.edited) say(`    ${f}`)
  for (const f of edits.unknown) say(`    ${f}   (can't tell whether this is your edit or an older release)`)
  say()
  whereItGoes()
  process.exit(1)
}

if (edits.unknown.length && !force) {
  say(`\n  These files differ from this release, and without a record of what an earlier`)
  say(`  install wrote, I can't tell your edits from Stavy's changes:`)
  for (const f of edits.unknown) say(`    ${f}`)
  die(`nothing was written. Review them (move any local change into the local layer), then
re-run with --force to take this release's copies. From then on ${LOCK} makes this check exact.`)
}

// The files init creates once (or appends to) are written with plain fs calls: none may be, or sit under, a link.
// Checked before anything is written, in a dry run too.
try {
  assertNoLinks(target, ["public/stavy.json", "public/stavy-content/index.json", "public/stavy-content/boards/.gitkeep", "public/stavy-content/docs/.gitkeep", ".gitignore", "package.json"])
} catch (e) {
  if (!(e instanceof InstallRefused)) throw e
  die(e.message)
}

let result
try {
  result = apply({
    target,
    lock,
    want: p.files,
    groups: p.groups,
    edits,
    force,
    dryRun,
    upstream,
    meta: { dir, skill: p.skill },
  })
} catch (e) {
  if (!(e instanceof InstallRefused)) throw e
  die(e.message)
}

say(`\n${dryRun ? "Would change" : "Changed"}:`)
const viewerPrefix = `public/${dir}/`
const viewerWritten = result.written.filter((f) => f.startsWith(viewerPrefix))
if (viewerWritten.length) say(`  ~ ${viewerPrefix}  (${viewerWritten.length} files)`)
for (const f of result.written.filter((f) => !f.startsWith(viewerPrefix))) say(`  ~ ${f}`)
const viewerPruned = result.pruned.filter((f) => f.startsWith(viewerPrefix))
if (viewerPruned.length) say(`  - ${viewerPrefix}  (${viewerPruned.length} stale files)`)
for (const f of result.pruned.filter((f) => !f.startsWith(viewerPrefix))) say(`  - ${f}`)
if (!result.written.length && !result.pruned.length) say("  nothing — already on this release")
if (p.local.skill || p.local.rules) {
  say(`  (composed with ${[p.local.skill && SKILL_LOCAL, p.local.rules && RULES_LOCAL].filter(Boolean).join(" and ")})`)
}

// ---- the repo's own files: created once, never updated ---------------------
const created = []
const manifestPath = join(target, "public/stavy.json")
const UNNAMED = "Untitled feature"
if (!existsSync(manifestPath)) {
  const starter = {
    $schema: "../scripts/stavy/stavy.schema.json",
    version: "0.3",
    // Named after the feature this workspace covers, never the repo: one
    // prototype repo often holds several features, each with its own Home.
    product: { name: opt("--name") ?? UNNAMED, description: "" },
    viewer: { targetAttrs: ["data-testid", "data-proto"] },
    dimensions: [],
    pages: [
      {
        id: "home",
        label: "Home",
        description: "Replace me: the first screen of the prototype, at the URL it already has.",
        states: [{ id: "default", label: "Default", url: "/" }],
      },
    ],
    scenarios: [],
  }
  if (!dryRun) {
    mkdirSync(dirname(manifestPath), { recursive: true })
    writeFileSync(manifestPath, JSON.stringify(starter, null, 2) + "\n")
  }
  created.push("public/stavy.json (starter)")
}

const pkgPath = join(target, "package.json")
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"))
pkg.scripts ??= {}
// Relative when the checkout sits near the repo (../stavy), so the script works for teammates too.
const initRel = relative(target, join(src, "scripts/init.mjs")).split("\\").join("/")
const initPath = initRel.split("/").filter((s) => s === "..").length <= 3 ? initRel : join(src, "scripts/init.mjs")
// Best-effort: if the app is served under a non-root base (Vite `base`, Next
// `basePath`), bake `--app <base>` into the generated stavy:scan script so
// scan finds the app without the adopter having to discover the flag
// themselves (docs/ADOPTION.md "Dev server or deploy under a base path").
const detectBasePath = (dir) => {
  const candidates = ["vite.config.ts", "vite.config.js", "vite.config.mjs", "vite.config.cjs", "next.config.js", "next.config.mjs", "next.config.ts"]
  for (const f of candidates) {
    const p = join(dir, f)
    if (!existsSync(p)) continue
    const text = readFileSync(p, "utf8")
    // A base computed in code (env var, a helper) or with characters that don't belong in a shell word can't be
    // used here: say so rather than silently scanning the wrong URL.
    const d = detectBase(text)
    if (d) return { ...d, file: f }
  }
  return null
}
const detectedBase = detectBasePath(target)
const basePath = detectedBase?.base
const SNAPSHOTS = ".stavy/snapshots" // a cache outside public/, so a build never copies it into dist/
const want = {
  "stavy:validate": "node scripts/stavy/validate.mjs public/stavy.json --coverage",
  "stavy:scan": `node scripts/stavy/scan.mjs public/stavy.json${basePath ? ` --app ${basePath}` : ""} --out ${SNAPSHOTS}`,
  "stavy:migrate": "node scripts/stavy/migrate.mjs public/stavy.json",
  "stavy:format": "node scripts/stavy/format.mjs public/stavy.json",
  "stavy:publish": "node scripts/stavy/publish.mjs",
  "stavy:log": "node scripts/stavy/log.mjs",
  "stavy:decide": "node scripts/stavy/decide.mjs",
  "stavy:compose": "node scripts/stavy/compose.mjs --dir public/stavy-content",
  "stavy:address": "node scripts/stavy/address.mjs",
  "stavy:ls": "node scripts/stavy/ls.mjs --manifest public/stavy.json",
  "stavy:pick": "node scripts/stavy/pick.mjs --manifest public/stavy.json",
  "stavy:state": "node scripts/stavy/state.mjs --manifest public/stavy.json",
  "stavy:checkpoint": "node scripts/stavy/checkpoint.mjs",
  "stavy:doctor": "node scripts/stavy/doctor.mjs --manifest public/stavy.json",
  "stavy:tests": "node scripts/stavy/gen-tests.mjs public/stavy.json --out tests/stavy",
  "stavy:update": updateScript(initPath),
}
const added = Object.keys(want).filter((k) => !pkg.scripts[k])
// A script the repo already has is never replaced; say so, with what Stavy would have written.
const kept = Object.keys(want).filter((k) => k !== "stavy:update" && pkg.scripts[k] && pkg.scripts[k] !== want[k])
for (const k of added) pkg.scripts[k] = want[k]
// stavy:update follows the release you ran: an older one pointing at another
// folder (say ../stavy-0.3.0) would keep updating from that stale copy.
const oldUpdate = initPathOf(pkg.scripts["stavy:update"])
const repointed = !added.includes("stavy:update") && oldUpdate && oldUpdate !== initPath
if (repointed) pkg.scripts["stavy:update"] = want["stavy:update"]
if (added.length || repointed) {
  if (!dryRun) writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n")
  if (added.length) created.push(`package.json scripts: ${added.join(", ")}`)
  if (repointed) created.push(`stavy:update now runs ${initPath} (was ${oldUpdate})`)
  if (added.includes("stavy:scan") && basePath) created.push(`stavy:scan: detected base path ${basePath} in ${detectedBase.file} and added --app ${basePath}`)
}
for (const k of kept) say(`\n  kept your existing ${k} (it would have written: ${want[k]})`)
if (kept.includes("stavy:scan") && basePath && !String(pkg.scripts["stavy:scan"]).includes("--app"))
  say(`  ! ${detectedBase.file} sets base path ${basePath}, which is not used by your stavy:scan (it has no --app ${basePath}); scan may look at the wrong URL.`)
if (detectedBase && !detectedBase.base)
  say(`\n! ${detectedBase.file} sets a base path Stavy can't use (it's computed, or has characters other than letters, digits . / _ -). If the app isn't served at /, add --app <base> to the stavy:scan script, e.g. --app /my-prototype.`)
// Authored content lives next to the manifest: scaffolded once, never overwritten.
const contentDir = join(dirname(manifestPath), "stavy-content")
const contentRel = relative(target, contentDir).split("\\").join("/")
const scaffold = [
  [join(contentDir, "index.json"), JSON.stringify({ boards: [], docs: [] }, null, 2) + "\n"],
  [join(contentDir, "boards/.gitkeep"), ""],
  [join(contentDir, "docs/.gitkeep"), ""],
]
const scaffolded = []
for (const [file, text] of scaffold) {
  if (existsSync(file) || (file.endsWith(".gitkeep") && existsSync(dirname(file)) && readdirSync(dirname(file)).length)) continue
  if (!dryRun) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
  }
  scaffolded.push(relative(target, file).split("\\").join("/"))
}
if (scaffolded.length) created.push(`${contentRel}/ (${scaffolded.filter((f) => !f.endsWith(".gitkeep")).map((f) => f.split("/").pop()).join(", ") || "folders"}, boards/, docs/)`)

// Snapshots are a cache the dev viewer and `scan` regenerate: keep them out of git.
const snapshotsRel2 = SNAPSHOTS
const ignoreFile = join(target, ".gitignore")
const ignoreText = existsSync(ignoreFile) ? readFileSync(ignoreFile, "utf8") : ""
const isIgnored = () => {
  try {
    execFileSync("git", ["check-ignore", "-q", `${snapshotsRel2}/index.json`], { cwd: target, stdio: "ignore" })
    return true
  } catch {
    const bare = snapshotsRel2.replace(/\/+$/, "")
    return ignoreText.split(/\r?\n/).some((l) => [bare, `${bare}/`, `/${bare}`, `/${bare}/`].includes(l.trim()))
  }
}
if (!isIgnored()) {
  if (!dryRun) writeFileSync(ignoreFile, `${ignoreText}${ignoreText && !ignoreText.endsWith("\n") ? "\n" : ""}\n# Stavy snapshot cache (regenerated by the dev viewer / scripts/stavy/scan.mjs)\n${snapshotsRel2}/\n`)
  created.push(`.gitignore: ${snapshotsRel2}/`)
}

// validate keeps the last count of screens with no fidelity rung here (it prints that line only when the count changes).
const cacheRel = ".stavy/cache"
const ignoreNow = existsSync(ignoreFile) ? readFileSync(ignoreFile, "utf8") : ""
if (!ignoreNow.split(/\r?\n/).some((l) => [cacheRel, `${cacheRel}/`, `/${cacheRel}`, `/${cacheRel}/`, ".stavy/cache/*"].includes(l.trim()))) {
  if (!dryRun) writeFileSync(ignoreFile, `${ignoreNow}${ignoreNow && !ignoreNow.endsWith("\n") ? "\n" : ""}${cacheRel}/\n`)
  created.push(`.gitignore: ${cacheRel}/`)
}

if (existsSync(join(target, "public/snapshots")))
  say(`\n! Snapshots are in public/snapshots, so a build copies them into dist/. Move the cache out of public/:
    vite.config:   stavy({ root: "public", snapshots: "${SNAPSHOTS}" })
    package.json:  add --out ${SNAPSHOTS} to stavy:scan
    then:          rm -rf public/snapshots && npm run stavy:scan`)

if (created.length) {
  say(`\n${dryRun ? "Would create" : "Created"} (yours from now on — updates never touch these):`)
  for (const c of created) say(`  + ${c}`)
}

// A repo installed before the lock: nothing records which files in the viewer folder
// an older release wrote, so leftovers are listed rather than deleted.
const leftovers = legacy ? walk(join(target, viewerPrefix)).map((f) => viewerPrefix + f).filter((f) => !p.files.has(f)) : []
if (leftovers.length) {
  say(`\nIn ${viewerPrefix} but not part of this release (probably left by an older one; delete them if they aren't yours):`)
  for (const f of leftovers.slice(0, 20)) say(`    ${f}`)
  if (leftovers.length > 20) say(`    … and ${leftovers.length - 20} more`)
}

if (result.skipped.length || result.kept.length) {
  say("\nNOT taken — edited in this repo:")
  const vs = result.skipped.filter((f) => f.startsWith(viewerPrefix))
  if (vs.length) say(`    ${viewerPrefix}  (the whole viewer is skipped: one of its files was edited)`)
  for (const f of result.skipped.filter((f) => !f.startsWith(viewerPrefix))) say(`    ${f}`)
  for (const f of result.kept) say(`    ${f}   (no longer shipped; kept because you edited it)`)
  say("  Move the edit out, then re-run (or pass --force to take Stavy's copy).")
  whereItGoes()
}

// The dev plugin is what makes the viewer editable and fills snapshots on demand.
const viteConfig = ["vite.config.ts", "vite.config.js", "vite.config.mjs"].find((f) => existsSync(join(target, f)))
const wired = viteConfig && /scripts\/stavy\/vite-plugin/.test(readFileSync(join(target, viteConfig), "utf8"))
if (!dryRun && !wired) {
  say(`
Dev plugin (optional, dev only — no effect on \`vite build\`): in ${viteConfig ?? "vite.config.ts"}
  import stavy from "./scripts/stavy/vite-plugin.mjs"
  plugins: [..., stavy({ root: "public", snapshots: ".stavy/snapshots" })]
It serves stavy-content/ for editing and re-captures snapshots on demand.`)
}

if (dryRun) {
  say("\nDry run — nothing written.")
} else if (lock || legacy) {
  say(`\nDone (Stavy ${short}). Commit the update together with ${LOCK}, then check it:`)
  say("  npm run stavy:validate && npm run stavy:scan")
} else {
  say(`
Done (Stavy ${short}). Nothing under src/ was touched. Next:
  1. npm i -D playwright ajv@8.12.0 ajv-formats@2.1.1 && npx playwright install chromium   (scan needs a browser;
     these ajv versions install cleanly on locked-down registries — a newer ajv pulls in fast-uri)
  2. Add the dev plugin to vite.config (above) so the viewer can save boards, notes and comments.
  3. Run your dev server and open /${dir}/index.html next to the app.
  4. Name the workspace: product.name in public/stavy.json is the product area or feature it covers
     ("Event search"), not the repo. Home and every page header show it.${opt("--name") ? ` (Set to "${opt("--name")}".)` : ""}
     Register screens in public/stavy.json: one entry per screen, its states as named URLs
     ("states": [{ "id": "empty", "url": "/contacts?scene=empty" }]). Dimensions are optional.
  5. npm run stavy:scan     → captures new or missing states only (a cache; never committed). It finds this
     project's own dev server (vite config port, then common ports) and refuses another project's;
     pass --url or set STAVY_URL to name it.
     npm run stavy:validate → manifest, boards and references; only a state that won't load is an error
  6. Add "@STAVY.md" to your CLAUDE.md: that import is what loads the rules (the skill does not read them again).
     Then list where screens, fixtures and the kit live in ${RULES_LOCAL} under "## Where things live" (see the skill's recipes).
  7. Commit, ${LOCK} included. To update later: pull Stavy, then npm run stavy:update.
Docs: docs/STAVY-SPEC.md · docs/STAVY-UPDATING.md · skill: .claude/skills/${p.skill}/SKILL.md`)
}
process.exit(result.skipped.length || result.kept.length ? 1 : 0)
