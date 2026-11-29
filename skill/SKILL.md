---
name: stavy
description: Iterate on a prototype that has a stavy.json, keeping its screens and named states true, logging each change, and answering review comments with the Stavy scripts. Reference files for boards, docs, handover and field names load only when asked. Use when the user works on a prototype or app that has a stavy.json, adds a screen or state, or acts on Stavy review comments. Works with any framework; Stavy never imports the app's code.
---

# Stavy skill

Every state is a real URL; the viewer shows them as cards and opens the real
app in a player. Read `STAVY.md` (the app rules) before changing app code.
Don't read `docs/STAVY-SPEC.md`: `reference/recipes.md` and
`reference/fields.md` answer what you need.

## While iterating

- **Start from "Where things live"** in `STAVY.md`: screens and routes,
  fixtures and scenes, shell, kit, what to ignore. Go straight there instead
  of searching. If it is missing or wrong, write it once you've found them
  (`reference/recipes.md`, first recipe).
- **Static first, for new work only.** A new screen or state is real kit
  components with fixed data; behaviour comes when a named interaction needs
  it. Screens that already work keep their behaviour.
- **Use the app's real kit and shell.** Never invent a component the kit
  has. If the brief needs one it lacks, stop and say so.
- **One scene per state**, URL-addressable (`?scene=<name>`) and registered:
  `{ "id": "contacts", "url": "/contacts", "states": [{ "id": "empty", "url": "/contacts?scene=contacts-empty" }] }`.
  More: `reference/fields.md`; fixtures: `PROTOTYPING.md`.
- **Options in one run:** build 2–3 as temporary `exploration` states
  (recipes); settle with `npm run stavy:pick -- <group> <variant> "<why>"`.
- **Point at file and line** in every brief and report.
- **`npm run stavy:ls [screen]`** to look things up, never the whole
  `stavy.json`. How-to answers are in `reference/recipes.md`; never read
  Stavy's scripts, schema or viewer bundle.
- **Check with text.** After your edits run `stavy:validate` and
  `npm run stavy:scan -- --keys "<screen>/<state>"`; fix what it reports and
  scan again, at most twice. A person reviews the pictures: no screenshots,
  no browser scripts.
- **No docs, boards or changelog** while iterating, only at a checkpoint or
  handover when asked, loading the file from the table below first.

- **Small visual changes need no agent.** Spacing, alignment and a variant
  are tweaked by the designer in the viewer's Tweak panel, which edits the
  file itself. Don't redo those. Comments flagged change request are
  mechanical: apply them literally, in one batch, at the file and line given.

## Log every change, with the script

```
npm run stavy:log -- "<what>" "<why>" [states]
```

It appends a line with the real time and commit to
`stavy-content/log/<YYYY-MM-DD>.md`. Never write that file or the time by
hand. Also log decisions you make alone ("decided: ...") and everything you
fake ("faked: ...").

## Review comments

Comments live in round files under `stavy-content/rounds/`; never edit them.
Commit the fix first, so the commit recorded is the fix, then run:

```
npm run stavy:address -- <id> "<one sentence>" [<id> "<one sentence>" ...] [--as Claude]
```

It records "addressed", your reply and the commit, and logs it. Under Claude
Code it signs as Claude by default (`--as "<name>"` or `STAVY_AUTHOR`
overrides). Batch all open comments of a round into one run. Only the
comment's author closes a comment.

## Budget

Every model call re-sends the whole context: keep steps and context small.

- **Register the states, then stop.** Don't polish, document or verify pixels.
- **Check in after about six new states** with what you built and faked.
- **One builder, one fresh session per feature**; parallel agents each
  re-read the repo. Use a smaller model by default.
- **Batch changes**; when exploring, ask for two or three variants at once.

## Load when asked for

| Ask | File |
| --- | --- |
| how to add a state, scene, screen, dialog or dimension | `reference/recipes.md` |
| a board, or what a review should show | `reference/boards.md` |
| a doc for developers | `reference/docs.md` |
| a checkpoint, handover, changelog or decision log | `reference/handover.md` |
| exact field names, flows, `index.json`, inspector | `reference/fields.md` |

## App rules and conventions

`STAVY.md` has the short list: additive only, the app runs without Stavy,
fixed data in scenes, target ids at the usage site, same origin. How real a
prototype should be is the team's call (`PROTOTYPING.md`).

A lasting convention belongs in the repo, not here. How you work in Stavy
goes in `.stavy/SKILL.local.md` (bullets land at the top of this skill and
win on conflict); rules for the app in `.stavy/RULES.local.md` (appended to
`STAVY.md`). Tell them where you put it, then run `npm run stavy:update`.
Never edit the installed skill, reference files or `STAVY.md`.
