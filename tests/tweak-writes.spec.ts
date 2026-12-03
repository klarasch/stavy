import { type Page } from "@playwright/test"
import { test, expect } from "./same-origin"
import { readFileSync, rmSync, writeFileSync } from "node:fs"
// @ts-expect-error plain ES module shipped to adopters as-is
import { mergeRounds } from "../scripts/lib/rounds.mjs"

// The tweak panel: pick an element in the player, change a variant or a class,
// and "Apply" rewrites the one literal in the demo's own source (dev server
// only). What can't be written safely becomes a change-request comment.
// Writes real source, so the file is put back after every test.

const FILE = "src/demo/organisms/ApprovalActions.tsx"
const ROUNDS = "stavy-content/rounds"
let original = ""
test.beforeEach(() => {
  original = readFileSync(FILE, "utf8")
  rmSync(ROUNDS, { recursive: true, force: true })
})
test.afterEach(() => {
  writeFileSync(FILE, original)
  rmSync(ROUNDS, { recursive: true, force: true })
})

// Tweak is its own tool (tw=1, key R), apart from Inspect.
async function pinReject(page: Page, tool = "tw=1") {
  await page.goto(`/stavy/?p=expense-detail&d_role=manager&d_lifecycle=submitted&${tool}`)
  const box = (await page.frameLocator("iframe.ps-frame").locator('[data-proto="RejectButton"]').boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(page.locator('.ps-inspect-panel [data-section="tweak"] [data-tweak-source]')).toContainText("ApprovalActions.tsx")
}
const tweak = (page: Page) => page.locator('.ps-inspect-panel [data-section="tweak"]')

test("Tweak is its own tool: designer controls only; Inspect no longer carries them", async ({ page }) => {
  await pinReject(page)
  const panel = page.locator(".ps-inspect-panel")
  await expect(panel).toContainText("Tweak")
  await expect(panel.locator("[data-tweak-element]")).toContainText("Button")
  // where it is written is folded away, and none of the developer detail is there
  await expect(panel.locator(".ps-tweak-where")).not.toHaveAttribute("open", "")
  for (const dev of ["component", "props", "tokens", "classes", "accessibility", "source", "url"]) await expect(panel.locator(`[data-section="${dev}"]`)).toHaveCount(0)
  await expect(panel.getByText("copy reference")).toHaveCount(0)
  // the dock's toggle and its key
  await expect(page.locator(".ps-dock").getByRole("button", { name: /^Tweak/ })).toHaveAttribute("aria-pressed", "true")
  await page.keyboard.press("Escape") // unpin
  await page.keyboard.press("i") // Inspect replaces Tweak
  await expect(page).toHaveURL(/[?&]i=1/)
  await expect(page).not.toHaveURL(/tw=1/)
  await expect(panel).toContainText("Inspect")
  await expect(page.locator('.ps-shield[data-mode="inspect"]')).toBeVisible()
  const box = (await page.frameLocator("iframe.ps-frame").locator('[data-proto="RejectButton"]').boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(panel.locator('[data-section="component"]')).toBeVisible()
  await expect(panel.locator('[data-section="tweak"]')).toHaveCount(0)
  await page.keyboard.press("Escape")
  await page.keyboard.press("r")
  await expect(page).toHaveURL(/tw=1/)
  await expect(page).not.toHaveURL(/[?&]i=1/)
})

test("without the dev server (a published build, a reviewer) Tweak offers only Suggest change", async ({ page }) => {
  await page.route("**/__stavy/health", (r) => r.fulfill({ status: 404, body: "" }))
  await pinReject(page)
  await tweak(page).locator("[data-tweak-variant] select").selectOption("ghost")
  await expect(tweak(page).locator("[data-tweak-suggest]")).toBeVisible()
  await expect(tweak(page).locator("[data-tweak-apply]")).toHaveCount(0)
  await expect(tweak(page).locator("[data-tweak-undo]")).toHaveCount(0)
})

test("a variant change is written to the line that wrote it, and undone", async ({ page }) => {
  await pinReject(page)
  await tweak(page).locator("[data-tweak-variant] select").selectOption("ghost")
  await tweak(page).locator("[data-tweak-apply]").click()
  await expect(tweak(page).locator("[data-tweak-done]")).toContainText("ApprovalActions.tsx")
  const changed = readFileSync(FILE, "utf8")
  const was = original.split("\n")
  const now = changed.split("\n")
  const diff = now.map((l, i) => [was[i], l]).filter(([a, b]) => a !== b)
  expect(diff).toHaveLength(1)
  expect(diff[0][1]).toContain('<Button variant="ghost" onClick')
  await tweak(page).locator("[data-tweak-undo]").click()
  await expect.poll(() => readFileSync(FILE, "utf8")).toBe(original)
})

test("a literal class on a component's usage changes live and is written; undo puts it back", async ({ page }) => {
  await pinReject(page)
  await page.keyboard.press("ArrowUp") // the card content around the buttons
  await expect(tweak(page).locator("[data-tweak-source]")).toContainText("ApprovalActions.tsx:38")
  await tweak(page).locator('[data-tweak-group="gap"] select').selectOption("gap-4")
  // live in the frame before anything is written
  await expect(page.frameLocator("iframe.ps-frame").locator('[data-slot="card-content"].gap-4')).toHaveCount(1)
  expect(readFileSync(FILE, "utf8")).toBe(original)
  await tweak(page).locator("[data-tweak-apply]").click()
  await expect(tweak(page).locator("[data-tweak-done]")).toBeVisible()
  expect(readFileSync(FILE, "utf8")).toContain('<CardContent className="flex flex-col gap-4">')
  await tweak(page).locator("[data-tweak-undo]").click()
  await expect.poll(() => readFileSync(FILE, "utf8")).toBe(original)
})

test("inside a shared component nothing is written: it becomes a change request", async ({ page }) => {
  await pinReject(page)
  await page.keyboard.press("ArrowUp")
  await tweak(page).locator('[data-tweak-target="el"]').click() // the div the shared Card component renders
  await expect(tweak(page).locator("[data-tweak-source]")).toContainText("shared")
  await tweak(page).locator('[data-tweak-group="gap"] select').selectOption("gap-4")
  await expect(tweak(page).locator("[data-tweak-why]")).toContainText("shared")
  await expect(tweak(page).locator("[data-tweak-apply]")).toBeDisabled()
  await tweak(page).locator("[data-tweak-suggest]").click()
  expect(readFileSync(FILE, "utf8")).toBe(original)
  await expect
    .poll(async () => {
      const r = await page.request.get("/__stavy/rounds")
      const t = mergeRounds((await r.json()).rounds ?? []) as Array<Record<string, any>>
      return t.map((c) => [c.changeRequest, c.change?.edit?.add?.[0], c.status])
    })
    .toEqual([[true, "gap-4", "open"]])
})

test("the endpoint refuses paths outside the project and non-literal edits", async ({ request }) => {
  const post = async (body: object) => (await request.post("/__stavy/tweak", { data: body })).json()
  const edit = { type: "class", remove: ["a"], add: ["b"] }
  expect(await post({ op: "apply", file: "/etc/hosts", line: 1, col: 1, edit })).toMatchObject({ ok: false, code: "path" })
  expect(await post({ op: "apply", file: "../outside.tsx", line: 1, col: 1, edit })).toMatchObject({ ok: false })
  expect(await post({ op: "apply", file: "package.json", line: 1, col: 1, edit })).toMatchObject({ ok: false, code: "path" })
  expect(await post({ op: "plan", file: FILE, line: 1, col: 1, edit })).toMatchObject({ ok: false, code: "position" })
})
