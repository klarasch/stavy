import { expect, test } from "@playwright/test"
import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"

test("Home is the default entry: product, links, boards, changes, decisions", async ({ page }) => {
  await page.goto("/stavy/")
  await expect(page.getByTestId("home")).toBeVisible()
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Orbit")
  await expect(page.getByTestId("home-links").locator("a")).toHaveCount(4)
  await expect(page.locator(".ps-home-board")).toHaveCount(2)
  await expect(page.getByTestId("home-changes")).toContainText("Approval story")
  await expect(page.getByTestId("home-decisions").locator("article")).toHaveCount(3)
  // The dev server runs the plugin in a repo: recent commits show.
  await expect(page.getByTestId("home-commits").locator("li").first()).toBeVisible()
  // The switcher lists Home, Map, boards, Docs; the map is still one click away.
  await page.getByRole("link", { name: /Open the map/ }).click()
  await expect(page).toHaveURL(/view=map/)
  await expect(page.locator("[data-instance]").first()).toBeAttached()
})

test("Home fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 })
  await page.goto("/stavy/")
  await expect(page.getByTestId("home")).toBeVisible()
  const overflow = await page.evaluate(() => document.querySelector(".ps-home")!.scrollWidth - document.querySelector(".ps-home")!.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
})

test("a decisions doc and a changelog doc are listed in Docs", async ({ page }) => {
  await page.goto("/stavy/?doc=decisions")
  await expect(page.locator(".ps-docs-md h2").first()).toContainText("Rejecting an expense")
  await expect(page.locator(".ps-docs-nav")).toContainText("Changelog")
})

test("a board without a plain screen still gets a cover on Home (its flow's first step)", async ({ page }) => {
  const id = "approval-story"
  await page.route(`**/stavy-content/boards/${id}.json`, (route) =>
    route.fulfill({ json: { title: "Only words and a flow", items: [{ id: "md", type: "markdown", md: "Hello" }, { id: "f", type: "flow", flow: "employee-submits" }] } })
  )
  await page.goto("/stavy/?view=home")
  const card = page.locator(".ps-home-board", { hasText: "Only words and a flow" })
  await expect(card.locator(".ps-home-thumb img")).toBeVisible()
})

// Home links to ?doc=changelog / ?doc=decisions. Those files live at the
// content root, so an index entry without `src` (or no entry at all) used to
// fetch docs/changelog.md — and the dev server's index.html fallback was then
// rendered as the doc.
test("Home's changelog and decision-log links render even when index.json doesn't say where they live", async ({ page }) => {
  await page.route("**/stavy-content/index.json", async (route) => {
    const res = await route.fetch()
    const json = await res.json()
    json.docs = [{ id: "approval-rules", title: "Approval rules" }, { id: "changelog", title: "Changelog" }]
    await route.fulfill({ json })
  })
  await page.goto("/stavy/")
  await page.getByRole("link", { name: "All changes" }).click()
  await expect(page.locator(".ps-docs-md h2").first()).toBeVisible()
  await expect(page.locator(".ps-docs-page")).not.toContainText("<!doctype")
  await page.goto("/stavy/")
  await page.getByRole("link", { name: "Decision log" }).click()
  await expect(page.locator(".ps-docs-md h2").first()).toContainText("Rejecting an expense")
  await expect(page.locator(".ps-docs-nav")).toContainText("Decisions")
})

test("a doc that doesn't exist says so instead of rendering the app's index.html", async ({ page }) => {
  await page.goto("/stavy/?doc=nope")
  await expect(page.locator(".ps-docs-page")).toContainText("There is no doc here")
  await expect(page.locator(".ps-docs-md")).toHaveCount(0)
})

// One file per decision (decisions/<date>-<slug>.md), listed by stavy-content/entries.json: Home and Docs
// show them first, newest date first, and still show the old decisions.md after them.
const LONG = "An extremely long decision title that keeps going to test wrapping in the cards " + "withoutspaces".repeat(12)
async function withEntries(page: import("@playwright/test").Page) {
  await page.route("**/stavy-content/entries.json", (r) => r.fulfill({ json: { decisions: ["2026-11-02-long.md", "2026-11-01-older.md"], changelog: [] } }))
  await page.route("**/stavy-content/decisions/2026-11-02-long.md", (r) =>
    r.fulfill({ contentType: "text/markdown", body: `# ${LONG}\n\n**Why:** ${"averyverylongunbrokenword".repeat(10)} and then some words.\n**Alternatives:** ${"x".repeat(300)}\n**Status:** open: waiting on the review of a very long status sentence that must not widen the card\n` })
  )
  await page.route("**/stavy-content/decisions/2026-11-01-older.md", (r) => r.fulfill({ contentType: "text/markdown", body: "# Older one\n\n**Why:** w\n**Status:** decided\n" }))
}

