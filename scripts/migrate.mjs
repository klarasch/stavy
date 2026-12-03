#!/usr/bin/env node
// Stavy migrate — moves a 0.2 workspace onto the 0.3 model without losing anything.
//
//   node scripts/migrate.mjs [stavy.json] [--write] [--states <pageId>]
//
//   (default)         dry run: prints what would change, writes nothing
//   --write           do it
//   --states <page>   also turn that page's pinned instances into named states
//                     (one state per instance, with the url it rendered at; scenario
//                     steps and notes that pointed at dims point at the state instead)
//
// 0.2 `boards[]` (mermaid / image / text) become one generated board,
// stavy-content/boards/legacy.json, registered in stavy-content/index.json:
//   mermaid → mermaid item      image → image item (callouts kept)
//   text    → markdown item
// `notes[]` (the map's old pointing notes) become stickies on the map itself,
// stavy-content/map.json, anchored to their screen and still pointing at what they
// pointed at (page/dims/target kept as screen/dims/target).
// stavy-content/comments.json (0.4 and earlier: one list of comments) becomes
// review rounds, stavy-content/rounds/<date>-<author>.json: one file per author
// per day, replies as events in the replier's own round. The old file is removed
// only after every comment and reply is found in the rounds (it stays in git).
// The dev viewer does the same on first load.
// --decisions / --changelog (alone, they do nothing else) split the single
// stavy-content/decisions.md / changelog.md into one file per entry
// (decisions/<date>-<slug>.md, changelog/<date>-<slug>.md), so branches that each
// add an entry no longer conflict. Dry run unless --write; --write needs a clean
// git tree (or --allow-dirty); the old file is renamed to <name>.md.migrated, never deleted.
// They are removed from stavy.json only with --write. Re-running is safe: items that are
// already there are not added twice.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { CONTENT_DIR, resolveDims, statePath } from "./lib/model.mjs"
import { formatBoard } from "./lib/format.mjs"
import { removeAt } from "./lib/jsonEdit.mjs"
import { LEGACY_FILE, ROUNDS_DIR, legacyToRounds } from "./lib/rounds.mjs"
import { migrateLegacy } from "./lib/rounds-fs.mjs"
import { applyPlan, planKind } from "./lib/entries-migrate.mjs"
import { ENTRY_KINDS } from "./lib/entries.mjs"
import { localDate } from "./lib/rounds.mjs"
import { findContentDir } from "./lib/rounds-fs.mjs"
import { field } from "./lib/untrusted.mjs"
import { execFileSync } from "node:child_process"

export const LEGACY_BOARD = "legacy"

const slug = (s) => String(s).replace(/[^A-Za-z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "") || "state"
const strip = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined))

/** A legacy board → a board item. */
export function boardToItem(b) {
  const base = { id: b.id, title: b.title, ...(b.description ? { note: b.description } : {}), ...(b.width ? { w: b.width } : {}), ...(b.page ? { page: b.page } : {}) }
  if (b.kind === "mermaid") return strip({ ...base, type: "mermaid", code: b.source })
  if (b.kind === "image") return strip({ ...base, type: "image", src: b.source, alt: b.title, callouts: b.callouts })
  return strip({ ...base, type: "markdown", md: b.source })
}

/** A canvas note → a map sticky on its screen's area, still pointing at what it pointed at (screen / dims / target). */
export function noteToItem(n) {
  return strip({ id: n.id, type: "note", text: n.text, anchor: `page:${n.page}`, screen: n.page, dims: n.dims, target: n.target })
}

/**
 * A page's pinned instances → named states. Returns the new states and a lookup
 * from a dims assignment (resolved) to the state id, used to rewrite references.
 */
export function pageToStates(page) {
  const insts = page.instances?.length ? page.instances : [{ dims: {} }]
  const used = new Set()
  const byDims = new Map()
  const states = insts.map((inst) => {
    const dims = resolveDims(page, inst.dims)
    const values = Object.values(dims)
    let id = slug(values.length ? values.join("-") : "default")
    for (let n = 2; used.has(id); n++) id = `${slug(values.join("-"))}-${n}`
    used.add(id)
    byDims.set(JSON.stringify(Object.entries(dims).sort()), id)
    return strip({ id, label: values.length ? values.join(" · ") : undefined, url: statePath(page, dims) ?? undefined, note: inst.note })
  })
  return { states, idFor: (d) => byDims.get(JSON.stringify(Object.entries(resolveDims(page, d)).sort())) }
}

/**
 * The whole conversion, on plain objects.
 * @returns { manifest, board, index, summary: string[], changed: boolean }
 */
