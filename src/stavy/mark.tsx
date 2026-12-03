import type { SVGProps } from "react"

/*
 * Stavy's own glyphs, drawn for the viewer (not vendored, so they live outside
 * the generated icons.tsx). Same 24-unit grid and stroke as the Lucide set.
 */

/** The Stavy mark: a frame holding one state. It means "Home" wherever it appears. */
export function StavyMark(p: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={24} height={24} viewBox="0 0 24 24" fill="none" aria-hidden {...p}>
      <rect x="3.25" y="3.25" width="17.5" height="17.5" rx="5.25" stroke="currentColor" strokeWidth="2" />
      <rect x="8" y="8" width="8" height="8" rx="2.25" fill="currentColor" />
    </svg>
  )
}

/** A design file (a vector path between two handles): Figma and other design-tool links. */
export function DesignFile(p: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={24} height={24} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
      <path d="M5 17C5 10 9 6 12 6s7 4 7 11" />
      <rect x="2.5" y="16.5" width="5" height="5" rx="1.2" />
      <rect x="16.5" y="16.5" width="5" height="5" rx="1.2" />
      <path d="M4 6h5M15 6h5" />
      <circle cx="12" cy="6" r="1.6" />
    </svg>
  )
}

/** More actions (three dots). */
export function MoreDots(p: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={24} height={24} viewBox="0 0 24 24" fill="currentColor" aria-hidden {...p}>
      <circle cx="5.5" cy="12" r="1.7" />
      <circle cx="12" cy="12" r="1.7" />
      <circle cx="18.5" cy="12" r="1.7" />
    </svg>
  )
}

/** What changed: a before/after mark (plus over minus) — never the screen glyph. */
export function Changes(p: SVGProps<SVGSVGElement>) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={24} height={24} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="M12 6.5v6M9 9.5h6M9 16.5h6" />
    </svg>
  )
}
