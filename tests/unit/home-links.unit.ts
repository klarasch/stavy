import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { isSafeLink } from "../../src/stavy/home/safeLink"

describe("home page links", () => {
  it("opens http(s) URLs and paths on this site", () => {
    for (const ok of ["https://figma.com/file/x", "http://jira.example/T-1", "/stavy/index.html", "HTTPS://X.com"]) expect(isSafeLink(ok), ok).toBe(true)
  })
  it("renders everything else as text", () => {
    for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", " java\tscript:alert(1)", "data:text/html,<script>1</script>", "vbscript:x", "//evil.example/x", "/\\evil.example", "mailto:a@b.c", "file:///etc/passwd", "", undefined, 5])
      expect(isSafeLink(bad), String(bad)).toBe(false)
  })
})

describe("mermaid boards", () => {
  it("set securityLevel strict explicitly, wherever mermaid is initialised", () => {
    for (const f of ["src/stavy/canvas/BoardCard.tsx", "src/stavy/boards/items.tsx"]) expect(readFileSync(f, "utf8"), f).toMatch(/securityLevel:\s*"strict"/)
  })
})
