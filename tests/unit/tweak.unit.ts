import { describe, expect, it } from "vitest"
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { editClasses, planTweak, readTag } from "../../scripts/lib/tweak.mjs"
import { createTweaker } from "../../scripts/lib/tweak-fs.mjs"
import { correctLines, decodeMappings, rewriteRuntimeImport } from "../../scripts/lib/source-map.mjs"

const src = [
  "export const A = () => (",
  '  <div className="flex gap-2 p-4" id="a">',
  '    <Button variant="outline" onClick={f} {...p}>x</Button>',
  '    <Button size={"sm"} className={cn("a", b)} />',
  "    <section className={`m-2 ${x}`} />",
  '    <ul className="gap-2 gap-2" />',
  "    <Card {...rest} />",
  "    <p>hi</p>",
  "  )",
].join("\n")

const at = (line: number, tag?: string) => ({ line, col: src.split("\n")[line - 1].indexOf("<") + 1, tag })
const cls = (remove: string[], add: string[]) => ({ type: "class" as const, remove, add })

describe("editClasses", () => {
  it("swaps a token in place and keeps the rest", () => {
    expect(editClasses("flex gap-2 p-4", ["gap-2"], ["gap-4"])).toEqual({ ok: true, value: "flex gap-4 p-4" })
  })
  it("adds at the end when none of the group is there", () => {
    expect(editClasses("flex", ["gap-2"], ["gap-4"])).toEqual({ ok: true, value: "flex gap-4" })
  })
  it("removes a token when nothing is added", () => {
    expect(editClasses("flex gap-2 p-4", ["gap-2"], [])).toEqual({ ok: true, value: "flex p-4" })
  })
  it("refuses a token that appears twice", () => {
    expect(editClasses("gap-2 x gap-2", ["gap-2"], ["gap-4"])).toMatchObject({ ok: false, code: "ambiguous" })
  })
  it("doesn't match inside a longer class", () => {
    expect(editClasses("gap-20 p-4", ["gap-2"], ["gap-4"])).toEqual({ ok: true, value: "gap-20 p-4 gap-4" })
  })
})

describe("planTweak", () => {
  it("rewrites a literal class string, one line only", () => {
    const r: any = planTweak(src, at(2, "div"), cls(["gap-2"], ["gap-4"]))
    expect(r.ok).toBe(true)
    expect(r.text.split("\n").filter((l: string, i: number) => l !== src.split("\n")[i])).toEqual(['  <div className="flex gap-4 p-4" id="a">'])
    expect(r.line).toBe(2)
  })
  it("rewrites a literal prop, even with a spread after it, when it matches what was rendered", () => {
    const r: any = planTweak(src, at(3), { type: "prop", name: "variant", from: "outline", to: "ghost" })
    expect(r.ok).toBe(true)
    expect(r.after).toContain('variant="ghost"')
  })
  it("rewrites a prop written as {\"…\"}", () => {
    const r: any = planTweak(src, at(4), { type: "prop", name: "size", from: "sm", to: "lg" })
    expect(r.text).toContain('size={"lg"}')
  })
  it("refuses a rendered value that differs from the code", () => {
    expect(planTweak(src, at(3), { type: "prop", name: "variant", from: "ghost", to: "link" })).toMatchObject({ ok: false, code: "mismatch" })
  })
  it("refuses a computed className", () => {
    expect(planTweak(src, at(4), cls(["a"], ["b"]))).toMatchObject({ ok: false, code: "computed" })
    expect(planTweak(src, at(5), cls(["m-2"], ["m-4"]))).toMatchObject({ ok: false, code: "computed" })
  })
  it("refuses a duplicated token", () => {
    expect(planTweak(src, at(6), cls(["gap-2"], ["gap-4"]))).toMatchObject({ ok: false, code: "ambiguous" })
  })
  it("adds an unset prop, but not past a spread that might set it", () => {
    expect(planTweak(src, at(8), { type: "prop", name: "variant", from: null, to: "ghost" })).toMatchObject({ ok: true })
    expect(planTweak(src, at(7), { type: "prop", name: "variant", from: null, to: "ghost" })).toMatchObject({ ok: false, code: "computed" })
  })
  it("refuses when the position is not a tag, or the tag is not the expected one", () => {
    expect(planTweak(src, { line: 2, col: 1 }, cls(["a"], ["b"]))).toMatchObject({ ok: false, code: "position" })
    expect(planTweak(src, at(2, "span"), cls(["gap-2"], ["gap-4"]))).toMatchObject({ ok: false, code: "position" })
    expect(planTweak(src, { line: 99, col: 1 }, cls(["a"], ["b"]))).toMatchObject({ ok: false, code: "position" })
  })
  it("refuses a no-op", () => {
    expect(planTweak(src, at(2), cls(["gap-9"], ["gap-2"]))).toMatchObject({ ok: false, code: "nothing" })
  })
  it("reads a tag with braces and strings containing > and quotes", () => {
    const t = readTag('<A x={a > b ? "}" : \'>\'} y="a>b" />', 0) as any
    expect(t.attrs.map((a: any) => a.name)).toEqual(["x", "y"])
    expect(t.end).toBe(33)
  })
})

