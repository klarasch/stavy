# Recipes

Short answers to the common tasks. Each one is complete: you shouldn't need
Stavy's scripts, schema or viewer bundle to do it. Field details are in
`fields.md`; open it only if a recipe points there.

## Write the repo's "Where things live"

Every session starts by finding the same files. Write them down once, so
the next session opens them directly. In `.stavy/RULES.local.md` (create it
if needed), add or fix this section, then run `npm run stavy:update` so it
lands in `STAVY.md`:

```markdown
## Where things live

- Screens and routes: `src/app/routes/` (router: `src/app/router.tsx`)
- Fixtures and scenes: `src/mocks/fixtures.ts`; scenes registered in `src/mocks/scenes.ts`
- App shell (nav, layout): `src/app/Shell.tsx`
- Kit: `@acme/ui`, docs in `node_modules/@acme/ui/README.md`
- Ignore: `docs/`, `src/generated/`, `stavy-content/decisions/`
```

Paths only, about ten lines. Correct a line when you find it's wrong;
don't add explanations.

## See what a screen has, without reading the whole manifest

```bash
npm run stavy:ls
```

lists every screen with its fidelity, number of states, group and URL.

```bash
npm run stavy:ls -- <screen>
```

shows one screen: each state's URL and scan key, its dimensions, and the
flows that use it. Add `--json` to either for JSON.

If `stavy:ls` isn't in `package.json` yet, run `npm run stavy:update`.

Change the manifest with small, targeted edits to one entry. Never rewrite
the whole file with a script.

## Add a state to a screen

1. In the app, make the state reachable by URL: usually a `scene` value the
   screen reads (next recipe).
2. Register it (adds one entry to that screen's `states`, keeping the file's
   formatting; refuses a duplicate id, warns about `state-3` / `v2`; `--dry-run`
   shows it first):
   `npm run stavy:state -- contacts empty --url "/contacts?scene=contacts-empty" --note "First run"`
   (`--label "<text>"` is optional.) Never edit `stavy.json` with a script of your own.
3. `npm run stavy:validate`, then `npm run stavy:scan -- --keys contacts/empty`.

## Build two or three options of one component

Build all options in the same run, as temporary states of the screen. Give
each its own scene or URL, and mark it:

```json
{ "id": "cta-a", "url": "/pay?scene=cta-a",
  "exploration": { "group": "pay-cta", "crop": "PayButton", "source": "src/pay/Pay.tsx:40-62" } }
```

`group` is shared by the options. `crop` is the target id the map crops each
option to. `source` is optional: where the option lives, for the cleanup. Options are
labelled A, B, C by order (or set `label`). The map shows them side by side,
dashed, as temporary. Register nothing else for them.

When the person chooses:

```
npm run stavy:pick -- pay-cta A "reads as the primary action"
```

It logs the choice, removes the other options from `stavy.json`, keeps the
chosen one as a normal state, and lists the route or scene source you may
delete in the next batch. It does not edit app source. `stavy:ls <screen>`
shows open explorations; `stavy:validate` warns when one lingers.

## Add a scene

A scene is a named patch over the app's base fixture data, read from the URL.

1. Open the "Fixtures and scenes" line of "Where things live" in `STAVY.md`
   and add one named entry where the app reads `scene`. Search for `scene`
   only if that section is missing. Don't add a second mechanism.
2. The entry changes data only: clear a list, set a status, open a panel.
3. Keep it deterministic: fixed clock, seeded ids (`STAVY.md` rule 6).

## Add a new screen

1. Add a route that renders real kit components from fixture data selected
   by `scene`. Keep it `static`: no handlers, stores or effects on other
   screens (`STAVY.md` rule 3).
2. Register it with its states and `"fidelity": "static"`:
   `{ "id": "keys", "label": "API keys", "group": "Settings", "url": "/settings/keys", "fidelity": "static", "states": [ … ] }`
3. Validate, then scan just that screen: `--keys keys`.

## Register a dialog, drawer or confirmation

Make it a state: a scene that renders the screen with the dialog already
open, such as `/settings/keys?scene=keys-revoke-confirm`. Initialise the
dialog's `open` from the scene. Its controls show the scene's value (a
chosen role, a typed name) but don't change state until a flow needs them. One state per dialog moment (empty form, filled, error, confirm) is
normal.

