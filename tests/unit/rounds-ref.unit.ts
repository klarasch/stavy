import { describe, it, expect } from "vitest"
import { mkdtempSync, readFileSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { applyOp, asRound, cleanComment, mergeRounds, serializeRound, REF_LIMITS } from "../../scripts/lib/rounds.mjs"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { applyOps, readRounds } from "../../scripts/lib/rounds-fs.mjs"
import { encodeRounds, decodeRounds } from "../../src/stavy/comments/store"

const ref = { v: 1, screen: "members", state: "members-default", role: "button", name: "Admin", quote: { text: "Admin▾", before: "Team", after: "Invite" }, comp: "RoleSwitcher", vp: [1440, 900] }
const comment = { id: "c1", body: "hi", createdAt: "2026-11-14T10:00:00.000Z", author: "Dana", page: "members", ref }
const round = (extra: Record<string, unknown> = {}) => ({ id: "2026-11-14-dana", author: "Dana", date: "2026-11-14", comments: [comment], events: [], ...extra })
const ctx = { author: "Dana", date: "2026-11-14" }

describe("ref is kept, not lost", () => {
  it("cleanComment keeps a valid ref", () => {
    expect(cleanComment(comment).ref).toEqual(ref)
  })
  it("survives import, applyOp, mergeRounds", () => {
    const imported = applyOp([], ctx, { op: "import", round: round() }).rounds
    expect(imported[0].comments[0].ref).toEqual(ref)
    const added = applyOp([], ctx, { op: "comment", comment }).rounds
    expect(added[0].comments[0].ref).toEqual(ref)
    // an older install applying any other op to a round that has ref keeps it
    const after = applyOp(added, ctx, { op: "event", event: { thread: "c1", type: "reply", body: "ok" } }).rounds
    expect(after[0].comments[0].ref).toEqual(ref)
    expect(mergeRounds(after)[0].ref).toEqual(ref)
  })
  it("survives the files on disk", () => {
    const dir = mkdtempSync(join(tmpdir(), "stavy-ref-"))
    applyOps(dir, [{ author: "Dana", date: "2026-11-14", op: { op: "comment", comment } }])
    applyOps(dir, [{ author: "Dana", date: "2026-11-14", op: { op: "event", event: { thread: "c1", type: "status", status: "addressed" } } }])
    const files = readdirSync(join(dir, "rounds")).filter((f) => f !== "index.json")
    expect(JSON.parse(readFileSync(join(dir, "rounds", files[0]), "utf8")).comments[0].ref).toEqual(ref)
    expect(readRounds(dir).rounds[0].comments[0].ref).toEqual(ref)
  })
  it("survives the viewer's link decode", async () => {
    const [r] = await decodeRounds(JSON.stringify(round()))
    expect((r.comments[0] as any).ref).toEqual(ref)
    const again = await decodeRounds(await encodeRounds([r]))
    expect((again[0].comments[0] as any).ref).toEqual(ref)
  })
  it("an edit event cannot rewrite ref", () => {
    const base = applyOp([], ctx, { op: "comment", comment }).rounds
    const r = applyOp(base, ctx, { op: "event", event: { thread: "c1", type: "edit", patch: { ref: { screen: "x" }, body: "new" } } }).rounds
    const m = mergeRounds(r)[0]
    expect(m.body).toBe("new")
    expect(m.ref).toEqual(ref)
  })
})

describe("ref is cleaned", () => {
  const withRef = (r: unknown) => cleanComment({ ...comment, ref: r })
  it("drops unknown keys inside ref, keeps strings only", () => {
    const c = withRef({ ...ref, evil: "x", __proto__: { a: 1 }, role: { a: 1 }, name: 5, state: ["x"] })
    expect(c.ref).toEqual({ v: 1, screen: "members", quote: ref.quote, comp: "RoleSwitcher", vp: [1440, 900] })
  })
  it("strips control and bidi characters, caps lengths", () => {
    const c = withRef({ ...ref, name: "Ad\u0000mi‮n" + "x".repeat(5000), screen: "m​embers" })
    expect(c.ref.screen).toBe("members")
    expect(c.ref.name).not.toMatch(/[\u0000‮]/)
    expect(c.ref.name.length).toBeLessThanOrEqual(REF_LIMITS.field)
    const q = withRef({ ...ref, quote: { text: "t".repeat(900), before: "b".repeat(900), after: "a".repeat(900), extra: 1 } }).ref.quote
    expect(Object.keys(q).sort()).toEqual(["after", "before", "text"])
    expect(q.before.length).toBeLessThanOrEqual(REF_LIMITS.context)
  })
  it("drops what is not an object, or has nothing usable", () => {
    for (const bad of ["x", 5, null, [], [ref], {}, { evil: "x" }, { v: 1 }]) expect("ref" in withRef(bad)).toBe(false)
  })
  it("viewport must be two sane integers", () => {
    expect(withRef({ ...ref, vp: [1, 2, 3] }).ref.vp).toBeUndefined()
    expect(withRef({ ...ref, vp: ["1", 2] }).ref.vp).toBeUndefined()
    expect(withRef({ ...ref, vp: [1e12, 5] }).ref.vp).toBeUndefined()
  })
  it("hostile ref: deep, huge, prototype keys", () => {
    let deep: any = { screen: "s" }
    for (let i = 0; i < 5000; i++) deep = { screen: "s", quote: deep }
    const huge = { screen: "s", name: "n", ...Object.fromEntries(Array.from({ length: 100000 }, (_, i) => ["k" + i, "v"])) }
    const proto = JSON.parse('{"screen":"s","__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}}}')
    for (const h of [deep, huge, proto]) {
      const c = withRef(h)
      expect(JSON.stringify(c.ref ?? {}).length).toBeLessThanOrEqual(REF_LIMITS.total)
      expect(Object.keys(c.ref ?? {}).every((k) => ["v", "screen", "state", "role", "name", "quote", "comp", "vp"].includes(k))).toBe(true)
    }
    expect(({} as any).polluted).toBeUndefined()
    expect(withRef(proto).ref).toEqual({ screen: "s" })
  })
  it("whole object is capped", () => {
    const f = "x".repeat(REF_LIMITS.field)
    const c = withRef({ screen: f, state: f, role: f, name: f, comp: f, quote: { text: f, before: f, after: f } })
    expect(JSON.stringify(c.ref ?? {}).length).toBeLessThanOrEqual(REF_LIMITS.total)
  })
})

describe("unknown round fields are kept", () => {
  it("keeps plain JSON, byte-stable through a rewrite", () => {
    const r = asRound(round({ capture: { v: 2, tool: "x" }, labels: ["a", "b"], n: 3, ok: true }))
    expect(r.capture).toEqual({ v: 2, tool: "x" })
    expect(r.labels).toEqual(["a", "b"])
    const next = applyOp([r], ctx, { op: "comment", comment: { id: "c2", body: "x" } }).rounds
    expect(next[0].capture).toEqual({ v: 2, tool: "x" })
    expect(JSON.parse(serializeRound(next[0])).labels).toEqual(["a", "b"])
    expect(Object.keys(JSON.parse(serializeRound(next[0]))).slice(0, 7)).toEqual(["version", "id", "author", "date", "comments", "events", "capture"])
  })
  it("never lets an unknown field overwrite or fake a known one", () => {
    const r = asRound(round({ version: 9, comments: [comment], events: "x", id: "2026-11-14-dana" }))
    expect(r.version).toBe(1)
    expect(Array.isArray(r.events)).toBe(true)
  })
  it("drops hostile extras: prototype keys, deep, huge, odd key names, control characters", () => {
    const raw = JSON.parse(`{"id":"2026-11-14-dana","author":"Dana","date":"2026-11-14","comments":[],"events":[],"__proto__":{"p":1},"constructor":{"x":1},"a b":1,"ok":"fi\\u0000ne\\u202e","big":"${"x".repeat(100000)}"}`)
    let deep: any = 1
    for (let i = 0; i < 50; i++) deep = { d: deep }
    raw.deep = deep
    const r = asRound(raw)
    expect(Object.keys(r)).toEqual(["version", "id", "author", "date", "comments", "events", "ok", "big"])
    expect(r.big.length).toBeLessThanOrEqual(1000)
    expect(r.ok).toBe("fine")
    expect(({} as any).p).toBeUndefined()
  })
  it("caps the total", () => {
    const extra = Object.fromEntries(Array.from({ length: 200 }, (_, i) => ["k" + i, "x".repeat(1000)]))
    expect(JSON.stringify(asRound(round(extra))).length).toBeLessThan(40_000)
  })
})
