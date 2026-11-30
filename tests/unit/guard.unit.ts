import { describe, it, expect } from "vitest"
// @ts-expect-error plain ES modules shipped to adopters as-is
import { guardWrite, exposureWarning, hostAllowed } from "../../scripts/lib/guard.mjs"

const req = (headers: Record<string, string>, method = "POST") => ({ method, headers: { host: "localhost:5173", ...headers } })
const JSON_T = { "content-type": "application/json" }
const SAME = { origin: "http://localhost:5173", "sec-fetch-site": "same-origin" }

describe("guardWrite", () => {
  it("lets the viewer's own JSON write through", () => {
    expect(guardWrite(req({ ...SAME, ...JSON_T }))).toBeNull()
    expect(guardWrite(req({ origin: "http://localhost:5173", ...JSON_T }))).toBeNull() // no Sec-Fetch-Site (old browser)
    expect(guardWrite(req({ "sec-fetch-site": "same-origin", ...JSON_T }))).toBeNull() // no Origin, same-origin
  })
  it("refuses a request with neither Origin nor Sec-Fetch-Site (curl, a local script)", () => {
    expect(guardWrite(req(JSON_T))).toMatchObject({ status: 403, code: "no-origin" })
  })
  it("refuses cross-site and cross-origin", () => {
    expect(guardWrite(req({ ...SAME, "sec-fetch-site": "cross-site", ...JSON_T }))).toMatchObject({ status: 403 })
    expect(guardWrite(req({ ...SAME, "sec-fetch-site": "same-site", ...JSON_T }))).toMatchObject({ status: 403 })
    expect(guardWrite(req({ origin: "http://evil.example", ...JSON_T }))).toMatchObject({ status: 403, code: "origin" })
    expect(guardWrite(req({ origin: "http://localhost:5174", ...JSON_T }))).toMatchObject({ status: 403 })
    expect(guardWrite(req({ origin: "null", ...JSON_T }))).toMatchObject({ status: 403 })
    expect(guardWrite(req({ origin: "not a url", ...JSON_T }))).toMatchObject({ status: 403 })
  })
  it("needs JSON for JSON routes (a text/plain body is a simple request a page can send)", () => {
    expect(guardWrite(req({ ...SAME, "content-type": "text/plain" }))).toMatchObject({ status: 415 })
    expect(guardWrite(req({ ...SAME }))).toMatchObject({ status: 415 })
    expect(guardWrite(req({ ...SAME, "content-type": "application/json; charset=utf-8" }))).toBeNull()
  })
  it("content PUT takes markdown, text, json and raster images, nothing else", () => {
    for (const t of ["text/plain;charset=UTF-8", "text/markdown", "application/json", "image/png", "image/webp", "application/octet-stream"]) expect(guardWrite(req({ ...SAME, "content-type": t }, "PUT"), "content")).toBeNull()
    for (const t of ["text/html", "application/xml", "image/svg+xml", "multipart/form-data", ""]) expect(guardWrite(req({ ...SAME, "content-type": t }, "PUT"), "content")?.status).toBe(415)
  })
  it("DELETE has no body type but still needs a same-origin page", () => {
    expect(guardWrite(req(SAME, "DELETE"), "content")).toBeNull()
    expect(guardWrite(req({}, "DELETE"), "content")).toMatchObject({ status: 403 })
  })
})

describe("exposureWarning", () => {
  it("is quiet on loopback", () => {
    expect(exposureWarning({}, { address: "127.0.0.1" })).toBeNull()
    expect(exposureWarning({ host: "localhost" }, { address: "::1" })).toBeNull()
    expect(exposureWarning({ host: "127.0.0.1" }, null)).toBeNull()
  })
  it("warns for --host, a wildcard bind and allowedHosts: true", () => {
    expect(exposureWarning({ host: true }, null)).toMatch(/open to anyone/)
    expect(exposureWarning({ host: "0.0.0.0" }, null)).toMatch(/writes: false/)
    expect(exposureWarning({}, { address: "::" })).not.toBeNull()
    expect(exposureWarning({ allowedHosts: true }, { address: "127.0.0.1" })).toMatch(/allowedHosts/)
  })
})

describe("hostAllowed (Vite checks Host after this plugin's middleware has run)", () => {
  it("allows loopback names and IPs", () => {
    for (const h of ["localhost:5173", "LOCALHOST", "127.0.0.1:5173", "[::1]:5173", "app.localhost:3000", "192.168.1.5:5173"]) expect(hostAllowed(h, {})).toBe(true)
  })
  it("refuses other names unless configured", () => {
    for (const h of ["[evil.com]", "[x]evil.com", "[::1", "[::1]x", "[::1]:80:90", "[]", "999.1.1.1", "1.2.3.4.evil.com", "[::1]evil.com:5173", "evil.example", "evil.example:5173", "localhost.evil.example", "", undefined]) expect(hostAllowed(h, {})).toBe(false)
    expect(hostAllowed("dev.acme.test", { allowedHosts: ["dev.acme.test"] })).toBe(true)
    expect(hostAllowed("a.acme.test", { allowedHosts: [".acme.test"] })).toBe(true)
    expect(hostAllowed("acme.test.evil", { allowedHosts: [".acme.test"] })).toBe(false)
    expect(hostAllowed("evil.example", { allowedHosts: true })).toBe(true)
    expect(hostAllowed("box.acme.test", { host: "box.acme.test" })).toBe(true)
  })
})

describe("write token", () => {
  it("is 128 random bits and differs each time", async () => {
    // @ts-expect-error plain ES modules shipped to adopters as-is
    const { newToken, tokenMatches, mayHaveToken } = await import("../../scripts/lib/guard.mjs")
    const a = newToken()
    expect(a).toMatch(/^[0-9a-f]{32}$/)
    expect(newToken()).not.toBe(a)
    expect(tokenMatches({ headers: { "x-stavy-token": a } }, a)).toBe(true)
    for (const g of [undefined, "", a.toUpperCase(), a + "0", a.slice(1), ["x"]]) expect(tokenMatches({ headers: { "x-stavy-token": g } }, a)).toBe(false)
    expect(tokenMatches({ headers: { "x-stavy-token": "" } }, "")).toBe(false)
    expect(tokenMatches({ headers: { "x-stavy-token": "x" } }, null)).toBe(false)
    expect(mayHaveToken({ headers: { "sec-fetch-site": "same-origin" } })).toBe(true)
    for (const s of [undefined, "none", "same-site", "cross-site"]) expect(mayHaveToken({ headers: { "sec-fetch-site": s } })).toBe(false)
  })
})
