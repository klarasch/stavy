// Copy editing over real HTTP: the same guard, token and file rules as the class/prop tweak, plus the catalog's own.
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { startPlugin, type Harness } from "./fixtures/plugin-harness"

let h: Harness
beforeEach(async () => {
  ;(globalThis as any).__unhandled = false
  h = await startPlugin()
})
afterEach(async () => {
  await h.close()
})

const CAT = '{\n  "en-US": { "jobs.download": "Download", "x.vars": "Hi {n}" },\n  "de-DE": { "jobs.download": "Herunterladen" }\n}\n'
const SRC = '<div>\n<button>Save</button>\n<button>{t("jobs.download")}</button>\n<p>{label}</p>\n</div>\n'
const put = (rel: string, text: string) => {
  mkdirSync(dirname(join(h.dir, rel)), { recursive: true })
  writeFileSync(join(h.dir, rel), text)
}
const read = (rel: string) => readFileSync(join(h.dir, rel), "utf8")
/** what Vite's transform would see: one jsxDEV call per element, with its source position */
const compile = (rel: string, places: [number, number][], imported = true) => {
  if (imported) h.imported(join(h.dir, rel))
  const calls = places.map(([l, c]) => `jsxDEV("div", {}, void 0, false, { fileName: ${JSON.stringify(join(h.dir, rel))}, lineNumber: ${l}, columnNumber: ${c} }, this)`).join(";\n")
  return h.transform(`import { jsxDEV } from "react/jsx-dev-runtime";\n${calls}`, join(h.dir, rel))
}
const setup = (strings = "/strings.json", catalogRel = "strings.json") => {
  writeFileSync(join(h.dir, "stavy.json"), JSON.stringify({ pages: [], strings }))
  put(catalogRel, CAT)
  put("src/app.tsx", SRC)
  compile("src/app.tsx", [[1, 1], [2, 1], [3, 1], [4, 1]])
}
const file = () => join(h.dir, "src/app.tsx")
const post = (body: Record<string, unknown>) => h.viewer("POST", "/__stavy/tweak", { file: file(), ...body })
const T = { op: "apply", line: 2, col: 1, tag: "button", edit: { type: "text", field: "children", from: "Save", to: "Keep" } }
const K = { op: "apply", line: 3, col: 1, tag: "button", edit: { type: "catalog", field: "children", key: "jobs.download", locale: "en-US", from: "Download", to: "Get" } }

describe("copy: classify", () => {
  it("says literal, catalog and data, with the catalog's file", async () => {
    setup()
    const q = (line: number, rendered: string, extra = {}) => post({ op: "copy", line, col: 1, field: "children", rendered, ...extra }).then((r) => r.json)
    expect(await q(2, "Save")).toMatchObject({ ok: true, kind: "literal", text: "Save" })
    expect(await q(3, "Download", { locale: "en-US" })).toMatchObject({ ok: true, kind: "catalog", key: "jobs.download", locale: "en-US", file: "strings.json" })
    expect(await q(4, "Hello")).toMatchObject({ ok: true, kind: "data", reason: expect.stringMatching(/variable/) })
  })
  it("answers with the reason and no source lines", async () => {
    setup()
    const r = await post({ op: "copy", line: 4, col: 1, field: "children", rendered: "x" })
    expect(JSON.stringify(r.json)).not.toContain("{label}")
  })
  it("refuses a place no element was compiled at, a file never compiled, a bad field", async () => {
    setup()
    put("src/never.tsx", SRC)
    expect((await post({ op: "copy", line: 2, col: 5, field: "children", rendered: "Save" })).json).toMatchObject({ ok: false, code: "position" })
    expect((await h.viewer("POST", "/__stavy/tweak", { op: "copy", file: join(h.dir, "src/never.tsx"), line: 2, col: 1, field: "children", rendered: "Save" })).json).toMatchObject({ ok: false, code: "path" })
    expect((await post({ op: "copy", line: 2, col: 1, field: "href", rendered: "Save" })).json).toMatchObject({ ok: false })
    expect((await post({ op: "copy", line: 2, col: 1, field: "children", rendered: 5 })).json).toMatchObject({ ok: false })
  })
})

