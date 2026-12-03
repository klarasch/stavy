# Checkpoint and handover

Load this when asked to hand over, prepare a review, or record what changed.
While iterating, none of this is written: the one-line log (`stavy:log`) is
enough.

When asked to hand over: read the day logs in the content folder's `log/` (printed by `stavy:ls`) since
the last handover, then write the changelog and decision entries below from
them and from the conversation. Turn each "decided: ..." and "faked: ..." log
line into a decision entry or a note in the doc. Then load `docs.md` or
`boards.md` if a doc or board is asked for too.

## Changelog

After each change the person would want to know about, add one file
`stavy-content/changelog/<YYYY-MM-DD>-<slug>.md` (today's date, a lowercase
hyphenated slug of the title, at most 60 characters; if that name exists add
`-` and 4 random characters; never a number). One entry per file, so branches
never conflict:

```md
# Approval story board added

- **Approval story** board: the manager's queue to approved. Why: the review asked how an expense moves.
- Expense detail gained a **Changes requested** state.
```

What changed on the map (screens, states, flows, boards) and *why*, one line
each, from the conversation. Skip pure refactors. Home shows the newest
entries. An old `stavy-content/changelog.md` is still read, shown after these;
never add to it (`npm run stavy:migrate -- --changelog` splits it on request).

## Decision log

When the person makes a design decision in conversation, record it with the
script, one file per decision (no numbering, so branches never conflict):

```
npm run stavy:decide -- "<title>" --why "<their reason, in their words>" \
  [--alternatives "<what else was on the table>"] \
  [--status decided|open|superseded] [--superseded-by <file-name-without-.md>]
```

It writes `stavy-content/decisions/<YYYY-MM-DD>-<slug>.md` and prints the path;
it never overwrites. The file is `# Title`, then `**Why:**`, `**Alternatives:**`,
`**Status:**` lines. To change a decision's status, edit that line in its file.
An old `stavy-content/decisions.md` is still read and shown after these;
never add to it or rewrite it (`npm run stavy:migrate -- --decisions` splits it
when the person asks).

A decision's id is its file name without `.md` (`<date>-<slug>`); it never
changes, so a later title edit keeps the id (never rename the file). Refer to
one by id, or by the bare slug when only one file has it, in `--superseded-by`,
docs and notes (`?doc=decisions#<id>`). A slug that fits several files shows
them all; use the full id then.

To read the whole log or changelog as one document, newest first with the old
single file under "Earlier": `npm run stavy:compose -- decisions|changelog`
(prints; `--out <file>` writes a new file; `--ref <id|slug>` prints one entry).
It writes nothing into the repo by default.

Record only what the person actually decided; never invent a decision or its
reasons, and ask if unsure.
