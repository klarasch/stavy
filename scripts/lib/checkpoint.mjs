// Checkpoints: a named version of the prototype, with what changed since the
// one before. No model, no network; the same inputs give the same files.
//
// A checkpoint is
//   - a git tag `stavy/<name>` on the commit
//   - stavy-content/changes/<date>-<name>.json   the facts (docs/CHECKPOINTS.md)
//   - stavy-content/changes/<date>-<name>.md     a draft note the designer edits
//   - stavy-content/changes/<date>-<name>/       the pictures of the states that are new or changed
//
// Snapshots are compared by the SHA-256 of their bytes. Only a picture that
// first appears in this version is copied, so an unchanged state costs one hash
// line and a repo grows by the changes, not by the number of versions.
import { UNTRUSTED_HEADER, clean, field, isSnapshotFile, quoted } from "./untrusted.mjs"
import { createHash } from "node:crypto"
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { execFileSync } from "node:child_process"
import { localDate } from "./rounds.mjs"

export const CHANGES_DIR = "changes"
export const TAG_PREFIX = "stavy/"
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16)

/** The screen id of a snapshot key ("roles?_state=x", "roles?a=1#v", "roles"). */
export const screenOf = (key) => key.split(/[?#]/)[0]

/** A key as a person types it to `stavy:scan --keys`: "roles/x" for a named state. */
export function label(key) {
  const m = key.match(/^([^?#]+)\?_state=([\w.-]+)$/)
  return m ? `${m[1]}/${m[2]}` : key
}

/** Where the snapshot cache is, when not given: the first of the usual places that has an index. */
export function findSnapshotsDir(cwd = process.cwd(), explicit) {
  if (explicit) return resolve(cwd, explicit)
  for (const d of [".stavy/snapshots", "public/snapshots", "snapshots"]) if (existsSync(join(cwd, d, "index.json"))) return join(cwd, d)
  return null
}

/** The snapshots now: key → { hash, file, width, height }. `missing` are index entries whose picture is gone. */
export function readSnapshots(dir) {
  const states = {}
  const missing = []
  const index = JSON.parse(readFileSync(join(dir, "index.json"), "utf8"))
  for (const key of Object.keys(index).sort()) {
    const e = index[key]
    if (!isSnapshotFile(e?.file) || !existsSync(join(dir, e.file))) {
      missing.push(key)
      continue
    }
    states[key] = { hash: sha(join(dir, e.file)), file: e.file, ...(e.width ? { width: e.width, height: e.height } : {}) }
  }
  return { states, missing }
}

/** Every checkpoint file, oldest first. `bad` are files that did not parse. */
export function readCheckpoints(contentDir) {
  const dir = join(contentDir, CHANGES_DIR)
  const list = []
  const bad = []
  if (!existsSync(dir)) return { list, bad }
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
    try {
      const c = JSON.parse(readFileSync(join(dir, f), "utf8"))
      if (c && typeof c.name === "string" && c.states && typeof c.states === "object") list.push({ ...c, file: f })
      else bad.push(f)
    } catch {
      bad.push(f)
    }
  }
  list.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || a.file.localeCompare(b.file))
  return { list, bad }
}

/** Sort the keys of two state maps (`before` may be null: a first version, everything is new). */
export function compareStates(before, now) {
  const out = { changed: [], new: [], removed: [], same: [] }
  for (const k of Object.keys(now).sort()) {
    if (!before || !(k in before)) out.new.push(k)
    else if (before[k].hash !== now[k].hash) out.changed.push(k)
    else out.same.push(k)
  }
  if (before) for (const k of Object.keys(before).sort()) if (!(k in now)) out.removed.push(k)
  return out
}

/* ---------------- the log ---------------- */

const logFiles = (contentDir) => {
  const dir = join(contentDir, "log")
  return existsSync(dir) ? readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f)).sort() : []
}
const logEntries = (text) => text.split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2))

/** How many log lines each day's file has now: stored in a checkpoint, so the next one starts after them. */
export function logCounts(contentDir) {
  const out = {}
  for (const f of logFiles(contentDir)) out[f.slice(0, -3)] = logEntries(readFileSync(join(contentDir, "log", f), "utf8")).length
  return out
}

/** The log lines written after `seen` (a logCounts of the previous checkpoint; {} = all of them), as { date, line }. */
export function logSince(contentDir, seen = {}) {
  const out = []
  for (const f of logFiles(contentDir)) {
    const date = f.slice(0, -3)
    for (const line of logEntries(readFileSync(join(contentDir, "log", f), "utf8")).slice(seen[date] ?? 0)) out.push({ date, line })
  }
  return out
}

/** "faked: …" and "decided: …" lines, by the convention the skill asks for. The "what" is the third field of the line. */
const whatOf = (line) => line.split(/ (?:\u00b7|\/) /)[2] ?? line
export const isFaked = (line) => /\bfak(ed|e)\b|\bfixtures?\b/i.test(whatOf(line))
export const isDecided = (line) => /\bdecided\b/i.test(whatOf(line))

/* ---------------- git ---------------- */

