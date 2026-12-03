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
