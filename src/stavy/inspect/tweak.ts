/**
 * Tweak panel logic that needs no React: the workspace's tweak config (with
 * the Tailwind default), where an element was written, and the requests the
 * panel sends. The rewrite itself lives in scripts/lib/tweak.mjs and runs in
 * the dev server only.
 */
import type { InspectTweakSettings } from "../types"

export interface ClassGroup {
  id: string
  label: string
  /** Mutually exclusive, in order */
  classes: string[]
}

export interface VariantDef {
  component: string
  prop: string
  options: string[]
}

export interface TweakConfig {
  groups: ClassGroup[]
  variants: VariantDef[]
  sharedPaths: string[]
}

const scale = (prefix: string, steps: Array<string | number>) => steps.map((n) => `${prefix}-${n}`)
const SPACE = [0, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 16]

/**
 * Used only when the workspace gives no `viewer.inspect.tweak.groups`. Tailwind's
 * own names, because that is the one scale a prototype can have without saying
 * so; every other design system declares its own.
 */
export const DEFAULT_GROUPS: ClassGroup[] = [
  { id: "gap", label: "Gap", classes: scale("gap", SPACE) },
  { id: "p", label: "Padding", classes: scale("p", SPACE) },
  { id: "px", label: "Padding ↔", classes: scale("px", SPACE) },
  { id: "py", label: "Padding ↕", classes: scale("py", SPACE) },
  { id: "m", label: "Margin", classes: scale("m", SPACE) },
  { id: "mt", label: "Margin top", classes: scale("mt", SPACE) },
  { id: "mb", label: "Margin bottom", classes: scale("mb", SPACE) },
  { id: "justify", label: "Justify", classes: ["justify-start", "justify-center", "justify-end", "justify-between", "justify-around"] },
  { id: "items", label: "Align items", classes: ["items-start", "items-center", "items-end", "items-stretch", "items-baseline"] },
  { id: "text-align", label: "Text align", classes: ["text-left", "text-center", "text-right"] },
]

export function compileTweak(input: InspectTweakSettings | undefined): TweakConfig {
  const ok = (a: unknown): a is string[] => Array.isArray(a) && a.every((x) => typeof x === "string")
  const groups =
    input?.groups === undefined
      ? DEFAULT_GROUPS
      : Array.isArray(input.groups)
        ? input.groups.filter((g) => g && typeof g.id === "string" && typeof g.label === "string" && ok(g.classes) && g.classes.length > 1)
        : []
  const variants = Array.isArray(input?.variants) ? input!.variants.filter((v) => v && typeof v.component === "string" && typeof v.prop === "string" && ok(v.options)) : []
  return { groups, variants, sharedPaths: ok(input?.sharedPaths) ? input!.sharedPaths!.map((p) => p.replace(/^\.?\//, "").replace(/\/?$/, "/")) : [] }
}

/** Where an element was written, as the dev build recorded it. */
export interface SourcePlace {
  file: string
  line: number
  col: number
}

/** The place a React props object was written (see scripts/lib/source-map.mjs); null in a build that doesn't record it. */
export function sourceOfProps(win: Window | null, props: unknown): SourcePlace | null {
  const map = (win as unknown as { __stavySources?: WeakMap<object, { file: string; line: number; col: number }> } | null)?.__stavySources
  if (!map || !props || typeof props !== "object") return null
  const s = map.get(props as object)
  return s && typeof s.file === "string" ? { file: s.file, line: s.line, col: s.col } : null
}

/** A source place with the project root taken off, for display and for the shared-folder check. */
export function relativeFile(file: string, root: string | null): string {
  if (root && file.startsWith(root + "/")) return file.slice(root.length + 1)
  return file
}

export function isShared(rel: string, cfg: TweakConfig): boolean {
  return cfg.sharedPaths.some((p) => rel.startsWith(p))
}

/** The group a class belongs to, if any. */
export function groupOf(cfg: TweakConfig, cls: string): ClassGroup | null {
  return cfg.groups.find((g) => g.classes.includes(cls)) ?? null
}

/** The class of `group` an element has now (from its literal classes), or null. */
export function currentOf(group: ClassGroup, classes: string[]): string | null {
  return classes.find((c) => group.classes.includes(c)) ?? null
}

export type TweakEdit =
  | { type: "class"; remove: string[]; add: string[]; expect?: string }
  | { type: "prop"; name: string; from: string | null; to: string }

export interface TweakRequest {
  file: string
  line: number
  col: number
  /** A host element's tag name; the server refuses when the source says otherwise */
  tag?: string
  edit: TweakEdit
}

export type TweakAnswer =
  | { ok: true; file: string; line: number; before: string; after: string; canUndo?: boolean }
  | { ok: false; code: string; reason: string }

/** Human sentence of an edit, for the change-request comment and the panel. */
export function describeEdit(e: TweakEdit): string {
  if (e.type === "class") {
    const was = e.remove.join(" ")
    const now = e.add.join(" ")
    return was && now ? `${was} → ${now}` : now ? `add ${now}` : `remove ${was}`
  }
  return `${e.name}: ${e.from ?? "(default)"} → ${e.to}`
}
