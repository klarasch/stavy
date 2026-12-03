#!/usr/bin/env node
// Stavy decide — record one decision as its own file.
//
//   npm run stavy:decide -- "<title>" --why "<why>" [--alternatives "<what else>"]
//                           [--status decided|open|superseded] [--superseded-by <file-name-without-.md>]
//
// Writes stavy-content/decisions/<YYYY-MM-DD>-<slug>.md (the folder is created) and
// prints its path. One decision per file, so two branches that each record one
// never conflict. The name is the date and a slug of the title: no numbers. A
// second decision with the same title the same day gets a random 4-character
// suffix. An existing file is never overwritten. The viewer still reads an
// old decisions.md too (see npm run stavy:migrate -- --decisions).
//
//   --dir <stavy-content>   where the content folder is (default: found from the current folder)
import { parseArgs } from "node:util"
import { pathToFileURL } from "node:url"
import { DECISION_STATUSES, renderDecision } from "./lib/entries.mjs"
import { writeEntry } from "./lib/entries-fs.mjs"
import { localDate } from "./lib/rounds.mjs"
import { findContentDir } from "./lib/rounds-fs.mjs"
import { field } from "./lib/untrusted.mjs"

const USAGE = 'usage: stavy:decide -- "<title>" --why "<why>" [--alternatives "<…>"] [--status decided|open|superseded] [--superseded-by <name>]'

/** Validate and write; returns { file, name, title }. Throws an Error with a plain message. */
export function decide(contentDir, { title, why, alternatives, status, supersededBy, now = new Date(), random }) {
  const t = String(title ?? "").replace(/\s+/g, " ").trim()
  if (!t) throw new Error("a title is needed")
  if (!String(why ?? "").trim()) throw new Error("--why is needed: what made this the choice, in the person's words")
  const st = status ?? (supersededBy ? "superseded" : "decided")
  if (!DECISION_STATUSES.includes(st)) throw new Error(`--status must be one of ${DECISION_STATUSES.join(", ")}`)
  if (supersededBy !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(supersededBy)) throw new Error("--superseded-by takes the file name of the newer decision, without .md")
  const text = renderDecision({ title: t, why, alternatives, status: st, supersededBy })
  const { file, name } = writeEntry(contentDir, "decisions", localDate(now), t, text, random)
  return { file, name, title: t }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { why: { type: "string" }, alternatives: { type: "string" }, status: { type: "string" }, "superseded-by": { type: "string" }, dir: { type: "string" } },
    })
    if (positionals.length !== 1) throw new Error(USAGE)
    const dir = values.dir ?? findContentDir()
    const r = decide(dir, { title: positionals[0], why: values.why, alternatives: values.alternatives, status: values.status, supersededBy: values["superseded-by"] })
    console.log(`${r.file}: ${field(r.title, 200)}`)
  } catch (e) {
    console.error(`stavy:decide: ${field(e?.message ?? e, 500)}`)
    process.exit(2)
  }
}