describe("tweak on disk", () => {
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), "stavy-tweak-"))
    mkdirSync(join(root, "src"))
    mkdirSync(join(root, "node_modules/x"), { recursive: true })
    writeFileSync(join(root, "src/a.tsx"), src)
    writeFileSync(join(root, "src/a.css"), "x")
    writeFileSync(join(root, "node_modules/x/k.tsx"), src)
    return root
  }
  const req = (file: string) => ({ file, ...at(2, "div"), edit: cls(["gap-2"], ["gap-4"]) })
  /** what the source-map plugin records when the dev server compiles src/a.tsx */
  const compiled = (root: string) => new Map([[realpathSync(join(root, "src/a.tsx")), new Set([`${at(2).line}:${at(2).col}`])]])

  it("plans without writing, applies, and undoes", () => {
    const root = setup()
    const t = createTweaker(root, { places: compiled(root), inGraph: () => true })
    const file = join(root, "src/a.tsx")
    expect(t.run(req(file), true)).toMatchObject({ ok: true, file: "src/a.tsx" })
    expect(readFileSync(file, "utf8")).toBe(src)
    expect(t.run(req(file), false)).toMatchObject({ ok: true, canUndo: true })
    expect(readFileSync(file, "utf8")).toContain("gap-4")
    expect(t.undo()).toMatchObject({ ok: true })
    expect(readFileSync(file, "utf8")).toBe(src)
    expect(t.undo()).toMatchObject({ ok: false })
  })
  it("won't undo over an edit made since", () => {
    const root = setup()
    const t = createTweaker(root, { places: compiled(root), inGraph: () => true })
    const file = join(root, "src/a.tsx")
    t.run(req(file), false)
    writeFileSync(file, readFileSync(file, "utf8") + "\n// mine")
    expect(t.undo()).toMatchObject({ ok: false, code: "changed" })
  })
  it("refuses paths outside the project, in node_modules, through symlinks, and other file types", () => {
    const root = setup()
    const outside = mkdtempSync(join(tmpdir(), "stavy-out-"))
    writeFileSync(join(outside, "o.tsx"), src)
    symlinkSync(join(outside, "o.tsx"), join(root, "src/link.tsx"))
    const t = createTweaker(root)
    for (const f of [join(outside, "o.tsx"), join(root, "node_modules/x/k.tsx"), join(root, "src/link.tsx"), join(root, "src/a.css"), join(root, "../etc/passwd"), join(root, "src/none.tsx")])
      expect(t.run(req(f), false), f).toMatchObject({ ok: false, code: "path" })
    expect(readFileSync(join(outside, "o.tsx"), "utf8")).toBe(src)
  })
})

describe("source positions in the dev build", () => {
  it("swaps only the dev runtime import", () => {
    expect(rewriteRuntimeImport('import { jsxDEV } from "react/jsx-dev-runtime";')).toContain("virtual:stavy-jsx-dev-runtime")
    expect(rewriteRuntimeImport('import { jsx } from "react/jsx-runtime";')).toBeNull()
  })
  it("decodes mappings (offsets are relative to the previous segment)", () => {
    expect(decodeMappings("AAEI;GACI")).toEqual([[[0, 2, 4]], [[3, 3, 8]]])
  })
  it("takes off the shift a refresh wrapper adds", () => {
    // generated line 1 holds the call; its source map says original line 4 (0-based 3), col 2; jsxDEV was told line 23
    const code = 'x\n  /* @__PURE__ */ jsxDEV("div", {}, void 0, false, {\n  fileName: "/a.tsx",\n  lineNumber: 23,\n  columnNumber: 3\n}, this)'
    // segment at genCol 2 (C), src 0, srcLine +3 (G), srcCol +2 (E)
    const out = correctLines(code, ";CAGE")
    expect(out).toContain("lineNumber: 4,")
  })
})

import { compileTweak, DEFAULT_GROUPS } from "../../src/stavy/inspect/tweak"
describe("tweak config", () => {
  it("offers Tailwind's classes only when the workspace gives no groups", () => {
    expect(compileTweak(undefined).groups).toBe(DEFAULT_GROUPS)
    expect(compileTweak({ variants: [{ component: "AcButton", prop: "variant", options: ["a", "b"] }] }).groups).toBe(DEFAULT_GROUPS)
    expect(compileTweak({ groups: [] }).groups).toEqual([])
  })
  it("takes the workspace's own scale and ignores malformed entries", () => {
    const c = compileTweak({ groups: [{ id: "gap", label: "Gap", classes: ["g1", "g2"] }, { id: "x", label: "X", classes: ["only"] }], sharedPaths: ["./src/kit"] })
    expect(c.groups.map((g) => g.id)).toEqual(["gap"])
    expect(c.sharedPaths).toEqual(["src/kit/"])
  })
})
