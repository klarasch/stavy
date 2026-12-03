// Splitting the single decisions.md / changelog.md into one file per entry
// (decisions/<date>-<slug>.md, changelog/<date>-<slug>.md). Opt-in, a dry run
// unless told to write. The old file is renamed to <name>.md.migrated, never
// deleted, and nothing already in the folders is touched or overwritten.
import { createHash } from "node:crypto"
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { ENTRY_KINDS, entryName } from "./entries.mjs"
import { contentRefusal } from "./content-fs.mjs"
import { listEntryNames } from "./entries-fs.mjs"

const DATE = /^(\d{4}-\d{2}-\d{2})\s*(?:[—–:-]\s*(.*))?$/

/**
 * The `## ` sections of a legacy file as entries. `date` is null when the heading carries none.
 * Text before the first section (the file's own title and intro) is not an entry.
 */
export function splitLegacy(kind, text) {
  const out = []
  let cur = null
  let fence = false
  for (const line of String(text).replace(/^﻿/, "").split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence
    const h = !fence && /^##\s+(.+?)\s*#*\s*$/.exec(line)
    if (h) {
      if (cur) out.push(cur)
      const m = DATE.exec(h[1])
      // A changelog section is usually just a date: its file is titled "Changes".
      const title = m ? (m[2]?.trim() || (kind === "changelog" ? "Changes" : "Untitled")) : h[1]
      cur = { date: m ? m[1] : null, title, heading: h[1], lines: [] }
    } else cur?.lines.push(line)
  }
  if (cur) out.push(cur)
  return out.map(({ lines, ...e }) => ({ ...e, body: lines.join("\n").trim() }))
}

/** Successive 4-character draws from a hash of the entry: deterministic (a dry run names what a write will), never a counter. */
const hashDraws = (seed) => {
  let i = 0
  let h = createHash("sha1").update(seed).digest("hex")
  return () => {
    if (i + 4 > h.length) {
      h = createHash("sha1").update(h).digest("hex")
      i = 0
    }
    const r = h.slice(i, i + 4)
    i += 4
    return r
  }
}

/**
 * What migrating `kind` would do: { file, entries: [{ name, text, from, undated }], skipped }.
 * `today` (YYYY-MM-DD) dates the sections that have no date in their heading.
 */
export function planKind(contentDir, kind, today) {
  const { legacy, dir } = ENTRY_KINDS[kind]
  const file = join(contentDir, legacy)
  if (!existsSync(file)) return { file, entries: [], skipped: [], missing: true }
  const sections = splitLegacy(kind, readFileSync(file, "utf8"))
  const taken = new Set(listEntryNames(contentDir, kind))
  const entries = []
  const skipped = []
  // A section without a date keeps its place in the order: it takes the date of the nearest dated one above it
  // (the files are newest first), else below, else today.
  const nearest = (i) => {
    for (let k = i - 1; k >= 0; k--) if (sections[k].date) return sections[k].date
    for (let k = i + 1; k < sections.length; k++) if (sections[k].date) return sections[k].date
    return today
  }
  for (const [i, s] of sections.entries()) {
    if (!s.body && kind === "decisions") {
      skipped.push(`"${s.heading}" has no text`)
      continue
    }
    const date = s.date ?? nearest(i)
    const name = entryName(date, s.title, taken, hashDraws(`${date}\n${s.title}\n${s.body}`))
    taken.add(name)
    entries.push({ name, from: s.heading, undated: !s.date ? date : null, text: `# ${s.title}\n\n${s.body}${s.body ? "\n" : ""}` })
  }
  return { file, dir, entries, skipped, missing: false }
}

/**
 * Write the plan: every entry file (never over an existing one), and only after all of them are
 * on disk the old file is renamed to <name>.migrated. Throws, writing no rename, if anything fails.
 */
export function applyPlan(contentDir, plan) {
  if (!plan.entries.length) return // nothing to split: the file stays where it is
  const dir = join(contentDir, plan.dir)
  mkdirSync(dir, { recursive: true })
  for (const e of plan.entries) {
    const target = join(dir, e.name)
    const bad = contentRefusal(contentDir, target)
    if (bad) throw new Error(`${e.name}: ${bad}`)
    writeFileSync(target, e.text, { flag: "wx" })
  }
  renameLegacy(plan.file)
}

function renameLegacy(file) {
  let to = `${file}.migrated`
  if (existsSync(to) || isLink(to)) throw new Error(`${to} already exists: not overwriting it`)
  renameSync(file, to)
}

const isLink = (p) => {
  try {
    return lstatSync(p).isSymbolicLink()
  } catch {
    return false
  }
}
