import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { Crosshair, SlidersVertical, Maximize2, MessageCircle, MessageCirclePlus, Minus, Pencil, Play, Plus, Redo2, Undo2 } from "../icons"
import { cn } from "../cn"
import { manifest } from "../manifest"
import { Inspector } from "../overlays/Inspector"
import { cardHit } from "../canvas/cardHit"
import { useDev } from "../dev"
import { PsButton, PsDivider, ShortcutsSheet, cycleTheme, useChrome, useHotkeys } from "../chrome"
import { NAV_SHORTCUTS, NavPill, TopBar, moreItem, useChromeItems } from "../nav"
import { PanZoom, clampK, type PanZoomHandle, type Transform } from "../canvas/PanZoom"
import { CanvasInspectContext, CanvasViewportContext, type CanvasInspect, type CanvasViewport } from "../canvas/visibility"
import type { BoardFile } from "../types"
import { findItem, walkItems } from "./layout"
import { AddPalette } from "./Palette"
import { rememberView } from "./store"
import { SurfaceCommentLayer } from "../comments/SurfaceCommentLayer"
import { CommentsPanel } from "../comments/CommentsPanel"
import { useComments } from "../comments/store"
import { StatusControl } from "../status"
import { InlineInput, useBoardEditor } from "./editor"

/**
 * An authored board (stavy-content/boards/<id>.json): a free-form canvas page
 * an agent composes from the app's states and a designer refines. Rendered on
 * the same PanZoom as the map; items without coordinates are laid out by
 * `layoutBoard`, so a board written with zero coordinates still reads well.
 *
 * With the dev endpoint the board is editable (toggle with E); the editing
 * itself lives in ./editor (shared with the map's own layer).
 */

/** The zoom a board opens at when fitting it whole would make its text unreadable. */
const READABLE = 0.6

function parseView(v: string | null): Transform | null {
  if (!v) return null
  const [x, y, k] = v.split(",").map(Number)
  if ([x, y, k].some((n) => !Number.isFinite(n))) return null
  return { x, y, k: clampK(k) }
}

