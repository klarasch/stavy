// The dev plugin's middleware over real HTTP, with the requests R3 used to break it.
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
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

describe("N5: every write needs the per-start token, which only the viewer's own page is given", () => {
  const same = () => ({ "sec-fetch-site": "same-origin", origin: `http://localhost:${h.port}` })
  const health = async (headers: Record<string, string>) => JSON.parse((await h.send("GET", "/__stavy/health", { headers })).text)
  it("health says which project it belongs to (a hash of the root, never the path), so a scan can tell servers apart", async () => {
    const b = await health({})
    expect(b.project).toMatch(/^[0-9a-f]{16}$/)
    expect(JSON.stringify(b)).not.toContain(h.dir)
  })

  it("health gives the token to a same-origin request only", async () => {
    const t = (await health({ "sec-fetch-site": "same-origin" })).token
    expect(t).toMatch(/^[0-9a-f]{32}$/)
    expect((await health({})).token).toBeUndefined() // curl, a script
    expect((await health({ "sec-fetch-site": "cross-site" })).token).toBeUndefined()
    expect((await health({ "sec-fetch-site": "same-site" })).token).toBeUndefined()
    expect((await health({ "sec-fetch-site": "none" })).token).toBeUndefined() // typed into the address bar
    expect((await health({ origin: `http://localhost:${h.port}` })).token).toBeUndefined()
    expect((await h.send("GET", "/__stavy/health", { headers: { "sec-fetch-site": "same-origin", host: "evil.com" } })).status).toBe(403)
  })
  it("a new server start has a new token", async () => {
    const other = await startPlugin()
    try {
      expect(await other.token()).not.toBe(await h.token())
    } finally {
      await other.close()
    }
  })
  const writes: [string, string, unknown][] = [
    ["POST", "/__stavy/rounds", { ops: [] }],
    ["POST", "/__stavy/tweak", { op: "undo" }],
    ["POST", "/__stavy/tweak", { op: "copy", file: "x", line: 1, col: 1, field: "children", rendered: "x" }],
    ["PATCH", "/__stavy/manifest", { path: ["title"], value: "x" }],
    ["PUT", "/__stavy/content/boards/a.json", {}],
    ["DELETE", "/__stavy/content/boards/a.json", undefined],
    ["POST", "/__stavy/visible", { keys: [] }],
    ["POST", "/__stavy/scan", { keys: ["x"] }],
  ]
  it.each(writes)("%s %s: refused without the token, or with a wrong one, even with the viewer's headers", async (method, path, body) => {
    const hdr = { ...same(), "content-type": "application/json" }
    const payload = body === undefined ? undefined : JSON.stringify(body)
    for (const extra of [{}, { "x-stavy-token": "" }, { "x-stavy-token": "0".repeat(32) }, { "x-stavy-token": (await h.token()).slice(0, 31) }]) {
      const r = await h.send(method, path, { headers: { ...hdr, ...extra }, body: payload })
      expect(r.status).toBe(403)
      expect(JSON.parse(r.text).code).toBe("token")
    }
    expect(existsSync(join(h.dir, "stavy-content/boards/a.json"))).toBe(false)
  })
  it("with the token the viewer's writes go through", async () => {
    expect((await h.viewer("PUT", "/__stavy/content/boards/a.json", {})).status).toBe(200)
    expect((await h.viewer("POST", "/__stavy/rounds", { ops: [] })).status).toBe(200)
    expect((await h.viewer("POST", "/__stavy/visible", { keys: [] })).status).toBe(200)
  })
  it("the token does not replace the guard: a cross-site request with the token is still refused", async () => {
    const t = await h.token()
    const r = await h.send("POST", "/__stavy/rounds", { headers: { "sec-fetch-site": "cross-site", origin: "http://evil.example", "content-type": "application/json", "x-stavy-token": t }, body: "{}" })
    expect(r.status).toBe(403)
  })
  it("writes: false is unchanged (read-only, no token handed out)", async () => {
    const ro = await startPlugin({ writes: false })
    try {
      const r = await ro.send("PUT", "/__stavy/content/a.json", { headers: { "sec-fetch-site": "same-origin", "content-type": "application/json", "x-stavy-token": "x" }, body: "{}" })
      expect(JSON.parse(r.text).code).toBe("read-only")
      expect(JSON.parse((await ro.send("GET", "/__stavy/health", { headers: { "sec-fetch-site": "same-origin" } })).text).token).toBeUndefined()
    } finally {
      await ro.close()
    }
  })
})

