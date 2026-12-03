import {
  Fragment,
  isValidElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { StavyLayer } from "./toplayer"
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  FileText,
  Keyboard,
  Layers,
  Map as MapIcon,
  MessageCircle,
  Moon,
  Pencil,
  Play,
  Plus,
  Presentation,
  Search,
  Sun,
  SunMoon,
  Trash2,
  Waypoints,
} from "./icons"
import { StavyMark, MoreDots, Changes } from "./mark"
import { cn } from "./cn"
import { Kbd, PsButton, PsDivider, cycleTheme, isTyping, useChrome } from "./chrome"
import { useDev } from "./dev"
import { manifest, pageUrl, stateLabel, STATE_DIM } from "./manifest"
import { stepUrl } from "./overlays/TourOverlay"
import { useComments } from "./comments/store"
import { usePresence } from "./presence"
import { boardHref, createBoard, docHref, homeHref, mapHref, rememberView, removeBoard, renameBoard, useContentIndex } from "./boards/store"
import type { BoardFile } from "./types"

/* ------------------------------------------------------------------ */
/* Where am I                                                           */
/* ------------------------------------------------------------------ */

export type NavCurrent =
  | { kind: "home" }
  | { kind: "map" }
  | { kind: "board"; id: string; board?: BoardFile | null }
  | { kind: "docs"; id?: string; title?: string }
  | { kind: "page"; id: string }

/** The navigation's keys, for every view's shortcuts sheet. */
export const NAV_SHORTCUTS: Array<[string, string]> = [
  ["Go to… (the switcher)", `${typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl"} K`],
  ["Home · Map · Flows · Docs · Comments · What changed", "G H/M/F/D/C/W"],
]

/** Kept for callers that still name the old switcher's type. */
export type PageRef = NavCurrent

type Icon = (p: React.SVGProps<SVGSVGElement>) => ReactNode

interface Row {
  key: string
  label: string
  icon: Icon
  go: () => void
  /** Muted text after the label (a count, a page name) */
  meta?: ReactNode
  /** "G then this letter" jumps here */
  hint?: string
  current?: boolean
  title?: string
  /** Indented under a disclosure row */
  child?: boolean
  /** A disclosure (Flows): toggles instead of navigating */
  expanded?: boolean
}

/* ------------------------------------------------------------------ */
/* Menu keyboard: one roving focus for every chrome menu                */
/* ------------------------------------------------------------------ */

const ITEMS = '[role="menuitem"]:not([disabled]),[role="menuitemcheckbox"]:not([disabled])'

export function menuItems(menu: HTMLElement | null): HTMLElement[] {
  return menu ? [...menu.querySelectorAll<HTMLElement>(ITEMS)] : []
}

/**
 * ↑/↓ move, Home/End jump, Esc closes and gives focus back to the trigger,
 * Tab leaves (and closes). Returns true when it handled the key.
 */
export function menuKey(e: ReactKeyboardEvent, menu: HTMLElement | null, close: (refocus: boolean) => void): boolean {
  const items = menuItems(menu)
  const i = items.indexOf(document.activeElement as HTMLElement)
  const to = (j: number) => {
    e.preventDefault()
    items[(j + items.length) % items.length]?.focus()
  }
  switch (e.key) {
    case "ArrowDown":
      to(i + 1)
      return true
    case "ArrowUp":
      to(i <= 0 ? items.length - 1 : i - 1)
      return true
    case "Home":
      to(0)
      return true
    case "End":
      to(items.length - 1)
      return true
    case "Escape":
      e.preventDefault()
      e.stopPropagation()
      close(true)
      return true
    case "Tab":
      close(false)
      return true
  }
  return false
}

/** Where a menu opens from its trigger: under a top bar, above a bottom dock; a sheet on a phone. */
function placeMenu(trigger: HTMLElement, side: "down" | "up", align: "start" | "end" = "start"): React.CSSProperties {
  const r = trigger.getBoundingClientRect()
  if (window.innerWidth < 640) return {}
  const style: React.CSSProperties = {}
  if (align === "end") style.right = Math.max(8, window.innerWidth - r.right)
  else style.left = Math.max(8, Math.min(r.left - 4, window.innerWidth - 300))
  if (side === "down") {
    style.top = r.bottom + 8
    style.maxHeight = window.innerHeight - r.bottom - 20
  } else {
    style.bottom = window.innerHeight - r.top + 8
    style.maxHeight = r.top - 20
  }
  return style
}

