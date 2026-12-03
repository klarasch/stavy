import { expect, test } from "@playwright/test"

// The title pill, the toolbar, the "Mock only" notice and the contents panel are never laid over one another,
// and no control is cut off by the window edge, from a wide window down to a phone.
const PAGES = [
  ["map", "/stavy/?view=map"],
  ["board", "/stavy/?b=approval-story"],
  ["docs", "/stavy/?doc=decisions"],
  ["home", "/stavy/?view=home"],
] as const

for (const width of [1280, 1024, 768, 390]) {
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
    })
  }
}
