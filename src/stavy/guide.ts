import { dimsEqual, isWorkspaceDim, resolveDims } from "./manifest"
import type { PageDef, Scenario } from "./types"

/*
 * A guide STEP is not a STATE.
 *
 * A step names a registered page and dimensions (a state) and a target to halo,
 * but several steps can share one state, a step may be reached by clicking in
 * the app (`via: "click"`, `hold`) so the app changes in place without a new
 * state, and a guide can revisit states. So the player never derives the step
 * from the state: the step is the viewer URL's `ts`, the state is whatever
 * the frame shows, and the two only have to agree on the state the step asks
 * for. While a guide plays it owns the state (the selector is a read-only
 * label, the dock shows the step controls). If the state is changed some other
 * way (an edited URL), the guide pauses instead of continuing on a mismatch.
 */

/** The state a step asks for, as the viewer URL would carry it: the page's own axes (workspace axes belong to the workspace). */
export function stepState(page: PageDef, stepDims?: Record<string, string>): Record<string, string> {
  const full = resolveDims(page, stepDims)
  const out: Record<string, string> = {}
  for (const [d, v] of Object.entries(full)) if (!isWorkspaceDim(d)) out[d] = v
  return out
}

/** True when the viewer shows a state other than the step's: the URL names its own axes and they disagree. */
export function guideOffStep(page: PageDef, scenario: Scenario | undefined, stepIdx: number, dims: Record<string, string>, explicit: boolean): boolean {
  const step = scenario?.steps[stepIdx]
  if (!scenario || !step || !explicit || step.page !== page.id) return false
  const want = stepState(page, step.dims)
  const have: Record<string, string> = {}
  for (const d of Object.keys(want)) have[d] = dims[d]
  return !dimsEqual(want, have)
}

/** What the dock's guide controls call on the tour overlay (which owns advancing, clicking the target and holding). */
export interface GuideApi {
  next: () => void
  prev: () => void
  jump: (idx: number) => void
}