const isSheet = () => window.innerWidth < 640

/* ------------------------------------------------------------------ */
/* The nav pill: the mark goes Home, the rest is one switcher           */
/* ------------------------------------------------------------------ */

/**
 * The top-left of every view, and the left slot of the player's dock. Two hit
 * areas only: the Stavy mark (Home, from anywhere) and one switcher button
 * that names the install and the view and lists every part of the install.
 * In the player a third, the way back (`Map ›`), sits between them.
 */
export function NavPill({
  current,
  origin,
  side = "down",
  className,
}: {
  current: NavCurrent
  /** Player only: where Back goes */
  origin?: { label: string; href: string }
  side?: "down" | "up"
  className?: string
}) {
  const navigate = useNavigate()
  const index = useContentIndex()
  const hasHome = Object.keys(index).length > 0
  const homeTo = hasHome ? homeHref() : mapHref()
  const install = manifest.product.name
  const boards = index.boards ?? []
  const view =
    current.kind === "home"
      ? { kind: "", name: "Home" }
      : current.kind === "map"
        ? { kind: "", name: "Map" }
        : current.kind === "board"
          ? { kind: "Board", name: current.board?.title ?? boards.find((b) => b.id === current.id)?.title ?? current.id }
          : current.kind === "docs"
            ? { kind: "Doc", name: current.title ?? "Docs" }
            : { kind: "", name: manifest.pages.find((p) => p.id === current.id)?.label ?? current.id }
  return (
    <div className={cn("ps ps-nav", className)} data-ps-ui data-testid="nav">
      <PsButton
        className="ps-nav-mark"
        tip={hasHome ? "Home" : "Map"}
        keys={["G", hasHome ? "H" : "M"]}
        tipBelow={side === "down"}
        aria-label={hasHome ? `Home: ${install}` : `Map: ${install}`}
        onClick={() => navigate(homeTo)}
      >
        <StavyMark />
      </PsButton>
      <span className="ps-nav-sep" aria-hidden />
      {origin && (
        <>
          <PsButton className="ps-nav-back" tip={`Back to ${origin.label}`} keys={["C"]} tipBelow={side === "down"} aria-label={`Back to ${origin.label}`} onClick={() => navigate(origin.href)}>
            <ChevronLeft className="ps-nav-back-chev" />
            <span className="ps-nav-back-t">{origin.label}</span>
          </PsButton>
          <ChevronRight className="ps-nav-crumb" aria-hidden />
        </>
      )}
      <Switcher current={current} side={side} install={current.kind === "page" ? null : install} view={view} />
    </div>
  )
}

