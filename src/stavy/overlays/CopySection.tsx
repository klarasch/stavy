import { useEffect, useMemo, useRef, useState } from "react"
import { useComments } from "../comments/store"
import { anchorFor, elementName, stateOnScreen } from "../comments/CommentLayer"
import { postCopy, useDev } from "../dev"
import { frameHref, frameWin } from "../frame"
import { propsOfElement, type CompFrame } from "../inspect-adapter"
import { compileTweak, isShared, relativeFile, sourceOfProps } from "../inspect/tweak"
import { copyValues, localeOnScreen, sourceLabel, squash, toCopyClass, type CopyClass, type CopyField, type CopyValue } from "../inspect/copy"
import { manifest } from "../manifest"
import type { InspectContext } from "./Inspector"

/**
 * Copy: the visible text of the selected element, where it comes from, and
 * (in the dev server) a way to change it. Text written right there in the code
 * and catalog entries can be applied; anything else (data, computed, a shared
 * component, a published build) becomes a change request with the new text.
 * The server decides what is writable (scripts/lib/tweak.mjs classifyCopy).
 */

export interface CopyTarget {
  props: Record<string, unknown> | null
  /** The node the live preview changes */
  node: Element | null
  tag?: string
}
export interface Place {
  file: string
  line: number
  col: number
  rel: string
}

/* Answers are kept per request, so a panel that re-renders (or is re-mounted) doesn't ask again. */
const cache = new Map<string, CopyClass>()
const remember = (k: string, c: CopyClass) => {
  if (cache.size > 300) cache.delete(cache.keys().next().value as string)
  cache.set(k, c)
}

function useCopyClasses(values: CopyValue[], place: Place | null, tag: string | undefined, locale: string | undefined): Record<string, CopyClass> {
  const dev = useDev()
  const writable = !!dev?.writable
  const stamp = dev?.sourceChangedAt ?? ""
  const keyOf = (v: CopyValue) => JSON.stringify([place?.file, place?.line, place?.col, tag, v.field, v.text, locale, stamp])
  const known = (): Record<string, CopyClass> => {
    const out: Record<string, CopyClass> = {}
    for (const v of values) {
      if (!writable) out[v.field] = { kind: "unknown", field: v.field, reason: "a published build can’t tell" }
      else if (!place) out[v.field] = { kind: "unknown", field: v.field, reason: "this build doesn’t say where the element was written" }
      else if (cache.has(keyOf(v))) out[v.field] = cache.get(keyOf(v))!
    }
    return out
  }
  const [classes, setClasses] = useState(known)
  const sig = values.map(keyOf).join("|") + String(writable)
  useEffect(() => {
    setClasses(known())
    if (!writable || !place) return
    let live = true
    for (const v of values) {
      const k = keyOf(v)
      if (cache.has(k)) continue
      void postCopy({ op: "copy", file: place.file, line: place.line, col: place.col, tag, field: v.field, rendered: v.text, ...(locale ? { locale } : {}) }).then((a) => {
        const c = toCopyClass(v.field, a)
        if (a.ok) remember(k, c)
        if (live) setClasses((prev) => ({ ...prev, [v.field]: c }))
      })
    }
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig])
  return classes
}

