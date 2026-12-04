import { expect, test, type Page } from "@playwright/test"

// The map's zoom-constant labels (area pills, section labels, scenario titles, chips on cards) stay readable and
// apart at every zoom: none lands on another, no title lands on a card, and a cut name keeps at least 3 letters.

async function probe(page: Page) {
  return page.evaluate(() => {
    const shown = (e: Element) => {
      const r = e.getBoundingClientRect()
      if (r.width < 1 || r.height < 1) return false
      for (let x: Element | null = e; x; x = x.parentElement) {
        const cs = getComputedStyle(x)
        if (cs.opacity === "0" || cs.visibility === "hidden" || cs.display === "none") return false
      }
      return true
    }
    const label = (e: Element) => `${(e.className?.toString() || e.tagName).split(" ")[0]} "${(e.textContent ?? "").trim().slice(0, 24)}"`
    const root = "[data-canvas-root]"
    const labels = [...document.querySelectorAll(`${root} .ps-zl, ${root} .ps-area-title > span, ${root} .ps-group-h`)].filter(shown)
    const cards = [...document.querySelectorAll(`${root} [data-instance], ${root} .ps-lane-thumb, ${root} .ps-map-thumb, ${root} .ps-board-chip`)].filter(shown)
    const hit = (a: DOMRect, b: DOMRect) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1
    const overlaps: string[] = []
    for (let i = 0; i < labels.length; i++)
      for (let j = i + 1; j < labels.length; j++) {
        const [a, b] = [labels[i], labels[j]]
        if (a.contains(b) || b.contains(a)) continue
        if (hit(a.getBoundingClientRect(), b.getBoundingClientRect())) overlaps.push(`${label(a)} × ${label(b)}`)
      }
    // Titles (area pills, section labels, scenario rows) never sit on a card, a thumbnail or a board chip.
    const titles = labels.filter((e) => e.matches(".ps-area-title > span, .ps-group-h, .ps-lane-head"))
    const onCards: string[] = []
    for (const t of titles) for (const c of cards) if (!t.contains(c) && !c.contains(t) && hit(t.getBoundingClientRect(), c.getBoundingClientRect())) onCards.push(`${label(t)} on ${label(c)}`)
    // A cut name shows at least 3 characters (unless the whole name is shorter).
    const short: string[] = []
    for (const n of document.querySelectorAll<HTMLElement>(`${root} .ps-area-name, ${root} .ps-lane-title, ${root} .ps-group-h`)) {
      if (!shown(n)) continue
      const text = (n.textContent ?? "").trim()
      const visible = n.scrollWidth > n.clientWidth + 1 ? Math.floor((text.length * n.clientWidth) / n.scrollWidth) - 1 : text.length
      if (visible < Math.min(3, text.length)) short.push(`"${text}" shows ${visible}`)
    }
    return { count: labels.length, overlaps, onCards, short }
  })
}

for (const width of [1440, 1024]) {
  test(`map labels stay apart and readable at fit-all, 50% and 100% (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto("/stavy/?view=map")
    await expect(page.locator("[data-canvas-root] .ps-area-title").first()).toBeVisible()
    await page.waitForTimeout(400)
    for (const [zoom, go] of [
      ["fit-all", async () => page.keyboard.press("2")],
      ["50%", async () => page.goto("/stavy/?view=map&v=0%2C0%2C0.5")],
      ["100%", async () => page.goto("/stavy/?view=map&v=0%2C0%2C1")],
    ] as const) {
      await go()
      await page.waitForTimeout(700)
      const r = await probe(page)
      expect(r.count, `${zoom}: labels found`).toBeGreaterThan(5)
      expect(r.overlaps, `${zoom}: labels over labels`).toEqual([])
      expect(r.onCards, `${zoom}: titles over cards`).toEqual([])
      expect(r.short, `${zoom}: names cut too short`).toEqual([])
    }
  })
}

test("zooming moves labels by transform only: the scenario rows and area boxes do not reflow", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/stavy/?view=map&v=0%2C0%2C1")
  const boxes = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("[data-canvas-root] .ps-lane-head-box, [data-canvas-root] .ps-area, [data-canvas-root] .ps-lane-peek")].map(
        (e) => `${e.offsetLeft},${e.offsetTop},${e.offsetWidth},${e.offsetHeight}`
      )
    )
  await expect(page.locator(".ps-lane-head-box").first()).toBeVisible()
  await page.waitForLoadState("networkidle")
  await page.waitForTimeout(800)
  const at100 = await boxes()
  await page.keyboard.press("2")
  await page.waitForTimeout(700)
  expect(await boxes()).toEqual(at100)
})
