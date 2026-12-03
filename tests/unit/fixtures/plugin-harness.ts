// Runs the dev plugin's middleware on a real HTTP server inside a temp project,
// without Vite, so a test can send it the raw requests an attacker would.
import { createServer, request as httpRequest, type Server } from "node:http"
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
// @ts-expect-error plain ES module shipped to adopters as-is
import stavy from "../../../scripts/vite-plugin.mjs"

export type Harness = {
  dir: string
  port: number
  close: () => Promise<void>
  /** the transform hook of the source-map plugin (what Vite calls for each module); mappings: the combined source map Vite would give it */
  transform: (code: string, id: string, mappings?: string | null) => unknown
  /** a raw request: path is sent as is (no URL normalisation) */
  send: (method: string, path: string, opts?: { headers?: Record<string, string>; body?: string | Buffer; noDefaults?: boolean }) => Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string }>
  /** a request that looks as the viewer's own does (same-origin, with the token) */
  viewer: (method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string; json: any }>
  token: () => Promise<string>
  /** say that another module imports this file (what Vite's module graph knows once the app loads it) */
  imported: (file: string) => void
}

export async function startPlugin(opts: Record<string, unknown> = {}, layout: "outside-public" | "public" = "outside-public", serverConfig: Record<string, unknown> = {}, before?: (contentDir: string) => void): Promise<Harness> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "stavy-plugin-")))
  const root = layout === "public" ? join(dir, "public") : dir
  mkdirSync(join(root, "stavy-content"), { recursive: true })
  writeFileSync(join(root, "stavy.json"), JSON.stringify({ pages: [] }))
  before?.(join(root, "stavy-content"))
  const prev = process.cwd()
  process.chdir(dir)
  let middleware: any
  let listeners: Record<string, Function[]> = {}
  const httpServer: any = { once: (e: string, f: Function) => ((listeners[e] ??= []).push(f)), address: () => ({ address: "127.0.0.1", port: 0 }) }
  const graph = new Set<string>()
  const fake: any = {
    moduleGraph: { getModulesByFile: (f: string) => (graph.has(f) ? new Set([{ importers: new Set(["importer"]) }]) : new Set([{ importers: new Set() }])) },
    config: { base: "/", server: serverConfig, logger: { warn() {}, info() {}, error() {} } },
    httpServer,
    watcher: { on() {} },
    middlewares: { use: (f: any) => (middleware = f) },
  }
  const plugins: any[] = stavy({ autoRefresh: false, ...opts })
  plugins[0].configureServer(fake)
  process.chdir(prev)
  const srv: Server = createServer((req, res) => {
    Promise.resolve(middleware(req, res, () => { res.statusCode = 404; res.end("next") })).catch(() => {
      // what Vite would do with a rejected middleware: crash the process. The test must see it.
      res.statusCode = 500
      res.end("UNHANDLED")
      ;(globalThis as any).__unhandled = true
    })
  })
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok))
  const port = (srv.address() as any).port
  const send: Harness["send"] = (method, path, o = {}) =>
    new Promise((ok, fail) => {
      const headers = { host: `localhost:${port}`, ...(o.headers ?? {}) }
      const r = httpRequest({ host: "127.0.0.1", port, method, path, headers }, (res) => {
        const chunks: Buffer[] = []
        res.on("data", (c) => chunks.push(c))
        res.on("end", () => ok({ status: res.statusCode!, headers: res.headers, text: Buffer.concat(chunks).toString() }))
      })
      r.on("error", fail)
      r.end(o.body)
    })
  const same = { "sec-fetch-site": "same-origin", origin: `http://localhost:${port}` }
  let tok: string | null = null
  const token = async () => (tok ??= JSON.parse((await send("GET", "/__stavy/health", { headers: same })).text).token)
  const viewer: Harness["viewer"] = async (method, path, body, headers = {}) => {
    const isRaw = typeof body === "string" || Buffer.isBuffer(body)
    const r = await send(method, path, {
      headers: { ...same, ...((t) => (t ? { "x-stavy-token": t } : {}))(await token()), ...(body !== undefined ? { "content-type": isRaw ? "application/octet-stream" : "application/json" } : {}), ...headers },
      body: body === undefined ? undefined : isRaw ? (body as any) : JSON.stringify(body),
    })
    let json: any = null
    try {
      json = JSON.parse(r.text)
    } catch {}
    return { ...r, json }
  }
  const sm = plugins[1]
  return {
    dir,
    port,
    send,
    viewer,
    token,
    imported: (file) => void graph.add(realpathSync(file)),
    transform: (code, id, mappings) => sm.transform.call(mappings ? { getCombinedSourcemap: () => ({ mappings }) } : {}, code, id),
    close: () => new Promise<void>((ok) => srv.close(() => ok())),
  }
}
