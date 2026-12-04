import { expect, test } from "@playwright/test"

// The navigation: the Stavy mark goes Home from every view, the rest of the pill is ONE switcher that lists
// every part of the install, and it is a real menu from the keyboard.
const VIEWS = [
  ["map", "/stavy/?view=map", ".ps-topbar"],
  ["board", "/stavy/?b=approval-story", ".ps-topbar"],
  ["docs", "/stavy/?doc=approval-rules", ".ps-topbar-flow"],
  ["player", "/stavy/?p=expenses", ".ps-dock"],
] as const

for (const [name, url, bar] of VIEWS) {
  test(`${name}: the mark goes Home`, async ({ page }) => {
    await page.goto(url)
    await expect(page.locator(`${bar} .ps-nav-mark`)).toHaveAttribute("aria-label", /^Home/)
    await page.locator(`${bar} .ps-nav-mark`).click()
    await expect(page).toHaveURL(/view=home/)
    await expect(page.getByTestId("home")).toBeVisible()
  })
}

test("the switcher lists every part of the install, the current one marked", async ({ page }) => {
  await page.goto("/stavy/?b=approval-story")
  const trigger = page.locator(".ps-nav-switch")
  await expect(trigger).toContainText("Approval story")
  await trigger.click()
  const menu = page.getByTestId("switcher")
  for (const n of ["Home", "Map", "Flows", "Docs", "Comments", "What changed", "Approval story", "Status filter"])
    await expect(menu.getByRole("menuitem", { name: new RegExp(`^${n}`) })).toBeVisible()
  await expect(menu.locator('[aria-current="page"]')).toContainText("Approval story")
  // Flows is a disclosure: it lists the walkthroughs.
  await menu.getByRole("menuitem", { name: /^Flows/ }).click()
  await expect(menu.getByRole("menuitem", { name: /Employee submits an expense/ })).toBeVisible()
})

test("switcher keyboard: Enter opens on the current row, arrows move, Esc gives focus back", async ({ page }) => {
  await page.goto("/stavy/?view=map")
  // The content index is in once the mark knows there is a Home.
  await expect(page.locator(".ps-nav-mark")).toHaveAttribute("aria-label", /^Home/)
  await page.locator(".ps-nav-switch").focus()
  await page.keyboard.press("Enter")
  await expect(page.locator(":focus")).toHaveAttribute("role", "menuitem")
  await expect(page.locator(":focus")).toHaveAttribute("aria-current", "page")
  await page.keyboard.press("ArrowDown")
  await expect(page.locator(":focus")).toHaveAttribute("data-row", "flows")
  await page.keyboard.press("ArrowUp")
  await page.keyboard.press("ArrowUp")
  await expect(page.locator(":focus")).toHaveAttribute("data-row", "home")
  await page.keyboard.press("Escape")
  await expect(page.getByTestId("switcher")).toHaveCount(0)
  await expect(page.locator(":focus")).toHaveClass(/ps-nav-switch/)
})

test("⌘K / Ctrl K opens Go to…; typing filters screens and states", async ({ page }) => {
  await page.goto("/stavy/?view=home")
  await expect(page.locator(".ps-nav-switch")).toBeVisible()
  await page.keyboard.press("ControlOrMeta+k")
  await expect(page.getByRole("textbox", { name: "Go to" })).toBeFocused()
  await page.keyboard.type("expense det")
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/p=expense-detail/)
})

test("G then a letter jumps; G M opens the map, not a comment", async ({ page }) => {
  await page.goto("/stavy/?view=home")
  await expect(page.locator(".ps-nav-switch")).toBeVisible()
  await page.keyboard.press("g")
  await page.keyboard.press("m")
  await expect(page).toHaveURL(/view=map/)
})

test("the player names where Back goes, and switches screens from the same pill", async ({ page }) => {
  await page.goto("/stavy/?b=approval-story")
  await expect(page.locator(".ps-nav-switch")).toContainText("Approval story")
  await page.setViewportSize({ width: 1920, height: 900 })
  await page.goto("/stavy/?p=expenses")
  // One back affordance: an icon button whose name says where; no chevron on either side of the label.
  const back = page.locator(".ps-dock .ps-nav-back")
  await expect(back).toHaveAccessibleName("Back to Approval story")
  await expect(back).toHaveText("")
  await expect(page.locator(".ps-dock .ps-nav-crumb")).toHaveCount(0)
  await expect(page.locator(".ps-dock .ps-nav-switch .ps-nav-view")).toHaveText("Expenses list")
  await expect(page.locator(".ps-dock .ps-nav-switch .ps-nav-install")).toHaveText("Expenses")
  // A tight dock drops the area (never cut to a letter) before it folds; the state's copy button stays.
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(page.locator(".ps-dock .ps-nav-switch .ps-nav-install")).toHaveCount(0)
  await expect(page.locator(".ps-dock .ps-nav-switch .ps-nav-view")).toHaveText("Expenses list")
  await expect(page.getByTestId("state-id").getByRole("button")).toBeVisible()
  await page.locator(".ps-dock .ps-nav-switch").click()
  await page.getByTestId("switcher").getByRole("menuitem", { name: /^Expense policy/ }).click()
  await expect(page).toHaveURL(/p=policy/)
})
