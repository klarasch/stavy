// The repo's own vite.config.ts: its demo middlewares (/__stavy/annotation, which
// writes stavy.json, and /stavy.json) run before Stavy's plugin, so they must
// repeat its checks. Runs the real config's middlewares, in their real order.
import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { createServer, request as httpRequest, type Server } from "node:http"
import { readFileSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import config from "../../vite.config"

const manifestPath = fileURLToPath(new URL("../../stavy.json", import.meta.url))
const original = readFileSync(manifestPath, "utf8")
const pageId: string = JSON.parse(original).pages[0].id

type Mw = { prefix: string; fn: (req: any, res: any, next: () => void) => unknown }
let srv: Server
let port = 0

beforeAll(async () => {
  const plugins = ((config as any).plugins as any[]).flat(Infinity).filter(Boolean)
  const stack: Mw[] = []
  const fake: any = {
    config: { base: "/", server: {}, plugins, logger: { warn() {}, info() {}, error() {} } },
    httpServer: { once() {}, address: () => ({ address: "127.0.0.1", port: 0 }) },
    watcher: { on() {}, add() {} },
    ws: { send() {} },
    middlewares: { use: (a: any, b?: any) => stack.push(typeof a === "string" ? { prefix: a, fn: b } : { prefix: "", fn: a }) },
  }
  for (const name of ["stavy-manifest", "stavy"]) await plugins.find((p) => p.name === name).configureServer(fake)
  // connect's way: run in order, a string prefix matches and is stripped from req.url
  srv = createServer((req, res) => {
    const full = req.url ?? "/"
    let i = 0
    const next = () => {
      const m = stack[i++]
      if (!m) {
        res.statusCode = 404
        return res.end("next")
      }
      const path = full.split("?")[0]
      if (m.prefix && !(path === m.prefix || path.startsWith(m.prefix + "/"))) return next()
      req.url = m.prefix ? full.slice(m.prefix.length) || "/" : full
      Promise.resolve(m.fn(req, res, next)).catch(() => {
        res.statusCode = 500
        res.end("UNHANDLED")
      })
    }
    next()
  })
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok))
  port = (srv.address() as any).port
})
afterAll(async () => {
  writeFileSync(manifestPath, original)
  await new Promise<void>((ok) => srv.close(() => ok()))
})

const send = (method: string, path: string, headers: Record<string, string> = {}, body?: string) =>
  new Promise<{ status: number; text: string }>((ok, fail) => {
    const r = httpRequest({ host: "127.0.0.1", port, method, path, headers: { host: `localhost:${port}`, ...headers } }, (res) => {
      const chunks: Buffer[] = []
      res.on("data", (c) => chunks.push(c))
      res.on("end", () => ok({ status: res.statusCode!, text: Buffer.concat(chunks).toString() }))
    })
    r.on("error", fail)
    r.end(body)
  })

const same = () => ({ "sec-fetch-site": "same-origin", origin: `http://localhost:${port}` })
const token = async () => JSON.parse((await send("GET", "/__stavy/health", same())).text).token as string
const annotation = (title: string) => JSON.stringify({ page: pageId, target: "demo-annotation-test", title, note: "" })

describe("demo /__stavy/annotation goes through Stavy's write checks", () => {
  it("refuses a cross-site text/plain POST, and writes nothing", async () => {
    const r = await send("POST", "/__stavy/annotation", { origin: "http://evil.example", "sec-fetch-site": "cross-site", "content-type": "text/plain" }, annotation("evil"))
    expect(r.status).toBe(403)
    const r2 = await send("POST", "/__stavy/annotation", { origin: "http://evil.example", "content-type": "text/plain" }, annotation("evil"))
    expect(r2.status).toBe(403)
    expect(readFileSync(manifestPath, "utf8")).toBe(original)
  })
  it("refuses a same-origin POST without the token, or with a wrong one", async () => {
    for (const t of [{}, { "x-stavy-token": "0".repeat(32) }]) {
      const r = await send("POST", "/__stavy/annotation", { ...same(), ...t, "content-type": "application/json" }, annotation("no token"))
      expect(r.status).toBe(403)
      expect(JSON.parse(r.text).code).toBe("token")
    }
    expect(readFileSync(manifestPath, "utf8")).toBe(original)
  })
  it("refuses a foreign Host, even with the token", async () => {
    const t = await token()
    const r = await send("POST", "/__stavy/annotation", { ...same(), host: "evil.com", origin: "http://evil.com", "x-stavy-token": t, "content-type": "application/json" }, annotation("rebind"))
    expect(r.status).toBe(403)
    expect(JSON.parse(r.text).code).toBe("host")
    expect(readFileSync(manifestPath, "utf8")).toBe(original)
  })
  it("refuses a non-JSON body from the viewer", async () => {
    const r = await send("POST", "/__stavy/annotation", { ...same(), "x-stavy-token": await token(), "content-type": "text/plain" }, annotation("plain"))
    expect(r.status).toBe(415)
  })
  it("the viewer's own request (same-origin, token, JSON) still writes", async () => {
    const r = await send("POST", "/__stavy/annotation", { ...same(), "x-stavy-token": await token(), "content-type": "application/json" }, annotation("ok"))
    expect(r.status).toBe(200)
    expect(JSON.parse(readFileSync(manifestPath, "utf8")).pages[0].annotations.some((a: any) => a.target === "demo-annotation-test")).toBe(true)
  })
})

describe("demo /stavy.json", () => {
  it("is not served for a foreign Host (left to Vite, which refuses it)", async () => {
    expect((await send("GET", "/stavy.json", { host: "evil.com" })).text).toBe("next")
    const ok = await send("GET", "/stavy.json")
    expect(ok.status).toBe(200)
    expect(JSON.parse(ok.text).pages.length).toBeGreaterThan(0)
  })
})
