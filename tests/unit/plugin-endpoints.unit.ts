// The dev plugin's middleware over real HTTP, with the requests R3 used to break it.
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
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

describe("N2: the content writer takes only data and raster images", () => {
  it.each(["x.xht", "x.xsl", "x.xslt", "x.svgz", "x.html%20", "noext", "x.mht", "x.shtml", "x.html.", "x.%EF%BD%88tml", "x.pdf", "x.wasm", "x.css", "x.jsx", "x.svg"])("PUT /__stavy/content/%s → refused, nothing written", async (name) => {
    const r = await h.viewer("PUT", `/__stavy/content/${name}`, "<script>alert(1)</script>", { "content-type": "text/plain" })
    expect(r.status).toBe(400)
    expect(existsSync(join(h.dir, "stavy-content", decodeURIComponent(name)))).toBe(false)
  })
  it("PUT of a board and a doc still works", async () => {
    expect((await h.viewer("PUT", "/__stavy/content/boards/a.json", { items: [] })).status).toBe(200)
    expect((await h.viewer("PUT", "/__stavy/content/docs/a.md", "# hi", { "content-type": "text/markdown" })).status).toBe(200)
  })
  it("everything the plugin answers carries nosniff", async () => {
    writeFileSync(join(h.dir, "stavy-content/a.json"), "{}")
    for (const p of ["/stavy.json", "/stavy-content/a.json", "/__stavy/health", "/__stavy/nope", "/%E0%A4%A"]) expect((await h.send("GET", p)).headers["x-content-type-options"]).toBe("nosniff")
  })
})

describe("N3: rounds and comments.json are written only through /rounds, whatever the case", () => {
  const round = () => join(h.dir, "stavy-content/rounds/2026-11-29-g.json")
  beforeEach(() => {
    mkdirSync(join(h.dir, "stavy-content/rounds"), { recursive: true })
    writeFileSync(round(), '{"id":"2026-11-29-g","comments":[]}')
  })
  it.each([
    ["PUT", "Rounds/x.json"],
    ["PUT", "ROUNDS/2026-11-29-g.json"],
    ["DELETE", "Rounds/2026-11-29-g.json"],
    ["PUT", "COMMENTS.JSON"],
    ["PUT", "Comments.json"],
    ["PUT", "rOuNdS/../rounds/x.json"],
    ["PUT", "boards/../Rounds/x.json"],
    ["PUT", "rOuNdS/.."],
  ])("%s %s → 400", async (method, rel) => {
    const r = await h.viewer(method, `/__stavy/content/${rel}`, method === "PUT" ? { id: "x", comments: [] } : undefined)
    expect(r.status).toBe(400)
    expect(readFileSync(round(), "utf8")).toContain("2026-11-29-g")
    expect(existsSync(join(h.dir, "stavy-content/rounds/x.json"))).toBe(false)
    expect(existsSync(join(h.dir, "stavy-content/COMMENTS.JSON"))).toBe(false)
  })
})

it("N3: a link inside stavy-content that points at rounds/ is refused too", async () => {
  mkdirSync(join(h.dir, "stavy-content/rounds"), { recursive: true })
  symlinkSync(join(h.dir, "stavy-content/rounds"), join(h.dir, "stavy-content/alias"))
  expect((await h.viewer("PUT", "/__stavy/content/alias/x.json", {})).status).toBe(400)
  expect(existsSync(join(h.dir, "stavy-content/rounds/x.json"))).toBe(false)
})
