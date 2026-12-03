// Tweak on disk: the dev server's side of "Apply" (see tweak.mjs for the rewrite).
// Writes only to a .jsx/.tsx file inside the project root (symlinks resolved)
// that the dev server compiled for the app this session, and only at a place
// an element was compiled at (source-map.mjs keeps both); never under
// node_modules, .git, a dot-folder, tests, build output, or a config, test or
// spec file; and only what planTweak accepts. Plan answers with the line before
// and after only for such a place, so it reads nothing else of any file. Every
// write is kept so it can be undone, as long as the file is still exactly as
// the write left it.
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { extname, isAbsolute, relative, resolve, sep } from "node:path"
import { planTweak } from "./tweak.mjs"

const MAX_UNDO = 20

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
 *   `status` (source-map.mjs createSourceStatus): when the build's compiled form could not be read, a refusal says that
 *   in plain words instead of "reload the page".
 */
export function createTweaker(root, { places = new Map(), inGraph = () => false, status } = {}) {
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

  return {
    /** dryRun: say what would change, write nothing. */
    run({ file, line, col, tag, edit }, dryRun) {
      const at = locate(file)
      if (!at.ok) return at
      if (!Number.isInteger(line) || !Number.isInteger(col) || line < 1 || col < 1) return { ok: false, code: "position", reason: "no position" }
      if (!places.get(at.real)?.has(`${line}:${col}`))
        return buildProblem(status?.problems.get(at.real) ?? status?.whole()) ?? { ok: false, code: "position", reason: "no element was built from that place — reload the page and select again" }
      const text = readFileSync(at.real, "utf8")
      const plan = planTweak(text, { line, col, tag }, edit)
      if (!plan.ok) return plan
      const out = { ok: true, file: at.rel, line: plan.line, before: plan.before, after: plan.after }
      if (dryRun) return out
      writeFileSync(at.real, plan.text)
      undo.push({ file: at.real, before: text, after: plan.text, summary: `${at.rel}:${plan.line}` })
      if (undo.length > MAX_UNDO) undo.shift()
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
