// Review rounds: the pure part, shared by the viewer, the dev plugin and the
// scripts (no node imports here; the file IO is in rounds-fs.mjs).
//
// A round is one file, stavy-content/rounds/<date>-<author>.json:
//
//   { "version": 1, "id": "2026-11-14-dana", "author": "Dana", "date": "2026-11-14",
//     "commit": "3061a96", "branch": "rbac",
//     "comments": [ { "id", "body", "createdAt", ...where it is anchored } ],
//     "events":   [ { "id", "thread": "<comment id>", "type": "reply" | "status" | "edit" | "remove", "at", ... } ] }
//
// One file per author per round, so nobody edits another person's file. A
// reply or a status change by someone else is an event in that person's own
// round and names the thread. What the viewer shows is the merge of every
// round. Nothing here ever rewrites a set of comments from memory: a change is
// one operation (a comment, an event, an imported round) applied to the rounds
// as they are, so a comment can only leave through its own "remove" event.

import { checkCopySuggestion, checkEdit } from "./tweak.mjs"

export const ROUNDS_DIR = "rounds"
export const ROUNDS_INDEX = "index.json"
export const LEGACY_FILE = "comments.json"
export const STATUSES = ["open", "addressed", "closed"]

const pad = (n) => String(n).padStart(2, "0")
/** YYYY-MM-DD in local time. */
export const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
/** HH:MM in local time. */
export const localTime = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`

export const slugAuthor = (author) =>
  String(author ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "anonymous"

export const roundId = (author, date) => `${date}-${slugAuthor(author)}`

export const newId = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4)

const ISO = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?)?$/
/** A time as an ISO string: an ISO string is kept as written, a number or another short date string is converted, anything else is now. */
const iso = (t) => {
  if (typeof t === "string" && ISO.test(t) && !Number.isNaN(Date.parse(t))) return t
  const ms = typeof t === "number" ? t : typeof t === "string" && t.length <= 64 ? Date.parse(t) : NaN
  return Number.isFinite(ms) && Math.abs(ms) < 8.64e15 ? new Date(ms).toISOString() : new Date().toISOString()
}
const ms = (t) => (typeof t === "number" ? t : Date.parse(String(t)) || 0)

/** What a comment carries in a round file: everything but the derived conversation state. */
const DERIVED = ["resolved", "replies", "status", "addressedIn", "addressedBy", "round"]
function storedComment(c, author) {
  const out = {}
  for (const [k, v] of Object.entries(cleanComment(c) ?? {})) if (!DERIVED.includes(k) && v !== undefined) out[k] = v
  out.createdAt = iso(c.createdAt)
  if (out.author == null || out.author === "") out.author = author
  return out
}

const ROUND_KEYS = ["version", "id", "author", "date", "commit", "branch", "comments", "events"]

/** A round in its canonical key order (stable diffs). Fields this version does not know, written by a newer one, are kept after the known ones. */
export function tidyRound(r) {
  const out = { version: 1, id: r.id, author: r.author ?? "", date: r.date }
  if (r.commit) out.commit = r.commit
  if (r.branch) out.branch = r.branch
  out.comments = r.comments ?? []
  out.events = r.events ?? []
  return Object.assign(out, keepUnknown(r))
}
export const serializeRound = (r) => JSON.stringify(tidyRound(r), null, 2) + "\n"

/** Ids a round file can not have: `index` is rounds/index.json, a leading dot is never read, `..` is never wanted. */
export const reservedRoundId = (id) => id === ROUNDS_INDEX.replace(/\.json$/, "") || id.startsWith(".") || id.includes("..")

/** The fields an `edit` event may change: what the comment says and where it sits, never who wrote it or its state. */
export const EDITABLE = ["body", "x", "y", "target", "nth", "path", "snippet", "box", "heading", "quote", "block", "item"]
const editPatch = (patch) => {
  const out = {}
  if (patch && typeof patch === "object" && !Array.isArray(patch)) {
    const c = cleanComment({ id: "x", ...Object.fromEntries(EDITABLE.filter((k) => patch[k] !== undefined).map((k) => [k, patch[k]])) }) ?? {}
    for (const k of EDITABLE) if (patch[k] !== undefined && c[k] !== undefined) out[k] = c[k]
  }
  return out
}

/* ---------------------------------------------------------------- what a round may carry
 * Rounds arrive from other people (an import link, a pasted file, a POST) and
 * are read later by a person and by an agent. So a comment keeps only the
 * fields the viewer writes, with a length limit each, as plain text: no
 * control or terminal-escape characters, no zero-width or bidi marks. */

export const LIMITS = { body: 10_000, comments: 200, events: 1000, author: 60, line: 300, dims: 30 }
// Terminal escapes first, then control characters, then marks that hide or reorder text. A complete
// sequence goes whole; an unfinished one (`ESC ]` with no terminator) only loses ESC and the next
// character, so the rest of the comment is kept (and shown as the plain text it is).
const ANSI = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_]|.)?/g
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g
const HIDDEN = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\u{e0000}-\u{e007f}]/gu

/** Text with the characters that can hide or fake something taken out, cut to `max`. `multiline` keeps line breaks and tabs. */
export function cleanText(v, max, multiline = false) {
  if (v == null) return ""
  let t = String(v).normalize("NFC").replace(ANSI, "").replace(HIDDEN, "")
  t = multiline ? t.replace(/\r\n?/g, "\n").replace(CONTROL, "") : t.replace(/[\r\n\t]+/g, " ").replace(CONTROL, "")
  return t.length > max ? t.slice(0, max) : t
}
const line = (v, max = LIMITS.line) => {
  const t = cleanText(v, max)
  return t === "" ? undefined : t
}
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined)
const SOURCE = /^[\w./@-]+(:\d+)?$/
const REF = /^[\w./@+-]{1,100}$/

/** Dims: a small map of short strings. */
const cleanDims = (d) => {
  if (!d || typeof d !== "object" || Array.isArray(d)) return undefined
  const out = {}
  for (const [k, v] of Object.entries(d).slice(0, LIMITS.dims)) {
    if (k === "__proto__" || typeof v !== "string") continue
    const key = cleanText(k, 60)
    if (key) out[key] = cleanText(v, 120)
  }
  return out
}
const cleanBox = (b) => {
  if (!b || typeof b !== "object") return undefined
  const out = {}
  for (const k of ["x", "y", "w", "h"]) {
    const n = num(b[k])
    if (n === undefined) return undefined
    out[k] = n
  }
  return out
}
const cleanChange = (c) => {
  if (!c || typeof c !== "object" || Array.isArray(c)) return undefined
  // The edit must be exactly a shape the tweak endpoint would accept (or a copy suggestion of plain text); anything else is not an edit.
  const e = c.edit
  const copy = e?.type === "copy"
  if (copy ? checkCopySuggestion(e) : checkEdit(e)) return undefined
  const edit = copy
    ? { type: "copy", field: e.field, from: cleanText(e.from, 2000), to: e.to, ...(e.key !== undefined ? { key: e.key } : {}), ...(e.locale !== undefined ? { locale: e.locale } : {}) }
    : e.type === "class" ? { type: "class", remove: [...e.remove], add: [...e.add], ...(e.expect != null ? { expect: cleanText(e.expect, 2000) } : {}) } : { type: "prop", name: e.name, from: e.from == null ? null : cleanText(e.from, 2000), to: e.to }
  const out = { edit, element: cleanText(c.element, 200) }
  if (typeof c.source === "string" && SOURCE.test(c.source) && c.source.length <= 200) out.source = c.source
  return out
}

/* ---------------------------------------------------------------- what a newer Stavy may have written
 * An older install that rewrites a round must not drop fields it does not know.
 * Unknown top-level fields of a round are kept when they are plain JSON (text
 * cleaned, shallow, small); a comment's `ref` is kept when it has the shape
 * below. Nothing here is ever printed raw or acted on: it is only carried. */

export const REF_LIMITS = { field: 200, context: 40, text: 200, total: 1200 }
const refField = (v, max) => (typeof v === "string" ? line(v, max) : undefined)
const intIn = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : undefined)

/** A comment's `ref`: a few short strings saying which screen and element, or undefined. Unknown keys are dropped. */
export function cleanRef(r) {
  if (!r || typeof r !== "object" || Array.isArray(r)) return undefined
  const out = {}
  const v = intIn(r.v, 1, 99)
  if (v !== undefined) out.v = v
  for (const k of ["screen", "state", "role", "name"]) {
    const t = refField(r[k], REF_LIMITS.field)
    if (t !== undefined) out[k] = t
  }
  const q = r.quote
  if (q && typeof q === "object" && !Array.isArray(q)) {
    const text = refField(q.text, REF_LIMITS.text)
    if (text !== undefined) {
      const quote = { text }
      for (const k of ["before", "after"]) {
        const t = refField(q[k], REF_LIMITS.context)
        if (t !== undefined) quote[k] = t
      }
      out.quote = quote
    }
  }
  const comp = refField(r.comp, REF_LIMITS.field)
  if (comp !== undefined) out.comp = comp
  if (Array.isArray(r.vp) && r.vp.length === 2) {
    const w = intIn(r.vp[0], 1, 100_000)
    const h = intIn(r.vp[1], 1, 100_000)
    if (w !== undefined && h !== undefined) out.vp = [w, h]
  }
  // Nothing but a version is not a reference.
  if (!Object.keys(out).some((k) => k !== "v")) return undefined
  return JSON.stringify(out).length <= REF_LIMITS.total ? out : undefined
}

const EXTRA = { keys: 20, key: 40, value: 4000, total: 16_000, depth: 4, items: 50 }
const UNSAFE_KEY = new Set(["__proto__", "constructor", "prototype"])
/** Plain JSON as a clean copy (strings cleaned, depth and breadth limited), or undefined when it is anything else. */
function plainJson(v, depth = 0) {
  if (v === null || typeof v === "boolean") return v
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined
  if (typeof v === "string") return cleanText(v, 1000)
  if (depth >= EXTRA.depth || typeof v !== "object") return undefined
  if (Array.isArray(v)) {
    if (v.length > EXTRA.items) return undefined
    const items = v.map((x) => plainJson(x, depth + 1))
    return items.some((x) => x === undefined) ? undefined : items
  }
  const keys = Object.keys(v)
  if (keys.length > EXTRA.items) return undefined
  const out = {}
  for (const k of keys) {
    if (UNSAFE_KEY.has(k) || !/^[A-Za-z_$][\w$-]{0,39}$/.test(k)) return undefined
    const x = plainJson(v[k], depth + 1)
    if (x === undefined) return undefined
    out[k] = x
  }
  return out
}
/** The unknown top-level fields of a round that are plain JSON within the caps. */
function keepUnknown(r) {
  const out = {}
  let total = 0
  for (const k of Object.keys(r ?? {})) {
    if (ROUND_KEYS.includes(k) || UNSAFE_KEY.has(k) || k.length > EXTRA.key || !/^[A-Za-z][\w-]*$/.test(k)) continue
    if (Object.keys(out).length >= EXTRA.keys) break
    const v = plainJson(r[k])
    if (v === undefined) continue
    const size = JSON.stringify(v).length
    if (size > EXTRA.value || total + size > EXTRA.total) continue
    total += size
    out[k] = v
  }
  return out
}

/** A comment as it is kept: only the fields the viewer writes, as clean text; null when it has no id. */
export function cleanComment(c) {
  if (!c || typeof c !== "object" || typeof c.id !== "string") return null
  const id = line(c.id, 100)
  if (!id) return null
  const out = { id, body: cleanText(c.body, LIMITS.body, true) }
  const text = { createdAt: typeof c.createdAt === "number" && Number.isFinite(c.createdAt) ? c.createdAt : line(c.createdAt, 40), author: line(c.author, LIMITS.author), page: line(c.page, 200), url: line(c.url, 1000), target: line(c.target, 200), snippet: line(c.snippet, 200), doc: line(c.doc, 200), heading: line(c.heading, 200), quote: line(c.quote, 500), board: line(c.board, 200), item: line(c.item, 200), commit: REF.test(c.commit ?? "") ? c.commit : undefined, branch: line(c.branch, 100) }
  for (const [k, v] of Object.entries(text)) if (v !== undefined) out[k] = v
  const dims = cleanDims(c.dims)
  if (dims) out.dims = dims
  for (const k of ["x", "y", "nth", "block"]) if (num(c[k]) !== undefined) out[k] = c[k]
  if (Array.isArray(c.path) && c.path.length <= 100 && c.path.every((n) => Number.isInteger(n) && n >= 0)) out.path = c.path
  const box = cleanBox(c.box)
  if (box) out.box = box
  const ref = cleanRef(c.ref)
  if (ref) out.ref = ref
  if (c.changeRequest === true) {
    out.changeRequest = true
    const change = cleanChange(c.change)
    if (change) out.change = change
  }
  return out
}
const cleanEvent = (e) => {
  const id = line(e.id, 100)
  const thread = line(e.thread, 100)
  if (!id || !thread) return null
  if (!["reply", "status", "edit", "remove"].includes(e.type)) return null
  const out = { id, thread, type: e.type }
  if (e.at !== undefined) out.at = iso(e.at)
  const author = line(e.author, LIMITS.author)
  if (author) out.author = author
  if (e.body != null) out.body = cleanText(e.body, LIMITS.body, true)
  if (out.type === "status" && typeof e.status === "string") out.status = line(e.status, 20)
  if (typeof e.commit === "string" && REF.test(e.commit)) out.commit = e.commit
  if (out.type === "edit") out.patch = editPatch(e.patch)
  return out
}

/**
 * Accept only what looks like a round; anything else is null. An id a file
 * can not have (`index`, `.x`, `a..b`) is replaced by one made from the
 * author and date, so what arrives is kept and still found when it is read.
 */
export function asRound(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  if (typeof raw.id !== "string" || !/^[A-Za-z0-9._-]+$/.test(raw.id)) return null
  if (!Array.isArray(raw.comments) && !Array.isArray(raw.events)) return null
  const author = cleanText(raw.author, LIMITS.author)
  let date = typeof raw.date === "string" ? raw.date : raw.id.slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) date = /^\d{4}-\d{2}-\d{2}$/.test(raw.id.slice(0, 10)) ? raw.id.slice(0, 10) : localDate()
  let id = raw.id.slice(0, 200)
  if (reservedRoundId(id)) id = roundId(author, date)
  return tidyRound({
    ...raw,
    id,
    author,
    date,
    commit: typeof raw.commit === "string" && REF.test(raw.commit) ? raw.commit : undefined,
    branch: line(raw.branch, 100),
    comments: (Array.isArray(raw.comments) ? raw.comments : []).slice(0, LIMITS.comments).map(cleanComment).filter(Boolean),
    events: (Array.isArray(raw.events) ? raw.events : []).slice(0, LIMITS.events).map((e) => (e && typeof e === "object" ? cleanEvent(e) : null)).filter(Boolean),
  })
}

/* ---------------------------------------------------------------- merge */

/**
 * Every round merged into the threads the viewer shows: each comment with its
 * replies, its status (open, addressed, closed) and `resolved` (= closed).
 * Events apply in time order; a removed thread is left out.
 */
export function mergeRounds(rounds) {
  const threads = new Map()
  for (const r of rounds)
    for (const c of r.comments ?? []) {
      if (threads.has(c.id)) continue
      threads.set(c.id, { ...c, author: c.author || r.author || "", createdAt: ms(c.createdAt) || Date.now(), status: "open", resolved: false, replies: [], round: r.id })
    }
  const events = []
  for (const r of rounds) for (const e of r.events ?? []) events.push({ ...e, author: e.author || r.author || "", t: ms(e.at) })
  // Equal times (or clocks that disagree by less than we can tell) must not undo a close: closed goes last.
  const closes = (e) => (e.type === "status" && e.status === "closed" ? 1 : 0)
  events.sort((a, b) => a.t - b.t || closes(a) - closes(b))
  const seen = new Set()
  for (const e of events) {
    if (seen.has(e.id)) continue
    seen.add(e.id)
    const c = threads.get(e.thread)
    if (!c) continue
    if (e.type === "remove") threads.delete(e.thread)
    else if (e.type === "reply") c.replies.push({ id: e.id, author: e.author, body: String(e.body ?? ""), createdAt: e.t })
    else if (e.type === "edit" && e.patch && typeof e.patch === "object") {
      Object.assign(c, editPatch(e.patch))
    } else if (e.type === "status" && STATUSES.includes(e.status)) {
      c.status = e.status
      if (e.status === "addressed") {
        c.addressedIn = e.commit
        c.addressedBy = e.author
      } else if (e.status === "open") {
        delete c.addressedIn
        delete c.addressedBy
      }
      if (e.body) c.replies.push({ id: e.id, author: e.author, body: String(e.body), createdAt: e.t, status: e.status, ...(e.commit ? { commit: e.commit } : {}) })
    }
  }
  const out = [...threads.values()]
  for (const c of out) c.resolved = c.status === "closed"
  return out.sort((a, b) => a.createdAt - b.createdAt)
}

/* ---------------------------------------------------------------- operations */

/**
 * The round a person's change goes into: theirs for that day. `avoid` are
 * round ids that must not be written to (rounds shipped with a published
 * build, files that could not be read).
 */
function targetRound(rounds, ctx) {
  const author = ctx.author || "anonymous"
  const avoid = new Set(ctx.avoid ?? [])
  const mine = rounds.findIndex((r) => r.author === author && r.date === ctx.date && !avoid.has(r.id))
  if (mine !== -1) return mine
  const taken = new Set([...rounds.map((r) => r.id), ...avoid])
  let id = roundId(author, ctx.date)
  for (let n = 2; taken.has(id); n++) id = `${roundId(author, ctx.date)}-${n}`
  rounds.push(tidyRound({ id, author, date: ctx.date, commit: ctx.commit, branch: ctx.branch, comments: [], events: [] }))
  return rounds.length - 1
}

/**
 * Apply one operation; returns the new rounds and the ids of the rounds that
 * changed. `rounds` is not modified. Operations are idempotent (ids decide).
 *
 *   { op: "comment", comment }                 a new thread, in ctx.author's round
 *   { op: "event", event: { id?, thread, type, ... } }   reply / status / edit / remove, in ctx.author's round
 *   { op: "import", round }                    someone's whole round (a reviewer's export, a migration)
 *
 * ctx: { author, date, commit?, branch?, avoid? }
 */
export function applyOp(rounds, ctx, op) {
  const next = rounds.map((r) => r)
  const changed = new Set()
  const edit = (i) => {
    if (next[i] === rounds[i] || !changed.has(next[i].id)) next[i] = { ...next[i], comments: [...(next[i].comments ?? [])], events: [...(next[i].events ?? [])] }
    changed.add(next[i].id)
    return next[i]
  }
  const hasComment = (id) => next.some((r) => (r.comments ?? []).some((c) => c.id === id))
  const hasEvent = (id) => next.some((r) => (r.events ?? []).some((e) => e.id === id))

  if (op?.op === "comment" && op.comment && typeof op.comment.id === "string") {
    if (hasComment(op.comment.id)) return { rounds, changed }
    if (!cleanComment(op.comment)) return { rounds, changed }
    const r = edit(targetRound(next, ctx))
    if (r.comments.length >= LIMITS.comments) return { rounds, changed: new Set() }
    r.comments.push(storedComment(op.comment, r.author))
  } else if (op?.op === "event" && op.event && typeof op.event.thread === "string") {
    const e = cleanEvent({ ...op.event, id: op.event.id ?? newId(), at: iso(op.event.at) })
    if (!e || hasEvent(e.id)) return { rounds, changed }
    const author = ctx.author || "anonymous"
    const own = next.findIndex((r) => r.author === author && (r.comments ?? []).some((c) => c.id === e.thread) && !(ctx.avoid ?? []).includes(r.id))
    const others = next.some((r, i) => i !== own && r.author !== author && (r.events ?? []).some((x) => x.thread === e.thread))
    if (e.type === "remove" && own !== -1 && !others) {
      // My own comment nobody else has answered: take it out for real, with my events on it.
      for (let i = 0; i < next.length; i++) {
        if (next[i].author !== author) continue
        if (!(next[i].comments ?? []).some((c) => c.id === e.thread) && !(next[i].events ?? []).some((x) => x.thread === e.thread)) continue
        const r = edit(i)
        r.comments = r.comments.filter((c) => c.id !== e.thread)
        r.events = r.events.filter((x) => x.thread !== e.thread)
      }
    } else {
      const r = edit(targetRound(next, ctx))
      if (r.events.length >= LIMITS.events) return { rounds, changed: new Set() }
      r.events.push(e)
    }
  } else if (op?.op === "import") {
    const incoming = asRound(op.round)
    if (!incoming) return { rounds, changed }
    let i = next.findIndex((r) => r.id === incoming.id && r.author === incoming.author && !(ctx.avoid ?? []).includes(r.id))
    const comments = incoming.comments.filter((c) => !hasComment(c.id))
    const events = incoming.events.filter((e) => !hasEvent(e.id))
    if (i === -1) {
      if (!comments.length && !events.length) return { rounds, changed }
      const taken = new Set([...next.map((r) => r.id), ...(ctx.avoid ?? [])])
      let id = incoming.id
      for (let n = 2; taken.has(id); n++) id = `${incoming.id}-${n}`
      next.push(tidyRound({ ...incoming, id, comments: [], events: [] }))
      i = next.length - 1
    } else if (!comments.length && !events.length) return { rounds, changed }
    const r = edit(i)
    r.comments.push(...comments.slice(0, Math.max(0, LIMITS.comments - r.comments.length)).map((c) => storedComment(c, r.author)))
    r.events.push(...events.slice(0, Math.max(0, LIMITS.events - r.events.length)))
  } else return { rounds, changed }
  return { rounds: next, changed }
}

/* ---------------------------------------------------------------- the old single file */

/**
 * comments.json (one list, replies and `resolved` inside each comment) as
 * rounds: each comment in its author's round for the day it was made, each
 * reply as an event in the replier's round, `resolved` as a "closed" event and
 * a trial-era `status: "addressed"` as an "addressed" event. Ids are derived
 * from the comment's, so converting twice gives the same rounds.
 */
export function legacyToRounds(list) {
  const rounds = new Map()
  const round = (author, at) => {
    const a = author || "anonymous"
    const date = iso(at).slice(0, 10)
    const key = `${a}\n${date}`
    if (!rounds.has(key)) rounds.set(key, { id: "", author: a, date, comments: [], events: [] })
    return rounds.get(key)
  }
  for (const c of Array.isArray(list) ? list : []) {
    if (!c || typeof c !== "object" || typeof c.id !== "string") continue
    const createdAt = iso(c.createdAt)
    round(c.author, createdAt).comments.push(storedComment({ ...c, createdAt }, c.author || "anonymous"))
    let last = { author: c.author, at: createdAt }
    ;(Array.isArray(c.replies) ? c.replies : []).forEach((r, i) => {
      if (!r || typeof r !== "object") return
      const at = iso(r.createdAt)
      round(r.author, at).events.push({ id: r.id ?? `${c.id}-r${i}`, thread: c.id, type: "reply", body: String(r.body ?? ""), at })
      last = { author: r.author, at }
    })
    if (c.status === "addressed")
      round(last.author, last.at).events.push({ id: `${c.id}-addressed`, thread: c.id, type: "status", status: "addressed", ...(c.addressedIn ? { commit: c.addressedIn } : {}), at: last.at })
    if (c.resolved) round(c.author, createdAt).events.push({ id: `${c.id}-closed`, thread: c.id, type: "status", status: "closed", at: last.at })
  }
  const taken = new Set()
  return [...rounds.values()]
    .sort((a, b) => a.date.localeCompare(b.date) || a.author.localeCompare(b.author))
    .map((r) => {
      let id = roundId(r.author, r.date)
      for (let n = 2; taken.has(id); n++) id = `${roundId(r.author, r.date)}-${n}`
      taken.add(id)
      return tidyRound({ ...r, id })
    })
}

/** How many threads and other events a set of rounds holds, and by whom (for "Import round: 5 comments from Dana"). */
export function describeRounds(rounds) {
  const authors = [...new Set(rounds.map((r) => r.author || "anonymous"))]
  const comments = rounds.reduce((n, r) => n + (r.comments?.length ?? 0), 0)
  const events = rounds.reduce((n, r) => n + (r.events?.length ?? 0), 0)
  return { authors, comments, events }
}
