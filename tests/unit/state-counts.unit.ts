import { describe, it, expect } from "vitest"
import { countOnState, describeCount } from "../../src/stavy/comments/stateCounts"
import type { Comment } from "../../src/stavy/comments/store"

const c = (over: Partial<Comment>): Comment =>
  ({ id: Math.random().toString(36), body: "x", author: "a", createdAt: 0, status: "open", resolved: false, replies: [], page: "list", dims: { state: "empty", role: "manager" }, ...over }) as Comment

describe("comments on a state", () => {
  const all = [
    c({}),
    c({ round: "2026-12-01-ann" }),
    c({ status: "addressed" }),
    c({ status: "closed", resolved: true }),
    c({ dims: { state: "loaded", role: "manager" } }),
    c({ dims: { state: "empty" } }), // a partial assignment is another state
    c({ page: "detail" }),
    c({ url: "/list?tab=2" }), // made off the map: not on this state
    c({ board: "b1", page: undefined, dims: undefined }),
  ]
  it("counts every round, on the exact page and the full assignment", () => {
    expect(countOnState(all, "list", { state: "empty", role: "manager" })).toEqual({ open: 2, addressed: 1, closed: 1 })
    expect(countOnState(all, "list", { role: "manager", state: "loaded" })).toEqual({ open: 1, addressed: 0, closed: 0 })
    expect(countOnState(all, "list", { state: "error", role: "manager" })).toEqual({ open: 0, addressed: 0, closed: 0 })
  })
  it("says it in words", () => {
    expect(describeCount({ open: 3, addressed: 0, closed: 0 })).toBe("3 open comments")
    expect(describeCount({ open: 1, addressed: 0, closed: 0 })).toBe("1 open comment")
    expect(describeCount({ open: 1, addressed: 2, closed: 1 })).toBe("1 open, 2 addressed, 1 closed comments")
    expect(describeCount({ open: 0, addressed: 0, closed: 1 })).toBe("1 closed comment")
    expect(describeCount({ open: 0, addressed: 0, closed: 0 })).toBe("")
  })
})
