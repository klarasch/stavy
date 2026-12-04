import { test, expect } from "@playwright/test"

// Switching states keeps the current one on screen while the next loads in a
// second frame, then swaps: no empty (black in dark mode) gap between states.
test("switching state never shows an empty veil; the next state swaps in when ready", async ({ page }) => {
  await page.goto("/stavy/?p=expenses&d_role=employee&d_state=loaded")
  const front = page.frameLocator("iframe.ps-frame")
  await expect(front.locator("body")).toBeVisible()
  await expect(page.locator(".ps-frame-veil")).toHaveCount(0)
  // Watch for an empty veil from here on.
  await page.evaluate(() => {
    ;(window as any).__blankVeil = false
    new MutationObserver(() => {
      const v = document.querySelector(".ps-frame-veil")
      if (v && !v.querySelector("img")) (window as any).__blankVeil = true
    }).observe(document.body, { childList: true, subtree: true })
  })
  const url = new URL(page.url())
  url.searchParams.set("d_role", "manager")
  await page.evaluate((u) => history.pushState(null, "", u), url.toString())
  await page.evaluate(() => window.dispatchEvent(new PopStateEvent("popstate")))
  await expect.poll(() => page.locator("iframe.ps-frame").evaluate((f) => (f as HTMLIFrameElement).contentWindow?.location.href ?? "")).toMatch(/role=manager/)
  expect(await page.evaluate(() => (window as any).__blankVeil)).toBe(false)
  await expect(page.locator("iframe.ps-frame")).toHaveCount(1)
})

test("Back returns to the board the screen was opened from", async ({ page }) => {
  await page.goto("/stavy/?b=status-filter")
  await page.locator("[data-instance]").first().waitFor()
  await page.goto("/stavy/?p=expenses&d_role=employee&d_state=loaded")
  await expect(page.frameLocator("iframe.ps-frame").locator("body")).toBeVisible()
  await expect.poll(async () => {
    await page.locator("body").press("b")
    return page.url()
  }).toMatch(/[?&]b=status-filter/)
})

test("Back goes to the map when the player was opened directly", async ({ browser }) => {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await page.goto("/stavy/?p=expenses&d_role=employee&d_state=loaded")
  await expect(page.frameLocator("iframe.ps-frame").locator("body")).toBeVisible()
  await expect.poll(async () => {
    await page.locator("body").press("b")
    return page.url()
  }).toMatch(/[?&]view=map/)
  await ctx.close()
})

// `viewer.stateSwitch: "push"` switches state inside the live document: no new
// `load` event on the frame, and the frame still ends up on the asked-for state.
test("stateSwitch push changes state without reloading the frame", async ({ page }) => {
  await page.route("**/stavy.json", async (route) => {
    const res = await route.fetch()
    const m = await res.json()
    m.viewer = { ...(m.viewer ?? {}), stateSwitch: "push" }
    await route.fulfill({ response: res, json: m })
  })
  await page.goto("/stavy/?p=expenses&d_role=employee&d_state=loaded")
  await expect(page.frameLocator("iframe.ps-frame").locator("body")).toBeVisible()
  const frame = page.locator("iframe.ps-frame")
  await expect.poll(() => frame.evaluate((f) => (f as HTMLIFrameElement).contentWindow?.location.href ?? "")).toMatch(/role=employee/)
  // Wait out the first load's settle, then count loads from here on.
  await page.waitForTimeout(600)
  await frame.evaluate((f) => {
    ;(window as any).__loads = 0
    f.addEventListener("load", () => ((window as any).__loads += 1))
  })
  const url = new URL(page.url())
  url.searchParams.set("d_role", "manager")
  url.searchParams.set("d_state", "empty")
  await page.evaluate((u) => history.pushState(null, "", u), url.toString())
  await page.evaluate(() => window.dispatchEvent(new PopStateEvent("popstate")))
  await expect.poll(() => frame.evaluate((f) => (f as HTMLIFrameElement).contentWindow?.location.href ?? "")).toMatch(/role=manager&state=empty/)
  await page.waitForTimeout(600)
  expect(await page.evaluate(() => (window as any).__loads)).toBe(0)
  await expect(page.locator("iframe.ps-frame")).toHaveCount(1)
})

// R1 S4-1: with `stateSwitch: "push"`, picking another state while the first
// load is still settling left the veil up for good (the push branch bumped the
// load counter, so neither the settle nor the 6 s timeout cleared it).
test("stateSwitch push: a state picked during a slow first load never leaves the veil up", async ({ page }) => {
  await page.route("**/stavy.json", async (route) => {
    const res = await route.fetch()
    const m = await res.json()
    m.viewer = { ...(m.viewer ?? {}), stateSwitch: "push" }
    await route.fulfill({ response: res, json: m })
  })
  await page.goto("/stavy/?p=expenses&d_role=employee&d_state=loaded")
  await expect(page.locator(".ps-frame-veil")).toHaveCount(1)
  // The app's document is in the frame, but the first load keeps changing structure, so it does not settle yet.
  const frame = page.locator("iframe.ps-frame")
  await expect.poll(() => frame.evaluate((f) => (f as HTMLIFrameElement).contentWindow?.location.href ?? "")).toMatch(/role=employee/)
  await frame.evaluate((f) => {
    const w = (f as HTMLIFrameElement).contentWindow!
    const d = w.document
    const iv = w.setInterval(() => {
      const wrap = d.createElement("div")
      wrap.appendChild(d.createElement("span"))
      d.body.appendChild(wrap)
    }, 40)
    w.setTimeout(() => w.clearInterval(iv), 2000)
  })
  const url = new URL(page.url())
  url.searchParams.set("d_role", "manager")
  url.searchParams.set("d_state", "empty")
  await page.evaluate((u) => history.pushState(null, "", u), url.toString())
  await page.evaluate(() => window.dispatchEvent(new PopStateEvent("popstate")))
  await expect(page.locator(".ps-frame-veil")).toHaveCount(0, { timeout: 8000 })
})
