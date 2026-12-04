import { useEffect, useMemo, useRef, useState } from "react"
import { useNavigate } from "react-router-dom"
import { X, MessageCircle, Link as LinkIcon, FileText, Upload, Check } from "../icons"
import { PsButton, Kbd } from "../chrome"
import { useComments, shareUrl, linkPlan, toMarkdown, decodeRounds, describeAnchor, timeAgo, downloadText, commentHref, initials, type Comment } from "./store"
import { manifest } from "../manifest"
import { authorKey, authorStyle } from "./authorColor"

export interface CommentsHere {
  /** What "here" is, e.g. the page's or board's name */
  label: string
  test: (c: Comment) => boolean
  /** Open a comment that is here without navigating (select it in place) */
  open?: (c: Comment) => void
}

const STORAGE_NOTE = {
  file: "Saved as review rounds in stavy-content/rounds/",
  local: "Kept in this browser until you send them",
  module: "Saved through the workspace's comments adapter",
} as const

/**
 * Every comment in the workspace — player, map, boards, docs — with "here"
 * (this page, board or doc) vs "everywhere", open/resolved, and share /
 * import actions. Clicking a comment takes you to its place and opens it.
 */
export function CommentsPanel({ onClose, onAdd, wireframe, here }: { onClose: () => void; onAdd?: () => void; wireframe?: boolean; here?: CommentsHere }) {
  const { comments, importRounds, outgoing, author, setAuthor, mode } = useComments()
  const navigate = useNavigate()
  // Open on what the badge counts: unresolved threads here if there are any, else everywhere; and on "Open"
  // only when something is open (addressed threads are counted by the badge too), never on an empty list.
  const pick = (cs: typeof comments) => {
    const sc: "here" | "everywhere" = here && cs.some((c) => here.test(c)) ? "here" : "everywhere"
    const inScope = cs.filter((c) => sc === "everywhere" || !here || here.test(c))
    const f: "open" | "addressed" | "resolved" | "all" = inScope.some((c) => c.status === "open") ? "open" : inScope.some((c) => c.status === "addressed") ? "addressed" : inScope.length ? "all" : "open"
    return { sc, f }
  }
  const [scope, setScopeRaw] = useState<"here" | "everywhere">(() => pick(comments).sc)
  const [filter, setFilterRaw] = useState<"open" | "addressed" | "resolved" | "all">(() => pick(comments).f)
  // The comments can arrive after the panel opens (the rounds load asynchronously): until the person touches
  // a control, keep re-picking the default so it never sits on an empty list that the badge says is not empty.
  const touched = useRef(false)
  const setScope = (v: "here" | "everywhere") => ((touched.current = true), setScopeRaw(v))
  const setFilter = (v: "open" | "addressed" | "resolved" | "all") => ((touched.current = true), setFilterRaw(v))
  useEffect(() => {
    if (touched.current) return
    const { sc, f } = pick(comments)
    setScopeRaw(sc)
    setFilterRaw(f)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comments, here])
  const [flash, setFlash] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [importText, setImportText] = useState("")

  const list = useMemo(
    () =>
      comments
        .filter((c) => (filter === "all" ? true : filter === "resolved" ? c.resolved : c.status === filter))
        .filter((c) => !here || scope === "everywhere" || here.test(c))
        .sort((a, b) => b.createdAt - a.createdAt),
    [comments, filter, scope, here]
  )
  // Who is talking here (every status, the current scope): the key to the colours, never the only signal.
  const people = useMemo(() => {
    const by = new Map<string, { name: string; n: number }>()
    for (const c of comments) {
      if (here && scope === "here" && !here.test(c)) continue
      for (const name of [c.author, ...c.replies.map((r) => r.author)]) {
        const shown = name?.trim() || "anonymous"
        const k = authorKey(shown)
        const e = by.get(k) ?? { name: shown, n: 0 }
        if (name === c.author) e.n++
        by.set(k, e)
      }
    }
    return [...by.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
  }, [comments, here, scope])
  const say = (msg: string) => {
    setFlash(msg)
    setTimeout(() => setFlash(null), 1600)
  }
  const copy = async (text: string, msg: string) => {
    await navigator.clipboard?.writeText(text)
    say(msg)
  }

  return (
    <div className="ps ps-glass-strong fixed right-4 top-4 w-[360px] rounded-2xl overflow-hidden flex flex-col" style={{ maxHeight: "calc(100vh - 32px)", zIndex: "var(--ps-z-chrome)" }}>
      <div className="flex items-center gap-2 px-4 py-3" style={{ borderBottom: "1px solid var(--ps-border)" }}>
        <MessageCircle className="size-4" style={{ color: "var(--ps-comment)" }} />
        <span className="text-[13px] font-semibold">Comments</span>
        <span className="ps-sub">
          {comments.filter((c) => c.status === "open").length} open
          {comments.some((c) => c.status === "addressed") && `, ${comments.filter((c) => c.status === "addressed").length} addressed`}
        </span>
        <button className="ml-auto cursor-pointer" style={{ color: "var(--ps-faint)" }} onClick={onClose} title="Close">
          <X className="size-4" />
        </button>
      </div>

      <div className="px-4 py-2.5 flex items-center gap-1.5 flex-wrap" style={{ borderBottom: "1px solid var(--ps-border)" }}>
        <div className="ps-seg">
          {(["open", "addressed", "resolved", "all"] as const).map((f) => (
            <button key={f} data-on={filter === f ? "true" : undefined} onClick={() => setFilter(f)} className="capitalize">
              {f}
            </button>
          ))}
        </div>
        {here && (
          <div className="ps-seg" data-ps-scope>
            <button data-on={scope === "here" ? "true" : undefined} onClick={() => setScope("here")} title={`Only ${here.label}`}>
              Here
            </button>
            <button data-on={scope === "everywhere" ? "true" : undefined} onClick={() => setScope("everywhere")} title="Player, map, boards and docs">
              Everywhere
            </button>
          </div>
        )}
        {onAdd && (
          <PsButton primary className="ml-auto h-7" onClick={onAdd} tip="Place a comment here" keys={["M"]}>
            New comment
          </PsButton>
        )}
      </div>

      {people.length > 0 && (
        <ul className="ps-people" aria-label="People in these comments" data-ps-people>
          {people.map((p) => (
            <li key={p.name} className="ps-person" title={p.n ? `${p.name}: started ${p.n} thread${p.n === 1 ? "" : "s"}` : `${p.name}: replied`}>
              <span className="ps-cbubble ps-cbubble-xs" data-au="" data-chrome="" style={authorStyle(p.name === "anonymous" ? "" : p.name)} aria-hidden>
                {initials(p.name === "anonymous" ? "?" : p.name)}
              </span>
              <span className="ps-person-name">{p.name}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="flex-1 overflow-y-auto">
        {list.length === 0 ? (
          <div className="px-4 py-8 text-center ps-sub">
            {comments.length === 0 ? (
              <>
                No comments yet. Press <Kbd>M</Kbd> and click anything (a page, a board, a doc) to leave one.
              </>
            ) : (
              "Nothing here."
            )}
          </div>
        ) : (
          list.map((c) => {
            const isHere = !!here?.test(c)
            return (
              <button
                key={c.id}
                className="w-full text-left px-4 py-2.5 flex gap-2.5 cursor-pointer ps-crow"
                data-here={isHere && scope === "everywhere" ? "true" : undefined}
                data-comment-row={c.id}
                onClick={() => {
                  if (isHere && here?.open) here.open(c)
                  else navigate(commentHref(c, wireframe ? { w: "1" } : {}))
                }}
                title="Open it where it is"
              >
                <span className="ps-cbubble" data-au="" data-chrome="" style={{ position: "static", transform: "none", flexShrink: 0, ...authorStyle(c.author) }} data-resolved={c.resolved ? "true" : undefined}>
                  {initials(c.author || "?")}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-[11px]" style={{ color: "var(--ps-muted)" }}>
                    <span className="font-semibold" style={{ color: "var(--ps-fg)" }}>{c.author || "anonymous"}</span>
                    {timeAgo(c.createdAt)}
                    {c.resolved && <Check className="size-3" style={{ color: "var(--ps-comment)" }} />}
                    {c.changeRequest && <span data-ps-change-request>change request</span>}
                    {c.status === "addressed" && <span data-ps-status="addressed">addressed{c.addressedIn ? ` in ${c.addressedIn}` : ""}</span>}
                  </span>
                  <span className="block text-[12.5px] leading-snug mt-0.5 line-clamp-2">{c.body}</span>
                  <span className="block text-[10.5px] mt-1 truncate" style={{ color: "var(--ps-faint)" }}>
                    {describeAnchor(c)}
                    {c.replies.length > 0 && `, ${c.replies.length} repl${c.replies.length === 1 ? "y" : "ies"}`}
                  </span>
                </span>
              </button>
            )
          })
        )}
      </div>

      <div className="px-3 py-2.5 flex flex-col gap-2" style={{ borderTop: "1px solid var(--ps-border)" }}>
        <div className="flex items-center gap-1">
          <PsButton
            primary={mode === "local"}
            className="h-7"
            tip="Copy a link with your comments"
            onClick={async () => {
              const url = await shareUrl(outgoing)
              const plan = linkPlan(url.length)
              // Chat tools and ticket fields cut long links: a long one also comes as a file.
              if (plan.download)
                downloadText(`${manifest.product.name.toLowerCase()}-feedback-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ v: 1, rounds: outgoing }, null, 2), "application/json")
              if (!plan.copy) say("Too much for one link: downloaded a file to send instead (paste it into Import)")
              else await copy(url, plan.download ? "Link copied. It is long, so a .json file was downloaded too: send that if the link gets cut off" : "Link copied")
            }}
            disabled={outgoing.length === 0}
          >
            <LinkIcon /> Send feedback
          </PsButton>
          <PsButton
            className="h-7"
            tip="Download your comments as Markdown"
            onClick={async () => {
              downloadText(`${manifest.product.name.toLowerCase()}-feedback-${new Date().toISOString().slice(0, 10)}.md`, await toMarkdown(outgoing, comments), "text/markdown")
              say("Digest downloaded")
            }}
            disabled={outgoing.length === 0}
          >
            <FileText /> Digest .md
          </PsButton>
          <PsButton className="h-7 ml-auto" active={importing} tip="Import feedback from a link or file" onClick={() => setImporting((v) => !v)}>
            <Upload /> Import
          </PsButton>
        </div>
        {importing && (
          <div className="flex flex-col gap-1.5">
            <textarea
              className="ps-cinput"
              rows={2}
              placeholder="Paste a feedback link, or the contents of a feedback file…"
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
            />
            <div className="flex gap-1">
              <PsButton
                primary
                className="h-7"
                onClick={async () => {
                  try {
                    const n = importRounds(await decodeRounds(importText))
                    say(n ? `Imported ${n} new comment(s)` : "Nothing new in that round")
                    setImportText("")
                    setImporting(false)
                  } catch {
                    say("That doesn't look like Stavy feedback")
                  }
                }}
              >
                Unpack
              </PsButton>
              <PsButton className="h-7" onClick={() => setImporting(false)}>Cancel</PsButton>
            </div>
          </div>
        )}
        <div className="flex items-center gap-2 text-[11px] whitespace-nowrap" style={{ color: "var(--ps-muted)" }}>
          <span>Commenting as</span>
          <input
            className="ps-cinput h-6 py-0 px-2 flex-1 min-w-0"
            placeholder="your name"
            defaultValue={author}
            onBlur={(e) => setAuthor(e.target.value.trim())}
          />
        </div>
        <div className="text-[10.5px]" style={{ color: "var(--ps-faint)" }} data-ps-storage={mode}>
          {STORAGE_NOTE[mode]}
        </div>
        {flash && (
          <div className="text-[11px]" style={{ color: "var(--ps-comment)" }}>
            {flash}
          </div>
        )}
      </div>
    </div>
  )
}
