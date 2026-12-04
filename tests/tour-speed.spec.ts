import { readFileSync } from "node:fs"
import { test, expect, type Page } from "@playwright/test"

// Probes that keep guides fast. They count (document loads, fallbacks, long
// timers, which document the halo sits on); none of them measures wall time.

/** Child-frame document requests since `reset()` (about:blank, which frees the old frame, is not a request). */
function countFrameLoads(page: Page) {
  let n = 0
  page.on("request", (r) => {
    if (r.resourceType() === "document" && r.frame() !== page.mainFrame() && !r.url().startsWith("about:")) n++
  })
  return { get: () => n, reset: () => (n = 0) }
}

/** `[stavy] tour "x" step a -> b: <how>` lines of `?debug=1`. */
function tourLines(page: Page) {
  const lines: string[] = []
  page.on("console", (m) => {
    if (m.type() === "info" && /\[stavy\] tour ".*" step \d+ -> \d+: /.test(m.text())) lines.push(m.text().replace(/^.*step \d+ -> \d+: /, ""))
  })
  return lines
}

/** A fixture step built to miss the URL: Next clicks SubmitButton, the app shows the spinner in place, and the next step wants `step=receipt`, which the app never reaches. */
async function withMissFixture(page: Page) {
  await page.route("**/stavy.json", async (route) => {
    const manifest = await (await route.fetch()).json()
    manifest.scenarios.push({
      id: "miss-url",
      label: "Miss the URL",
      steps: [
        { page: "submit-expense", dims: { step: "review" }, target: "SubmitButton", title: "Submit it" },
        { page: "submit-expense", dims: { step: "receipt" }, target: "ContinueButton", title: "Receipt again" },
      ],
    })
    await route.fulfill({ json: manifest })
  })
}

test("Next on a step the app cannot reach by URL does not sit out the long wait", async ({ page }) => {
  await withMissFixture(page)
  const lines = tourLines(page)
  // A timer of a second or more that fires on the viewer before the step shows is a fixed wait coming back.
  await page.addInitScript(() => {
    ;(window as unknown as { __long: number[] }).__long = []
    if (window !== window.top) return
    const st = window.setTimeout.bind(window)
    window.setTimeout = ((fn: TimerHandler, ms?: number, ...a: unknown[]) => {
      if (typeof ms === "number" && ms >= 1000 && typeof fn === "function") {
        const f = fn as (...x: unknown[]) => void
        return st((...x: unknown[]) => {
          ;(window as unknown as { __long: number[] }).__long.push(ms)
          f(...x)
        }, ms, ...a)
      }
      return st(fn, ms, ...a)
    }) as typeof window.setTimeout
  })
  await page.goto("/stavy/?debug=1&p=submit-expense&d_step=review&tour=miss-url&ts=0")
  const frame = page.frameLocator("iframe.ps-frame")
  await expect(frame.locator('[data-proto="SubmitButton"]')).toBeVisible()
  await expect(page.locator(".ps-halo")).toBeVisible()
  await page.evaluate(() => ((window as unknown as { __long: number[] }).__long.length = 0))
  await page.getByRole("button", { name: /Next/ }).click()
  await expect(page).toHaveURL(/[?&]ts=1(&|$)/)
  await expect(page.locator(".ps-halo")).toBeVisible()
  await expect(frame.locator('[data-proto="ContinueButton"]')).toBeVisible()
  // The end state is the registered scene, as it is after the old timeout.
  await expect(page.locator("iframe.ps-frame")).toHaveAttribute("src", /.*/)
  expect(await frame.locator("body").innerText()).toContain("Attach a receipt")
  expect(await page.evaluate(() => (window as unknown as { __long: number[] }).__long)).toEqual([])
  expect(lines.length).toBe(1)
  expect(lines[0]).toMatch(/^navigate after \d+ ms$/)
  expect(lines.some((l) => l.startsWith("fallback"))).toBe(false)
})

