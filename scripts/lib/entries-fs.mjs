// Reading and writing per-entry content on disk (see entries.mjs).
import { existsSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { contentRefusal } from "./content-fs.mjs"
import { ENTRY_KINDS, ENTRY_NAME, entryName, sortEntryNames } from "./entries.mjs"

/** Entry file names in `<contentDir>/<dir>/`, newest first. Links and folders are not entries. */
export function listEntryNames(contentDir, kind) {
  const dir = join(contentDir, ENTRY_KINDS[kind].dir)
  if (!existsSync(dir)) return []
  let names
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  return sortEntryNames(
    names.filter((n) => {
      if (!ENTRY_NAME.test(n)) return false
      try {
        return lstatSync(join(dir, n)).isFile()
      } catch {
        return false
      }
    })
  )
}

/** Checkpoint notes, `changes/<date>-<name>.md`, newest first (the .json facts and picture folders are not listed). */
export function listChangeNotes(contentDir) {
  const dir = join(contentDir, "changes")
  if (!existsSync(dir)) return []
  let names
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  return sortEntryNames(
    names.filter((n) => {
      if (!ENTRY_NAME.test(n)) return false
      try {
        return lstatSync(join(dir, n)).isFile()
      } catch {
        return false
      }
    })
  )
}

/** What the viewer asks for as `stavy-content/entries.json`: the entry names of every log, newest first. */
export function buildEntriesIndex(contentDir) {
  return { decisions: listEntryNames(contentDir, "decisions"), changelog: listEntryNames(contentDir, "changelog"), changes: listChangeNotes(contentDir) }
}

/**
 * Write a new entry file; never overwrites. A collision (same date, same slug)
 * gets a random 4-character suffix. Returns the file path and its name.
 */
export function writeEntry(contentDir, kind, date, title, text, random) {
  const dir = join(contentDir, ENTRY_KINDS[kind].dir)
  mkdirSync(dir, { recursive: true })
  for (let tries = 0; tries < 20; tries++) {
    const name = entryName(date, title, (n) => existsSync(join(dir, n)), random)
    const file = join(dir, name)
    // The same checks as the dev writer: a plain name, nothing written through a link out of stavy-content/.
    const bad = contentRefusal(contentDir, file)
    if (bad) throw new Error(bad)
    try {
      writeFileSync(file, text, { flag: "wx" })
      return { file, name }
    } catch (e) {
      if (e?.code !== "EEXIST") throw e
    }
  }
  throw new Error("could not find a free file name")
}
