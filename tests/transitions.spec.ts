import { test, expect, type Page } from "@playwright/test"

// Probes for calm transitions. They sample the viewer at every animation frame
// (what is on screen, at what opacity) instead of measuring wall time, so they
// hold on a slow machine too.

/** Per-frame record of the player: frames that are visible (with opacity and whether they hold a painted app), the veil, the card. */
async function sampleFrames(page: Page) {
  await page.addInitScript(() => {
    if (window !== window.top) return
    type S = { t: number; shown: { op: number; app: boolean; leaving: boolean; tr: string; anim: string }[]; veil: boolean; title: string | null; working: boolean; halo: { anim: string; tr: string } | null; text: string | null }
    const log: S[] = []
    ;(window as unknown as { __s: S[] }).__s = log
    const tick = () => {
      const shown = [...document.querySelectorAll<HTMLIFrameElement>(".ps-player > iframe")]
        .map((f) => {
          const cs = getComputedStyle(f)
          let app = false
          try {
            const d = f.contentDocument
            app = !!d && f.contentWindow!.location.href !== "about:blank" && (d.body?.childElementCount ?? 0) > 0
          } catch {
            /* unreadable */
          }
          return { vis: cs.visibility, op: Number(cs.opacity), app, leaving: f.hasAttribute("data-leaving"), tr: cs.transitionDuration, anim: cs.animationName }
        })
        .filter((f) => f.vis === "visible" && f.op > 0.001)
        .map(({ vis: _v, ...f }) => (void _v, f))
      const card = document.querySelector(".ps-tour-card")
      const halo = document.querySelector(".ps-halo")
      log.push({
        t: performance.now(),
        shown,
        veil: !!document.querySelector(".ps-frame-veil"),
        title: card?.querySelector(".ps-tour-title")?.textContent ?? null,
        working: !!card?.querySelector("[data-ps-working]"),
        halo: halo ? { anim: getComputedStyle(halo).animationName, tr: getComputedStyle(halo).transitionDuration } : null,
        text: card ? getComputedStyle(card.querySelector(".ps-tour-text")!).animationName : null,
      })
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  return {
    reset: () => page.evaluate(() => ((window as unknown as { __s: unknown[] }).__s.length = 0)),
    get: () =>
      page.evaluate(() => (window as unknown as { __s: { t: number; shown: { op: number; app: boolean; leaving: boolean; tr: string; anim: string }[]; veil: boolean; title: string | null; working: boolean; halo: { anim: string; tr: string } | null; text: string | null }[] }).__s.slice()),
  }
}

const frame = (page: Page) => page.frameLocator("iframe.ps-frame")


test("a state switch never shows a blank viewer: the old screen dims a little, then fades out over the new one", async ({ page }) => {
  const s = await sampleFrames(page)
  await page.goto("/stavy/?p=dashboard&d_role=employee&d_state=loaded")
  await expect(frame(page).locator("body")).toContainText(/./)
  await page.waitForTimeout(400)
  for (const v of ["empty", "loaded"]) {
    await s.reset()
    await page.evaluate((v) => {
      const u = new URL(location.href)
      u.searchParams.set("d_state", v)
      history.pushState(null, "", u)
      dispatchEvent(new PopStateEvent("popstate"))
    }, v)
    await expect(frame(page).locator("body")).toBeVisible()
    await expect.poll(async () => (await s.get()).some((f) => f.shown.some((x) => x.leaving))).toBe(true)
    await page.waitForTimeout(400)
    const log = await s.get()
    // Every frame: an app is on screen, fully painted, or the veil (first open only) covers it.
    const blank = log.filter((f) => !f.veil && !f.shown.some((x) => x.app))
    expect(blank, "frames with nothing on screen").toEqual([])
    // While loading, the shown frame dims a few percent (never more), and nothing ever sits at full transparency in between.
    const ops = log.flatMap((f) => f.shown.filter((x) => !x.leaving).map((x) => x.op))
    expect(Math.min(...ops)).toBeGreaterThanOrEqual(0.9)
    expect(ops.some((o) => o < 1)).toBe(true)
    // At the swap the new screen is already in place under the outgoing one: two layers, not a gap.
    expect(log.some((f) => f.shown.length === 2 && f.shown.every((x) => x.app))).toBe(true)
    // And it ends on exactly one, fully opaque frame.
    expect(log.at(-1)!.shown).toHaveLength(1)
    expect(log.at(-1)!.shown[0].op).toBe(1)
  }
})

test("push mode switches instantly: no dim, no fade", async ({ page }) => {
  await page.route("**/stavy.json", async (route) => {
    const m = await (await route.fetch()).json()
    m.viewer = { ...(m.viewer ?? {}), stateSwitch: "push" }
    await route.fulfill({ json: m })
  })
  const s = await sampleFrames(page)
  await page.goto("/stavy/?p=dashboard&d_role=employee&d_state=loaded")
  await expect(frame(page).locator("body")).toContainText(/./)
  await page.waitForTimeout(400)
  await s.reset()
  await page.evaluate(() => {
    const u = new URL(location.href)
    u.searchParams.set("d_state", "empty")
    history.pushState(null, "", u)
    dispatchEvent(new PopStateEvent("popstate"))
  })
  await page.waitForTimeout(600)
  const log = await s.get()
  expect(log.length).toBeGreaterThan(5)
  expect(log.every((f) => f.shown.length === 1 && f.shown[0].op === 1 && !f.shown[0].leaving)).toBe(true)
})

test("reduced motion: a state switch swaps at once, with no opacity transition or animation", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  const s = await sampleFrames(page)
  await page.goto("/stavy/?p=dashboard&d_role=employee&d_state=loaded")
  await expect(frame(page).locator("body")).toContainText(/./)
  await page.waitForTimeout(400)
  await s.reset()
  await page.evaluate(() => {
    const u = new URL(location.href)
    u.searchParams.set("d_state", "empty")
    history.pushState(null, "", u)
    dispatchEvent(new PopStateEvent("popstate"))
  })
  await expect(page).toHaveURL(/d_state=empty/)
  await page.waitForTimeout(800)
  const log = await s.get()
  expect(log.length).toBeGreaterThan(5)
  for (const f of log) {
    expect(f.shown).toHaveLength(1)
    expect(f.shown[0].op).toBe(1)
    expect(f.shown[0].tr).toMatch(/^0s/)
    expect(f.shown[0].anim).toBe("none")
  }
})

test("reduced motion: tour steps change with no fade on the card text or the halo", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  const s = await sampleFrames(page)
  await page.goto("/stavy/?p=dashboard&d_role=employee&d_state=loaded&tour=employee-submits&ts=0")
  await expect(page.locator(".ps-halo")).toBeVisible()
  await s.reset()
  await page.getByRole("button", { name: /Next/ }).click()
  await expect(page).toHaveURL(/[?&]ts=1(&|$)/)
  await expect(page.locator(".ps-halo")).toBeVisible()
  await page.waitForTimeout(300)
  const log = await s.get()
  expect(log.filter((f) => f.halo).every((f) => f.halo!.anim === "none" && /^0s/.test(f.halo!.tr))).toBe(true)
  expect(log.filter((f) => f.text).every((f) => f.text === "none")).toBe(true)
  await expect(page.locator(".ps-halo-out")).toHaveCount(0)
})

/** Press Next and return how long (ms, in page time) until the card shows `title`. */
async function nextAndTime(page: Page, title: string) {
  return page.evaluate(
    (title) =>
      new Promise<number>((resolve) => {
        const btn = [...document.querySelectorAll<HTMLButtonElement>(".ps-tour-card button")].find((b) => /Next/.test(b.textContent ?? ""))!
        const t0 = performance.now()
        const tick = () => {
          if (document.querySelector(".ps-tour-card .ps-tour-title")?.textContent === title) resolve(performance.now() - t0)
          else if (performance.now() - t0 > 3000) resolve(Infinity)
          else requestAnimationFrame(tick)
        }
        btn.click()
        requestAnimationFrame(tick)
      }),
    title
  )
}

test("the card answers Next at once, even when the next screen is slow to load, and says so only when it is slow", async ({ page }) => {
  // A step whose screen must be loaded (the app never reaches it by itself), with that load held back.
  await page.route("**/stavy.json", async (route) => {
    const m = await (await route.fetch()).json()
    m.scenarios.push({
      id: "slow-next",
      label: "Slow next",
      steps: [
        { page: "submit-expense", dims: { step: "review" }, target: "SubmitButton", title: "Submit it" },
        { page: "submit-expense", dims: { step: "receipt" }, target: "ContinueButton", title: "Receipt again" },
      ],
    })
    await route.fulfill({ json: m })
  })
  await page.route(/\/submit\?step=receipt/, async (route) => {
    if (route.request().resourceType() === "document") await new Promise((r) => setTimeout(r, 900))
    await route.continue()
  })
  const s = await sampleFrames(page)
  await page.goto("/stavy/?p=submit-expense&d_step=review&tour=slow-next&ts=0")
  await expect(page.locator(".ps-halo")).toBeVisible()
  await s.reset()
  const ms = await nextAndTime(page, "Receipt again")
  expect(ms).toBeLessThan(100)
  await expect(page.locator("[data-ps-working]")).toBeVisible()
  await expect(page.locator(".ps-halo")).toBeVisible({ timeout: 5000 })
  await expect(page.locator("[data-ps-working]")).toHaveCount(0)
  const log = await s.get()
  // The working note waited its turn: not in the first quarter second after Next.
  const first = log.find((f) => f.working)!
  expect(first.t - log[0].t).toBeGreaterThan(200)
  // The card never went back to the step it left.
  const after = log.slice(log.findIndex((f) => f.title === "Receipt again"))
  expect(after.every((f) => f.title === "Receipt again")).toBe(true)
})

test("in-place steps: the card answers within 100 ms, no working note, the halo glides instead of blinking", async ({ page }) => {
  const s = await sampleFrames(page)
  await page.goto("/stavy/?p=dashboard&d_role=employee&d_state=loaded&tour=employee-submits&ts=0")
  await expect(page.locator(".ps-halo")).toBeVisible()
  for (const title of ["Fill in the details", "Attach a receipt", "Review and submit"]) {
    await s.reset()
    expect(await nextAndTime(page, title)).toBeLessThan(100)
    await page.waitForTimeout(450)
    const log = await s.get()
    expect(log.some((f) => f.working)).toBe(false)
    // The ring stays mounted through an in-place step: never a frame without it.
    expect(log.every((f) => f.halo)).toBe(true)
  }
})

test("a tour advanced in place keeps its halo long after the first open (the first load's safety timer does not fire)", async ({ page }) => {
  await page.goto("/stavy/?p=dashboard&d_role=employee&d_state=loaded&tour=employee-submits&ts=0")
  await expect(page.locator(".ps-halo")).toBeVisible()
  await page.getByRole("button", { name: /Next/ }).click()
  await expect(page).toHaveURL(/[?&]ts=1(&|$)/)
  await page.getByRole("button", { name: /Next/ }).click()
  await expect(page).toHaveURL(/[?&]ts=2(&|$)/)
  // The first open's 6 s safety net used to mark the first screen as the one shown, which left the step "loading" for good.
  await page.waitForTimeout(6500)
  await expect(page.locator(".ps-halo")).toBeVisible()
  await expect(page.locator("[data-ps-working]")).toHaveCount(0)
})

test("a switch made while the first screen is still booting is not undone by that screen's own URL update", async ({ page }) => {
  // Hold the requested state's document back, so the outgoing frame's app finishes booting (and touches its URL) meanwhile.
  await page.route(/\/expenses\?role=employee&state=empty/, async (route) => {
    if (route.request().resourceType() === "document") await new Promise((r) => setTimeout(r, 700))
    await route.continue()
  })
  await page.goto("/stavy/?p=expenses&d_role=employee&d_state=loaded")
  await expect.poll(() => page.locator("iframe.ps-frame").evaluate((el: HTMLIFrameElement) => el.contentWindow?.location.href ?? "")).toContain("state=loaded")
  await page.evaluate(() => {
    const u = new URL(location.href)
    u.searchParams.set("d_state", "empty")
    history.pushState(null, "", u)
    dispatchEvent(new PopStateEvent("popstate"))
  })
  // The outgoing frame (still shown, dimmed) moves its own URL onto another registered state, as a booting app may.
  await page.locator("iframe.ps-frame").evaluate((el: HTMLIFrameElement) => el.contentWindow!.history.replaceState(null, "", "/expenses?role=manager&state=loaded"))
  await page.waitForTimeout(500)
  await expect(page).toHaveURL(/d_state=empty/)
  await expect(page).toHaveURL(/d_role=employee/)
  await expect(frame(page).getByText("No expenses yet", { exact: false })).toBeVisible()
  await page.waitForTimeout(900)
  await expect(page).toHaveURL(/d_state=empty/)
  expect(await page.locator("iframe.ps-frame").evaluate((el: HTMLIFrameElement) => el.contentWindow?.location.href)).toContain("state=empty")
})
