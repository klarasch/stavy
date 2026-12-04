import { lazy, type ComponentType } from "react"

/**
 * A viewer tab that was open while its files were replaced (an update, a new
 * build) asks for chunks whose hashed names no longer exist. One reload picks
 * up the new build; a marker with a timestamp keeps a chunk that is really
 * missing from looping, in which case a plain message with a Reload button shows.
 */
const KEY = "stavy:chunk-reload"
/** A second failure within this window of a reload is not a stale tab, it is a broken build. */
export const RELOAD_WINDOW_MS = 10_000

const CHUNK_ERROR = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i

export function isChunkError(e: unknown): boolean {
  return CHUNK_ERROR.test(String((e as { message?: unknown })?.message ?? e))
}

/** Reload once per window. Returns false when a reload already happened a moment ago (the caller shows the message). */
export function reloadOnce(now = Date.now()): boolean {
  try {
    const last = Number(sessionStorage.getItem(KEY) ?? "0")
    if (last && now - last < RELOAD_WINDOW_MS) return false
    sessionStorage.setItem(KEY, String(now))
  } catch {
    /* no sessionStorage: reload anyway, once per page load is all we can promise */
  }
  location.reload()
  return true
}

/** `vite:preloadError`: Vite's own preload of a chunk (or its CSS) failed. */
export function installStaleChunkGuard() {
  window.addEventListener("vite:preloadError", (e) => {
    // Reloading: the failed import is moot, keep it from throwing into the page.
    if (reloadOnce()) e.preventDefault()
  })
}

export function StaleNotice() {
  return (
    <div className="ps h-screen flex items-center justify-center p-8" style={{ background: "var(--ps-canvas-bg)" }} role="alert" data-testid="stale-chunk">
      <div className="ps-glass-strong rounded-2xl p-6 max-w-sm text-[13px]">
        <div className="font-semibold mb-2">This view could not load</div>
        <p className="mb-4" style={{ color: "var(--ps-muted)" }}>
          Stavy was updated while this tab was open. Reload to get the new version; your place stays in the address.
        </p>
        <button className="ps-btn" onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    </div>
  )
}

/** React.lazy for a route chunk (no props): a failed fetch reloads once (blank until it does) or shows the notice, never throws into the tree. */
export function lazyChunk(load: () => Promise<{ default: ComponentType }>) {
  return lazy(() =>
    load().catch((e: unknown) => {
      if (!isChunkError(e)) throw e
      return reloadOnce() ? new Promise<{ default: ComponentType }>(() => {}) : { default: StaleNotice }
    })
  )
}