for (const id of ["employee-submits", "manager-approves", "finance-reimburses"]) {
  test(`the ${id} tour never needs the fallback`, async ({ page }) => {
    const lines = tourLines(page)
    const sc = (JSON.parse(readFileSync("stavy.json", "utf8")).scenarios as { id: string; steps: { page: string }[] }[]).find((x) => x.id === id)!
    await page.goto(`/stavy/?debug=1&p=${sc.steps[0].page}&tour=${id}&ts=0`)
    const next = page.getByRole("button", { name: /Next/ })
    const total = sc.steps.length
    for (let i = 1; i < total; i++) {
      await expect(page.locator(".ps-halo, .ps-glass-strong").first()).toBeVisible()
      await next.click()
      await expect(page).toHaveURL(new RegExp(`[?&]ts=${i}(&|$)`))
      // A reviewer reads the card before pressing Next again; a held step needs its transient state to have shown.
      await page.waitForTimeout(400)
    }
    // One line per advance (not vacuous), none of them the long fallback.
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.filter((l) => l.startsWith("fallback"))).toEqual([])
  })
}

test("loads per action: a state switch is one document in reload mode, none in push mode", async ({ page }) => {
  const loads = countFrameLoads(page)
  await page.goto("/stavy/?p=expenses&d_role=employee&d_state=loaded")
  await expect(page.frameLocator("iframe.ps-frame").locator("body")).toBeVisible()
  await expect(page.locator(".ps-frame-veil")).toHaveCount(0)
  await page.waitForTimeout(600)
  loads.reset()
  await page.getByRole("button", { name: /^Role/ }).click()
  await page.getByRole("option", { name: "Manager" }).click()
  await expect(page).toHaveURL(/d_role=manager/)
  await expect(page.locator(".ps-frame-veil")).toHaveCount(0)
  await page.waitForTimeout(800)
  expect(loads.get()).toBe(1)
})

test("loads per action: push mode switches state inside the document", async ({ page }) => {
  await page.route("**/stavy.json", async (route) => {
    const manifest = await (await route.fetch()).json()
    manifest.viewer = { ...manifest.viewer, stateSwitch: "push" }
    await route.fulfill({ json: manifest })
  })
  const loads = countFrameLoads(page)
  await page.goto("/stavy/?p=expenses&d_role=employee&d_state=loaded")
  await expect(page.frameLocator("iframe.ps-frame").locator("body")).toBeVisible()
  await page.waitForTimeout(600)
  loads.reset()
  await page.getByRole("button", { name: /^Role/ }).click()
  await page.getByRole("option", { name: "Manager" }).click()
  await expect(page).toHaveURL(/d_role=manager/)
  await page.waitForTimeout(800)
  expect(loads.get()).toBe(0)
})

test("loads per action: an in-place tour step loads nothing, a viewer-driven one at most one document", async ({ page }) => {
  const loads = countFrameLoads(page)
  // employee-submits: step 4 (index 3) = Review, click Submit, the spinner (index 4, via click) shows in place.
  await page.goto("/stavy/?p=submit-expense&d_step=review&tour=employee-submits&ts=3")
  const frame = page.frameLocator("iframe.ps-frame")
  await expect(frame.locator('[data-proto="SubmitButton"]')).toBeVisible()
  await expect(page.locator(".ps-halo")).toBeVisible()
  await page.waitForTimeout(400)
  loads.reset()
  await page.getByRole("button", { name: /Next/ }).click()
  await expect(page).toHaveURL(/[?&]ts=4(&|$)/)
  await expect(frame.locator('[data-proto="SubmittingIndicator"]')).toBeVisible()
  await page.waitForTimeout(500)
  expect(loads.get()).toBe(0)

  // Viewer-driven: a step whose state is a fresh URL (Next 0 -> 1 on the same page).
  loads.reset()
  await page.goto("/stavy/?p=dashboard&d_role=employee&d_state=loaded&tour=employee-submits&ts=0")
  await expect(frame.locator('[data-proto="NewExpenseButton"]')).toBeVisible()
  await page.waitForTimeout(400)
  loads.reset()
  await page.getByRole("button", { name: /Next/ }).click()
  await expect(page).toHaveURL(/[?&]ts=1(&|$)/)
  await expect(frame.locator('[data-proto="ContinueButton"]')).toBeVisible()
  await page.waitForTimeout(500)
  expect(loads.get()).toBeLessThanOrEqual(1)
})

