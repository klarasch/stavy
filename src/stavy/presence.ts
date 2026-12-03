import { useEffect, useState } from "react"
import { contentUrl, loadText } from "./manifest"
import { useContentRev } from "./dev"
import { ENTRY_KINDS, parseEntryFile, parseEntryName, sortEntryNames } from "../../scripts/lib/entries.mjs"

/** A checkpoint's written note, `stavy-content/changes/<date>-<name>.md`. */
export interface ChangeNote {
  /** The file name, `2026-11-14-rbac-v2.md` */
  name: string
  /** Its doc id in Docs: `changes/2026-11-14-rbac-v2` */
  id: string
  title: string
  date: string
  /** The note without its title */
  body: string
}

/**
 * What the content folder actually has, so the chrome never offers a page that
 * would open an error: whether the changelog and the decision log have any
 * entry (one file each, or the old single file), and the written checkpoint
 * notes in changes/. Read once per content revision, shared by every caller.
 */
export interface Presence {
  ready: boolean
  changelog: boolean
  decisions: boolean
  changes: ChangeNote[]
}

const EMPTY: Presence = { ready: false, changelog: false, decisions: false, changes: [] }
let cache: { rev: number; p: Promise<Presence> } | null = null
let last: Presence = EMPTY

const exists = (rel: string) => loadText(rel).then(() => true, () => false)

async function readPresence(): Promise<Presence> {
  let listing: Record<string, unknown> = {}
  try {
    const r = await fetch(contentUrl("entries.json"), { cache: "no-store" })
    if (r.ok) listing = await r.json()
  } catch {
    /* static host without a listing: only the single files count */
  }
  const names = (k: string) => (Array.isArray(listing[k]) ? sortEntryNames((listing[k] as unknown[]).filter((n): n is string => typeof n === "string")) : [])
  // `changes` is listed by dev servers and builds that know about checkpoint notes; older ones leave it out.
  const changeNames = names("changes")
  const [changelogLegacy, decisionsLegacy, ...texts] = await Promise.all([
    names("changelog").length ? Promise.resolve(true) : exists(ENTRY_KINDS.changelog.legacy),
    names("decisions").length ? Promise.resolve(true) : exists(ENTRY_KINDS.decisions.legacy),
    ...changeNames.map((n) => loadText(`changes/${n}`).then((t) => t, () => null)),
  ])
  const changes = changeNames.flatMap((name, i): ChangeNote[] => {
    const text = texts[i] as string | null
    if (text == null) return []
    const e = parseEntryFile(text, name)
    return [{ name, id: `changes/${name.replace(/\.md$/, "")}`, title: e.title, date: parseEntryName(name)?.date ?? "", body: e.body }]
  })
  return { ready: true, changelog: !!changelogLegacy, decisions: !!decisionsLegacy, changes }
}

export function usePresence(): Presence {
  const rev = useContentRev()
  const [p, setP] = useState<Presence>(last)
  useEffect(() => {
    if (!cache || cache.rev !== rev) cache = { rev, p: readPresence() }
    let off = false
    void cache.p.then((v) => {
      last = v
      if (!off) setP(v)
    })
    return () => {
      off = true
    }
  }, [rev])
  return p
}

/* ------------------------------------------------------------------ */
/* The docs that exist                                                  */
/* ------------------------------------------------------------------ */

export interface DocEntry {
  id: string
  title: string
  src?: string
  description?: string
  date?: string
}

const LOGS = { changelog: ENTRY_KINDS.changelog.legacy, decisions: ENTRY_KINDS.decisions.legacy } as const
/** A listed doc that is really the decision log or the changelog (read from its entries, not one file). */
export const logKindOf = (d: { id: string; src?: string }): "changelog" | "decisions" | null =>
  (d.id === "changelog" || d.id === "decisions") && (!d.src || d.src === LOGS[d.id]) ? d.id : null
export const docPathOf = (d: { id: string; src?: string }) => d.src ?? (logKindOf(d) ? LOGS[d.id as keyof typeof LOGS] : d.id.startsWith("changes/") ? `${d.id}.md` : `docs/${d.id}.md`)

let missingCache: { key: string; p: Promise<Set<string>> } | null = null

/**
 * Every doc that can be opened, in two groups: Docs (listed docs whose file is
 * there, and the decision log when it has entries) and What changed (the
 * changelog when it has entries, then the checkpoint notes). A doc listed in
 * index.json whose file is missing is left out, so nothing offers an error.
 */
export function useDocList(listed: DocEntry[]): { ready: boolean; docs: DocEntry[]; changes: DocEntry[] } {
  const presence = usePresence()
  const rev = useContentRev()
  const plain = listed.filter((d) => !logKindOf(d))
  const key = `${rev}|${plain.map(docPathOf).join(",")}`
  const [missing, setMissing] = useState<{ key: string; set: Set<string> } | null>(null)
  useEffect(() => {
    if (!missingCache || missingCache.key !== key)
      missingCache = { key, p: Promise.all(plain.map((d) => exists(docPathOf(d)).then((ok) => (ok ? null : d.id)))).then((ids) => new Set(ids.filter((x): x is string => !!x))) }
    let off = false
    void missingCache.p.then((set) => !off && setMissing({ key, set }))
    return () => {
      off = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const gone = missing?.set ?? new Set<string>()
  const docs: DocEntry[] = []
  const changes: DocEntry[] = []
  for (const d of listed) {
    const log = logKindOf(d)
    if (log === "changelog") presence.changelog && changes.push(d)
    else if (log === "decisions") presence.decisions && docs.push(d)
    else if (!gone.has(d.id)) docs.push(d)
  }
  if (presence.decisions && !listed.some((d) => d.id === "decisions")) docs.push({ id: "decisions", title: "Decisions" })
  if (presence.changelog && !listed.some((d) => d.id === "changelog")) changes.unshift({ id: "changelog", title: "Changelog" })
  for (const c of presence.changes) changes.push({ id: c.id, title: c.title, date: c.date })
  return { ready: presence.ready && missing?.key === key, docs, changes }
}
