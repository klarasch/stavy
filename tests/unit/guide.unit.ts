import { describe, it, expect } from "vitest"
import { guideOffStep, stepState } from "../../src/stavy/guide"
import type { PageDef, Scenario } from "../../src/stavy/types"

const page = { id: "list", label: "List", url: "/list", dimensions: { state: ["loaded", "empty"], size: ["wide", "narrow"] }, defaults: { size: "wide" } } as unknown as PageDef
const guide = {
  id: "g",
  label: "G",
  steps: [
    { page: "list", dims: { state: "empty" }, title: "a" },
    { page: "list", dims: { state: "empty" }, title: "b, same state as a" },
    { page: "other", title: "c" },
  ],
} as unknown as Scenario

describe("guide step versus state", () => {
  it("a step's state is the page's own axes with defaults filled in", () => {
    expect(stepState(page, { state: "empty" })).toEqual({ state: "empty", size: "wide" })
  })
  it("two steps may share one state: that is not a mismatch", () => {
    expect(guideOffStep(page, guide, 0, { state: "empty", size: "wide" }, true)).toBe(false)
    expect(guideOffStep(page, guide, 1, { state: "empty", size: "wide" }, true)).toBe(false)
  })
  it("a state changed by hand (an edited URL) is off the step", () => {
    expect(guideOffStep(page, guide, 0, { state: "loaded", size: "wide" }, true)).toBe(true)
    expect(guideOffStep(page, guide, 0, { state: "empty", size: "narrow" }, true)).toBe(true)
  })
  it("a URL that names no axes of its own is the step's own state (a deep link)", () => {
    expect(guideOffStep(page, guide, 0, { state: "loaded", size: "wide" }, false)).toBe(false)
  })
  it("a step on another page is not compared with this page's state", () => {
    expect(guideOffStep(page, guide, 2, { state: "loaded", size: "wide" }, true)).toBe(false)
  })
  it("no guide, no mismatch", () => {
    expect(guideOffStep(page, undefined, 0, { state: "loaded", size: "wide" }, true)).toBe(false)
  })
})
