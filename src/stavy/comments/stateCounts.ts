import type { Comment } from "./store"

export interface StateCount {
  open: number
  addressed: number
  closed: number
}

function sameDims(a: Record<string, string> | undefined, b: Record<string, string>): boolean {
  const A = a ?? {}
  const ka = Object.keys(A)
  return ka.length === Object.keys(b).length && ka.every((k) => A[k] === b[k])
}

/**
 * The comments on one state of a page, for the State selector: every round, matched on the exact page id and
 * the full dimension assignment. A comment made off the map (it has a `url`: the app had navigated somewhere
 * unregistered) is not on the state it came from, so it is not counted; neither are aliases.
 */
export function countOnState(comments: readonly Comment[], pageId: string, dims: Record<string, string>): StateCount {
  const out: StateCount = { open: 0, addressed: 0, closed: 0 }
  for (const c of comments) {
    if (c.doc != null || c.board != null || c.url || c.page !== pageId || !sameDims(c.dims, dims)) continue
    if (c.resolved || c.status === "closed") out.closed++
    else if (c.status === "addressed") out.addressed++
    else out.open++
  }
  return out
}

/** "3 open comments", "1 open, 2 addressed comments", "1 closed comment"; empty when there are none. */
export function describeCount(n: StateCount): string {
  const parts: string[] = []
  if (n.open) parts.push(`${n.open} open`)
  if (n.addressed) parts.push(`${n.addressed} addressed`)
  if (n.closed) parts.push(`${n.closed} closed`)
  if (!parts.length) return ""
  const total = n.open + n.addressed + n.closed
  return `${parts.join(", ")} comment${total === 1 ? "" : "s"}`
}
