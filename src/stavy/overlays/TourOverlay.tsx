import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react"
import { createPortal } from "react-dom"
import { useNavigate } from "react-router-dom"
import { ArrowLeft, ArrowRight, X, Check } from "../icons"
import { findTarget, getPage, pageUrl, resolveDims, matchAppUrl, dimsEqual } from "../manifest"
import { PsButton, Chip, useHotkeys } from "../chrome"
import { StavyLayer } from "../toplayer"
import { frameDoc, frameHref, hostRect, onFrameChange, type HostRect } from "../frame"
import { gateFrame, holdFrame } from "../hold"
import type { GuideApi } from "../guide"
import type { Scenario, ScenarioStep } from "../types"

function sameRect(a: HostRect, b: HostRect) {
  return a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height
}

/** How long a target may stay missing before the "not found" banner shows — long
 *  enough that an ordinary step transition or a late-mounting widget never
 *  flashes it, short enough to still flag a genuinely wrong target. */
const MISSING_GRACE_MS = 2500

/** After the app got the click: how long the next step may take to show up before we navigate to it. */
const ADVANCE_WAIT_MS = 1500
const ADVANCE_POLL_MS = 50
/** When Next itself clicked the target there is no reviewer to wait for: the app either answered at once or the next
 *  step is loaded as its registered scene (the same end state as after the long wait). One short check, no more. */
const NEXT_CHECK_MS = 150
/** The card says it is working only when a step takes longer than this to show: a quick step never flashes the note. */
const WORKING_AFTER_MS = 250
/** The card shows the next step at once on Next; if the tour has not got there by then, it goes back to the step it is on. */
const ADVANCE_GIVE_UP_MS = 4000
/** The halo's fade (CSS --ps-dur-fade) plus a frame: how long the outgoing ring stays mounted. */
const HALO_OUT_MS = 200
/** After Next, how long the halo waits on the same document for the next target before fading out (else it glides there). */
const HALO_BRIDGE_MS = 300

/** Diagnostics ("target not found") are for authors: `?debug=1` shows them, viewers get the step as a plain card. */
const debugOn = () => {
  try {
    return new URLSearchParams(window.location.search).get("debug") === "1"
  } catch {
    return false
  }
}

/** `?debug=1`: one line per advance saying how the tour got to the next step. */
function logAdvance(scenario: Scenario, from: number, how: string) {
  if (debugOn()) console.info(`[stavy] tour "${scenario.id}" step ${from + 1} -> ${from + 2}: ${how}`)
}

const CLICKABLE = "a,button,input,select,textarea,summary,label,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=switch],[tabindex]"
function isClickable(el: Element): boolean {
  if (el.closest(CLICKABLE)) return true
  try {
    return (el.ownerDocument.defaultView?.getComputedStyle(el).cursor ?? "") === "pointer"
  } catch {
    return false
  }
}

/**
 * Did the app itself reach `next`? Only when the frame is at the next step's
 * registered state — a target being present proves nothing (two steps often
 * share one, and a live app can wander off the registered path). A step
 * marked `via: "click"` lives in component state with no URL of its own:
 * there, its target appearing is the signal. Anything else is loaded fresh.
 */
function stepSatisfied(iframe: HTMLIFrameElement, next: ScenarioStep): boolean {
  const d = frameDoc(iframe)
  if (!d) return false
  if (next.via === "click" && next.target && findTarget(d, next.target)) return true
  const href = frameHref(iframe)
  const m = href ? matchAppUrl(href) : null
  const np = getPage(next.page)
  return !!(m && np && m.page.id === np.id && dimsEqual(m.dims, resolveDims(np, next.dims)))
}

function stepUrl(scenario: Scenario, idx: number, carry?: Record<string, string>): string {
  const st = scenario.steps[idx]
  const page = getPage(st.page)
  const dims = page ? resolveDims(page, st.dims) : (st.dims ?? {})
  return pageUrl(st.page, dims, { tour: scenario.id, ts: String(idx), ...carry })
}

/**
 * Guided walkthrough over the player frame. The target lives inside the
 * prototype's document; its halo is measured in host viewport coordinates
 * and drawn in a fixed layer, tracking the frame's scroll and resize. The
 * step card sits in the Stavy top layer.
 */
