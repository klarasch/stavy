import {
  Children,
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react"
import { createPortal } from "react-dom"
import { stavyLayer, StavyLayer } from "./toplayer"
import { Sun, Moon, SunMoon, ChevronDown, Check, Eye, EyeOff, Keyboard, Globe } from "./icons"
import { cn } from "./cn"
import { workspaceDimensions } from "./manifest"

/* ------------------------------------------------------------------ */
/* Chrome state: theme (independent from the prototype) + hide/show UI */
/* ------------------------------------------------------------------ */

export type PsTheme = "system" | "light" | "dark"

interface ChromeState {
  theme: PsTheme
  setTheme: (t: PsTheme) => void
  hidden: boolean
  setHidden: (v: boolean) => void
  help: boolean
  setHelp: (v: boolean) => void
}

/** True when the keyboard event originates from a text field — hotkeys must stay out of the way. */
export function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)
}

/**
 * Single-key hotkeys (no modifier) for viewer modes. Keys are matched on
 * `e.key` lower-cased, so they are layout-independent for letters; special
 * keys use their name ("Escape", "ArrowRight", "?"). A "shift+c" binding
 * takes Shift+C ahead of "c". Never with Cmd, Ctrl or Alt held, never while
 * a field has focus (the frame's key bridge applies the same rule inside
 * the prototype).
 */
export function useHotkeys(bindings: Record<string, (e: KeyboardEvent) => void>, enabled = true) {
  const ref = useRef(bindings)
  ref.current = bindings
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
      const fn = (e.shiftKey && e.key.length === 1 ? ref.current[`shift+${key}`] : undefined) ?? ref.current[key] ?? ref.current[e.key]
      if (fn) {
        e.preventDefault()
        fn(e)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [enabled])
}

const Ctx = createContext<ChromeState | null>(null)

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)
export const HIDE_KEY_LABEL = isMac ? ["⌘", "\\"] : ["Ctrl", "\\"]
export const HIDE_KEY_ALT = ["⇧", "H"]

export function ChromeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<PsTheme>(
    () => (localStorage.getItem("ps-theme") as PsTheme | null) ?? "system"
  )
  const [hidden, setHidden] = useState(() => new URLSearchParams(window.location.search).get("ui") === "0")
  const [help, setHelp] = useState(false)

  useEffect(() => {
    document.documentElement.setAttribute("data-ps-theme", theme)
    localStorage.setItem("ps-theme", theme)
  }, [theme])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      const typing =
        !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)
      // Match the *physical* key so it works on every keyboard layout
      // (on many European layouts "\" is not a plain key).
      const backslash = e.code === "Backslash" || e.key === "\\"
      if ((e.metaKey || e.ctrlKey) && backslash) {
        e.preventDefault()
        setHidden((h) => !h)
        return
      }
      // Layout-proof fallback: Shift+H when not typing.
      if (!typing && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && e.code === "KeyH") {
        e.preventDefault()
        setHidden((h) => !h)
        return
      }
      if (!typing && e.key === "?" && !e.metaKey && !e.ctrlKey) {
        e.preventDefault()
        setHelp((h) => !h)
        return
      }
      if (e.key === "Escape") {
        setHelp((h) => {
          if (h) e.stopImmediatePropagation()
          return false
        })
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  return <Ctx.Provider value={{ theme, setTheme, hidden, setHidden, help, setHelp }}>{children}</Ctx.Provider>
}

export function useChrome(): ChromeState {
  const c = useContext(Ctx)
  if (!c) throw new Error("useChrome must be used inside <ChromeProvider>")
  return c
}

/* ------------------------------------------------------------------ */
/* Primitives                                                          */
/* ------------------------------------------------------------------ */

/** A run of keycaps, e.g. <Keys keys={["⌘", "\\"]} /> */
export function Keys({ keys }: { keys: string[] }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      {keys.map((k, i) => (
        <Kbd key={i}>{k}</Kbd>
      ))}
    </span>
  )
}

