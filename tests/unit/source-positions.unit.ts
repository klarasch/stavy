// Where the dev build says each element was written, across the compilers Vite
// has shipped. The fixtures in fixtures/jsx-dev/ are the exact code a
// post-enforced plugin is given for one small .tsx file (App.tsx.txt), captured
// from real installs (vite.createServer + transformRequest, HMR on), with the
// project's absolute path replaced by __ROOT__. So these tests need none of
// those Vite versions installed.
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, win32 } from "node:path"
// @ts-expect-error plain ES module shipped to adopters as-is
import { correctLines, readPositions, sourceFileFor, sourcePositions, describeProblem } from "../../scripts/lib/source-map.mjs"
import { startPlugin, type Harness } from "./fixtures/plugin-harness"

const DIR = join(__dirname, "fixtures/jsx-dev")
const APP = readFileSync(join(DIR, "App.tsx.txt"), "utf8")
const fixtures = readdirSync(DIR)
  .filter((f) => f.endsWith(".json"))
  .map((f) => ({ name: f, ...(JSON.parse(readFileSync(join(DIR, f), "utf8")) as { vite: string; pluginReact: string; react: string; code: string; mappings: string }) }))
/** main, button, Card, section: the four `<` in App.tsx.txt */
const EXPECTED = ["6:5", "7:7", "10:7", "16:10"]

const project = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "stavy-pos-")))
  mkdirSync(join(root, "src"))
  writeFileSync(join(root, "src/App.tsx"), APP)
  return { root, self: join(root, "src/App.tsx") }
}
const sorted = (s: Set<string> | undefined) => [...(s ?? [])].sort()

describe("every captured build", () => {
  it("has fixtures from Vite 5, 6 and 8, React 18 and 19", () => {
    const majors = new Set(fixtures.map((f) => f.vite.split(".")[0]))
    for (const m of ["5", "6", "8"]) expect(majors).toContain(m)
    expect(new Set(fixtures.map((f) => f.react.split(".")[0]))).toEqual(new Set(["18", "19"]))
  })
  for (const f of fixtures) {
    it(`${f.name} (Vite ${f.vite}, plugin-react ${f.pluginReact}, React ${f.react}): every element, at the right line and column`, () => {
      const { root, self } = project()
      const code = correctLines(f.code.replaceAll("__ROOT__", root), f.mappings)
      const read = readPositions(code)
      expect(read.unknown).toEqual([])
      const [[file, places]] = [...read.files]
      expect(sourceFileFor(file, { root, self })).toBe(self)
      expect(sorted(places)).toEqual([...EXPECTED].sort())
      // each place is the `<` of an element in the file on disk
      const lines = APP.split("\n")
      for (const p of places) {
        const [l, c] = p.split(":").map(Number)
        expect(lines[l - 1][c - 1], p).toBe("<")
      }
    })
  }
})

describe("shapes", () => {
  const call = (fileExpr: string, line = 7, col = 7) => `jsxDEV("b", {}, void 0, false, {\n\tfileName: ${fileExpr},\n\tlineNumber: ${line},\n\tcolumnNumber: ${col}\n}, this)`
  it("a literal, on one line or several", () => {
    expect(sorted(sourcePositions(`jsxDEV("b", {}, void 0, false, { fileName: "/p/a.tsx", lineNumber: 1, columnNumber: 2 }, this)`).get("/p/a.tsx"))).toEqual(["1:2"])
    expect(sorted(sourcePositions(call('"/p/a.tsx"')).get("/p/a.tsx"))).toEqual(["7:7"])
  })
  it.each(["var", "let", "const"])("a variable from the module's own `%s x = \"…\"`", (kw) => {
    const code = `import { jsxDEV as _jsxDEV } from "react/jsx-dev-runtime";\n${kw} _jsxFileName = "/p/a.tsx";\n${call("_jsxFileName")}`
    expect(readPositions(code).unknown).toEqual([])
    expect(sorted(sourcePositions(code).get("/p/a.tsx"))).toEqual(["7:7"])
  })
  it("Babel's form (also a `var _jsxFileName`) and an escaped path", () => {
    const code = `var _jsxFileName = "/p/it\\"s.tsx";\n${call("_jsxFileName", 3, 4)}`
    expect(sorted(sourcePositions(code).get('/p/it"s.tsx'))).toEqual(["3:4"])
  })
  it("a root-relative path and a project-relative one resolve inside the project", () => {
    const { root, self } = project()
    expect(sourceFileFor("src/App.tsx", { root, self })).toBe(self)
    expect(sourceFileFor("/src/App.tsx", { root, self })).toBe(self)
  })
  it("Windows separators", () => {
    const code = `var _jsxFileName = "C:\\\\work\\\\app\\\\src\\\\App.tsx";\n${call("_jsxFileName")}`
    const [[file]] = [...sourcePositions(code)]
    expect(file).toBe("C:\\work\\app\\src\\App.tsx")
    const real = (f: string) => f
    expect(sourceFileFor(file, { root: "C:\\work\\app", self: "C:\\work\\app\\src\\App.tsx", path: win32, real })).toBe("C:\\work\\app\\src\\App.tsx")
    expect(sourceFileFor("C:/work/app/src/App.tsx", { root: "C:\\work\\app", self: "C:\\work\\app\\src\\App.tsx", path: win32, real })).toBe("C:\\work\\app\\src\\App.tsx")
    expect(sourceFileFor("C:\\work\\other\\App.tsx", { root: "C:\\work\\app", self: "C:\\work\\other\\App.tsx", path: win32, real })).toBeNull()
  })
})

