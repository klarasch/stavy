import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useComments } from "../comments/store"
import { anchorFor, elementName, stateOnScreen } from "../comments/CommentLayer"
import { postTweak, useDev } from "../dev"
import { frameHref, frameWin } from "../frame"
import { propsOfElement, type CompFrame } from "../inspect-adapter"
import { manifest } from "../manifest"
import {
  compileTweak,
  currentOf,
  describeEdit,
  isShared,
  relativeFile,
  sourceOfProps,
  type TweakAnswer,
  type TweakEdit,
  type TweakConfig,
} from "../inspect/tweak"
import type { InspectContext } from "./Inspector"
import { CopySection } from "./CopySection"

/**
 * Change spacing, alignment or a component's variant on the selected element.
 * Classes show live in the frame; "Apply" asks the dev server to write the one
 * literal where the element was written (scripts/lib/tweak.mjs). Whatever it
 * can't write safely — computed, ambiguous, inside a shared kit folder, or a
 * build without the dev server — becomes a change-request comment.
 */

interface Target {
  key: "el" | "comp"
  label: string
  props: Record<string, unknown> | null
  tag?: string
  /** The node whose classes the live preview changes */
  node: Element | null
}

type Staged = { target: Target; edit: TweakEdit; sentence: string }

let configCache: TweakConfig | null = null
const config = () => (configCache ??= compileTweak(manifest.viewer?.inspect?.tweak))

