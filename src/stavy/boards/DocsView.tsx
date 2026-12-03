import { useCallback, useEffect, useMemo, useState } from "react"
import { useLocation, useNavigate, useSearchParams } from "react-router-dom"
import { ChevronDown, Crosshair, FileText, MessageCircle, MessageCirclePlus, Pencil, Plus } from "../icons"
import { cn } from "../cn"
import { useDev, writeContent } from "../dev"
import { PsButton, PsDivider, ShortcutsSheet, cycleTheme, useChrome, useHotkeys } from "../chrome"
import { NAV_SHORTCUTS, NavPill, TopBar, moreItem, useChromeItems } from "../nav"
import { useDocList } from "../presence"
import { Changes } from "../mark"
import { Markdown, useMarkdownSource } from "./MarkdownView"
import { composedMarkdown, useLogEntries } from "../home/useLog"
import { entryId, resolveEntryRef } from "../../../scripts/lib/entries.mjs"
import { createDoc, docHref, useContentIndex } from "./store"
import { DocCommentLayer } from "../comments/DocCommentLayer"
import { CommentsPanel } from "../comments/CommentsPanel"
import { Inspector } from "../overlays/Inspector"
import { cardHit } from "../canvas/cardHit"
import { CanvasInspectContext, type CanvasInspect } from "../canvas/visibility"
import { useComments } from "../comments/store"

/**
 * Docs: the written half of a handover — specs, rules, decisions — as
 * Markdown files in stavy-content/docs/, listed in index.json. Rendered with
 * the same embeds as boards (`![caption](stavy:page/state)` shows the real
 * state and opens it). With the dev endpoint a doc can be edited as plain
 * Markdown and saved back.
 */
/** The changelog and the decision log live at the content root, and are always in Docs, listed or not. */
const BUILTIN_DOCS = [
  { id: "changelog", title: "Changelog", src: "changelog.md" },
  { id: "decisions", title: "Decisions", src: "decisions.md" },
]
const docPath = (d: { src?: string } | undefined, id: string) =>
  d?.src ?? BUILTIN_DOCS.find((b) => b.id === id)?.src ?? (id.startsWith("changes/") ? `${id}.md` : `docs/${id}.md`)