export function migrate(manifest, { board: existingBoard, index: existingIndex, map: existingMap, statesPage } = {}) {
  const m = structuredClone(manifest)
  const summary = []
  const board = existingBoard ? structuredClone(existingBoard) : { title: "Legacy boards", description: "Generated by scripts/migrate.mjs from stavy.json (0.2).", items: [] }
  const map = existingMap ? structuredClone(existingMap) : { title: "Map", items: [] }
  map.items ??= []
  const have = new Set(board.items.map((i) => i.id))
  const fresh = (id) => {
    let out = id
    for (let n = 2; have.has(out); n++) out = `${id}-${n}`
    have.add(out)
    return out
  }

  const boardKinds = {}
  for (const b of m.boards ?? []) {
    if (board.items.some((i) => i.id === b.id && i.type === boardToItem(b).type)) continue // already migrated
    const item = boardToItem(b)
    item.id = fresh(item.id)
    board.items.push(item)
    boardKinds[item.type] = (boardKinds[item.type] ?? 0) + 1
    if (b.page) summary.push(`board "${b.id}" was a figure anchored to page "${b.page}": kept as the extra field page:"${b.page}" on its item`)
  }
  const nBoards = Object.values(boardKinds).reduce((a, b) => a + b, 0)
  if (nBoards) summary.push(`${nBoards} board(s) → ${Object.entries(boardKinds).map(([k, v]) => `${v} ${k}`).join(", ")} item(s) in ${CONTENT_DIR}/boards/${LEGACY_BOARD}.json`)

  let nNotes = 0
  const onMap = new Set(map.items.map((i) => i.id))
  for (const n of m.notes ?? []) {
    if (onMap.has(n.id)) continue
    map.items.push(noteToItem(n))
    onMap.add(n.id)
    nNotes++
  }
  if (nNotes) summary.push(`${nNotes} note(s) → stickies on the map (${CONTENT_DIR}/map.json), anchored to their screen and still pointing at their target`)

  if (statesPage) {
    const page = (m.pages ?? []).find((p) => p.id === statesPage)
    if (!page) summary.push(`--states: no page "${statesPage}"`)
    else if (page.states) summary.push(`--states: page "${statesPage}" already has named states`)
    else {
      const { states, idFor } = pageToStates({ ...page, dimensions: page.dimensions ?? {} })
      for (const sc of m.scenarios ?? []) for (const st of sc.steps ?? []) if (st.page === page.id && (st.dims || !st.state)) {
        st.state = idFor(st.dims ?? {})
        delete st.dims
      }
      for (const it of map.items) if (it.type === "note" && it.screen === page.id) {
        it.state = idFor(it.dims ?? {})
        delete it.dims
      }
      page.states = states
      for (const k of ["url", "dimensions", "defaults", "instances"]) delete page[k]
      summary.push(`page "${statesPage}": ${states.length} instance(s) → named states (${states.map((s) => s.id).join(", ")}); url template, dimensions, defaults and instances removed from the page`)
    }
  }

  const index = existingIndex ? structuredClone(existingIndex) : {}
  index.boards ??= []
  index.docs ??= []
  const registered = board.items.length > 0 && !index.boards.some((b) => b.id === LEGACY_BOARD)
  if (registered) {
    index.boards.push({ id: LEGACY_BOARD, title: board.title, description: "Boards and notes carried over from stavy.json (0.2)" })
    summary.push(`registered "${LEGACY_BOARD}" in ${CONTENT_DIR}/index.json`)
  }
  const removing = [m.boards?.length ? "boards[]" : null, m.notes?.length ? "notes[]" : null].filter(Boolean)
  delete m.boards
  delete m.notes
  if (removing.length) summary.push(`removes ${removing.join(" and ")} from stavy.json`)
  return { manifest: m, board, index, map, summary, changed: summary.length > 0 }
}

/**
 * The new stavy.json text. Taking out boards[] / notes[] only removes those
 * keys from the file as written (a small diff); --states rewrites a page, so
 * then the whole file is written out.
 */
export function manifestText(text, before, after, statesPage) {
  if (!statesPage) {
    try {
      let out = text
      for (const k of ["boards", "notes"]) if (k in before && !(k in after)) out = removeAt(out, [k])
      if (JSON.stringify(JSON.parse(out)) === JSON.stringify(after)) return out
    } catch {
      /* fall through to a full write */
    }
  }
  return JSON.stringify(after, null, 2) + "\n"
}

/** Is the git tree clean (tracked files)? null outside a repository. */
function treeIsClean(cwd) {
  try {
    return execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() === ""
  } catch {
    return null
  }
}

