// Who may call the dev plugin's writing endpoints (/__stavy/*, not GET).
//
// What this stops: other web pages. The endpoints change files, so a write must
// come from a page of this very dev server, not from another site the developer
// has open. Browsers always send `Sec-Fetch-Site` and, for any non-GET fetch,
// `Origin`, and page script can not forge either. So a write passes only when
// `Sec-Fetch-Site` (if sent) says same-origin, `Origin` (if sent) is this
// server's own host, at least one of them is there, the Host is one the server
// knows (hostAllowed, against DNS rebinding), and it carries the write token.
//
// The token is random, made when the dev server starts, kept in memory, given by
// GET /__stavy/health only to a request with `Sec-Fetch-Site: same-origin` (a
// page of this server), and compared in constant time. A custom header also
// makes any cross-origin fetch need a preflight, which the plugin never grants.
//
// What this does NOT stop: a program. curl, a local process, or a machine on
// the network when the server listens beyond localhost can send the same
// headers a browser does, ask /health for the token, and write. Headers only
// tell browsers apart; nothing here authenticates a person. Hence: plain
// `vite` on localhost, never `--host` with the plugin loaded, or
// `stavy({ writes: false })` (exposureWarning says so at startup).

import { randomBytes, timingSafeEqual } from "node:crypto"
import { isIPv4, isIPv6 } from "node:net"

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"])

/** Request body limits (bytes). */
export const LIMITS = { json: 1024 * 1024, text: 2 * 1024 * 1024, image: 15 * 1024 * 1024 }
export const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"])

const mime = (req) => String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase()

/**
 * null when the request may write, else { status, code, error }.
 * `kind`: "json" (a JSON body) or "content" (a file: JSON, text, markdown or an image).
 */
export function guardWrite(req, kind = "json") {
  const site = req.headers["sec-fetch-site"]
  const origin = req.headers.origin
  const deny = (status, code, error) => ({ status, code, error })
  if (typeof site === "string" && site !== "same-origin") return deny(403, "cross-site", "cross-site request")
  if (origin !== undefined) {
    let host = null
    try {
      host = new URL(String(origin)).host
    } catch {
      /* "null" and junk are refused below */
    }
    if (!host || host !== req.headers.host) return deny(403, "origin", "cross-origin request")
  } else if (site !== "same-origin") return deny(403, "no-origin", "write requests must come from the Stavy viewer (no Origin header)")
  // A body-less request (DELETE) has no type to check.
  if (req.method === "DELETE") return null
  const t = mime(req)
  if (kind === "json" && t !== "application/json") return deny(415, "type", "application/json required")
  if (kind === "content" && !(t === "application/json" || t === "application/octet-stream" || (t.startsWith("text/") && t !== "text/html") || /^image\/(png|jpeg|webp|gif)$/.test(t)))
    return deny(415, "type", "unsupported content type")
  return null
}

/** A fresh write token: 128 random bits, hex. One per dev server start, kept in memory only. */
export const newToken = () => randomBytes(16).toString("hex")

/** Does the request carry this server's write token (`x-stavy-token`)? Compared in constant time. */
export function tokenMatches(req, token) {
  const given = req.headers["x-stavy-token"]
  if (typeof given !== "string" || typeof token !== "string" || !token) return false
  const a = Buffer.from(given)
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * May this GET /__stavy/health be given the token? Only a fetch from a page of
 * this very server: a browser sends `Sec-Fetch-Site: same-origin` on its own and
 * page script on another site can not set it. (The Host was checked before.)
 * A request without the header (curl, a script) is not given it.
 */
export const mayHaveToken = (req) => req.headers["sec-fetch-site"] === "same-origin"

/** Is the dev server reachable from other machines, or does it accept any Host? Returns a one-line warning, or null. */
export function exposureWarning(serverConfig = {}, address = null) {
  const host = serverConfig.host
  const bound = address && typeof address === "object" ? address.address : null
  const open = (h) => h === true || (typeof h === "string" && !LOOPBACK.has(h))
  const wide = open(host) || (host === undefined && bound != null && !LOOPBACK.has(bound))
  const hosts = serverConfig.allowedHosts === true
  if (!wide && !hosts) return null
  const why = [wide ? "the server listens beyond this computer" : null, hosts ? "allowedHosts is true" : null].filter(Boolean).join(" and ")
  return `Stavy: ${why}. Its editing endpoints are open to anyone who can reach this port; they can edit your files. Use only on a trusted network, or set stavy({ writes: false }).`
}

/**
 * Vite refuses requests whose Host header it does not know (the defence against
 * DNS rebinding), but a plugin's own middleware runs before that check, so the
 * /__stavy endpoints repeat it: loopback names and IPs, `*.localhost`, the host
 * the server was told to bind, and `server.allowedHosts` (`true` allows all, a
 * leading dot allows a domain and its subdomains).
 */
export function hostAllowed(hostHeader, serverConfig = {}) {
  if (serverConfig.allowedHosts === true) return true
  const h = String(hostHeader ?? "")
  // A bracketed host is `[` + an IPv6 address + `]`, then maybe `:port`, and nothing else.
  const br = h.startsWith("[") ? /^\[([^\]]*)\](?::\d+)?$/.exec(h) : null
  if (h.startsWith("[")) return !!br && isIPv6(br[1])
  const name = h.replace(/:\d+$/, "").toLowerCase()
  if (!name) return false
  if (isIPv4(name) || name === "localhost" || name.endsWith(".localhost")) return true
  if (typeof serverConfig.host === "string" && name === serverConfig.host.toLowerCase()) return true
  const list = Array.isArray(serverConfig.allowedHosts) ? serverConfig.allowedHosts : []
  return list.some((a) => typeof a === "string" && (a.startsWith(".") ? name === a.slice(1).toLowerCase() || name.endsWith(a.toLowerCase()) : name === a.toLowerCase()))
}
