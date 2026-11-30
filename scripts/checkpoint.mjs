#!/usr/bin/env node
// Stavy checkpoint — name a version, keep its pictures, say what changed.
//
//   npm run stavy:checkpoint -- <name> [--ready <screen>...] [--allow-dirty]
//       tags the commit `stavy/<name>`, compares the snapshots with the previous
//       checkpoint (byte for byte) and writes, once, never over an existing one:
//         stavy-content/changes/<date>-<name>.md    a draft note: edit it
//         stavy-content/changes/<date>-<name>.json  the facts, for the viewer
//         stavy-content/changes/<date>-<name>/      pictures of new and changed states only
//   npm run stavy:checkpoint -- --print [--since <name>]
//       prints what changed since that checkpoint (default: the latest) and writes nothing
//   npm run stavy:checkpoint -- --mark-ready <name> <screen>...
//       adds screens to that checkpoint's own file (its note is not touched)
//
//   --dir <stavy-content>   --snapshots <dir>   (default: found from the current folder)
//   --no-images             keep hashes only
//
// Run `stavy:scan` first: it compares what the last scan captured. No model is called.
import { pathToFileURL } from "node:url"
import { field } from "./lib/untrusted.mjs"
import { findContentDir } from "./lib/rounds-fs.mjs"
import { CheckpointError, compareNow, findSnapshotsDir, makeCheckpoint, markReady, summary } from "./lib/checkpoint.mjs"

/** Values after a flag, up to the next flag. */
const values = (argv, flag) => {
  const i = argv.indexOf(flag)
  if (i < 0) return null
  const out = []
  for (const a of argv.slice(i + 1)) {
    if (a.startsWith("--")) break
    out.push(a)
  }
  return out
}
const one = (argv, flag) => values(argv, flag)?.[0]

export function run(argv, cwd = process.cwd()) {
  const contentDir = one(argv, "--dir") ?? findContentDir(cwd)
  const snapshotsDir = findSnapshotsDir(cwd, one(argv, "--snapshots"))
  const out = []
  if (argv.includes("--mark-ready")) {
    const [name, ...screens] = values(argv, "--mark-ready")
    if (!name || !screens.length) throw new CheckpointError("usage: stavy:checkpoint --mark-ready <name> <screen>...")
    const c = markReady({ contentDir, name, screens })
    return `Ready in ${field(name, 80)}: ${c.ready.map((s) => field(s, 80)).join(", ")}`
  }
  if (argv.includes("--print")) {
    const since = one(argv, "--since")
    const r = compareNow({ contentDir, snapshotsDir, since })
    return summary({ since: r.prev?.name, sinceCommit: r.prev?.commit?.slice(0, 7), cmp: r.cmp, log: r.log, ready: r.prev?.ready })
  }
  const name = argv[0] && !argv[0].startsWith("--") ? argv[0] : null // the name comes first
  if (!name) throw new CheckpointError("usage: stavy:checkpoint <name> [--ready <screen>...] [--allow-dirty]\n       stavy:checkpoint --print [--since <name>]")
  const r = makeCheckpoint({ cwd, contentDir, snapshotsDir, name, ready: values(argv, "--ready") ?? [], allowDirty: argv.includes("--allow-dirty"), images: !argv.includes("--no-images") })
  const j = r.json
  out.push(`Checkpoint ${name} at ${j.commit.slice(0, 7)}${r.dirty ? " (uncommitted changes are not in the tag)" : ""}, tagged ${r.tag}.`)
  out.push(`  ${j.changed.length} changed, ${j.new.length} new, ${j.removed.length} removed, ${j.same.length} same${j.since ? ` since ${j.since}` : " (first checkpoint)"}; ${r.kept} picture${r.kept === 1 ? "" : "s"} kept; ${r.log} log line${r.log === 1 ? "" : "s"}.`)
  if (j.ready.length) out.push(`  ready for dev: ${j.ready.map((s) => field(s, 80)).join(", ")}`)
  if (r.missing.length) out.push(`  ! no picture file for: ${r.missing.map((s) => field(s, 120)).join(", ")}`)
  out.push(`Draft note: ${contentDir}/${r.files[0]}`, "Edit it (what changed, why, open questions), then commit it. The script will not write it again.")
  return out.join("\n")
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    console.log(run(process.argv.slice(2)))
  } catch (e) {
    if (!(e instanceof CheckpointError)) throw e
    console.error(`stavy:checkpoint: ${e.message}`)
    process.exit(1)
  }
}
