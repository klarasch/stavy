import { test, expect, type Page } from "@playwright/test"

// A tab left open across an update asks for chunk files that no longer exist.
// The viewer reloads once (same URL) to pick up the new build, and shows a
// plain message with a Reload button if the chunk is still missing after that.

const HOME_CHUNK = /\/home\/HomePage\.tsx(\?|$)|\/assets\/HomePage-[^/]+\.js$/

/** Client-side navigation, as a click inside the viewer would do it (no document load). */
const goHome = (page: Page) =>
  page.evaluate(() => {
    history.pushState(null, "", "?view=home")
    dispatchEvent(new PopStateEvent("popstate"))
  })

test("a lazy chunk that 404s once reloads the page on the same URL and the view shows", async ({ page }) => {
  let failed = 0
  await page.route(HOME_CHUNK, (route) => (failed++ === 0 ? route.fulfill({ status: 404, body: "gone" }) : route.continue()))
  const errors: string[] = []
  page.on("pageerror", (e) => errors.push(e.message))
  await page.goto("/stavy/?view=map")
  await expect(page.locator("[data-instance]").first()).toBeAttached()
  const loads: string[] = []
  page.on("load", () => loads.push(page.url()))
  await goHome(page)
  await expect(page.getByTestId("home")).toBeVisible()
  expect(failed).toBeGreaterThanOrEqual(2)
  expect(loads).toHaveLength(1)
  expect(loads[0]).toMatch(/\?view=home$/)
  expect(errors).toEqual([])
  await expect(page.getByTestId("stale-chunk")).toHaveCount(0)
})

test("a chunk still missing right after that reload shows a message with Reload, never a loop", async ({ page }) => {
  await page.route(HOME_CHUNK, (route) => route.fulfill({ status: 404, body: "gone" }))
  await page.goto("/stavy/?view=map")
  await expect(page.locator("[data-instance]").first()).toBeAttached()
  let loads = 0
  page.on("load", () => loads++)
  await goHome(page)
  await expect(page.getByTestId("stale-chunk")).toBeVisible()
  await expect(page.getByRole("button", { name: "Reload" })).toBeVisible()
  await page.waitForTimeout(500)
  expect(loads).toBe(1)
  await expect(page).toHaveURL(/\?view=home$/)
})

test("the viewer's page and entry are revalidated on every load (no-cache), so a reload gets the new build", async ({ request }) => {
  const html = await request.get("/stavy/")
  expect(html.headers()["cache-control"]).toMatch(/no-cache|no-store/)
  const entry = (await html.text()).match(/<script[^>]+type="module"[^>]+src="([^"]+)"/)?.[1]
  expect(entry).toBeTruthy()
  const js = await request.get(new URL(entry!, new URL("/stavy/", "http://x")).pathname)
  expect(js.headers()["cache-control"]).toMatch(/no-cache|no-store/)
})
