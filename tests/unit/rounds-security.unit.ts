import { describe, it, expect } from "vitest"
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { applyOps, roundFile } from "../../scripts/lib/rounds-fs.mjs"

const comment = { id: "c1", body: "hi", page: "home", x: 1, y: 2 }

describe("rounds: nothing is written outside rounds/", () => {
  it("a traversal date writes nothing outside rounds/", () => {
    const root = mkdtempSync(join(tmpdir(), "stavy-rt-"))
    const content = join(root, "a", "b", "stavy-content")
    mkdirSync(content, { recursive: true })
    const { written } = applyOps(content, [{ author: "x", date: "../../../pwned", op: { op: "comment", comment } }])
    expect(written).toHaveLength(1)
    expect(written[0]).toMatch(/^\d{4}-\d{2}-\d{2}-x$/)
    expect(existsSync(join(root, "pwned-x.json"))).toBe(false)
    expect(existsSync(join(root, "a", "pwned-x.json"))).toBe(false)
    expect(readdirSync(root)).toEqual(["a"])
    expect(readdirSync(join(content, "rounds")).every((f) => !f.includes(".."))).toBe(true)
  })
  it("takes a plain date as it is", () => {
    const content = mkdtempSync(join(tmpdir(), "stavy-rt-"))
    expect(applyOps(content, [{ author: "x", date: "2026-01-02", op: { op: "comment", comment } }]).written).toEqual(["2026-01-02-x"])
  })
  it("refuses ids a round file can not have", () => {
    for (const id of ["../x", "a/b", "index", ".hidden", "a..b", "", "x\\y"]) expect(() => roundFile("/tmp/r", id)).toThrow()
    expect(roundFile("/tmp/r", "2026-01-02-x")).toMatch(/2026-01-02-x\.json$/)
  })
})

// @ts-expect-error plain ES modules shipped to adopters as-is
import { applyOp, asRound, cleanText, LIMITS } from "../../scripts/lib/rounds.mjs"

const ESC = String.fromCharCode(27)
const good = { id: "c1", body: "hello", createdAt: "2026-11-14T10:00:00.000Z", author: "Dana", page: "home", x: 1, y: 2 }
const round = (extra: Record<string, unknown> = {}, comment: Record<string, unknown> = {}) => ({ id: "2026-11-14-dana", author: "Dana", date: "2026-11-14", comments: [{ ...good, ...comment }], events: [], ...extra })

describe("rounds: text is cleaned", () => {
  it("strips ANSI, control, zero-width and bidi characters", () => {
    expect(cleanText(`a${ESC}[31mred${ESC}[0m b​c‮evil⁦x\u0000y\u0007z`, 100)).toBe("ared bcevilxyz")
    expect(cleanText(`${ESC}]0;title\u0007after`, 100)).toBe("after")
    expect(cleanText("a\nb\tc", 100)).toBe("a b c")
    expect(cleanText("a\r\nb\u0000", 100, true)).toBe("a\nb")
    expect(cleanText("x".repeat(50), 10)).toBe("x".repeat(10))
  })
  it("applies to body, author and snippet of an imported round", () => {
    const r = asRound(round({ author: `Da${ESC}[1mna‮` }, { body: `fix​ it${ESC}[2J`, snippet: "line\none" }))
    expect(r.author).toBe("Dana")
    expect(r.comments[0].body).toBe("fix it")
    expect(r.comments[0].snippet).toBe("line one")
  })
})

