import { NAV_SHORTCUTS, NavPill, Slots, moreItem, useChromeItems, useFold } from "./nav"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import { Check, Copy, SlidersVertical, Map as MapIcon, MessageSquare, Crosshair, Play, PencilRuler, SlidersHorizontal, RotateCcw, GripVertical, MessageCircle, MessageCircleOff, MessageCirclePlus, PanelBottom, PictureInPicture2, ExternalLink } from "./icons"
import { cn } from "./cn"
import {
  canvasUrl,
  manifest,
  getPage,
  getScenario,
  getTemplate,
  dimsFromParams,
  resolveDims,
  pageUrl,
  appUrl,
  matchAppUrl,
  dimsEqual,
  dimensionLabel,
  valueLabel,
  isWorkspaceDim,
  workspaceDimensions,
  workspaceDimsFromParams,
  workspaceKey,
  workspaceCarry,
  pageInWorkspace,
  stateLabel,
  STATE_DIM,
  snapshotEntry,
  snapshotUrl,
  appBase,
} from "./manifest"
import { TourOverlay, stepUrl } from "./overlays/TourOverlay"
import { GuideDock, GuidePaused } from "./overlays/GuideDock"
import { guideOffStep, type GuideApi } from "./guide"
import { AnnotationOverlay } from "./overlays/AnnotationOverlay"
import { Inspector, useInspectDock, type FrameHit } from "./overlays/Inspector"
import { PsButton, PsDivider, PsSelect, Chip, MockNotice, ShortcutsSheet, WorkspaceDims, useChrome, useHotkeys, cycleTheme } from "./chrome"
import type { ToolbarAnchor } from "./types"
import { CommentLayer, appRelative } from "./comments/CommentLayer"
import { CommentsPanel } from "./comments/CommentsPanel"
import { useComments, placeOf, dimsEqual as commentDimsEqual } from "./comments/store"
import { countOnState, describeCount, type StateCount } from "./comments/stateCounts"
import { playerOrigin } from "./origin"
import { useFrameDocument, frameHref, setWireframe, bridgeFrameKeys, elementAt, loadFrame, navigateFrame, frameWin, settleFrame } from "./frame"

/** Docked, full-width bottom bar unless the manifest sets `viewer.toolbar`. */
const DEFAULT_ANCHOR: ToolbarAnchor = "bar-bottom"
const ANCHORS: ToolbarAnchor[] = ["bottom", "top", "bottom-left", "bottom-right", "top-left", "top-right", "bar-bottom", "bar-top"]

/** Nearest dock anchor for a pointer position: thirds horizontally, halves vertically. */
function anchorFor(x: number, y: number): ToolbarAnchor {
  const col = x < window.innerWidth / 3 ? "left" : x > (2 * window.innerWidth) / 3 ? "right" : "center"
  const row = y < window.innerHeight / 2 ? "top" : "bottom"
  return (col === "center" ? row : `${row}-${col}`) as ToolbarAnchor
}

/**
 * The player: one same-origin frame showing the prototype at a page +
 * dimension assignment, with the viewer chrome floating over it. The
 * prototype is fully interactive here (it is the real app); switching a
 * dimension rewrites the frame URL. In-frame navigation that lands on a
 * registered page is followed (the viewer URL updates); anything else is
 * shown as drift with a reset.
 */
/** Quiet window before a back-frame swap (the old frame stays visible); a first, veiled load keeps settleFrame's default. */
const SWAP_QUIET_MS = 70
/** How long the outgoing frame stays on top while it fades out (CSS --ps-dur-fade, plus a frame or two of slack). */
const LEAVE_MS = 220

