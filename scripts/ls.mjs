#!/usr/bin/env node
// Stavy ls — what the manifest registers, without reading the whole file.
//
//   npm run stavy:ls                  one line per screen: id, fidelity, states, group, url
//   npm run stavy:ls -- <screen>      that screen's states, their URLs and scan keys, and the flows using it
//   npm run stavy:ls -- --json [...]  the same as JSON
//
//                                     a screen marked ready in a checkpoint shows "ready since <name>[, changed since]"
//   --manifest <path>   default: ./stavy.json if present, else ./public/stavy.json
//
// Read-only. Agents use it instead of opening a large stavy.json or writing a parser.
import { existsSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { explorationGroups } from "./lib/exploration.mjs"
import { findSnapshotsDir, readCheckpoints, readSnapshots, readyStatus } from "./lib/checkpoint.mjs"
import { UNTRUSTED_HEADER, field, safeJson } from "./lib/untrusted.mjs"
import { shownPath } from "./lib/rounds-fs.mjs"
import { STATE_DIM, instanceKey, normalizeManifest, resolveDims, statePath } from "./lib/model.mjs"

/** The instances a screen shows: its pinned ones, or its default state when none are pinned. */
const instancesOf = (p) => (p.instances?.length ? p.instances : [{ dims: {} }])

/** Screens marked ready in a checkpoint: { screen: { since, changed } } (see stavy:checkpoint). Empty without checkpoints. */
export function readyMap(manifestPath, cwd = process.cwd(), snapshots) {
  const contentDir = join(dirname(manifestPath), "stavy-content")
  const { list } = readCheckpoints(contentDir)
  if (!list.some((c) => c.ready?.length)) return {}
  const dir = findSnapshotsDir(cwd, snapshots)
  let now = null
  try {
    now = dir ? readSnapshots(dir).states : null
  } catch {
    /* no readable snapshots: "changed" is then unknown */
  }
  return readyStatus(list, now)
}

/** One row per screen. Takes a raw manifest (not normalised); `ready` from readyMap adds `ready: { since, changed }` to the screens in it. */
export function listPages(raw, ready = {}) {
  const m = normalizeManifest(structuredClone(raw))
  return m.pages.map((p) => ({
    id: p.id,
    ...(p.label ? { label: p.label } : {}),
    ...(p.group ? { group: p.group } : {}),
    fidelity: p.fidelity ?? null,
    states: instancesOf(p).length,
    url: p.url ?? p.states?.[0]?.url ?? null,
    ...(p.states?.some((s) => s.exploration) ? { explorations: [...new Set(p.states.filter((s) => s.exploration).map((s) => s.exploration.group))] } : {}),
    ...(ready[p.id] ? { ready: { since: ready[p.id].since, ...(ready[p.id].changed != null ? { changed: ready[p.id].changed } : {}) } } : {}),
  }))
}

/** One screen in detail, or null when no screen has that id. Takes a raw manifest. */
export function showPage(raw, id) {
  const m = normalizeManifest(structuredClone(raw))
  const p = m.pages.find((x) => x.id === id)
  if (!p) return null
  const named = Array.isArray(p.states) && p.states.length > 0
  const states = instancesOf(p).map((i) => {
    const dims = resolveDims(p, i.dims ?? {})
    const stateId = dims[STATE_DIM]
    const visible = Object.fromEntries(Object.entries(dims).filter(([d]) => d !== STATE_DIM))
    return {
      ...(stateId ? { id: stateId } : {}),
      ...(Object.keys(visible).length ? { dims: visible } : {}),
      url: statePath(p, dims),
      key: stateId ? `${p.id}/${stateId}` : Object.keys(dims).length ? instanceKey(p.id, dims) : p.id,
      ...(i.note ? { note: i.note } : {}),
    }
  })
  const explorations = explorationGroups(raw).filter((g) => g.page === id)
  const hidden = named ? p.states.filter((s) => s.hidden).map((s) => s.id) : []
  const flows = m.scenarios.filter((s) => (s.steps ?? []).some((st) => st.page === p.id)).map((s) => s.id)
  return {
    id: p.id,
    ...(p.label ? { label: p.label } : {}),
    ...(p.group ? { group: p.group } : {}),
    fidelity: p.fidelity ?? null,
    url: p.url ?? null,
    ...(named ? {} : { dimensions: p.dimensions, defaults: p.defaults ?? {} }),
    states,
    ...(explorations.length ? { explorations: explorations.map((g) => ({ group: g.group, options: g.members.map((x) => ({ label: x.label, id: x.id, ...(x.crop ? { crop: x.crop } : {}), key: `${p.id}/${x.id}` })) })) } : {}),
    ...(hidden.length ? { hidden } : {}),
    flows,
  }
}

/** Text for `ls` with no screen. */
export function formatList(rows, contentDir) {
  const where = contentDir ? [`content folder: ${field(contentDir, 200)}`] : []
  if (!rows.length) return ["No screens registered.", ...where].join("\n")
  const w = Math.max(...rows.map((r) => field(r.id, 80).length), 6)
  const lines = rows.map((r) =>
    [field(r.id, 80).padEnd(w), field(r.fidelity ?? "-", 20).padEnd(11), `${r.states} state${r.states === 1 ? "" : "s"}`.padEnd(10), field(r.group ?? "", 60).padEnd(14), field(r.url ?? "", 300), r.explorations ? `[exploring: ${r.explorations.map((g) => field(g, 60)).join(", ")}]` : ""]
      .concat(r.ready ? [`ready since ${field(r.ready.since, 80)}${r.ready.changed ? " (changed since)" : ""}`] : [])
      .join("  ")
      .trimEnd()
  )
  return [`(${UNTRUSTED_HEADER})`, ...where, ...lines, "", `${rows.length} screen${rows.length === 1 ? "" : "s"}. Details: npm run stavy:ls -- <screen>`].join("\n")
}

/** Text for `ls <screen>`. Every manifest string goes through `field`; the pick command is shown only for a plain group name. */
export function formatPage(d) {
  const f = (s, n = 200) => field(s, n)
  const out = [`(${UNTRUSTED_HEADER})`, `${f(d.id, 80)}${d.label ? ` — ${f(d.label)}` : ""}${d.group ? `  (${f(d.group, 60)})` : ""}`, `fidelity: ${f(d.fidelity ?? "not set", 20)}`]
  if (d.url) out.push(`url: ${f(d.url, 300)}`)
  if (d.dimensions && Object.keys(d.dimensions).length) out.push(`dimensions: ${Object.entries(d.dimensions).map(([k, v]) => `${f(k, 60)} = ${v.map((x) => f(x, 60)).join(" | ")}`).join("; ")}`)
  out.push("", `states (${d.states.length}):`)
  for (const s of d.states) {
    const name = s.id != null ? f(s.id, 80) : Object.entries(s.dims ?? {}).map(([k, v]) => `${f(k, 60)}=${f(v, 60)}`).join(" ") || "default"
    out.push(`  ${name}  ${s.url != null ? f(s.url, 300) : "(no url)"}${s.note ? `  — ${f(s.note, 300)}` : ""}`)
    out.push(`    scan key: ${f(s.key, 200)}`)
  }
  for (const g of d.explorations ?? []) {
    const how = /^[\w.-]+$/.test(g.group) ? `pick one: npm run stavy:pick -- ${g.group} <variant> "<why>"` : "pick one with stavy:pick (this group's name has unusual characters, so no command is shown)"
    out.push(`exploration "${f(g.group, 60)}" (temporary, ${how}):`)
    for (const o of g.options) out.push(`  ${f(o.label, 60)}  ${f(o.id, 80)}${o.crop ? `  crop ${f(o.crop, 60)}` : ""}`)
  }
  if (d.hidden) out.push(`hidden states: ${d.hidden.map((x) => f(x, 80)).join(", ")}`)
  out.push(`flows: ${d.flows.length ? d.flows.map((x) => f(x, 80)).join(", ") : "none"}`)
  return out.join("\n")
}

export function findManifest(explicit) {
  if (explicit) return resolve(explicit)
  return resolve(existsSync("stavy.json") ? "stavy.json" : "public/stavy.json")
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const argv = process.argv.slice(2)
  const json = argv.includes("--json")
  const mi = argv.indexOf("--manifest")
  const manifestPath = findManifest(mi >= 0 ? argv[mi + 1] : null)
  const rest = argv.filter((a, i) => a !== "--json" && (mi < 0 || (i !== mi && i !== mi + 1)))
  if (!existsSync(manifestPath)) {
    console.error(`stavy:ls: no manifest at ${manifestPath} (pass --manifest <path>)`)
    process.exit(2)
  }
  const raw = JSON.parse(readFileSync(manifestPath, "utf8"))
  const id = rest[0]
  if (!id) {
    const rows = listPages(raw, readyMap(manifestPath, process.cwd()))
    console.log(json ? safeJson(rows) : formatList(rows, shownPath(join(dirname(manifestPath), "stavy-content"))))
  } else {
    const d = showPage(raw, id)
    if (!d) {
      console.error(`stavy:ls: no screen "${field(id, 80)}". Screens: ${listPages(raw).map((r) => field(r.id, 80)).join(", ")}`)
      process.exit(1)
    }
    console.log(json ? safeJson(d) : formatPage(d))
  }
}
