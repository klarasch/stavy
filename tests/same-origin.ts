// `test` whose `request` fixture talks to the dev plugin the way the viewer
// does. The plugin refuses writes without Origin / Sec-Fetch-Site (a browser
// sends them itself; Playwright's request context does not) and without the
// per-start write token (the viewer reads it from /__stavy/health), so specs
// that POST, PUT, PATCH or DELETE directly import `test` from here.
import { test as base } from "@playwright/test"

export { expect } from "@playwright/test"

export const test = base.extend({
  request: async ({ playwright, baseURL }, use) => {
    const same = { origin: new URL(baseURL!).origin, "sec-fetch-site": "same-origin" }
    const probe = await playwright.request.newContext({ baseURL, extraHTTPHeaders: same })
    const health = await (await probe.get("/__stavy/health")).json().catch(() => ({}))
    await probe.dispose()
    const token = typeof health?.token === "string" ? { "x-stavy-token": health.token } : {}
    const ctx = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { ...same, ...token } })
    await use(ctx)
    await ctx.dispose()
  },
})
