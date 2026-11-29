/** A manifest link may be opened only if it is an http(s) URL or a path on this site: never `javascript:`, `data:` and the like. */
export function isSafeLink(url: unknown): url is string {
  if (typeof url !== "string") return false
  // Browsers drop tabs and newlines inside a scheme, so "java\tscript:" must not slip through.
  const u = url.replace(/[\u0000- \u007f-\u009f]/g, "")
  return /^https?:\/\//i.test(u) || (u.startsWith("/") && !u.startsWith("//") && !u.startsWith("/\\"))
}
