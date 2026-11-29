// Who may call the dev plugin's writing endpoints (/__stavy/*, not GET).
//
// The endpoints change files, so a request must come from a page of this very
// dev server, not from another site the developer has open, and not from a
// script that merely knows the port. Browsers always send `Sec-Fetch-Site` and,
// for any non-GET fetch, `Origin`, and page script can not forge either. So a
// write passes only when `Sec-Fetch-Site` (if sent) says same-origin and
// `Origin` (if sent) is this server's own host; a request with neither header
// (curl, a local process, a LAN peer) is refused.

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

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/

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
  const name = (h.startsWith("[") ? h.slice(0, h.indexOf("]") + 1) : h.replace(/:\d+$/, "")).toLowerCase()
  if (!name) return false
  if (IPV4.test(name) || name.startsWith("[") || name === "localhost" || name.endsWith(".localhost")) return true
  if (typeof serverConfig.host === "string" && name === serverConfig.host.toLowerCase()) return true
  const list = Array.isArray(serverConfig.allowedHosts) ? serverConfig.allowedHosts : []
  return list.some((a) => typeof a === "string" && (a.startsWith(".") ? name === a.slice(1).toLowerCase() || name.endsWith(a.toLowerCase()) : name === a.toLowerCase()))
}
