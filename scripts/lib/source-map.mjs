// Where an element was written — dev server only.
//
// React's dev JSX runtime is called as jsxDEV(type, props, key, isStatic, source, self)
// with the file, line and column of every `<Tag …>` in the code. React 18 kept
// that as `fiber._debugSource`; React 19 dropped it, but the call and its
// `source` argument are still there. So this plugin does not read React's
// internals: it swaps the app's own `react/jsx-dev-runtime` import for a thin
// wrapper that calls the real one and remembers, per created element's props
// object, where it was written. A WeakMap, so nothing is added to the DOM, no
// prop is injected, and nothing changes for the app's code or its conventions.
//
// The viewer reads the map from the frame's window (`__stavySources`); a fiber's
// `memoizedProps` is that same props object, for host elements and components alike.
// Only the app's own files are rewritten (node_modules are not), so a kit
// component's inside is never mapped, only the place the app used it.
//
// Dev only: `apply: "serve"`. A built or published prototype carries none of it.
//
// It also keeps, per file, the places (line:col) an element was compiled at this
// session: the tweak endpoint edits only those files, at only those places, so
// it can not be pointed at a test, a config, a file the app never loaded, or
// any other line of a file (scripts/lib/tweak-fs.mjs).
import { readFileSync, realpathSync } from "node:fs"
import nodePath from "node:path"

export const RUNTIME_ID = "virtual:stavy-jsx-dev-runtime"
const RESOLVED = "\0" + RUNTIME_ID

export const RUNTIME_SOURCE = `import * as real from "react/jsx-dev-runtime"
export const Fragment = real.Fragment
const map = (globalThis.__stavySources ||= new WeakMap())
export function jsxDEV(type, props, key, isStatic, source, self) {
  const el = real.jsxDEV(type, props, key, isStatic, source, self)
  if (source && el && el.props && typeof el.props === "object") map.set(el.props, { file: source.fileName, line: source.lineNumber, col: source.columnNumber })
  return el
}
`