describe("N7: the tweak endpoint edits only app files the dev server compiled, at places it compiled", () => {
  const SRC = '<div className="gap-2">x</div>\n'
  const edit = { type: "class", remove: ["gap-2"], add: ["gap-4"] }
  /** what Vite's transform would see for this file: a jsxDEV call with its source position */
  const compile = (rel: string, line = 1, col = 1, imported = true) => {
    if (imported) h.imported(join(h.dir, rel))
    return h.transform(`import { jsxDEV } from "react/jsx-dev-runtime";\njsxDEV("div", {}, void 0, false, { fileName: ${JSON.stringify(join(h.dir, rel))}, lineNumber: ${line}, columnNumber: ${col} }, this)`, join(h.dir, rel))
  }
  const put = (rel: string, text = SRC) => {
    mkdirSync(join(h.dir, rel, ".."), { recursive: true })
    writeFileSync(join(h.dir, rel), text)
  }
  const tweak = (op: string, rel: string, line = 1, col = 1) => h.viewer("POST", "/__stavy/tweak", { op, file: join(h.dir, rel), line, col, edit })

  it.each(["tests/zz/x.test.tsx", "dist-zz/gen.tsx", ".stavy/zz/h.tsx", "vite.zz.config.tsx", "src/a.test.tsx", "src/a.spec.jsx", "test/b.tsx", "src/.hidden/c.tsx"])("refuses %s even when compiled", async (rel) => {
    put(rel)
    compile(rel)
    for (const op of ["plan", "apply"]) {
      const r = await tweak(op, rel)
      expect(r.json).toMatchObject({ ok: false, code: "path" })
      expect(r.json.before).toBeUndefined()
    }
    expect(readFileSync(join(h.dir, rel), "utf8")).toBe(SRC)
  })
  it("refuses an app file the dev server never compiled, and says nothing about its text", async () => {
    put("src/never.tsx")
    const r = await tweak("plan", "src/never.tsx")
    expect(r.json).toMatchObject({ ok: false, code: "path" })
    expect(JSON.stringify(r.json)).not.toContain("gap-2")
  })
  it("G3: refuses a file that was compiled because its URL was requested but that no module imports", async () => {
    put("src/zzdir/never-loaded.tsx")
    compile("src/zzdir/never-loaded.tsx", 1, 1, false)
    for (const op of ["plan", "apply"]) {
      const r = await tweak(op, "src/zzdir/never-loaded.tsx")
      expect(r.json, op).toMatchObject({ ok: false, code: "path" })
      expect(r.json.before).toBeUndefined()
    }
    expect(readFileSync(join(h.dir, "src/zzdir/never-loaded.tsx"), "utf8")).toBe(SRC)
    h.imported(join(h.dir, "src/zzdir/never-loaded.tsx"))
    expect((await tweak("plan", "src/zzdir/never-loaded.tsx")).json).toMatchObject({ ok: true })
  })
  it("G3: an entry the app's HTML loads with <script src> qualifies; a name only in a comment or another folder does not", async () => {
    put("src/main.tsx")
    put("src/other.tsx")
    writeFileSync(join(h.dir, "index.html"), '<html><body><script type="module" src="/src/main.tsx"></script></body></html>')
    compile("src/main.tsx", 1, 1, false)
    compile("src/other.tsx", 1, 1, false)
    expect((await tweak("plan", "src/main.tsx")).json).toMatchObject({ ok: true })
    expect((await tweak("plan", "src/other.tsx")).json).toMatchObject({ ok: false, code: "path" })
  })
  it("refuses a place in a compiled file that no element was compiled at (no read oracle)", async () => {
    put("src/app.tsx", 'const secret = "<b className=\\"k\\">"\n' + SRC)
    compile("src/app.tsx", 2, 1)
    const r = await tweak("plan", "src/app.tsx", 1, 16)
    expect(r.json).toMatchObject({ ok: false, code: "position" })
    expect(JSON.stringify(r.json)).not.toContain("secret")
  })
  it("plans and applies at a compiled place", async () => {
    put("src/app.tsx")
    compile("src/app.tsx")
    const p = await tweak("plan", "src/app.tsx")
    expect(p.json).toMatchObject({ ok: true, before: '<div className="gap-2">x</div>', after: '<div className="gap-4">x</div>' })
    expect((await tweak("apply", "src/app.tsx")).json).toMatchObject({ ok: true })
    expect(readFileSync(join(h.dir, "src/app.tsx"), "utf8")).toContain("gap-4")
  })
  it("a file compiled again keeps only its new places", async () => {
    put("src/app.tsx", "\n" + SRC)
    compile("src/app.tsx", 1, 1)
    compile("src/app.tsx", 2, 1)
    expect((await tweak("plan", "src/app.tsx", 1, 1)).json).toMatchObject({ ok: false, code: "position" })
    expect((await tweak("plan", "src/app.tsx", 2, 1)).json).toMatchObject({ ok: true })
  })
})

