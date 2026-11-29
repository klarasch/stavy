import { describe, it, expect, beforeAll, afterAll, vi } from "vitest"
import { setManifest } from "../../src/stavy/manifest"
import { stateOnScreen } from "../../src/stavy/comments/CommentLayer"
import type { Manifest, PageDef } from "../../src/stavy/types"

beforeAll(() => {
  vi.stubGlobal("location", new URL("http://localhost/stavy/index.html"))
  const page = (id: string, url: string, dimensions: Record<string, string[]>) => ({ id, label: id, url, dimensions }) as unknown as PageDef
  setManifest({
    version: "0.2",
    product: { name: "" },
    dimensions: [],
    pages: [page("list", "/items?scene={scene}", { scene: ["a", "b"] }), page("other", "/other", {})],
    scenarios: [],
  } as unknown as Manifest)
})
afterAll(() => vi.unstubAllGlobals())

describe("stateOnScreen: where a comment is saved", () => {
  it("is the player's state when the frame has no address yet", () => {
    expect(stateOnScreen(null, "list", { scene: "a" })).toEqual({ page: "list", dims: { scene: "a" } })
  })

  it("is the player's state when the frame is on that state", () => {
    expect(stateOnScreen("/items?scene=a", "list", { scene: "a" })).toEqual({ page: "list", dims: { scene: "a" } })
  })

  it("is the registered state the frame is on, when it differs from the player's", () => {
    expect(stateOnScreen("/items?scene=b", "list", { scene: "a" })).toMatchObject({ page: "list", dims: { scene: "b" } })
    expect(stateOnScreen("/other", "list", { scene: "a" })).toMatchObject({ page: "other" })
  })

  it("is the URL, with the player's state as where it came from, when the app left the registered states", () => {
    expect(stateOnScreen("/nowhere?x=1", "list", { scene: "a" })).toEqual({ page: "list", dims: { scene: "a" }, url: "/nowhere?x=1" })
  })
})
