// Tweak on disk: the dev server's side of "Apply" (see tweak.mjs for the rewrite).
// Writes only to a .jsx/.tsx file inside the project root (symlinks resolved)
// that the dev server compiled for the app this session, and only at a place
// an element was compiled at (source-map.mjs keeps both); never under
// node_modules, .git, a dot-folder, tests, build output, or a config, test or
// spec file; and only what planTweak accepts. Plan answers with the line before
// and after only for such a place, so it reads nothing else of any file. Every
// write is kept so it can be undone, as long as the file is still exactly as
// the write left it.
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs"
import { extname, isAbsolute, relative, resolve, sep } from "node:path"
import { classifyCopy, planCatalog, planCopy, planTweak } from "./tweak.mjs"

const MAX_UNDO = 20
const MAX_CATALOG = 5 * 1024 * 1024

/** The refusal for a build whose positions Stavy could not read (source-map.mjs describeProblem). */
const buildProblem = (reason) => (reason ? { ok: false, code: "build", reason } : null)

/** Folders and names that are never the app's screens, even when compiled. */
const NOT_APP_DIR = /^(\..*|node_modules|tests?|__tests__|e2e|dist.*|build|coverage)$/i
const NOT_APP_FILE = /\.(config|test|spec)\.[^/]*$/i

/**
 * @param {string} root the project root
 * @param {{ places?: Map<string, Set<string>>, inGraph?: (realPath: string) => boolean, status?: { problems: Map<string, string>, whole: () => string | null } }} [opts] the files and "line:col" places the dev server compiled (source-map.mjs); nothing else is edited.
 *   `inGraph` says whether the file is part of the app's module graph (something imports it): a file that was only
 *   requested by URL is compiled too, but is not the app's. Without it, nothing is edited.
 *   `catalogFile`: () => the path of the string catalog the manifest names (or null). Read on every request, so the manifest stays the
 *   one source; the file must be a .json inside the project and is the only JSON this ever writes (plan and apply with edit.type "catalog").
 *   `status` (source-map.mjs createSourceStatus): when the build's compiled form could not be read, a refusal says that
 *   in plain words instead of "reload the page".
 */
