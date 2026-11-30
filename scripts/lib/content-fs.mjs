// Writing and deleting files under stavy-content/ for the dev plugin's
// /__stavy/content/* route. The path was already checked as text; here it is
// checked against the disk right before it is used: only a data or raster-image
// file name (a file written here is served from the app's own origin, by Vite
// with its own type table, so anything else might be run as a page), and no
// symlink in the way (a committed link must not turn a write into a write
// somewhere else).
import { existsSync, lstatSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { basename, dirname, extname, relative, resolve, isAbsolute } from "node:path"

/** The only kinds of file the viewer writes: data, text and raster images. Nothing a browser would run. */
export const ALLOWED_EXT = new Set([".json", ".md", ".txt", ".png", ".jpg", ".jpeg", ".webp", ".gif"])

/**
 * May a file with this name be written? Checked on the last path segment: plain
 * printable ASCII, an allowed extension (required), no trailing dot or space
 * (Windows drops them, `x.html.` would become `x.html`), no `..`.
 */
export function allowedName(file) {
  const name = basename(String(file))
  if (!name || name.length > 200) return false
  if (!/^[\x20-\x7e]+$/.test(name)) return false // control, non-ASCII, look-alike letters
  if (/[. ]$/.test(name) || name.includes("..") || /[\\/:*?"<>|]/.test(name)) return false
  const ext = extname(name).toLowerCase()
  return ext !== "" && ext !== name.toLowerCase() && ALLOWED_EXT.has(ext)
}

const inside = (root, p) => {
  const rel = relative(root, p)
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel)
}

/** The nearest existing ancestor of `p` (p itself when it exists), as a real path. */
function realAncestor(p) {
  let cur = p
  while (!existsSync(cur) && dirname(cur) !== cur) cur = dirname(cur)
  return realpathSync(cur)
}

/** The real path with the case the disk stores (macOS and Windows disks ignore case: `Rounds/` is `rounds/`). */
const realNative = (p) => {
  try {
    return realpathSync.native(p)
  } catch {
    return null
  }
}

/**
 * Is `file` the review rounds folder, inside it, or the old comments.json?
 * Those are changed only one operation at a time (POST /__stavy/rounds).
 * Compared as text without case, and by where the path really lands on disk
 * (the nearest existing ancestor), so neither `Rounds/x.json` on a
 * case-insensitive disk nor a link reaches them.
 */
export function isReviewPath(contentDir, file, roundsDir = "rounds", legacyFile = "comments.json") {
  const base = resolve(contentDir)
  const rel = relative(base, resolve(file)).split(/[\\/]/).join("/").toLowerCase()
  const rd = roundsDir.toLowerCase()
  if (rel === legacyFile.toLowerCase() || rel === rd || rel.startsWith(rd + "/")) return true
  const realRounds = realNative(resolve(base, roundsDir))
  const realLegacy = realNative(resolve(base, legacyFile))
  let cur = resolve(file)
  while (!existsSync(cur) && dirname(cur) !== cur) cur = dirname(cur)
  const real = realNative(cur)
  if (!real) return false
  const fold = (x) => x.toLowerCase()
  if (realLegacy && fold(real) === fold(realLegacy)) return true
  if (realRounds && (fold(real) === fold(realRounds) || fold(real).startsWith(fold(realRounds) + "/") || fold(real).startsWith(fold(realRounds) + "\\"))) return true
  return false
}

/**
 * Is `file` (already known to be lexically inside `contentDir`) safe to write or delete?
 * Returns an error message, or null.
 */
export function contentRefusal(contentDir, file) {
  const base = resolve(contentDir)
  if (!inside(base, resolve(file))) return "path must be inside stavy-content/"
  const realBase = existsSync(base) ? realpathSync(base) : null
  // The folder it lands in (the nearest one that exists) must really be inside the content folder.
  if (realBase) {
    const parent = realAncestor(dirname(file))
    if (parent !== realBase && !inside(realBase, parent)) return "a folder on this path is a link to somewhere outside stavy-content/"
  }
  if (existsSync(file) || isLink(file)) {
    if (isLink(file)) return "refusing to write through a symbolic link"
    if (realBase && !inside(realBase, realpathSync(file))) return "refusing to write outside stavy-content/"
  }
  if (!allowedName(file)) return `this file can not be written here: only ${[...ALLOWED_EXT].join(" ")} files with a plain name`
  return null
}

const isLink = (p) => {
  try {
    return lstatSync(p).isSymbolicLink()
  } catch {
    return false
  }
}

/** Write `body` to `file`, creating folders; throws with a reason when the target is not safe. */
export function writeContentFile(contentDir, file, body) {
  const bad = contentRefusal(contentDir, file)
  if (bad) throw new Error(bad)
  mkdirSync(dirname(file), { recursive: true })
  // mkdir may have followed a link that appeared a moment ago: look again right before the write.
  const again = contentRefusal(contentDir, file)
  if (again) throw new Error(again)
  // A second name for the same file (a hard link) would write through to wherever the other name is.
  if (existsSync(file) && lstatSync(file).nlink > 1) throw new Error("refusing to write a file that has more than one name (a hard link)")
  writeFileSync(file, body)
}

/** Remove one file (not a folder); a missing file is fine. */
export function deleteContentFile(contentDir, file) {
  if (!existsSync(file) && !isLink(file)) return
  const bad = contentRefusal(contentDir, file)
  if (bad) throw new Error(bad)
  rmSync(file)
}

