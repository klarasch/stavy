// Tweak on disk: the dev server's side of "Apply" (see tweak.mjs for the rewrite).
// Writes only to a .jsx/.tsx file inside the project root (symlinks resolved),
// never under node_modules or .git, and only what planTweak accepts. Every
// write is kept so it can be undone, as long as the file is still exactly as
// the write left it.
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { extname, isAbsolute, relative, resolve, sep } from "node:path"
import { planTweak } from "./tweak.mjs"

const MAX_UNDO = 20

/** @param {string} root the project root */
export function createTweaker(root) {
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
    if (parts.includes("node_modules") || parts.includes(".git")) return { ok: false, code: "path", reason: "not the app's own file" }
    if (![".tsx", ".jsx"].includes(extname(real))) return { ok: false, code: "path", reason: "only .tsx and .jsx files are rewritten" }
    return { ok: true, real, rel: rel.split(sep).join("/") }
  }

  return {
    /** dryRun: say what would change, write nothing. */
    run({ file, line, col, tag, edit }, dryRun) {
      const at = locate(file)
      if (!at.ok) return at
      if (!Number.isInteger(line) || !Number.isInteger(col) || line < 1 || col < 1) return { ok: false, code: "position", reason: "no position" }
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
