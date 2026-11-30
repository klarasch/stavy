#!/usr/bin/env node
// Generate Playwright specs from scenarios: one test per scenario, one step per
// scenario step. Each step opens the prototype's own URL for that state (the
// page's url template, filled), asserts the semantic target is visible, clicks
// it, and — where the prototype is wired (fidelity ≠ static) — asserts the
// next step's state is reached (the app URL must match the next step's template).
//
//   node scripts/gen-tests.mjs [manifest.json] [--out tests/scenarios]
//
// Run with `npx playwright test` (playwright.config.ts starts the dev server).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { resolve, sep } from "node:path"

const args = process.argv.slice(2)
const outAt = args.indexOf("--out")
const out = resolve((outAt >= 0 && args[outAt + 1]) || "tests/scenarios")
// The manifest is the first argument that is not an option (or the value of --out); default ./stavy.json.
const manifestArg = args.find((a, i) => !a.startsWith("--") && !(outAt >= 0 && i === outAt + 1))
const m = JSON.parse(readFileSync(resolve(manifestArg || "stavy.json"), "utf8"))
mkdirSync(out, { recursive: true })
const page = new Map(m.pages.map((p) => [p.id, p]))
const resolveDims = (p, o = {}) => Object.fromEntries(Object.keys(p.dimensions ?? {}).map((d) => [d, o[d] ?? p.defaults?.[d] ?? p.dimensions[d][0]]))
const appBase = (m.viewer?.app && !/^https?:/.test(m.viewer.app) ? m.viewer.app : "").replace(/\/+$/, "")
const url = (pid, dims) => {
  const p = page.get(pid)
  const filled = p.url.replace(/\{([a-zA-Z0-9_-]+)\}/g, (_, d) => encodeURIComponent(dims[d] ?? ""))
  return /^[a-z]+:\/\//i.test(filled) ? filled : `${appBase}${filled.startsWith("/") ? "" : "/"}${filled}`
}
const TARGET_ATTRS = m.viewer?.targetAttrs?.length ? m.viewer.targetAttrs : ["data-proto", "data-testid"]
const BARE = /^[A-Za-z][\w:.-]*$/
const selectorFor = (t) => (BARE.test(t) ? TARGET_ATTRS.map((a) => `[${a}="${t.replace(/["\\]/g, "\\$&")}"]`).join(", ") : t)
// Regex a URL must match to be "at" a page state: the path literal with {dim} → value, then the query in
// any order. A param whose value is the page default may be absent (prototypes routinely omit defaults),
// but if present it must match; a param at a non-default value must be present.
const stateRegex = (pid, dims) => {
  const p = page.get(pid)
  const [pathT, queryT = ""] = p.url.split("?")
  const q = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const path = q(`${appBase}${pathT.startsWith("/") ? "" : "/"}${pathT}`).replace(/\\\{([a-zA-Z0-9_-]+)\\\}/g, (_, d) => q(encodeURIComponent(dims[d] ?? "")))
  const defaultOf = (d) => p.defaults?.[d] ?? p.dimensions?.[d]?.[0]
  const params = [...new URLSearchParams(queryT)].map(([k, v]) => {
    const dm = v.match(/^\{([a-zA-Z0-9_-]+)\}$/)
    const val = q(encodeURIComponent(dm ? dims[dm[1]] ?? "" : v))
    const atDefault = dm && dims[dm[1]] === defaultOf(dm[1])
    // present-and-equal: k=val at the start of the query or after an &
    const present = `(?:(?:[^#]*&)?${q(k)}=${val}(?:&|#|$))`
    // absent: no "k=" anywhere in the query
    const absent = `(?![^#]*(?:^|&)${q(k)}=)`
    return atDefault ? `(?=${present}|${absent})` : `(?=${present})`
  })
  const anyAtNonDefault = [...new URLSearchParams(queryT)].some(([, v]) => {
    const dm = v.match(/^\{([a-zA-Z0-9_-]+)\}$/)
    return dm ? dims[dm[1]] !== defaultOf(dm[1]) : true
  })
  const query = `\\?${params.join("")}[^#]*`
  return `${path}\\/?(?:${query})${anyAtNonDefault ? "" : "?"}(?:#.*)?$`
}
// Manifest text is data. Every string literal goes through js() (a JSON string, with the two line
// separators escaped too) and only one-line text goes into a // comment, so no field can end the
// literal or the comment and become code.
const js = (s) => JSON.stringify(String(s ?? "")).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")
const oneLine = (s) => String(s ?? "").replace(/[\r\n\u2028\u2029]+/g, " ")
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/