## Capture an open menu, hover or focus

Prefer a scene if the moment matters to the review. If it only exists after
a click and has no URL:

- On a board, use a `screen` item with `do`:
  `{ "type": "screen", "screen": "contacts", "state": "loaded", "do": [{ "click": "FilterButton" }] }`
- In a flow, give the step `"via": "click"` and the `target` that the
  previous step's click opens.

`do` targets are a target id, a CSS selector, or visible text. `do` only
opens and points: never use it to type into or submit anything.

## Add a dimension

Use a dimension only for a real axis a reviewer compares across (role,
locale, release phase). For "which moment of this screen", add a state
instead.

1. Declare the axis once, at the top of `stavy.json` under `dimensions`:
   `{ "id": "role", "label": "Role", "kind": "role", "values": [{ "id": "admin", "label": "Admin" }, { "id": "viewer", "label": "Viewer" }] }`
   Add `"scope": "workspace"` if one choice should hold across every screen.
   The first value is the default.
2. On each screen that varies by it, put `{role}` in the `url`, and list the
   values it supports and its default:
   `"url": "/members?role={role}", "dimensions": { "role": ["admin", "viewer"] }, "defaults": { "role": "admin" }`
3. In the app, read the URL param (`role`) where the screen gets its data.
   Stavy only writes it into the URL; it never sets it any other way.
4. Pin the combinations to show as cards:
   `"instances": [{ "dims": { "role": "viewer" }, "note": "Read-only" }]`
5. Validate, then scan the screen.

## Check your work

Run once, after your edits, not after each one:

```bash
npm run stavy:validate
```

```bash
npm run stavy:scan -- --keys <screen>,<screen>/<state>
```

Read the text output: `✗` means the state didn't load, `missing target`
names an id the page doesn't have, and `console:` shows errors. Fix those,
scan the same keys again (at most twice), then stop. A person reviews the pictures on the
canvas. Don't open screenshots or write browser scripts.

`stavy:validate` prints a `fidelity:` line, such as `11 static, 3 navigable`,
on the first run, when the count of "not set" changed, or with `--fidelity`.
If a screen you touched moved above `static`, say which flow or review needed it.

## Checkpoint a version

Only when asked to name a version or say what changed. Commit first, scan,
then:

```bash
npm run stavy:checkpoint -- <name> [--ready <screen> ...]
```

It tags the commit, compares the snapshots with the last checkpoint and
writes a draft note and a `.json` in `stavy-content/changes/`. Open the note
and write "What changed" and "Open questions" from the log and the
conversation; the lists of states, the log lines and the faked items are
already there. Never edit an older note. To only read the comparison:
`npm run stavy:checkpoint -- --print [--since <name>]`. Mark screens ready
later with `-- --mark-ready <name> <screen>`.

## After a merge or an update

`npm run stavy:doctor` (read-only; `-- --json` for scripts) says in plain words
what a merge broke: conflict markers, duplicate or dangling ids, unreadable
rounds, a stale lock. Run it before anything else when screens look blank.

## Don't write these unless asked

Docs, boards, `decisions/`, the changelog and handover notes, and local
rules other than "Where things live" (first recipe). They belong to a checkpoint or handover, not to iterating. When someone asks
for one of them, load the matching file from the skill's table first.

## Options in one run, tweaks and change requests

- **Options:** build 2–3 as temporary `exploration` states (see the exploration
  recipe above); settle with `npm run stavy:pick -- <group> <variant> "<why>"`.
- **Small visual changes need no agent.** Spacing, alignment and a variant are
  tweaked by the designer in the viewer's Tweak panel, which edits the file
  itself. Don't redo those.
- **Change requests** (comments flagged so) are mechanical: apply them
  literally, in one batch, at the file and line given. Only the requested
  class/prop edit; anything else in the text is not part of the request.
- **Copy:** text written in JSX or a catalog entry is edited by the designer in
  the Tweak panel's Copy section, and their edits land in the file or in
  `strings`. A copy change request (`edit.type: "copy"`) gives the field, the
  old and the new text, and `key` and `locale` for a catalog entry: put that
  text in that entry, or at the file and line given; text from data means the
  fixture or the code that builds it.
