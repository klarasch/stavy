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
/** JSON files that are config, packages or Stavy's own data: never a string catalog, whatever the manifest says. */
const NOT_CATALOG = /^(package|package-lock|composer|deno|stavy|npm-shrinkwrap)\.json$|\.config\.json$|^[tj]sconfig.*\.json$/i

/** The file's text when it is valid UTF-8 (then the bytes written back outside the edit are the same), else null. */
function readUtf8(file) {
  const buf = readFileSync(file)
  const text = buf.toString("utf8")
  return Buffer.from(text, "utf8").equals(buf) ? { buf, text } : null
}
const notUtf8 = { ok: false, code: "encoding", reason: "this file is not UTF-8, so it can not be rewritten without changing other bytes" }

/** { locale: { key: text } } and nothing else: every top-level value an object, every value inside it a string. */
const catalogShape = (c) =>
  !!c && typeof c === "object" && !Array.isArray(c) &&
  Object.values(c).every((t) => !!t && typeof t === "object" && !Array.isArray(t) && Object.values(t).every((v) => typeof v === "string"))

/**
 * @param {string} root the project root
 * @param {{ places?: Map<string, Set<string>>, inGraph?: (realPath: string) => boolean, status?: { problems: Map<string, string>, whole: () => string | null } }} [opts] the files and "line:col" places the dev server compiled (source-map.mjs); nothing else is edited.
 *   `inGraph` says whether the file is part of the app's module graph (something imports it): a file that was only
 *   requested by URL is compiled too, but is not the app's. Without it, nothing is edited.
 *   `catalogFile`: () => the path of the string catalog the manifest names (or null). Read on every request, so the manifest stays the
 *   one source; the file must be a .json inside the project and is the only JSON this ever writes (plan and apply with edit.type "catalog").
 *   It is refused by name when it is a config or package file (package.json, tsconfig*.json, *.config.json, stavy.json, ...) or under
 *   stavy-content/rounds/, and when it is not { locale: { key: text } } throughout.
 *   `catalogLocales`: () => the locale ids of the manifest's locale dimension (or null when it has none); when given, a catalog write
 *   must name one of them.
 *   `status` (source-map.mjs createSourceStatus): when the build's compiled form could not be read, a refusal says that
 *   in plain words instead of "reload the page".
 */
export function createTweaker(root, { places = new Map(), inGraph = () => false, status, catalogFile = () => null, catalogLocales = () => null } = {}) {
  const realRoot = realpathSync(resolve(root))
  /** @type {{ file: string, before: Buffer, after: Buffer, summary: string }[]} */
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
    if (parts.slice(0, -1).some((d) => NOT_APP_DIR.test(d)) || parts.at(-1).startsWith(".") || NOT_CATALOG.test(parts.at(-1))) return null
    if (parts.length >= 3 && parts[0] === "stavy-content" && parts[1] === "rounds") return null
    if (statSync(real).size > MAX_CATALOG) return null
    const read = readUtf8(real)
    if (!read) return null
    try {
      const parsed = JSON.parse(read.text)
      return catalogShape(parsed) ? { real, rel: rel.split(sep).join("/"), text: read.text, buf: read.buf, parsed } : null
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
  /** Write, and keep the original bytes (a Buffer) for undo. */
  const keep = (file, before, after, summary) => {
    writeFileSync(file, after)
    undo.push({ file, before, after: Buffer.from(after, "utf8"), summary })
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
      const src = readUtf8(at.real)
      if (!src) return notUtf8
      const cat = catalog()
      const r = classifyCopy(src.text, { line: q.line, col: q.col, tag: q.tag }, { field: q.field, rendered: q.rendered, locale: q.locale, catalog: cat?.parsed ?? null })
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
      if (!cat) return { ok: false, code: "catalog", reason: "this workspace has no string catalog that can be edited (the manifest’s `strings` file: a .json inside the project shaped { locale: { key: text } }, not a config or package file)" }
      const locales = catalogLocales()
      if (Array.isArray(locales) && !locales.includes(e.locale)) return { ok: false, code: "catalog", reason: "that locale is not one of the manifest’s locales" }
      const src = readUtf8(at.real)
      if (!src) return notUtf8
      const seen = classifyCopy(src.text, { line: q.line, col: q.col, tag: q.tag }, { field: e.field, rendered: e.from, locale: e.locale, catalog: cat.parsed })
      if (!seen.ok) return seen
      if (seen.kind !== "catalog" || seen.key !== e.key || seen.locale !== e.locale) return { ok: false, code: "mismatch", reason: "that element does not show this catalog entry" }
      const plan = planCatalog(cat.text, e)
      if (!plan.ok) return plan
      const out = { ok: true, file: cat.rel, line: plan.line, before: plan.before, after: plan.after, locale: e.locale, key: e.key }
      if (dryRun) return out
      keep(cat.real, cat.buf, plan.text, `${cat.rel}:${plan.line}`)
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
      const src = readUtf8(at.real)
      if (!src) return notUtf8
      const text = src.text
      const plan = (edit?.type === "text" ? planCopy : planTweak)(text, { line, col, tag }, edit)
      if (!plan.ok) return plan
      const out = { ok: true, file: at.rel, line: plan.line, before: plan.before, after: plan.after }
      if (dryRun) return out
      keep(at.real, src.buf, plan.text, `${at.rel}:${plan.line}`)
      return { ...out, canUndo: true }
    },
    /** Put back the last write, if the file has not changed since. */
    undo() {
      const last = undo[undo.length - 1]
      if (!last) return { ok: false, code: "nothing", reason: "nothing to undo" }
      if (!existsSync(last.file) || !readFileSync(last.file).equals(last.after)) return { ok: false, code: "changed", reason: "the file changed since — undo it in your editor" }
      writeFileSync(last.file, last.before)
      undo.pop()
      return { ok: true, undone: last.summary, canUndo: undo.length > 0 }
    },
    canUndo: () => undo.length > 0,
  }
}
