import { useSyncExternalStore } from "react"
import type { BoardDef, BoardFile, ContentIndex, Dimension, Manifest, PageDef, Scenario, SnapshotEntry, SnapshotIndex } from "./types"
import {
  normalizeManifest,
  resolveDims as modelResolveDims,
  stateHref,
  stateOf,
  instanceKey as modelInstanceKey,
  snapshotStem,
  STATE_DIM,
  CONTENT_DIR,
} from "../../scripts/lib/model.mjs"

export { STATE_DIM, stateOf }

/* ------------------------------------------------------------------ */
/* Where things are                                                    */
/*                                                                     */
/* The viewer is a static page served *next to* the prototype, e.g.     */
/*   https://host/          → the prototype                             */
/*   https://host/stavy/    → this viewer                               */
/*   https://host/stavy.json                                            */
/*   https://host/snapshots/…png + index.json                           */
/* Both bases are derived from the viewer's own location, so the same   */
/* build works at the root, under a sub-path, or on GitHub Pages.       */
/* ------------------------------------------------------------------ */

const path = typeof location !== "undefined" ? location.pathname : "/"
const isFile = /\.html$/.test(path)
/** Directory the viewer is served from, without trailing slash ("" at root). */
const viewerDir = (isFile ? path.replace(/\/[^/]*$/, "") : path).replace(/\/+$/, "")
/**
 * Prefix every viewer link starts with. When the viewer was opened as
 * `/stavy/index.html` (static hosts without a directory index, Vite's
 * `public/` in dev) links keep the file name so they keep working.
 */
export const viewerBase: string = isFile ? path : viewerDir
/** Path prefix the prototype is served under: the parent of the viewer (override: manifest `viewer.app`). */
export let appBase: string = viewerDir.replace(/\/[^/]*$/, "")
/** viewerBase + the separator before a query string. */
export const viewerHref = isFile ? viewerBase : `${viewerBase}/`

export let manifest: Manifest = {
  version: "0.2",
  product: { name: "" },
  dimensions: [],
  pages: [],
  scenarios: [],
}

/** instanceKey → snapshot entry, written by scripts/scan.mjs. Empty until loaded / when absent. */
export let snapshotIndex: SnapshotIndex = {}

/** page id → its figures (boards anchored to it, SPEC §1.7); filled by `setManifest`. */
let figuresByPage = new Map<string, BoardDef[]>()
/** Boards that belong to no page — the Boards area's own content. */
export let standaloneBoards: BoardDef[] = []

export const DEFAULT_TARGET_ATTRS = ["data-proto", "data-testid"]

