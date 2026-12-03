export declare const ENTRY_KINDS: Record<"decisions" | "changelog", { dir: string; legacy: string; title: string }>
export declare const ENTRY_NAME: RegExp
export declare const DECISION_STATUSES: string[]
export declare function slugify(title: string, max?: number): string
export declare function parseEntryName(name: string): { date: string; slug: string } | null
export declare function sortEntryNames(names: string[]): string[]
export declare function entryName(date: string, title: string, taken?: Set<string> | ((n: string) => boolean), random?: () => string): string
export declare function parseEntryFile(text: string, name?: string): { title: string; body: string }
export declare function renderDecision(d: { title: string; why: string; alternatives?: string; status?: string; supersededBy?: string }): string
export declare function composeLog(kind: "decisions" | "changelog", files: Array<{ name: string; text: string }>, legacyText?: string | null): string
export declare const entryId: (name: string) => string
export declare function resolveEntryRef(ref: string, names: string[]): { kind: "match"; name: string } | { kind: "ambiguous"; names: string[] } | { kind: "none" }
