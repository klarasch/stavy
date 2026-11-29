// Explorations: two or three options of one component, built in one run as
// temporary states of a screen (SPEC §1.3a). Pure functions over the raw
// manifest; scripts/pick.mjs does the file work.
//
//   state.exploration = { group, label?, crop?, source? }
//     group   the id the options share ("submit-cta")
//     label   "A", "B"… (default: by order within the group)
//     crop    target id the map and the scan crop the card to
//     source  where the option lives in app source, as a hint for the cleanup
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { removeAt } from "./jsonEdit.mjs"

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"

/** Every exploration group: [{ group, page, members: [{ id, label, crop, source, url, state }] }]. Takes a raw manifest. */
export function explorationGroups(raw) {
  const out = new Map()
  for (const page of raw.pages ?? [])
    for (const st of page.states ?? []) {
      const ex = st.exploration
      if (!ex || typeof ex.group !== "string" || !ex.group) continue
      const key = `${page.id}\u0000${ex.group}`
      const g = out.get(key) ?? { group: ex.group, page: page.id, members: [] }
      g.members.push({ id: st.id, label: ex.label ?? LETTERS[g.members.length] ?? String(g.members.length + 1), crop: ex.crop, source: ex.source, url: st.url, state: st })
      out.set(key, g)
    }
  return [...out.values()]
}

/** The label an exploration state shows on the map: its own, else A/B/C by order in its group. */
export function explorationLabel(page, stateId) {
  const g = explorationGroups({ pages: [page] }).find((x) => x.members.some((m) => m.id === stateId))
  return g?.members.find((m) => m.id === stateId)?.label ?? null
}

/** Problems worth a warning: a group needs at least two options to be a choice. */
export function explorationWarnings(raw) {
  const out = []
  for (const g of explorationGroups(raw)) {
    if (g.members.length < 2) out.push(`exploration "${g.group}" on "${g.page}" has ${g.members.length} option: pick or delete it (npm run stavy:pick -- ${g.group} <variant> "<why>")`)
    const labels = g.members.map((m) => m.label.toLowerCase())
    if (new Set(labels).size !== labels.length) out.push(`exploration "${g.group}" on "${g.page}": two options share a label`)
  }
  const groupsPages = new Map()
  for (const g of explorationGroups(raw)) groupsPages.set(g.group, [...(groupsPages.get(g.group) ?? []), g.page])
  for (const [group, pages] of groupsPages) if (pages.length > 1) out.push(`exploration "${group}" is used on several screens (${pages.join(", ")}): pick needs a unique group id`)
  return out
}

const QUOTES = "[\"'`=/]"
const tokenRe = (t) => new RegExp(QUOTES + t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?=[\"'`\\s)&?,;}]|$)")

/** Lines of app source that mention one of the removed options' tokens (query values, path), as candidates to delete. */
export function sourceCandidates(removed, root, { dirs = ["src"], skip = ["stavy", "node_modules"] } = {}) {
  const tokens = new Set()
  for (const m of removed) {
    for (const t of m.tokens ?? []) tokens.add(t)
  }
  if (!tokens.size) return []
  const hits = []
  const walk = (dir) => {
    let names = []
    try {
      names = readdirSync(dir)
    } catch {
      return
    }
    for (const n of names) {
      const p = join(dir, n)
      if (skip.includes(n)) continue
      let st
      try {
        st = statSync(p)
      } catch {
        continue
      }
      if (st.isDirectory()) walk(p)
      else if (/\.(tsx?|jsx?|vue|svelte|mjs|css|json)$/.test(n) && st.size < 400_000) {
        const lines = readFileSync(p, "utf8").split("\n")
        lines.forEach((line, i) => {
          for (const t of tokens) if (tokenRe(t).test(line)) hits.push({ file: relative(root, p), line: i + 1, text: line.trim().slice(0, 120) })
        })
      }
    }
  }
  for (const d of dirs) walk(join(root, d))
  return hits
}

/** The words in a state URL that name the option: `variant=b`, `scene=cta-b`, … */
function urlTokens(url) {
  if (!url) return []
  const [path, query = ""] = url.split("?")
  const t = [...new URLSearchParams(query).values()].filter((v) => v && !v.includes("{"))
  const last = path.split("/").filter(Boolean).at(-1)
  return last && /[a-z]/i.test(last) && !t.length ? [last] : t
}

/**
 * Pick one option. Takes the manifest *text* (edited in place, format kept)
 * and returns { text, page, picked, removed, warnings, hints }.
 * `variant` is a state id or a label (A, B…), any case. Throws on a bad group/variant.
 */
export function pickExploration(text, group, variant) {
  const raw = JSON.parse(text)
  const groups = explorationGroups(raw).filter((g) => g.group === group)
  if (!groups.length) throw new Error(`no exploration group "${group}". Groups: ${explorationGroups(raw).map((g) => g.group).join(", ") || "none"}`)
  if (groups.length > 1) throw new Error(`group "${group}" is on several screens (${groups.map((g) => g.page).join(", ")})`)
  const g = groups[0]
  const want = String(variant ?? "").toLowerCase()
  const picked = g.members.find((m) => m.id.toLowerCase() === want) ?? g.members.find((m) => m.label.toLowerCase() === want)
  if (!picked) throw new Error(`no option "${variant}" in "${group}". Options: ${g.members.map((m) => `${m.label} (${m.id})`).join(", ")}`)
  const pi = raw.pages.findIndex((p) => p.id === g.page)
  const page = raw.pages[pi]
  const removed = g.members.filter((m) => m !== picked)
  const removedIds = new Set(removed.map((m) => m.id))
  const idx = (id) => page.states.findIndex((s) => s.id === id)
  let out = text
  // Highest index first, so the earlier ones keep their place.
  const gone = removed.map((m) => idx(m.id)).sort((a, b) => b - a)
  const pickedAt = idx(picked.id) - gone.filter((i) => i < idx(picked.id)).length
  for (const i of gone) out = removeAt(out, ["pages", pi, "states", i])
  out = removeAt(out, ["pages", pi, "states", pickedAt, "exploration"])
  const warnings = []
  for (const sc of raw.scenarios ?? [])
    for (const st of sc.steps ?? []) if (st.page === g.page && removedIds.has(st.state)) warnings.push(`flow "${sc.id}" still points at removed state "${st.state}"`)
  for (const m of raw.pages) for (const ins of m.instances ?? []) if (m.id === g.page && removedIds.has(ins.state)) warnings.push(`screen "${g.page}" instances still list removed state "${ins.state}"`)
  const hints = removed.map((m) => ({ id: m.id, label: m.label, url: m.url, source: m.source, tokens: urlTokens(m.url) }))
  return { text: out, page: g.page, picked: { id: picked.id, label: picked.label }, removed: hints, warnings }
}
