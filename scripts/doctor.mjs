#!/usr/bin/env node
// Stavy doctor: "what did my merge or update break?" Read-only: it reads the
// manifest, the content folder, the round files and the snapshot cache, and
// prints, in plain words and grouped, what is wrong and what to do next.
//
//   npm run stavy:doctor                 exit 0 when nothing needs fixing, 1 when something does
//   npm run stavy:doctor -- --json       the same as JSON (for scripts)
//   --manifest <path>   default: ./stavy.json if present, else ./public/stavy.json
//   --snapshots <dir>   default: .stavy/snapshots
//
// Errors (exit 1) are what would blank a screen or hide one: a file with merge
// conflict markers or that is not JSON, an id used twice in one place, a
// reference to something that is gone, an unreadable round, two checkpoints with one
// name. Warnings and notes never fail the run.
//
// Text from the manifest, boards, docs and rounds is printed only cleaned,
// capped and quoted (lib/untrusted.mjs): ids and names are other people's text.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { dirname, join, relative, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { CONTENT_DIR, STATE_DIM, normalizeManifest } from "./lib/model.mjs"
import { walkItems, defaultSnapshotsDir } from "./lib/collect.mjs"
import { asRound, mergeRounds, ROUNDS_DIR, ROUNDS_INDEX } from "./lib/rounds.mjs"
import { readCheckpoints, screenOf } from "./lib/checkpoint.mjs"
import { UNTRUSTED_HEADER, field, quoted, safeJson } from "./lib/untrusted.mjs"

const MAX_PER_GROUP = 8
const MAX_FILE = 5_000_000
const q = (s) => quoted(s, 80)
const MAP_BOARD = "@map"

const GROUPS = {
  files: "Files that cannot be read",
  dupes: "Ids used twice",
  refs: "References to things that are gone",
  rounds: "Review rounds",
  snapshots: "Snapshots",
  checkpoints: "Checkpoints",
  version: "Stavy version",
}

const CONFLICT_NEXT = "Open the file, keep what both sides added, delete the lines starting with <<<<<<<, ======= and >>>>>>>, then run `npm run stavy:doctor` again."

const hasConflict = (text) => /^<{7}( |$)/m.test(text) && /^>{7}( |$)/m.test(text)

/** Read a text file, or null (missing, too big, unreadable). Never throws. */
function readText(file) {
  try {
    if (!statSync(file).isFile() || statSync(file).size > MAX_FILE) return null
    return readFileSync(file, "utf8")
  } catch {
    return null
  }
}
const listFiles = (dir, ext) => {
  try {
    return readdirSync(dir).filter((f) => f.endsWith(ext) && !f.startsWith(".")).sort()
  } catch {
    return []
  }
}

/**
 * Check an install. Returns { findings, manifest }. A finding is
 * { level: "error" | "warn" | "note", group, what, next, file? }; `what` and `next` are plain text
 * with every piece of content already cleaned and quoted.
 * @param {{ manifestPath: string, cwd?: string, snapshots?: string }} opts
 */
