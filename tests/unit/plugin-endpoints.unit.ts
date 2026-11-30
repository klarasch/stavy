// The dev plugin's middleware over real HTTP, with the requests R3 used to break it.
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { startPlugin, type Harness } from "./fixtures/plugin-harness"

let h: Harness
beforeEach(async () => {
  ;(globalThis as any).__unhandled = false
  h = await startPlugin()
})
afterEach(async () => {
  await h.close()
})

describe("N1: a malformed URL is a 400, never a crash", () => {
  it.each(["/%E0%A4%A", "/snapshots/%", "/stavy-content/%", "/__stavy/content/%", "/stavy/%E0%A4%A/"])("GET %s", async (path) => {
    const r = await h.send("GET", path)
    expect((globalThis as any).__unhandled).toBe(false)
    expect(r.status).toBe(400)
    // and the server still answers
    expect((await h.send("GET", "/__stavy/health")).status).toBe(200)
  })
})

describe("N4: the Host check runs before any file is served", () => {
  it("refuses a foreign Host for the manifest, content and rounds", async () => {
    mkdirSync(join(h.dir, "stavy-content/rounds"), { recursive: true })
    writeFileSync(join(h.dir, "stavy-content/rounds/index.json"), "{}")
    // Our own files are not served; the request goes on to Vite, whose own Host check refuses it.
    for (const p of ["/stavy.json", "/stavy-content/rounds/index.json", "/stavy-content/%"]) {
      const r = await h.send("GET", p, { headers: { host: "evil.com" } })
      expect(r.text).toBe("next")
      expect((await h.send("GET", p)).status).not.toBe(404)
    }
    expect((await h.send("GET", "/__stavy/health", { headers: { host: "evil.com" } })).status).toBe(403)
  })
})
