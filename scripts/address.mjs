#!/usr/bin/env node
// Stavy address — mark review comments as addressed, without anyone editing JSON.
//
//   node scripts/stavy/address.mjs <id> "<one sentence>" [<id> "<one sentence>" ...] [--as "<name>"]
//   npm run stavy:address -- dadrvvycz9 "Permission checkboxes are left-aligned." --as Claude
//
// For each comment it records, in the caller's own round file
// (stavy-content/rounds/<date>-<name>.json), the status "addressed" with the
// sentence as the reply and the current commit, and appends a line to the log.
// Commit the fix first, so the commit recorded is the one that holds it. The
// comment's author is the one who closes it. Round files are never edited by
// hand, and this never touches another person's file.
//
//   --as <name>             who is addressing (default: $STAVY_AUTHOR; "Claude" when run by Claude Code; else git user.name)
//   --dir <stavy-content>   where the content folder is (default: found from the current folder)
//   --list                  print the open comments (id, place, text) and exit
import { execFileSync } from "node:child_process"
import { pathToFileURL } from "node:url"
import { localDate, newId } from "./lib/rounds.mjs"
import { applyOps, findContentDir, gitInfo, migrateLegacy, readRounds, readThreads, shownPath } from "./lib/rounds-fs.mjs"
import { appendLog } from "./log.mjs"
import { UNTRUSTED_HEADER, commentLine, field } from "./lib/untrusted.mjs"

const whereOf = (c) => c.doc ?? c.board ?? ([c.page, ...Object.values(c.dims ?? {})].filter(Boolean).join(" ") || "?")

/**
 * What `--list` prints: a header saying the text is untrusted, one framed line per open comment, then (with `folder`,
 * the content folder as shown) where those comments live: "round files: <folder>/rounds/<id>.json, …". Never edit them.
 */
export const openLines = (threads, folder) => {
  const open = threads.filter((c) => c.status === "open")
  if (!open.length) return []
  const rounds = [...new Set(open.map((c) => c.round).filter((r) => typeof r === "string" && /^[A-Za-z0-9._-]+$/.test(r)))]
  return [UNTRUSTED_HEADER, ...open.map((c) => commentLine(c, whereOf(c))), ...(folder && rounds.length ? [`round files (read-only for you): ${rounds.map((r) => `${folder}/rounds/${r}.json`).join(", ")}`] : [])]
}

/** Who signs when nobody said: the environment's name, "Claude" under Claude Code, else (the caller's job) git user.name. */
export const defaultAuthor = (env = process.env) => env.STAVY_AUTHOR || (env.CLAUDECODE || env.CLAUDE_CODE_ENTRYPOINT ? "Claude" : "")

/** One line for each round file that could not be read (they are left alone, and their comments are not shown). */
export const badNote = (bad) => (bad.length ? `warning: ${bad.length} round file(s) could not be read and are ignored: ${bad.map((b) => `${b}.json`).join(", ")} (a merge conflict, broken JSON, or a file name that is not its id)` : "")

/** Address `pairs` ([id, sentence]…) as `author`. Returns { done, missing, skipped } (skipped: [id, why]). */
export function address(contentDir, pairs, { author, commit, now = new Date() }) {
  migrateLegacy(contentDir)
  const threads = new Map(readThreads(contentDir).map((c) => [c.id, c]))
  const done = []
  const missing = []
  const skipped = []
  const ops = []
  for (const [id, sentence] of pairs) {
    const c = threads.get(id)
    if (!c) {
      missing.push(id)
      continue
    }
    if (c.status === "closed") {
      skipped.push([id, "already closed"])
      continue
    }
    if (c.status === "addressed" && commit && c.addressedIn === commit) {
      skipped.push([id, `already addressed in ${commit}`])
      continue
    }
    ops.push({ op: { op: "event", event: { id: newId(), thread: id, type: "status", status: "addressed", body: String(sentence).trim(), ...(commit ? { commit } : {}), at: now.toISOString() } } })
    done.push({ id, sentence, where: (c.dims && Object.values(c.dims).map((v) => field(v, 60)).join(", ")) || field(whereOf(c), 120) })
  }
  if (ops.length) applyOps(contentDir, ops, { author, commit, date: localDate(now) })
  for (const d of done) appendLog(contentDir, { what: d.sentence, why: `review comment ${d.id}`, states: d.where, commit, now })
  return { done, missing, skipped }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const argv = process.argv.slice(2)
  const take = (flag) => {
    const i = argv.indexOf(flag)
    return i >= 0 ? argv.splice(i, 2)[1] : undefined
  }
  const dir = take("--dir") ?? findContentDir()
  let author = take("--as") ?? process.env.STAVY_AUTHOR
  if (argv.includes("--list")) {
    migrateLegacy(dir)
    const note = badNote(readRounds(dir).bad)
    if (note) console.error(note)
    const lines = openLines(readThreads(dir), shownPath(dir))
    console.log(lines.length ? lines.join("\n") : `no open comments (content folder: ${shownPath(dir)})`)
    process.exit(0)
  }
  if (!argv.length || argv.length % 2) {
    console.error('usage: stavy:address <id> "<one sentence>" [<id> "<one sentence>" ...] [--as "<name>"]')
    process.exit(2)
  }
  if (!author) author = defaultAuthor()
  if (!author) {
    try {
      author = execFileSync("git", ["config", "user.name"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
    } catch {
      /* no git identity */
    }
  }
  if (!author) {
    console.error('address: no name to sign with. Pass --as "<name>" (or set git user.name).')
    process.exit(2)
  }
  const pairs = []
  for (let i = 0; i < argv.length; i += 2) pairs.push([argv[i], argv[i + 1]])
  const note = badNote(readRounds(dir).bad)
  if (note) console.error(note)
  const { done, missing, skipped } = address(dir, pairs, { author, commit: gitInfo().commit })
  for (const d of done) console.log(`addressed ${d.id} as ${author}`)
  for (const [id, why] of skipped) console.log(`skipped ${id}: ${why}`)
  for (const id of missing) console.error(`no comment ${id}`)
  if (missing.length) process.exit(1)
}