function Switcher({
  current,
  side,
  install,
  view,
}: {
  current: NavCurrent
  side: "down" | "up"
  install: string | null
  view: { kind: string; name: string }
}) {
  const index = useContentIndex()
  const presence = usePresence()
  const { comments } = useComments()
  const dev = useDev()
  const navigate = useNavigate()
  const location = useLocation()
  const [open, setOpen] = useState<null | { focus: "current" | "filter" }>(null)
  const [query, setQuery] = useState("")
  const [flows, setFlows] = useState(false)
  const [mode, setMode] = useState<null | "new" | "rename">(null)
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const filter = useRef<HTMLInputElement>(null)
  const [at, setAt] = useState<React.CSSProperties>({})
  const boards = index.boards ?? []
  const hasHome = Object.keys(index).length > 0
  const board = current.kind === "board" ? current : null

  const docs = useMemo(() => {
    const listed = (index.docs ?? []).map((d) => ({ id: d.id, title: d.title }))
    const has = (id: string) => listed.some((d) => d.id === id)
    if (presence.decisions && !has("decisions")) listed.push({ id: "decisions", title: "Decisions" })
    return listed
  }, [index.docs, presence.decisions])
  const changes = useMemo(
    () => [...(presence.changelog ? [{ id: "changelog", title: "Changelog" }] : []), ...presence.changes.map((c) => ({ id: c.id, title: c.title }))],
    [presence.changelog, presence.changes]
  )
  const openComments = comments.filter((c) => !c.resolved).length

  const close = useCallback((refocus: boolean) => {
    setOpen(null)
    setQuery("")
    setMode(null)
    setText("")
    if (refocus) trigger.current?.focus()
  }, [])

  const go = useCallback(
    (href: string) => {
      close(false)
      // Leave a bookmark: switching back lands where this page was looked at.
      const v = new URLSearchParams(location.search).get("v")
      if (v && (current.kind === "map" || current.kind === "board")) rememberView(current.kind === "map" ? "map" : `b:${current.id}`, v)
      navigate(href)
    },
    [close, current, location.search, navigate]
  )

  const showComments = useCallback(() => {
    if (current.kind === "home") return go(`${mapHref()}&comments=1`)
    const sp = new URLSearchParams(location.search)
    sp.set("comments", "1")
    go(`?${sp.toString()}`)
  }, [current.kind, go, location.search])

  /* ---- the rows ---- */
  const scenarios = manifest.scenarios ?? []
  const main: Row[] = [
    ...(hasHome ? [{ key: "home", label: "Home", icon: BookOpen, hint: "H", go: () => go(homeHref()), current: current.kind === "home" }] : []),
    { key: "map", label: "Map", icon: MapIcon, hint: "M", meta: manifest.pages.length, go: () => go(mapHref()), current: current.kind === "map" },
    ...(scenarios.length
      ? [{ key: "flows", label: "Flows", icon: Waypoints, hint: "F", meta: scenarios.length, go: () => setFlows((f) => !f), expanded: flows }]
      : []),
    ...(flows
      ? scenarios.map((s) => ({ key: `flow:${s.id}`, label: s.label, icon: Play, go: () => go(stepUrl(s, 0)), child: true, title: s.description }))
      : []),
    ...(docs.length
      ? [{ key: "docs", label: "Docs", icon: FileText, hint: "D", meta: docs.length, go: () => go(docHref(docs[0].id)), current: current.kind === "docs" && !changes.some((c) => c.id === current.id) }]
      : []),
    { key: "comments", label: "Comments", icon: MessageCircle, hint: "C", meta: openComments || undefined, go: showComments },
    ...(changes.length
      ? [{ key: "changes", label: "What changed", icon: Changes, hint: "W", meta: changes.length > 1 ? changes.length : undefined, go: () => go(docHref(changes[0].id)), current: current.kind === "docs" && changes.some((c) => c.id === current.id) }]
      : []),
  ]
  const boardRows: Row[] = boards.map((b) => ({ key: `b:${b.id}`, label: b.title, icon: Presentation, title: b.description, go: () => go(boardHref(b.id)), current: board?.id === b.id }))
  const screenRows: Row[] = manifest.pages.map((p) => ({ key: `p:${p.id}`, label: p.label, icon: Layers, meta: p.states?.length ? `${p.states.length} states` : undefined, go: () => go(pageUrl(p.id)), current: current.kind === "page" && current.id === p.id }))

  const q = query.trim().toLowerCase()
  const found: Row[] = (() => {
    if (!q) return []
    const hit = (s: string) => s.toLowerCase().includes(q)
    const out: Row[] = []
    for (const r of main) if (!r.child && r.key !== "flows" && hit(r.label)) out.push(r)
    for (const s of scenarios) if (hit(s.label)) out.push({ key: `flow:${s.id}`, label: s.label, icon: Play, meta: "Flow", go: () => go(stepUrl(s, 0)) })
    for (const r of boardRows) if (hit(r.label)) out.push({ ...r, meta: "Board" })
    for (const d of [...docs, ...changes]) if (hit(d.title)) out.push({ key: `d:${d.id}`, label: d.title, icon: FileText, meta: "Doc", go: () => go(docHref(d.id)) })
    for (const p of manifest.pages) {
      if (hit(p.label) || hit(p.id)) out.push({ key: `p:${p.id}`, label: p.label, icon: Layers, meta: "Screen", go: () => go(pageUrl(p.id)) })
      for (const st of p.states ?? []) {
        const label = st.label ?? stateLabel(p, st.id)
        if (hit(label) || hit(st.id)) out.push({ key: `s:${p.id}/${st.id}`, label, icon: Layers, meta: p.label, go: () => go(pageUrl(p.id, { [STATE_DIM]: st.id })) })
      }
    }
    return out.slice(0, 40)
  })()

  /* ---- open / close / keys ---- */
  const show = useCallback(
    (focus: "current" | "filter") => {
      if (trigger.current) setAt(placeMenu(trigger.current, side))
      setOpen({ focus })
    },
    [side]
  )

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!trigger.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node)) close(false)
    }
    window.addEventListener("pointerdown", onDown, true)
    return () => window.removeEventListener("pointerdown", onDown, true)
  }, [open, close])

  // Focus goes into the menu: the current row (or the first), or the "Go to…" field for ⌘K.
  useLayoutEffect(() => {
    if (!open) return
    if (open.focus === "filter") return filter.current?.focus()
    const items = menuItems(menu.current)
    ;(items.find((el) => el.getAttribute("aria-current") === "page") ?? items.find((el) => el.dataset.row) ?? items[0])?.focus()
    // Only on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // ⌘K / Ctrl K opens the switcher on "Go to…"; G then a letter jumps straight to a part of the install.
  const rowsRef = useRef(main)
  rowsRef.current = main
  useEffect(() => {
    let pending = 0
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault()
        e.stopImmediatePropagation()
        show("filter")
        return
      }
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (pending && Date.now() - pending < 1500) {
        pending = 0
        const row = rowsRef.current.find((r) => r.hint?.toLowerCase() === k)
        if (row) {
          // The letter is the jump, not that view's own hotkey (M is also "comment").
          e.preventDefault()
          e.stopImmediatePropagation()
          if (row.key === "flows") show("current")
          else row.go()
        }
        return
      }
      if (k === "g" && !e.shiftKey) pending = Date.now()
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [show])

  const onMenuKey = (e: ReactKeyboardEvent) => {
    if (mode) {
      if (e.key === "Escape") {
        e.preventDefault()
        e.stopPropagation()
        setMode(null)
      }
      return
    }
    const inFilter = document.activeElement === filter.current
    if (inFilter) {
      if (e.key === "ArrowDown") {
        e.preventDefault()
        menuItems(menu.current).find((el) => el.dataset.row)?.focus()
      } else if (e.key === "Enter") {
        e.preventDefault()
        ;(q ? found[0] : undefined)?.go()
      } else if (e.key === "Escape") {
        e.preventDefault()
        e.stopPropagation()
        if (query) setQuery("")
        else close(true)
      } else if (e.key === "Tab") close(false)
      return
    }
    const el = document.activeElement as HTMLElement | null
    if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && el?.dataset.row === "flows") {
      e.preventDefault()
      setFlows(e.key === "ArrowRight")
      return
    }
    if (menuKey(e, menu.current, close)) return
    // Typing filters: the letter goes to the "Go to…" field.
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && e.key !== " ") {
      e.preventDefault()
      setQuery((s) => s + e.key)
      filter.current?.focus()
    }
  }

  const submit = async () => {
    const t = text.trim()
    if (!t || busy) return
    setBusy(true)
    try {
      if (mode === "new") go(boardHref(await createBoard(t)))
      else if (mode === "rename" && board) {
        await renameBoard(board.id, t, board.board ?? null)
        close(true)
      }
    } catch (err) {
      alert(String((err as Error).message ?? err))
    } finally {
      setBusy(false)
    }
  }
  const del = async () => {
    if (!board) return
    if (!confirm(`Delete the board "${view.name}"? This removes stavy-content/boards/${board.id}.json.`)) return
    try {
      await removeBoard(board.id)
      go(mapHref())
    } catch (err) {
      alert(String((err as Error).message ?? err))
    }
  }

  const row = (r: Row) => (
    <button
      key={r.key}
      type="button"
      role="menuitem"
      data-row={r.key}
      className={cn("ps-menu-item ps-nav-row", r.child && "is-child")}
      aria-current={r.current ? "page" : undefined}
      aria-expanded={r.expanded}
      title={r.title}
      onClick={r.go}
    >
      <r.icon className="ps-menu-icon" />
      <span className="ps-nav-row-t">{r.label}</span>
      {r.expanded !== undefined && <ChevronDown className="ps-nav-disclose" data-open={r.expanded ? "true" : undefined} />}
      {r.meta != null && <span className="ps-menu-count">{r.meta}</span>}
      {r.current ? <Check className="ps-menu-check" /> : r.hint ? <Kbd>{r.hint}</Kbd> : null}
    </button>
  )

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="ps-switch ps-nav-switch"
        aria-haspopup="menu"
        aria-expanded={!!open}
        aria-label={`${install ? `${install}, ` : ""}${view.kind ? `${view.kind} ` : ""}${view.name}. Go to another part`}
        title={isSheet() ? undefined : "Go to… (⌘K)"}
        onClick={() => (open ? close(false) : show("current"))}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault()
            show("current")
          }
        }}
      >
        {install && <span className="ps-nav-install">{install}</span>}
        {view.kind && <span className="ps-nav-kind">{view.kind}</span>}
        <span className="ps-nav-view">{view.name}</span>
        <ChevronDown className="ps-select-chevron" />
      </button>
      {open && (
        <StavyLayer>
          {isSheet() && <div className="ps-sheet-scrim" onClick={() => close(true)} />}
          <div
            ref={menu}
            className={cn("ps ps-menu ps-switch-menu", isSheet() && "is-sheet")}
            role="menu"
            aria-label={`Go to a part of ${manifest.product.name}`}
            style={at}
            onKeyDown={onMenuKey}
            data-testid="switcher"
          >
            <label className="ps-nav-filter">
              <Search className="ps-menu-icon" />
              <input
                ref={filter}
                className="ps-nav-filter-input"
                placeholder="Go to…"
                aria-label="Go to"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <Kbd>⌘K</Kbd>
            </label>
            {q ? (
              found.length ? (
                found.map(row)
              ) : (
                <div className="ps-sub px-2.5 py-2">Nothing called “{query}”.</div>
              )
            ) : (
              <>
                {current.kind === "page" && (
                  <>
                    <div className="ps-menu-h">Screens</div>
                    {screenRows.map(row)}
                    <div className="ps-menu-sep" />
                  </>
                )}
                <div className="ps-menu-h">{manifest.product.name}</div>
                {main.map(row)}
                {boardRows.length > 0 && <div className="ps-menu-h">Boards</div>}
                {boardRows.map(row)}
                {dev?.writable && (
                  <>
                    <div className="ps-menu-sep" />
                    {mode ? (
                      <form
                        className="flex items-center gap-1 p-1"
                        onSubmit={(e) => {
                          e.preventDefault()
                          void submit()
                        }}
                      >
                        <input autoFocus className="ps-input" aria-label={mode === "new" ? "Board title" : "New title"} placeholder={mode === "new" ? "Board title" : "New title"} value={text} onChange={(e) => setText(e.target.value)} />
                        <button type="submit" className="ps-btn ps-btn-primary" disabled={!text.trim() || busy}>
                          {mode === "new" ? "Create" : "Rename"}
                        </button>
                      </form>
                    ) : (
                      <>
                        <button type="button" role="menuitem" className="ps-menu-item" onClick={() => setMode("new")}>
                          <Plus className="ps-menu-icon" /> New board
                        </button>
                        {board && (
                          <>
                            <button
                              type="button"
                              role="menuitem"
                              className="ps-menu-item"
                              onClick={() => {
                                setText(view.name)
                                setMode("rename")
                              }}
                            >
                              <Pencil className="ps-menu-icon" /> Rename this board
                            </button>
                            <button type="button" role="menuitem" className="ps-menu-item ps-menu-danger" onClick={() => void del()}>
                              <Trash2 className="ps-menu-icon" /> Delete this board
                            </button>
                          </>
                        )}
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        </StavyLayer>
      )}
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Toolbars that never clip: low-priority actions fold into ⋯          */
/* ------------------------------------------------------------------ */

/** An action that sits in the toolbar when there is room and in the ⋯ menu when there is not. */
export interface MoreItem {
  $more: true
  key: string
  label: string
  icon: ReactNode
  onSelect: () => void
  active?: boolean
  disabled?: boolean
  keys?: string[]
  /** Tooltip when shown in the toolbar (defaults to the label) */
  tip?: string
  /** In the toolbar: icon and label (true) or the icon alone */
  text?: boolean
  /** Toggles show a check in the menu */
  toggle?: boolean
  className?: string
  /** Items of one group sit together in the ⋯ menu, a line between groups */
  group?: string
}

export const moreItem = (x: Omit<MoreItem, "$more">): MoreItem => ({ $more: true, ...x })
export type Slot = ReactNode | MoreItem
const isMore = (s: Slot): s is MoreItem => !!s && typeof s === "object" && "$more" in (s as object)
const isDivider = (s: Slot) => isValidElement(s) && s.type === PsDivider

/** The theme and the shortcuts sheet, as foldable toolbar items. */
export function useChromeItems(): MoreItem[] {
  const { theme, setTheme, help, setHelp } = useChrome()
  const ThemeIcon = theme === "light" ? Sun : theme === "dark" ? Moon : SunMoon
  return [
    moreItem({
      key: "theme",
      label: theme === "system" ? "Theme: Auto (follows your system)" : `Theme: ${theme === "light" ? "Light" : "Dark"}`,
      icon: <ThemeIcon />,
      keys: ["T"],
      group: "chrome",
      onSelect: () => setTheme(cycleTheme(theme)),
    }),
    moreItem({ key: "help", label: "Keyboard shortcuts", group: "chrome", icon: <Keyboard />, keys: ["?"], active: help, onSelect: () => setHelp(!help) }),
  ]
}

/**
 * Whether a bar has to fold. Starts unfolded, folds as soon as the content
 * doesn't fit (checked before paint, so nothing flickers), and tries
 * unfolding again once the window is wider than when it folded, or when the
 * content changes (`retry`).
 */
export function useFold(ref: RefObject<HTMLElement | null>, overflows: (el: HTMLElement) => boolean, retry: unknown): boolean {
  const [folded, setFolded] = useState(false)
  const foldedAt = useRef(0)
  const test = useRef(overflows)
  test.current = overflows
  useLayoutEffect(() => {
    setFolded(false)
    foldedAt.current = 0
  }, [retry])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const check = () => {
      const w = window.innerWidth
      if (!folded) {
        if (test.current(el)) {
          foldedAt.current = w
          setFolded(true)
        }
      } else if (w > foldedAt.current + 8) setFolded(false)
    }
    check()
    const ro = new ResizeObserver(check)
    ro.observe(el)
    window.addEventListener("resize", check)
    return () => {
      ro.disconnect()
      window.removeEventListener("resize", check)
    }
  }, [ref, folded])
  return folded
}

/** Render toolbar slots: every item when unfolded; when folded the plain ones, then ⋯ with the rest. */
export function Slots({ slots, folded, side = "down" }: { slots: Slot[]; folded: boolean; side?: "down" | "up" }) {
  const list = slots.filter((s) => s != null && s !== false && s !== true && s !== "")
  const shown = folded ? list.filter((s) => !isMore(s)) : list
  const more = folded ? list.filter(isMore) : []
  // No divider at either end or twice in a row once items have folded away.
  const clean = shown.filter((s, i) => !isDivider(s) || (i > 0 && i < shown.length - 1 && !isDivider(shown[i - 1])))
  while (clean.length && isDivider(clean[clean.length - 1])) clean.pop()
  return (
    <>
      {clean.map((s, i) =>
        isMore(s) ? (
          <PsButton
            key={s.key}
            icon={!s.text}
            active={s.active}
            disabled={s.disabled}
            aria-pressed={s.toggle ? !!s.active : undefined}
            tip={s.tip ?? s.label}
            keys={s.keys}
            tipBelow={side === "down"}
            onClick={s.onSelect}
            className={s.className}
          >
            {s.icon}
            {s.text && s.label}
          </PsButton>
        ) : (
          <Fragment key={i}>{s as ReactNode}</Fragment>
        )
      )}
      {more.length > 0 && <MoreMenu items={more} side={side} />}
    </>
  )
}

/** ⋯: the actions that didn't fit, as a real menu (arrow keys, Esc gives focus back). */
export function MoreMenu({ items, side = "down" }: { items: MoreItem[]; side?: "down" | "up" }) {
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState<React.CSSProperties>({})
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const close = useCallback((refocus: boolean) => {
    setOpen(false)
    if (refocus) trigger.current?.focus()
  }, [])
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!trigger.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node)) close(false)
    }
    window.addEventListener("pointerdown", onDown, true)
    return () => window.removeEventListener("pointerdown", onDown, true)
  }, [open, close])
  useLayoutEffect(() => {
    if (open) menuItems(menu.current)[0]?.focus()
  }, [open])
  const show = () => {
    if (trigger.current) setAt(placeMenu(trigger.current, side, "end"))
    setOpen(true)
  }
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="ps-btn ps-icon"
        aria-label="More actions"
        title="More actions"
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="more"
        onClick={() => (open ? close(false) : show())}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault()
            show()
          }
        }}
      >
        <MoreDots />
      </button>
      {open && (
        <StavyLayer>
          {isSheet() && <div className="ps-sheet-scrim" onClick={() => close(true)} />}
          <div ref={menu} role="menu" aria-label="More actions" className={cn("ps ps-menu ps-switch-menu ps-more-menu", isSheet() && "is-sheet")} style={at} onKeyDown={(e) => menuKey(e, menu.current, close)}>
            {items.map((it, i) => (
              <Fragment key={it.key}>
              {i > 0 && (it.group ?? "") !== (items[i - 1].group ?? "") && <div className="ps-menu-sep" role="separator" />}
              <button
                key={it.key}
                type="button"
                role={it.toggle ? "menuitemcheckbox" : "menuitem"}
                aria-checked={it.toggle ? !!it.active : undefined}
                disabled={it.disabled}
                className="ps-menu-item ps-more-item"
                onClick={() => {
                  close(true)
                  it.onSelect()
                }}
              >
                <span className="ps-menu-icon ps-more-icon">{it.icon}</span>
                <span className="ps-nav-row-t">{it.label}</span>
                {it.toggle && it.active ? <Check className="ps-menu-check" /> : it.keys ? <span className="ps-more-keys">{it.keys.map((k) => <Kbd key={k}>{k}</Kbd>)}</span> : null}
              </button>
              </Fragment>
            ))}
          </div>
        </StavyLayer>
      )}
    </>
  )
}

