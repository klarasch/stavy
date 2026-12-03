import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { findTarget } from "../manifest"
import { hostRect, onFrameChange } from "../frame"
import type { AnnotationDef } from "../types"

interface Pin extends AnnotationDef {
  top: number
  left: number
  /** The annotated element, in host coordinates */
  box: { top: number; left: number; right: number; bottom: number }
}

const NOTE_W = 288
const GAP = 12

/** Beside the element it explains (right, else left, else under it), never over it; kept inside the window. */
function notePlace(b: Pin["box"]): React.CSSProperties {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const top = Math.max(8, Math.min(b.top, vh - 160))
  if (b.right + GAP + NOTE_W <= vw - 8) return { left: b.right + GAP, top }
  if (b.left - GAP - NOTE_W >= 8) return { left: b.left - GAP - NOTE_W, top }
  const below = b.bottom + GAP
  return { left: Math.max(8, Math.min(b.left, vw - NOTE_W - 8)), ...(below + 120 < vh ? { top: below } : { bottom: Math.max(8, vh - b.top + GAP) }) }
}

export type AnnotationMode = "hover" | "all"

/**
 * Annotation pins over the player frame. `hover`: numbered pins, note on
 * hover, click to keep it open. `all`: every note open at once (review /
 * print mode). Targets are measured inside the frame and drawn in a fixed
 * host layer, following the frame's scroll.
 */
export function AnnotationOverlay({
  annotations,
  iframe,
  doc,
  mode = "hover",
}: {
  annotations: AnnotationDef[]
  iframe: HTMLIFrameElement | null
  doc: Document | null
  mode?: AnnotationMode
}) {
  const [pins, setPins] = useState<Pin[]>([])
  const [pinned, setPinned] = useState<string | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)
  const isOpen = (id: string) => mode === "all" || pinned === id || hovered === id

  useEffect(() => {
    if (!iframe || !doc) {
      setPins([])
      return
    }
    let tries = 0
    let timer: ReturnType<typeof setTimeout>
    const measure = () => {
      const found: Pin[] = []
      for (const a of annotations) {
        const el = findTarget(doc, a.target)
        if (!el) continue
        const r = hostRect(el, iframe)
        found.push({ ...a, top: r.top - 10, left: r.left + r.width - 10, box: { top: r.top, left: r.left, right: r.left + r.width, bottom: r.top + r.height } })
      }
      setPins(found)
    }
    const settle = () => {
      measure()
      if (tries++ < 20) timer = setTimeout(settle, 250)
    }
    settle()
    const off = onFrameChange(iframe, measure)
    return () => {
      clearTimeout(timer)
      off()
    }
  }, [annotations, iframe, doc])

  return createPortal(
    <div className="ps-fixed-layer" data-ps-ui>
      {pins.map((p, i) => (
        <div
          key={p.target}
          className="absolute"
          style={{ top: p.top, left: p.left, zIndex: isOpen(p.target) ? 2 : 1, pointerEvents: "auto" }}
          onMouseEnter={() => setHovered(p.target)}
          onMouseLeave={() => setHovered(null)}
        >
          <button className="ps-pin size-6! text-[11px]!" onClick={() => setPinned(pinned === p.target ? null : p.target)}>
            {i + 1}
          </button>
        </div>
      ))}
      {pins.map((p) =>
        isOpen(p.target) ? (
          <div
            key={`note:${p.target}`}
            className="ps ps-glass-strong fixed rounded-xl p-3.5 ps-annot-note"
            data-annot-note={p.target}
            style={{ ...notePlace(p.box), width: NOTE_W, pointerEvents: "auto", zIndex: 3 }}
            onMouseEnter={() => setHovered(p.target)}
            onMouseLeave={() => setHovered(null)}
          >
            <div className="text-[13px] font-semibold mb-1">{p.title}</div>
            <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--ps-muted)" }}>
              {p.note}
            </p>
          </div>
        ) : null
      )}
    </div>,
    document.body
  )
}
