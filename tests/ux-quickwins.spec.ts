import { expect, test, type Page } from "@playwright/test"

// UX review quick wins (docs/review/UX-personas.md §5): what changed is reachable, docs never open an error,
// decision chips stay inside their card, the comments panel opens on what its badge counts.

const NOTE = `# Members and roles: version 2

Compared with \`rbac-v1\`. Custom roles are new, and built-in roles open locked.

## What changed

- **Custom roles are new.**
`

/** A workspace with a checkpoint note, and no decision log or changelog at all. */
async function withNoteOnly(page: Page) {
  await page.route("**/stavy-content/entries.json", (r) => r.fulfill({ json: { decisions: [], changelog: [], changes: ["2026-11-14-rbac-v2.md"] } }))
  await page.route("**/stavy-content/changes/2026-11-14-rbac-v2.md", (r) => r.fulfill({ body: NOTE, contentType: "text/markdown" }))
  await page.route(/stavy-content\/(decisions|changelog)\.md$/, (r) => r.fulfill({ status: 404, body: "" }))
}

test("a checkpoint note is 'What changed' on Home, in Docs and in the switcher", async ({ page }) => {
  await withNoteOnly(page)
  await page.goto("/stavy/?view=home")
  const changes = page.getByTestId("home-changes")
  await expect(changes).toContainText("Members and roles: version 2")
  await changes.getByRole("link", { name: "Read the note" }).click()
  await expect(page).toHaveURL(/doc=changes%2F2026-11-14-rbac-v2/)
  await expect(page.locator(".ps-docs-md h1")).toHaveText("Members and roles: version 2")
  await page.locator(".ps-nav-switch").click()
  await page.getByTestId("switcher").getByRole("menuitem", { name: /^What changed/ }).click()
  await expect(page).toHaveURL(/doc=changes/)
})

test("Docs lists no Decisions or Changelog that aren't there, and a missing doc reads as words", async ({ page }) => {
  await withNoteOnly(page)
  await page.goto("/stavy/?doc=approval-rules")
  const nav = page.locator(".ps-docs-nav")
  await expect(nav.getByRole("button", { name: "Approval rules" })).toBeVisible()
  await expect(nav.getByRole("button", { name: "Members and roles: version 2" })).toBeVisible()
  await expect(nav.getByRole("button", { name: /^Decisions$/ })).toHaveCount(0)
  await expect(nav.getByRole("button", { name: /^Changelog$/ })).toHaveCount(0)
  await page.goto("/stavy/?doc=decisions")
  await expect(page.getByTestId("doc-missing")).toContainText("No decisions yet")
  await page.goto("/stavy/?doc=nope")
  await expect(page.getByTestId("doc-missing")).toContainText("There is no doc here")
  await expect(page.locator("body")).not.toContainText("Could not load")
})

test("a decision's status is one of three chips, and a long status never leaves the card", async ({ page }) => {
  await page.route("**/stavy-content/entries.json", (r) => r.fulfill({ json: { decisions: [], changelog: [] } }))
  await page.route(/stavy-content\/decisions\.md$/, (r) =>
    r.fulfill({
      contentType: "text/markdown",
      body: `# Decisions

## Show approval as a flow, not a screen per role, so that reviewers see the whole path at once
**Why:** One place.
**Status:** open: waiting on legal and the finance team sign-off before the quarter closes

## Supercalifragilisticexpialidociousandthensomemorelettersthatneverbreak
**Status:** superseded
`,
    })
  )
  await page.setViewportSize({ width: 1024, height: 800 })
  await page.goto("/stavy/?view=home")
  const cards = page.locator(".ps-home-decision")
  await expect(cards).toHaveCount(2)
  await expect(cards.nth(0).locator(".ps-decision-chip")).toHaveText("open")
  await expect(cards.nth(0).locator(".ps-home-decision-status")).toContainText("waiting on legal")
  await expect(cards.nth(1).locator(".ps-decision-chip")).toHaveText("superseded")
  const over = await page.evaluate(() =>
    [...document.querySelectorAll(".ps-home-decision")].flatMap((card) => {
      const r = card.getBoundingClientRect()
      return [...card.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > r.right + 0.5).map((el) => el.className)
    })
  )
  expect(over).toEqual([])
})

test("the comments panel opens on what the badge counts, and names a state by its own page", async ({ page }) => {
  const now = Date.now()
  await page.route("**/__stavy/rounds", (r) =>
    r.request().method() === "GET"
      ? r.fulfill({
          json: {
            rounds: [
              {
                id: "2026-11-14-klara",
                author: "Klara",
                date: "2026-11-14",
                comments: [{ id: "c1", body: "Make the option clearer", author: "Klara", createdAt: now, page: "submit-cta", dims: { _state: "option-a" }, x: 0.5, y: 0.5 }],
                events: [{ id: "e1", thread: "c1", type: "status", status: "addressed", at: new Date(now).toISOString() }],
              },
            ],
            bad: [],
          },
        })
      : r.continue()
  )
  await page.goto("/stavy/?view=map")
  await page.getByRole("button", { name: /Comments/ }).first().click()
  const row = page.locator("[data-comment-row=c1]")
  // 0 open, 1 addressed: not "Nothing here."
  await expect(row).toBeVisible()
  await expect(row).toContainText("Submit button / Option a")
})

