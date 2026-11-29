import { test, expect } from "@playwright/test"

// An exploration (two or three options of one component, built in one run):
// the map shows the options side by side, cropped to the component, labelled
// A/B and marked temporary, apart from the screen's ordinary row of states.

test("an exploration's options sit side by side on the map, labelled and marked temporary", async ({ page }) => {
  await page.goto("/stavy/?view=map&x=submit-cta")
  const area = page.locator('[data-toc="page:submit-cta"]')
  const group = area.locator('[data-exploration="submit-cta"]')
  await expect(group).toBeVisible()
  await expect(group).toContainText("temporary")
  const a = group.locator('[data-exploration-option="option-a"]')
  const b = group.locator('[data-exploration-option="option-b"]')
  await expect(a).toContainText("A")
  await expect(b).toContainText("B")
  // Side by side: same row, A left of B.
  const [ba, bb] = [await a.boundingBox(), await b.boundingBox()]
  expect(Math.abs(ba!.y - bb!.y)).toBeLessThan(4)
  expect(ba!.x).toBeLessThan(bb!.x)
  // Each is a crop of the component, not the whole screen.
  await expect(a.locator('[data-instance*="#crop=SubmitCta"]')).toHaveCount(1)
  await expect(b.locator('[data-instance*="#crop=SubmitCta"]')).toHaveCount(1)
  // The ordinary row keeps only the real state; the options are not repeated there.
  await expect(area.locator('[data-instance]:not([data-instance*="#crop"])')).toHaveCount(1)
})
