// `test` whose `request` fixture talks to the dev plugin the way the viewer
// does. The plugin refuses writes without Origin / Sec-Fetch-Site (a browser
// sends them itself; Playwright's request context does not), so specs that
// POST, PUT, PATCH or DELETE directly import `test` from here.
import { test as base } from "@playwright/test"

export { expect } from "@playwright/test"

export const test = base.extend({
  request: async ({ playwright, baseURL }, use) => {
    const ctx = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { origin: new URL(baseURL!).origin, "sec-fetch-site": "same-origin" } })
    await use(ctx)
    await ctx.dispose()
  },
})
