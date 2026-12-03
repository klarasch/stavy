import { afterEach, describe, expect, it } from "vitest"
import { createServer, type Server } from "node:http"
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { execFile } from "node:child_process"
import { fileURLToPath } from "node:url"
// @ts-expect-error plain ES module shipped to adopters as-is
import { chooseUrl, identify, projectId, vitePort } from "../../scripts/lib/dev-server.mjs"

const repo = fileURLToPath(new URL("../..", import.meta.url))
const servers: Server[] = []
afterEach(() => Promise.all(servers.splice(0).map((s) => new Promise((ok) => s.close(ok)))))

/** A fake dev server whose /__stavy/health says it belongs to `project` (undefined: no Stavy health at all). */
async function fake(project?: string): Promise<string> {
  const s = createServer((req, res) => {
    if (project !== undefined && req.url === "/__stavy/health") {
      res.setHeader("content-type", "application/json")
      return res.end(JSON.stringify({ ok: true, project }))
    }
    res.statusCode = 404
    res.end("no")
  })
  servers.push(s)
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok))
  return `http://127.0.0.1:${(s.address() as any).port}`
}

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), "stavy-ds-")))

describe("projectId", () => {
  it("is stable per folder, differs between folders and does not contain the path", () => {
    const a = tmp()
    const b = tmp()
    expect(projectId(a)).toBe(projectId(a))
    expect(projectId(a)).not.toBe(projectId(b))
    expect(projectId(a)).toMatch(/^[0-9a-f]{16}$/)
  })
})

describe("vitePort", () => {
  it("reads server.port from the config text, ignores comments, null when absent", () => {
    const d = tmp()
    expect(vitePort(d)).toBeNull()
    writeFileSync(join(d, "vite.config.ts"), "// server: { port: 1111 }\nexport default { plugins: [], server: { host: true, port: 5197 } }")
    expect(vitePort(d)).toBe(5197)
  })
})

describe("two dev servers, one project", () => {
  it("identifies ours, another project's, one without health, and nothing", async () => {
    const id = projectId(tmp())
    expect((await identify(await fake(id), id)).state).toBe("ours")
    expect((await identify(await fake("0000000000000000"), id)).state).toBe("other")
    expect((await identify(await fake(), id)).state).toBe("unknown")
    expect((await identify("http://127.0.0.1:1", id, { timeoutMs: 300 })).state).toBe("down")
  })

  it("an explicit --url of another project's server is refused, and the message points at ours when it can", async () => {
    const cwd = tmp()
    const mine = await fake(projectId(cwd))
    const theirs = await fake("ffffffffffffffff")
    expect(await chooseUrl({ explicit: mine, cwd })).toEqual({ url: mine })
    const r = await chooseUrl({ explicit: theirs, cwd })
    expect(r.url).toBeUndefined()
    expect(r.error).toContain("another project's dev server")
    expect(r.error).toContain(theirs)
  })

  it("an explicit server with no health is scanned with a note, a dead one is refused", async () => {
    const cwd = tmp()
    const bare = await fake()
    const r = await chooseUrl({ explicit: bare, cwd })
    expect(r.url).toBe(bare)
    expect(r.note).toContain("unchecked")
    expect((await chooseUrl({ explicit: "http://127.0.0.1:1", cwd, timeoutMs: 300 })).error).toContain("nothing answers")
  })

  it("probing accepts only the server that reports this project's root", async () => {
    const cwd = tmp()
    const theirs = await fake("ffffffffffffffff")
    const r = await chooseUrl({ cwd, fetchImpl: (u: string, o: any) => (String(u).startsWith("http://localhost:5173") ? fetch(`${theirs}/__stavy/health`, o) : Promise.reject(new Error("down"))) })
    expect(r.url).toBeUndefined()
    expect(r.error).toContain("no dev server for this project")
    const mine = await fake(projectId(cwd))
    const ok = await chooseUrl({ cwd, fetchImpl: (u: string, o: any) => (String(u).startsWith("http://localhost:5180") ? fetch(`${mine}/__stavy/health`, o) : Promise.reject(new Error("down"))) })
    expect(ok).toEqual({ url: "http://localhost:5180" })
  })

  it("the scan command exits 2 with the reason, before launching a browser, when the server is another project's", async () => {
    const theirs = await fake("ffffffffffffffff")
    const cwd = tmp()
    writeFileSync(join(cwd, "stavy.json"), JSON.stringify({ pages: [] }))
    // async: the fake servers live in this process and must keep answering
    const r = await new Promise<{ status: number | null; stdout: string; stderr: string }>((ok) =>
      execFile(process.execPath, [join(repo, "scripts/scan.mjs"), join(cwd, "stavy.json"), "--url", theirs], { cwd, timeout: 30000 }, (err: any, stdout, stderr) => ok({ status: err ? err.code : 0, stdout, stderr }))
    )
    expect(r.status).toBe(2)
    expect(r.stderr).toContain("another project's dev server")
    expect(r.stdout).not.toContain("scanning")
  })
})