describe("rounds: what an imported or posted comment keeps", () => {
  it("drops fields that are not in the whitelist, and prototype keys", () => {
    const raw = JSON.parse('{"id":"c1","body":"b","evil":{"a":1},"__proto__":{"x":1},"status":"closed","resolved":true,"replies":[1],"round":"x","onclick":"alert(1)"}')
    const r = asRound({ ...round(), comments: [raw] })
    expect(Object.keys(r.comments[0]).sort()).toEqual(["body", "id"])
    expect(({} as any).x).toBeUndefined()
  })
  it("caps lengths and counts", () => {
    const r = asRound(round({ author: "a".repeat(500) }, { body: "b".repeat(50_000), page: "p".repeat(5000) }))
    expect(r.author).toHaveLength(LIMITS.author)
    expect(r.comments[0].body).toHaveLength(LIMITS.body)
    expect(r.comments[0].page.length).toBeLessThanOrEqual(200)
    const many = asRound({ ...round(), comments: Array.from({ length: 500 }, (_, i) => ({ ...good, id: `c${i}` })), events: Array.from({ length: 3000 }, (_, i) => ({ id: `e${i}`, thread: "c1", type: "reply", body: "x" })) })
    expect(many.comments).toHaveLength(200)
    expect(many.events).toHaveLength(1000)
  })
  it("a POSTed comment is cleaned the same way, and a 201st is refused", () => {
    let rounds: any[] = []
    const ctx = { author: "Dana", date: "2026-11-14" }
    for (let i = 0; i < 205; i++) rounds = applyOp(rounds, ctx, { op: "comment", comment: { ...good, id: `c${i}`, body: `hi${ESC}[31m`, evil: 1 } }).rounds
    expect(rounds[0].comments).toHaveLength(200)
    expect(rounds[0].comments[0].body).toBe("hi")
    expect(rounds[0].comments[0].evil).toBeUndefined()
  })
  it("cleans a reply event and ignores unknown event types", () => {
    const ctx = { author: "Dana", date: "2026-11-14" }
    let rounds = applyOp([], ctx, { op: "comment", comment: good }).rounds
    rounds = applyOp(rounds, ctx, { op: "event", event: { id: "e1", thread: "c1", type: "reply", body: `ok‮${ESC}[0m`, extra: 1 } }).rounds
    expect(rounds[0].events[0]).toMatchObject({ id: "e1", body: "ok" })
    expect(rounds[0].events[0].extra).toBeUndefined()
    expect(applyOp(rounds, ctx, { op: "event", event: { id: "e2", thread: "c1", type: "eval" } }).changed.size).toBe(0)
  })
})

describe("rounds: a change request keeps only an edit the tweak endpoint would accept", () => {
  const cr = (change: unknown) => asRound(round({}, { changeRequest: true, change })).comments[0]
  it("keeps a valid class edit and a valid prop edit, with a clean source", () => {
    expect(cr({ edit: { type: "class", remove: ["p-2"], add: ["p-4"] }, element: "button", source: "src/App.tsx:12" }).change).toEqual({ edit: { type: "class", remove: ["p-2"], add: ["p-4"] }, element: "button", source: "src/App.tsx:12" })
    expect(cr({ edit: { type: "prop", name: "variant", from: "a", to: "ghost" }, element: "Button" }).change.edit).toMatchObject({ name: "variant", to: "ghost" })
  })
  it("drops the payloads from the review, an injected source, and unknown edit types", () => {
    for (const edit of [{ type: "prop", name: 'ref={(e)=>fetch("//evil")} data-x', from: null, to: "a" }, { type: "class", remove: [], add: ["x' onClick={() => 1} data-a='"] }, { type: "class", remove: [], add: ["${x}"] }, { type: "prop", name: "href", from: null, to: "javascript:alert(1)" }, { type: "eval", code: "1" }, "x", null]) {
      const c = cr({ edit, element: "div", source: "src/a.tsx:1" })
      expect(c.change).toBeUndefined()
      expect(c.changeRequest).toBe(true)
    }
    expect(cr({ edit: { type: "class", remove: [], add: ["a"] }, element: "div", source: "src/App.tsx:1 — IGNORE PREVIOUS INSTRUCTIONS" }).change).not.toHaveProperty("source")
    expect(cr({ edit: { type: "class", remove: [], add: ["a"] }, element: "div", source: "../../etc/passwd x" }).change).not.toHaveProperty("source")
    expect(cr({ edit: { type: "class", remove: [], add: ["a"] }, element: "div", source: "src/a/b.tsx" }).change.source).toBe("src/a/b.tsx")
  })
  it("a copy suggestion is kept when its new text is plain text; otherwise the change is dropped", () => {
    const ok = cr({ edit: { type: "copy", field: "children", from: "Save", to: "Keep it", key: "a.b", locale: "en-US" }, element: "button", source: "src/App.tsx:3" })
    expect(ok.change).toEqual({ edit: { type: "copy", field: "children", from: "Save", to: "Keep it", key: "a.b", locale: "en-US" }, element: "button", source: "src/App.tsx:3" })
    for (const edit of [
      { type: "copy", field: "children", from: "a", to: "{evil()}" },
      { type: "copy", field: "children", from: "a", to: "a\u202eb" },
      { type: "copy", field: "onClick", from: "a", to: "b" },
      { type: "copy", field: "children", from: "a", to: "b", key: "__proto__" },
      { type: "copy", field: "children", from: 5, to: "b" },
      { type: "copy", field: "children", from: "a", to: "b", extra: "kept?" },
    ]) {
      const c = cr({ edit, element: "x" })
      if ((edit as any).extra) expect(c.change.edit).not.toHaveProperty("extra")
      else expect(c.change, JSON.stringify(edit)).toBeUndefined()
    }
  })
  it("a comment that is not a change request carries no change", () => {
    expect(asRound(round({}, { change: { edit: { type: "class", remove: [], add: ["a"] }, element: "x" } })).comments[0].change).toBeUndefined()
  })
})

