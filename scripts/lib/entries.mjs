// Per-entry content: the decision log and the changelog as one small file per
// entry, `stavy-content/decisions/<YYYY-MM-DD>-<slug>.md` and
// `stavy-content/changelog/<YYYY-MM-DD>-<slug>.md`. Two branches that each add
// an entry add two different files, so a merge has nothing to resolve. No
// sequence numbers anywhere: the name is the date and a slug of the title.
// Pure (no file access): the viewer imports it too. See entries-fs.mjs.

/** The two logs: the folder that holds their entries, and the single file older workspaces still have. */
export const ENTRY_KINDS = {
  decisions: { dir: "decisions", legacy: "decisions.md", title: "Decisions" },
  changelog: { dir: "changelog", legacy: "changelog.md", title: "Changelog" },
}

export const ENTRY_NAME = /^(\d{4}-\d{2}-\d{2})-([a-z0-9][a-z0-9-]*)\.md$/

/** Lowercase ASCII words joined by hyphens, at most 60 characters; "entry" when nothing is left. */
export function slugify(title, max = 60) {
  const s = String(title ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "")
  return s || "entry"
}

/** `{ date, slug }` of an entry file name, or null when the name is not one. */
export function parseEntryName(name) {
  const m = ENTRY_NAME.exec(String(name))
  return m ? { date: m[1], slug: m[2] } : null
}

/** Entry file names, newest date first, ties by slug. Names that are not entries are dropped. */
export function sortEntryNames(names) {
  return names
    .filter((n) => ENTRY_NAME.test(n))
    .sort((a, b) => {
      const x = parseEntryName(a)
      const y = parseEntryName(b)
      return x.date === y.date ? (x.slug < y.slug ? -1 : x.slug > y.slug ? 1 : 0) : x.date < y.date ? 1 : -1
    })
}

/** An entry's id: its file name without .md (`<date>-<slug>`). It never changes: a title can be edited, the file is not renamed. */
export const entryId = (name) => String(name).replace(/\.md$/i, "")

/**
 * Find the entry a reference points at. `ref` is the full id or the bare slug (a `.md` is ignored, case is not
 * significant). { kind: "match", name } when one entry fits; { kind: "ambiguous", names } when a bare slug fits
 * several (the caller lists them, never picks one); { kind: "none" }.
 */
export function resolveEntryRef(ref, names) {
  const r = String(ref ?? "").trim().replace(/\.md$/i, "").toLowerCase()
  const exact = names.find((n) => entryId(n) === r)
  if (exact) return { kind: "match", name: exact }
  const bySlug = names.filter((n) => parseEntryName(n)?.slug === r)
  if (bySlug.length === 1) return { kind: "match", name: bySlug[0] }
  if (bySlug.length > 1) return { kind: "ambiguous", names: bySlug }
  return { kind: "none" }
}

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789"
const randomSuffix = () => Array.from({ length: 4 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("")

/**
 * The file name for a new entry. On a same-date same-slug collision a 4-character
 * random suffix is added (never a counter), and drawn again if that exists too.
 * `taken` is a Set of names or a function `(name) => boolean`.
 */
export function entryName(date, title, taken = new Set(), random = randomSuffix) {
  const has = typeof taken === "function" ? taken : (n) => taken.has(n)
  const slug = slugify(title)
  let name = `${date}-${slug}.md`
  while (has(name)) name = `${date}-${slug}-${random()}.md`
  return name
}

/** `{ title, body }` of an entry file: the first `# ` heading is the title, the rest the body. */
export function parseEntryFile(text, name = "") {
  const lines = String(text).replace(/^﻿/, "").split(/\r?\n/)
  const at = lines.findIndex((l) => /^#\s+\S/.test(l))
  if (at === -1 || lines.slice(0, at).some((l) => l.trim())) {
    const slug = parseEntryName(name)?.slug ?? ""
    return { title: slug.replace(/-/g, " ") || "Untitled", body: lines.join("\n").trim() }
  }
  return { title: lines[at].replace(/^#\s+/, "").replace(/\s*#*\s*$/, "").trim(), body: lines.slice(at + 1).join("\n").trim() }
}

const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim()

export const DECISION_STATUSES = ["decided", "open", "superseded"]

/** The text of a decision file. Free text is collapsed to one line, so a field can not smuggle in another heading or field. */
export function renderDecision({ title, why, alternatives, status = "decided", supersededBy }) {
  const lines = [`# ${oneLine(title).replace(/^#+\s*/, "")}`, ""]
  lines.push(`**Why:** ${oneLine(why)}`)
  if (oneLine(alternatives)) lines.push(`**Alternatives:** ${oneLine(alternatives)}`)
  lines.push(`**Status:** ${status}`)
  if (supersededBy) lines.push(`**Superseded by:** ${supersededBy}`)
  return lines.join("\n") + "\n"
}

/**
 * The log as one Markdown text: every entry file as a `##` section (newest
 * first), then the legacy single file's own sections under "Earlier".
 * `files` are `{ name, text }` in the order they should appear.
 */
export function composeLog(kind, files, legacyText) {
  const { title } = ENTRY_KINDS[kind]
  const out = [`# ${title}`, ""]
  for (const f of files) {
    const e = parseEntryFile(f.text, f.name)
    const date = parseEntryName(f.name)?.date
    out.push(`## ${date ? `${date} — ` : ""}${e.title}`, "", `*id:* \`${entryId(f.name)}\``, "", e.body, "")
  }
  if (legacyText?.trim()) {
    const body = legacyText.replace(/^﻿/, "").replace(/^\s*#\s+.*\r?\n/, "").trim()
    if (files.length) out.push("---", "", "*Earlier, from the single file this log used to be:*", "")
    out.push(body, "")
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n"
}
