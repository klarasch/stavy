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
import { realpathSync } from "node:fs"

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

const SOURCE_OBJ = /(fileName:\s*"[^"]*",\s*lineNumber:\s*)(\d+)(,\s*columnNumber:\s*)(\d+)/g

/**
 * The line numbers jsxDEV is given are those of the code its compiler saw, not
 * of the file on disk: @vitejs/plugin-react wraps components with a block of
 * refresh code first, which shifts every line by a fixed amount. Ask the
 * source map where the first (innermost, hence last-opened) call really begins,
 * and take that shift off. When anything doesn't add up the numbers are left
 * alone — the writer checks every position against the file before it edits.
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
  if (!seg || seg[2] + 1 !== Number(first[4])) return code
  const shift = Number(first[2]) - (seg[1] + 1)
  if (shift === 0 || shift < 0 || shift > 200) return code
  return code.replace(SOURCE_OBJ, (_m, a, line, b, col) => `${a}${Number(line) - shift}${b}${col}`)
}

const SOURCE_POS = /fileName:\s*("(?:[^"\\\n]|\\.)*"),\s*lineNumber:\s*(\d+),\s*columnNumber:\s*(\d+)/g

/** The source places in compiled code: Map<file, Set<"line:col">>. */
export function sourcePositions(code) {
  const out = new Map()
  for (const m of code.matchAll(SOURCE_POS)) {
    let file
    try {
      file = JSON.parse(m[1])
    } catch {
      continue
    }
    if (typeof file !== "string") continue
    if (!out.has(file)) out.set(file, new Set())
    out.get(file).add(`${m[2]}:${m[3]}`)
  }
  return out
}

const real = (f) => {
  try {
    return realpathSync(f)
  } catch {
    return f
  }
}

/**
 * @param {{ places?: Map<string, Set<string>> }} [opts]
 *   places: filled with the real path of each compiled app file → the "line:col" of its elements
 * @returns {import("vite").Plugin}
 */
export function sourceMapPlugin({ places } = {}) {
  return {
    name: "stavy-source-map",
    apply: "serve",
    enforce: "post",
    resolveId(id) {
      return id === RUNTIME_ID ? RESOLVED : null
    },
    load(id) {
      return id === RESOLVED ? RUNTIME_SOURCE : null
    },
    transform(code, id) {
      if (id.includes("/node_modules/") || id.startsWith("\0")) return null
      let out = rewriteRuntimeImport(code)
      if (!out) return null
      try {
        const map = this.getCombinedSourcemap?.()
        if (map?.mappings) out = correctLines(out, map.mappings)
      } catch {
        /* keep the numbers as given */
      }
      if (places) {
        // This module's places replace what an earlier compile of it said.
        const self = real(id.split("?")[0])
        places.set(self, new Set())
        for (const [file, set] of sourcePositions(out)) {
          const key = real(file)
          if (key !== self && !places.has(key)) places.set(key, new Set())
          set.forEach((p) => places.get(key).add(p))
        }
      }
      return { code: out, map: null }
    },
  }
}