function TipBubble({ x, y, below, label, keys }: { x: number; y: number; below: boolean; label: string; keys?: string[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const [left, setLeft] = useState(x)
  useLayoutEffect(() => {
    const w = ref.current?.offsetWidth ?? 0
    setLeft(Math.max(8, Math.min(x - w / 2, window.innerWidth - w - 8)))
  }, [x, label])
  return (
    <div
      ref={ref}
      className="ps ps-tipbubble"
      style={below ? { left, top: y } : { left, bottom: window.innerHeight - y }}
    >
      <span>{label}</span>
      {keys && keys.length > 0 && <Keys keys={keys} />}
    </div>
  )
}

/**
 * Tooltip: appears after a short delay, rendered in a portal and clamped to
 * the viewport so it never clips at the screen edge. Shortcuts render as keycaps.
 */
export function Tip({ label, keys, below, children }: { label: string; keys?: string[]; below?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const [pos, setPos] = useState<{ x: number; y: number; below: boolean } | null>(null)
  const show = () => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      const r = ref.current?.getBoundingClientRect()
      if (!r) return
      // Prefer the requested side, but flip when there's no room (e.g. toolbar docked at the top).
      let side = below ? "below" : "above"
      if (side === "above" && r.top - 44 < 0) side = "below"
      if (side === "below" && r.bottom + 44 > window.innerHeight) side = "above"
      setPos({ x: r.left + r.width / 2, y: side === "below" ? r.bottom + 8 : r.top - 8, below: side === "below" })
    }, 320)
  }
  const hide = () => {
    window.clearTimeout(timer.current)
    setPos(null)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return (
    <span ref={ref} className="inline-flex" onMouseEnter={show} onMouseLeave={hide} onMouseDown={hide}>
      {children}
      {pos && createPortal(<TipBubble x={pos.x} y={pos.y} below={pos.below} label={label} keys={keys} />, stavyLayer())}
    </span>
  )
}

/**
 * A control's text as one line: adjacent strings and numbers become one `.ps-trunc` span (ellipsis when cut),
 * icons and other elements pass through.
 */
function oneLine(children: ReactNode): ReactNode {
  const out: ReactNode[] = []
  let buf: string | null = null
  const flush = () => {
    if (buf !== null && buf.trim()) out.push(<span key={`t${out.length}`} className="ps-trunc">{buf}</span>)
    buf = null
  }
  for (const c of Children.toArray(children)) {
    if (typeof c === "string" || typeof c === "number") buf = (buf ?? "") + c
    else {
      flush()
      out.push(c)
    }
  }
  flush()
  return out
}

/** On hover, a control whose label is cut gets its full text as a native tooltip (unless it has a title of its own). */
function titleIfCut(e: React.PointerEvent<HTMLElement>) {
  const el = e.currentTarget
  const t = el.querySelector<HTMLElement>(":scope > .ps-trunc")
  if (!t || el.hasAttribute("title")) return
  if (t.scrollWidth > t.clientWidth + 1) el.setAttribute("title", t.textContent ?? "")
}

export function PsButton({
  active,
  icon,
  primary,
  className,
  tip,
  keys,
  tipBelow,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  active?: boolean
  icon?: boolean
  primary?: boolean
  /** Tooltip label */
  tip?: string
  /** Shortcut keycaps shown in the tooltip */
  keys?: string[]
  tipBelow?: boolean
}) {
  const btn = (
    <button
      type="button"
      className={cn("ps-btn", icon && "ps-icon", primary && "ps-btn-primary", className)}
      data-active={active ? "true" : undefined}
      // An icon-only button is named by its tooltip (a button with text keeps its text as its name).
      aria-label={tip && !Children.toArray(props.children).some((c) => typeof c === "string" || typeof c === "number") ? tip : undefined}
      {...props}
      onPointerEnter={(e) => {
        if (!tip) titleIfCut(e)
        props.onPointerEnter?.(e)
      }}
    >
      {oneLine(props.children)}
    </button>
  )
  if (!tip) return btn
  return (
    <Tip label={tip} keys={keys} below={tipBelow}>
      {btn}
    </Tip>
  )
}

export const PsDivider = () => <span className="ps-divider" aria-hidden />

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="ps-kbd">{children}</kbd>
}

export function Chip({
  children,
  accent,
  sm,
  className,
  mono,
  title,
}: {
  children: ReactNode
  accent?: boolean
  sm?: boolean
  mono?: boolean
  className?: string
  title?: string
}) {
  return (
    <span title={title} className={cn("ps-chip", sm && "ps-chip-sm", accent && "ps-chip-accent", mono && "ps-mono", className)} onPointerEnter={titleIfCut}>
      {oneLine(children)}
    </span>
  )
}