export function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()
}
const gitOk = (cwd, ...args) => {
  try {
    return git(cwd, ...args)
  } catch {
    return null
  }
}

/* ---------------- screens ready for dev ---------------- */

/**
 * For each screen marked ready in any checkpoint: the newest checkpoint that
 * marked it, and whether a state of it differs now (`changed`, or null when
 * there are no snapshots to compare). `now` is readSnapshots(...).states or null.
 */
export function readyStatus(checkpoints, now) {
  const out = {}
  for (const c of [...checkpoints].reverse())
    for (const s of c.ready ?? []) {
      if (out[s]) continue
      let changed = null
      if (now) {
        const of = (m) => Object.fromEntries(Object.entries(m).filter(([k]) => screenOf(k) === s))
        const cmp = compareStates(of(c.states), of(now))
        changed = cmp.changed.length + cmp.new.length + cmp.removed.length > 0
      }
      out[s] = { since: c.name, changed }
    }
  return out
}

/* ---------------- the note ---------------- */

const list = (keys) => keys.map((k) => `\`${label(k)}\``).join(", ")

/** The draft note. Written once; from here on it is the designer's. */
export function draftNote({ name, since, commit, date, cmp, ready, log }) {
  const out = [`# ${name}`, "", `Draft, written by \`stavy:checkpoint\` on ${date} at commit \`${commit}\`. ${since ? `Compared with \`${since}\`.` : "The first checkpoint: everything is new."} The lists below are facts (the pictures compared byte by byte); the rest is for you to write.`, "", "## What changed", "", "_Say it in words: what a person can do now that they could not, and why._", "", "## States", ""]
  const sec = (title, keys) => out.push(`**${title} (${keys.length})**${keys.length ? `: ${list(keys)}` : ""}`, "")
  sec("Changed", cmp.changed)
  sec("New", cmp.new)
  sec("Removed", cmp.removed)
  out.push(`**Unchanged (${cmp.same.length})**${cmp.same.length ? `: ${list(cmp.same)}` : ""}`, "")
  if (ready.length) out.push("## Ready for dev", "", ...ready.map((s) => `- \`${s}\``), "")
  const faked = log.filter((l) => isFaked(l.line))
  const decided = log.filter((l) => isDecided(l.line))
  out.push("## Not real yet", "")
  out.push(...(faked.length ? faked.map((l) => `- ${l.line}`) : ["_Nothing was logged as faked. Check: data, buttons that do nothing, invented copy._"]), "")
  if (decided.length) out.push("## Decided without you", "", ...decided.map((l) => `- ${l.line}`), "")
  out.push("## Log since the last checkpoint", "", ...(log.length ? log.map((l) => `- ${l.date} ${l.line}`) : ["_No log lines._"]), "", "## Open questions", "", "")
  return out.join("\n")
}

/** What changed, in words, for a terminal. */
export function summary({ since, sinceCommit, cmp, log, ready }) {
  const n = (k) => `${cmp[k].length} ${k}`
  const keys = (a) => a.map((k) => field(label(k), 120)).join(", ")
  const out = [since ? `Since ${field(since, 80)}${sinceCommit ? ` (${field(sinceCommit, 12)})` : ""}: ${n("changed")}, ${n("new")}, ${n("removed")}, ${n("same")}.` : `No earlier checkpoint: ${cmp.new.length} states, all new.`]
  for (const k of ["changed", "new", "removed"]) if (cmp[k].length) out.push(`  ${k}: ${keys(cmp[k])}`)
  if (cmp.changed.length + cmp.new.length + cmp.removed.length || ready?.length) out.push(`  (${UNTRUSTED_HEADER})`)
  if (ready?.length) out.push(`  ready for dev: ${ready.map((s) => field(s, 80)).join(", ")}`)
  out.push(`${log.length} log line${log.length === 1 ? "" : "s"} since.`)
  if (log.length) out.push(`  (${UNTRUSTED_HEADER})`)
  for (const l of log) out.push(`  ${clean(l.date).slice(0, 10)} ${quoted(l.line, 500)}`)
  return out.join("\n")
}

/* ---------------- the commands ---------------- */

export class CheckpointError extends Error {}
const fail = (m) => {
  throw new CheckpointError(m)
}

/** Resolve what the snapshots and earlier checkpoints say, without writing. `since` names a checkpoint (default: the latest). */
export function compareNow({ contentDir, snapshotsDir, since }) {
  if (!snapshotsDir || !existsSync(join(snapshotsDir, "index.json"))) fail("no snapshots found. Run `npm run stavy:scan` first (or pass --snapshots <dir>).")
  const { states, missing } = readSnapshots(snapshotsDir)
  if (!Object.keys(states).length) fail(`${snapshotsDir} has no snapshots.`)
  const { list: all } = readCheckpoints(contentDir)
  let prev = null
  if (since) {
    prev = all.find((c) => c.name === since) ?? null
    if (!prev) fail(`no checkpoint named "${since}". Have: ${all.map((c) => c.name).join(", ") || "none"}.`)
  } else prev = all[all.length - 1] ?? null
  return { states, missing, prev, all, cmp: compareStates(prev?.states ?? null, states), log: logSince(contentDir, prev?.logSeen ?? {}) }
}