test("Tab reaches the nav before the canvas; snapshot refresh buttons are not Tab stops", async ({ page }) => {
  await page.goto("/stavy/?view=map")
  await expect(page.locator(".ps-nav-mark")).toBeVisible()
  await page.locator("body").focus()
  await page.keyboard.press("Tab")
  await expect(page.locator(":focus")).toHaveClass(/ps-nav-mark/)
  await page.keyboard.press("Tab")
  await expect(page.locator(":focus")).toHaveClass(/ps-nav-switch/)
  expect(await page.locator(".ps-card-refresh:not([tabindex='-1'])").count()).toBe(0)
})

for (const width of [1024, 390]) {
  test(`a tour at ${width}px raises no page error`, async ({ page }) => {
    const errors: string[] = []
    page.on("pageerror", (e) => errors.push(e.message))
    await page.setViewportSize({ width, height: 844 })
    await page.goto("/stavy/?p=submit-expense&tour=employee-submits&ts=2")
    await expect(page.locator(".ps-dock")).toBeVisible()
    await page.waitForTimeout(1500)
    expect(errors).toEqual([])
  })
}

/* ---- P2 ---- */

test("a board opens readable (60%) on its first section, its title under the bar", async ({ page }) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto("/stavy/?b=approval-story")
    await expect(page.locator(".ps-bar-tools")).toContainText("60%")
    const [title, bar] = await page.evaluate(() => [document.querySelector(".ps-board-title")!.getBoundingClientRect().top, document.querySelector(".ps-topbar")!.getBoundingClientRect().bottom])
    expect(title).toBeGreaterThan(bar)
  }
  // "Fit the board" still shows all of it.
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.keyboard.press("2")
  await expect(page.locator(".ps-bar-tools")).not.toContainText("60%")
})

test("the map opens with the overview row in view at 1440", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/stavy/?view=map")
  await expect(page.locator('[data-toc="area:scenarios"]')).toBeVisible()
  const right = await page.evaluate(() => Math.max(...[...document.querySelectorAll('[data-toc^="area:"]')].slice(0, 3).map((e) => e.getBoundingClientRect().right)))
  expect(right).toBeLessThanOrEqual(1440)
})

test("the map's how-to hint shows on the first visit only", async ({ page }) => {
  await page.goto("/stavy/?view=map")
  await expect(page.locator(".ps-nav-switch")).toBeVisible()
  await page.evaluate(() => localStorage.removeItem("ps-seen:map-hint"))
  await page.reload()
  await expect(page.locator(".ps-map-hint")).toBeVisible()
  await expect(page.locator(".ps-topnotice .ps-notice-hint")).toBeVisible()
  await page.reload()
  await expect(page.locator(".ps-nav-switch")).toBeVisible()
  await expect(page.locator(".ps-map-hint")).toHaveCount(0)
  await expect(page.locator(".ps-topnotice")).toContainText("Mock only")
  await expect(page.locator(".ps-topnotice .ps-notice-hint")).toHaveCount(0)
})

test("decision fields each start a line in the Decisions doc", async ({ page }) => {
  await page.goto("/stavy/?doc=decisions")
  const p = page.locator(".ps-docs-md p", { hasText: "Alternatives:" }).first()
  await expect(p).toBeVisible()
  expect(await p.innerHTML()).toMatch(/<br>\s*<strong>Alternatives:<\/strong>/)
})

test("Ready for dev: the other statuses are filters", async ({ page }) => {
  await page.goto("/stavy/?view=home")
  const sec = page.getByTestId("home-ready")
  await sec.getByRole("button", { name: /in review/ }).click()
  await expect(sec.locator(".ps-home-ready")).toContainText("Approval story")
  await sec.getByRole("button", { name: /Ready for dev/ }).click()
  await expect(sec.locator(".ps-home-ready")).toHaveCount(0)
})

test("the player shows the state's id and copies its URL", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/stavy/?p=submit-cta&d__state=option-a")
  const id = page.getByTestId("state-id")
  await expect(id).toContainText("submit-cta/option-a")
  await id.getByRole("button").click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain("http")
})

test("an annotation's note sits beside its element, not over it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/stavy/?p=expense-detail&a=all")
  const note = page.locator('[data-annot-note="ApprovalActions"]')
  await expect(note).toBeVisible()
  const overlap = await page.evaluate(() => {
    const n = document.querySelector('[data-annot-note="ApprovalActions"]')!.getBoundingClientRect()
    const f = document.querySelector<HTMLIFrameElement>("iframe.ps-frame")!
    const el = f.contentDocument!.querySelector('[data-proto^="ApprovalActions"]')!.getBoundingClientRect()
    const fr = f.getBoundingClientRect()
    const t = { l: fr.left + el.left, r: fr.left + el.right, t: fr.top + el.top, b: fr.top + el.bottom }
    return n.left < t.r - 1 && t.l < n.right - 1 && n.top < t.b - 1 && t.t < n.bottom - 1
  })
  expect(overlap).toBe(false)
})
