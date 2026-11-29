import { describe, it, expect } from "vitest"
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { explorationGroups, explorationWarnings, pickExploration, sourceCandidates } from "../../scripts/lib/exploration.mjs"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { formatPick } from "../../scripts/pick.mjs"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { listPages, showPage, formatPage } from "../../scripts/ls.mjs"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { validate } from "../../scripts/validate.mjs"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { collectStates } from "../../scripts/lib/collect.mjs"

const ex = (label?: string) => ({ group: "cta", crop: "Cta", ...(label ? { label } : {}) })
const MANIFEST = {
  version: "0.1",
  product: { name: "Acme" },
  pages: [
    {
      id: "pay",
      label: "Pay",
      kind: "component",
      url: "/pay",
      states: [
        { id: "current", url: "/pay" },
        { id: "opt-a", url: "/pay?variant=a", exploration: ex() },
        { id: "opt-b", url: "/pay?variant=b", exploration: ex() },
        { id: "opt-c", url: "/pay?variant=c", exploration: ex("Z") },
      ],
    },
  ],
  scenarios: [{ id: "buy", label: "Buy", steps: [{ page: "pay", state: "opt-b", title: "Pay" }] }],
}
const text = () => JSON.stringify(MANIFEST, null, 2) + "\n"

describe("exploration groups", () => {
  it("labels options A, B… by order unless they say otherwise", () => {
    const [g] = explorationGroups(MANIFEST)
    expect(g.members.map((m: any) => m.label)).toEqual(["A", "B", "Z"])
  })
  it("warns when a group has fewer than two options", () => {
    const m = structuredClone(MANIFEST)
    m.pages[0].states.splice(2, 2)
    expect(explorationWarnings(m)[0]).toMatch(/has 1 option/)
    expect(explorationWarnings(MANIFEST)).toEqual([])
  })
  it("validate carries the warning, and the schema accepts the field", async () => {
    const m = structuredClone(MANIFEST)
    m.pages[0].states.splice(2, 2)
    const r = await validate(m, process.cwd(), { coverage: false })
    expect(r.warnings.some((w: string) => /exploration "cta"/.test(w))).toBe(true)
    expect(r.errors).toEqual([])
    const bad = structuredClone(MANIFEST)
    delete (bad.pages[0].states[1].exploration as any).group
    expect((await validate(bad, process.cwd(), { coverage: false })).errors.join()).toMatch(/group/)
    expect((await validate(structuredClone(MANIFEST), process.cwd(), { coverage: false })).warnings.some((w: string) => /exploration/.test(w))).toBe(false)
  })
})

describe("pick", () => {
  it("keeps the picked option as a normal state and removes the others", () => {
    const r = pickExploration(text(), "cta", "b")
    const out = JSON.parse(r.text)
    expect(out.pages[0].states.map((s: any) => s.id)).toEqual(["current", "opt-b"])
    expect(out.pages[0].states[1].exploration).toBeUndefined()
    expect(out.pages[0].states[1].url).toBe("/pay?variant=b")
    expect(r.removed.map((m: any) => m.id)).toEqual(["opt-a", "opt-c"])
  })
  it("accepts the state id, any case", () => {
    expect(pickExploration(text(), "cta", "OPT-A").picked.id).toBe("opt-a")
  })
  it("warns about flows still pointing at a removed state", () => {
    expect(pickExploration(text(), "cta", "A").warnings.join()).toMatch(/flow "buy".*opt-b/)
  })
  it("rejects an unknown group or option, naming the choices", () => {
    expect(() => pickExploration(text(), "nope", "A")).toThrow(/Groups: cta/)
    expect(() => pickExploration(text(), "cta", "Q")).toThrow(/A \(opt-a\)/)
  })
  it("lists the source it may delete", () => {
    const dir = mkdtempSync(join(tmpdir(), "pick-"))
    mkdirSync(join(dir, "src"))
    writeFileSync(join(dir, "src/Pay.tsx"), 'const a = 1\nif (variant === "a") return <A/>\nif (variant === "c") return <C/>\n')
    const r = pickExploration(text(), "cta", "B")
    const c = sourceCandidates(r.removed, dir)
    expect(c.map((x: any) => x.line)).toEqual([2, 3])
    expect(formatPick(r, c)).toMatch(/src\/Pay\.tsx:2/)
  })
})

describe("ls and collect", () => {
  it("ls shows the explorations, and the row of states leaves them out", () => {
    expect(listPages(MANIFEST)[0]).toMatchObject({ states: 1, explorations: ["cta"] })
    const d = showPage(MANIFEST, "pay")
    expect(d.explorations[0].options.map((o: any) => o.label)).toEqual(["A", "B", "Z"])
    expect(formatPage(d)).toMatch(/exploration "cta"/)
  })
  it("scan captures each option cropped to the component", () => {
    const { states } = collectStates(MANIFEST, [])
    const keys = [...states.keys()]
    expect(keys.filter((k: string) => k.includes("#crop=Cta"))).toHaveLength(3)
  })
})
