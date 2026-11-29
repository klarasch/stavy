#!/usr/bin/env node
// Stavy pick — settle an exploration: keep one option, drop the others.
//
//   npm run stavy:pick -- <group> <variant> "<why>"
//
// <variant> is the option's label (A, B…) or its state id. This
//   - logs the choice (the same line `stavy:log` writes),
//   - removes the other options' states from stavy.json,
//   - keeps the picked one as a normal state (no exploration flag), and
//   - prints the route/scene source the agent may delete in its next batch.
// It never edits app source.
//
//   --manifest <path>   default: ./stavy.json, else ./public/stavy.json
//   --dir <stavy-content>
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { appendLog } from "./log.mjs"
import { pickExploration, sourceCandidates } from "./lib/exploration.mjs"
import { findContentDir, gitInfo } from "./lib/rounds-fs.mjs"

/** The report an agent reads: what changed and what source can go. */
export function formatPick(r, candidates = []) {
  const out = [`Picked ${r.picked.label} (${r.picked.id}) on "${r.page}". Removed ${r.removed.length} option${r.removed.length === 1 ? "" : "s"} from stavy.json; ${r.picked.id} is now a normal state.`]
  out.push("", "In the next batch you may delete the source for the others:")
  for (const m of r.removed) out.push(`  ${m.label} (${m.id})  ${m.url ?? ""}${m.source ? `  source: ${m.source}` : ""}`)
  if (candidates.length) {
    out.push("", "Lines that mention them (candidates, check before deleting):")
    for (const c of candidates.slice(0, 20)) out.push(`  ${c.file}:${c.line}  ${c.text}`)
  } else if (!r.removed.some((m) => m.source)) out.push("  (no source hint recorded; search the route or scene named in the URL)")
  for (const w of r.warnings) out.push("", `warning: ${w}`)
  return out.join("\n")
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const argv = process.argv.slice(2)
  const take = (flag) => {
    const i = argv.indexOf(flag)
    return i >= 0 ? argv.splice(i, 2)[1] : null
  }
  const manifestArg = take("--manifest")
  const dirArg = take("--dir")
  const [group, variant, why] = argv
  if (!group || !variant) {
    console.error('usage: stavy:pick -- <group> <variant> "<why>"')
    process.exit(2)
  }
  const manifestPath = resolve(manifestArg ?? (existsSync("stavy.json") ? "stavy.json" : "public/stavy.json"))
  if (!existsSync(manifestPath)) {
    console.error(`stavy:pick: no manifest at ${manifestPath}`)
    process.exit(2)
  }
  let r
  try {
    r = pickExploration(readFileSync(manifestPath, "utf8"), group, variant)
  } catch (e) {
    console.error(`stavy:pick: ${e.message}`)
    process.exit(1)
  }
  writeFileSync(manifestPath, r.text)
  const contentDir = dirArg ?? findContentDir()
  appendLog(contentDir, { what: `Picked ${r.picked.label} of ${group} (dropped ${r.removed.map((m) => m.label).join(", ")})`, why: why ?? "", states: r.picked.id, commit: gitInfo().commit })
  const root = dirname(manifestPath)
  console.log(formatPick(r, sourceCandidates(r.removed, existsSync(resolve(root, "src")) ? root : process.cwd())))
}
