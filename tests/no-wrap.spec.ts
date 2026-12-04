import { expect, test, type Page } from "@playwright/test"

// A control's label stays on one line: buttons, chips, pills, segmented controls, selects and badges
// never wrap to a second line. A long label truncates (ellipsis, full text in a tooltip) instead.
const CONTROLS = [
  ".ps-btn",
  ".ps-chip",
  ".ps-select",
  ".ps-switch",
  ".ps-seg > button",
  ".ps-copy",
  ".ps-kbd",
  ".ps-menu-item",
  "[class*='-pill']",
  "[class*='badge']",
].join(", ")

const PAGES = [
  ["home", "/stavy/?view=home"],
  ["map", "/stavy/?view=map"],
  ["player", "/stavy/?p=expense-detail"],
  ["docs", "/stavy/?doc=decisions"],
] as const

/** Controls whose text runs over more than one line box (a wrapped label). */
async function wrapped(page: Page): Promise<string[]> {
  return page.evaluate((sel) => {
    const out: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      if (el.closest(".ps-docs-md")) continue
      // a container of controls (the dock's pill) is not itself a control
      if (el.querySelector(".ps-btn, .ps-select, .ps-switch")) continue
      const box = el.getBoundingClientRect()
      if (box.width === 0 || box.height === 0) continue
      const tops = new Set<number>()
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!n.textContent?.trim()) continue
        const range = document.createRange()
        range.selectNodeContents(n)
        for (const r of range.getClientRects()) if (r.width > 0) tops.add(Math.round(r.top))
      }
      // A control may hold an inner flex column on purpose (none today); lines further than ~4px apart are two lines.
      const lines = [...tops].sort((a, b) => a - b).filter((t, i, a) => i === 0 || t - a[i - 1] > 4)
      if (lines.length > 1) out.push(`${el.className.toString().split(" ").slice(0, 3).join(".")}: "${el.textContent?.trim().slice(0, 40)}"`)
    }
    return out
  }, CONTROLS)
}

for (const width of [1280, 1024]) {
  for (const [name, url] of PAGES) {
    test(`${name}: no control label wraps at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 832 })
      await page.goto(url)
      await expect(page.locator(".ps-nav-switch").first()).toBeVisible()
      await page.waitForTimeout(400)
      expect(await wrapped(page)).toEqual([])
    })
  }

  test(`player: the comment composer keeps its buttons on one line at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 832 })
    await page.goto("/stavy/?p=expense-detail&d_role=manager&d_lifecycle=submitted")
    const approve = page.frameLocator("iframe.ps-frame").locator('[data-proto="ApproveButton"]')
    await expect(approve).toBeVisible()
    await page.locator("body").press("m")
    const box = (await approve.boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(page.locator(".ps-ccomposer")).toBeVisible()
    expect(await wrapped(page)).toEqual([])
    // The footer's hint and buttons share one row.
    const rows = await page.evaluate(() => {
      const c = document.querySelector(".ps-ccomposer")!
      return [...c.querySelectorAll(".ps-btn, .ps-ccomposer-hint")].map((e) => Math.round(e.getBoundingClientRect().height))
    })
    for (const h of rows) expect(h).toBeLessThanOrEqual(32)
  })
}