test("Home shows decision files first, newest first, then the old decisions.md", async ({ page }) => {
  await withEntries(page)
  await page.goto("/stavy/?view=home")
  const cards = page.getByTestId("home-decisions").locator("article")
  await expect(cards).toHaveCount(4)
  await expect(cards.nth(0)).toContainText("An extremely long decision title")
  await expect(cards.nth(1)).toContainText("Older one")
  await expect(cards.nth(2)).toContainText("Rejecting an expense") // the legacy file, after
  await expect(cards.nth(0).locator(".ps-home-decision-t")).toHaveAttribute("title", LONG)
})

for (const width of [1920, 1280, 1024, 768, 390]) {
  test(`decision cards wrap or truncate, never overflow, at ${width}px`, async ({ page }) => {
    await withEntries(page)
    await page.setViewportSize({ width, height: 800 })
    await page.goto("/stavy/?view=home")
    await expect(page.getByTestId("home-decisions").locator("article")).toHaveCount(4)
    const wide = await page.evaluate(() => {
      const bad: string[] = []
      for (const card of document.querySelectorAll(".ps-home-decision, .ps-home-card, .ps-home-change")) {
        const box = card.getBoundingClientRect()
        for (const el of card.querySelectorAll("*")) {
          const r = el.getBoundingClientRect()
          if (r.width && (r.right > box.right + 1 || r.left < box.left - 1)) bad.push(`${el.className}`)
        }
      }
      const home = document.querySelector(".ps-home")!
      if (home.scrollWidth > home.clientWidth) bad.push("page")
      return bad
    })
    expect(wide).toEqual([])
  })
}

test("the decisions doc composes the files and the old file, read-only", async ({ page }) => {
  await withEntries(page)
  await page.goto("/stavy/?doc=decisions")
  const h2 = page.locator(".ps-docs-md h2")
  await expect(h2.first()).toContainText("An extremely long decision title")
  await expect(h2.nth(1)).toContainText("Older one")
  await expect(page.locator(".ps-docs-md")).toContainText("Rejecting an expense")
  await expect(page.getByRole("button", { name: /Edit/ })).toHaveCount(0)
})

test("a decision is linked by its id or its bare slug; an ambiguous slug lists the matches", async ({ page }) => {
  await page.route("**/stavy-content/entries.json", (r) => r.fulfill({ json: { decisions: ["2026-11-02-pick-a.md", "2026-11-01-two-approvers.md", "2026-10-20-pick-a.md"], changelog: [] } }))
  for (const [n, t] of [["2026-11-02-pick-a", "Pick A (later)"], ["2026-11-01-two-approvers", "Two approvers"], ["2026-10-20-pick-a", "Pick A (first)"]])
    await page.route(`**/stavy-content/decisions/${n}.md`, (r) => r.fulfill({ contentType: "text/markdown", body: `# ${t}\n\n**Why:** w\n**Status:** decided\n` }))
  await page.setViewportSize({ width: 1280, height: 500 })
  await page.goto("/stavy/?doc=decisions#2026-10-20-pick-a")
  await expect(page.locator(".ps-docs-md")).toContainText("2026-10-20-pick-a")
  await expect(page.getByTestId("docs-ambiguous")).toHaveCount(0)
  await page.goto("/stavy/?doc=decisions#two-approvers")
  await expect(page.getByTestId("docs-ambiguous")).toHaveCount(0)
  await page.goto("/stavy/?doc=decisions#pick-a")
  const box = page.getByTestId("docs-ambiguous")
  await expect(box).toContainText("matches more than one decision")
  await expect(box.locator("a")).toHaveText(["2026-11-02-pick-a", "2026-10-20-pick-a"])
})