export function TourOverlay({
  scenario,
  stepIdx,
  iframe,
  doc,
  exitUrl,
  carry,
  pending,
  onAdvanceInPlace,
  onExitInPlace,
  controls,
  quiet,
  insets,
}: {
  scenario: Scenario
  stepIdx: number
  iframe: HTMLIFrameElement | null
  /** The frame's current document (null while loading) */
  doc: Document | null
  exitUrl: string
  /** Viewer mode flags (w/a/i) to keep across tour steps. */
  carry?: Record<string, string>
  /** The frame is loading this step's state: it still shows the outgoing document, so nothing is highlighted yet. */
  pending?: boolean
  /** Move to step `idx` by changing only the viewer URL — the frame stays exactly as the app left it. */
  onAdvanceInPlace?: (idx: number) => void
  /** Leave the tour without touching the frame. */
  onExitInPlace?: () => void
  /** The dock's guide controls drive the guide through this: one implementation of Next (it clicks the target, holds, waits). */
  controls?: { current: GuideApi | null }
  /** The card steps aside (a dock menu is open over where it sits); the halo stays. */
  quiet?: boolean
  /** Space a docked bar takes at the top or bottom of the window: the card stays clear of it. */
  insets?: { top: number; bottom: number }
}) {
  const navigate = useNavigate()
  const step = scenario.steps[stepIdx]
  const [rect, setRect] = useState<HostRect | null>(null)
  const [missing, setMissing] = useState(false)
  const isLast = stepIdx === scenario.steps.length - 1
  /** The target was on screen and then went away by itself (a spinner finished, a toast timed out). */
  const [passed, setPassed] = useState(false)
  // Next answers at once: the card shows the step it is going to while the app (or the next screen) catches up.
  const [advancingTo, setAdvancingTo] = useState<number | null>(null)
  const advancingRef = useRef(false)
  advancingRef.current = advancingTo != null
  useEffect(() => {
    setAdvancingTo(null)
  }, [stepIdx, scenario.id])
  useEffect(() => {
    if (advancingTo == null) return
    const t = setTimeout(() => setAdvancingTo(null), ADVANCE_GIVE_UP_MS)
    return () => clearTimeout(t)
  }, [advancingTo])
  // For a moment after Next the halo may stay where it is: if the next target turns up on the same document it glides there.
  const [bridge, setBridge] = useState(false)
  const bridgeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(bridgeTimer.current), [])
  const startAdvance = () => {
    if (isLast) return
    setAdvancingTo(stepIdx + 1)
    setBridge(true)
    clearTimeout(bridgeTimer.current)
    bridgeTimer.current = setTimeout(() => setBridge(false), HALO_BRIDGE_MS)
  }
  // A working note only once a step is genuinely slow to show.
  const busy = !!pending || advancingTo != null
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    setSlow(false)
    if (!busy) return
    const t = setTimeout(() => setSlow(true), WORKING_AFTER_MS)
    return () => clearTimeout(t)
  }, [busy, stepIdx])
  // Card positions are worked out in pixels (so a move can glide): follow the window.
  const [, setWinSize] = useState(0)
  useEffect(() => {
    const onResize = () => setWinSize(window.innerWidth * 10000 + window.innerHeight)
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])

  // Holding: a `hold` step keeps the app where it is (timers wait) until Next.
  // `holdNext` covers the moment between the click that starts a transient
  // state and the tour arriving on its step — a short spinner would be gone by then.
  const holdNext = useRef(false)
  useEffect(() => {
    holdNext.current = false
  }, [stepIdx])
  useEffect(() => {
    if (!iframe) return
    gateFrame(iframe)
    holdFrame(iframe, !!step?.hold || holdNext.current)
  }, [iframe, doc, step])
  useEffect(() => () => holdFrame(iframe, false), [iframe])

  useEffect(() => {
    setRect(null)
    setMissing(false)
    setPassed(false)
    if (!step?.target || !iframe || pending) return

    let disposed = false
    let scrolled = false
    let seen = false
    let followUntil = 0
    let observedDoc: Document | null = null
    let mo: MutationObserver | null = null
    let missTimer: ReturnType<typeof setTimeout> | null = null
    // Reset whenever the frame (re)loads, so a hard reload mid-step gets its
    // own grace period rather than inheriting one that already ran out.
    let activity = Date.now()

    const clearMissTimer = () => {
      if (missTimer != null) {
        clearTimeout(missTimer)
        missTimer = null
      }
    }
    const armMissTimer = () => {
      clearMissTimer()
      const wait = Math.max(0, MISSING_GRACE_MS - (Date.now() - activity))
      missTimer = setTimeout(() => {
        if (disposed) return
        setMissing(true)
        console.info(`[stavy] tour "${scenario.id}" step ${stepIdx + 1}: target "${step.target}" not found in the frame after ${MISSING_GRACE_MS} ms; showing the step without a highlight.`)
      }, wait)
    }
    // Keep observing the frame's CURRENT document for the target mounting —
    // never a captured `doc`, which can lag a same-document (pushState) tour
    // navigation or point at a document a hard reload has since replaced.
    // A document that is still being replaced (the swap between states, a narrow window's slower boot) can
    // have no root yet, or belong to a frame already gone: not observable yet, so the next poke tries again.
    const observe = (d: Document): boolean => {
      const root = d.documentElement
      if (!root) return false
      mo?.disconnect()
      try {
        mo = new MutationObserver(check)
        mo.observe(root, { childList: true, subtree: true, attributes: true })
        return true
      } catch {
        mo = null
        return false
      }
    }
    const check = () => {
      const d = frameDoc(iframe)
      if (!d) return
      if (d !== observedDoc && observe(d)) observedDoc = d
      const el = findTarget(d, step.target!)
      if (!el) {
        setRect(null)
        // After Next (or the reviewer) clicked it, the target going away is the app moving on, not a passing moment.
        if (seen && !step.hold && !advancingRef.current) {
          // Gone by itself: the card says so instead of pointing at nothing.
          setPassed(true)
          console.info(`[stavy] tour "${scenario.id}" step ${stepIdx + 1}: target "${step.target}" went away while the step was showing; add "hold": true to keep this state on screen until Next.`)
          return
        }
        armMissTimer()
        return
      }
      seen = true
      setPassed(false)
      clearMissTimer()
      setMissing(false)
      if (!scrolled) {
        scrolled = true
        el.scrollIntoView({ block: "center", behavior: "smooth" })
      }
      const next = hostRect(el, iframe)
      setRect((prev) => (prev && sameRect(prev, next) ? prev : next))
      // Dialogs and drawers scale or slide in without mutating the DOM, so for
      // a moment after the target appears, follow it every frame.
      if (!followUntil) {
        followUntil = Date.now() + 900
        const follow = () => {
          if (disposed || Date.now() > followUntil) return
          const d2 = frameDoc(iframe)
          const el2 = d2 && findTarget(d2, step.target!)
          if (el2) {
            const r = hostRect(el2, iframe)
            setRect((prev) => (prev && sameRect(prev, r) ? prev : r))
          }
          requestAnimationFrame(follow)
        }
        requestAnimationFrame(follow)
      }
    }

    check()
    const onLoad = () => {
      activity = Date.now()
      followUntil = 0
      check()
    }
    iframe.addEventListener("load", onLoad)
    // …while scroll/resize (inside the frame and out) track continuously,
    // and act as a fallback poke for a target the MutationObserver missed.
    const off = onFrameChange(iframe, check)
    return () => {
      disposed = true
      clearMissTimer()
      mo?.disconnect()
      iframe.removeEventListener("load", onLoad)
      off()
    }
  }, [step, iframe, doc, stepIdx, pending])

  // The app gets every click. When the highlighted element is clicked (by the
  // viewer or by the reviewer) we let it through, then wait for the app to
  // reach what the next step needs; only if it never does, navigate there.
  const pendingRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const lastPress = useRef(0)
  /** Set while Next itself is clicking the target (the reviewer did not): the app only gets a short check to answer. */
  const viewerClick = useRef(false)
  const cancelPending = () => {
    if (pendingRef.current != null) clearInterval(pendingRef.current)
    pendingRef.current = null
  }
  useEffect(() => cancelPending, [stepIdx, iframe])

  const goNext = () => navigate(isLast ? exitUrl : stepUrl(scenario, stepIdx + 1, carry))

  /** The app has just received the click on this step's target. */
  const afterTargetClick = () => {
    const byNext = viewerClick.current
    viewerClick.current = false
    if (pendingRef.current != null || !iframe) return
    startAdvance()
    if (isLast) {
      // Nothing more to wait for: leave the tour with the app as the click left it.
      pendingRef.current = setInterval(() => {
        cancelPending()
        if (onExitInPlace) onExitInPlace()
        else navigate(exitUrl)
      }, 300)
      return
    }
    const next = scenario.steps[stepIdx + 1]
    if (next.hold) {
      holdNext.current = true
      holdFrame(iframe, true)
    }
    // Next clicked it, and the next step is a registered scene of its own (not held, not reached by a click
    // inside the app): give the app one short check, then load the scene. Only a reviewer's own click earns the long wait.
    waitForNext(next, byNext && !next.hold && next.via !== "click")
  }

  /** Move on once the app shows `next`; navigate there if it doesn't within ADVANCE_WAIT_MS (or, `brief`, NEXT_CHECK_MS). */
  const waitForNext = (next: ScenarioStep, brief = false) => {
    if (!iframe) return
    const started = Date.now()
    const limit = brief ? NEXT_CHECK_MS : ADVANCE_WAIT_MS
    pendingRef.current = setInterval(() => {
      const waited = Date.now() - started
      if (stepSatisfied(iframe, next)) {
        cancelPending()
        logAdvance(scenario, stepIdx, "in-place")
        if (onAdvanceInPlace) onAdvanceInPlace(stepIdx + 1)
        else goNext()
      } else if (waited >= limit) {
        cancelPending()
        logAdvance(scenario, stepIdx, brief ? `navigate after ${waited} ms` : `fallback after ${waited} ms`)
        goNext()
      }
    }, brief ? Math.min(ADVANCE_POLL_MS, 30) : ADVANCE_POLL_MS)
  }

  useEffect(() => {
    if (!step?.target || !iframe) return
    // Menus (Radix Select, dropdowns) open on pointerdown and swallow the
    // click that follows, so the press counts as the interaction; the click
    // covers keyboard activation and the viewer's own Next.
    const onPress = (e: Event) => {
      const d = frameDoc(iframe)
      const el = d && findTarget(d, step.target!)
      // (no `instanceof Node`: the target belongs to the frame's realm, not ours)
      if (!el || !e.target || !el.contains(e.target as Node)) return
      if (e.type === "pointerdown") {
        if ((e as PointerEvent).button !== 0) return
        lastPress.current = Date.now()
      } else if (Date.now() - lastPress.current < 1000) return
      afterTargetClick()
    }
    const d = frameDoc(iframe)
    d?.addEventListener("pointerdown", onPress, { capture: true })
    d?.addEventListener("click", onPress, { capture: true })
    return () => {
      d?.removeEventListener("pointerdown", onPress, { capture: true })
      d?.removeEventListener("click", onPress, { capture: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, doc, iframe, scenario, stepIdx, isLast, exitUrl, carry, navigate, onAdvanceInPlace, onExitInPlace])

  /** Next / →: do what a reviewer would do — click the target — or just move on when there is nothing to click. */
  const advance = () => {
    if (pendingRef.current != null) return
    startAdvance()
    // A held step: Next lets the app finish what it was doing, then follows it.
    if (step?.hold && iframe) {
      holdFrame(iframe, false)
      const next = scenario.steps[stepIdx + 1]
      if (isLast) {
        if (onExitInPlace) onExitInPlace()
        else navigate(exitUrl)
      } else if (next.hold) {
        holdNext.current = true
        holdFrame(iframe, true)
        waitForNext(next)
      } else waitForNext(next)
      return
    }
    const d = iframe && frameDoc(iframe)
    const el = step?.target && d ? findTarget(d, step.target) : null
    if (el && isClickable(el)) {
      viewerClick.current = true
      ;(el as HTMLElement).click()
      viewerClick.current = false
      return
    }
    // Nothing to click. Stay put when the next step is already on screen.
    const next = scenario.steps[stepIdx + 1]
    if (!isLast && iframe && next && stepSatisfied(iframe, next) && onAdvanceInPlace) {
      logAdvance(scenario, stepIdx, "in-place")
      onAdvanceInPlace(stepIdx + 1)
    } else {
      if (!isLast) logAdvance(scenario, stepIdx, "navigate")
      goNext()
    }
  }

  const goPrev = () => stepIdx > 0 && advancingTo == null && navigate(stepUrl(scenario, stepIdx - 1, carry))
  const exitGuide = () => (onExitInPlace ? onExitInPlace() : navigate(exitUrl))
  useHotkeys({ ArrowRight: advance, ArrowLeft: goPrev })
  if (controls)
    controls.current = {
      next: () => (isLast ? exitGuide() : advance()),
      prev: goPrev,
      jump: (idx) => {
        if (idx === stepIdx || idx < 0 || idx >= scenario.steps.length) return
        cancelPending()
        setAdvancingTo(null)
        navigate(stepUrl(scenario, idx, carry))
      },
    }
  useEffect(() => () => void (controls && (controls.current = null)), [controls])

  // Real card height for flip/clamp — a hardcoded estimate mispositions long step notes.
  const cardRef = useRef<HTMLDivElement>(null)
  const [cardH, setCardH] = useState(200)
  useLayoutEffect(() => {
    const h = cardRef.current?.offsetHeight
    if (h) setCardH(h)
  })

  // The halo: drawn on the step's own document only; it fades in where it lands, fades out where it was, and glides
  // when the next step's target is on the same document (an in-place advance). Right after Next it may hold its
  // place briefly while the app swaps the old target for the new one, so that move is a glide too, not a blink.
  const lastHalo = useRef<{ rect: HostRect; step: number; doc: Document | null } | null>(null)
  const wasOn = useRef(false)
  const glideUntil = useRef(0)
  const curDoc = iframe ? frameDoc(iframe) : null
  const held = !rect && bridge && wasOn.current && !!lastHalo.current && !!curDoc && lastHalo.current.doc === curDoc
  const haloRect = rect ?? (held ? lastHalo.current!.rect : null)
  const haloOn = !!haloRect && !pending
  if (haloOn && rect) {
    const prev = lastHalo.current
    if (prev && prev.doc && prev.doc === curDoc && (prev.step !== stepIdx || bridge) && !sameRect(prev.rect, rect)) glideUntil.current = Date.now() + 300
    lastHalo.current = { rect, step: stepIdx, doc: curDoc }
  }
  const glide = haloOn && Date.now() < glideUntil.current
  const [haloOut, setHaloOut] = useState<HostRect | null>(null)
  useLayoutEffect(() => {
    if (wasOn.current && !haloOn && lastHalo.current) {
      setHaloOut(lastHalo.current.rect)
      const t = setTimeout(() => setHaloOut(null), HALO_OUT_MS)
      wasOn.current = haloOn
      return () => clearTimeout(t)
    }
    if (haloOn) setHaloOut(null)
    wasOn.current = haloOn
  }, [haloOn])

  // Until the next step's target is found (Next pressed, the screen loading or mounting) the card stays where it was; when it moves to the
  // next step's place it glides there (only then: within a step it tracks its target exactly).
  const lastCard = useRef<{ top: number; left: number } | null>(null)
  const cardFrom = useRef<{ idx: number; hasRect: boolean } | null>(null)
  const cardGlideUntil = useRef(0)

  if (!step) return null

  const shownIdx = advancingTo ?? stepIdx
  const shown = scenario.steps[shownIdx] ?? step
  const pad = 6
  const GAP = 16
  const MARGIN = 16
  const CARD_W = Math.min(320, window.innerWidth - 2 * MARGIN) // w-80
  const topEdge = insets?.top ?? 0
  const bottomEdge = window.innerHeight - (insets?.bottom ?? 0)
  // Centred in the window, moved only as far as needed to stay clear of a docked bar.
  const centred = () => ({ top: Math.max(topEdge + MARGIN, Math.min((window.innerHeight - cardH) / 2, bottomEdge - MARGIN - cardH)), left: Math.max(MARGIN, (window.innerWidth - CARD_W) / 2) })
  let pos: { top: number; left: number }
  if (rect) {
    const below = rect.top + rect.height + GAP
    const fitsBelow = below + cardH + MARGIN <= bottomEdge
    pos = {
      top: fitsBelow ? below : Math.max(topEdge + MARGIN, rect.top - GAP - cardH),
      left: Math.max(MARGIN, Math.min(rect.left, window.innerWidth - CARD_W - MARGIN)),
    }
  } else if (lastCard.current && step.target && !missing && !passed) {
    // Still looking for this step's target (on its way, or the new screen is mounting it): no detour through a fallback.
    pos = lastCard.current
  } else if (!step.target || missing || passed) {
    // No target, or none to be found: the step is a plain centred card.
    pos = centred()
  } else {
    pos = { top: Math.max(topEdge + MARGIN, bottomEdge - 96 - cardH), left: centred().left }
  }
  lastCard.current = pos
  const from = cardFrom.current
  if (from && (from.idx !== shownIdx || (!from.hasRect && !!rect))) cardGlideUntil.current = Date.now() + 350
  cardFrom.current = { idx: shownIdx, hasRect: !!rect }
  const cardStyle: CSSProperties = { top: pos.top, left: pos.left }
  const haloBox = (r: HostRect): CSSProperties => ({ position: "absolute", top: r.top - pad, left: r.left - pad, width: r.width + pad * 2, height: r.height + pad * 2 })

  return (
    <>
      {createPortal(
        <div className="ps-fixed-layer" data-ps-ui>
          {haloOut && !haloOn && <div key="out" className="ps-halo-out" style={haloBox(haloOut)} aria-hidden />}
          {haloOn && haloRect && <div key="in" className="ps-halo" data-glide={glide ? "" : undefined} style={haloBox(haloRect)} />}
        </div>,
        document.body
      )}
      <StavyLayer>
        <div ref={cardRef} className="ps ps-glass-strong ps-tour-card fixed w-80 rounded-2xl p-4" style={cardStyle} data-ps-ui data-step={shownIdx} data-quiet={quiet ? "" : undefined} data-glide={Date.now() < cardGlideUntil.current ? "" : undefined}>
          <button className="absolute top-3 right-3 cursor-pointer transition-colors" style={{ color: "var(--ps-faint)" }} onClick={exitGuide} title="Exit tour" aria-label="Exit guide">
            <X className="size-4" />
          </button>
          <div className="flex items-center gap-2 mb-2.5 pr-7">
            <Chip sm accent className="min-w-0 shrink" title={scenario.label}>
              <span className="truncate min-w-0">{scenario.label}</span>
            </Chip>
            <span className="shrink-0 whitespace-nowrap text-[11px] tabular-nums" style={{ color: "var(--ps-muted)" }}>
              {shownIdx + 1} / {scenario.steps.length}
            </span>
          </div>
          {/* Keyed by step: the new text eases in instead of snapping. */}
          <div key={shownIdx} className="ps-tour-text">
            <div className="ps-tour-title font-semibold text-[13.5px] mb-1">{shown.title}</div>
            {shown.note && (
              <p className="text-[12.5px] leading-relaxed mb-3" style={{ color: "var(--ps-muted)" }}>
                {shown.note}
              </p>
            )}
          </div>
          {busy && slow && shown.target && (
            <p className="flex items-center gap-1.5 text-[11px] mb-3" style={{ color: "var(--ps-faint)" }} role="status" data-ps-working>
              <span className="inline-block size-1.5 rounded-full animate-pulse" style={{ background: "var(--ps-faint)" }} aria-hidden />
              Loading this screen
            </p>
          )}
          {passed && advancingTo == null && (
            <p className="text-[11px] mb-3" style={{ color: "var(--ps-faint)" }}>
              This was a passing moment; the app has moved on.
            </p>
          )}
          {step.target && missing && advancingTo == null && debugOn() && (
            <p className="text-[11px] mb-3" style={{ color: "var(--ps-pin)" }}>
              Target <code className="ps-mono">{step.target}</code> not found on this screen.
            </p>
          )}
          <div className="flex items-center justify-between">
            <PsButton disabled={stepIdx === 0 || advancingTo != null} onClick={() => navigate(stepUrl(scenario, stepIdx - 1, carry))}>
              <ArrowLeft /> Prev
            </PsButton>
            {isLast ? (
              <PsButton primary onClick={exitGuide}>
                <Check /> Done
              </PsButton>
            ) : (
              <PsButton primary onClick={advance}>
                Next <ArrowRight />
              </PsButton>
            )}
          </div>
        </div>
      </StavyLayer>
    </>
  )
}

export { stepUrl }