export function BoardView() {
  const [sp, setSp] = useSearchParams()
  const id = sp.get("b") ?? ""
  const dev = useDev()
  const writable = !!dev?.writable
  const { hidden, theme, setTheme, setHidden } = useChrome()
  const chromeItems = useChromeItems()

  /* ---------------- modes ---------------- */

  const editMode = writable && sp.get("e") === "1"
  const liveMode = sp.get("live") === "1"
  const wireframe = sp.get("w") === "1"
  const setFlag = (k: string, on: boolean) => {
    const next = new URLSearchParams(sp)
    if (on) next.set(k, "1")
    else next.delete(k)
    setSp(next, { replace: true })
  }
  /** Inspect and Tweak share the picking surface: turning one on turns the other off. */
  const toggleTool = (k: "i" | "tw") => {
    const on = k === "i" ? sp.get("i") === "1" : sp.get("tw") === "1"
    const next = new URLSearchParams(sp)
    next.delete("i")
    next.delete("tw")
    if (!on) next.set(k, "1")
    setSp(next, { replace: true })
  }

  const pz = useRef<PanZoomHandle>(null)
  const contentElRef = useRef<HTMLDivElement | null>(null)
  const { board, error, commit, layout, sizes, selection, setSelection, editing, setEditing, addItem, doUndo, doRedo, canUndo, canRedo, saveState, layer, marqueeEl, background } =
    useBoardEditor({ file: `boards/${id}.json`, editMode, wireframe, pz, contentElRef })

  /* ---- comments: on an item or a point of the board ---- */
  const { comments } = useComments()
  const [placing, setPlacing] = useState(false)
  const commentsOpen = sp.get("comments") === "1"
  const openCommentId = sp.get("c")
  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(sp)
    if (v == null) next.delete(k)
    else next.set(k, v)
    setSp(next, { replace: true })
  }
  const boardComments = comments.filter((c) => c.board === id && !c.resolved).length
  const itemIdOf = useCallback((el: Element) => el.getAttribute("data-item-id"), [])
  /* ---------------- viewport ---------------- */

  const zoomLabel = useRef<HTMLSpanElement>(null)
  const urlView = useRef(parseView(sp.get("v")))
  const initialT = useRef<Transform>(urlView.current ?? { x: 120, y: 160, k: 0.5 })
  const [t, setT] = useState<Transform>(initialT.current)
  const vpListeners = useRef<Set<() => void>>(new Set())
  const canvasViewport = useMemo<CanvasViewport>(
    () => ({
      get: () => pz.current?.get() ?? initialT.current,
      subscribe: (fn) => {
        vpListeners.current.add(fn)
        return () => void vpListeners.current.delete(fn)
      },
      viewportEl: () => contentElRef.current?.parentElement ?? null,
      contentEl: () => contentElRef.current,
    }),
    []
  )
  // Inspect on a board: the same panel as the map, docked to the window edge.
  // Off while editing — the pointer belongs to the editor then.
  const tweak = sp.get("tw") === "1" && !editMode
  const inspect = sp.get("i") === "1" && !editMode && !tweak
  const picking = inspect || tweak
  const [hold, setHold] = useState<HTMLIFrameElement | null>(null)
  const [viewportEl, setViewportEl] = useState<HTMLElement | null>(null)
  const inspectCtx = useMemo<CanvasInspect>(() => ({ on: picking, live: liveMode, hold }), [picking, liveMode, hold])
  const fmtZoom = (k: number) => (k >= 1 ? `${k.toFixed(1)}×` : `${Math.round(k * 100)}%`)
  const onLive = useCallback((lt: Transform) => {
    if (zoomLabel.current) zoomLabel.current.textContent = fmtZoom(lt.k)
    for (const fn of vpListeners.current) fn()
  }, [])

  const fit = useCallback(
    (smooth = true, readable = false) => {
      const b = layout.bbox
      if (!b.w || !b.h) return
      const vw = window.innerWidth
      const vh = window.innerHeight
      const top = 200 // room for the chrome and the board's own title
      const k = clampK(Math.min((vw - 160) / b.w, (vh - top - 60) / b.h, 1))
      // Opening a board: a whole board fitted is often 20–30%, where its text is 4 px tall. Open it readable
      // instead, at 60% on its first section (top left, under its title); "Fit the board" (2) still shows it all.
      if (readable && k < READABLE) {
        const kr = clampK(Math.min(READABLE, 1))
        const left = Math.max(24, (vw - b.w * kr) / 2)
        // Under the top bar, however many rows it takes, with room for the board's title above the items.
        const bar = document.querySelector(".ps-topbar")?.getBoundingClientRect().bottom ?? 60
        pz.current?.set({ k: kr, x: left - b.x * kr, y: Math.max(top, bar + 140) - b.y * kr }, smooth)
        return
      }
      pz.current?.set({ k, x: (vw - b.w * k) / 2 - b.x * k, y: top + (vh - top - 60 - b.h * k) / 2 - b.y * k }, smooth)
    },
    [layout.bbox]
  )
  // First visit (no ?v): fit once the items have been measured.
  const fitted = useRef(!!urlView.current)
  useEffect(() => {
    if (fitted.current || !board) return
    const n = (() => {
      let c = 0
      walkItems(board.items, () => c++)
      return c
    })()
    if (Object.keys(sizes).length < Math.min(n, 1) && n > 0) return
    const tm = setTimeout(() => {
      fitted.current = true
      fit(false, true)
    }, 120)
    return () => clearTimeout(tm)
  }, [board, sizes, fit])

  useEffect(() => {
    const tm = setTimeout(() => {
      const v = `${Math.round(t.x)},${Math.round(t.y)},${t.k.toFixed(3)}`
      rememberView(`b:${id}`, v)
      if (sp.get("v") === v) return
      // From the live URL: when the reader has just left this board (the mark, the switcher), never pull them back.
      const next = new URLSearchParams(window.location.search)
      if (next.get("b") !== id) return
      next.set("v", v)
      setSp(next, { replace: true })
    }, 300)
    return () => clearTimeout(tm)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t])

  useHotkeys({
    m: () => setPlacing((p) => !p),
    e: () => writable && setFlag("e", !editMode),
    l: () => setFlag("live", !liveMode),
    w: () => setFlag("w", !wireframe),
    t: () => setTheme(cycleTheme(theme)),
    "1": () => pz.current?.zoomBy(1 / (pz.current.get().k || 1), true),
    "2": () => fit(true),
    "0": () => fit(true),
    "+": () => pz.current?.zoomBy(1.5, true),
    "=": () => pz.current?.zoomBy(1.5, true),
    "-": () => pz.current?.zoomBy(1 / 1.5, true),
    i: () => toggleTool("i"),
    r: () => toggleTool("tw"),
    Escape: () => {
      if (placing) setPlacing(false)
      else if (openCommentId) setParam("c", null)
      else if (commentsOpen) setParam("comments", null)
      else if (inspect) setFlag("i", false)
      else if (tweak) setFlag("tw", false)
      else if (editing) setEditing(null)
      else if (selection.size) setSelection(new Set())
      else setHidden(false)
    },
  })

  const bbox = layout.bbox
  const empty = board && !board.items.some((i) => i.type !== "arrow")

  return (
    <CanvasViewportContext.Provider value={canvasViewport}>
      <CanvasInspectContext.Provider value={inspectCtx}>
        <div className="h-screen relative overflow-hidden" {...background}>
          {/* The chrome comes first in the DOM: Tab reaches the nav and the toolbar before the board. */}
          {!hidden && (
            <>
              <div className="ps-topstack">
              <TopBar
                retry={`${editMode}`}
                nav={<NavPill current={{ kind: "board", id, board }} />}
                meta={
                  board && (
                    <div className="ps ps-glass ps-bar-meta rounded-2xl" data-ps-ui>
                      <StatusControl
                        status={board.status}
                        ready={board.ready}
                        onChange={
                          writable
                            ? (v) => {
                                const { status: _s, ready: _r, ...rest } = board
                                commit({
                                  ...rest,
                                  ...(v ? { status: v } : {}),
                                  ...(v === "ready" ? { ready: { at: new Date().toISOString().slice(0, 10), ...(dev?.user ? { by: dev.user } : {}) } } : {}),
                                })
                              }
                            : undefined
                        }
                      />
                    </div>
                  )
                }
                tools={[
                  ...(writable
                    ? [
                        <PsButton key="edit" active={editMode} tip="Edit this board" keys={["E"]} tipBelow onClick={() => setFlag("e", !editMode)}>
                          <Pencil /> Edit
                        </PsButton>,
                        ...(editMode
                          ? [
                              <AddPalette key="add" onAdd={addItem} />,
                              <PsButton key="undo" icon tip="Undo" keys={["⌘", "Z"]} tipBelow disabled={!canUndo} onClick={doUndo}>
                                <Undo2 />
                              </PsButton>,
                              <PsButton key="redo" icon tip="Redo" keys={["⇧", "⌘", "Z"]} tipBelow disabled={!canRedo} onClick={doRedo}>
                                <Redo2 />
                              </PsButton>,
                              <span key="save" className={cn("ps-save", saveState === "error" && "is-error")} aria-live="polite">
                                {saveState === "saving" ? "Saving…" : saveState === "error" ? "Not saved" : saveState === "saved" ? "Saved" : ""}
                              </span>,
                            ]
                          : []),
                        <PsDivider key="d0" />,
                      ]
                    : []),
                  moreItem({ key: "inspect", label: "Inspect", text: true, toggle: true, tip: "Inspect: hover a screen to read its live DOM", icon: <Crosshair />, keys: ["I"], active: inspect, disabled: editMode, onSelect: () => toggleTool("i") }),
                  moreItem({ key: "tweak", label: "Tweak", text: true, toggle: true, tip: "Tweak: change spacing, alignment or a variant on a screen", icon: <SlidersVertical />, keys: ["R"], active: tweak, disabled: editMode, onSelect: () => toggleTool("tw") }),
                  moreItem({ key: "live", label: "Live", text: true, toggle: true, tip: "Live frames instead of snapshots for cards near the viewport", icon: <Play />, keys: ["L"], active: liveMode, onSelect: () => setFlag("live", !liveMode) }),
                  <PsDivider key="d1" />,
                  <PsButton
                    key="comment"
                    icon
                    active={placing}
                    tip="Leave a comment: click an item or the board"
                    keys={["M"]}
                    tipBelow
                    onClick={() => setPlacing((p) => !p)}
                    style={placing ? { color: "var(--ps-comment)", background: "var(--ps-comment-soft)" } : undefined}
                  >
                    <MessageCirclePlus />
                  </PsButton>,
                  <PsButton key="comments" icon active={commentsOpen} tip="Comments" tipBelow onClick={() => setParam("comments", commentsOpen ? null : "1")} className="relative">
                    <MessageCircle />
                    {boardComments > 0 && <span className="ps-ccount">{boardComments}</span>}
                  </PsButton>,
                  <PsDivider key="d2" />,
                  <PsButton key="zout" icon tip="Zoom out" keys={["−"]} tipBelow onClick={() => pz.current?.zoomBy(1 / 1.5, true)}>
                    <Minus />
                  </PsButton>,
                  <PsButton key="zl" className="ps-mono tabular-nums px-1.5 w-14 justify-center" tip="Fit the board" keys={["0"]} tipBelow onClick={() => fit(true)}>
                    <span ref={zoomLabel}>{fmtZoom(t.k)}</span>
                  </PsButton>,
                  <PsButton key="zin" icon tip="Zoom in" keys={["+"]} tipBelow onClick={() => pz.current?.zoomBy(1.5, true)}>
                    <Plus />
                  </PsButton>,
                  moreItem({ key: "fit", label: "Fit the board", icon: <Maximize2 />, keys: ["2"], onSelect: () => fit(true) }),
                  <PsDivider key="d3" />,
                  ...chromeItems,
                ]}
              />
              </div>

              <ShortcutsSheet
                items={[
                  ...NAV_SHORTCUTS,
                  ...(writable
                    ? ([
                        ["Edit mode", "E"],
                        ["Multi-select", "⇧ click, ⇧ drag"],
                        ["Duplicate", "⌘ D"],
                        ["Delete", "⌫"],
                        ["Nudge", "← → ↑ ↓"],
                        ["Undo / redo", "⌘ Z, ⇧ ⌘ Z"],
                        ["Edit text", "double-click or ↵"],
                      ] as Array<[string, string]>)
                    : []),
                  ["Live frames", "L"],
                  ["Leave a comment", "M"],
                  ["Wireframe", "W"],
                  ["Theme", "T"],
                  ["Zoom in / out", "+ −"],
                  ["100% / fit", "1 2"],
                  ["Hide / show UI", "⌘ \\ ⇧ H"],
                  ["This sheet", "?"],
                ]}
              />

              {commentsOpen && (
                <CommentsPanel
                  wireframe={wireframe}
                  here={{ label: board?.title ?? id, test: (c) => c.board === id, open: (c) => setParam("c", c.id) }}
                  onClose={() => setParam("comments", null)}
                  onAdd={() => {
                    setParam("comments", null)
                    setPlacing(true)
                  }}
                />
              )}

              {editMode && (
                <div className="ps ps-glass absolute bottom-4 left-4 z-20 rounded-xl px-3 py-1.5 flex items-center gap-4 text-[11px]" style={{ color: "var(--ps-muted)" }} data-ps-ui>
                  <span>drag to move</span>
                  <span>⇧ click or ⇧ drag to select more</span>
                  <span>double-click to edit text</span>
                  <span>⌘D duplicate, ⌫ delete</span>
                </div>
              )}
            </>
          )}
          <PanZoom ref={pz} initial={initialT.current} onCommit={setT} onLive={onLive} contentRef={(el) => {
            contentElRef.current = el
            if (el?.parentElement && el.parentElement !== viewportEl) setViewportEl(el.parentElement)
          }}>
            <div data-canvas-root className={cn("ps ps-board-root", wireframe && "proto-wireframe", editMode && "is-editing", inspect && "ps-inspect-on")} style={{ width: bbox.x + bbox.w, height: bbox.y + bbox.h }}>
              {board && (
                <BoardHeading board={board} x={bbox.x} y={bbox.y} editMode={editMode} onPatch={(p) => commit({ ...board, ...p })} />
              )}
              {layer}
            </div>
          </PanZoom>
          {board && (
            <SurfaceCommentLayer
              surface={id}
              itemSelector="[data-item-id]"
              itemIdOf={itemIdOf}
              itemLabel={(iid) => {
                const it = findItem(board.items, iid) as { title?: string } | undefined
                return it?.title
              }}
              placing={placing}
              onPlaced={() => setPlacing(false)}
              openId={openCommentId}
              onOpenChange={(cid) => setParam("c", cid)}
              reveal={(x, y) => {
                const k = Math.max(pz.current?.get().k ?? 0.5, 0.5)
                pz.current?.set({ k, x: window.innerWidth / 2 - x * k, y: window.innerHeight / 2 - y * k }, true)
              }}
            />
          )}
          {picking && !hidden && viewportEl && <Inspector key={tweak ? "tweak" : "inspect"} mode={tweak ? "tweak" : "inspect"} host={viewportEl} hit={cardHit} onClose={() => setFlag(tweak ? "tw" : "i", false)} onPinChange={setHold} />}

          {marqueeEl}

          {(error || empty) && (
            <div className="ps ps-glass-strong ps-board-empty" data-ps-ui>
              {error ? (
                <>
                  <div className="font-semibold mb-1">This board could not be loaded</div>
                  <div className="ps-sub">{error}</div>
                </>
              ) : (
                <>
                  <div className="font-semibold mb-1">An empty board</div>
                  <div className="ps-sub">
                    {writable
                      ? "Add a screen, a flow, a note or some Markdown with “Add”, or ask an agent to compose it."
                      : `Agents write boards to stavy-content/boards/${id}.json; run the prototype's dev server to edit here.`}
                  </div>
                </>
              )}
            </div>
          )}

        </div>
      </CanvasInspectContext.Provider>
    </CanvasViewportContext.Provider>
  )
}

/* ------------------------------------------------------------------ */


/** The board's own title and description, set in the canvas above its content like a page heading. */
function BoardHeading({ board, x, y, editMode, onPatch }: { board: BoardFile; x: number; y: number; editMode: boolean; onPatch: (p: Partial<BoardFile>) => void }) {
  const [edit, setEdit] = useState(false)
  return (
    <div className="ps-board-heading" style={{ left: x, top: y - 56 }} data-ps-ui={editMode ? true : undefined}>
      <div className="ps-zs-head">
        {edit ? (
          <InlineInput
            value={board.title}
            className="ps-board-title"
            onDone={(v) => {
              setEdit(false)
              if (v != null && v.trim() && v !== board.title) onPatch({ title: v.trim() })
            }}
          />
        ) : (
          <h1 className="ps-board-title" onDoubleClick={() => editMode && setEdit(true)}>
            {board.title}
          </h1>
        )}
        {board.description && <p className="ps-board-desc">{board.description}</p>}
      </div>
    </div>
  )
}