/** Point the dev JSX runtime import at the wrapper. Returns null when the code has none. */
export function rewriteRuntimeImport(code) {
  if (!code.includes("react/jsx-dev-runtime")) return null
  return code.replace(/(from\s*)(["'])react\/jsx-dev-runtime\2/g, `$1"${RUNTIME_ID}"`)
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

/** Decode a source map's `mappings` into, per generated line, [genCol, srcLine, srcCol] segments (0-based). */
export function decodeMappings(mappings) {
  let srcLine = 0
  let srcCol = 0
  return mappings.split(";").map((group) => {
    let genCol = 0
    const segs = []
    for (const part of group.split(",")) {
      if (!part) continue
      const nums = []
      let shift = 0
      let value = 0
      for (const ch of part) {
        const d = B64.indexOf(ch)
        value += (d & 31) << shift
        if (d & 32) shift += 5
        else {
          nums.push(value & 1 ? -(value >> 1) : value >> 1)
          value = 0
          shift = 0
        }
      }
      genCol += nums[0]
      if (nums.length >= 4) {
        srcLine += nums[2]
        srcCol += nums[3]
        segs.push([genCol, srcLine, srcCol])
      }
    }
    return segs
  })
}

// A source object as React's dev JSX transform writes it: `fileName: …, lineNumber: n, columnNumber: n`.
// Compilers differ in the fileName: esbuild (Vite 5–7 with @vitejs/plugin-react 4) writes the path as a
// literal; Babel and oxc (Vite 8, plugin-react 6) write `fileName: _jsxFileName` and declare
// `var _jsxFileName = "/abs/path"` once at the top of the module. Both are read; anything else is
// reported (readPositions().unknown), never guessed.
const STR = String.raw`"(?:[^"\\\n]|\\.)*"`
const IDENT = String.raw`[A-Za-z_$][\w$]*`
const SOURCE_OBJ = new RegExp(String.raw`(fileName:\s*)(${STR}|${IDENT})(,\s*lineNumber:\s*)(\d+)(,\s*columnNumber:\s*)(\d+)`, "g")
/** Any source object, whatever its fileName is: what readPositions must account for. */
const ANY_SOURCE_OBJ = /\bfileName:\s*([^\n]{0,200}?),\s*lineNumber:\s*\d+,\s*columnNumber:\s*\d+/g
const DEV_CALL = /jsxDEV\s*\(/g

/**
 * The line numbers jsxDEV is given are those of the code its compiler saw, not
 * of the file on disk: @vitejs/plugin-react before v6 wraps components with a
 * block of refresh code first, which shifts every line by a fixed amount. Ask
 * the source map where the first (innermost, hence last-opened) call really
 * begins, and take that shift off. When anything doesn't add up the numbers are
 * left alone — the writer checks every position against the file before it edits.
 */
export function correctLines(code, mappings) {
  const first = new RegExp(SOURCE_OBJ.source).exec(code)
  if (!first) return code
  const start = code.lastIndexOf("jsxDEV(", first.index)
  if (start < 0) return code
  const before = code.slice(0, start)
  const genLine = before.split("\n").length - 1
  const genCol = start - (before.lastIndexOf("\n") + 1)
  const segs = decodeMappings(mappings)[genLine] ?? []
  // The last mapping at or before the call's start, and it has to agree on the column.
  const seg = segs.filter((s) => s[0] <= genCol + 1).pop()
  if (!seg || seg[2] + 1 !== Number(first[6])) return code
  const shift = Number(first[4]) - (seg[1] + 1)
  if (shift === 0 || shift < 0 || shift > 200) return code
  return code.replace(SOURCE_OBJ, (_m, a, file, b, line, c, col) => `${a}${file}${b}${Number(line) - shift}${c}${col}`)
}

const str = (lit) => {
  try {
    const v = JSON.parse(lit)
    return typeof v === "string" ? v : null
  } catch {
    return null
  }
}

/**
 * The string a module-level `var|let|const name = "…"` gives `name`, or null:
 * only when it is declared exactly once, from a plain string literal, and never
 * assigned again. A name set from anything else is not followed.
 */
function resolveName(code, name) {
  const n = name.replace(/\$/g, "\\$")
  const decls = [...code.matchAll(new RegExp(String.raw`(?:^|[;\n])[ \t]*(?:var|let|const)[ \t]+${n}[ \t]*=[ \t]*(${STR})[ \t]*(?=;|\r?\n|$)`, "g"))]
  const anyDecl = code.match(new RegExp(String.raw`(?<![\w$.])(?:var|let|const)\s+${n}(?![\w$])`, "g")) ?? []
  const assigns = code.match(new RegExp(String.raw`(?<![\w$.])${n}\s*=(?!=)`, "g")) ?? []
  if (decls.length !== 1 || anyDecl.length !== 1 || assigns.length !== 1) return null
  return str(decls[0][1])
}

/** A short, printable account of a form we could not read, for the refusal and /__stavy/health. */
const shapeOf = (s) => {
  const t = s.replace(/\s+/g, " ").replace(/[^\x20-\x7e]/g, "?").trim()
  return t.length > 60 ? t.slice(0, 57) + "..." : t
}

/**
 * The source places in compiled code, as its compiler wrote them.
 * @returns {{ files: Map<string, Set<string>>, unknown: string[] }}
 *   files: fileName (as written, unresolved) → "line:col"; unknown: the forms it could not read
 */
export function readPositions(code) {
  const files = new Map()
  const unknown = []
  const names = new Map()
  const read = new Set()
  for (const m of code.matchAll(SOURCE_OBJ)) {
    const expr = m[2]
    let file
    if (expr.startsWith('"')) file = str(expr)
    else {
      if (!names.has(expr)) names.set(expr, resolveName(code, expr))
      file = names.get(expr)
    }
    if (typeof file !== "string") continue
    read.add(m.index)
    if (!files.has(file)) files.set(file, new Set())
    files.get(file).add(`${m[4]}:${m[6]}`)
  }
  let objects = 0
  for (const m of code.matchAll(ANY_SOURCE_OBJ)) {
    objects++
    if (read.has(m.index)) continue
    const shape = shapeOf(`fileName: ${m[1]}`)
    if (!unknown.includes(shape)) unknown.push(shape)
  }
  if (!objects && (code.match(DEV_CALL)?.length ?? 0) > 0) unknown.push("jsxDEV calls with no source position")
  return { files, unknown }
}

/** The source places in compiled code: Map<fileName, Set<"line:col">> (see readPositions). */
export function sourcePositions(code) {
  return readPositions(code).files
}

/**
 * The module's own file, when a fileName names it: an absolute path, or one
 * relative to the project root (`src/App.tsx`, `/src/App.tsx`), resolving
 * (symlinks too) to exactly `self` and to a file inside `root`. Anything else —
 * another file, a path outside the project, through `..` or not — is null.
 * @param {string} file
 * @param {{ root: string, self: string, path?: typeof import("node:path"), real?: (f: string) => string }} at
 */
export function sourceFileFor(file, { root, self, path = nodePath, real = realOr }) {
  if (typeof file !== "string" || !file || /[\0\r\n]/.test(file)) return null
  const candidates = path.isAbsolute(file) ? [path.resolve(file)] : []
  if (!path.isAbsolute(file) || /^[\\/][^\\/]/.test(file)) candidates.push(path.resolve(root, file.replace(/^[\\/]+/, "")))
  for (const c of candidates) {
    const r = real(c)
    if (r !== self) continue
    const rel = path.relative(root, r)
    if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) return r
  }
  return null
}

/** The refusal when the build's form is not one Stavy reads. */
export function describeProblem(versions = {}, shape = null) {
  const v = (x) => x ?? "(version unknown)"
  return `Stavy could not read source positions from this build: Vite ${v(versions.vite)} / plugin-react ${v(versions.pluginReact)} produces a form it does not know${shape ? ` (${shape})` : ""}; Apply is off, "Suggest change" still works`
}

/** What the dev server learned this session about reading positions; shared with the tweak endpoint and /__stavy/health. */
export function createSourceStatus() {
  return {
    /** real paths of the app's modules compiled with the dev JSX runtime */
    modules: new Set(),
    /** those with at least one position read */
    readable: new Set(),
    /** real path → the refusal for a module with a form Stavy could not read */
    problems: new Map(),
    versions: /** @type {{ vite?: string, pluginReact?: string }} */ ({}),
    /** the refusal to give for a file with no recorded place, when nothing at all could be read */
    whole() {
      return this.readable.size === 0 && this.problems.size ? this.problems.values().next().value : null
    },
    summary() {
      return { modules: this.modules.size, readable: this.readable.size, problem: this.problems.size ? this.problems.values().next().value : null, ...this.versions }
    },
  }
}

/** The versions of Vite and the React plugin installed for `root` (node_modules, walking up). */
export function toolVersions(root) {
  const find = (name) => {
    for (let dir = nodePath.resolve(root); ; dir = nodePath.dirname(dir)) {
      try {
        return JSON.parse(readFileSync(nodePath.join(dir, "node_modules", name, "package.json"), "utf8")).version
      } catch {
        /* keep looking */
      }
      if (nodePath.dirname(dir) === dir) return undefined
    }
  }
  const swc = find("@vitejs/plugin-react-swc")
  const react = find("@vitejs/plugin-react")
  return { vite: find("vite"), pluginReact: react ?? (swc ? `swc ${swc}` : undefined) }
}

function realOr(f) {
  try {
    return realpathSync(f)
  } catch {
    return f
  }
}
const real = realOr

/**
 * @param {{ places?: Map<string, Set<string>>, status?: ReturnType<typeof createSourceStatus>, root?: string }} [opts]
 *   places: filled with the real path of each compiled app file → the "line:col" of its elements; a module
 *           records places only in its own file, and only when that file is inside `root`
 *   status: what could and could not be read (see createSourceStatus)
 *   root:   the project root (default: the working directory)
 * @returns {import("vite").Plugin}
 */
export function sourceMapPlugin({ places, status = createSourceStatus(), root = process.cwd() } = {}) {
  const realRoot = real(nodePath.resolve(root))
  const inside = (f) => {
    const rel = nodePath.relative(realRoot, f)
    return !!rel && !rel.startsWith("..") && !nodePath.isAbsolute(rel)
  }
  // Vite's own prebundle folder (node_modules/.vite by default, but it can be set anywhere): never the app's code.
  let cacheDir = null
  return {
    name: "stavy-source-map",
    apply: "serve",
    enforce: "post",
    configResolved(config) {
      Object.assign(status.versions, toolVersions(config?.root ?? root))
      if (config?.cacheDir) cacheDir = real(nodePath.resolve(config.cacheDir))
    },
    resolveId(id) {
      return id === RUNTIME_ID ? RESOLVED : null
    },
    load(id) {
      return id === RESOLVED ? RUNTIME_SOURCE : null
    },
    transform(code, id) {
      if (id.includes("/node_modules/") || id.startsWith("\0")) return null
      let out = rewriteRuntimeImport(code)
      if (!out || out === code) return null // no import of the dev runtime (only a mention of it)
      try {
        const map = this.getCombinedSourcemap?.()
        if (map?.mappings) out = correctLines(out, map.mappings)
      } catch {
        /* keep the numbers as given */
      }
      const self = real(id.split("?")[0])
      const inCache = cacheDir && (self === cacheDir || self.startsWith(cacheDir + nodePath.sep))
      if (places && inside(self) && !inCache) {
        // This module's places replace what an earlier compile of it said; it may name only itself.
        const mine = new Set()
        const read = readPositions(out)
        let elsewhere = false
        for (const [file, set] of read.files) {
          if (sourceFileFor(file, { root: realRoot, self }) === self) set.forEach((p) => mine.add(p))
          else elsewhere = true
        }
        places.set(self, mine)
        // Only the files a tweak may edit count towards the status (tweak-fs.mjs).
        if (!/\.[jt]sx$/i.test(self)) return { code: out, map: null }
        status.modules.add(self)
        if (mine.size) status.readable.add(self)
        else status.readable.delete(self)
        const shape = read.unknown[0] ?? (elsewhere && !mine.size ? "fileName: a path that is not this module's file" : null)
        if (shape) status.problems.set(self, describeProblem(status.versions, shape))
        else status.problems.delete(self)
      }
      return { code: out, map: null }
    },
  }
}