export function createTweaker(root, { places = new Map(), inGraph = () => false, status, catalogFile = () => null } = {}) {
  const realRoot = realpathSync(resolve(root))
  /** @type {{ file: string, before: string, after: string, summary: string }[]} */
  const undo = []

  /** The file's real path when it may be edited, else a refusal. */
  const locate = (file) => {
    if (typeof file !== "string" || !file) return { ok: false, code: "path", reason: "no file given" }
    const abs = isAbsolute(file) ? file : resolve(realRoot, file)
    if (!existsSync(abs)) return { ok: false, code: "path", reason: "file not found" }
    const real = realpathSync(abs)
    const rel = relative(realRoot, real)
    if (rel.startsWith("..") || isAbsolute(rel)) return { ok: false, code: "path", reason: "outside the project" }
    const parts = rel.split(sep)
    if (parts.slice(0, -1).some((d) => NOT_APP_DIR.test(d)) || parts.at(-1).startsWith(".") || NOT_APP_FILE.test(parts.at(-1)))
      return { ok: false, code: "path", reason: "not the app's own file (tests, build output, configs and dot-folders are never edited)" }
    if (![".tsx", ".jsx"].includes(extname(real))) return { ok: false, code: "path", reason: "only .tsx and .jsx files are rewritten" }
    if (!places.has(real)) return buildProblem(status?.whole()) ?? { ok: false, code: "path", reason: "not a file this page was built from — reload the page" }
    if (!inGraph(real)) return { ok: false, code: "path", reason: "not a file this app imports — reload the page" }
    return { ok: true, real, rel: rel.split(sep).join("/") }
  }

  /** The string catalog the manifest points to: its real path, text and parsed form; null when there is none, or it can't be edited. */
  const catalog = () => {
    const f = catalogFile()
    if (typeof f !== "string" || !f || !existsSync(f)) return null
    const real = realpathSync(f)
    const rel = relative(realRoot, real)
    if (rel.startsWith("..") || isAbsolute(rel) || extname(real) !== ".json") return null
    const parts = rel.split(sep)
    if (parts.slice(0, -1).some((d) => NOT_APP_DIR.test(d)) || parts.at(-1).startsWith(".")) return null
    if (statSync(real).size > MAX_CATALOG) return null
    const text = readFileSync(real, "utf8")
    try {
      return { real, rel: rel.split(sep).join("/"), text, parsed: JSON.parse(text) }
    } catch {
      return null
    }
  }
  const field = (q) => {
    const bad = (m) => ({ ok: false, code: "unsupported", reason: m })
    if (typeof q.field !== "string") return bad("no field given")
    if (typeof q.rendered !== "string" || q.rendered.length > 2000) return bad("rendered must be a string")
    if (q.locale != null && (typeof q.locale !== "string" || q.locale.length > 60)) return bad("locale must be a string")
    return null
  }
  /** The compiled place a request points at (file and element), or a refusal. */
  const place = ({ file, line, col }) => {
    const at = locate(file)
    if (!at.ok) return at
    if (!Number.isInteger(line) || !Number.isInteger(col) || line < 1 || col < 1) return { ok: false, code: "position", reason: "no position" }
    if (!places.get(at.real)?.has(`${line}:${col}`))
      return buildProblem(status?.problems.get(at.real) ?? status?.whole()) ?? { ok: false, code: "position", reason: "no element was built from that place — reload the page and select again" }
    return at
  }
  const keep = (file, before, after, summary) => {
    writeFileSync(file, after)
    undo.push({ file, before, after, summary })
    if (undo.length > MAX_UNDO) undo.shift()
  }

  return {
    /**
     * Where the text of one field of the element written at file:line:col comes from (tweak.mjs classifyCopy). Reads nothing but that
     * file, and only at a place the dev server compiled an element at; answers with kind and reason, never with source lines.
     */
    copy(q) {
      const bad = field(q)
      if (bad) return bad
      const at = place(q)
      if (!at.ok) return at
      const cat = catalog()
      const r = classifyCopy(readFileSync(at.real, "utf8"), { line: q.line, col: q.col, tag: q.tag }, { field: q.field, rendered: q.rendered, locale: q.locale, catalog: cat?.parsed ?? null })
      return r.ok && r.kind === "catalog" ? { ...r, file: cat.rel } : r
    },
    /**
     * Change a catalog entry: edit = { type: "catalog", field, key, locale, from, to }. The element at file:line:col must read that
     * entry the way the page shows it (classifyCopy says "catalog" for exactly that key and locale), so this is never a general
     * catalog editor; the file is the manifest's, and planCatalog accepts an existing key and plain text only.
     */
    catalog(q, dryRun) {
      const e = q.edit
      const bad = field({ field: e?.field, rendered: e?.from, locale: e?.locale })
      if (bad) return bad
      const at = place(q)
      if (!at.ok) return at
      const cat = catalog()
      if (!cat) return { ok: false, code: "catalog", reason: "this workspace has no string catalog that can be edited (the manifest’s `strings` file, a .json inside the project)" }
      const seen = classifyCopy(readFileSync(at.real, "utf8"), { line: q.line, col: q.col, tag: q.tag }, { field: e.field, rendered: e.from, locale: e.locale, catalog: cat.parsed })
      if (!seen.ok) return seen
      if (seen.kind !== "catalog" || seen.key !== e.key || seen.locale !== e.locale) return { ok: false, code: "mismatch", reason: "that element does not show this catalog entry" }
      const plan = planCatalog(cat.text, e)
      if (!plan.ok) return plan
      const out = { ok: true, file: cat.rel, line: plan.line, before: plan.before, after: plan.after, locale: e.locale, key: e.key }
      if (dryRun) return out
      keep(cat.real, cat.text, plan.text, `${cat.rel}:${plan.line}`)
      return { ...out, canUndo: true }
    },
    /** dryRun: say what would change, write nothing. */
    run({ file, line, col, tag, edit }, dryRun) {
      if (edit?.type === "catalog") return this.catalog({ file, line, col, tag, edit }, dryRun)
      const at = locate(file)
      if (!at.ok) return at
      if (!Number.isInteger(line) || !Number.isInteger(col) || line < 1 || col < 1) return { ok: false, code: "position", reason: "no position" }
      if (!places.get(at.real)?.has(`${line}:${col}`))
        return buildProblem(status?.problems.get(at.real) ?? status?.whole()) ?? { ok: false, code: "position", reason: "no element was built from that place — reload the page and select again" }
      const text = readFileSync(at.real, "utf8")
      const plan = (edit?.type === "text" ? planCopy : planTweak)(text, { line, col, tag }, edit)
      if (!plan.ok) return plan
      const out = { ok: true, file: at.rel, line: plan.line, before: plan.before, after: plan.after }
      if (dryRun) return out
      keep(at.real, text, plan.text, `${at.rel}:${plan.line}`)
      return { ...out, canUndo: true }
    },
    /** Put back the last write, if the file has not changed since. */
    undo() {
      const last = undo[undo.length - 1]
      if (!last) return { ok: false, code: "nothing", reason: "nothing to undo" }
      if (readFileSync(last.file, "utf8") !== last.after) return { ok: false, code: "changed", reason: "the file changed since — undo it in your editor" }
      writeFileSync(last.file, last.before)
      undo.pop()
      return { ok: true, undone: last.summary, canUndo: undo.length > 0 }
    },
    canUndo: () => undo.length > 0,
  }
}