export function PageView() {
  const [sp, setSp] = useSearchParams()
  const pageId = sp.get("p") ?? ""
  const navigate = useNavigate()
  const { hidden, theme, setTheme, setHidden } = useChrome()
  // Two frames, one shown: a requested state loads in the back frame while the
  // current one stays on screen, and they swap once it has settled — no blank
  // (black, in dark mode) gap between states. `iframe` is always the shown one.
  const frames = useRef<[HTMLIFrameElement | null, HTMLIFrameElement | null]>([null, null])
  const [front, setFront] = useState<0 | 1>(0)
  const [iframe, setIframe] = useState<HTMLIFrameElement | null>(null)
  const frontRef = useCallback((el: HTMLIFrameElement | null) => {
    frames.current[0] = el
    if (el) setIframe((cur) => cur ?? el)
  }, [])
  const backRef = useCallback((el: HTMLIFrameElement | null) => {
    frames.current[1] = el
  }, [])
  const [shield, setShield] = useState<HTMLDivElement | null>(null)
  const [inspectSlot, setInspectSlot] = useState<HTMLDivElement | null>(null)
  const [viewportEl, setViewportEl] = useState<HTMLDivElement | null>(null)
  const [vp, setVp] = useState<{ w: number; h: number } | null>(null)
  const [dock, setDock] = useInspectDock()
  useEffect(() => {
    if (!viewportEl) return
    const ro = new ResizeObserver(() => setVp({ w: viewportEl.clientWidth, h: viewportEl.clientHeight }))
    ro.observe(viewportEl)
    return () => ro.disconnect()
  }, [viewportEl])
  const doc = useFrameDocument(iframe)
  const [dimPanel, setDimPanel] = useState(false)
  const [drag, setDrag] = useState<{ dx: number; dy: number; target: ToolbarAnchor } | null>(null)
  const [placing, setPlacing] = useState(false)
  const [drift, setDrift] = useState<string | null>(null)
  const { countFor, comments: allComments } = useComments()

  // Tour identity resolved before the page: a deep link straight into a tour
  // step (SPEC §1.4) names its own page and dims, and that's the intent even
  // when the URL's `p` disagrees (stale or hand-edited link) — a missing `ts`
  // means step 0.
  const tourId = sp.get("tour")
  const tourStep = Number(sp.get("ts") ?? "0")
  const scenario = tourId ? getScenario(tourId) : undefined
  const step = scenario?.steps[tourStep]

  const page = getPage(step?.page ?? pageId)
  // No d_* param for any of this page's own axes yet: this is a fresh deep
  // link into the tour step, not a URL the reviewer has already adjusted —
  // show the step's own dims instead of the page defaults (Item 2). Once
  // any axis is explicit in the URL (e.g. after Next writes the step's
  // dims, or a manual edit), the URL wins as usual.
  const explicitDims = !!page && Object.keys(page.dimensions).some((d) => !isWorkspaceDim(d) && sp.get(`d_${d}`) !== null)
  const dims = useMemo(() => {
    if (!page) return {}
    if (step && step.page === page.id && !explicitDims) return resolveDims(page, step.dims)
    return dimsFromParams(page, sp)
  }, [page, sp, step, explicitDims])
  // The guide owns the state while it plays (see guide.ts). A URL edited onto another state pauses it
  // instead of letting the card talk about a screen that is no longer there.
  const guidePaused = !!page && guideOffStep(page, scenario, tourStep, dims, explicitDims)
  const guiding = !!scenario && !!step && !guidePaused
  const guideApi = useRef<GuideApi | null>(null)
  const [guideMenu, setGuideMenu] = useState(false)
  const wKey = workspaceKey(sp)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const wdims = useMemo(() => workspaceDimsFromParams(sp), [wKey])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const wCarry = useMemo(() => workspaceCarry(sp), [wKey])
  const wireOn = sp.get("w") === "1"

  const setParam = useCallback(
    (k: string, v: string | null) => {
      const next = new URLSearchParams(sp)
      if (v === null) next.delete(k)
      else next.set(k, v)
      setSp(next, { replace: true })
    },
    [sp, setSp]
  )

  const annotParam = sp.get("a")
  const annotMode: "hover" | "all" | null = annotParam === "all" ? "all" : annotParam ? "hover" : null
  // Inspect (developers) and Tweak (designers) share the picking surface: one at a time, Tweak wins a tie.
  const tweakOn = sp.get("tw") === "1"
  const inspectOn = sp.get("i") === "1" && !tweakOn
  // Shift+C hides the comment layer (pins, an open thread, the panel) without losing what was open: `cm=0`.
  const commentsHidden = sp.get("cm") === "0"
  const commentsOpen = sp.get("comments") === "1"
  const openCommentId = sp.get("c")

  // Viewer mode flags to keep alive across every in-viewer navigation (SPEC.md §3).
  const carry: Record<string, string> = { ...wCarry }
  if (annotMode) carry.a = annotMode
  if (inspectOn) carry.i = "1"
  if (tweakOn) carry.tw = "1"
  if (wireOn) carry.w = "1"
  if (commentsHidden) carry.cm = "0"

  /* ---- the frame follows the viewer URL, and the viewer follows the frame ---- */
  const desired = page ? appUrl(page, dims) : null
  // A tour step reached by the app itself (a click opened a menu, moved on a
  // page) changes the viewer URL but must not drive the frame: whatever the
  // app now shows IS the step. One-shot, keyed by the URL it was set for.
  const holdFrame = useRef<string | null>(null)
  // While a state the viewer asked for loads and settles, the frame is veiled:
  // the reviewer sees that state's snapshot (or nothing), never the boot,
  // the skeletons or the entrance animation — then the live frame, finished.
  const [veil, setVeil] = useState<{ src: string | null } | null>(null)
  // A swap reads as one calm transition: while the next state loads behind it the shown frame dims a
  // few percent (something is happening), then it fades out over the new one, which is already in place.
  const [dimmed, setDimmed] = useState(false)
  const [leaving, setLeaving] = useState<0 | 1 | null>(null)
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // The URL the shown frame's document was loaded (or followed) for. Until it equals `desired` a load is pending
  // and the tour must not point at anything: the frame still holds the outgoing document.
  const [settled, setSettled] = useState<string | null>(null)
  const loadSeq = useRef(0)
  const veilTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const loadState = useCallback(
    (frame: HTMLIFrameElement, href: string) => {
      const seq = ++loadSeq.current
      // This load replaces any load still under way: its veil (and its safety timeout) must not outlive it.
      clearTimeout(veilTimer.current)
      // A frame still fading out is the one this load is about to reuse: it goes at once.
      clearTimeout(leaveTimer.current)
      setLeaving(null)
      // Opt-in (`viewer.stateSwitch: "push"`): the shown frame already has a live
      // same-origin document, so switch state inside it — history push + popstate,
      // no back frame, no veil, no swap. Only for apps that re-read every
      // dimension from the URL on popstate. First load and cross-origin: below.
      if (manifest.viewer?.stateSwitch === "push") {
        const shownNow = frameHref(frame)
        let sameOrigin = false
        try {
          sameOrigin = !!shownNow && !!frameWin(frame) && new URL(href, shownNow).origin === new URL(shownNow).origin
        } catch {
          /* unreadable: take the reload path */
        }
        if (sameOrigin) {
          setVeil(null)
          setDimmed(false)
          const t0 = performance.now()
          navigateFrame(frame, href)
          setSettled(href)
          void settleFrame(frame, { quiet: 60, max: 800 }).then(() => {
            if (new URLSearchParams(window.location.search).get("debug") === "1")
              console.info(`[stavy] ${href}: pushed in ${Math.round(performance.now() - t0)} ms`)
          })
          return
        }
      }
      const entry = page ? snapshotEntry(page, dims) : undefined
      const w = frame.clientWidth
      // The snapshot only stands in when it was captured at this width — at any
      // other width the live layout differs and the swap would visibly jump.
      const cover = page && entry && !entry.missing?.length && Math.abs(entry.width - w) <= 4 ? snapshotUrl(page, dims) : null
      // Something is already on screen: load behind it and swap when ready.
      // The very first load has nothing to keep, so it is veiled instead.
      const shown = frameHref(frame)
      const backIdx = (frames.current[0] === frame ? 1 : 0) as 0 | 1
      const back = shown && shown !== "about:blank" ? frames.current[backIdx] : null
      const target = back ?? frame
      if (!back) setVeil({ src: cover })
      setDimmed(!!back)
      const t0 = performance.now()
      const onLoad = () => {
        target.removeEventListener("load", onLoad)
        const t1 = performance.now()
        // A swap keeps the old frame on screen meanwhile, so it needs less quiet than the veiled first load
        // (push mode uses the same window). FREEZE_CSS and the scene check are unchanged.
        void settleFrame(target, back ? { quiet: SWAP_QUIET_MS } : undefined).then(() => {
          if (loadSeq.current !== seq) return
          // Settled: the safety net below must not fire later and mark this (by then older) state as the shown one.
          clearTimeout(veilTimer.current)
          setDimmed(false)
          if (back) {
            setFront(backIdx)
            setIframe(back)
            setLeaving((1 - backIdx) as 0 | 1)
            leaveTimer.current = setTimeout(() => {
              if (loadSeq.current === seq) setLeaving(null)
            }, LEAVE_MS)
            // Free the old document once the swap has painted.
            setTimeout(() => {
              if (loadSeq.current === seq) loadFrame(frame, "about:blank")
            }, 300)
          }
          setVeil(null)
          setSettled(href)
          // `?debug=1`: where a slow state switch spends its time.
          if (new URLSearchParams(window.location.search).get("debug") === "1")
            console.info(`[stavy] ${href}: shown after ${Math.round(performance.now() - t0)} ms (app load ${Math.round(t1 - t0)} ms, settle ${Math.round(performance.now() - t1)} ms)`)
        })
      }
      target.addEventListener("load", onLoad)
      // Never leave a veil up if the load event is lost.
      veilTimer.current = setTimeout(() => {
        if (loadSeq.current !== seq) return
        setVeil(null)
        setDimmed(false)
        setSettled(href)
      }, 6000)
      loadFrame(target, href)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [page, dims]
  )
  useEffect(() => () => clearTimeout(leaveTimer.current), [])
  useEffect(() => {
    if (!iframe || !page || !desired) return
    const held = holdFrame.current
    holdFrame.current = null
    if (held === desired) {
      setSettled(desired)
      return
    }
    const cur = frameHref(iframe)
    const m = cur ? matchAppUrl(cur) : null
    // Already showing this exact state (e.g. we just followed the frame there): don't reload.
    if (m && m.page.id === page.id && dimsEqual(m.dims, dims)) {
      setSettled(desired)
      return
    }
    loadState(iframe, desired)
    setDrift(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [iframe, desired])

  const lastHref = useRef<string | null>(null)
  // While a state the viewer asked for is loading, the shown frame is the outgoing one: whatever its app does to its
  // URL meanwhile (a booting app tidies it) is not the reviewer navigating, and following it would undo the switch.
  const switching = !!desired && settled !== desired && holdFrame.current !== desired
  useEffect(() => {
    if (!iframe || !page) return
    const tick = () => {
      if (switching) return
      const href = frameHref(iframe)
      if (!href || href === lastHref.current) return
      lastHref.current = href
      const m = matchAppUrl(href)
      if (!m) {
        setDrift(href)
        return
      }
      setDrift(null)
      // A tour keeps running while the app moves under it (the click on a step's
      // target lands on a registered state before the tour has advanced).
      if (guiding) return
      if (m.page.id !== page.id || !dimsEqual(m.dims, dims)) {
        // The user navigated inside the prototype onto a registered state: follow it.
        const { tour: _t, ts: _s, ...rest } = carry as Record<string, string>
        void _t
        void _s
        navigate(pageUrl(m.page.id, m.dims, rest), { replace: true })
      }
    }
    const t = setInterval(tick, 400)
    iframe.addEventListener("load", tick)
    return () => {
      clearInterval(t)
      iframe.removeEventListener("load", tick)
    }
  })

  // A comment made where the app had wandered off the map is opened there: the
  // frame goes to the URL it remembers (the state it came from is `desired`).
  const openComment = openCommentId ? allComments.find((c) => c.id === openCommentId) : undefined
  const openAt = openComment?.url && openComment.page === page?.id ? openComment.url : null
  const wentTo = useRef<string | null>(null)
  useEffect(() => {
    if (!openAt) wentTo.current = null
    if (!iframe || !openAt) return
    // Once per opening: "reset" (or clicking on) leaves the reviewer where they went.
    if (wentTo.current === openCommentId) return
    wentTo.current = openCommentId
    const cur = frameHref(iframe)
    if (cur && appRelative(cur) === openAt) return
    loadFrame(iframe, `${appBase}${openAt}`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [iframe, openAt, openCommentId])

  useEffect(() => setWireframe(doc, wireOn), [doc, wireOn])
  useEffect(() => bridgeFrameKeys(doc), [doc])

  // The dock never clips: below the width where everything fits, the low-priority tools fold into ⋯.
  const chromeItems = useChromeItems()
  const [copied, setCopied] = useState(false)
  const dockRow = useRef<HTMLDivElement>(null)
  // A docked bar is as tall as its rows (two on a phone): the prototype's viewport gives up exactly that much.
  const [dockEl, setDockEl] = useState<HTMLDivElement | null>(null)
  const [barH, setBarH] = useState(46)
  useEffect(() => {
    if (!dockEl) return
    const ro = new ResizeObserver(() => setBarH(Math.round(dockEl.getBoundingClientRect().height)))
    ro.observe(dockEl)
    return () => ro.disconnect()
  }, [dockEl])
  // Three steps when the dock runs out of room, least useful first:
  //   compact: the pill drops the screen's area, the state capsule its id (the copy button stays);
  //   tight:   the secondary icons (annotations, inspect, tweak, wireframe, all comments, open, bar, chrome)
  //            move into More; the state, the dimensions, Play and Comment stay visible controls;
  //   folded:  only then do the dimensions and Play fold too (narrow windows).
  const overflowing = (row: HTMLElement) => row.scrollWidth > row.clientWidth + 1
  const foldKey = `${sp.get("tb")}|${!!drift}|${!!scenario}|${guidePaused}|${pageId}`
  const compact = useFold(dockRow, overflowing, foldKey)
  const tight = useFold(dockRow, (row) => compact && overflowing(row), `${compact}|${foldKey}`)
  const folded = useFold(dockRow, (row) => tight && overflowing(row), `${tight}|${compact}|${foldKey}`)

  if (!page) {
    return (
      <div className="ps h-screen flex flex-col items-center justify-center gap-3" style={{ background: "var(--ps-canvas-bg)" }}>
        <p>
          Page <code className="ps-mono">{pageId}</code> is not registered in this workspace.
        </p>
        <PsButton onClick={() => navigate(canvasUrl({ ...wCarry, ...(wireOn ? { w: "1" } : {}) }))}>
          <MapIcon /> Back to the map
        </PsButton>
      </div>
    )
  }

  const template = getTemplate(page.template)
  const annotOn = annotMode !== null
  const cycleAnnot = () => setParam("a", annotMode === null ? "hover" : annotMode === "hover" ? "all" : null)
  /** Inspect and Tweak are one picking surface: turning one on turns the other off. */
  const toggleTool = (k: "i" | "tw") => {
    const on = k === "i" ? inspectOn : tweakOn
    const next = new URLSearchParams(sp)
    next.delete("i")
    next.delete("tw")
    if (!on) next.set(k, "1")
    setSp(next, { replace: true })
  }
  // The state's own id and its URL in the prototype: what a developer asks for first.
  const stateId = dims[STATE_DIM] ? `${page.id}/${dims[STATE_DIM]}` : page.id
  const copyStateUrl = () => {
    if (!desired) return
    void navigator.clipboard?.writeText(new URL(desired, window.location.href).href).then(
      () => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1400)
      },
      () => window.prompt("Copy this URL", new URL(desired, window.location.href).href)
    )
  }
  const annotLabel = annotMode === null ? "hidden" : annotMode === "hover" ? "numbers, notes on hover" : "all notes open"
  const pageScenarios = manifest.scenarios.filter((s) => s.steps.some((st) => st.page === page.id))
  const exitUrl = pageUrl(page.id, dims, carry)
  // Back goes where the player was opened from (a board, a doc, Home), else the map.
  const origin = playerOrigin(canvasUrl({ ...wCarry, ...(wireOn ? { w: "1" } : {}) }))

  /** Tour: go to step `idx` by changing `ts` alone; the step supplies its own dims, the frame is left as the app made it. */
  const advanceTourInPlace = (idx: number) => {
    const st = scenario?.steps[idx]
    const sp2 = new URLSearchParams(sp)
    for (const k of [...sp2.keys()]) if (k.startsWith("d_") && !isWorkspaceDim(k.slice(2))) sp2.delete(k)
    sp2.set("ts", String(idx))
    const np = st && getPage(st.page)
    if (np) holdFrame.current = appUrl(np, resolveDims(np, st.dims))
    if (np) sp2.set("p", np.id)
    setSp(sp2)
  }
  /** Tour: leave it with the app exactly as it is (the state becomes the viewer's own). */
  const exitTourInPlace = () => {
    const href = frameHref(iframe)
    const m = href ? matchAppUrl(href) : null
    const sp2 = new URLSearchParams(sp)
    sp2.delete("tour")
    sp2.delete("ts")
    for (const k of [...sp2.keys()]) if (k.startsWith("d_") && !isWorkspaceDim(k.slice(2))) sp2.delete(k)
    const tp = m ? m.page : page
    const td = m ? m.dims : dims
    holdFrame.current = appUrl(tp, resolveDims(tp, td))
    sp2.set("p", tp.id)
    for (const [d, v] of Object.entries(td)) if (!isWorkspaceDim(d)) sp2.set(`d_${d}`, v)
    setSp(sp2)
  }

  // Toolbar dock: manifest default, overridable per link (?tb=) and by dragging the grip.
  const tbParam = sp.get("tb") as ToolbarAnchor | null
  const anchor: ToolbarAnchor = tbParam && ANCHORS.includes(tbParam) ? tbParam : (manifest.viewer?.toolbar ?? DEFAULT_ANCHOR)
  const isBar = anchor.startsWith("bar-")
  const barSide = anchor === "bar-top" || anchor === "top" || anchor.startsWith("top-") ? "top" : "bottom"
  const setAnchor = (next: ToolbarAnchor) => {
    const def = manifest.viewer?.toolbar ?? DEFAULT_ANCHOR
    setParam("tb", next === def ? null : next)
  }
  // Float ⇄ bar keeps the vertical side; a bar shrinks the prototype viewport instead of covering it.
  const toggleBar = () => setAnchor(isBar ? (barSide === "top" ? "top" : "bottom") : barSide === "top" ? "bar-top" : "bar-bottom")
  const startDrag = (e: React.PointerEvent) => {
    e.preventDefault()
    const sx = e.clientX
    const sy = e.clientY
    const move = (ev: PointerEvent) => setDrag({ dx: ev.clientX - sx, dy: ev.clientY - sy, target: anchorFor(ev.clientX, ev.clientY) })
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      setDrag(null)
      setAnchor(anchorFor(ev.clientX, ev.clientY))
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
  }

  // Workspace axes are chosen in the chrome, not in the page switcher (SPEC §1.1).
  const dimEntries = Object.entries(page.dimensions).filter(([d]) => !isWorkspaceDim(d))
  const inScope = pageInWorkspace(page, wdims)
  const outOfScope = Object.entries(wdims).find(([d, v]) => d in page.dimensions && !page.dimensions[d].includes(v))

  const setWorkspaceDim = (dimId: string, value: string) => {
    const dim = workspaceDimensions.find((d) => d.id === dimId)
    if (!dim) return
    const isDefault = dim.values[0].id === value
    if (dimId in page.dimensions && !page.dimensions[dimId].includes(value)) {
      const next = { ...wCarry }
      if (isDefault) delete next[`d_${dimId}`]
      else next[`d_${dimId}`] = value
      navigate(canvasUrl({ ...next, ...(wireOn ? { w: "1" } : {}) }))
      return
    }
    setParam(`d_${dimId}`, isDefault ? null : value)
  }
  // Named states are page-scoped; every other axis resolves through the manifest.
  const vLabel = (d: string, v: string) => (d === STATE_DIM ? stateLabel(page, v) : valueLabel(d, v))
  const defaultOf = (d: string) => page.defaults?.[d] ?? page.dimensions[d][0]
  const changed = dimEntries.filter(([d]) => dims[d] !== defaultOf(d))
  const inlineDims = dimEntries.length <= 3
  const primaryDim = dimEntries.find(([d]) => d === STATE_DIM) ?? dimEntries[0]
  // Comments per state, in the selectors: every round, the exact page and full assignment (stateCounts.ts). Live:
  // the store's list re-renders this as comments are added, addressed or closed.
  const stateOptions = (dimId: string, values: string[]) =>
    values.map((v) => {
      const n = countOnState(allComments, page.id, { ...dims, [dimId]: v })
      const words = describeCount(n)
      return { value: v, label: vLabel(dimId, v), after: <StateCommentCount n={n} />, ariaLabel: words ? `${vLabel(dimId, v)}, ${words}` : undefined }
    })
  const hereCount = countOnState(allComments, page.id, dims)
  const hereMark = hereCount.open
    ? { marker: <span className="ps-state-dot" aria-hidden title={describeCount(hereCount)} />, markerLabel: `${hereCount.open} open comment${hereCount.open === 1 ? "" : "s"}` }
    : {}
  const resetDims = () => {
    const next = new URLSearchParams(sp)
    for (const [d] of dimEntries) next.delete(`d_${d}`)
    setSp(next, { replace: true })
  }
  const resetFrame = () => {
    if (iframe && desired) loadState(iframe, desired)
    setDrift(null)
  }

  const toggleCommentsShown = () => {
    if (!commentsHidden) setPlacing(false)
    setParam("cm", commentsHidden ? null : "0")
  }
  /** The comments panel: opening it shows the comments on the page too. */
  const toggleCommentsPanel = () => {
    const next = new URLSearchParams(sp)
    if (commentsOpen && !commentsHidden) next.delete("comments")
    else next.set("comments", "1")
    next.delete("cm")
    setSp(next, { replace: true })
  }
  const commentsTip = commentsHidden ? "All comments (hidden on the page: Shift+C shows them)" : "All comments (Shift+C hides them on the page)"

  useHotkeys({
    n: cycleAnnot,
    i: () => toggleTool("i"),
    r: () => toggleTool("tw"),
    w: () => setParam("w", wireOn ? null : "1"),
    m: () => {
      if (commentsHidden) setParam("cm", null)
      setPlacing((p) => !p)
    },
    c: toggleCommentsPanel,
    "shift+c": toggleCommentsShown,
    d: () => setDimPanel((o) => !o),
    b: () => navigate(playerOrigin(canvasUrl({ ...wCarry, ...(wireOn ? { w: "1" } : {}) })).href),
    t: () => setTheme(cycleTheme(theme)),
    Escape: () => {
      if (placing) setPlacing(false)
      else if (openCommentId && !commentsHidden) setParam("c", null)
      else if (dimPanel) setDimPanel(false)
      else if (commentsOpen && !commentsHidden) setParam("comments", null)
      else if (scenario) exitTourInPlace()
      else if (inspectOn) setParam("i", null)
      else if (tweakOn) setParam("tw", null)
      else setHidden(false)
    },
  })
  const commentCount = countFor(page.id, dims)

  const hit = useCallback(
    (e: MouseEvent): FrameHit | null => {
      if (!iframe) return null
      const el = elementAt(iframe, e.clientX, e.clientY)
      return el ? { el, iframe, ctx: { page, template, dims } } : null
    },
    [iframe, page, template, dims]
  )

  // Inspect docks a panel into its own space. Beside the frame (left/right) the
  // frame keeps the viewport width it had and is scaled down to fit, so the
  // prototype never reflows while inspecting and nothing of it is covered; a
  // bottom dock only takes height.
  const panelOn = (inspectOn || tweakOn) && !hidden
  const playerStyle: React.CSSProperties = {}
  const slotStyle: React.CSSProperties = {}
  const frameStyle: React.CSSProperties = veil ? { visibility: "hidden" } : {}
  let scaled = false
  if (panelOn) {
    if (dock.side === "bottom") {
      playerStyle.bottom = dock.height
      Object.assign(slotStyle, { left: 0, right: 0, bottom: 0, height: dock.height })
    } else {
      playerStyle[dock.side] = dock.width
      Object.assign(slotStyle, { top: 0, bottom: 0, [dock.side]: 0, width: dock.width })
      if (vp && vp.w > dock.width) {
        const k = (vp.w - dock.width) / vp.w
        scaled = true
        Object.assign(frameStyle, { width: vp.w, height: vp.h / k, transform: `scale(${k})` })
      }
    }
  }

  // The state's reference (its id and a copy of its URL) belongs to the state: it sits inside the
  // state selector's capsule, so the two read as one control and wrap or fold together.
  const refDim = (dimEntries.find(([d]) => d === STATE_DIM) ?? dimEntries[dimEntries.length - 1])?.[0]
  const stateRef = (withId: boolean) => (
    <span className="ps-stateid" data-testid="state-id">
      {withId && (
        <span className="ps-stateid-t ps-mono" title={template ? `${stateId} (template: ${template.id})` : stateId}>
          {stateId}
        </span>
      )}
      <PsButton icon className="ps-stateid-copy" tip={copied ? "Copied" : `Copy this state's URL (${withId ? (desired ?? "") : stateId})`} onClick={copyStateUrl}>
        {copied ? <Check /> : <Copy />}
      </PsButton>
    </span>
  )
  const withRef = (dimId: string | null, key: string, control: React.ReactNode, withId: boolean) =>
    dimId === refDim || dimId === null ? (
      <span key={key} className="ps-stategroup">
        {control}
        {stateRef(withId)}
      </span>
    ) : (
      control
    )

  return (
    <div className="h-screen relative">
      <div
        ref={setViewportEl}
        className="ps-viewport h-full relative"
        data-bar={isBar && !hidden ? barSide : undefined}
        style={isBar && !hidden ? { height: `calc(100% - ${barH}px)`, marginTop: barSide === "top" ? barH : undefined } : undefined}
      >
        <div className="ps-player" style={playerStyle} data-inspect-scaled={scaled ? "true" : undefined}>
          {/* No `src` prop: the effect above loads every requested state itself
              (loadFrame — a fresh document, so the app boots into exactly that
              state) and veils the frame until it has settled. */}
          {/* Only the shown frame is `.ps-frame` (tests and generated flow tests find the prototype by it). */}
          <iframe ref={frontRef} className={front === 0 ? "ps-frame" : "ps-frame-back"} data-dim={dimmed && front === 0 ? "" : undefined} data-leaving={leaving === 0 ? "" : undefined} title={front === 0 ? page.label : undefined} style={frameStyle} tabIndex={front === 0 ? undefined : -1} aria-hidden={front === 0 ? undefined : true} inert={front === 0 ? undefined : true} />
          <iframe ref={backRef} className={front === 1 ? "ps-frame" : "ps-frame-back"} data-dim={dimmed && front === 1 ? "" : undefined} data-leaving={leaving === 1 ? "" : undefined} title={front === 1 ? page.label : undefined} style={frameStyle} tabIndex={front === 1 ? undefined : -1} aria-hidden={front === 1 ? undefined : true} inert={front === 1 ? undefined : true} />
          {veil && (
            <div className="ps-frame-veil" aria-hidden>
              {veil.src && <img src={veil.src} alt="" />}
            </div>
          )}
          {panelOn && <div ref={setShield} className="ps-shield" data-mode={tweakOn ? "tweak" : "inspect"} />}
          {!commentsHidden && <CommentLayer iframe={iframe} doc={doc} pageId={page.id} dims={dims} offMap={drift ? appRelative(drift) : null} placing={placing} onPlaced={() => setPlacing(false)} openId={openCommentId} onOpenChange={(id) => setParam("c", id)} />}
        </div>
        {annotMode && page.annotations && <AnnotationOverlay annotations={page.annotations} iframe={iframe} doc={doc} mode={annotMode} />}
        {guiding && scenario && <TourOverlay scenario={scenario} stepIdx={tourStep} iframe={iframe} doc={doc} exitUrl={exitUrl} carry={carry} pending={switching} onAdvanceInPlace={advanceTourInPlace} onExitInPlace={exitTourInPlace} controls={guideApi} quiet={guideMenu} insets={isBar && !hidden ? { top: barSide === "top" ? barH : 0, bottom: barSide === "bottom" ? barH : 0 } : undefined} />}
        {panelOn && <div ref={setInspectSlot} className="ps-inspect-slot" style={slotStyle} />}
        {panelOn && shield && (
          <Inspector key={tweakOn ? "tweak" : "inspect"} mode={tweakOn ? "tweak" : "inspect"} host={shield} hit={hit} onClose={() => setParam(tweakOn ? "tw" : "i", null)} placement="docked" slot={inspectSlot} dock={dock} onDock={setDock} />
        )}
      </div>

      {!hidden && (
        <div
          ref={setDockEl}
          className="ps-dock"
          data-anchor={anchor}
          data-dragging={drag ? "true" : undefined}
          style={drag ? { transform: `${anchor === "bottom" || anchor === "top" ? "translateX(-50%) " : ""}translate(${drag.dx}px, ${drag.dy}px)` } : undefined}
        >
          {dimPanel && (
            <div className="ps ps-glass-strong ps-dimpanel rounded-2xl p-3.5 mb-1" style={{ width: 560, maxWidth: "94vw" }}>
              <div className="flex items-center gap-2 mb-3">
                <SlidersHorizontal className="size-3.5" style={{ color: "var(--ps-muted)" }} />
                <span className="font-semibold text-[12.5px]">Dimensions</span>
                <span className="ps-sub">{guiding ? "The guide sets these; exit it to change them" : `${dimEntries.length} axes, ${changed.length} changed from default`}</span>
                <button className="ps-btn ml-auto h-6 px-2 text-[11px]" disabled={changed.length === 0 || guiding} onClick={resetDims}>
                  <RotateCcw /> Reset
                </button>
              </div>
              {folded && workspaceDimensions.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 mb-3">
                  <WorkspaceDims value={wdims} onChange={setWorkspaceDim} readOnly={guiding} />
                </div>
              )}
              <div className="grid gap-y-2 gap-x-4 items-center" style={{ gridTemplateColumns: "auto 1fr" }}>
                {dimEntries.map(([dimId, values]) => (
                  <div key={dimId} className="contents">
                    <span className="text-[11.5px] whitespace-nowrap" style={{ color: dims[dimId] !== defaultOf(dimId) ? "var(--ps-fg)" : "var(--ps-muted)" }}>
                      {dimensionLabel(dimId)}
                    </span>
                    <div className="ps-seg">
                      {values.map((v) => (
                        <button key={v} data-on={dims[dimId] === v ? "true" : undefined} disabled={guiding} onClick={() => setParam(`d_${dimId}`, v)}>
                          {vLabel(dimId, v)}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="ps ps-glass ps-dock-pill rounded-2xl" data-folded={folded ? "true" : undefined}>
          <div ref={dockRow} className="ps-dock-row" role="toolbar" aria-label="Player">
            <Slots
              side={barSide === "top" ? "down" : "up"}
              folded={tight}
              slots={[
                !isBar && (
                  <span key="grip" className="ps-grip" title="Drag to move the toolbar" onPointerDown={startDrag}>
                    <GripVertical className="size-3.5" />
                  </span>
                ),
                <NavPill key="nav" current={{ kind: "page", id: page.id }} origin={origin} side={barSide === "top" ? "down" : "up"} compact={compact} />,
                drift && (
                  <Chip key="drift" sm className="ps-chip-warn ps-drift" title={`The prototype navigated to ${appRelative(drift)}, which is not a registered state. Reset to return to this page's state.`}>
                    off the map
                    <button className="ps-copy" onClick={resetFrame} style={{ marginLeft: 2 }}>
                      <RotateCcw className="size-3" /> reset
                    </button>
                  </Chip>
                ),
                !folded && workspaceDimensions.length > 0 && <PsDivider key="dw" />,
                !folded && workspaceDimensions.length > 0 && <WorkspaceDims key="wdims" value={wdims} onChange={setWorkspaceDim} readOnly={guiding} />,
                !inScope && outOfScope && (
                  <Chip
                    key="scope"
                    sm
                    className="ps-chip-warn"
                    title={`This screen is not part of ${dimensionLabel(outOfScope[0])} = ${valueLabel(outOfScope[0], outOfScope[1])} — it declares only ${page.dimensions[outOfScope[0]].map((v) => valueLabel(outOfScope[0], v)).join(", ")}. You reached it by a direct link.`}
                  >
                    not in {valueLabel(outOfScope[0], outOfScope[1])}
                  </Chip>
                ),
                dimEntries.length > 0 && <PsDivider key="dd" />,
                // Dimensions (or named states): inline pills up to 3 axes, a panel beyond that. Folded: the state
                // (or the first axis) stays, everything else is in the panel.
                ...(folded
                  ? [
                      primaryDim
                        ? withRef(
                            null,
                            primaryDim[0],
                            <PsSelect
                              key={primaryDim[0]}
                              prefix={<span className="ps-dim-prefix">{dimensionLabel(primaryDim[0])}</span>}
                              value={dims[primaryDim[0]]}
                              readOnly={guiding}
                              title={guiding ? "The guide sets the state: use its controls, or exit the guide" : undefined}
                              {...hereMark}
                              options={stateOptions(primaryDim[0], primaryDim[1])}
                              onChange={(v) => setParam(`d_${primaryDim[0]}`, v)}
                            />,
                            false
                          )
                        : <span key="ref" className="ps-stategroup">{stateRef(false)}</span>,
                      (dimEntries.length > 1 || workspaceDimensions.length > 0) && (
                        <PsButton key="dimpanel" icon active={dimPanel} tip="All dimensions" keys={["D"]} onClick={() => setDimPanel((o) => !o)}>
                          <SlidersHorizontal />
                        </PsButton>
                      ),
                    ]
                  : inlineDims
                    ? dimEntries.length
                      ? dimEntries.map(([dimId, values]) =>
                          withRef(
                            dimId,
                            dimId,
                            <PsSelect
                              key={dimId}
                              prefix={dimensionLabel(dimId)}
                              readOnly={guiding}
                              title={guiding ? "The guide sets the state: use its controls, or exit the guide" : undefined}
                              value={dims[dimId]}
                              {...(dimId === refDim ? hereMark : {})}
                              options={stateOptions(dimId, values)}
                              onChange={(v) => setParam(`d_${dimId}`, v)}
                            />,
                            !compact
                          )
                        )
                      : [<span key="ref" className="ps-stategroup">{stateRef(!compact)}</span>]
                    : [
                        withRef(
                          null,
                          "dimpanel",
                          <PsButton key="dimpanel" active={dimPanel} tip="All dimensions" keys={["D"]} onClick={() => setDimPanel((o) => !o)}>
                            <SlidersHorizontal />
                            {dimEntries.length} dimensions
                            {changed.length > 0 && (
                              <span className="ps-chip ps-chip-sm" style={{ marginLeft: 2 }}>
                                {changed.map(([d]) => vLabel(d, dims[d])).join(", ")}
                              </span>
                            )}
                          </PsButton>,
                          !compact
                        ),
                      ]),
                <PsDivider key="d1" />,
                guiding && scenario && <GuideDock key="guide" scenario={scenario} stepIdx={tourStep} api={guideApi} onExit={exitTourInPlace} direction={barSide === "top" ? "down" : "up"} carry={carry} onMenu={setGuideMenu} />,
                guidePaused && scenario && (
                  <GuidePaused key="guide-paused" scenario={scenario} stepIdx={tourStep} onResume={() => navigate(stepUrl(scenario, tourStep, carry))} onExit={exitTourInPlace} />
                ),
                ...(pageScenarios.length > 0 && !scenario
                  ? folded
                    ? pageScenarios.map((s) => moreItem({ key: `play:${s.id}`, group: "play", label: `Play: ${s.label}`, icon: <Play />, onSelect: () => navigate(stepUrl(s, 0, carry)) }))
                    : [
                        <PsSelect
                          key="play"
                          value=""
                          align="end"
                          title="Play a scenario that passes through this page"
                          placeholder={
                            <span className="flex items-center gap-1.5" style={{ color: "var(--ps-accent)" }}>
                              <Play className="size-3.5" /> Play
                            </span>
                          }
                          options={pageScenarios.map((s) => ({ value: s.id, label: s.label }))}
                          onChange={(id) => {
                            const sc = getScenario(id)
                            if (sc) navigate(stepUrl(sc, 0, carry))
                          }}
                        />,
                      ]
                  : []),
                tight
                  ? moreItem({ key: "annot", label: `Annotations: ${annotLabel}`, icon: <MessageSquare />, keys: ["N"], active: annotOn, onSelect: cycleAnnot })
                  : (
                    <PsButton key="annot" icon active={annotOn} tip={`Annotations: ${annotLabel} (click to cycle)`} keys={["N"]} onClick={cycleAnnot} className="relative">
                      <MessageSquare />
                      {(page.annotations?.length ?? 0) > 0 && (
                        <span
                          className="absolute -top-0.5 -right-0.5 min-w-3.5 h-3.5 px-1 rounded-full text-[9px] font-bold flex items-center justify-center"
                          style={{ background: "var(--ps-pin)", color: "var(--ps-pin-fg)" }}
                        >
                          {page.annotations!.length}
                        </span>
                      )}
                    </PsButton>
                  ),
                moreItem({ key: "inspect", label: "Inspect (dev mode)", toggle: true, icon: <Crosshair />, keys: ["I"], active: inspectOn, onSelect: () => toggleTool("i") }),
                moreItem({ key: "tweak", label: "Tweak: spacing, alignment, variants", tip: "Tweak: change spacing, alignment or a variant on an element", toggle: true, icon: <SlidersVertical />, keys: ["R"], active: tweakOn, onSelect: () => toggleTool("tw") }),
                moreItem({ key: "wire", label: "Wireframe", toggle: true, icon: <PencilRuler />, keys: ["W"], active: wireOn, onSelect: () => setParam("w", wireOn ? null : "1") }),
                <PsDivider key="d2" />,
                <PsButton key="comment" icon active={placing} tip="Leave a comment: click anywhere on the page" keys={["M"]} onClick={() => {
                  if (commentsHidden) setParam("cm", null)
                  setPlacing((p) => !p)
                }} style={placing ? { color: "var(--ps-comment)", background: "var(--ps-comment-soft)" } : undefined}>
                  <MessageCirclePlus />
                </PsButton>,
                tight
                  ? moreItem({ key: "comments", label: commentCount ? `All comments (${commentCount} here)` : "All comments", icon: <MessageCircle />, keys: ["C"], active: commentsOpen && !commentsHidden, toggle: true, onSelect: toggleCommentsPanel })
                  : (
                    <PsButton key="comments" icon active={commentsOpen && !commentsHidden} tip={commentsTip} keys={["C"]} onClick={toggleCommentsPanel} className="relative" data-hidden={commentsHidden ? "true" : undefined}>
                      {commentsHidden ? <MessageCircleOff /> : <MessageCircle />}
                      {commentCount > 0 && <span className="ps-ccount">{commentCount}</span>}
                    </PsButton>
                  ),
                tight && moreItem({ key: "comments-shown", label: "Comments on the page", icon: commentsHidden ? <MessageCircleOff /> : <MessageCircle />, keys: ["⇧", "C"], toggle: true, active: !commentsHidden, onSelect: toggleCommentsShown }),
                <PsDivider key="d3" />,
                tight
                  ? moreItem({ key: "open", group: "out", label: "Open this state in the prototype (new tab)", icon: <ExternalLink />, onSelect: () => desired && window.open(desired, "_blank", "noopener") })
                  : (
                    <a key="open" className="ps-btn ps-icon" href={desired ?? "#"} target="_blank" rel="noreferrer" title="Open this state in the prototype itself (new tab)" aria-label="Open this state in the prototype itself (new tab)">
                      <ExternalLink />
                    </a>
                  ),
                moreItem({ key: "bar", group: "out", label: isBar ? "Float the toolbar" : "Dock as a full-width bar (keeps the app intact)", icon: isBar ? <PictureInPicture2 /> : <PanelBottom />, onSelect: toggleBar }),
                ...chromeItems,
              ]}
            />
          </div>
          {/* Part of the toolbar, never a label of its own: the bar's right end, or the pill's footer. */}
          <MockNotice className="ps-dock-notice" />
          </div>
        </div>
      )}
      {drag && <DockTargetGhost anchor={drag.target} />}
      {commentsOpen && !hidden && !commentsHidden && <CommentsPanel
          wireframe={wireOn}
          here={{ label: page.label, test: (c) => placeOf(c) === "page" && c.page === page.id && commentDimsEqual(c.dims, dims), open: (c) => setParam("c", c.id) }}
          onClose={() => setParam("comments", null)} onAdd={() => { setParam("comments", null); setPlacing(true) }} />}
      <ShortcutsSheet
        items={[
          ...NAV_SHORTCUTS,
          ["Annotations: hidden → on hover → all", "N"], ["Inspect", "I"], ["Tweak", "R"], ["Wireframe", "W"], ["New comment", "M"], ["Comments panel", "C"], ["Show / hide comments on the page", "⇧ C"], ["Dimensions panel", "D"], ["Back to where you came from", "B"],
          ["Guide: next / previous", "→ ←"], ["Exit guide / close", "Esc"], ["Theme", "T"], ["Hide / show UI", "⌘ \\ ⇧ H"], ["This sheet", "?"],
        ]}
      />
    </div>
  )
}

/** A state's comments in the selector's menu: open ones stand out (comment teal), addressed and closed ones stay quiet. Named in the option's label. */
function StateCommentCount({ n }: { n: StateCount }) {
  if (n.open) return <span className="ps-scount" data-open="" aria-hidden>{n.open}</span>
  const rest = n.addressed + n.closed
  return rest ? <span className="ps-scount" aria-hidden>{rest}</span> : null
}

function DockTargetGhost({ anchor }: { anchor: ToolbarAnchor }) {
  const w = 360
  const h = 44
  const style: React.CSSProperties = { width: w, height: h }
  if (anchor.startsWith("top")) style.top = 16
  else style.bottom = 16
  if (anchor.endsWith("left")) style.left = 16
  else if (anchor.endsWith("right")) style.right = 16
  else {
    style.left = "50%"
    style.transform = "translateX(-50%)"
  }
  return <div className="ps-dock-target" style={style} />
}
