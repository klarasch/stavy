import { type Page } from "@playwright/test"
import { test, expect } from "./same-origin"
import { readFileSync, rmSync, writeFileSync } from "node:fs"

// Copy in the Tweak panel: text written in JSX and catalog entries are written
// (and undone byte for byte); text from data is only offered as a change request.
// Writes real source, so every file is put back after every test.
// Run alone: STAVY_PORT=5205 npx playwright test tests/tweak-copy-writes.spec.ts --no-deps

const CTA = "src/demo/components/submit-cta.tsx"
const ACTIONS = "src/demo/organisms/ApprovalActions.tsx"
const CATALOG = "src/demo/strings.json"
const ROUNDS = "stavy-content/rounds"
const files = [CTA, ACTIONS, CATALOG]
let original: Record<string, string> = {}
test.beforeEach(() => {
  original = Object.fromEntries(files.map((f) => [f, readFileSync(f, "utf8")]))
  rmSync(ROUNDS, { recursive: true, force: true })
})
test.afterEach(() => {
  for (const f of files) writeFileSync(f, original[f])
  rmSync(ROUNDS, { recursive: true, force: true })
})

const frame = (page: Page) => page.frameLocator("iframe.ps-frame")
const copy = (page: Page) => page.locator('.ps-inspect-panel [data-section="copy"]')
async function pin(page: Page, url: string, selector: string) {
  await page.goto(url)
  const box = (await frame(page).locator(selector).first().boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}
const unchanged = () => {
  for (const f of files) expect(readFileSync(f, "utf8"), f).toBe(original[f])
}

// The demo keeps its copy in the catalog; the one static JSX text whose position the dev compiler reports
// exactly is the hint under option B. (The current `<Button>Submit expense</Button>` is a ternary branch, and
// esbuild reports its column 2 off: the panel says "source moved" and offers Suggest change only.)
const HINT_URL = "/stavy/?p=submit-cta&d__state=option-b&tw=1"
const HINT = '[data-proto="SubmitCta"] span.text-xs'
const HINT_TEXT = "You can still edit before it goes out"

test("text written in JSX: live preview, Apply writes that one text, Undo restores the file", async ({ page }) => {
  await pin(page, HINT_URL, HINT)
  const row = copy(page).locator('[data-copy-field="children"]')
  await expect(row).toHaveAttribute("data-copy-kind", "literal")
  await expect(row.locator("[data-copy-source]")).toContainText("written here at src/demo/components/submit-cta.tsx:27")
  await row.locator("[data-copy-input]").fill("You can still change it & send later")
  // live in the frame, nothing written yet
  await expect(frame(page).locator(HINT)).toHaveText("You can still change it & send later")
  unchanged()
  await expect(row.locator("[data-copy-apply]")).toBeEnabled()
  await row.locator("[data-copy-apply]").click()
  await expect(row.locator("[data-copy-done]")).toContainText("submit-cta.tsx:27")
  await expect.poll(() => readFileSync(CTA, "utf8")).toBe(original[CTA].replace(HINT_TEXT, "You can still change it &amp; send later"))
  await row.locator("[data-copy-undo]").click()
  await expect.poll(() => readFileSync(CTA, "utf8")).toBe(original[CTA])
  unchanged()
})

test("refused text says why and leaves Apply off; Reset puts the frame back", async ({ page }) => {
  await pin(page, HINT_URL, HINT)
  const row = copy(page).locator('[data-copy-field="children"]')
  await expect(row).toHaveAttribute("data-copy-kind", "literal")
  await row.locator("[data-copy-input]").fill("Send {now}")
  await expect(row.locator("[data-copy-refused]")).toContainText("{ } < >")
  await expect(row.locator("[data-copy-apply]")).toBeDisabled()
  await row.getByRole("button", { name: "Reset" }).click()
  await expect(frame(page).locator(HINT)).toHaveText(HINT_TEXT)
  unchanged()
})

test("a catalog string: the entry for the locale on screen is written, and undone byte for byte", async ({ page }) => {
  await pin(page, "/stavy/?p=expense-detail&d_role=manager&d_lifecycle=submitted&tw=1", '[data-proto="RejectButton"]')
  const row = copy(page).locator('[data-copy-field="children"]')
  await expect(row).toHaveAttribute("data-copy-kind", "catalog")
  await expect(row.locator("[data-copy-source]")).toHaveText("catalog key actions.reject, locale en-US")
  await row.locator("[data-copy-input]").fill("Decline")
  await expect(frame(page).locator('[data-proto="RejectButton"]')).toContainText("Decline")
  await row.locator("[data-copy-apply]").click()
  await expect(row.locator("[data-copy-done]")).toContainText("src/demo/strings.json")
  await expect(row.locator("[data-copy-done]")).toContainText("locale en-US")
  await expect.poll(() => readFileSync(CATALOG, "utf8")).toBe(original[CATALOG].replace('"actions.reject": "Reject"', '"actions.reject": "Decline"'))
  expect(readFileSync(ACTIONS, "utf8")).toBe(original[ACTIONS])
  await row.locator("[data-copy-undo]").click()
  await expect.poll(() => readFileSync(CATALOG, "utf8")).toBe(original[CATALOG])
  unchanged()
})

test("text from data is not written: Suggest change only, as a change request", async ({ page }) => {
  await pin(page, "/stavy/?p=expense-detail&d_role=manager&d_lifecycle=submitted&tw=1", "h1")
  const row = copy(page).locator('[data-copy-field="children"]')
  await expect(row).toHaveAttribute("data-copy-kind", "data")
  await expect(row.locator("[data-copy-source]")).toContainText("from data")
  await row.locator("[data-copy-input]").fill("A better merchant")
  await expect(row.locator("[data-copy-apply]")).toHaveCount(0)
  await row.locator("[data-copy-suggest]").click()
  await expect(row.locator("[data-copy-note]")).toContainText("change request")
  unchanged()
})

test("Inspect shows the same answer as a read-only Copy line", async ({ page }) => {
  await pin(page, HINT_URL.replace("tw=1", "i=1"), HINT)
  const line = page.locator('.ps-inspect-panel [data-section="source"] [data-copy-line]')
  await expect(line).toContainText("written here at src/demo/components/submit-cta.tsx:27")
  await expect(page.locator(".ps-inspect-panel [data-copy-input]")).toHaveCount(0)
})