let n = 0
for (const sc of m.scenarios ?? []) {
  const file = resolve(out, `${sc.id}.spec.ts`)
  if (typeof sc.id !== "string" || !ID.test(sc.id) || !file.startsWith(out + sep)) {
    console.error(`skipped a scenario: its id ${js(oneLine(sc.id).slice(0, 60))} is not lowercase words joined by "-"`)
    process.exitCode = 1
    continue
  }
  const L = [
    `// Generated from stavy.json — scenario "${sc.id}". Regenerate with \`npm run gen:tests\`.`,
    `import { test, expect } from "@playwright/test"`,
    "",
    ...(sc.refs?.length ? [`// refs: ${oneLine(sc.refs.join(", "))}`] : []),
    `test.describe(${js(sc.label)}, () => {`,
  ]
  sc.steps.forEach((st, i) => {
    const p = page.get(st.page)
    if (!p) return
    // A `via: "click"` step has no URL of its own (a menu, a spinner): it is
    // checked inside the test of the step whose click leads to it.
    if (st.via === "click" && i > 0) {
      L.push(`  // ${i + 1}. ${oneLine(st.title)}: reached by the click in step ${i}, checked there`, "")
      return
    }
    const dims = resolveDims(p, st.dims)
    // Follow the click-only steps after this one; `next` is the first step with a URL.
    let j = i + 1
    const between = []
    while (sc.steps[j]?.via === "click") between.push(sc.steps[j++])
    const next = sc.steps[j]
    const nextPage = next && page.get(next.page)
    const fidelity = p.fidelity ?? "static"
    L.push(`  test(${js(`${i + 1}. ${st.title}`)}, async ({ page }) => {`)
    L.push(`    await page.goto(${js(url(p.id, dims))})`)
    if (st.target) {
      L.push(`    const target = page.locator(${JSON.stringify(selectorFor(st.target))}).first()`)
      L.push(`    await expect(target, ${js(st.note ?? st.title)}).toBeVisible()`)
      if (nextPage && fidelity !== "static") {
        const nd = resolveDims(nextPage, next.dims)
        const samePage = nextPage.id === p.id
        // interactive pages wire real state machines → hard assertions; navigable pages → soft
        // assertions, so a target that isn't wired yet is a finding, not a red build.
        const ex = fidelity === "interactive" ? "expect" : "expect.soft"
        L.push(`    await target.click()`)
        for (const b of between) {
          if (!b.target) continue
          L.push(`    // ${js(oneLine(b.title))}: lives in component state${b.hold ? "; the app moves on by itself" : ""}`)
          L.push(`    await ${ex}(page.locator(${JSON.stringify(selectorFor(b.target))}).first()).toBeVisible()`)
          if (!b.hold) L.push(`    await page.locator(${JSON.stringify(selectorFor(b.target))}).first().click()`)
        }
        L.push(`    // fidelity: ${oneLine(fidelity)} — next state: ${js(oneLine(next.title))}`)
        void samePage
        L.push(`    await ${ex}(page).toHaveURL(new RegExp(${JSON.stringify(stateRegex(nextPage.id, nd))}))`)
      } else if (nextPage) {
        L.push(`    // TODO(fidelity: static): clicking is not wired in the prototype; the next state is ${js(oneLine(next.title))} at ${oneLine(url(nextPage.id, resolveDims(nextPage, next.dims)))}`)
      }
    } else {
      L.push(`    await expect(page.locator("body")).toBeVisible() // observe step`)
    }
    L.push(`  })`, "")
  })
  L.push(`})`, "")
  writeFileSync(file, L.join("\n"))
  n++
}
console.log(`${n} spec(s) written to ${out}`)
