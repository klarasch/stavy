import { ShotCard } from "../boards/ShotCard"
import { resolveShot } from "../boards/resolve"
import { stateLabel } from "../manifest"
import { Chip } from "../chrome"
import type { PageDef } from "../types"

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"

export interface ExplorationGroup {
  group: string
  options: { id: string; label: string; crop?: string }[]
}

/** A screen's exploration groups, options labelled A, B, C unless they say otherwise. */
export function explorationsOf(page: PageDef): ExplorationGroup[] {
  const out = new Map<string, ExplorationGroup>()
  for (const st of page.states ?? []) {
    const ex = st.exploration
    if (!ex?.group) continue
    const g = out.get(ex.group) ?? { group: ex.group, options: [] }
    g.options.push({ id: st.id, label: ex.label ?? LETTERS[g.options.length] ?? String(g.options.length + 1), crop: ex.crop })
    out.set(ex.group, g)
  }
  return [...out.values()]
}

/**
 * The temporary options of an exploration, side by side and cropped to the
 * component. Dashed and tagged so nobody mistakes them for finished screens;
 * picking one (`npm run stavy:pick`) removes the strip.
 */
export function ExplorationStrip({ page, width = 300 }: { page: PageDef; width?: number }) {
  const groups = explorationsOf(page)
  if (!groups.length) return null
  return (
    <div className="flex flex-col gap-6">
      {groups.map((g) => (
        <div key={g.group} className="ps-explo" data-exploration={g.group}>
          <div className="ps-sub mb-3">
            <span className="ps-zl inline-flex items-center gap-2">
              <span className="ps-chip ps-chip-sm">Exploration</span>
              {g.group} · temporary, pick one
            </span>
          </div>
          <div className="flex flex-wrap items-start gap-5">
            {g.options.map((o) => {
              const shot = resolveShot(page.id, { state: o.id, crop: o.crop })
              if (!shot) return null
              return (
                <div key={o.id} className="flex flex-col gap-1.5" data-exploration-option={o.id}>
                  <div className="ps-zl flex items-center gap-1.5">
                    <Chip sm accent>{o.label}</Chip>
                    <span className="text-[12px]" style={{ color: "var(--ps-muted)" }}>{stateLabel(page, o.id)}</span>
                  </div>
                  <ShotCard shot={shot} width={width} />
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}