/** Screens named in `ready` must have a snapshot. */
function checkReady(ready, states) {
  const known = new Set(Object.keys(states).map(screenOf))
  const bad = ready.filter((s) => !known.has(s))
  if (bad.length) fail(`not a screen with snapshots: ${bad.join(", ")}. Screens: ${[...known].sort().join(", ")}.`)
}

/**
 * Make a checkpoint. Everything that can refuse is checked before anything is
 * written. Returns the files written.
 */
export function makeCheckpoint({ cwd = process.cwd(), contentDir, snapshotsDir, name, ready = [], allowDirty = false, images = true, now = new Date() }) {
  if (!NAME.test(name ?? "")) fail("give the checkpoint a name of letters, digits, . _ - (for example: v2).")
  if (gitOk(cwd, "rev-parse", "--git-dir") == null) fail("not a git repository: a checkpoint is a commit.")
  const commit = gitOk(cwd, "rev-parse", "HEAD")
  if (!commit) fail("no commit yet. Commit the prototype first: a checkpoint is a commit.")
  const dirty = gitOk(cwd, "status", "--porcelain")
  if (dirty && !allowDirty) fail(`the working tree has uncommitted changes (${dirty.split("\n").length} paths). Commit them first, so the tag is the version people see, or pass --allow-dirty.\n${dirty.split("\n").slice(0, 5).join("\n")}`)
  const tag = TAG_PREFIX + name
  if (gitOk(cwd, "rev-parse", "-q", "--verify", `refs/tags/${tag}`)) fail(`the tag ${tag} already exists.`)
  const { states, missing, prev, all, cmp, log } = compareNow({ contentDir, snapshotsDir })
  if (all.some((c) => c.name === name)) fail(`a checkpoint named "${name}" already exists. A checkpoint is written once; pick a new name.`)
  checkReady(ready, states)
  const date = localDate(now)
  const stem = `${date}-${name}`
  const dir = join(contentDir, CHANGES_DIR)
  for (const f of [`${stem}.md`, `${stem}.json`]) if (existsSync(join(dir, f))) fail(`${join(CHANGES_DIR, f)} already exists; the script never overwrites a note.`)

  // The picture of each state: this version's folder when the bytes are new, else where they were first kept.
  const keep = new Set([...cmp.changed, ...cmp.new])
  const record = {}
  for (const k of Object.keys(states)) {
    const s = states[k]
    const image = !images ? undefined : keep.has(k) ? `${stem}/${s.file}` : prev?.states[k]?.image
    record[k] = { hash: s.hash, file: s.file, ...(s.width ? { width: s.width, height: s.height } : {}), ...(image ? { image } : {}) }
  }
  const short = commit.slice(0, 7)
  const json = {
    version: 1,
    name,
    date,
    createdAt: now.toISOString(),
    commit,
    tag,
    since: prev?.name ?? null,
    note: `${stem}.md`,
    ready: [...new Set(ready)].sort(),
    changed: cmp.changed,
    new: cmp.new,
    removed: cmp.removed,
    same: cmp.same,
    states: record,
    logSeen: logCounts(contentDir),
  }
  mkdirSync(dir, { recursive: true })
  if (images && keep.size) {
    mkdirSync(join(dir, stem), { recursive: true })
    for (const k of keep) copyFileSync(join(snapshotsDir, states[k].file), join(dir, stem, states[k].file))
  }
  const write = (f, text) => {
    const tmp = join(dir, `${f}.${process.pid}.tmp`)
    writeFileSync(tmp, text)
    renameSync(tmp, join(dir, f))
  }
  write(`${stem}.json`, JSON.stringify(json, null, 2) + "\n")
  write(`${stem}.md`, draftNote({ name, since: prev?.name, commit: short, date, cmp, ready: json.ready, log }))
  git(cwd, "tag", "-a", tag, "-m", `Stavy checkpoint ${name}`)
  return { json, files: [join(CHANGES_DIR, `${stem}.md`), join(CHANGES_DIR, `${stem}.json`)], tag, missing, kept: keep.size, log: log.length, dirty: !!dirty }
}

/** Add screens to an existing checkpoint's own file. Never touches the note or other checkpoints. */
export function markReady({ contentDir, name, screens }) {
  const { list: all } = readCheckpoints(contentDir)
  const c = all.find((x) => x.name === name)
  if (!c) fail(`no checkpoint named "${name}". Have: ${all.map((x) => x.name).join(", ") || "none"}.`)
  const known = new Set(Object.keys(c.states).map(screenOf))
  const bad = screens.filter((s) => !known.has(s))
  if (bad.length) fail(`not a screen in ${name}: ${bad.join(", ")}.`)
  const { file, ...rest } = c
  const next = { ...rest, ready: [...new Set([...(c.ready ?? []), ...screens])].sort() }
  const path = join(contentDir, CHANGES_DIR, file)
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n")
  renameSync(tmp, path)
  return next
}
