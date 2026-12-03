import { expect, test } from "@playwright/test"

// The title pill, the toolbar, the "Mock only" notice and the contents panel are never laid over one another,
// and no control is cut off by the window edge, from a wide window down to a phone.
const PAGES = [
  ["map", "/stavy/?view=map"],
  ["board", "/stavy/?b=approval-story"],
  ["docs", "/stavy/?doc=decisions"],
  ["home", "/stavy/?view=home"],
] as const

for (const width of [1920, 1440, 1280, 1024, 768, 390]) {
  for (const [name, url] of PAGES) {
    test(`${name}: top chrome does not overlap or clip at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      await page.goto(url)
      await expect(page.locator(".ps-bar-title")).toBeVisible()
      const boxes = await page.evaluate(() => {
        const rect = (sel: string) => {
          const el = document.querySelector(sel)
          if (!el) return null
          const r = el.getBoundingClientRect()
          return { l: r.left, t: r.top, r: r.right, b: r.bottom }
        }
        return { title: rect(".ps-bar-title"), tools: rect(".ps-bar-tools"), notice: rect(".ps-topnotice"), toc: rect(".ps-toptoc"), hint: rect(".ps-map-hint"), vw: window.innerWidth }
      })
      type B = { l: number; t: number; r: number; b: number } | null
      const hit = (a: B, b: B) => !!a && !!b && a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1
      expect(hit(boxes.title, boxes.tools), "title over toolbar").toBe(false)
      expect(hit(boxes.title, boxes.notice), "title over notice").toBe(false)
      expect(hit(boxes.tools, boxes.notice), "toolbar over notice").toBe(false)
      expect(hit(boxes.tools, boxes.toc), "toolbar over contents").toBe(false)
      expect(hit(boxes.notice, boxes.toc), "notice over contents").toBe(false)
      expect(hit(boxes.toc, boxes.hint), "contents over the hint").toBe(false)
      for (const [k, b] of Object.entries({ title: boxes.title, tools: boxes.tools, toc: boxes.toc, hint: boxes.hint }))
        if (b) {
          expect(b.l, `${k} left edge`).toBeGreaterThanOrEqual(-0.5)
          expect(b.r, `${k} right edge`).toBeLessThanOrEqual(boxes.vw + 0.5)
        }
      // The two hit areas of the nav (the mark, the switcher) are what is under their own centre, and no control is off-screen.
      const probe = await page.evaluate(() => {
        const top = (sel: string) => {
          const el = document.querySelector(sel)
          if (!el) return "missing"
          const r = el.getBoundingClientRect()
          const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
          return at && el.contains(at) ? "ok" : `covered by ${at?.className}`
        }
        const off = [...document.querySelectorAll(".ps-btn, .ps-select, .ps-switch")]
          .filter((e) => !e.closest(".ps-canvas-content, .ps-docs-main, .ps-home main"))
          .filter((e) => {
            const r = e.getBoundingClientRect()
            return r.width > 0 && (r.right > window.innerWidth + 0.5 || r.left < -0.5)
          })
          .map((e) => e.getAttribute("aria-label") ?? e.textContent)
        return { mark: top(".ps-nav-mark"), switcher: top(".ps-nav-switch"), off, hscroll: document.documentElement.scrollWidth > window.innerWidth }
      })
      expect(probe.mark, "the Home mark is clickable").toBe("ok")
      expect(probe.switcher, "the switcher is clickable").toBe("ok")
      expect(probe.off, "controls off-screen").toEqual([])
      expect(probe.hscroll, "the page scrolls sideways").toBe(false)
    })
  }

  test(`player: the dock never clips at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto("/stavy/?p=expenses")
    await expect(page.locator(".ps-dock .ps-nav-switch")).toBeVisible()
    const r = await page.evaluate(() => {
      const off = [...document.querySelectorAll(".ps-dock .ps-btn, .ps-dock .ps-select, .ps-dock .ps-switch")]
        .filter((e) => {
          const b = e.getBoundingClientRect()
          return b.width > 0 && (b.right > window.innerWidth + 0.5 || b.left < -0.5 || b.bottom > window.innerHeight + 0.5)
        })
        .map((e) => e.getAttribute("aria-label") ?? e.textContent)
      const sw = document.querySelector(".ps-dock .ps-nav-switch")!.getBoundingClientRect()
      const at = document.elementFromPoint(sw.left + sw.width / 2, sw.top + sw.height / 2)
      return { off, switcher: !!at && !!at.closest(".ps-nav-switch"), comment: !!document.querySelector('.ps-dock [aria-label^="Leave a comment"]') }
    })
    expect(r.off, "dock controls off-screen").toEqual([])
    expect(r.switcher, "the screen switcher is clickable").toBe(true)
    expect(r.comment, "Comment stays in the dock").toBe(true)
    // Whatever folded away is one click further, in ⋯.
    if (width < 1100) {
      await page.getByRole("button", { name: "More actions" }).click()
      await expect(page.getByRole("menuitemcheckbox", { name: /Inspect/ })).toBeVisible()
      await expect(page.getByRole("menuitem", { name: /Keyboard shortcuts/ })).toBeVisible()
    }
  })
}

test("docs at 390px: the list folds away and the page takes the width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/stavy/?doc=approval-rules")
  const h1 = page.locator(".ps-docs-md h1").first()
  await expect(h1).toBeVisible()
  expect((await h1.boundingBox())!.width).toBeGreaterThan(300)
  expect(await page.evaluate(() => document.documentElement.scrollWidth === window.innerWidth)).toBe(true)
  await expect(page.locator(".ps-docs-nav")).toBeHidden()
  await page.locator(".ps-docs-disclose").click()
  await expect(page.locator(".ps-docs-nav")).toBeVisible()
  // Tables scroll inside the page; embedded screens are never wider than it.
  const over = await page.evaluate(() => {
    const art = document.querySelector(".ps-docs-page")!.getBoundingClientRect()
    return [...document.querySelectorAll(".ps-docs-md table, .ps-md-embed-card")].filter((e) => e.getBoundingClientRect().right > art.right + 0.5).length
  })
  expect(over).toBe(0)
})
