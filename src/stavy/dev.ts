import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { appBase, contentUrl, reloadManifest, workspaceBase } from "./manifest"
import { formatBoard, isBoardPath } from "../../scripts/lib/format.mjs"

/**
 * The dev endpoint (scripts/vite-plugin.mjs). When the prototype's dev server
 * runs the plugin, the viewer can write boards, notes, docs and comments back
 * to stavy-content/ and ask for snapshots on demand. Without it — static
 * hosting, a published build — `writable` stays false and the viewer is
 * read-only. Nothing else changes.
 */

type Health = {
  ok: boolean
  writable: boolean
  rev: number
  /** git user.name of whoever runs the dev server */
  user?: string | null
  /** The commit and branch the dev server runs on */
  commit?: string
  branch?: string
  scan?: { running: boolean; ok?: boolean; finishedAt?: string }
  /** The dev server re-captures states after the app's source changes */
  autoRefresh?: boolean
  /** A refresh after a source change is waiting or under way */
  refreshing?: boolean
  /** When the app's source last changed (ISO), if it did since the server started */
  sourceChangedAt?: string | null
  /** The write token, given to this page only (kept out of the shared state) */
  token?: string
}

let health: Health | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

function api(path: string) {
  return `${workspaceBase || appBase}/__stavy/${path}`
}

/**
 * The dev server's write token (scripts/lib/guard.mjs): a random value made
 * when the server starts, handed out by /__stavy/health only to a page of the
 * server itself, and required on every write. Fetched once; fetched again when
 * a write is refused for it (the server restarted).
 */
let token: string | null = null
let tokenWait: Promise<string | null> | null = null
function writeToken(): Promise<string | null> {
  if (token) return Promise.resolve(token)
  tokenWait ??= fetch(api("health"), { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((h) => (token = typeof h?.token === "string" ? h.token : null))
    .catch(() => null)
    .finally(() => (tokenWait = null))
  return tokenWait
}

/** The headers every write to the dev endpoint carries. */
export async function writeHeaders(extra: Record<string, string> = {}): Promise<Record<string, string>> {
  const t = await writeToken()
  return { ...extra, ...(t ? { "x-stavy-token": t } : {}) }
}

/** A write to the dev endpoint, with the token; once more with a fresh token if the server restarted since. */
async function send(path: string, init: RequestInit & { headers?: Record<string, string> }): Promise<Response> {
  const go = async () => fetch(api(path), { ...init, headers: await writeHeaders(init.headers) })
  const r = await go()
  if (r.status !== 403) return r
  const why = await r
    .clone()
    .json()
    .catch(() => null)
  if (why?.code !== "token") return r
  token = null
  return go()
}

let polling = false
/** Once the endpoint has answered, a failed check is a blip (a busy or restarting dev server), not static hosting. */
let seen = false
/** Start polling the endpoint (once). Every rev change notifies subscribers. */
export function startDevPolling(intervalMs = 1500) {
  if (polling) return
  polling = true
  let misses = 0
  const tick = async () => {
    let next: Health | null = null
    try {
      const r = await fetch(api("health"), { cache: "no-store" })
      next = r.ok ? ((await r.json().catch(() => null)) as Health | null) : null
    } catch {
      next = null
    }
    if (next?.ok) {
      if (typeof next.token === "string") token = next.token
      delete next.token
      seen = true
      misses = 0
      const changed = JSON.stringify(next) !== JSON.stringify(health)
      health = next
      if (changed) emit()
    } else {
      // Static hosting answers 404 (or index.html) from the start: stop asking.
      if (!seen) return
      // Keep the last known state through a couple of misses, so writes don't
      // quietly fall back to the browser while the server is only busy.
      if (++misses >= 3 && health) {
        health = null
        emit()
      }
    }
    setTimeout(tick, next?.ok ? intervalMs : Math.min(10_000, intervalMs * 2 ** Math.min(misses, 3)))
  }
  void tick()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** The endpoint's state: null when absent (read-only viewer). */
export function useDev(): Health | null {
  useEffect(() => startDevPolling(), [])
  return useSyncExternalStore(subscribe, () => health)
}

export const isWritable = () => !!health?.writable

/**
 * Re-run `effect` whenever the dev endpoint reports a content change (an
 * agent edited a board file, a scan finished). Calls it once on mount.
 */
export function useContentRev(): number {
  const h = useDev()
  const [rev, setRev] = useState(0)
  useEffect(() => {
    if (h?.rev) setRev(h.rev)
  }, [h?.rev])
  return rev
}

/**
 * Write a file under stavy-content/. Boards and map.json are written in the
 * diff-friendly board layout (scripts/lib/format.mjs); other JSON pretty-printed.
 */
export async function writeContent(rel: string, data: unknown): Promise<void> {
  const body =
    typeof data === "string" || data instanceof Blob ? data : isBoardPath(rel) ? formatBoard(data) : JSON.stringify(data, null, 2) + "\n"
  const r = await send(`content/${rel.replace(/^\/+/, "")}`, { method: "PUT", body })
  if (!r.ok) throw new Error(`save ${rel} → ${r.status} ${await r.text()}`)
}

export async function deleteContent(rel: string): Promise<void> {
  const r = await send(`content/${rel.replace(/^\/+/, "")}`, { method: "DELETE" })
  if (!r.ok) throw new Error(`delete ${rel} → ${r.status}`)
}

/** Every review round on disk (stavy-content/rounds/) and the files that could not be read, or null when the endpoint did not answer. */
export async function fetchRounds(): Promise<{ rounds: unknown[]; bad: string[] } | null> {
  try {
    const r = await fetch(api("rounds"), { cache: "no-store" })
    if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) return null
    const body = await r.json()
    return Array.isArray(body?.rounds) ? { rounds: body.rounds, bad: Array.isArray(body.bad) ? body.bad.filter((b: unknown) => typeof b === "string") : [] } : null
  } catch {
    return null
  }
}

/** Apply comment operations to the rounds on disk (scripts/lib/rounds.mjs). The only way the viewer writes comments. */
export async function postRoundOps(ops: unknown[]): Promise<void> {
  const r = await send("rounds", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ops }) })
  if (!r.ok) throw new Error(`save comments → ${r.status} ${await r.text()}`)
}

