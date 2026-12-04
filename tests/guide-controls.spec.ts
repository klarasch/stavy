import { test, expect, type Page } from "@playwright/test"

// While a guide plays it owns the controls (src/stavy/guide.ts): the State selector is a read-only label and the
// dock carries the guide's own: step N of M, step back / forward, a menu of steps, Exit guide. (The dock's buttons are
// named so that the card's "Next" and "Prev" stay the only buttons of those names, which tests and adopters look for.)
// employee-submits: 1 Dashboard, 2 details, 3 receipt, 4 review (SubmitButton), 5 submitting (same state as 4, held),
// 6 done (ViewExpensesButton), 7 expenses, 8 expense-detail.
const START = "/stavy/?p=submit-expense&d_step=receipt&tour=employee-submits&ts=2"

const stepLabel = (page: Page) => page.locator("[data-ps-guide]").getByText(/Step \d of \d/)

test("during a guide the State selector is a read-only label", async ({ page }) => {
  await page.goto(START)
  await expect(stepLabel(page)).toHaveText("Step 3 of 8")
  // The state shows as plain text, never as a control that opens a menu.
  await expect(page.getByRole("button", { name: /Flow progress/ })).toHaveCount(0)
  const ro = page.locator(".ps-select-ro", { hasText: "Receipt" })
  await expect(ro).toBeVisible()
  await ro.click({ force: true })
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await expect(page).toHaveURL(/tour=employee-submits&ts=2|ts=2&tour=employee-submits|ts=2/)
  // The dimension panel cannot change the state either.
  await page.keyboard.press("d")
  await expect(page.getByRole("button", { name: "Review", exact: true })).toHaveCount(0)
})

test("the step list jumps to a step: right state, right halo", async ({ page }) => {
  await page.goto(START)
  const frame = page.frameLocator("iframe.ps-frame")
  await expect(page.locator(".ps-halo")).toBeVisible()
  await page.locator("[data-ps-guide]").getByRole("button", { name: /Step 3 of 8/ }).click()
  await expect(page.getByRole("option")).toHaveCount(8)
  await page.getByRole("option", { name: /Confirmation/ }).click()
  await expect(page).toHaveURL(/[?&]ts=5(&|$)/)
  await expect(page).toHaveURL(/d_step=done/)
  await expect(stepLabel(page)).toHaveText("Step 6 of 8")
  await expect(frame.locator('[data-proto="ViewExpensesButton"]')).toBeVisible()
  await expect(page.locator(".ps-halo")).toBeVisible()
  await expect(page.locator(".ps-tour-card")).toContainText("Confirmation")
  // and back, to a step on another state
  await page.locator("[data-ps-guide]").getByRole("button", { name: /Step 6 of 8/ }).click()
  await page.getByRole("option", { name: /Attach a receipt/ }).click()
  await expect(page).toHaveURL(/d_step=receipt/)
  await expect(frame.locator('[data-proto="ContinueButton"]')).toBeVisible()
  await expect(page.locator(".ps-halo")).toBeVisible()
})

test("the dock's previous and next, and the arrow keys, step the guide", async ({ page }) => {
  // manager-approves: a dashboard target the app answers to at once.
  await page.goto("/stavy/?p=dashboard&d_role=manager&d_state=loaded&tour=manager-approves&ts=0")
  const n = (i: number) => new RegExp(`Step ${i} of \\d`)
  await expect(page.locator(".ps-halo")).toBeVisible()
  await expect(stepLabel(page)).toHaveText(n(1))
  await expect(page.getByRole("button", { name: "Step back" })).toBeDisabled()
  await page.getByRole("button", { name: "Step forward" }).click()
  await expect(stepLabel(page)).toHaveText(n(2))
  await page.getByRole("button", { name: "Step back" }).click()
  await expect(stepLabel(page)).toHaveText(n(1))
  await page.keyboard.press("ArrowRight")
  await expect(stepLabel(page)).toHaveText(n(2))
  await page.keyboard.press("ArrowLeft")
  await expect(stepLabel(page)).toHaveText(n(1))
})

test("Exit guide restores the selector and keeps the screen", async ({ page }) => {
  await page.goto(START)
  const frame = page.frameLocator("iframe.ps-frame")
  await expect(frame.locator('[data-proto="ContinueButton"]')).toBeVisible()
  const loads: string[] = []
  page.on("request", (r) => {
    if (r.resourceType() === "document" && r.frame() !== page.mainFrame() && !r.url().startsWith("about:")) loads.push(r.url())
  })
  await page.getByRole("button", { name: "Exit guide" }).first().click()
  await expect(page).not.toHaveURL(/tour=/)
  await expect(page.locator("[data-ps-guide]")).toHaveCount(0)
  await expect(page.locator(".ps-tour-card")).toHaveCount(0)
  await expect(page.getByRole("button", { name: /Flow progress/ })).toBeVisible()
  await expect(page).toHaveURL(/d_step=receipt/)
  await expect(frame.locator('[data-proto="ContinueButton"]')).toBeVisible()
  await page.waitForTimeout(600)
  expect(loads).toEqual([])
})

test("a state changed by hand pauses the guide: it says so and offers the way back", async ({ page }) => {
  await page.goto(START)
  await expect(page.locator(".ps-halo")).toBeVisible()
  // The URL is edited onto another state while the guide is on (the step is still ts=2).
  await page.goto("/stavy/?p=submit-expense&d_step=review&tour=employee-submits&ts=2")
  await expect(page.locator("[data-ps-guide-paused]")).toContainText("Guide paused")
  await expect(page.locator(".ps-tour-card")).toHaveCount(0)
  await expect(page.locator(".ps-halo")).toHaveCount(0)
  // The state is the viewer's own again: the selector is back.
  await expect(page.getByRole("button", { name: /Flow progress/ })).toBeVisible()
  await page.getByRole("button", { name: /Resume at step 3/ }).click()
  await expect(page).toHaveURL(/d_step=receipt/)
  await expect(page.locator("[data-ps-guide]")).toContainText("Step 3 of 8")
  await expect(page.locator(".ps-tour-card")).toBeVisible()
})