describe("hostile or unreadable fileName in compiled output", () => {
  const call = (fileExpr: string) => `jsxDEV("b", {}, void 0, false, { fileName: ${fileExpr}, lineNumber: 1, columnNumber: 1 }, this)`
  it("a path outside the project, through .., or another file is never the module's", () => {
    const { root, self } = project()
    for (const f of ["/etc/passwd", join(root, "../x/App.tsx"), join(root, "src/../../App.tsx"), "../src/App.tsx", join(root, "src/Other.tsx"), "", "\u0000"])
      expect(sourceFileFor(f, { root, self }), f).toBeNull()
  })
  it.each([
    ["assigned from a call", 'var _jsxFileName = foo();'],
    ["assigned from import.meta", "var _jsxFileName = import.meta.url;"],
    ["assigned from a concatenation", 'var _jsxFileName = "/p/" + x;'],
    ["a template literal", "var _jsxFileName = `/p/a.tsx`;"],
    ["declared twice", 'var _jsxFileName = "/p/a.tsx";\nvar _jsxFileName = "/etc/x.tsx";'],
    ["reassigned later", 'var _jsxFileName = "/p/a.tsx";\n_jsxFileName = "/etc/x.tsx";'],
    ["never declared", ""],
  ])("a variable %s is not read, and is reported", (_why, decl) => {
    const r = readPositions(`${decl}\n${call("_jsxFileName")}`)
    expect([...r.files.keys()]).toEqual([])
    expect(r.unknown.length).toBe(1)
    expect(r.unknown[0]).toContain("_jsxFileName")
  })
  it("an expression it does not know is reported, not guessed", () => {
    const r = readPositions(call("getName()"))
    expect(r.files.size).toBe(0)
    expect(r.unknown).toEqual(["fileName: getName()"])
  })
  it("the report is short and printable", () => {
    const r = readPositions(call('x["\\u0007' + "a".repeat(200) + '"]'))
    expect(r.unknown[0].length).toBeLessThanOrEqual(60)
    expect(r.unknown[0]).toMatch(/^[\x20-\x7e]*$/)
  })
  it("names the tools in plain words", () => {
    expect(describeProblem({ vite: "8.3.4", pluginReact: "6.1.2" }, "fileName: getName()")).toBe(
      'Stavy could not read source positions from this build: Vite 8.3.4 / plugin-react 6.1.2 produces a form it does not know (fileName: getName()); Apply is off, "Suggest change" still works'
    )
    expect(describeProblem({}, null)).toContain("Vite (version unknown) / plugin-react (version unknown)")
  })
})

