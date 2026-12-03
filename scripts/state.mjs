#!/usr/bin/env node
// Stavy state — register one named state on a screen in stavy.json, without writing JSON by hand.
//
//   npm run stavy:state -- <screen> <state-id> --url "<url>" [--label "<text>"] [--note "<text>"] [--dry-run]
//   npm run stavy:state -- contacts empty --url "/contacts?scene=contacts-empty" --note "First run"
//
// Adds { id, url, label?, note? } to the screen's `states`, with the format-preserving editor
// (scripts/lib/jsonEdit.mjs): only the new entry's bytes change. Refuses an id the screen already has.
// Warns about ids that look sequential (state-3, v2, 3): name a state for what it shows.
// It never edits app source: the URL must already work (make the scene first).
//
//   --manifest <path>   default: ./stavy.json, else ./public/stavy.json
//   --dry-run           print what would be added, change nothing
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { appendAt, setAt } from "./lib/jsonEdit.mjs"
import { UNTRUSTED_HEADER, field } from "./lib/untrusted.mjs"

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const SEQUENTIAL = /^(?:state|scene|screen|step|variant|option|version|v|s|n)?[-_ ]?\d+$/i

/**
 * Add a state to `screen` in the manifest text. Throws an Error (with the reason) when it must not.
 * → { text, key, index, warnings }
 */
export function addState(text, screen, { id, url, label, note }) {
  const raw = JSON.parse(text)
  const pages = Array.isArray(raw.pages) ? raw.pages : []
  const pi = pages.findIndex((p) => p?.id === screen)
  if (pi < 0) throw new Error(`no screen "${field(screen, 80)}". Screens: ${pages.map((p) => field(p?.id, 80)).join(", ") || "none"}`)
  if (typeof id !== "string" || !ID.test(id) || id.length > 80) throw new Error(`state id "${field(id, 80)}" must be letters, digits, . _ - (it becomes part of the scan key ${screen}/<id>)`)
  if (typeof url !== "string" || !url.trim()) throw new Error("--url is required: the URL that shows this state (make the scene first)")
  const page = pages[pi]
  const states = page.states
  if (states !== undefined && !Array.isArray(states)) throw new Error(`screen "${screen}" has a "states" that is not a list`)
  if (!states && (page.dimensions || page.instances)) throw new Error(`screen "${screen}" is described by dimensions, not named states: add its state by hand (reference/recipes.md)`)
  if (states?.some((s) => s?.id === id)) throw new Error(`screen "${screen}" already has a state "${field(id, 80)}". Pick another id, or edit that entry.`)
  const warnings = []
  if (SEQUENTIAL.test(id)) warnings.push(`"${id}" looks like a sequence number, not a name: say what the state shows (empty, error, filled…). Added anyway.`)
  const twin = states?.find((s) => s?.url === url)
  if (twin) warnings.push(`state "${field(twin.id, 80)}" already has this URL; give this state its own scene if it should look different.`)
  if (!/^(\/|https?:\/\/)/.test(url)) warnings.push(`the URL "${field(url, 200)}" does not start with / : states are URLs of the app (e.g. /contacts?scene=empty).`)
  const entry = { id, url, ...(label ? { label } : {}), ...(note ? { note } : {}) }
  const out = states ? appendAt(text, ["pages", pi, "states"], entry) : setAt(text, ["pages", pi, "states"], [entry])
  JSON.parse(out) // never write a manifest that no longer parses
  return { text: out, key: `${screen}/${id}`, index: states?.length ?? 0, warnings }
}

/** What the agent reads: manifest text is cleaned and capped (the screen's own strings are untrusted). */
export function formatAdded(r, { screen, id, url, dryRun }) {
  const out = [`(${UNTRUSTED_HEADER})`, `${dryRun ? "would add" : "added"} state ${field(id, 80)} to ${field(screen, 80)}: ${field(url, 300)}`, `scan key: ${field(r.key, 200)}`]
  for (const w of r.warnings) out.push(`warning: ${w}`)
  if (!dryRun) out.push(`next: npm run stavy:scan -- --keys ${field(r.key, 200)}`)
  return out.join("\n")
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const argv = process.argv.slice(2)
  const take = (flag) => {
    const i = argv.indexOf(flag)
    return i >= 0 ? argv.splice(i, 2)[1] : undefined
  }
  const dryRun = argv.includes("--dry-run")
  if (dryRun) argv.splice(argv.indexOf("--dry-run"), 1)
  const url = take("--url")
  const label = take("--label")
  const note = take("--note")
  const manifestArg = take("--manifest")
  const [screen, id, ...extra] = argv
  if (!screen || !id || extra.length || !url) {
    console.error('usage: stavy:state -- <screen> <state-id> --url "<url>" [--label "<text>"] [--note "<text>"] [--dry-run]')
    process.exit(2)
  }
  const manifestPath = resolve(manifestArg ?? (existsSync("stavy.json") ? "stavy.json" : "public/stavy.json"))
  if (!existsSync(manifestPath)) {
    console.error(`stavy:state: no manifest at ${manifestPath} (pass --manifest <path>)`)
    process.exit(2)
  }
  let r
  try {
    r = addState(readFileSync(manifestPath, "utf8"), screen, { id, url, label, note })
  } catch (e) {
    console.error(`stavy:state: ${field(e.message, 500)}`)
    process.exit(1)
  }
  if (!dryRun) writeFileSync(manifestPath, r.text)
  console.log(formatAdded(r, { screen, id, url, dryRun }))
}