export function TweakSection({
  el,
  comp,
  iframe,
  ctx,
  layout = "section",
}: {
  el: Element
  comp: CompFrame | undefined
  iframe: HTMLIFrameElement
  ctx: InspectContext
  /** "section": a section of the Inspect panel (opt-in). "panel": the body of the Tweak tool's own panel. */
  layout?: "section" | "panel"
}) {
  const inPanel = layout === "panel"
  const dev = useDev()
  const writable = !!dev?.writable
  const { add, author } = useComments()
  const cfg = config()
  const win = frameWin(iframe)
  const root = typeof __STAVY_ROOT__ === "string" ? __STAVY_ROOT__ : null

  const targets = useMemo<Target[]>(() => {
    const out: Target[] = [{ key: "el", label: `<${el.localName}>`, props: propsOfElement(el), tag: el.localName, node: el }]
    if (comp) out.push({ key: "comp", label: `<${comp.name}>`, props: comp.props, node: comp.host })
    return out
  }, [el, comp])
  const placeOf = (t: Target) => {
    const s = sourceOfProps(win, t.props)
    return s ? { ...s, rel: relativeFile(s.file, root) } : null
  }
  const usable = (t: Target) => {
    const p = placeOf(t)
    return !!p && !isShared(p.rel, cfg)
  }
  const [pick, setPick] = useState<"el" | "comp" | null>(null)
  const target = targets.find((t) => t.key === pick) ?? targets.find(usable) ?? targets[0]
  const place = placeOf(target)
  const shared = !!place && isShared(place.rel, cfg)

  const [staged, setStaged] = useState<Staged | null>(null)
  const [plan, setPlan] = useState<TweakAnswer | null>(null)
  const [done, setDone] = useState<{ where: string; canUndo: boolean } | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const preview = useRef<{ node: Element; was: string | null } | null>(null)

  const revert = useCallback(() => {
    const p = preview.current
    preview.current = null
    if (!p || !p.node.isConnected) return
    if (p.was == null) p.node.removeAttribute("class")
    else p.node.setAttribute("class", p.was)
  }, [])
  // Leaving the element (or the panel) puts the page back; an applied change is the code's now.
  useEffect(() => () => revert(), [el, comp, revert])
  useEffect(() => {
    setStaged(null)
    setPlan(null)
    setDone(null)
    setNote(null)
    setPick(null)
  }, [el])

  const rendered = typeof target.props?.className === "string" ? (target.props.className as string) : null
  const tokens = rendered ? rendered.split(/\s+/).filter(Boolean) : []
  const variant = comp ? cfg.variants.find((v) => v.component === comp.name) : undefined
  const variantTarget = targets.find((t) => t.key === "comp")

  const stage = (t: Target, edit: TweakEdit) => {
    revert()
    setDone(null)
    setNote(null)
    if (edit.type === "class" && t.node) {
      preview.current = { node: t.node, was: t.node.getAttribute("class") }
      for (const c of edit.remove) t.node.classList.remove(c)
      for (const c of edit.add) t.node.classList.add(c)
    }
    setStaged({ target: t, edit, sentence: describeEdit(edit) })
  }

  // Ask the server whether this could be written, before offering the button.
  useEffect(() => {
    setPlan(null)
    if (!staged || !writable) return
    const p = placeOf(staged.target)
    if (!p) return setPlan({ ok: false, code: "source", reason: "this build doesn’t say where the element was written" })
    if (isShared(p.rel, cfg)) return setPlan({ ok: false, code: "shared", reason: `${p.rel} is a shared component` })
    let live = true
    void postTweak({ op: "plan", file: p.file, line: p.line, col: p.col, tag: staged.target.tag, edit: staged.edit }).then((a) => live && setPlan(a as TweakAnswer))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staged, writable])

  const apply = async () => {
    if (!staged) return
    const p = placeOf(staged.target)
    if (!p) return
    const a = await postTweak({ op: "apply", file: p.file, line: p.line, col: p.col, tag: staged.target.tag, edit: staged.edit })
    if (a.ok) {
      setDone({ where: `${a.file}:${a.line}`, canUndo: !!a.canUndo })
      setStaged(null)
      preview.current = null
    } else setNote(a.reason)
  }
  const undo = async () => {
    const a = await postTweak({ op: "undo" })
    revert()
    setDone(null)
    setNote(a.ok ? null : a.reason)
  }
  const suggest = () => {
    if (!staged) return
    const p = placeOf(staged.target)
    const name = `${elementName(el)}${staged.target.key === "comp" ? ` (in ${staged.target.label})` : ""}`
    add({
      ...stateOnScreen(frameHref(iframe), ctx.page.id, ctx.dims),
      ...anchorFor(el),
      body: `Change ${name}: ${staged.sentence}`,
      author,
      changeRequest: true,
      change: { edit: staged.edit, element: name, ...(p ? { source: `${p.rel}:${p.line}` } : {}) },
    })
    revert()
    setStaged(null)
    setNote("Added to the comments as a change request.")
  }

  const groups = cfg.groups.filter((g) => currentOf(g, tokens))
  const spare = cfg.groups.filter((g) => !currentOf(g, tokens))
  const [addGroup, setAddGroup] = useState<string | null>(null)
  const addable = rendered !== null || target.props?.className === undefined

  const classRow = (g: (typeof cfg.groups)[number]) => {
    const cur = currentOf(g, tokens)
    const stagedHere = staged?.edit.type === "class" && staged.edit.add.some((c) => g.classes.includes(c)) ? staged.edit.add.find((c) => g.classes.includes(c))! : null
    return (
      <div key={g.id} className="flex items-center gap-2" data-tweak-group={g.id}>
        <span className="w-24 shrink-0" style={{ color: "var(--ps-muted)" }}>{g.label}</span>
        <select
          className="ps-input flex-1 min-w-0"
          aria-label={g.label}
          value={stagedHere ?? cur ?? ""}
          onChange={(e) => {
            const to = e.target.value
            if (!to) return
            stage(target, { type: "class", remove: cur ? [cur] : [], add: [to], ...(rendered != null ? { expect: rendered } : {}) })
            setAddGroup(null)
          }}
        >
          {!cur && <option value="">Not set</option>}
          {g.classes.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>
    )
  }

  // Copy (the element's text) has its own section, under the class and variant controls.
  const copy = <CopySection el={el} target={target} iframe={iframe} ctx={ctx} />
  if (!cfg.groups.length && !variant)
    return inPanel ? (
      <>
        <div data-section="tweak" style={{ color: "var(--ps-muted)" }}>
          Nothing to tweak on this element: this workspace offers no spacing classes and no variant for it.
        </div>
        {copy}
      </>
    ) : (
      copy
    )
  const canWrite = writable && plan?.ok === true
  const sourceLine = place && (
    <div className="ps-mono text-[11px]" style={{ color: "var(--ps-muted)" }} data-tweak-source>
      {place.rel}:{place.line}
      {shared ? ", shared" : ""}
    </div>
  )

  return (
    <div data-section="tweak" className={inPanel ? "flex flex-col gap-3" : undefined}>
      <div className="flex items-center mb-1.5 gap-2">
        {inPanel ? (
          targets.length > 1 && <span className="text-[11px]" style={{ color: "var(--ps-muted)" }}>Change</span>
        ) : (
          <span className="text-[10.5px] uppercase tracking-wider" style={{ color: "var(--ps-faint)" }}>Tweak</span>
        )}
        <span className={inPanel ? "flex gap-1" : "ml-auto flex gap-1"}>
          {targets.length > 1 &&
            targets.map((t) => (
              <button key={t.key} className="ps-crumb" data-on={t.key === target.key ? "true" : undefined} onClick={() => { revert(); setStaged(null); setPick(t.key) }} data-tweak-target={t.key}>
                {t.label}
              </button>
            ))}
        </span>
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="text-[11px]" style={{ color: "var(--ps-muted)" }} data-tweak-hint>
          {writable ? "Changes preview in the frame only, until you press Apply." : "Changes preview in the frame only; Suggest change sends them as a comment."}
        </div>
        {place &&
          (inPanel ? (
            // Where it is written matters to whoever applies the change, rarely to the designer: folded away.
            <details className="ps-tweak-where">
              <summary>{shared ? "Where it is written (a shared component)" : "Where it is written"}</summary>
              {sourceLine}
            </details>
          ) : (
            sourceLine
          ))}
        {variant && variantTarget && (
          <div className="flex items-center gap-2" data-tweak-variant>
            <span className="w-24 shrink-0" style={{ color: "var(--ps-muted)" }}>{variant.prop}</span>
            <select
              className="ps-input flex-1 min-w-0"
              aria-label={variant.prop}
              value={staged?.edit.type === "prop" ? staged.edit.to : typeof comp?.props[variant.prop] === "string" ? (comp!.props[variant.prop] as string) : ""}
              onChange={(e) => {
                const cur = typeof comp?.props[variant.prop] === "string" ? (comp!.props[variant.prop] as string) : null
                if (e.target.value && e.target.value !== cur) {
                  setPick("comp")
                  stage(variantTarget, { type: "prop", name: variant.prop, from: cur, to: e.target.value })
                }
              }}
            >
              {typeof comp?.props[variant.prop] !== "string" && <option value="">Not set (the default)</option>}
              {variant.options.map((o) => (
                <option key={o} value={o}>{o}</option>
              ))}
            </select>
          </div>
        )}
        {cfg.groups.length > 0 && target.key === (staged?.target.key ?? target.key) && (
          <>
            {groups.map(classRow)}
            {spare.length > 0 && addable && (
              <div className="flex items-center gap-2">
                <span className="w-24 shrink-0" style={{ color: "var(--ps-muted)" }}>Add class</span>
                <select className="ps-input flex-1 min-w-0" aria-label="Add a class for another property" value={addGroup ?? ""} onChange={(e) => setAddGroup(e.target.value || null)}>
                  <option value="">Choose a property…</option>
                  {spare.map((g) => (
                    <option key={g.id} value={g.id}>{g.label}</option>
                  ))}
                </select>
              </div>
            )}
            {addGroup && classRow(spare.find((g) => g.id === addGroup)!)}
          </>
        )}
        {staged && (
          <div className="flex flex-col gap-1.5 mt-1" data-tweak-staged>
            <div className="ps-mono text-[11.5px]">{staged.sentence}</div>
            {writable && plan && !plan.ok && (
              // code "build": the dev server could not read element positions from this app's compiler output at all
              // (scripts/lib/source-map.mjs); its reason says so and names the Vite and plugin-react versions.
              <div style={{ color: "var(--ps-muted)" }} data-tweak-why={plan.code === "build" ? "build" : ""}>
                {plan.code === "build" ? plan.reason : `Can’t write this: ${plan.reason}`}.
              </div>
            )}
            <div className="flex gap-1.5">
              {writable && (
                <button className="ps-btn ps-btn-primary" disabled={!canWrite} onClick={apply} data-tweak-apply>Apply</button>
              )}
              <button className="ps-btn" onClick={suggest} data-tweak-suggest>Suggest change</button>
              <button className="ps-btn" onClick={() => { revert(); setStaged(null) }}>Reset</button>
            </div>
          </div>
        )}
        {done && (
          <div className="flex items-center gap-2" data-tweak-done>
            <span>Written to <span className="ps-mono">{done.where}</span></span>
            {done.canUndo && <button className="ps-btn" onClick={undo} data-tweak-undo>Undo</button>}
          </div>
        )}
        {note && <div style={{ color: "var(--ps-muted)" }}>{note}</div>}
      </div>
      {copy}
    </div>
  )
}