/** The text node under `node` that shows `text`, when exactly one does. */
function textNodeShowing(node: Element, text: string): Text | null {
  const want = squash(text)
  const walker = node.ownerDocument.createTreeWalker(node, 4 /* NodeFilter.SHOW_TEXT */)
  const hits: Text[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (squash((n as Text).data) === want) hits.push(n as Text)
  return hits.length === 1 ? hits[0] : null
}

const PREVIEW_ATTRS = new Set(["placeholder", "title", "aria-label", "alt"])

function CopyRow({
  value,
  cls,
  writable,
  place,
  tag,
  shared,
  node,
  locale,
  onSuggest,
}: {
  value: CopyValue
  cls: CopyClass | undefined
  writable: boolean
  place: Place | null
  tag?: string
  shared: boolean
  node: Element | null
  locale?: string
  onSuggest: (v: CopyValue, to: string, cls: CopyClass | undefined) => void
}) {
  const field: CopyField = value.field
  const [draft, setDraft] = useState(value.text)
  const [plan, setPlan] = useState<{ ok: boolean; reason?: string } | null>(null)
  const [done, setDone] = useState<{ where: string; canUndo: boolean } | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const preview = useRef<{ restore: () => void } | null>(null)

  const revert = () => {
    preview.current?.restore()
    preview.current = null
  }
  // The page's text changed (an applied edit, a reload): start over from it.
  useEffect(() => {
    setDraft(value.text)
    setPlan(null)
  }, [value.text])
  useEffect(() => () => revert(), [node])

  // Live preview: the text in the frame only, put back on reset or when leaving.
  const [noPreview, setNoPreview] = useState(false)
  useEffect(() => {
    revert()
    setNoPreview(false)
    if (!node || draft === value.text) return
    if (field === "children") {
      const tn = textNodeShowing(node, value.text)
      if (!tn) return setNoPreview(true)
      const old = tn.data
      tn.data = (old.match(/^\s*/)?.[0] ?? "") + draft + (old.match(/\s*$/)?.[0] ?? "")
      preview.current = { restore: () => tn.isConnected && (tn.data = old) }
    } else if (PREVIEW_ATTRS.has(field) && node.getAttribute(field) === value.text) {
      node.setAttribute(field, draft)
      preview.current = { restore: () => node.isConnected && node.setAttribute(field, value.text) }
    } else setNoPreview(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, node])

  const writableHere = writable && !!place && !shared && (cls?.kind === "literal" || cls?.kind === "catalog")
  const changed = squash(draft) !== "" && draft !== value.text
  const editFor = (to: string) =>
    cls?.kind === "literal"
      ? { type: "text", field, from: value.text, to }
      : cls?.kind === "catalog"
        ? { type: "catalog", field, key: cls.key, locale: cls.locale, from: cls.text, to }
        : null

  // Ask the server whether this could be written, a moment after typing stops.
  useEffect(() => {
    setPlan(null)
    if (!writableHere || !changed || !place) return
    const edit = editFor(draft)
    let live = true
    const t = setTimeout(() => {
      void postCopy({ op: "plan", file: place.file, line: place.line, col: place.col, tag, edit }).then((a) => live && setPlan({ ok: !!a.ok, reason: a.reason }))
    }, 200)
    return () => {
      live = false
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, writableHere, cls])

  const apply = async () => {
    if (!place) return
    const a = await postCopy({ op: "apply", file: place.file, line: place.line, col: place.col, tag, edit: editFor(draft) })
    if (a.ok) {
      cache.clear()
      preview.current = null // the code says this now
      setDone({ where: `${a.file}:${a.line}${a.locale ? `, locale ${a.locale}` : ""}`, canUndo: !!a.canUndo })
      setNote(null)
    } else setNote(a.reason)
  }
  const undo = async () => {
    const a = await postCopy({ op: "undo" })
    cache.clear()
    revert()
    setDone(null)
    setDraft(value.text)
    setNote(a.ok ? null : a.reason)
  }

  const label = cls ? sourceLabel(cls, place?.rel ?? null, shared) : "checking where it comes from…"
  const why =
    cls?.kind === "data" || cls?.kind === "unknown" || (shared && cls?.kind === "literal")
      ? "Not written here as plain text: Suggest change sends the new text as a comment."
      : null
  return (
    <div className="flex flex-col gap-1" data-copy-field={field} data-copy-kind={cls?.kind ?? "pending"}>
      <div className="flex items-baseline gap-2 min-w-0">
        <span className="w-24 shrink-0" style={{ color: "var(--ps-muted)" }}>{value.label}</span>
        <span className="text-[11px] min-w-0" style={{ color: "var(--ps-muted)" }} data-copy-source>{label}</span>
      </div>
      <input
        className="ps-input"
        aria-label={`${value.label}: new text`}
        value={draft}
        onChange={(e) => {
          setDone(null)
          setNote(null)
          setDraft(e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && draft !== value.text) {
            e.stopPropagation()
            setDraft(value.text)
          }
        }}
        data-copy-input
      />
      {changed && why && <div className="text-[11px]" style={{ color: "var(--ps-muted)" }}>{why}</div>}
      {changed && noPreview && <div className="text-[11px]" style={{ color: "var(--ps-faint)" }}>No live preview for this one.</div>}
      {changed && writableHere && plan && !plan.ok && (
        <div className="text-[11px]" style={{ color: "var(--ps-muted)" }} data-copy-refused>
          Can’t write this: {plan.reason}.
        </div>
      )}
      {(changed || done) && (
        <div className="flex gap-1.5 flex-wrap">
          {changed && writableHere && (
            <button className="ps-btn ps-btn-primary" disabled={!plan?.ok} onClick={apply} data-copy-apply>
              Apply
            </button>
          )}
          {changed && (
            <button className="ps-btn" onClick={() => { onSuggest(value, draft, cls); setDraft(value.text); setNote("Added to the comments as a change request.") }} data-copy-suggest>
              Suggest change
            </button>
          )}
          {changed && <button className="ps-btn" onClick={() => setDraft(value.text)}>Reset</button>}
          {done?.canUndo && (
            <button className="ps-btn" onClick={undo} data-copy-undo>
              Undo
            </button>
          )}
        </div>
      )}
      {done && (
        <div className="text-[11px]" data-copy-done>
          Written to <span className="ps-mono">{done.where}</span>
        </div>
      )}
      {note && <div className="text-[11px]" style={{ color: "var(--ps-muted)" }} data-copy-note>{note}</div>}
    </div>
  )
}

let tweakCfg: ReturnType<typeof compileTweak> | null = null
const cfg = () => (tweakCfg ??= compileTweak(manifest.viewer?.inspect?.tweak))
const root = () => (typeof __STAVY_ROOT__ === "string" ? __STAVY_ROOT__ : null)

/** Where a props object was written, relative to the project, and whether that is a shared component. */
function placeOf(win: Window | null, props: Record<string, unknown> | null): { place: Place | null; shared: boolean } {
  const s = sourceOfProps(win, props)
  if (!s) return { place: null, shared: false }
  const rel = relativeFile(s.file, root())
  return { place: { ...s, rel }, shared: isShared(rel, cfg()) }
}

/** The Tweak panel's Copy section, for the target the panel is on. */
export function CopySection({ el, target, iframe, ctx }: { el: Element; target: CopyTarget; iframe: HTMLIFrameElement; ctx: InspectContext }) {
  const dev = useDev()
  const writable = !!dev?.writable
  const { add, author } = useComments()
  const values = useMemo(() => copyValues(target.props), [target.props])
  const { place, shared } = placeOf(frameWin(iframe), target.props)
  const locale = localeOnScreen(ctx.dims)
  const classes = useCopyClasses(values, place, target.tag, locale)
  if (!values.length) return null

  const suggest = (v: CopyValue, to: string, cls: CopyClass | undefined) => {
    const name = elementName(el)
    const clip = (s: string) => (s.length > 120 ? s.slice(0, 120) + "…" : s)
    const where = cls?.kind === "catalog" ? ` (catalog key ${cls.key}, ${cls.locale})` : ""
    add({
      ...stateOnScreen(frameHref(iframe), ctx.page.id, ctx.dims),
      ...anchorFor(el),
      body: `Change the ${v.label.toLowerCase()} of ${name}${where}: “${clip(squash(v.text))}” → “${clip(squash(to))}”`,
      author,
      changeRequest: true,
      change: {
        edit: { type: "copy", field: v.field, from: v.text, to, ...(cls?.kind === "catalog" ? { key: cls.key, locale: cls.locale } : {}) },
        element: name,
        ...(place ? { source: `${place.rel}:${place.line}` } : {}),
      },
    })
  }

  return (
    <div data-section="copy" className="flex flex-col gap-2">
      <span className="text-[10.5px] uppercase tracking-wider" style={{ color: "var(--ps-faint)" }}>Copy</span>
      {values.map((v) => (
        <CopyRow
          key={`${v.field}`}
          value={v}
          cls={classes[v.field]}
          writable={writable}
          place={place}
          tag={target.tag}
          shared={shared}
          node={target.node}
          locale={locale}
          onSuggest={suggest}
        />
      ))}
    </div>
  )
}

/**
 * The Inspect panel's read-only Copy line: the same answer as the Tweak panel,
 * for developers and content writers. Dev server only (a published build can't
 * tell where text is written; the Source section's catalog match still shows there).
 */
export function CopyLine({ el, comp, iframe, ctx }: { el: Element; comp: CompFrame | undefined; iframe: HTMLIFrameElement; ctx: InspectContext }) {
  const dev = useDev()
  const win = frameWin(iframe)
  // The same target the Tweak panel picks: the element itself, or the component that wrote it when the element sits in a shared folder.
  const options = useMemo(() => {
    const out: CopyTarget[] = [{ props: propsOfElement(el), node: el, tag: el.localName }]
    if (comp) out.push({ props: comp.props, node: comp.host })
    return out
  }, [el, comp])
  const target = options.find((t) => { const p = placeOf(win, t.props); return p.place && !p.shared }) ?? options[0]
  const values = useMemo(() => copyValues(target.props), [target.props])
  const { place, shared } = placeOf(win, target.props)
  const classes = useCopyClasses(values, place, target.tag, localeOnScreen(ctx.dims))
  if (!dev?.writable || !values.length) return null
  return (
    <div className="flex flex-col gap-0.5 text-[12px]" data-copy-line>
      {values.slice(0, 4).map((v) => {
        const c = classes[v.field]
        return (
          <div key={v.field} data-copy-field={v.field} data-copy-kind={c?.kind ?? "pending"}>
            <span style={{ color: "var(--ps-muted)" }}>copy{v.field === "children" ? "" : ` (${v.field})`} </span>
            <span>{c ? sourceLabel(c, place?.rel ?? null, shared) : "…"}</span>
          </div>
        )
      })}
    </div>
  )
}
