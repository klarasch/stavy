/**
 * Copy (the visible text of an element) on the client: which fields an element
 * has, what the dev server said about where each comes from, and how that is
 * put in words. The reading and the writing live in scripts/lib/tweak.mjs
 * (classifyCopy, planCopy, planCatalog) and run in the dev server only.
 */
import { manifest } from "../manifest"

export const COPY_FIELDS = ["children", "placeholder", "title", "aria-label", "alt", "label"] as const
export type CopyField = (typeof COPY_FIELDS)[number]

export interface CopyValue {
  field: CopyField
  label: string
  /** What the page shows for this field */
  text: string
}

const LABELS: Record<CopyField, string> = { children: "Text", placeholder: "Placeholder", title: "Title (tooltip)", "aria-label": "Screen reader label", alt: "Image description", label: "Label" }

/** The text fields a props object carries: its string children, and string props that are copy. */
export function copyValues(props: Record<string, unknown> | null | undefined): CopyValue[] {
  if (!props) return []
  const out: CopyValue[] = []
  const text = (c: unknown): string =>
    typeof c === "string" || typeof c === "number" ? String(c) : Array.isArray(c) ? c.map(text).join("") : ""
  const children = text(props.children)
  if (children.trim()) out.push({ field: "children", label: LABELS.children, text: children })
  for (const f of COPY_FIELDS) if (f !== "children" && typeof props[f] === "string" && (props[f] as string).trim()) out.push({ field: f, label: LABELS[f], text: props[f] as string })
  return out
}

/** The text with whitespace collapsed, as the page shows it and the code is compared to it. */
export const squash = (s: string) => s.replace(/\s+/g, " ").trim()

export type CopyClass =
  | { kind: "literal"; field: CopyField; text: string; line: number; col: number }
  | { kind: "catalog"; field: CopyField; key: string; locale: string; text: string; file: string }
  | { kind: "data"; field: CopyField; reason: string }
  /** Not classified: no dev server, no place recorded, or the server could not read it */
  | { kind: "unknown"; field: CopyField; reason: string }

export function toCopyClass(field: CopyField, a: Record<string, unknown>): CopyClass {
  if (a.ok === true && a.kind === "literal") return { kind: "literal", field, text: String(a.text), line: Number(a.line), col: Number(a.col) }
  if (a.ok === true && a.kind === "catalog") return { kind: "catalog", field, key: String(a.key), locale: String(a.locale), text: String(a.text), file: String(a.file ?? "") }
  if (a.ok === true && a.kind === "data") return { kind: "data", field, reason: String(a.reason) }
  return { kind: "unknown", field, reason: typeof a.reason === "string" ? a.reason : "could not be read" }
}

/** The locale dimension's value on screen (the first value when the page does not say), or undefined when the workspace has no locale dimension. */
export function localeOnScreen(dims: Record<string, string> | undefined): string | undefined {
  const d = manifest.dimensions.find((x) => x.kind === "locale")
  if (!d) return undefined
  return dims?.[d.id] ?? d.values[0]?.id
}

/** One line: where the text comes from. `rel` is the element's file, relative to the project. */
export function sourceLabel(c: CopyClass, rel: string | null, shared: boolean): string {
  if (c.kind === "literal") return `written here${rel ? ` at ${rel}:${c.line}` : ""}${shared ? " (a shared component)" : ""}`
  if (c.kind === "catalog") return `catalog key ${c.key}, locale ${c.locale}`
  if (c.kind === "data") return `from data: ${c.reason}`
  return `source unknown: ${c.reason}`
}
