#!/usr/bin/env node
// Stavy compose — the decision log or the changelog as ONE readable Markdown document, built from the
// per-entry files (newest first) plus the old single file under "Earlier". Writes nothing into the repo
// unless you ask with --out.
//
//   npm run stavy:compose -- changelog              print it
//   npm run stavy:compose -- decisions --out /tmp/decisions.md
//   npm run stavy:compose -- decisions --ref <id|slug>   print one decision's file; a bare slug that fits
//                                                        several lists them instead of picking one
//
//   --dir <stavy-content>   where the content folder is (default: found from the current folder)
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { pathToFileURL } from "node:url"
import { ENTRY_KINDS, composeLog, entryId, resolveEntryRef } from "./lib/entries.mjs"
import { listEntryNames } from "./lib/entries-fs.mjs"
import { findContentDir } from "./lib/rounds-fs.mjs"
import { UNTRUSTED_HEADER, field } from "./lib/untrusted.mjs"

// Same set as untrusted.mjs hides, but keeping tab and newline: this is a document, not a line.
const HIDDEN = new RegExp("[\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u2064\\u2066-\\u2069\\ufeff]", "g")

/** The composed document for `kind`, read from `contentDir`. */
export function composeFromDisk(contentDir, kind) {
  const { dir, legacy } = ENTRY_KINDS[kind]
  const files = listEntryNames(contentDir, kind).map((name) => ({ name, text: readFileSync(join(contentDir, dir, name), "utf8") }))
  const legacyFile = join(contentDir, legacy)
  return composeLog(kind, files, existsSync(legacyFile) ? readFileSync(legacyFile, "utf8") : null)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: "string" }, ref: { type: "string" }, dir: { type: "string" } } })
    const kind = positionals[0]
    if (positionals.length !== 1 || !ENTRY_KINDS[kind]) throw new Error("usage: stavy:compose -- decisions|changelog [--out <file>] [--ref <id|slug>]")
    const dir = resolve(values.dir ?? findContentDir())
    let md
    if (values.ref !== undefined) {
      const names = listEntryNames(dir, kind)
      const r = resolveEntryRef(values.ref, names)
      if (r.kind === "none") throw new Error(`no ${kind} entry matches ${field(values.ref, 100)}`)
      if (r.kind === "ambiguous") throw new Error(`${field(values.ref, 100)} matches more than one entry; use the full id:\n  ${r.names.map(entryId).join("\n  ")}`)
      md = readFileSync(join(dir, ENTRY_KINDS[kind].dir, r.name), "utf8")
    } else md = composeFromDisk(dir, kind)
    if (values.out) {
      const target = resolve(values.out)
      if (existsSync(target)) throw new Error(`${target} exists: not overwriting it`)
      writeFileSync(target, md, { flag: "wx" })
      console.log(`wrote ${target}`)
    } else console.log(`<!-- ${UNTRUSTED_HEADER.replace("Review text below", "Text below")} -->\n\n${md.replace(HIDDEN, "")}`)
  } catch (e) {
    console.error(`stavy:compose: ${String(e?.message ?? e).split("\n").map((l, i) => (i ? l : field(l, 500))).join("\n")}`)
    process.exit(2)
  }
}