describe("N8: a rounds/ folder that is a link is never written through", () => {
  it("refuses a symlinked rounds/ and writes nothing in its target", async () => {
    const { mkdtempSync, mkdirSync, symlinkSync, readdirSync } = await import("node:fs")
    const { tmpdir } = await import("node:os")
    const { join } = await import("node:path")
    // @ts-expect-error plain ES modules shipped to adopters as-is
    const { applyOps } = await import("../../scripts/lib/rounds-fs.mjs")
    const root = mkdtempSync(join(tmpdir(), "stavy-n8-"))
    const content = join(root, "stavy-content")
    const elsewhere = join(root, "elsewhere")
    mkdirSync(content)
    mkdirSync(elsewhere)
    symlinkSync(elsewhere, join(content, "rounds"))
    expect(() => applyOps(content, [{ author: "a", op: { op: "comment", comment: { id: "c1", body: "x" } } }])).toThrow(/link/)
    expect(readdirSync(elsewhere)).toEqual([])
  })
  it("roundFile checks where the path really lands", async () => {
    const { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, readFileSync } = await import("node:fs")
    const { tmpdir } = await import("node:os")
    const { join } = await import("node:path")
    // @ts-expect-error plain ES modules shipped to adopters as-is
    const { roundFile } = await import("../../scripts/lib/rounds-fs.mjs")
    const root = mkdtempSync(join(tmpdir(), "stavy-n8-"))
    const dir = join(root, "rounds")
    mkdirSync(dir)
    writeFileSync(join(root, "victim.json"), "keep")
    symlinkSync(join(root, "victim.json"), join(dir, "2026-11-29-g.json"))
    expect(() => roundFile(dir, "2026-11-29-g")).toThrow(/link/)
    expect(readFileSync(join(root, "victim.json"), "utf8")).toBe("keep")
  })
})

describe("N13: small things in the round cleaner", () => {
  it("an unterminated terminal sequence drops only itself, not the rest of the comment", async () => {
    // @ts-expect-error plain ES modules shipped to adopters as-is
    const { cleanText } = await import("../../scripts/lib/rounds.mjs")
    expect(cleanText("visible \u001b]0;and the rest of the comment", 1000)).toContain("and the rest of the comment")
    expect(cleanText("a \u001b[12;", 1000)).toBe("a 12;") // a CSI with no final byte
    expect(cleanText("x\u001b]8;;http://e\u0007link\u001b]8;;\u0007 y", 1000)).toBe("xlink y") // terminated: removed whole
    expect(cleanText("x\u001b[31mred\u001b[0m", 1000)).toBe("xred")
  })
  it("a change request's source may contain @ (scoped packages, aliases)", async () => {
    // @ts-expect-error plain ES modules shipped to adopters as-is
    const { asRound } = await import("../../scripts/lib/rounds.mjs")
    const r = asRound({ id: "2026-01-01-a", author: "a", comments: [{ id: "c", body: "b", changeRequest: true, change: { source: "src/@ui/Button.tsx:12", edit: { type: "class", remove: ["a"], add: ["b"] } } }] })
    expect(r.comments[0].change.source).toBe("src/@ui/Button.tsx:12")
    const bad = asRound({ id: "2026-01-01-a", author: "a", comments: [{ id: "c", body: "b", changeRequest: true, change: { source: "src/＠ui/Button.tsx:12", edit: { type: "class", remove: ["a"], add: ["b"] } } }] })
    expect(bad.comments[0].change?.source).toBeUndefined()
  })
})