export function diagnose({ manifestPath, cwd = process.cwd(), snapshots } = {}) {
  const findings = []
  const root = dirname(manifestPath)
  const contentDir = join(root, CONTENT_DIR)
  const rel = (p) => field(relative(cwd, p) || ".", 160)
  const add = (level, group, what, next, file) => findings.push({ level, group, what, next, ...(file ? { file: rel(file) } : {}) })

  /** Parse a JSON file; reports a conflict or a syntax error as a finding in `group`. */
  const parse = (file, group = "files") => {
    const text = readText(file)
    if (text == null) return undefined
    if (hasConflict(text)) {
      add("error", group, `${rel(file)} has merge-conflict markers (<<<<<<<).`, CONFLICT_NEXT, file)
      return undefined
    }
    try {
      return JSON.parse(text)
    } catch (e) {
      add("error", group, `${rel(file)} is not valid JSON (${field(String(e.message ?? e).split("\n")[0], 120)}).`, "Fix the syntax, or restore the file with `git checkout -- <file>` if you did not mean to change it.", file)
      return undefined
    }
  }

  // ---- 1. the manifest, and every other JSON file Stavy owns
  const rawManifest = parse(manifestPath)
  const manifestOk = rawManifest && typeof rawManifest === "object" && !Array.isArray(rawManifest)
  const mapFile = join(contentDir, "map.json")
  const map = existsSync(mapFile) ? parse(mapFile) : undefined
  const indexFile = join(contentDir, "index.json")
  if (existsSync(indexFile)) parse(indexFile)
  const boards = []
  for (const f of listFiles(join(contentDir, "boards"), ".json")) {
    const file = join(contentDir, "boards", f)
    const b = parse(file)
    if (b && typeof b === "object" && !Array.isArray(b)) boards.push({ id: f.slice(0, -5), board: b, file })
  }
  for (const f of listFiles(join(contentDir, "changes"), ".json")) parse(join(contentDir, "changes", f))
  const lockFile = [cwd, root, dirname(root)].map((d) => join(d, ".stavy", "lock.json")).find((p) => existsSync(p))
  const lock = lockFile ? parse(lockFile) : undefined
  if (!manifestOk && rawManifest !== undefined) add("error", "files", `${rel(manifestPath)} is not a Stavy manifest (expected an object).`, "Restore it with `git checkout -- <file>`.", manifestPath)

  // ---- 5. review rounds: readable, one id per file
  const roundsDir = join(contentDir, ROUNDS_DIR)
  const rounds = []
  for (const f of listFiles(roundsDir, ".json")) {
    if (f === ROUNDS_INDEX) continue
    const file = join(roundsDir, f)
    const text = readText(file)
    if (text == null) {
      add("error", "rounds", `${rel(file)} could not be read.`, "Check the file is there and is a normal file.", file)
      continue
    }
    if (hasConflict(text)) {
      add("error", "rounds", `${rel(file)} has merge-conflict markers (<<<<<<<); the viewer skips this round until it is fixed.`, CONFLICT_NEXT, file)
      continue
    }
    let r = null
    try {
      r = asRound(JSON.parse(text))
    } catch {
      /* reported below */
    }
    if (!r || r.id !== f.slice(0, -5)) add("error", "rounds", `${rel(file)} is not a readable review round (not JSON, not a round, or its id differs from the file name); it is skipped and never overwritten.`, "Open it. If it is a copy, delete it; if a merge damaged it, restore it with `git checkout -- <file>`.", file)
    else rounds.push(r)
  }

  // ---- 7a. a committed rounds/index.json (newer Stavy no longer needs it in the repo)
  const roundsIndex = join(roundsDir, ROUNDS_INDEX)
  if (existsSync(roundsIndex)) {
    let tracked = true
    try {
      execFileSync("git", ["ls-files", "--error-unmatch", "--", roundsIndex], { cwd: dirname(roundsIndex), stdio: "ignore" })
    } catch (e) {
      // Exit 1 = git says it is not tracked: fine. Not a git repo, or no git: it is on disk, so say so.
      tracked = e.status !== 1
    }
    if (tracked) add("note", "rounds", `${rel(roundsIndex)} is a generated list that two branches both change. Nothing is wrong now.`, "Leave it; a later Stavy stops committing it.", roundsIndex)
  }

  // ---- 8. checkpoints: one name each
  const { list: checkpoints, bad } = readCheckpoints(contentDir)
  for (const f of bad) add("warn", "checkpoints", `${rel(join(contentDir, "changes", f))} is not a readable checkpoint.`, "Open it; restore with `git checkout -- <file>` if a merge damaged it.")
  const byName = new Map()
  for (const c of checkpoints) byName.set(c.name, [...(byName.get(c.name) ?? []), c.file])
  for (const [name, files] of byName)
    if (files.length > 1) add("error", "checkpoints", `Checkpoint ${q(name)} exists ${files.length} times (${files.map((f) => field(f, 80)).join(", ")}), so its tag stavy/${field(name, 60)} can only point at one.`, "Keep the one whose tag exists (`git tag -l 'stavy/*'`), and rename or delete the other file.")

  // ---- 9. the lock against what is installed
  if (lock && typeof lock === "object") {
    const dir = typeof lock.dir === "string" && /^[\w.-]+$/.test(lock.dir) ? lock.dir : "stavy"
    const versionFile = [join(root, dir, "VERSION"), join(cwd, "public", dir, "VERSION")].find((p) => existsSync(p))
    const installed = versionFile ? (readText(versionFile) ?? "").trim().split(/\s+/)[0] : ""
    const locked = lock.upstream?.version
    // A checkout that is not a release writes a commit id as its VERSION: nothing to compare then.
    if (/^\d+\.\d+/.test(installed) && typeof locked === "string" && installed !== locked)
      add("warn", "version", `.stavy/lock.json says Stavy ${field(locked, 60)}, but the viewer in ${rel(dirname(versionFile))} is ${field(installed, 60)}. Usually one branch updated Stavy and another did not.`, "Run `npm run stavy:update` (running it again is safe), then commit.", lockFile)
  }

  if (!manifestOk) {
    add("note", "files", "Because the manifest could not be read, the checks on ids, references and snapshots were skipped.", "Fix the file above and run `npm run stavy:doctor` again.")
    return { findings, manifest: null }
  }

  // ---- 2. ids used twice in one scope
  const m = normalizeManifest(structuredClone(rawManifest))
  const dupes = (what, ids, where, next) => {
    const seen = new Set()
    for (const id of ids) {
      if (typeof id !== "string") continue
      if (seen.has(id)) add("error", "dupes", `${what} id ${q(id)} is used more than once${where}.`, next)
      seen.add(id)
    }
  }
  dupes("Screen", m.pages.map((p) => p?.id), "", "Rename one (the later one in stavy.json) and update what points at it; if both branches added the same screen, delete one.")
  dupes("Scenario", m.scenarios.map((s) => s?.id), "", "Rename one, or delete the copy.")
  for (const p of m.pages) dupes("State", (p.states ?? []).map((s) => s?.id), ` on screen ${q(p.id)}`, "Rename one of them; check their urls, they may be two different states.")
  for (const { id, board } of [...boards, ...(map && Array.isArray(map.items) ? [{ id: "the map", board: map }] : [])])
    dupes("Item", [...walkItems(board.items)].map((it) => it.id), ` on board ${q(id)}`, "Rename one in the board file (a duplicate hides the other one's changes).")

  // ---- 3. references to things that are gone
  const pages = new Map(m.pages.map((p) => [p.id, p]))
  const scenarioIds = new Set(m.scenarios.map((s) => s.id))
  const boardIds = new Set([MAP_BOARD, "map", ...boards.map((b) => b.id)])
  const hasState = (page, ref) => (page.states ?? []).some((s) => s.id === ref) || (/^\d+$/.test(String(ref)) && Number(ref) < (page.instances?.length ?? 1))
  const gone = (level, from, kind, id, next) => add(level, "refs", `${from} points at ${kind} ${q(id)}, which does not exist.`, next)
  const noScreen = "Fix the id, or remove the reference. If the screen was renamed on another branch, use its new id."
  for (const sc of m.scenarios)
    (sc.steps ?? []).forEach((st, i) => {
      const where = `Scenario ${q(sc.id)}, step ${i + 1}`
      const page = pages.get(st?.page)
      if (!page) return gone("error", where, "screen", st?.page, noScreen)
      const state = st.dims?.[STATE_DIM]
      if (state !== undefined && !hasState(page, state)) gone("error", where, `a state of ${q(page.id)}:`, state, "Fix the state id, or remove the step.")
    })
  for (const p of m.prototypes ?? []) {
    for (const id of p.pages ?? []) if (!pages.has(id)) gone("error", `Prototype ${q(p.id)}`, "screen", id, noScreen)
    for (const id of p.scenarios ?? []) if (!scenarioIds.has(id)) gone("error", `Prototype ${q(p.id)}`, "scenario", id, "Fix the id, or remove it from the prototype.")
  }
  const boardRefs = (boardId, items, isMap) => {
    const ids = new Set([...walkItems(items)].map((it) => it.id).filter(Boolean))
    for (const it of walkItems(items)) {
      const where = `Board ${q(boardId)}, item ${q(it.id ?? it.type)}`
      if (it.type === "screen" || it.type === "states" || (it.type === "note" && typeof it.screen === "string")) {
        const page = pages.get(it.screen)
        if (!page) {
          gone("error", where, "screen", it.screen, noScreen)
          continue
        }
        const refs = it.type === "states" ? (it.states ?? []).map(String) : it.state ? [String(it.state)] : []
        for (const r of refs) if (!hasState(page, r)) gone("error", where, `a state of ${q(page.id)}:`, r, "Fix the state id, or remove it from the item.")
      } else if (it.type === "flow" && !scenarioIds.has(it.flow)) gone("error", where, "scenario", it.flow, "Fix the id, or remove the item.")
      else if (it.type === "arrow")
        for (const end of ["from", "to"]) {
          const t = it[end]
          const area = isMap && typeof t === "string" && (/^area:(map|boards|scenarios)$/.test(t) || (t.startsWith("page:") && pages.has(t.slice(5))))
          if (!ids.has(t) && !area) gone("error", where, `an item (${end}) on this ${isMap ? "map" : "board"}:`, t, "Point the arrow at an item that exists, or delete the arrow.")
        }
      if (isMap && typeof it.anchor === "string" && it.anchor.startsWith("page:") && !pages.has(it.anchor.slice(5))) gone("error", where, "screen", it.anchor.slice(5), noScreen)
    }
  }
  for (const { id, board } of boards) boardRefs(id, board.items, false)
  if (map && Array.isArray(map.items)) boardRefs("the map", map.items, true)
  // docs: ![alt](stavy:<screen>/<state>)
  for (const f of listFiles(join(contentDir, "docs"), ".md")) {
    const text = readText(join(contentDir, "docs", f)) ?? ""
    const seen = new Set()
    for (const [, screen, state] of text.matchAll(/\(stavy:([\w.-]+)(?:\/([\w.-]+))?\)/g)) {
      const key = `${screen}/${state ?? ""}`
      if (seen.has(key)) continue
      seen.add(key)
      const where = `Doc ${field(f, 80)}`
      const page = pages.get(screen)
      if (!page) gone("error", where, "screen", screen, noScreen)
      else if (state && !hasState(page, state)) gone("error", where, `a state of ${q(page.id)}:`, state, "Fix the link, or remove the picture.")
    }
  }
  // comments: history, so a gone target is only a note (the comment stays readable)
  let orphanComments = 0
  for (const c of mergeRounds(rounds)) {
    const page = typeof c.page === "string" ? pages.get(c.page) : null
    const state = c.dims?.[STATE_DIM]
    const missing = (typeof c.page === "string" && !page) || (page && state && !hasState(page, state)) || (typeof c.board === "string" && !boardIds.has(c.board))
    if (missing) orphanComments++
  }
  if (orphanComments) add("note", "refs", `${orphanComments} comment(s) point at a screen, state or board that is gone. They stay in the rounds and still show in the list.`, "Nothing to fix. If a screen was only renamed, tell the reviewers; a later Stavy resolves renamed ids by itself.")

  // ---- 6. snapshots nothing owns
  const snapDir = snapshots ? resolve(cwd, snapshots) : defaultSnapshotsDir(root, cwd)
  const snapIndex = existsSync(join(snapDir, "index.json")) ? parse(join(snapDir, "index.json"), "snapshots") : undefined
  if (snapIndex && typeof snapIndex === "object" && !Array.isArray(snapIndex)) {
    const orphans = []
    for (const key of Object.keys(snapIndex)) {
      const page = pages.get(screenOf(key))
      const state = key.match(/[?&]_state=([^&#]+)/)?.[1]
      if (!page || (state && !hasState(page, state))) orphans.push(key)
    }
    if (orphans.length) add("note", "snapshots", `${orphans.length} snapshot(s) in ${rel(snapDir)} belong to a screen or state that is gone (for example ${q(orphans[0])}). They are a cache, not committed.`, "Run `npm run stavy:scan -- --all` to prune them.")
  }

  return { findings, manifest: m }
}

const ORDER = { error: 0, warn: 1, note: 2 }
const TAG = { error: "ERROR", warn: "warn ", note: "note " }

/** The report as text: grouped, each finding with what to do next. */
export function format(findings, { manifestPath, cwd = process.cwd() } = {}) {
  const errors = findings.filter((f) => f.level === "error").length
  const warns = findings.filter((f) => f.level === "warn").length
  const out = [`Stavy doctor: ${field(relative(cwd, manifestPath) || manifestPath, 160)}`]
  if (!findings.length) {
    out.push("Nothing to fix.")
    return out.join("\n")
  }
  out.push(UNTRUSTED_HEADER)
  for (const [group, title] of Object.entries(GROUPS)) {
    const list = findings.filter((f) => f.group === group).sort((a, b) => ORDER[a.level] - ORDER[b.level])
    if (!list.length) continue
    out.push("", `${title} (${list.length})`)
    for (const f of list.slice(0, MAX_PER_GROUP)) out.push(`  ${TAG[f.level]} ${f.what}`, `        do: ${f.next}`)
    if (list.length > MAX_PER_GROUP) out.push(`  … and ${list.length - MAX_PER_GROUP} more of the same kind. Fix these and run it again.`)
  }
  out.push("", errors ? `${errors} problem(s) to fix${warns ? `, ${warns} warning(s)` : ""}.` : warns ? `Nothing broken. ${warns} warning(s).` : "Nothing broken. Notes above are for information.")
  return out.join("\n")
}

function main() {
  const argv = process.argv.slice(2)
  const json = argv.includes("--json")
  const opt = (name) => {
    const i = argv.indexOf(name)
    return i === -1 ? undefined : argv[i + 1]
  }
  const cwd = process.cwd()
  const manifestPath = resolve(opt("--manifest") ?? (existsSync("stavy.json") ? "stavy.json" : "public/stavy.json"))
  if (!existsSync(manifestPath)) {
    const msg = `no manifest at ${field(relative(cwd, manifestPath), 160)}. Run this in the repo that has Stavy, or pass --manifest <path>.`
    console.log(json ? safeJson({ ok: false, error: msg }) : `Stavy doctor: ${msg}`)
    process.exit(1)
  }
  const { findings } = diagnose({ manifestPath, cwd, snapshots: opt("--snapshots") })
  const errors = findings.filter((f) => f.level === "error").length
  if (json) console.log(safeJson({ ok: errors === 0, errors, warnings: findings.filter((f) => f.level === "warn").length, ...(findings.length ? { notice: UNTRUSTED_HEADER } : {}), findings }))
  else console.log(format(findings, { manifestPath, cwd }))
  process.exit(errors ? 1 : 0)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
