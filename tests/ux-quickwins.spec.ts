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
  await expect(row).toContainText("Submit button · Option a")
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