/** --decisions / --changelog: split the legacy single files into one file per entry. */
function migrateEntries(argv) {
  const write = argv.includes("--write")
  const kinds = ["decisions", "changelog"].filter((k) => argv.includes(`--${k}`))
  const di = argv.indexOf("--dir")
  // The installed script is given the manifest (public/stavy.json): the content folder sits next to it.
  const manifest = argv.find((a, i) => !a.startsWith("--") && argv[i - 1] !== "--dir" && /\.json$/i.test(a))
  const contentDir = resolve(di >= 0 ? argv[di + 1] : manifest ? join(dirname(resolve(manifest)), CONTENT_DIR) : findContentDir())
  const today = localDate() // only used when no heading in the file has a date
  const plans = kinds.map((k) => ({ kind: k, ...planKind(contentDir, k, today) }))
  console.log(`migrate${write ? "" : " (dry run)"}: ${contentDir}`)
  for (const p of plans) {
    const legacy = ENTRY_KINDS[p.kind].legacy
    if (p.missing) {
      console.log(`  · no ${legacy}: nothing to do for --${p.kind}`)
      continue
    }
    console.log(`  ${write ? "✓" : "·"} ${legacy} → ${p.entries.length} file(s) in ${ENTRY_KINDS[p.kind].dir}/${write ? "" : ", then renamed to " + legacy + ".migrated"}`)
    for (const e of p.entries) console.log(`      ${e.name}   from "${field(e.from, 120)}"${e.undated ? `   (no date in the heading: dated ${e.undated}, like its neighbour in the file)` : ""}`)
    for (const s of p.skipped) console.log(`      skipped: ${field(s, 160)}`)
  }
  if (!write) {
    console.log("\nNothing written. Re-run with --write to apply (commit first, so the change is reviewable). The old file is kept as <name>.md.migrated.")
    return
  }
  const clean = treeIsClean(dirname(contentDir))
  if (clean === false && !argv.includes("--allow-dirty")) {
    console.error("migrate: the git tree has uncommitted changes. Commit first so this change is reviewable, or pass --allow-dirty.")
    process.exitCode = 1
    return
  }
  try {
    for (const p of plans) if (!p.missing) applyPlan(contentDir, p)
  } catch (e) {
    console.error(`migrate: ${field(e?.message ?? e, 500)}`)
    process.exitCode = 1
    return
  }
  console.log("\nDone. The old files are kept next to the new ones as *.migrated; delete them once you have looked.")
}

function main() {
  const argv = process.argv.slice(2)
  if (argv.includes("--decisions") || argv.includes("--changelog")) return migrateEntries(argv)
  const write = argv.includes("--write")
  const si = argv.indexOf("--states")
  const statesPage = si >= 0 ? argv[si + 1] : undefined
  const positional = argv.filter((a, i) => !a.startsWith("--") && argv[i - 1] !== "--states")
  const manifestPath = resolve(positional[0] ?? (existsSync("stavy.json") ? "stavy.json" : "public/stavy.json"))
  const root = dirname(manifestPath)
  const contentDir = join(root, CONTENT_DIR)
  const readJson = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : undefined)

  const manifest = readJson(manifestPath)
  const boardPath = join(contentDir, "boards", `${LEGACY_BOARD}.json`)
  const indexPath = join(contentDir, "index.json")
  const mapPath = join(contentDir, "map.json")
  const result = migrate(manifest, { board: readJson(boardPath), index: readJson(indexPath), map: readJson(mapPath), statesPage })

  // comments.json → review rounds
  const legacyComments = join(contentDir, LEGACY_FILE)
  if (existsSync(legacyComments)) {
    if (write) {
      const r = migrateLegacy(contentDir)
      if (r?.ok) console.log(`migrate: ✓ ${r.comments} comment(s) from ${LEGACY_FILE} moved into ${CONTENT_DIR}/${ROUNDS_DIR}/ (${r.rounds.map((id) => id + ".json").join(", ") || "already there"}); ${LEGACY_FILE} removed`)
      else if (r) {
        console.error(`migrate: ${r.error}`)
        process.exitCode = 1
      }
    } else {
      let n = 0
      let files = []
      try {
        const raw = JSON.parse(readFileSync(legacyComments, "utf8"))
        const list = Array.isArray(raw) ? raw : (raw.comments ?? [])
        n = list.length
        files = legacyToRounds(list).map((r) => r.id + ".json")
      } catch {
        /* reported with --write */
      }
      console.log(`migrate (dry run): · ${n} comment(s) in ${LEGACY_FILE} would move into ${CONTENT_DIR}/${ROUNDS_DIR}/ (${files.join(", ")})`)
    }
  }

  if (!result.changed) {
    if (!existsSync(legacyComments) || write) console.log("migrate: nothing else to do — no legacy boards or notes in " + manifestPath)
    else console.log("\nNothing written. Re-run with --write to apply (commit first, so the change is reviewable).")
    return
  }
  console.log(`migrate${write ? "" : " (dry run)"}: ${manifestPath}`)
  for (const s of result.summary) console.log(`  ${write ? "✓" : "·"} ${s}`)
  if (!write) {
    console.log("\nNothing written. Re-run with --write to apply (commit first, so the change is reviewable).")
    return
  }
  mkdirSync(join(contentDir, "boards"), { recursive: true })
  if (result.board.items.length) writeFileSync(boardPath, formatBoard(result.board))
  if (result.map.items.length) writeFileSync(mapPath, formatBoard(result.map))
  writeFileSync(indexPath, JSON.stringify(result.index, null, 2) + "\n")
  writeFileSync(manifestPath, manifestText(readFileSync(manifestPath, "utf8"), manifest, result.manifest, statesPage))
  console.log("\nDone. Check the result with: npm run validate")
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
