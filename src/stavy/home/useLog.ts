import { useEffect, useState } from "react"
import { contentUrl, loadText } from "../manifest"
import { useContentRev } from "../dev"
import { ENTRY_KINDS, composeLog, parseEntryFile, parseEntryName } from "../../../scripts/lib/entries.mjs"
import { splitSections, type Section } from "./sections"

type Kind = "decisions" | "changelog"
export type LogEntry = { name: string; text: string }

/** The names in stavy-content/<kind>/ (newest first), from the listing the dev server or the build provides; [] when there is none. */
async function listNames(kind: Kind): Promise<string[]> {
  try {
    const r = await fetch(contentUrl("entries.json"), { cache: "no-store" })
    if (!r.ok) return []
    const j = await r.json()
    return Array.isArray(j?.[kind]) ? j[kind].filter((n: unknown): n is string => typeof n === "string" && !!parseEntryName(n)) : []
  } catch {
    return []
  }
}

const orNull = (p: Promise<string>) => p.then((t) => t, () => null)

/**
 * A log kept as one file per entry (decisions/, changelog/), plus the single
 * file older workspaces have (decisions.md, changelog.md). `limit` reads only
 * the newest files (Home); without it all of them (Docs). Live-reloads in dev.
 */
export function useLogEntries(kind: Kind | null, limit?: number): { files: LogEntry[]; legacy: string | null; ready: boolean } {
  const rev = useContentRev()
  const [state, setState] = useState<{ kind: Kind | null; files: LogEntry[]; legacy: string | null }>({ kind: null, files: [], legacy: null })
  useEffect(() => {
    if (!kind) return
    let off = false
    void (async () => {
      const names = (await listNames(kind)).slice(0, limit)
      const [legacy, ...texts] = await Promise.all([orNull(loadText(ENTRY_KINDS[kind].legacy)), ...names.map((n) => orNull(loadText(`${ENTRY_KINDS[kind].dir}/${n}`)))])
      if (off) return
      setState({ kind, files: names.flatMap((name, i) => (texts[i] == null ? [] : [{ name, text: texts[i] as string }])), legacy })
    })()
    return () => {
      off = true
    }
  }, [kind, limit, rev])
  return state.kind === kind && kind ? { files: state.files, legacy: state.legacy, ready: true } : { files: [], legacy: null, ready: false }
}

/** Entry files as `##`-style sections (title with its date), newest first. */
export function entrySections(files: LogEntry[]): Section[] {
  return files.map((f) => {
    const e = parseEntryFile(f.text, f.name)
    const date = parseEntryName(f.name)?.date
    return { title: date ? `${date} — ${e.title}` : e.title, body: e.body }
  })
}

/** Every section of a log: the entry files first, then the legacy file's sections (the "earlier" ones). */
export function allSections(files: LogEntry[], legacy: string | null): Section[] {
  return [...entrySections(files), ...(legacy ? splitSections(legacy) : [])]
}

/** The whole log as Markdown, for the Docs page. */
export function composedMarkdown(kind: Kind, files: LogEntry[], legacy: string | null): string {
  return composeLog(kind, files, legacy)
}