test("the halo is drawn only on the document of its own step", async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== window.top) return
    const seen: { ts: string; href: string }[] = []
    ;(window as unknown as { __halo: typeof seen }).__halo = seen
    const sample = () => {
      if (!document.querySelector(".ps-halo")) return
      const f = document.querySelector("iframe.ps-frame") as HTMLIFrameElement | null
      let href = ""
      try {
        href = f?.contentWindow?.location.pathname + f?.contentWindow?.location.search
      } catch {
        /* not readable */
      }
      seen.push({ ts: new URLSearchParams(location.search).get("ts") ?? "", href })
    }
    new MutationObserver(sample).observe(document, { childList: true, subtree: true, attributes: true })
    setInterval(sample, 10)
  })
  await page.goto("/stavy/?p=dashboard&d_role=employee&d_state=loaded&tour=employee-submits&ts=0")
  const frame = page.frameLocator("iframe.ps-frame")
  await expect(frame.locator('[data-proto="NewExpenseButton"]')).toBeVisible()
  for (let i = 1; i <= 3; i++) {
    await page.getByRole("button", { name: /Next/ }).click()
    await expect(page).toHaveURL(new RegExp(`[?&]ts=${i}(&|$)`))
    await expect(page.locator(".ps-halo")).toBeVisible()
    await page.waitForTimeout(500)
  }
  const seen = await page.evaluate(() => (window as unknown as { __halo: { ts: string; href: string }[] }).__halo)
  // Where the halo FIRST appeared for each step: on that step's own document, never on the outgoing one.
  const first = new Map<string, string>()
  for (const x of seen) if (!first.has(x.ts)) first.set(x.ts, x.href)
  expect(first.get("1")).toMatch(/^\/submit(\?step=details)?$/)
  expect(first.get("2")).toBe("/submit?step=receipt")
  expect(first.get("3")).toBe("/submit?step=review")
})

test("the card shows a working state while the next screen loads, and no halo until it is there", async ({ page }) => {
  await withMissFixture(page)
  // Hold the next screen's document back so the pending window is long enough to look at.
  await page.route(/\/submit\?step=receipt/, async (route) => {
    if (route.request().resourceType() === "document") await new Promise((r) => setTimeout(r, 900))
    await route.continue()
  })
  await page.goto("/stavy/?p=submit-expense&d_step=review&tour=miss-url&ts=0")
  await expect(page.frameLocator("iframe.ps-frame").locator('[data-proto="SubmitButton"]')).toBeVisible()
  await expect(page.locator(".ps-halo")).toBeVisible()
  await page.getByRole("button", { name: /Next/ }).click()
  // The card is already on the next step and says it is working; no halo sits on the outgoing document.
  await expect(page.getByText("Receipt again", { exact: true })).toBeVisible()
  await expect(page.locator("[data-ps-working]")).toBeVisible()
  await expect(page.locator(".ps-halo")).toHaveCount(0)
  await expect(page.locator("[data-ps-working]")).toHaveCount(0)
  await expect(page.locator(".ps-halo")).toBeVisible()
})

test("a swap into the back frame settles on a shorter quiet window than the first open", async ({ page }) => {
  // The 150 ms quiet floor is only paid where nothing is on screen yet (the first, veiled load); a swap keeps
  // the old frame visible meanwhile, so its quiet window is shorter. Best of three, so a busy machine cannot fail it.
  const settles: number[] = []
  page.on("console", (m) => {
    const x = /shown after \d+ ms \(app load \d+ ms, settle (\d+) ms\)/.exec(m.text())
    if (x) settles.push(Number(x[1]))
  })
  await page.goto("/stavy/?debug=1&p=expenses&d_role=employee&d_state=loaded")
  await expect(page.locator(".ps-frame-veil")).toHaveCount(0)
  await expect.poll(() => settles.length).toBe(1)
  expect(settles[0]).toBeGreaterThanOrEqual(150)
  for (const [i, who] of ["Manager", "Finance", "Employee"].entries()) {
    await page.getByRole("button", { name: /^Role/ }).click()
    await page.getByRole("option", { name: who }).click()
    await expect.poll(() => settles.length).toBe(i + 2)
  }
  expect(settles.length).toBe(4)
  expect(Math.min(...settles.slice(1))).toBeLessThan(150)
})