describe("through the dev server", () => {
  let h: Harness
  beforeEach(async () => {
    h = await startPlugin()
    mkdirSync(join(h.dir, "src"))
    writeFileSync(join(h.dir, "src/App.tsx"), APP)
    h.imported(join(h.dir, "src/App.tsx"))
  })
  afterEach(() => h.close())
  const plan = (line: number, col: number, tag = "button") =>
    h.viewer("POST", "/__stavy/tweak", { op: "plan", file: join(h.dir, "src/App.tsx"), line, col, tag, edit: { type: "class", remove: ["btn"], add: ["btn-lg"] } })

  for (const f of fixtures) {
    it(`${f.name}: plan works for the button at 7:7`, async () => {
      h.transform(f.code.replaceAll("__ROOT__", h.dir), join(h.dir, "src/App.tsx"), f.mappings)
      const r = await plan(7, 7)
      expect(r.json).toMatchObject({ ok: true, file: "src/App.tsx", line: 7 })
      expect(r.json.after).toContain("btn-lg")
    })
  }
  it("a module whose positions point at another file records nothing there", async () => {
    mkdirSync(join(h.dir, "src/b"))
    writeFileSync(join(h.dir, "src/b/Other.tsx"), APP)
    h.imported(join(h.dir, "src/b/Other.tsx"))
    h.transform(`import { jsxDEV } from "react/jsx-dev-runtime";\njsxDEV("b", {}, void 0, false, { fileName: ${JSON.stringify(join(h.dir, "src/b/Other.tsx"))}, lineNumber: 7, columnNumber: 7 }, this)`, join(h.dir, "src/App.tsx"))
    const r = await h.viewer("POST", "/__stavy/tweak", { op: "plan", file: join(h.dir, "src/b/Other.tsx"), line: 7, col: 7, tag: "button", edit: { type: "class", remove: ["btn"], add: ["btn-lg"] } })
    expect(r.json.ok).toBe(false)
  })
  it("a form it cannot read: the refusal says so in plain words, and health reports it", async () => {
    h.transform(`import { jsxDEV } from "react/jsx-dev-runtime";\njsxDEV("button", {}, void 0, false, { fileName: getName(), lineNumber: 7, columnNumber: 7 }, this)`, join(h.dir, "src/App.tsx"))
    const r = await plan(7, 7)
    expect(r.json).toMatchObject({ ok: false, code: "build" })
    expect(r.json.reason).toContain("Stavy could not read source positions from this build")
    expect(r.json.reason).toContain("(fileName: getName())")
    expect(r.json.reason).toContain('"Suggest change" still works')
    const health = JSON.parse((await h.send("GET", "/__stavy/health")).text)
    expect(health.tweak).toMatchObject({ modules: 1, readable: 0 })
    expect(health.tweak.problem).toContain("could not read source positions")
    expect(health.tweak.problem).not.toContain(h.dir)
  })
  it("dev runtime calls with no source at all are reported too", async () => {
    h.transform(`import { jsxDEV } from "react/jsx-dev-runtime";\njsxDEV("button", {}, void 0, false, void 0, this)`, join(h.dir, "src/App.tsx"))
    const r = await plan(7, 7)
    expect(r.json).toMatchObject({ ok: false, code: "build" })
    expect(r.json.reason).toContain("no source position")
  })
  it("a module that only mentions the dev runtime (Vite's prebundled copy of it) is not counted", async () => {
    mkdirSync(join(h.dir, "src/deps"))
    h.transform(`// react/jsx-dev-runtime\nexport function jsxDEV(type, config) { return jsxDEVImpl(type, config) }`, join(h.dir, "src/deps/react_jsx-dev-runtime.js"))
    const health = JSON.parse((await h.send("GET", "/__stavy/health")).text)
    expect(health.tweak).toMatchObject({ modules: 0, problem: null })
  })
  it("health says all is well once a module was read", async () => {
    h.transform(fixtures.find((f) => f.vite.startsWith("8"))!.code.replaceAll("__ROOT__", h.dir), join(h.dir, "src/App.tsx"))
    const health = JSON.parse((await h.send("GET", "/__stavy/health")).text)
    expect(health.tweak).toMatchObject({ modules: 1, readable: 1, problem: null })
  })
})

// @ts-expect-error plain ES module shipped to adopters as-is
import { tweakCheck } from "../../scripts/validate.mjs"
describe("stavy:validate --tweak-check", () => {
  const answer = (body: unknown) => async () => ({ json: async () => body }) as any
  it("ok when positions were read", async () => {
    const r = await tweakCheck("http://x/", answer({ tweak: { modules: 3, readable: 3, problem: null, vite: "8.3.4", pluginReact: "6.1.2" } }))
    expect(r.ok).toBe(true)
    expect(r.lines[0]).toContain("3 of 3")
    expect(r.lines[0]).toContain("Vite 8.3.4 / plugin-react 6.1.2")
  })
  it("fails with the server's plain-words problem", async () => {
    const r = await tweakCheck("http://x", answer({ tweak: { modules: 1, readable: 0, problem: describeProblem({ vite: "9.0.0", pluginReact: "7.0.0" }, "fileName: x()") } }))
    expect(r.ok).toBe(false)
    expect(r.lines[0]).toContain("Vite 9.0.0 / plugin-react 7.0.0 produces a form it does not know")
  })
  it("says so when nothing was compiled, the server is old, or nothing answers", async () => {
    expect((await tweakCheck("http://x", answer({ tweak: { modules: 0, readable: 0, problem: null } }))).lines[0]).toContain("not checked yet")
    expect((await tweakCheck("http://x", answer({ ok: true }))).lines[0]).toContain("reports no tweak status")
    const r = await tweakCheck("http://x", async () => { throw new Error("refused") })
    expect(r).toMatchObject({ ok: false })
    expect(r.lines[0]).toContain("no Stavy dev server answered at http://x")
  })
})