/** URL of the folder holding stavy.json (no trailing slash); content and snapshots resolve against it. */
export let workspaceBase = ""
/** Authored content: boards, docs, assets, comments (SPEC §4). */
export function contentUrl(rel = ""): string {
  if (/^([a-z]+:)?\/\//i.test(rel) || rel.startsWith("/") || rel.startsWith("data:")) return rel
  return `${workspaceBase}/${CONTENT_DIR}${rel ? `/${rel.replace(/^\.?\//, "")}` : ""}`
}

/** stavy-content/index.json — the boards and docs that exist, in order. Empty when absent. */
export let contentIndex: ContentIndex = {}

export async function loadContentIndex(): Promise<ContentIndex> {
  try {
    const r = await fetch(contentUrl("index.json"), { cache: "no-store" })
    contentIndex = r.ok ? ((await r.json()) as ContentIndex) : {}
  } catch {
    contentIndex = {}
  }
  return contentIndex
}

export async function loadBoard(id: string): Promise<BoardFile> {
  const r = await fetch(contentUrl(`boards/${id}.json`), { cache: "no-store" })
  if (!r.ok) throw new Error(`board "${id}" → ${r.status}`)
  return (await r.json()) as BoardFile
}

/** A Markdown file in stavy-content (`docs/x.md`, or a bare doc id). */
export async function loadText(rel: string): Promise<string> {
  const path = /\.[a-z]+$/i.test(rel) ? rel : `docs/${rel}.md`
  const r = await fetch(contentUrl(path), { cache: "no-store" })
  if (!r.ok) throw new Error(`${path} → ${r.status}`)
  const text = await r.text()
  // Dev servers and static hosts answer a missing file with the app's index.html
  // (status 200): never render that as the doc.
  if (!/\.html?$/i.test(path) && (/text\/html/i.test(r.headers.get("content-type") ?? "") || /^\s*<(!doctype|html)/i.test(text))) throw new Error(`${path} → not found`)
  return text
}

/** Re-read the snapshot index (after an on-demand scan). */
export async function reloadSnapshotIndex(): Promise<SnapshotIndex> {
  try {
    const ir = await fetch(`${snapshotsBase()}/index.json`, { cache: "no-store" })
    if (ir.ok) snapshotIndex = (await ir.json()) as SnapshotIndex
  } catch {
    /* keep the old one */
  }
  return snapshotIndex
}

function snapshotsBase() {
  return `${workspaceBase || appBase}/snapshots`
}

let manifestSrc = ""
let manifestText = ""
let manifestRevN = 0
const manifestListeners = new Set<() => void>()

/** Bumps whenever the manifest was re-read and changed (`reloadManifest`). Components that show manifest text subscribe to it. */
export function useManifestRev(): number {
  return useSyncExternalStore(
    (l) => (manifestListeners.add(l), () => manifestListeners.delete(l)),
    () => manifestRevN
  )
}

/**
 * Re-read stavy.json (after an in-viewer edit, or when the dev endpoint says
 * the file changed). Only a real change installs a new manifest and notifies.
 */
export async function reloadManifest(): Promise<boolean> {
  if (!manifestSrc) return false
  try {
    const res = await fetch(manifestSrc, { cache: "no-store" })
    if (!res.ok) return false
    const text = await res.text()
    if (text === manifestText) return false
    const next = JSON.parse(text) as Manifest
    manifestText = text
    setManifest(next)
    manifestRevN++
    manifestListeners.forEach((l) => l())
    return true
  } catch {
    return false // keep what we have
  }
}

/** Load the manifest (and the optional snapshot index). Call once before rendering. */
export async function loadManifest(url?: string): Promise<Manifest> {
  const src = url ?? `${appBase}/stavy.json`
  const res = await fetch(src, { cache: "no-store" })
  if (!res.ok) throw new Error(`${src} → ${res.status}`)
  manifestSrc = src
  manifestText = await res.text()
  setManifest(JSON.parse(manifestText) as Manifest)
  workspaceBase = new URL(src, location.href).pathname.replace(/\/[^/]*$/, "")
  await Promise.all([reloadSnapshotIndex(), loadContentIndex()])
  return manifest
}

/** Install a manifest object directly (tests, embedding). */
export function setManifest(m: Manifest) {
  // `dimensions` is optional in the manifest (SPEC §1.3) — a page with no axes
  // is normal. Fill it in once here so every reader can treat it as an object.
  normalizeManifest(m)
  manifest = m
  if (m.viewer?.app !== undefined) appBase = m.viewer.app.replace(/\/+$/, "")
  workspaceDimensions = m.dimensions.filter((d) => d.scope === "workspace")
  workspaceDimIds = new Set(workspaceDimensions.map((d) => d.id))
  // Boards split once, into figures (anchored to a page) and the Boards area's
  // own material, so the canvas can hand a memoized array to each page.
  figuresByPage = new Map()
  for (const b of m.boards ?? []) if (b.page) figuresByPage.set(b.page, [...(figuresByPage.get(b.page) ?? []), b])
  standaloneBoards = (m.boards ?? []).filter((b) => !b.page)
}

/* ------------------------------------------------------------------ */
/* Viewport (SPEC §1.8)                                                */
/* ------------------------------------------------------------------ */

/**
 * The workspace page viewport: the size every `kind: "page"` state renders
 * and is captured at. Manifest `viewer.viewport`, else 1920 × 1080 @ dpr 1 —
 * the single source of truth the canvas, scan and validate all read.
 */
export function pageViewport(): { width: number; height: number; dpr: number } {
  const v = manifest.viewer?.viewport
  return { width: v?.width ?? 1920, height: v?.height ?? 1080, dpr: v?.dpr ?? 1 }
}

/** Render size for a page or component: its own `frame` override, or the workspace page viewport. */
export function frameOf(page: PageDef): { width: number; height: number } {
  return page.frame ?? pageViewport()
}

/* ------------------------------------------------------------------ */
/* URLs                                                                */
/* ------------------------------------------------------------------ */

/** URL of the map (the generated canvas), optionally carrying mode flags (e.g. `w=1`). */
export function canvasUrl(extra?: Record<string, string>): string {
  const qs = new URLSearchParams({ view: "map", ...(extra ?? {}) }).toString()
  return `${viewerHref}${qs ? `?${qs}` : ""}`
}

/**
 * Viewer URL of the player for a page + dimension assignment (+ extra query
 * params). The viewer routes purely by query string (`?p=<page>`) so it works
 * from any static host without rewrite rules.
 */
export function pageUrl(pageId: string, dims?: Record<string, string>, extra?: Record<string, string>): string {
  const sp = new URLSearchParams()
  sp.set("p", pageId)
  for (const [k, v] of Object.entries(dims ?? {})) sp.set(`d_${k}`, v)
  for (const [k, v] of Object.entries(extra ?? {})) sp.set(k, v)
  return `${viewerHref}?${sp.toString()}`
}

/**
 * THE contract, resolved: the prototype's own URL for a page at a dimension
 * assignment — the page's `url` template with `{dim}` placeholders filled.
 * Relative templates are served from the app base; absolute ones are used as-is.
 */
/**
 * An app URL without its origin and the app's base path: how Stavy stores a
 * place in the app (an off-map comment) and how it shows one. It never carries
 * a host, so a comment made on a developer's localhost reads the same on the
 * published build. `viewer.app` may be a path or an absolute URL.
 */
export function appRelative(href: string): string {
  try {
    const u = new URL(href, location.origin)
    const base = appBase ? new URL(`${appBase}/`, location.origin).pathname.replace(/\/$/, "") : ""
    const path = base && (u.pathname === base || u.pathname.startsWith(`${base}/`)) ? u.pathname.slice(base.length) || "/" : u.pathname
    return path + u.search + u.hash
  } catch {
    return href
  }
}

export function appUrl(page: PageDef, dims: Record<string, string>): string {
  return stateHref(page, resolveDims(page, dims), appBase) ?? `${appBase}/`
}

/** Dimension ids a url template references. */
export function urlDims(template: string): string[] {
  return [...template.matchAll(/\{([a-zA-Z0-9_-]+)\}/g)].map((m) => m[1])
}

/* ------------------------------------------------------------------ */
/* Targets                                                             */
/* ------------------------------------------------------------------ */

const BARE_ID = /^[A-Za-z][\w:.-]*$/

/**
 * Selector for a target reference. A bare id (`ApproveButton`,
 * `ExpenseRow:exp-2101`) is looked up in `viewer.targetAttrs`
 * (default data-proto, then data-testid); anything else is a CSS selector.
 */
export function targetSelector(target: string): string {
  if (!BARE_ID.test(target)) return target
  const attrs = manifest.viewer?.targetAttrs?.length ? manifest.viewer.targetAttrs : DEFAULT_TARGET_ATTRS
  const v = target.replace(/["\\]/g, "\\$&")
  return attrs.map((a) => `[${a}="${v}"]`).join(", ")
}

/** Find a target inside a document or element (the prototype's, usually). */
export function findTarget(root: ParentNode | null | undefined, target: string): HTMLElement | null {
  if (!root) return null
  try {
    return root.querySelector<HTMLElement>(targetSelector(target))
  } catch {
    return null
  }
}

/** The nearest element (itself or an ancestor) carrying a target id, with that id. */
export function targetElementOf(el: Element | null): { id: string; el: Element } | null {
  const attrs = manifest.viewer?.targetAttrs?.length ? manifest.viewer.targetAttrs : DEFAULT_TARGET_ATTRS
  for (let cur: Element | null = el; cur; cur = cur.parentElement)
    for (const a of attrs) {
      const v = cur.getAttribute(a)
      if (v) return { id: v, el: cur }
    }
  return null
}

/** Every element carrying exactly this target id (an attribute value, never a selector), in document order. */
export function targetsById(root: ParentNode | null | undefined, id: string): Element[] {
  if (!root) return []
  const attrs = manifest.viewer?.targetAttrs?.length ? manifest.viewer.targetAttrs : DEFAULT_TARGET_ATTRS
  const v = id.replace(/["\\]/g, "\\$&")
  try {
    return [...root.querySelectorAll(attrs.map((a) => `[${a}="${v}"]`).join(", "))]
  } catch {
    return []
  }
}

/** The target id an element (or its nearest ancestor) carries, if any. */
export function targetIdOf(el: Element | null): string | null {
  const attrs = manifest.viewer?.targetAttrs?.length ? manifest.viewer.targetAttrs : DEFAULT_TARGET_ATTRS
  let cur: Element | null = el
  while (cur) {
    for (const a of attrs) {
      const v = cur.getAttribute(a)
      if (v) return v
    }
    cur = cur.parentElement
  }
  return null
}

/* ------------------------------------------------------------------ */
/* Lookups                                                             */
/* ------------------------------------------------------------------ */

export function getPage(pageId: string): PageDef | undefined {
  return manifest.pages.find((p) => p.id === pageId)
}

export function getScenario(id: string): Scenario | undefined {
  return manifest.scenarios.find((s) => s.id === id)
}

export function getTemplate(id: string | undefined) {
  return id ? manifest.templates?.find((t) => t.id === id) : undefined
}

const NO_FIGURES: BoardDef[] = []

/**
 * Figures: boards anchored to a page (SPEC §1.7). They render inside that
 * page's area, so they inherit its visibility — a figure of a page the
 * workspace axis hides is hidden with it, for free. The array is stable per
 * manifest, so a memoized page area does not re-render for it.
 */
export function pageFigures(pageId: string): BoardDef[] {
  return figuresByPage.get(pageId) ?? NO_FIGURES
}

export function dimensionLabel(dimId: string): string {
  if (dimId === STATE_DIM) return "State"
  return manifest.dimensions.find((d) => d.id === dimId)?.label ?? dimId
}

export function valueLabel(dimId: string, valueId: string): string {
  if (dimId === STATE_DIM) {
    for (const p of manifest.pages) {
      const s = p.states?.find((x) => x.id === valueId)
      if (s) return s.label ?? humanize(s.id)
    }
    return humanize(valueId)
  }
  return manifest.dimensions.find((d) => d.id === dimId)?.values.find((v) => v.id === valueId)?.label ?? valueId
}

/** Label for a page's state, page-scoped (two pages may reuse a state id). */
export function stateLabel(page: PageDef, stateId: string): string {
  const s = page.states?.find((x) => x.id === stateId)
  return s?.label ?? humanize(stateId)
}

export function humanize(id: string): string {
  const t = id.replace(/[-_]+/g, " ").trim()
  return t.charAt(0).toUpperCase() + t.slice(1)
}

/* ------------------------------------------------------------------ */
/* Workspace-scoped dimensions (SPEC §1.1)                             */
/*                                                                     */
/* A page-scoped axis answers "where in this screen am I" and resets    */
/* when another page opens. A workspace-scoped axis answers "which      */
/* world am I looking at" — release phase, role, locale — so it is      */
/* chosen once in the chrome and survives every navigation.             */
/* ------------------------------------------------------------------ */

/** Dimensions declared `scope: "workspace"`, in manifest order. */
export let workspaceDimensions: Dimension[] = []
let workspaceDimIds = new Set<string>()

export function isWorkspaceDim(dimId: string): boolean {
  return workspaceDimIds.has(dimId)
}

/** The active workspace assignment: `d_<dim>` when it names a declared value, else the first value. */
export function workspaceDimsFromParams(sp: URLSearchParams): Record<string, string> {
  const out: Record<string, string> = {}
  for (const d of workspaceDimensions) {
    const v = sp.get(`d_${d.id}`)
    out[d.id] = v && d.values.some((x) => x.id === v) ? v : d.values[0].id
  }
  return out
}

/**
 * The `d_<dim>` params a workspace assignment must keep alive across every
 * in-viewer navigation. Default values are omitted so links stay clean.
 */
export function workspaceCarry(sp: URLSearchParams): Record<string, string> {
  const active = workspaceDimsFromParams(sp)
  const out: Record<string, string> = {}
  for (const d of workspaceDimensions) if (active[d.id] !== d.values[0].id) out[`d_${d.id}`] = active[d.id]
  return out
}

/**
 * Stable key for the active workspace assignment. `useSearchParams` hands out a
 * fresh object on every URL write (the canvas writes its viewport constantly),
 * so memoise on this string — memoising on `sp` re-renders every card on every
 * pan and zoom.
 */
export function workspaceKey(sp: URLSearchParams): string {
  return workspaceDimensions.map((d) => sp.get(`d_${d.id}`) ?? "").join("|")
}

/** The subset of a workspace assignment a page actually supports — seeds its dims. */
export function workspaceOverridesFor(page: PageDef, wdims: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [d, v] of Object.entries(wdims)) if (page.dimensions[d]?.includes(v)) out[d] = v
  return out
}

/**
 * Does this page exist in this workspace assignment? A page that does not
 * declare the axis at all is unaffected by it — only a page that declares it
 * and excludes the active value is out of scope.
 */
export function pageInWorkspace(page: PageDef, wdims: Record<string, string>): boolean {
  return Object.entries(wdims).every(([d, v]) => !(d in page.dimensions) || page.dimensions[d].includes(v))
}

/** A scenario is in scope when every step's page is, and no step pins a different workspace value. */
export function scenarioInWorkspace(sc: Scenario, wdims: Record<string, string>): boolean {
  return sc.steps.every((st) => {
    const page = getPage(st.page)
    if (!page) return true
    if (!pageInWorkspace(page, wdims)) return false
    return Object.entries(wdims).every(([d, v]) => !st.dims?.[d] || st.dims[d] === v)
  })
}

/* ------------------------------------------------------------------ */
/* Sections and varying axes (SPEC §1.3)                               */
/* ------------------------------------------------------------------ */

/**
 * Pages clustered by `group`, groups in first-appearance order, ungrouped
 * last (as one trailing cluster with no label). The canvas and the table of
 * contents both read this, so they never disagree about the order.
 */
export function groupPages<T extends PageDef>(pages: T[]): { group?: string; pages: T[] }[] {
  const named = new Map<string, T[]>()
  const rest: T[] = []
  for (const p of pages) {
    if (!p.group) rest.push(p)
    else named.set(p.group, [...(named.get(p.group) ?? []), p])
  }
  const out: { group?: string; pages: T[] }[] = [...named.entries()].map(([group, ps]) => ({ group, pages: ps }))
  if (rest.length) out.push({ pages: rest })
  return out
}

/**
 * The page-scoped dimensions that actually differ across a set of resolved
 * instances, widest declared axis first. A card only ever labels these: a
 * dimension every instance shares says nothing, and a page that varies
 * nothing needs no label at all (the "row of dashes" problem).
 * Workspace axes are fixed for the whole canvas, so they never count.
 */
export function varyingDims(page: PageDef, instances: Record<string, string>[]): string[] {
  return Object.keys(page.dimensions)
    .filter((d) => !isWorkspaceDim(d) && new Set(instances.map((i) => i[d])).size > 1)
    .sort((a, b) => page.dimensions[b].length - page.dimensions[a].length)
}

/**
 * The page-scoped dimensions whose value changes across a list of resolved
 * assignments, in manifest order. Used for a scenario lane, where the cards
 * sit on different pages: what moves between steps (a lifecycle advancing) is
 * worth a chip, what holds still for the whole walkthrough is not.
 */
export function varyingAcross(assignments: Record<string, string>[]): string[] {
  const seen = new Map<string, Set<string>>()
  for (const a of assignments) {
    for (const [d, v] of Object.entries(a)) {
      if (isWorkspaceDim(d)) continue
      const vs = seen.get(d) ?? new Set<string>()
      vs.add(v)
      seen.set(d, vs)
    }
  }
  return manifest.dimensions.map((d) => d.id).filter((d) => (seen.get(d)?.size ?? 0) > 1)
}

/** Resolve the full dimension assignment for a page: overrides > defaults > first value. */
export function resolveDims(page: PageDef, overrides?: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [dimId, values] of Object.entries(page.dimensions)) {
    out[dimId] = overrides?.[dimId] ?? page.defaults?.[dimId] ?? values[0]
  }
  return out
}

/** Parse dimension overrides for a page out of URLSearchParams. */
export function dimsFromParams(page: PageDef, sp: URLSearchParams): Record<string, string> {
  const wdims = workspaceDimsFromParams(sp)
  const overrides: Record<string, string> = {}
  for (const dimId of Object.keys(page.dimensions)) {
    // A workspace axis is decided for the whole workspace: the active value wins
    // over this page's own default (which would otherwise differ page to page).
    if (isWorkspaceDim(dimId) && page.dimensions[dimId].includes(wdims[dimId])) {
      overrides[dimId] = wdims[dimId]
      continue
    }
    const v = sp.get(`d_${dimId}`)
    if (v && page.dimensions[dimId].includes(v)) overrides[dimId] = v
  }
  return resolveDims(page, overrides)
}

/* ------------------------------------------------------------------ */
/* Snapshots                                                           */
/* ------------------------------------------------------------------ */

/** Stable key identifying a page instance (page + full dimension assignment). */
export function instanceKey(pageId: string, dims: Record<string, string>): string {
  return modelInstanceKey(pageId, dims)
}

/** Conventional snapshot file name for an instance (what scripts/scan.mjs writes). */
export function snapshotFile(page: PageDef, dims: Record<string, string>): string {
  return `${snapshotStem(page, dims)}.webp`
}

/** The scan entry for an instance, if the index has one. */
export function snapshotEntry(page: PageDef, dims: Record<string, string>): SnapshotEntry | undefined {
  return snapshotIndex[instanceKey(page.id, resolveDims(page, dims))]
}

/**
 * URL of the instance's pre-rendered snapshot. Cards use it as their
 * far-view image and fall back to a label when the file doesn't exist.
 */
export function snapshotUrl(page: PageDef, dims: Record<string, string>): string {
  const entry = snapshotEntry(page, dims)
  const v = entry?.at ? `?v=${encodeURIComponent(entry.at)}` : ""
  return `${snapshotsBase()}/${entry?.file ?? snapshotFile(page, dims)}${v}`
}

/** The target id this element itself carries (no ancestor walk), if any. */
export function ownTargetId(el: Element): string | null {
  const attrs = manifest.viewer?.targetAttrs?.length ? manifest.viewer.targetAttrs : DEFAULT_TARGET_ATTRS
  for (const a of attrs) {
    const v = el.getAttribute(a)
    if (v) return v
  }
  return null
}

/* ------------------------------------------------------------------ */
/* Reverse matching: which (page, dims) is the prototype showing?       */
/* The player follows in-frame navigation with this; anything that does */
/* not match a registered page is reported as drift.                    */
/* ------------------------------------------------------------------ */

/**
 * Turn a template string with `{dim}` placeholders into a regex source plus
 * the ordered list of dims it captures. `capture` is the pattern used for
 * each placeholder's capture group — either a fixed string, or a function of
 * whether the placeholder is the last one in the template (so a multi-dim
 * template like `simple-{a}-{b}` can make interior groups lazy and only let
 * the final one soak up the rest, avoiding greedy misattribution).
 */
function compileTemplate(str: string, capture: string | ((isLast: boolean) => string)): { src: string; dims: string[] } {
  const dims: string[] = []
  const parts = str.split(/(\{[a-zA-Z0-9_-]+\})/)
  const lastPlaceholder = parts.reduce(
    (last, part, i) => (/^\{[a-zA-Z0-9_-]+\}$/.test(part) ? i : last),
    -1
  )
  const src = parts
    .map((part, i) => {
      const m = part.match(/^\{([a-zA-Z0-9_-]+)\}$/)
      if (m) {
        dims.push(m[1])
        return `(${typeof capture === "function" ? capture(i === lastPlaceholder) : capture})`
      }
      return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    })
    .join("")
  return { src, dims }
}

type QueryMatcher = { key: string } & ({ dims: string[]; re: RegExp } | { dims: null; value: string })

function templateParts(page: PageDef): { pathRe: RegExp; pathDims: string[]; query: QueryMatcher[] } {
  const [pathT, queryT = ""] = (page.url ?? "").split("?")
  const abs = /^[a-z]+:\/\//i.test(pathT)
  const pathT2 = abs ? new URL(pathT).pathname : `${appBase}${pathT.startsWith("/") ? "" : "/"}${pathT}`
  const { src: pathSrc, dims: pathDims } = compileTemplate(pathT2, "[^/?#]+")
  // Query values are matched against the already-decoded URLSearchParams value
  // (no `/` or `&` boundary to lean on), so interior placeholders are lazy and
  // only the last one is greedy — `{a}-{b}` splits at the first `-`.
  const query: QueryMatcher[] = [...new URLSearchParams(queryT)].map(([key, v]) => {
    const { src, dims } = compileTemplate(v, (isLast) => (isLast ? ".*" : ".*?"))
    return dims.length ? { key, dims, re: new RegExp(`^${src}$`) } : { key, dims: null, value: v }
  })
  return { pathRe: new RegExp(`^${pathSrc}/?$`), pathDims, query }
}

export function matchAppUrl(href: string): { page: PageDef; dims: Record<string, string> } | null {
  let u: URL
  try {
    u = new URL(href, location.origin)
  } catch {
    return null
  }
  // Named states first (SPEC §1.3a): a state matches when the path is equal
  // and every query param its URL sets is present with the same value. The
  // most specific match (most params) wins.
  let best: { page: PageDef; dims: Record<string, string>; score: number } | null = null
  for (const page of manifest.pages) {
    for (const st of page.states ?? []) {
      const href = stateHref(page, { [STATE_DIM]: st.id }, appBase)
      if (!href) continue
      const su = new URL(href, location.origin)
      if (su.pathname.replace(/\/+$/, "") !== u.pathname.replace(/\/+$/, "")) continue
      const params = [...su.searchParams]
      if (!params.every(([k, v]) => u.searchParams.get(k) === v)) continue
      if (!best || params.length > best.score) best = { page, dims: { [STATE_DIM]: st.id }, score: params.length }
    }
  }
  if (best) return { page: best.page, dims: best.dims }
  for (const page of manifest.pages) {
    if (page.states || !page.url) continue
    const { pathRe, pathDims, query } = templateParts(page)
    const m = u.pathname.match(pathRe)
    if (!m) continue
    const dims: Record<string, string> = {}
    pathDims.forEach((d, i) => (dims[d] = decodeURIComponent(m[i + 1])))
    let ok = true
    for (const qm of query) {
      const pv = u.searchParams.get(qm.key)
      if (qm.dims === null) {
        if (pv !== qm.value) {
          ok = false
          break
        }
        continue
      }
      // Missing param → every dim it would have carried is left unset.
      if (pv == null) continue
      const qmatch = pv.match(qm.re)
      if (!qmatch) {
        ok = false
        break
      }
      qm.dims.forEach((d, i) => (dims[d] = qmatch[i + 1]))
    }
    if (!ok) continue
    // Values the page does not declare are not this page (e.g. a role it doesn't render).
    if (Object.entries(dims).some(([d, v]) => page.dimensions[d] && !page.dimensions[d].includes(v))) continue
    return { page, dims: resolveDims(page, dims) }
  }
  return null
}

export function dimsEqual(a: Record<string, string>, b: Record<string, string>): boolean {
  const ka = Object.keys(a)
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k])
}