export function DocsView() {
  const [sp, setSp] = useSearchParams()
  const navigate = useNavigate()
  const index = useContentIndex()
  const dev = useDev()
  const { hidden, theme, setTheme } = useChrome()
  const { comments } = useComments()
  const chromeItems = useChromeItems()
  const [placing, setPlacing] = useState(false)
  const [article, setArticle] = useState<HTMLElement | null>(null)
  const commentsOpen = sp.get("comments") === "1"
  const openCommentId = sp.get("c")
  const setParam = useCallback(
    (k: string, v: string | null) => {
      const next = new URLSearchParams(sp)
      if (v == null) next.delete(k)
      else next.set(k, v)
      setSp(next, { replace: true })
    },
    [sp, setSp]
  )
  const onOpenComment = useCallback((cid: string | null) => setParam("c", cid), [setParam])
  // Inspect the embedded states like a board's: hover a card and the real app
  // mounts underneath it, so the inspector reads live DOM, not the snapshot.
  const [mainEl, setMainEl] = useState<HTMLElement | null>(null)
  const [hold, setHold] = useState<HTMLIFrameElement | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const inspect = sp.get("i") === "1" && editing == null
  const inspectCtx = useMemo<CanvasInspect>(() => ({ on: inspect, live: false, hold }), [inspect, hold])
  useHotkeys({
    t: () => setTheme(cycleTheme(theme)),
    m: () => setPlacing((p) => !p),
    i: () => setParam("i", inspect ? null : "1"),
    Escape: () => {
      if (inspect) setParam("i", null)
      else if (placing) setPlacing(false)
      else if (openCommentId) setParam("c", null)
      else if (commentsOpen) setParam("comments", null)
    },
  })
  const listed = index.docs ?? []
  const { docs, changes } = useDocList(listed)
  const id = sp.get("doc") || docs[0]?.id || changes[0]?.id || ""
  const current = [...docs, ...changes].find((d) => d.id === id) ?? listed.find((d) => d.id === id) ?? BUILTIN_DOCS.find((b) => b.id === id)
  const docComments = comments.filter((c) => c.doc === id && !c.resolved).length
  // The changelog and the decision log are one file per entry (changelog/, decisions/) plus, in older
  // workspaces, one single file; shown as one document, read-only (each entry is edited as its own file).
  const logKind = (id === "changelog" || id === "decisions") && (!current?.src || current.src === BUILTIN_DOCS.find((b) => b.id === id)?.src) ? id : null
  const log = useLogEntries(logKind)
  const plain = useMarkdownSource(id && !logKind ? docPath(current, id) : undefined)
  const logText = logKind && log.ready ? composedMarkdown(logKind, log.files, log.legacy) : null
  const text = logKind ? logText : plain.text
  const error = logKind ? (log.ready && !logText?.replace(/^#.*$/m, "").trim() ? "empty" : null) : plain.error
  const [saving, setSaving] = useState(false)
  const [newTitle, setNewTitle] = useState<string | null>(null)
  // Below 1024 the list of docs folds into a disclosure above the page, closed once a doc is picked.
  const [listOpen, setListOpen] = useState(false)
  useEffect(() => {
    setEditing(null)
    setListOpen(false)
  }, [id])
  // Embedded screens take the article's width up to 560: never wider than the page they sit in.
  const [embedW, setEmbedW] = useState(560)
  useEffect(() => {
    if (!article) return
    const measure = () => {
      const cs = getComputedStyle(article)
      const inner = article.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
      setEmbedW(Math.max(200, Math.min(560, Math.floor(inner))))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(article)
    return () => ro.disconnect()
  }, [article])
  // Boards link to a doc's section (`?doc=import#errors`): land on that heading.
  const { hash } = useLocation()
  // In the decision log a section is named by its id (`#2026-10-17-the-slug`) or, when it is the only one, by its bare slug.
  // A bare slug that fits several decisions lists them instead of picking one.
  const [ambiguous, setAmbiguous] = useState<{ ref: string; names: string[] } | null>(null)
  useEffect(() => {
    setAmbiguous(null)
    if (!article || !hash || hash.length < 2) return
    let ref = hash.slice(1)
    try {
      ref = decodeURIComponent(ref)
    } catch {
      /* use as is */
    }
    if (logKind === "decisions") {
      const names = log.files.map((f) => f.name)
      const r = resolveEntryRef(ref, names)
      if (r.kind === "ambiguous") return setAmbiguous({ ref, names: r.names })
      if (r.kind === "match") {
        article.querySelectorAll("h2")[names.indexOf(r.name)]?.scrollIntoView({ block: "start" })
        return
      }
    }
    const el = article.querySelector(`#${CSS.escape(ref)}`)
    el?.scrollIntoView({ block: "start" })
  }, [article, hash, text, logKind, log.files])

  const save = async () => {
    if (editing == null) return
    setSaving(true)
    try {
      await writeContent(docPath(current, id), editing)
      setEditing(null)
    } catch (e) {
      alert(String((e as Error).message ?? e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <CanvasInspectContext.Provider value={inspectCtx}>
    <div className="ps h-screen flex flex-col" style={{ background: "var(--ps-canvas-bg)" }}>
      {!hidden && (
        <TopBar
          flow
          retry={`${editing != null}`}
          nav={<NavPill current={{ kind: "docs", id, title: current?.title }} />}
          tools={[
            ...(dev?.writable && current && !logKind
              ? editing == null
                ? [
                    <PsButton key="edit" tip="Edit this doc as Markdown" tipBelow onClick={() => setEditing(text ?? "")} disabled={text == null}>
                      <Pencil /> Edit
                    </PsButton>,
                    <PsDivider key="d0" />,
                  ]
                : [
                    <PsButton key="cancel" tip="Discard changes" tipBelow onClick={() => setEditing(null)}>
                      Cancel
                    </PsButton>,
                    <button key="save" type="button" className="ps-btn ps-btn-primary" disabled={saving} onClick={() => void save()}>
                      {saving ? "Saving…" : "Save"}
                    </button>,
                    <PsDivider key="d0" />,
                  ]
              : []),
            moreItem({ key: "inspect", label: "Inspect", text: true, toggle: true, tip: "Inspect: hover an embedded screen to read its live DOM", icon: <Crosshair />, keys: ["I"], active: inspect, disabled: editing != null, onSelect: () => setParam("i", inspect ? null : "1") }),
            <PsButton
              key="comment"
              icon
              active={placing}
              tip="Leave a comment: select text, or click a paragraph"
              keys={["M"]}
              tipBelow
              onClick={() => setPlacing((p) => !p)}
              style={placing ? { color: "var(--ps-comment)", background: "var(--ps-comment-soft)" } : undefined}
            >
              <MessageCirclePlus />
            </PsButton>,
            <PsButton key="comments" icon active={commentsOpen} tip="Comments" tipBelow onClick={() => setParam("comments", commentsOpen ? null : "1")} className="relative">
              <MessageCircle />
              {docComments > 0 && <span className="ps-ccount">{docComments}</span>}
            </PsButton>,
            <PsDivider key="d1" />,
            ...chromeItems,
          ]}
        />
      )}
      <ShortcutsSheet items={[...NAV_SHORTCUTS, ["Inspect embedded screens", "I"], ["Leave a comment", "M"], ["Theme", "T"], ["Hide / show UI", "⌘ \\ ⇧ H"], ["This sheet", "?"]]} />

      <div className="ps-docs-layout flex-1 min-h-0 flex gap-4 p-4">
        <button type="button" className="ps-docs-disclose ps-glass rounded-2xl" aria-expanded={listOpen} aria-controls="ps-docs-list" onClick={() => setListOpen((o) => !o)}>
          <FileText className="size-3.5 shrink-0" />
          <span className="ps-docs-disclose-k">Docs</span>
          <span className="truncate">{current?.title ?? id}</span>
          <ChevronDown className="ps-select-chevron ml-auto" style={listOpen ? { transform: "rotate(180deg)" } : undefined} />
        </button>
        <nav id="ps-docs-list" className="ps-docs-nav ps-glass rounded-2xl p-1.5 shrink-0" aria-label="Docs" data-open={listOpen ? "true" : undefined}>
          <div className="ps-toc-h">Docs</div>
          {docs.map((d) => (
            <button key={d.id} type="button" className={cn("ps-toc-item", d.id === id && "is-on")} aria-current={d.id === id ? "page" : undefined} onClick={() => navigate(docHref(d.id))}>
              <FileText className="size-3.5 shrink-0" /> <span className="truncate">{d.title}</span>
            </button>
          ))}
          {!docs.length && <div className="ps-sub px-2.5 py-2">No docs yet. Agents add them to stavy-content/docs/ and list them in index.json.</div>}
          {changes.length > 0 && (
            <>
              <div className="ps-toc-h" data-testid="docs-changes">What changed</div>
              {changes.map((d) => (
                <button key={d.id} type="button" className={cn("ps-toc-item", d.id === id && "is-on")} aria-current={d.id === id ? "page" : undefined} onClick={() => navigate(docHref(d.id))} title={d.date ? `${d.date} · ${d.title}` : d.title}>
                  <Changes className="size-3.5 shrink-0" /> <span className="truncate">{d.title}</span>
                </button>
              ))}
            </>
          )}
          {dev?.writable &&
            (newTitle == null ? (
              <button type="button" className="ps-toc-item" onClick={() => setNewTitle("")}>
                <Plus className="size-3.5 shrink-0" /> New doc
              </button>
            ) : (
              <form
                className="flex flex-col gap-1.5 p-1.5"
                onSubmit={async (e) => {
                  e.preventDefault()
                  if (!newTitle.trim()) return
                  const nid = await createDoc(newTitle.trim())
                  setNewTitle(null)
                  navigate(docHref(nid))
                }}
              >
                <input autoFocus className="ps-input" placeholder="Doc title" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setNewTitle(null)} />
              </form>
            ))}
        </nav>

        <main ref={setMainEl} className={cn("ps-docs-main flex-1 min-w-0 overflow-y-auto rounded-2xl", inspect && "ps-inspect-on")}>
          {editing != null ? (
            <textarea className="ps-docs-editor ps-mono" value={editing} onChange={(e) => setEditing(e.target.value)} autoFocus spellCheck />
          ) : error ? (
            <DocMissing
              id={id}
              path={logKind ? null : docPath(current, id)}
              kind={logKind}
              listed={!!listed.find((d) => d.id === id)}
              first={docs[0] ?? changes[0]}
              onOpen={(d) => navigate(docHref(d))}
            />
          ) : text == null ? (
            id ? <div className="ps-docs-page"><div className="ps-skeleton" style={{ height: 240 }} /></div> : null
          ) : (
            <article ref={setArticle} className={cn("ps-docs-page", placing && "ps-docs-placing")}>
              {ambiguous && (
                <div className="ps-docs-ambiguous" role="alert" data-testid="docs-ambiguous">
                  <b>{ambiguous.ref}</b> matches more than one decision. Open the one you mean:
                  <ul>
                    {ambiguous.names.map((n) => (
                      <li key={n}>
                        <a href={`${docHref("decisions")}#${entryId(n)}`}>{entryId(n)}</a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <Markdown md={text} className="ps-docs-md" embedWidth={embedW} />
            </article>
          )}
        </main>
      </div>
      {id && editing == null && (
        <DocCommentLayer docId={id} article={article} text={text} placing={placing} onPlaced={() => setPlacing(false)} openId={openCommentId} onOpenChange={onOpenComment} />
      )}
      {commentsOpen && !hidden && (
        <CommentsPanel
          here={{ label: current?.title ?? id, test: (c) => c.doc === id, open: (c) => setParam("c", c.id) }}
          onClose={() => setParam("comments", null)}
          onAdd={() => {
            setParam("comments", null)
            setPlacing(true)
          }}
        />
      )}
      {inspect && !hidden && mainEl && <Inspector host={mainEl} hit={cardHit} onClose={() => setParam("i", null)} onPinChange={setHold} />}
    </div>
    </CanvasInspectContext.Provider>
  )
}

/** A doc that isn't there: say so in words, and offer the docs that are. Never a raw "not found". */
function DocMissing({
  id,
  path,
  kind,
  listed,
  first,
  onOpen,
}: {
  id: string
  path: string | null
  kind: string | null
  listed: boolean
  first?: { id: string; title: string }
  onOpen: (id: string) => void
}) {
  const title = kind === "decisions" ? "No decisions yet" : kind === "changelog" ? "Nothing logged yet" : listed ? "This doc is not written yet" : "There is no doc here"
  const body =
    kind === "decisions"
      ? "Decisions appear here once someone records one (an agent runs stavy:decide)."
      : kind === "changelog"
        ? "Changes appear here once an agent logs one, or a checkpoint note is written."
        : listed
          ? `It is listed, but ${path} has not been added to stavy-content yet.`
          : `Nothing in this workspace is called “${id}”. It may have been renamed or removed.`
  return (
    <div className="ps-docs-page ps-docs-missing" data-testid="doc-missing">
      <h1>{title}</h1>
      <p className="ps-sub">{body}</p>
      {first && first.id !== id && (
        <button type="button" className="ps-btn" onClick={() => onOpen(first.id)}>
          <FileText /> Open {first.title}
        </button>
      )}
    </div>
  )
}
