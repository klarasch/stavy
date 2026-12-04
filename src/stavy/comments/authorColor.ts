/*
 * One colour per person, the same on every machine and in every session: a hash
 * of the author's name picks a hue from a short curated list. Colour is never the
 * only signal: pins and avatars keep the initials, and the comments panel lists
 * who is who.
 *
 * Each hue has two tones. `deep` is for pins, which sit on the prototype or the
 * canvas whatever the viewer's theme: white initials on it pass 4.5:1, and it
 * stands 3:1 off a white page. `tint` is for avatars in the dark chrome: near-
 * black initials on it pass 4.5:1, and it stands 3:1 off the dark panel.
 *
 * The list leaves out teal and green-teal (the comment language) and amber and
 * yellow (the note language). It does include a violet and a fuchsia: the chrome
 * stays neutral, but eight people need eight hues that read apart, and these are
 * only ever a person's colour, never a control's.
 */

export interface AuthorHue {
  name: string
  /** Pins, and avatars in the light chrome: white text on it. */
  deep: string
  /** Avatars in the dark chrome: dark text on it. */
  tint: string
}

export const AUTHOR_TEXT_ON_DEEP = "#ffffff"
export const AUTHOR_TEXT_ON_TINT = "#18181b"

export const AUTHOR_PALETTE: readonly AuthorHue[] = [
  { name: "blue", deep: "#1d4ed8", tint: "#93c5fd" },
  { name: "rose", deep: "#be123c", tint: "#fda4af" },
  { name: "lime", deep: "#4d7c0f", tint: "#bef264" },
  { name: "violet", deep: "#6d28d9", tint: "#c4b5fd" },
  { name: "orange", deep: "#c2410c", tint: "#fca27a" },
  { name: "sky", deep: "#0369a1", tint: "#7dd3fc" },
  { name: "fuchsia", deep: "#a21caf", tint: "#f0abfc" },
  { name: "slate blue", deep: "#4338ca", tint: "#a5b4fc" },
]

/** The agent (and an unnamed author): a fixed neutral, so a person's hue never reads as the tool's. */
export const AGENT_HUE: AuthorHue = { name: "neutral", deep: "#52525b", tint: "#d4d4d8" }
export const AGENT_AUTHORS = new Set(["claude"])

/** The name as it is compared: trimmed, spaces collapsed, lower case. "Ann  Lee" and "ann lee" are one person. */
export function authorKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase()
}

/** FNV-1a, 32 bit, over the name's UTF-16 code units: small, fast, and the same everywhere. */
export function hashName(name: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

export function authorHue(name: string | undefined | null): AuthorHue {
  const key = authorKey(name ?? "")
  if (!key || AGENT_AUTHORS.has(key)) return AGENT_HUE
  return AUTHOR_PALETTE[hashName(key) % AUTHOR_PALETTE.length]
}

/** Inline style for an element that shows a person: the CSS picks the tone for its place and theme. */
export function authorStyle(name: string | undefined | null): Record<string, string> {
  const h = authorHue(name)
  return { "--ps-au": h.deep, "--ps-au-tint": h.tint }
}

/* ---- WCAG 2 contrast, for the tests and for anyone extending the list ---- */

function channel(c: number): number {
  const s = c / 255
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
}
export function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) throw new Error(`not a #rrggbb colour: ${hex}`)
  const n = parseInt(m[1], 16)
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
}
/** Hue angle in degrees (HSL), for keeping people's colours away from the reserved ones. */
export function hueOf(hex: string): number {
  const n = parseInt(hex.replace("#", ""), 16)
  const [r, g, b] = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
  const max = Math.max(r, g, b)
  const d = max - Math.min(r, g, b)
  if (!d) return 0
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return (h * 60 + 360) % 360
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