export function ThemeToggle({ tipBelow }: { tipBelow?: boolean }) {
  const { theme, setTheme } = useChrome()
  const next: Record<PsTheme, PsTheme> = { system: "light", light: "dark", dark: "system" }
  const Icon = theme === "light" ? Sun : theme === "dark" ? Moon : SunMoon
  const label = theme === "system" ? "Theme: Auto (follows your system)" : `Theme: ${theme === "light" ? "Light" : "Dark"}`
  return (
    <PsButton icon tip={label} keys={["T"]} tipBelow={tipBelow} onClick={() => setTheme(next[theme])}>
      <Icon />
    </PsButton>
  )
}

export function cycleTheme(theme: PsTheme): PsTheme {
  return ({ system: "light", light: "dark", dark: "system" } as const)[theme]
}

export function HelpButton({ tipBelow }: { tipBelow?: boolean }) {
  const { help, setHelp } = useChrome()
  return (
    <PsButton icon active={help} tip="Keyboard shortcuts" keys={["?"]} tipBelow={tipBelow} onClick={() => setHelp(!help)}>
      <Keyboard />
    </PsButton>
  )
}

/** Modal sheet listing the shortcuts for the current view. Toggled with "?". */
export function ShortcutsSheet({ items }: { items: Array<[string, string]> }) {
  const { help, setHelp } = useChrome()
  if (!help) return null
  return (
    <StavyLayer>
    <div className="ps-sheet" onClick={() => setHelp(false)}>
      <div className="ps ps-glass-strong rounded-2xl p-5 w-[420px] max-w-[calc(100vw-24px)] max-h-[calc(100vh-24px)] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 mb-4">
          <Keyboard className="size-4" style={{ color: "var(--ps-muted)" }} />
          <span className="font-semibold text-[13px]">Keyboard shortcuts</span>
          <span className="ps-sub ml-auto">press ? to close</span>
        </div>
        <div className="ps-sheet-grid">
          {items.map(([what, keys]) => (
            <div key={what} className="contents">
              <span>{what}</span>
              <span className="flex gap-1 justify-end">
                {keys.split(" ").map((k, i) => (
                  <Kbd key={i}>{k}</Kbd>
                ))}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
    </StavyLayer>
  )
}

/**
 * True on the first visit only (per browser): a how-to hint shows once, then lives in the shortcuts sheet.
 * Blocked storage: shown every time, which is the old behaviour.
 */
export function useFirstVisit(key: string): boolean {
  const [first] = useState(() => {
    try {
      return !localStorage.getItem(`ps-seen:${key}`)
    } catch {
      return true
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(`ps-seen:${key}`, "1")
    } catch {
      /* storage blocked: the hint shows again next time */
    }
  }, [key])
  return first
}

/** The honesty label that sits next to the chrome, plus the hide-UI hint (`hint={false}` after the first visit). */
export function MockNotice({ className, hint = true }: { className?: string; hint?: boolean }) {
  return (
    <div className={cn("ps flex items-center gap-3 select-none", className)} style={{ color: "var(--ps-muted)", fontSize: 11 }}>
      <span className="flex items-center gap-1.5">
        <span className="inline-block size-1.5 rounded-full" style={{ background: "var(--ps-pin)" }} />
        <span className="ps-notice-t">
          <span>Mock only</span>
          <span className="ps-notice-long"> — not a real product</span>
        </span>
      </span>
      {hint && <span className="ps-notice-hint flex items-center gap-1.5">
        <Keys keys={HIDE_KEY_LABEL} />
        <span>or</span>
        <Keys keys={HIDE_KEY_ALT} />
        <span>hides UI</span>
      </span>}
    </div>
  )
}

/** Always-visible, low-key toggle for the chrome — the on-screen fallback for the shortcut. */
export function EyeToggle() {
  const { hidden, setHidden } = useChrome()
  return (
    <button
      className="ps-eye"
      data-hidden={hidden ? "true" : undefined}
      title={`${hidden ? "Show" : "Hide"} Stavy UI (${HIDE_KEY_LABEL.join("")} or ${HIDE_KEY_ALT.join("")})`}
      onClick={() => setHidden(!hidden)}
    >
      {hidden ? <EyeOff /> : <Eye />}
    </button>
  )
}

/** Placeholder block used while lazy pages load — no host-kit dependency. */
export function PsSkeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <div className={cn("ps-skeleton", className)} style={style} />
}

export interface PsOption {
  value: string
  label: ReactNode
  /** Shown at the option's end (e.g. a count) */
  after?: ReactNode
  /** The option's accessible name when the label alone does not say everything (the count in words) */
  ariaLabel?: string
}

/**
 * A small dropdown for the chrome. Opens upward by default (the bar sits at
 * the bottom of the screen); closes on outside click or Escape.
 */
export function PsSelect({
  value,
  options,
  onChange,
  prefix,
  placeholder,
  title,
  align = "start",
  direction = "up",
  readOnly,
  display,
  className,
  onOpenChange,
  marker,
  markerLabel,
}: {
  value: string
  options: PsOption[]
  onChange: (v: string) => void
  prefix?: ReactNode
  placeholder?: ReactNode
  title?: string
  align?: "start" | "end"
  direction?: "up" | "down"
  /** Shows the current value as a plain label: no button, no menu, not focusable (a guide owns the control). */
  readOnly?: boolean
  /** Replaces the button's text (the options keep their own labels). */
  display?: ReactNode
  className?: string
  /** Told when the menu opens or closes (a guide's card steps aside while its step menu is open). */
  onOpenChange?: (open: boolean) => void
  /** A small mark after the value (e.g. the current state has open comments), with its words for screen readers. */
  marker?: ReactNode
  markerLabel?: string
}) {
  const [open, setOpen] = useState(false)
  useEffect(() => onOpenChange?.(open), [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onOpenChange?.(false), []) // eslint-disable-line react-hooks/exhaustive-deps
  const ref = useRef<HTMLDivElement>(null)
  const current = options.find((o) => o.value === value)
  const withAfter = options.some((o) => o.after)

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false)
    }
    document.addEventListener("mousedown", onDoc)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("mousedown", onDoc)
      document.removeEventListener("keydown", onKey)
    }
  }, [open])

  if (readOnly)
    return (
      <span className={cn("ps-select ps-select-ro", className)} title={title} data-readonly="true">
        {prefix && <span className="ps-chip-k">{prefix}</span>}
        <span className="ps-trunc">{display ?? current?.label ?? placeholder}</span>
        {marker}
        {markerLabel && <span className="sr-only">, {markerLabel}</span>}
      </span>
    )

  return (
    <div ref={ref} className={cn("relative", className)}>
      <button
        type="button"
        className="ps-select"
        title={title}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onPointerEnter={titleIfCut}
      >
        {prefix && <span className="ps-chip-k">{prefix}</span>}
        <span className="ps-trunc">{display ?? current?.label ?? placeholder}</span>
        {marker}
        {markerLabel && <span className="sr-only">, {markerLabel}</span>}
        <ChevronDown className="ps-select-chevron" />
      </button>
      {open && (
        <div
          role="listbox"
          className={cn("ps-menu absolute z-50 min-w-40", align === "end" ? "right-0" : "left-0")}
          style={direction === "up" ? { bottom: "calc(100% + 6px)" } : { top: "calc(100% + 6px)" }}
        >
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              role="option"
              aria-selected={o.value === value}
              aria-label={o.ariaLabel}
              className="ps-menu-item"
              onClick={() => {
                onChange(o.value)
                setOpen(false)
              }}
            >
              <span className="flex-1 text-left">{o.label}</span>
              {o.after}
              {/* With counts at the end, every row keeps the check's room so the counts line up. */}
              {(o.value === value || withAfter) && <Check className="size-3.5 shrink-0" style={{ color: "var(--ps-accent)", visibility: o.value === value ? undefined : "hidden" }} />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * Workspace-scoped dimensions (SPEC §1.1): axes chosen once for the whole
 * workspace — release phase, role, locale — rather than per page. Rendered in
 * the chrome on both the canvas and the page view so the choice reads as
 * "which world am I in", not "what does this screen do".
 */
export function WorkspaceDims({
  value,
  onChange,
  direction = "up",
  readOnly,
}: {
  value: Record<string, string>
  onChange: (dimId: string, valueId: string) => void
  direction?: "up" | "down"
  /** A guide is playing: show the workspace axes, do not let them change under it. */
  readOnly?: boolean
}) {
  if (workspaceDimensions.length === 0) return null
  return (
    <>
      {workspaceDimensions.map((d) => (
        <PsSelect
          key={d.id}
          direction={direction}
          readOnly={readOnly}
          title={`${d.label} — applies to the whole workspace and follows you across pages`}
          prefix={
            <span className="inline-flex items-center gap-1">
              <Globe className="size-3" />
              {d.label}
            </span>
          }
          value={value[d.id] ?? d.values[0].id}
          options={d.values.map((v) => ({ value: v.id, label: v.label }))}
          onChange={(v) => onChange(d.id, v)}
        />
      ))}
    </>
  )
}