describe("N9: rounds are clean when written, and errors don't leak paths", () => {
  const roundsOnDisk = () => {
    const dir = join(h.dir, "stavy-content/rounds")
    return existsSync(dir) ? readdirSync(dir).filter((f: string) => f !== "index.json").map((f: string) => JSON.parse(readFileSync(join(dir, f), "utf8"))) : []
  }
  const op = (author: unknown) => ({ ops: [{ author, date: "2026-11-29", op: { op: "comment", comment: { id: "c1", body: "hi", page: "p" } } }] })
  it("cleans and caps the author before it is stored", async () => {
    expect((await h.viewer("POST", "/__stavy/rounds", op("\u001b[31mred‮" + "x".repeat(5000)))).status).toBe(200)
    const [r] = roundsOnDisk()
    expect(r.author).toMatch(/^redx+$/)
    expect(r.author.length).toBeLessThanOrEqual(60)
  })
  it("refuses an author that is not a string (no object stored)", async () => {
    const r = await h.viewer("POST", "/__stavy/rounds", op({ evil: "x".repeat(100) }))
    expect(r.status).toBe(400)
    expect(roundsOnDisk()).toEqual([])
  })
  it("an imported event's `at` must be a date", async () => {
    const round = { id: "2026-11-01-z", author: "z", date: "2026-11-01", comments: [{ id: "c9", body: "b" }], events: [{ id: "e1", thread: "c9", type: "reply", body: "r", at: { long: "x".repeat(1000) } }, { id: "e2", thread: "c9", type: "reply", body: "r", at: "2026-11-01T10:00:00Z" }] }
    expect((await h.viewer("POST", "/__stavy/rounds", { ops: [{ author: "z", op: { op: "import", round } }] })).status).toBe(200)
    const ev = roundsOnDisk().flatMap((r: any) => r.events)
    for (const e of ev) expect(typeof e.at === "string" && !Number.isNaN(Date.parse(e.at)) && e.at.length < 40).toBe(true)
    expect(ev.find((e: any) => e.id === "e2").at).toBe("2026-11-01T10:00:00Z")
  })
  it("an unexpected error answers a fixed message, without a path", async () => {
    writeFileSync(join(h.dir, "stavy-content/boards"), "a file where a folder is expected")
    const r = await h.viewer("PUT", "/__stavy/content/boards/a.json", {})
    expect(r.status).toBe(400)
    expect(r.text).not.toContain(h.dir)
    expect(r.text).not.toMatch(/ENOTDIR|EEXIST|\/private\/|\/var\//)
  })
})

describe("N13: GET /__stavy/rounds writes nothing", () => {
  const legacy = JSON.stringify({ comments: [{ id: "c1", author: "Dana", body: "old", createdAt: 1, page: "p" }] })
  it("a GET leaves an old comments.json where it is; a POST moves it", async () => {
    writeFileSync(join(h.dir, "stavy-content/comments.json"), legacy)
    const r = await h.send("GET", "/__stavy/rounds", { headers: { "sec-fetch-site": "cross-site" } })
    expect(r.status).toBe(200)
    expect(existsSync(join(h.dir, "stavy-content/comments.json"))).toBe(true)
    expect(existsSync(join(h.dir, "stavy-content/rounds"))).toBe(false)
    expect((await h.viewer("POST", "/__stavy/rounds", { ops: [] })).status).toBe(200)
    expect(existsSync(join(h.dir, "stavy-content/comments.json"))).toBe(false)
    expect(JSON.parse((await h.send("GET", "/__stavy/rounds")).text).rounds[0].comments[0].body).toBe("old")
  })
  it("the old file is moved when the dev server starts", async () => {
    const s = await startPlugin({}, "outside-public", {}, (c) => writeFileSync(join(c, "comments.json"), legacy))
    try {
      expect(existsSync(join(s.dir, "stavy-content/comments.json"))).toBe(false)
      expect(existsSync(join(s.dir, "stavy-content/rounds"))).toBe(true)
    } finally {
      await s.close()
    }
  })
})

describe("G7: the content writer's JSON check is not case-sensitive", () => {
  it("refuses a non-JSON body for x.JSON and x.Json", async () => {
    for (const name of ["x.JSON", "x.Json"]) {
      const r = await h.viewer("PUT", `/__stavy/content/boards/${name}`, "not json")
      expect(r.status, name).toBeGreaterThanOrEqual(400)
      expect(existsSync(join(h.dir, "stavy-content/boards", name))).toBe(false)
    }
  })
})

describe("decisions/ and changelog/ hold one file per entry", () => {
  it("the viewer can write an entry file there, and the listing names it (newest first)", async () => {
    const put = await h.viewer("PUT", "/__stavy/content/decisions/2026-10-17-x.md", "# X\n\n**Why:** y\n")
    expect(put.status).toBe(200)
    await h.viewer("PUT", "/__stavy/content/decisions/2026-10-18-a.md", "# A\n")
    await h.viewer("PUT", "/__stavy/content/changelog/2026-10-01-c.md", "# C\n")
    const r = await h.send("GET", "/stavy-content/entries.json")
    expect(r.status).toBe(200)
    expect(JSON.parse(r.text)).toEqual({ decisions: ["2026-10-18-a.md", "2026-10-17-x.md"], changelog: ["2026-10-01-c.md"], changes: [] })
    expect((await h.send("GET", "/stavy-content/entries.json", { headers: { host: "evil.com" } })).text).toBe("next")
  })
  it("the listing is empty, not an error, when there are no entry folders", async () => {
    expect(JSON.parse((await h.send("GET", "/stavy-content/entries.json")).text)).toEqual({ decisions: [], changelog: [], changes: [] })
  })
})