/**
 * The top bar of the map, boards, docs and Home: the nav pill (and the view's
 * own metadata) on the left, the toolbar on the right. They share one row only
 * when both fit; otherwise the toolbar folds its low-priority actions into ⋯
 * and, if it still does not fit, takes a row of its own. Never laid over.
 */
export function TopBar({ nav, meta, tools, flow, retry }: { nav: ReactNode; meta?: ReactNode; tools: Slot[]; flow?: boolean; retry?: unknown }) {
  const ref = useRef<HTMLDivElement>(null)
  const folded = useFold(
    ref,
    (bar) => {
      const left = bar.querySelector(".ps-bar-left")
      const right = bar.querySelector<HTMLElement>(".ps-bar-tools")
      if (!left || !right) return false
      return right.getBoundingClientRect().top > left.getBoundingClientRect().top + 4 || right.scrollWidth > right.clientWidth + 1
    },
    retry
  )
  return (
    <div ref={ref} className={flow ? "ps-topbar-flow" : "ps-topbar"} data-folded={folded ? "true" : undefined}>
      <div className="ps-bar-left ps-bar-title">
        <div className="ps ps-glass ps-nav-pill rounded-2xl">{nav}</div>
        {meta}
      </div>
      <div className="ps ps-glass ps-bar-tools rounded-2xl px-1.5 py-1 flex items-center gap-0.5" data-ps-ui role="toolbar" aria-label="View tools">
        <Slots slots={tools} folded={folded} />
      </div>
    </div>
  )
}