describe("copy: writing the text written in the code", () => {
  it("plan changes nothing; apply writes one node; undo restores the file byte for byte", async () => {
    setup()
    const p = await post({ ...T, op: "plan" })
    expect(p.json).toMatchObject({ ok: true, before: "<button>Save</button>", after: "<button>Keep</button>" })
    expect(read("src/app.tsx")).toBe(SRC)
    const a = await post(T)
    expect(a.json).toMatchObject({ ok: true, canUndo: true })
    expect(read("src/app.tsx")).toBe(SRC.replace("Save", "Keep"))
    expect((await h.viewer("POST", "/__stavy/tweak", { op: "undo" })).json).toMatchObject({ ok: true })
    expect(read("src/app.tsx")).toBe(SRC)
  })
  it("refuses computed text, a catalog call, hostile text; the file stays as it was", async () => {
    setup()
    expect((await post({ ...T, line: 4, tag: "p", edit: { ...T.edit, from: "x", to: "y" } })).json).toMatchObject({ ok: false, code: "computed" })
    expect((await post({ ...T, line: 3, edit: { ...T.edit, from: "Download", to: "y" } })).json).toMatchObject({ ok: false, code: "catalog" })
    for (const to of ["{x}", "<b>", "a\nb", "x".repeat(301)]) expect((await post({ ...T, edit: { ...T.edit, to } })).json).toMatchObject({ ok: false, code: "unsupported" })
    expect(read("src/app.tsx")).toBe(SRC)
  })
  it("the same file rules as the class tweak: not a test file, not an unimported file, not another place", async () => {
    setup()
    for (const rel of ["tests/zz/x.test.tsx", ".stavy/zz/h.tsx", "src/a.spec.tsx", "dist-zz/g.tsx"]) {
      put(rel, SRC)
      compile(rel, [[2, 1]])
      expect((await h.viewer("POST", "/__stavy/tweak", { ...T, file: join(h.dir, rel) })).json, rel).toMatchObject({ ok: false, code: "path" })
      expect(read(rel)).toBe(SRC)
    }
    put("src/loose.tsx", SRC)
    compile("src/loose.tsx", [[2, 1]], false)
    expect((await h.viewer("POST", "/__stavy/tweak", { ...T, file: join(h.dir, "src/loose.tsx") })).json).toMatchObject({ ok: false, code: "path" })
    expect((await post({ ...T, col: 3 })).json).toMatchObject({ ok: false, code: "position" })
  })
  it("no token, a wrong token, a cross-site request: refused, nothing written", async () => {
    setup()
    const hdr = { "content-type": "application/json" }
    const body = JSON.stringify({ file: file(), ...T })
    const same = { "sec-fetch-site": "same-origin", origin: `http://localhost:${h.port}` }
    for (const op of ["copy", "plan", "apply"]) {
      const b = JSON.stringify({ file: file(), ...T, op })
      for (const extra of [{}, { "x-stavy-token": "0".repeat(32) }]) expect((await h.send("POST", "/__stavy/tweak", { headers: { ...hdr, ...same, ...extra }, body: b })).status).toBe(403)
    }
    const t = await h.token()
    expect((await h.send("POST", "/__stavy/tweak", { headers: { ...hdr, "sec-fetch-site": "cross-site", origin: "http://evil.example", "x-stavy-token": t }, body })).status).toBe(403)
    expect((await h.send("POST", "/__stavy/tweak", { headers: { ...hdr, ...same, "x-stavy-token": t, host: "evil.com" }, body })).status).toBe(403)
    expect(read("src/app.tsx")).toBe(SRC)
  })
})

describe("copy: writing a catalog entry", () => {
  it("plan, apply and undo, one locale, format kept", async () => {
    setup()
    expect((await post({ ...K, op: "plan" })).json).toMatchObject({ ok: true, file: "strings.json", locale: "en-US", key: "jobs.download" })
    expect(read("strings.json")).toBe(CAT)
    expect((await post(K)).json).toMatchObject({ ok: true, canUndo: true, locale: "en-US" })
    expect(read("strings.json")).toBe(CAT.replace('"Download"', '"Get"'))
    expect(read("src/app.tsx")).toBe(SRC)
    expect((await h.viewer("POST", "/__stavy/tweak", { op: "undo" })).json).toMatchObject({ ok: true })
    expect(read("strings.json")).toBe(CAT)
  })
  it("the locale on screen is the one written", async () => {
    setup()
    const r = await post({ ...K, edit: { ...K.edit, locale: "de-DE", from: "Herunterladen", to: "Laden" } })
    expect(r.json).toMatchObject({ ok: true, locale: "de-DE" })
    expect(read("strings.json")).toBe(CAT.replace("Herunterladen", "Laden"))
  })
  it("also when the manifest's strings path is under public/", async () => {
    setup("/strings.json", "public/strings.json")
    expect((await post(K)).json).toMatchObject({ ok: true, file: "public/strings.json" })
  })
  it("only through an element that shows that entry: not another key, not a literal, not computed", async () => {
    setup()
    const bad = [
      { ...K, line: 2, edit: { ...K.edit, from: "Save" } }, // a literal button
      { ...K, line: 4, tag: "p", edit: { ...K.edit, from: "x" } }, // computed
      { ...K, edit: { ...K.edit, key: "x.vars", from: "Hi {n}" } }, // the element calls another key
      { ...K, edit: { ...K.edit, from: "Other" } },
      { ...K, edit: { ...K.edit, to: "{x}" } },
      { ...K, edit: { ...K.edit, key: "__proto__" } },
      { ...K, edit: { ...K.edit, locale: "fr-FR" } },
    ]
    for (const b of bad) expect((await post(b)).json, JSON.stringify(b.edit)).toMatchObject({ ok: false })
    expect(read("strings.json")).toBe(CAT)
  })
  it("no catalog in the manifest, one outside the project, one that is not .json, a symlink out: refused", async () => {
    setup("/nope.json")
    expect((await post(K)).json).toMatchObject({ ok: false })
    setup("/../outside.json")
    expect((await post(K)).json).toMatchObject({ ok: false })
    setup("https://evil.example/strings.json")
    expect((await post(K)).json).toMatchObject({ ok: false })
    setup("/strings.txt", "strings.txt")
    expect((await post(K)).json).toMatchObject({ ok: false })
    setup("/link.json")
    const outside = join(h.dir, "..", `outside-${process.pid}.json`)
    writeFileSync(outside, CAT)
    symlinkSync(outside, join(h.dir, "link.json"))
    expect((await post(K)).json).toMatchObject({ ok: false })
    expect(readFileSync(outside, "utf8")).toBe(CAT)
  })
  it("no token: refused", async () => {
    setup()
    const r = await h.send("POST", "/__stavy/tweak", { headers: { "sec-fetch-site": "same-origin", origin: `http://localhost:${h.port}`, "content-type": "application/json" }, body: JSON.stringify({ file: file(), ...K }) })
    expect(r.status).toBe(403)
    expect(read("strings.json")).toBe(CAT)
  })
})
