// Which dev server is THIS project's? Used by stavy:scan so it never captures another app's pages.
//
// The dev plugin's GET /__stavy/health says `project`: a short hash of the project root (never the path).
// The scan compares it with its own root, so two prototypes on neighbouring ports cannot be mixed up.
import { createHash } from "node:crypto"
import { existsSync, readFileSync, realpathSync } from "node:fs"
import { join, resolve } from "node:path"

/** A short id of a project root: the same folder always gives the same id, and the id does not reveal the path. */
export function projectId(root = process.cwd()) {
  let real = resolve(root)
  try {
    real = realpathSync(real)
  } catch {
    /* a folder that is gone: use the path as given */
  }
  return createHash("sha256").update(real).digest("hex").slice(0, 16)
}

/** The ports tried, in this order, when nothing says which one the dev server uses. */
export const COMMON_PORTS = [5173, 5174, 5175, 5180, 3000, 3001, 4173, 8080]

/** `server.port` from the project's vite config, read as text (the config is not run). null when absent or computed. */
export function vitePort(cwd = process.cwd()) {
  for (const f of ["vite.config.ts", "vite.config.mts", "vite.config.js", "vite.config.mjs", "vite.config.cjs"]) {
    const file = join(cwd, f)
    if (!existsSync(file)) continue
    const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")
    const m = /\bserver\s*:\s*\{[^{}]*?\bport\s*:\s*(\d{2,5})\b/.exec(text)
    if (m) return Number(m[1])
  }
  return null
}

/**
 * Ask a server who it is. → { state: "ours" | "other" | "unknown" | "down" }:
 *  ours     /__stavy/health reports this project's id
 *  other    it reports another project's id (a different repo's dev server)
 *  unknown  it answers, but has no Stavy health (no dev plugin, or one from before the id): cannot be told
 *  down     nothing answers there
 */
export async function identify(url, id, { fetchImpl = fetch, app = "", timeoutMs = 1500 } = {}) {
  const base = String(url).replace(/\/+$/, "")
  const prefix = String(app ?? "").replace(/\/+$/, "")
  let answered = false
  for (const path of [...new Set([`${prefix}/__stavy/health`, "/__stavy/health"])]) {
    try {
      const res = await fetchImpl(`${base}${path}`, { signal: AbortSignal.timeout(timeoutMs) })
      answered = true
      if (!res.ok) continue
      const body = await res.json().catch(() => null)
      if (body && typeof body.project === "string") return { state: body.project === id ? "ours" : "other" }
    } catch {
      /* nothing there, or not JSON */
    }
  }
  return { state: answered ? "unknown" : "down" }
}

/**
 * Decide which URL to scan.
 *   explicit  --url or STAVY_URL: used when it is ours or cannot be told; refused when it is another project's
 *   otherwise the vite config's port, then the common ports: the first one that is ours
 * → { url, note? } or { error }
 */
export async function chooseUrl({ explicit, cwd = process.cwd(), app = "", fetchImpl = fetch, timeoutMs } = {}) {
  const id = projectId(cwd)
  const opts = { fetchImpl, app, timeoutMs }
  const probe = async () => {
    const port = vitePort(cwd)
    for (const p of [...new Set([port, ...COMMON_PORTS].filter(Boolean))]) {
      const url = `http://localhost:${p}`
      if ((await identify(url, id, opts)).state === "ours") return url
    }
    return null
  }
  if (explicit) {
    const { state } = await identify(explicit, id, opts)
    if (state === "ours") return { url: explicit }
    if (state === "other") {
      const ours = await probe()
      return { error: `${explicit} is another project's dev server (its /__stavy/health reports a different project root than ${cwd}), so it was not scanned.${ours ? ` This project's server is at ${ours}: run the scan with --url ${ours}.` : " Start this project's dev server, or pass its address with --url."}` }
    }
    if (state === "down") return { error: `nothing answers at ${explicit}. Start the dev server, or pass its address with --url.` }
    return { url: explicit, note: `${explicit} has no Stavy health to say whose it is (is the dev plugin in the vite config, at its current version?): scanning it unchecked.` }
  }
  const url = await probe()
  if (url) return { url }
  return { error: `no dev server for this project (${cwd}) found${vitePort(cwd) ? ` on port ${vitePort(cwd)} (vite config)` : ""} or on ${COMMON_PORTS.join(", ")}. Start it, or pass its address with --url (or STAVY_URL). A server that belongs to another project is never scanned.` }
}