/** Ask for fresh snapshots of these states (instance keys), or of everything. */
export async function requestScan(keys: string[] | "all"): Promise<void> {
  const r = await send("scan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(keys === "all" ? { all: true } : { keys }),
  })
  if (!r.ok) throw new Error(`scan → ${r.status}`)
}

/** Tell the dev server which cards are on screen, so a refresh captures them first. */
export async function postVisible(keys: string[]): Promise<void> {
  await send("visible", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ keys }) })
}

/** A text field of stavy.json the viewer may edit (see scripts/lib/patch.mjs for the allowed paths). */
export type ManifestPath = (string | number)[]

/** Set one text field of stavy.json through the dev endpoint, then re-read the manifest. */
export async function patchManifest(path: ManifestPath, value: string): Promise<void> {
  const r = await send("manifest", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path, value }),
  })
  if (!r.ok) throw new Error(`edit → ${r.status} ${await r.text()}`)
  await reloadManifest()
}

/** Keep the viewer's manifest true when stavy.json changes on disk (an agent or a hand edit). */
export function useManifestSync() {
  const h = useDev()
  // The first rev seen is the state the manifest was just loaded at; only later ones are changes.
  const seen = useRef<number | null>(null)
  useEffect(() => {
    if (!h?.rev) return
    if (seen.current === null) {
      seen.current = h.rev
      return
    }
    if (h.rev !== seen.current) {
      seen.current = h.rev
      void reloadManifest()
    }
  }, [h?.rev])
}

export type RepoCommit = { hash: string; date: string; author: string; subject: string }

/** Recent commits from the dev endpoint; null when it is absent (static hosting). */
export async function fetchCommits(limit = 10, path?: string): Promise<RepoCommit[] | null> {
  try {
    const q = new URLSearchParams({ limit: String(limit), ...(path ? { path } : {}) })
    const r = await fetch(api(`git-log?${q}`), { cache: "no-store" })
    if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) return null
    const rows = await r.json()
    return Array.isArray(rows) ? (rows as RepoCommit[]) : null
  } catch {
    return null
  }
}

export { contentUrl }

/** The copy ops of the same endpoint ("copy": where text comes from; "plan"/"apply" with a text or catalog edit; "undo"). The answer is read by src/stavy/overlays/CopySection.tsx. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function postCopy(body: Record<string, unknown>): Promise<Record<string, any>> {
  try {
    const r = await send("tweak", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    return await r.json()
  } catch (e) {
    return { ok: false, code: "network", reason: String(e) }
  }
}

/** Ask the dev server to rewrite one literal where an element was written (scripts/lib/tweak.mjs). `plan` writes nothing. */
export async function postTweak(body: { op: "plan" | "apply"; file: string; line: number; col: number; tag?: string; edit: unknown } | { op: "undo" }): Promise<
  { ok: true; file?: string; line?: number; before?: string; after?: string; canUndo?: boolean; undone?: string } | { ok: false; code: string; reason: string }
> {
  try {
    const r = await send("tweak", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    return await r.json()
  } catch (e) {
    return { ok: false, code: "network", reason: String(e) }
  }
}
