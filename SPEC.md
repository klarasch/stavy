# Stavy — an open standard for AI-assisted prototyping (v0.3, alpha)

Stavy is a viewer of existing things, not a way to build them. It reads a
manifest describing a prototype workspace — screens and their named
states, flows, notes — plus authored boards and docs, and overlays a canvas, a player, and dev-mode inspection *on top of*
the prototype, at the prototype's own URLs. It never renders the prototype
itself and never imports its code.

It has three parts:

1. **The manifest** (`stavy.json`) — a framework-agnostic description of the
   prototype workspace. This file *is* the standard.
2. **The binding contract** — one field (`url`) per page, plus target ids at
   interaction points. No hooks, no imports, no required router or store.
3. **The viewer** — any tool that reads the manifest and renders the canvas,
   player, tours, annotations, and inspector, entirely from outside the
   prototype. This repo ships a React reference viewer; the manifest doesn't
   care what the viewer is written in, or what the prototype is written in.

A Claude skill (`skill/SKILL.md`) operates the system: it registers pages
against a running prototype, keeps the manifest in sync with the code, and
knows the rules for touching an existing codebase (`skill/RULES.md`) —
additive only, never a rewrite to fit the contract.

---

## 1. The manifest

One JSON document, served by the prototype at `/stavy.json` (or wherever
`loadManifest()` is pointed). Top-level shape:

```jsonc
{
  "version": "0.3",
  "product":    { "name": "...", "description": "..." },
  "viewer":     { "toolbar": "bottom", "app": "/", "targetAttrs": ["data-proto", "data-testid"] },
  "strings":    "/strings.json",
  "dimensions": [ ... ],
  "templates":  [ ... ],
  "pages":      [ ... ],
  "scenarios":  [ ... ],
  "prototypes": [ ... ],
  "notes":      [ ... ],
  "boards":     [ ... ]
}
```

Boards and docs that people author live next to the manifest, in
`stavy-content/` (§1.7a). In v0.3 the recommended core is small: `product`,
`viewer`, and `pages[]` with named `states` (§1.3a), plus `scenarios[]` as
flows. Everything else here is optional. In the text below, "scenario" and
"flow" mean the same thing: the `scenarios[]` key is the flow's home, and the
viewer calls it a flow.

### 1.1 Dimensions (optional)

Dimensions are still supported, but they are the secondary shape in v0.3:
use them for a genuine axis (role, locale, release phase) that a reviewer
compares across. For "which moment of this screen", prefer named states
(§1.3a).

A **dimension** is a named axis along which a page varies. The standard does
not hardcode any particular axes — data states, user roles, lifecycle stages,
process progress, feature flags, locales, breakpoints are all just
dimensions.

```jsonc
{
  "id": "lifecycle",
  "label": "Expense lifecycle",
  "kind": "lifecycle",          // free-form tag: "state" | "role" | "lifecycle" | "process" | ...
  "values": [
    { "id": "draft", "label": "Draft", "description": "optional" },
    { "id": "submitted", "label": "Submitted" }
  ]
}
```

`kind` is advisory metadata for viewers (e.g. grouping or iconography); it
never changes semantics.

**Scope.** `scope` says *who owns the choice*, and it does change semantics:

```jsonc
{ "id": "phase", "label": "Release phase", "kind": "release", "scope": "workspace",
  "values": [{ "id": "p1", "label": "Phase I" }, { "id": "p2", "label": "Phase II" }] }
```

- `"page"` (default) — a local axis of one screen: flip it while the page is
  open, and it resets to the page's default when another page opens. Flow
  step, data state, overlay, density.
- `"workspace"` — one value for the *whole workspace*: chosen once in the
  viewer chrome, carried across every navigation and back to the canvas.
  Release phase, role, locale — the axes that answer "which world am I
  looking at" rather than "where in this screen am I".

A workspace-scoped axis follows three rules:

1. **A page that does not declare the axis is unaffected by it.** Absence
   means "the same in every value" — which is itself information, and it
   keeps unchanged screens on the canvas in every world.
2. **A page that declares the axis and excludes the active value is out of
   scope**: the viewer drops it from the canvas (and its scenarios with it).
   Declaring a single value (`"phase": ["p2"]`) is how a screen says "new in
   Phase II"; the coverage matrix then shows the other value as a gap.
3. **The dimension's first value is the workspace default**, and it wins over
   a page's own `defaults` entry for that axis — a workspace choice cannot
   mean different things on different pages. Order the values accordingly.

This is what makes a phased prototype legible: engineers browse all of Phase I
without re-picking it screen by screen, while flow step and data state stay
local toggles.

### 1.2 Templates (optional)

An optional registry of page **shapes**, purely informational: a grouping
label a viewer or handoff sheet can use to say "these five pages are all list
pages." Components still come from the prototype's own UI kit; Stavy does not
supply, require, or validate against a component library.

```jsonc
{
  "id": "list-page",
  "label": "List page",
  "description": "Filter bar + data table with empty/loading/error states",
  "source": "src/app/templates/ListTemplate.tsx",   // where the implementation lives; the inspector links to it in dev
  "uiKit": ["Input", "Select", "Table", "Badge"],    // UI-kit components it composes
  "organisms": ["work-queue"]                        // registered components (kind: "component") it is built from
}
```

`organisms` is the template's **anatomy** — which registered components it
composes. A `template` id on a page (§1.3) is optional and changes nothing
about how the page renders; it exists so a viewer or handoff sheet can group
pages by shape.

### 1.3 Pages

A **page** is one screen (or organism, see §2.4) of the prototype:

```jsonc
{
  "id": "expense-detail",
  "label": "Expense detail",
  "url": "/expenses/exp-2101?role={role}&lifecycle={lifecycle}",
  "status": "review",                   // optional handover chip: draft | review | ready are styled
  "group": "Approvals",                 // optional section on the canvas
  "template": "detail-page",
  "fidelity": "interactive",
  "dimensions": {                       // optional; dimension id -> value ids
    "role": ["employee", "manager", "finance"],
    "lifecycle": ["draft", "submitted", "approved"]
  },
  "defaults": { "role": "employee", "lifecycle": "submitted" },
  "instances": [                        // variants pinned to the canvas
    { "dims": { "role": "manager", "lifecycle": "submitted" }, "note": "Approve / reject" }
  ],
  "annotations": [                      // notes attached to semantic targets
    { "target": "ApprovalActions", "title": "Action matrix", "note": "..." }
  ]
}
```

- **`url` is THE binding contract** (§2.1): where the prototype renders this
  page, as a path, or a path template with `{dim}` placeholders. Every
  dimension this page declares must appear as a placeholder somewhere in
  `url` — that is the whole contract, and it's checked by `npm run
  stavy:validate`. A page that uses named states (§1.3a) declares no
  dimensions and needs no placeholders.
- `status` (optional, free text) is a handover chip: `draft`, `review` and
  `ready` are styled, anything else shows as written. `tags` (optional
  `string[]`) are free labels.
- `kind` (optional: `page` | `component`). A **component** is a bespoke
  organism — a panel, widget, or composite the product builds from the design
  system's atoms (not the atoms themselves; those belong in the DS's own
  catalog). Components use the exact same contract as pages (dimensions,
  defaults, instances, annotations, fidelity, `url`), render inside their own
  `frame: { width, height }`, and appear in their own canvas section. See §2.4
  for how their `url` resolves.
- `group` (optional, free text) — the section this page belongs to
  ("Onboarding", "Approvals"). The canvas clusters page areas by it, groups in
  first-appearance order, under a quiet heading; ungrouped pages come last,
  under none. It is presentation only — nothing resolves against it.
- `template` (optional) — an informational grouping id (§1.2). Nothing reads
  it to decide how the page renders.
- `fidelity` (optional: `static` | `navigable` | `interactive`) declares how
  much behaviour the page carries. See the skill's "fidelity ladder" — the
  default is `static`, and the canvas surfaces the rung so scope creep is
  visible.
- With dimensions, the full variant space is `dimensions` (the cartesian product, addressable
  at runtime by editing the URL). `instances` is the *curated subset* shown
  on the canvas — coverage made visible without combinatorial explosion.
- **`dimensions` and `instances` are both optional.** A page with no
  dimensions is a first-class page: one screen, one card on the canvas, at its
  defaults — the equivalent of a single frame in a design file. A page with
  dimensions but no `instances` shows one card too, at its defaults. Declare
  an axis when a reviewer must compare its values side by side, and pin the
  handful of instances that are worth reviewing; a viewer MUST NOT treat a
  page without dimensions or instances as incomplete, and a conforming
  validator MUST NOT warn about either.
- `defaults` fill in unspecified dimensions everywhere (instances, scenario
  steps, deep links).

### 1.3a Named states (recommended)

A **state** is a URL with a name. A page lists the moments worth looking at:

```jsonc
{ "id": "contacts", "label": "Contacts", "url": "/contacts",
  "states": [
    { "id": "loaded", "url": "/contacts" },
    { "id": "empty", "url": "/contacts?scene=contacts-empty", "note": "First run: import or add" },
    { "id": "bulk-conflict", "url": "/contacts?scene=bulk-conflict", "label": "Bulk edit: conflicts" }
  ],
  "layout": "row" }                     // "row" (default) | "matrix"
```

- A state has an `id` and usually its own `url`. It may also carry `label`,
  `note`, `tags`, and `hidden` (registered, linkable and scannable, but not
  shown on the map by default). A state can instead give `dims` (values for
  the page's dimensions) when the page also declares them; `url` wins over
  `dims`.
- **Explorations.** A state may carry `exploration: { group, label?, crop?,
  source? }` to mark it as one temporary option of a component (two or three
  versions built in one run). The map shows a group's options side by side,
  cropped to the `crop` target, labelled A, B, C and marked temporary, outside
  the page's row of states. Scan captures each cropped. `npm run stavy:pick --
  <group> <variant> "<why>"` keeps one as an ordinary state and removes the
  rest; the validator warns when a group has fewer than two options.
- **One `scene` param is the recommended shape.** When the app needs a bundle
  of seeds, flags and open panels to land on a moment, give it one named
  scene (`?scene=bulk-conflict`) instead of an axis per seed. The state's URL
  is then the only thing the app has to read (§2.1).
- The map shows one card per page (its first state) and opens the rest on
  request; open, a page's states are a row. `layout: "matrix"` opts a page into
  a grid over its two most-varying dimensions. No placeholder cells are drawn
  for combinations nobody registered.
- Scenario steps, board items and doc embeds point at a state by id
  (`{ "page": "contacts", "state": "empty" }`), so a state is defined once.
- Register states that someone will look at. A page with one state is
  normal, and so is a page with no `states` at all (one card at its `url`).

There is no `module` field, and no per-page render hook. The viewer never
imports or mounts the page — it navigates a frame to `url` (§2.1, §2.3).

### 1.4 Scenarios

A **scenario** is an executable walkthrough — the answer to "where do I
click?".

```jsonc
{
  "id": "manager-approves",
  "label": "Manager reviews and approves",
  "persona": "manager",
  "description": "...",
  "refs": ["PRD-118 §3"],
  "steps": [
    {
      "page": "expense-detail",
      "state": "submitted",          // a named state of the page (§1.3a); or "dims": { ... }
      "target": "ApproveButton",     // target to highlight; omit = observe step
      "title": "Approve it",
      "note": "Why this step matters / what to look at",
      "via": "url",                  // "url" (default) | "click"
      "hold": false                  // true: keep a transient step on screen until Next
    }
  ]
}
```

`refs` (optional `string[]`) cites what the scenario realises — PRD sections,
tickets, acceptance criteria. They are plain citations: shown with the
scenario, not checked against anything.

**How a step is reached (`via`).** `"url"` (the default): the player loads the
step's registered state fresh, unless the app is already there, so every step
should be its own state URL. `"click"`: the step exists only in component
state (a menu the previous click opened) and has no URL; the tour waits for
its `target` to appear after the click instead of loading a URL. Use it
rarely.

**Holding a transient step (`hold`).** Some steps are only on screen for a
moment: a spinner, a toast, a running row. With `"hold": true` the viewer keeps
such a step on screen until the user presses Next. It does this by holding
the app's timers (anything scheduled at 50 ms or longer), and Next releases
them so the app carries on. A `target` is optional; without one the step just
shows the state. The dev plugin (§3b) injects a one-line hook into the app's
`<head>` so that a freshly loaded state can be held from its first timer.
Outside a Stavy frame the hook does nothing.

Steps are declarative enough for a viewer to render them as (a) a guided tour
overlay with highlights inside the player's frame, (b) a flow lane on the
canvas, or (c) a written walkthrough. All three come from the same data.

**A scenario runs end to end.** It starts at the entry point the user really
starts from and ends at the outcome *as the user would next see it*: both the
confirmation and the thing that changed — the created record's own screen, or
its row in the list it now appears in. A create flow that stops at the last
form step is not a walkthrough; it is a form. (Round trips are fine: a
scenario may end where it began.) A validator SHOULD warn when a multi-step
scenario never leaves one page, which is what that mistake looks like in the
manifest.

### 1.5 Canvas notes ("pointing notes") — retired

> Retired in favour of map stickies (`stavy-content/map.json` note items with
> `screen` / `state` or `dims` / `target`, which draw the same leader line).
> Viewers still show `notes[]` until it is migrated; `stavy:validate` warns and
> `stavy:migrate --write` converts it. The original definition follows.

Free-standing notes placed on the canvas next to a page instance, with a
leader line to the instance or to a specific target inside it:

```jsonc
{
  "id": "n-actions",
  "page": "expense-detail",
  "dims": { "role": "manager", "lifecycle": "submitted" },  // which pinned instance
  "target": "ApprovalActions",                               // optional: point at a part
  "placement": "top",                                        // top | right | bottom | left
  "text": "The decision buttons are the crux of PRD-118 §3."
}
```

Notes differ from `pages[].annotations`: annotations are *about the UI* and
travel with the page wherever it's shown; canvas notes are *about the
review* — design rationale, open questions, scope remarks — and live on the
overview. Both are drawn from the snapshot index (§3), not measured live.

### 1.6 Requirements — retired

> The top-level `requirements[]` field and its coverage board were removed.
> A manifest that still has the field is accepted; `stavy:validate` warns that
> it is no longer used and can be removed. Scenario `refs` (§1.4) remain as
> plain citations.

### 1.7 Manifest boards (supporting material — outside the contract)

Authored boards live in `stavy-content/` (§1.7a). The optional `boards[]` key
in the manifest is the older, simpler kind described here. Information architecture, flow/state diagrams, moodboard images, principles:
things a team wants *next to* the prototype without them being part of what
must be covered. A viewer renders boards without interpreting them:

```jsonc
{ "id": "lifecycle", "title": "Expense lifecycle", "kind": "mermaid",   // mermaid | image | text
  "source": "stateDiagram-v2\n  [*] --> draft\n  …", "width": 620 }
```

Boards are deliberately not referenced by scenarios, slices, or refs; the
validator only checks ids, kinds, and the two fields below.

**Figures: a board anchored to a page.** `page` names a page id; the board
then renders *inside that page's area* on the canvas — after the cards and
the anatomy — instead of in the Boards area. An `image` board may carry
`callouts`, drawn as the same numbered callouts and legend as the anatomy
(§3), so a crop of a menu can number its options and say what each one does:

```jsonc
{ "id": "status-filter-menu", "page": "expenses", "kind": "image",
  "title": "Status filter menu", "description": "Opened from the filter button.",
  "source": "/figures/status-filter-menu.png", "width": 320,
  "callouts": [
    { "x": 0.06, "y": 0.20, "w": 0.88, "h": 0.13, "title": "All",
      "note": "The default for everyone except finance." },
    { "x": 0.5,  "y": 0.62, "title": "Approved" }          // no w/h → a point pin
  ] }
```

Callout coordinates are **fractions (0..1) of the image**, the same
convention as the scan's measured target boxes (§3b) — so a figure keeps its
numbering at any rendered width. `w`/`h` are optional: with them the callout
is a box, without them a numbered point pin. `callouts` are allowed on
`kind: "image"` only.

**A figure is not a state.** Use one for something that does not earn a URL:
a hover state, an open menu or tooltip, a cropped comparison against the old
design, a redline. The moment a scenario step must point at it — or a
reviewer must be able to open it — it is a state, and it belongs in the
prototype at a real URL (§2.1, and "Dialogs and overlays as a param" in the
skill), not in a PNG. Figures are supporting material: they are never
scanned, never covered, never linked to.

### 1.7a Boards and docs in `stavy-content/`

Boards (free-form canvases) and docs (Markdown) are authored files, not
manifest entries. They sit next to the manifest, in `public/stavy-content/`:

```
stavy-content/
  index.json          which boards and docs exist, in order; `links` (PRD, tickets, Figma, repo) for Home
  changelog/<date>-<slug>.md   one changelog entry per file (no numbers: branches never conflict)
  decisions/<date>-<slug>.md   one decision per file (npm run stavy:decide)
  changelog.md, decisions.md   the single files older workspaces have: still read, shown after the entry files
  boards/<id>.json    one board per file
  docs/<id>.md        Markdown docs
  assets/             images and SVGs
  rounds/             review comments, one file per author per day (docs/COMMENTS.md)
  log/<date>.md       one line per change (npm run stavy:log)
  changes/            checkpoints: a note, its facts and new pictures per version (§1.7b)
```

### 1.7b Checkpoints in `stavy-content/changes/`

`npm run stavy:checkpoint -- <name>` names a version. It tags the commit
`stavy/<name>` and writes, once, three things (it refuses to overwrite any):

```
changes/<date>-<name>.md      a draft note: states changed / new / removed / unchanged, the log
                              lines since the last checkpoint, what was faked, open questions.
                              The designer edits it; the script never touches it again.
changes/<date>-<name>.json    the facts, for the viewer (below)
changes/<date>-<name>/        the pictures of states that are new or changed in this version
```

Snapshots are compared by the SHA-256 of their bytes; no model is involved.
Only a picture that first appears in a version is copied, so a version costs
one hash per state plus its changed pictures, and the baseline is the first
checkpoint's. A state's `image` points at the folder that first kept those
bytes, so "before" and "after" of a changed state are both on disk. A renamed
state is reported as removed plus new: the manifest has no aliases.

```json
{
  "version": 1, "name": "v2", "date": "2026-11-29", "createdAt": "<ISO time>",
  "commit": "<full sha>", "tag": "stavy/v2", "since": "v1" | null, "note": "2026-11-29-v2.md",
  "ready": ["roles"],
  "changed": ["roles?_state=default"], "new": [], "removed": [], "same": [],
  "states": { "<snapshot key>": { "hash": "<16 hex>", "file": "x.webp", "width": 1440, "height": 900, "image": "2026-11-29-v2/x.webp" } },
  "logSeen": { "2026-11-29": 8 }
}
```

Keys are the snapshot keys of `stavy:scan` (`roles?_state=default`; the
shorthand is `roles/default`). `ready` is the screens marked ready for dev in
this version (`--ready`, or later `--mark-ready <name> <screen>`); it lives
only in this file, never in an earlier note. `logSeen` is how many log lines
each day's file had, so the next checkpoint lists only later lines.
`npm run stavy:checkpoint -- --print [--since <name>]` prints the same
comparison as text and writes nothing.

A board answers one question for one audience. Its file is
`{ "title", "description"?, "status"?, "items": [...] }`. Every item has an
`id` and a `type`, and may have `x`/`y`/`w`/`h`, `title` and `note`. Items
without `x`/`y` are laid out in order, so a board can be written without
coordinates. The types are:

| type | fields |
|---|---|
| `screen` | `screen` (page id), `state` or `dims`, `crop`?, `do`?, `viewport`? |
| `states` | `screen`, `states`? (ids), `layout`? (`row` or `grid`), `columns`?, `crop`? |
| `flow` | `flow` (a scenario id), `perRow`?, `collapsed`? |
| `markdown` | `md` (inline) or `src` (`docs/x.md`, or `docs/x.md#heading-slug`) |
| `note` | `text`, `color`?, `author`? |
| `section` | `title`, `items`, `layout`? (`row`, `column` or `grid`), `columns`? |
| `image` | `src`, `alt`?, `callouts`? |
| `mermaid` | `code` |
| `arrow` | `from`, `to`, `label`?, `style`? |

- `crop` captures one element of a state (a bare target id or a selector).
- `viewport` captures the state at another size, for responsive versions.
- **`do`** is a list of actions performed before the capture, so an open menu,
  a hover or a filled form can be a card. The actions are `click`, `hover`,
  `focus`, `press`, `type` (with `into`), `wait` and `hold`. `click`, `hover`,
  `focus` and `into` take a target id or selector; `press` takes a key;
  `wait` takes milliseconds. `{ "hold": true }` placed before a click keeps a
  short-lived result on screen for the capture, by holding the app's timers
  as in §1.4; `{ "hold": false }` lets them run again.
- A `markdown` item with `src` embeds a section of a doc, so the text has one
  source. Heading slugs are lowercase with punctuation dropped and spaces as
  `-`.

A doc is plain Markdown. `![caption](stavy:page/state)` embeds a state's
snapshot as a card, and `[text](stavy:page/state)` links to the player at
that state. The board schema is `spec/stavy-board.schema.json`;
`npm run stavy:validate` checks boards and docs against it and against the
manifest's ids. Boards and docs are meant to be composed by the agent through
the skill and refined by people in the viewer, which edits them in place on
the dev server (§3b).

### 1.7b Copy catalog (optional)

```jsonc
"strings": "/strings.json"     // a URL the prototype serves: { "<locale>": { "<key>": "text" } }
```

`strings` is a **URL the prototype serves**, not a repo file path — the
viewer fetches it at runtime like anything else at the prototype's origin.
Whether the prototype's own code routes copy through a keyed catalog at all
is up to the prototype; Stavy only needs somewhere to fetch it from if one
exists. When one does, a `locale` dimension can switch it and a copy-review
document can be generated from it (`scripts/strings.mjs`, if the workspace
keeps a local source file the served JSON is built from).

### 1.8 Viewer defaults

```jsonc
"viewer": {
  "toolbar": "bar-bottom",    // default: docked bar (prototype viewport shrinks, nothing is covered): bar-bottom | bar-top
                               // floating pill: bottom | top | bottom-left | bottom-right | top-left | top-right
  "base": "/stavy",           // path prefix the viewer is served under. Default: derived from the viewer's own location.
  "app": "/",                 // where the prototype is served (origin or path prefix). Default: the viewer's origin at the parent of `base`.
  "targetAttrs": ["data-proto", "data-testid"],  // attributes a bare target id is looked up in, in order
  "viewport": { "width": 1920, "height": 1080, "dpr": 1 }  // the workspace page viewport (below)
}
```

Both `base` and `app` are normally left to their defaults — the viewer
derives them from wherever it was opened, so the same build works at the
root, under a sub-path, or on GitHub Pages. Set `app` explicitly only when the
prototype is genuinely served from somewhere other than the viewer's parent
path (a different origin during local dev, say).

**`viewer.viewport` — the workspace page viewport.** The size every
`kind: "page"` state is rendered and captured at: `scripts/scan.mjs` launches
the browser at this size before screenshotting, and the canvas assumes it for
every card that doesn't declare its own `frame`. Default when the key is
absent: `1920 × 1080` at `dpr: 1`. `pages[].frame` (§1.3) still overrides this
per page — the usual reason is a `kind: "component"` page rendered by its own
harness route, smaller than a full screen. `dpr` (optional, default 1) is the
device scale factor the scan captures at; it does not change `width`/`height`,
only the pixel density of the resulting image. Changing `viewport` without
re-running `npm run stavy:scan` leaves the canvas showing the old capture scaled to
fit — `npm run stavy:validate` warns when a snapshot's captured size no longer
matches the page's current viewport (§3b).

**`viewer.stateSwitch` — how the player changes state.** `"reload"` (default)
loads each requested state as a fresh document behind the shown frame and swaps
when it has settled: always correct, even for prototypes that read their state
once at boot. `"push"` pushes the new URL into the live frame's history and
dispatches `popstate` — no reload, no swap, near-instant. Choose `"push"` only
when the app's router re-reads every dimension from the URL on `popstate`; any
boot-only state needs `"reload"`. The first load and cross-origin frames always
reload.

**`viewer.inspect` — describing the design system to the inspector.** The
inspector reads the frame's live CSSOM, so a value's token comes out of the
cascade and its `var()` chain rather than from any knowledge of a particular
kit. What it cannot work out on its own is which custom properties *count* as
that kit's tokens, what its components are called, and what its type scale is.
That is all data:

```jsonc
"viewer": {
  "inspect": {
    // Component libraries: how to recognise one, and how to name a component
    // that is an anonymous `forwardRef` wrapper (capture group 1 is the name).
    "kits": [{ "name": "Acme", "componentPrefix": "Ac", "classPattern": "^(Ac[A-Z]\\w*)-module_" }],
    "tokenPattern": "^--acme-",        // where a var() chain stops: this is a design token
    "privateTokenPattern": "^--acme-_", // …and this is a private primitive, never shown as a token
    "spacingTokenPattern": "^--acme-spacing-",  // optional; defaults to tokenPattern
    "typeScale": [{ "name": "body", "family": "Inter", "size": 14, "weight": 400, "lineHeight": 1.5 }],
    "componentAttrs": ["data-slot"],
    "module": "/stavy-inspect.js"      // optional escape hatch, see below
  }
}
```

Regex fields are strings, compiled once; an invalid one is warned about and
ignored. `lineHeight` is a ratio (1.5) or px (21).

Detection is per frame document and runs at inspect time, so a workspace whose
pages come from more than one app gets the right answer per page. A document
that declares a `tokenPattern` token on its root uses that configuration; one
that declares the utility-class convention's semantic properties uses the
built-in preset for those; anything else falls through to the generic path,
which still reports computed values with the `var()` chain behind them. So
`viewer.inspect` is genuinely optional — it makes the answers better, it is not
what makes them exist.

**`viewer.inspect.tweak` — what the tweak panel offers.** In the player, a
pinned element can have spacing, alignment or a component variant changed
live; Apply writes the one literal where the element was written, with no
agent (dev server only), and anything it can't write safely becomes a comment
flagged `changeRequest: true` (with `change: { edit, element, source? }`):

```jsonc
"tweak": {
  "groups": [{ "id": "gap", "label": "Gap", "classes": ["gap-1", "gap-2", "gap-4"] }],  // mutually exclusive, exact class names
  "variants": [{ "component": "AcButton", "prop": "variant", "options": ["primary", "secondary", "ghost"] }],
  "sharedPaths": ["src/kit/"]   // never written to; becomes a change request
}
```

Without `groups` the panel offers Tailwind's spacing and alignment classes;
`groups: []` turns class tweaks off. The spacing scale and the variants are
always the workspace's own. Writes go through `POST /__stavy/tweak` and only
change a plain string (`className="…"`, `variant="ghost"`) inside a `.tsx` /
`.jsx` file in the project, found by the file and line the dev build records
for every element (`scripts/lib/source-map.mjs`). See
`docs/INSPECT-ADAPTERS.md` §10.

`module` is the escape hatch for what data cannot say: a same-origin ES module
the viewer `import()`s at startup, default-exporting `{ framework?,
designSystem? }` partials that are merged over the built-in adapter. The viewer
is a static build, so a runtime import is the only plug there is. See
`docs/INSPECT-ADAPTERS.md` for both recipes, with a worked example.

### 1.9 Prototypes (informational slices)

A **prototype** names a subset of the workspace — purely informational, for
handoff docs and for telling a colleague "look at just this part":

```jsonc
{
  "id": "approval-flow",
  "label": "Approval flow demo",
  "pages": ["dashboard", "expenses", "expense-detail"],
  "scenarios": ["manager-approves", "finance-reimburses"]
}
```

There is no build-time slicing tool — the viewer is a static overlay,
not a bundler plugin, and it has nothing to exclude from a build. A
`prototypes[]` entry is a labeled subset a validator can check for dangling
ids and a viewer or handoff sheet can filter by; it does not affect what
ships. `prototypes[]` is optional.

---

## 2. The binding contract

The manifest is inert without a running prototype the viewer can point a
frame at. The contract is deliberately small:

### 2.1 The URL contract

Every page's `url` is a path template with `{dim}` placeholders:

```
"/expenses/exp-2101?role={role}&lifecycle={lifecycle}"
```

A state's `url` (§1.3a) is used as written. For a page with dimensions,
every dimension it declares in `dimensions` must appear as a
`{placeholder}` somewhere in `url` — in the path or the query string, your
choice. `npm run stavy:validate` checks this both ways: every placeholder must be a
declared dimension, and every declared dimension must appear as a
placeholder. The prototype reads the values however it likes — search
params, path segments, both — and renders that state. Stavy dictates nothing
about the app's router, store, UI kit, or URL scheme; the demo prototype in
this repo reads dimensions out of `useSearchParams()` at the route level
(`src/demo/app/dims.ts`), but that is one implementation choice among many.

The viewer resolves a page + dimension assignment to the prototype's actual
URL by filling the template (`appUrl()` in `src/stavy/manifest.ts`) and, for
the reverse direction — recognising what state the prototype is *currently*
showing, e.g. after in-frame navigation — matches the frame's URL back
against every page's template (`matchAppUrl()`). A URL that matches no
template is drift: state the manifest doesn't know about (§3, player).

A relative `url` (starting with `/`) is resolved against `viewer.app`
(§1.8); an absolute one (`https://…`) is used as-is, e.g. for a page served
from a different origin.

The contract runs both ways, which is what keeps dimension counts honest: an
app parameter that is not a declared dimension simply stays out of the `url`
template and keeps its app-side default. For data-heavy pages, bundle the
seeds behind one named scene instead of promoting each of them to an axis —
`?scene=empty-org` rather than `?users=0&teams=0&invites=0` — so the page
declares the two or three axes a reviewer actually compares (see the skill's
"Dataset as a dimension").

### 2.2 Targets

Scenario steps, annotations, notes, and comments all point at a **target**:
either a bare id, looked up in `viewer.targetAttrs` in order (default
`data-proto`, then `data-testid`), or any CSS selector, used verbatim.

```html
<button data-proto="ApproveButton">Approve</button>
```

If the prototype's kit already stamps stable ids at the DOM elements that
matter — `data-testid`, a design system's own instance attribute — point
`viewer.targetAttrs` at it and add nothing. Only where no such id exists does
adding one become the prototype's job, and it is additive: one attribute at
the usage site, never a restructuring of the component.

Target existence and location are checked dynamically, not by reading source:
`scripts/scan.mjs` visits every state that references a target in a real
browser and asserts it's there (§3b). There is no textual/grep-based target
resolution — the scan is the check.

### 2.3 Same-origin & the frame

The viewer is a static page served *next to* the prototype, same origin:

```
https://host/            → the prototype
https://host/stavy/      → the viewer
https://host/stavy.json  → the manifest
https://host/snapshots/  → WebP + index.json, written by scripts/scan.mjs
```

The scan writes snapshots to `.stavy/snapshots` by default, outside `public/`.
They are a gitignored cache, not source. In dev the plugin (§3b) serves them
at `/snapshots/`; a published build (`stavy:publish`, §3b) carries its own
copy there. Keeping them out of `public/` means a normal `vite build` never
copies them into `dist/`, which matters most for repos that commit `dist/`.

The prototype renders inside a same-origin `<iframe>` that the viewer never
imports — `src/stavy/frame.ts` is the entire surface this requires: reading
the frame's document, measuring element rects against the frame's CSS scale,
and following its URL. Same-origin is the *one* requirement, and it is what
lets the viewer inspect, run tours, place pins and anchor comments into the
frame's live DOM without a single line of code in the prototype. Off
same-origin (a different host, a production deployment behind auth), those
features degrade; snapshots (pre-rendered by the scan) keep working
regardless, since they don't need the live frame at all.

A canvas card is a static preview by decision (§3): it shows the state's
snapshot, and only mounts a real frame — with a shield swallowing every
pointer event — while the inspector is hovering it or in Live mode near the
viewport, purely so those features can reach real DOM. Clicking a card always
opens the player, never navigates the card's own frame.

### 2.4 Organisms via harness routes or stories

A page with `kind: "component"` is an organism reviewed on its own. Its `url`
points at wherever the prototype renders that organism alone:

- A **harness route** the prototype adds — one additive route that renders
  the organism with the app's real providers and no page shell (e.g.
  `/components/approval-actions?role={role}&lifecycle={lifecycle}`). This is
  a new route, not a repurposed page; it never strips an existing page down
  to one component.
- An existing **Storybook or Ladle story** iframe URL, if the team already
  has one — same `{dim}` placeholder contract, pointed at the story's own
  query params.

Either way the organism gets a `frame: { width, height }` sized to it, and
the same dimensions/instances/annotations contract as a page.

### 2.5 The viewer is not built from the host kit

The viewer's own chrome (toolbars, tour cards, inspector, canvas panels) is a
separate product with its own tokens; it is **not** required — or
recommended — to be restyled in the host product's UI kit. Because the
prototype now renders in its own iframe document, the chrome and the
prototype don't even share a DOM: there is no CSS reset to fight, no
z-index war, no risk of the host's global styles leaking into the viewer or
vice versa. The reference viewer ships as a self-contained static build
(`dist-viewer/`, relative asset paths) — adopting it means dropping that
folder into the host's `public/` and implementing §2.1–§2.2. Re-theming the
chrome is optional polish, not part of conformance.

---

## 3. Viewer expectations

A conforming viewer SHOULD provide:

- **Canvas as map, not playground.** A pan/zoom overview showing every page's
  `instances`, grouped by page, plus scenario lanes (every scenario *step* is
  a card too). A card shows the state's pre-rendered snapshot (§3b) and
  clicking it opens the player — the canvas never runs the prototype for its
  own sake. A real frame mounts under a card only when it earns its cost:
  while the inspector is hovering that card, or in an explicit "Live" mode
  for cards near the viewport (useful before the first scan, when no
  snapshots exist yet) — and even then a shield swallows every pointer event,
  so a flow step can never navigate itself away. Off-screen and far-zoomed
  cards render as their snapshot or a label placeholder; nothing needs to be
  mounted for the overview to be legible, which is what makes the canvas
  scale to an enterprise-sized workspace.
- **Overview first, every state one step away.** By default the canvas
  shows one card per page (its first pinned state, the same one the site map
  uses) with an "N states" control on it; scenario lanes fold to their title,
  chips and first/last step; boards fold to chips. Opening a page shows all
  its states plus its anatomy and figures. What is open is URL state:
  `x=<page>,<page>` (pages), `fl=<scenario>,…` (lanes), `bx=<board>,…`
  (boards), `states=all` (everything; the reference viewer binds it to A).
  Anything that targets a folded state opens its page first: a jump from the
  table of contents to a figure, `at=<page>?<dims>` (a deep link to one
  state, dims may be partial), and an opened comment on a card. A page with
  map-layer notes anchored to it stays open, and edit mode shows everything,
  so notes always sit against the layout they were placed on. Folded pages
  pack as same-size tiles in a grid aimed at a roughly 16:10 overview; open
  pages break the grid. Order is kept within and across sections.
- **The player**: one same-origin `<iframe>` of the real prototype filling the
  viewport, with the viewer chrome floating over it
  (`/stavy/?p=<page>&d_<dim>=…`). The prototype is fully interactive here — it
  *is* the app. Switching a dimension in the chrome rewrites the frame's URL
  (§2.1). In-frame navigation the prototype does on its own (clicking a link,
  submitting a form) is watched: if the frame's new URL matches a registered
  page + dims (`matchAppUrl`), the viewer URL updates to follow it; if it
  matches nothing, the viewer shows the state as **drift** — an "off the map"
  chip — with a reset back to the page the player opened. Tours, annotation
  pins, comments and the inspector all reach into the frame because it's
  same-origin, with zero code required in the prototype. Keyboard events
  typed into the frame are bridged back to the host window so hotkeys
  (N/I/W/Esc, tour arrows) keep working even when the frame has focus.
  **Wireframe mode** injects a stylesheet into the frame document (grayscale,
  flattened shapes, sketch type) rather than touching the prototype's code.
- **Workspace dimensions**: axes declared `scope: "workspace"` (§1.1) are
  chosen in the chrome, not in the page switcher, and the choice survives
  every navigation (it lives in the URL like all viewer state, so a link
  still reproduces exactly what the sender saw). The canvas hides pages and
  scenarios that are out of scope and says how many, and a page reached by a
  direct link into a value it does not support is marked rather than
  silently re-dimensioned.
- **Dimension switcher**: flip any page-scoped dimension of the open page at
  runtime — it rewrites the frame's URL (§2.1), nothing more. Most pages carry
  one or two axes and many carry none; where a page does carry a handful the
  switcher MUST degrade to a panel rather than overflow (reference: inline
  pills up to 3 axes, then a panel with segmented controls and a "changed
  from default" count).
- **Site map**: an overview area showing every page as one node — a snapshot
  thumbnail, its label, its section — with arrows derived from the scenarios
  (consecutive steps on different pages; one arrow however many scenarios
  walk it, naming them on hover). Clicking a node fits that page's area. It
  answers the question a wall of variants cannot: how do these screens fit
  together. Pages no scenario reaches are shown unconnected rather than
  hidden — a couple of stand-alone screens is a legitimate workspace. Nodes
  are static images: the map must not run the prototype.
- **Sections**: page areas cluster by `pages[].group` under a quiet heading,
  groups in first-appearance order, ungrouped pages last.
- **Coverage matrix**: when two or more dimensions actually differ across a
  page's pinned instances, its cards are laid out on the two most-varying
  ones with row/column headers, and declared-but-unpinned cells show as empty
  placeholders (still openable). With one varying dimension the cards are a
  plain row labelled with that axis; with none they are simply cards. A card
  MUST NOT be labelled with a dimension the page does not vary — a chip that
  reads the same on every card is noise on all of them. Headers and group
  titles stay legible when zoomed out (rendered at constant screen size).
- **Anatomy as design annotation, scan-backed**: a page's `annotations`
  double as its anatomy — the canvas shows one instance with the annotated
  regions numbered and a legend of *what each part does*. The boxes come from
  the snapshot index (`scripts/scan.mjs` measures every referenced target as
  a fraction of the frame, §3b), so drawing anatomy, pins, and pointing-note
  leader lines on the canvas costs nothing at view time — no live DOM is
  read. (Which components implement a part is the inspector's job, reached
  by opening the player.)
- **Figures next to the screen they explain**: a board anchored to a page
  (`boards[].page`, §1.7) renders inside that page's area, after the cards
  and the anatomy, and an image figure's `callouts` are drawn in the same
  numbered-callout-plus-legend language as the anatomy — one composition, not
  a second visual vocabulary. A figure of a page hidden by a workspace axis
  is hidden with it, and the table of contents lists it under its page rather
  than under Boards.
- **Table of contents**: the canvas grows; a viewer SHOULD offer a jump list
  of scenarios, pages and components.
- **Tour player**: play scenarios as overlay-guided walkthroughs inside the
  player's frame; clicking the highlighted element advances the tour.
- **Annotations**: pins from `pages[].annotations`, shown both in the player
  (measured live against the frame) and over canvas thumbnails (measured from
  the snapshot index), with modes on a page — hidden, numbers with the note
  on hover, all notes open (review/print).
- **Distinct chrome**: viewer UI must be visually separate from the prototype
  (the reference viewer uses floating dark chrome) so tool and product are
  never confused in a demo.
- **Inspector**: dev mode, on the player and on every card while hovered —
  map thumbnails, board items (a crop shows the live frame placed on the
  crop, with the item's `do` replayed best-effort) and states embedded in
  docs. Works entirely through the frame (§2.3): for the focused element
  it answers *which component is this, with which props* (read from the
  frame's fiber tree — needs `esbuild.keepNames` or equivalent in production
  builds so component names survive minification), *which classes/tokens
  produce what I see* (the element's classes, grouped, copyable; type named
  against the design system's own scale where one is declared), and *where
  does this value come from* (the winning declaration in the frame's CSSOM,
  followed through its `var()` chain to the design token, and the class on
  this element or the ancestor it inherits from where the kit encodes tokens
  in class names). Plus the target's identity, DOM attributes, the resolved
  prototype URL of the exact state, and — in dev — links to the manifest and
  template source. Any level from the exact element outward through every
  semantic ancestor is selectable.
- **The inspector is adapter-shaped, in two halves.** A *framework* half turns
  a DOM node into components with props (the reference viewer ships React); a
  *design system* half turns a computed value into the token, class or scale
  entry behind it. Neither half may hardcode a particular design system: what
  a viewer knows about one comes from `viewer.inspect` (§1.8) — data, no code
  — with `viewer.inspect.module` as the escape hatch, and detection per frame
  document so apps on different stacks coexist in one workspace. A viewer
  SHOULD name a component that has no name of its own: a library whose
  components are anonymous `forwardRef` wrappers still stamps a class on each
  component's root node, and the fiber that *introduced* that class into the
  tree (rather than merely passing it down) is the component. A viewer SHOULD
  hide a design system's own internal components behind a toggle and select
  the innermost user-facing one by default. A viewer MUST NOT report a name it
  guessed from a value — an 8px padding is not evidence of any particular
  utility class — and MUST read computed style and CSSOM through the frame's
  own window.
- **Comments** (optional, viewer-level, never in the manifest): conversation
  anywhere the viewer shows something, visually distinct from annotations,
  threadable and resolvable. In the player a comment is anchored to `page +
  dims` and the exact element: the nearest target id (and which occurrence),
  the child path from it, a text snippet and the element's box as fractions
  of the document, re-located in that order; position in % of the element.
  On a board or the map: `board + item?` (position in % of the item) or a
  board point. On a doc: `doc + heading? + quote`. A reference viewer SHOULD
  work without a server: local storage plus a shareable payload (URL hash)
  and a Markdown export; other backends plug in through
  `viewer.comments.adapter` (docs/COMMENTS.md).
- **Tooltips and shortcuts**: every mode toggle has a tooltip that names its
  key; a "?" sheet lists them. Single-letter keys are ignored while typing.
- **Deep links**: every page × dimension assignment has a URL
  (`/stavy/?p=<pageId>&d_<dim>=<value>&...`), so any state is shareable.
  Viewer modes are URL state too (`w=1` wireframe, `i=1` inspect,
  `cm=0` comments hidden on the page, `tour=<id>&ts=<n>`), and the canvas persists its viewport (`v=x,y,zoom`)
  and flags (`notes=1`, `w=1`, `live=1`, `map=0`, and what is open:
  `x`, `fl`, `bx`, `states=all`) — a link reproduces exactly
  what the sender saw.
- **Honesty + hide UI**: the chrome carries a "Mock only — not a real
  product" label and a shortcut (⌘\ / Ctrl+\) that hides all viewer UI for
  clean demos and screenshots.
- **Canvas zoom range** must reach far enough to read details inside
  thumbnails (the reference viewer allows 5%–1200%), and the canvas must stay
  legible from orbit: content is organised into **named areas** (the site
  map, scenarios, boards, and one per page/component) whose titles render at
  constant screen size, so the overview reads as a map rather than a scroll.
- **Headless mode**: `?ui=0` starts with all viewer chrome hidden, for
  snapshots, embeds, and screenshots in CI.
- **Authoring in dev** (optional): a dev server MAY expose an endpoint that
  writes a design annotation into the manifest from the viewer (reference:
  `POST /__stavy/annotation`), so designers annotate without prompting an
  agent; the manifest stays the source of truth.

## 3b. Tooling expectations

A workspace SHOULD ship:

- **`scan`** (`scripts/scan.mjs`, `npm run stavy:scan`) — the contract check and
  the snapshots, one Playwright pass against a running dev/preview server.
  Visits every state that matters (pinned instances ∪ scenario step states ∪
  note anchors), asserts every referenced target exists at that state, scrolls
  the state's first required target into view first if it's outside the
  viewport (so a target below the fold still shows as selected in the
  thumbnail), measures each found target's box as a fraction of the frame,
  and screenshots the state at the page viewport (`viewer.viewport`, §1.8; a
  page's own `frame` wins; `--width`/`--height`/`--dpr` override the manifest).
  Writes `<out>/index.json` (instanceKey → `{ file, width, height,
  dpr, targets, missing, scrolled }`) and one WebP per state, where `<out>` is
  `.stavy/snapshots` by default. The scan is **incremental**: it captures only
  new or missing states unless told otherwise. `--keys a,b` captures exactly
  those (a page id, or `page/state` with its crops), and `--all` re-captures
  everything. Board items with `crop`, `do` or `viewport` are captured too.
  Exits 1 when a state fails to load — that is the contract breaking, made
  visible in CI. A missing target is reported by name and listed by validate;
  it does not stop the capture.
- **`validate`** (`scripts/validate.mjs`, `npm run stavy:validate`) — static
  checks only, never reads the prototype's source: manifest shape against
  `spec/stavy.schema.json`, cross-references (templates, scenario pages,
  note targets), the URL contract (§2.1, every declared
  dimension is a placeholder and vice versa), and the last scan's `missing`
  targets. It also warns when a snapshot's captured `width`/`height` no longer
  matches the page's current viewport (the `viewport` knob or a page's `frame`
  changed since the last scan) — a real mismatch, not a failure: the canvas
  still shows the old capture scaled to fit. Also prints a coverage summary
  (`--coverage`).
- **The dev plugin** (`scripts/stavy/vite-plugin.mjs`) — a Vite plugin that
  applies to the dev server only and has no effect on `vite build`:
  `stavy({ root: "public", snapshots: ".stavy/snapshots" })`. It serves
  `stavy-content/` for editing (boards, docs, notes, comments, screen and
  state titles on the map, links on Home are written back to files in the
  repo), serves the snapshots folder at `/snapshots/`, runs the scan on demand
  from the viewer (a card's refresh button), and injects the one-line `<head>`
  hook that lets a freshly loaded state be held from its first timer (§1.4).
  Without it the viewer is read-only; the viewer and scan work either way.
  **Auto-refresh:** when the app's source changes (not Stavy's content,
  snapshots, manifest, tests or docs), it records `sourceChangedAt` (in
  `/__stavy/health`); a state whose capture predates it is out of date. After
  a quiet `debounceMs` (default 2000) it re-captures only the out-of-date
  cards the viewer reports on screen (`POST /__stavy/visible`, repeated every
  few seconds while the tab is shown and not at all when it is hidden). A card
  that scrolls into view later is captured when the next report names it. If
  no report arrived in the last ~10 s nobody is looking and nothing is
  captured. Captures run one job at a time in a single long-lived worker
  process (`capture-worker.mjs`, one Chromium, same capture code as `scan.mjs`)
  that quits with the dev server or after ~5 idle minutes and restarts on
  demand; a newer request coalesces with a waiting one. The worker writes
  `index.json` after each capture (merged into a fresh read, replaced
  atomically), so cards update one by one; an identical re-capture keeps its
  file and `at`, and `checkedAt` records the look. While a refresh is pending,
  a card captured before the change shows a small "updating" mark. A scan
  asked for (`POST /__stavy/scan`, a card's refresh button) always runs.
  `autoRefresh: { scope: "all" }` also refreshes every other captured state in
  small background chunks while a viewer is open; `autoRefresh: false` turns
  it off; without Playwright + Chromium it turns itself off with one log line.
  **Small diffs:** writes keep files reviewable. Boards and `map.json` are
  written in one fixed layout (`scripts/lib/format.mjs`: board keys one per
  line, items expanded one key per line, arrows and a section's items one per
  line; `stavy:format` applies it), and an edit to a `stavy.json` text field
  changes only that value's bytes, inserting a new key in its object's own
  style.
- **`publish`** (`scripts/publish.mjs`, `npm run stavy:publish`) — a static
  build that carries its own snapshots. Snapshots are not in git, so a
  deployable build has to make them: it builds the app, serves the build on a
  local port, captures every state against it, and writes the snapshots into
  the build output. The result is plain static files (the prototype, the
  viewer, `stavy.json`, `stavy-content/`, `snapshots/`) for any static host.
  The published viewer is read-only; reviewers' comments stay in their browser
  and travel as a link or a Markdown file the designer imports (docs/COMMENTS.md).
- **`migrate`** (`scripts/migrate.mjs`, `npm run stavy:migrate`) — optional.
  Turns a 0.2 workspace's boards and notes into a board file in
  `stavy-content/`.
- More generators follow from the manifest alone: a **changelog**
  between two manifest versions (`changelog.mjs`), **handoff sheets** per
  page (`handoff.mjs`), and **acceptance-test skeletons** from scenarios
  (`gen-tests.mjs`, `npm run stavy:tests` → Playwright, each step opening the page's real `url` and
  asserting the target).

## 4. Conformance levels

- **Level 0 — manifest + urls + snapshots.** The workspace has an accurate
  `stavy.json` with a `url` for every page, and `npm run stavy:scan` runs clean
  enough to produce snapshots (targets may still be missing — that's Level
  1). Even without a viewer running, this is useful: machine-readable context
  for AI agents, and a coverage map from the snapshots alone.
- **Level 1 — url state for every declared dimension, targets, scan green.**
  Every page's `url` reaches every dimension it declares (§2.1); every
  referenced target exists and is found by the scan; `npm run stavy:scan` and
  `npm run stavy:validate` both exit 0. The canvas, player, tours, and inspector
  all work.
- **Level 2 — organisms via harness routes or stories.** Bespoke components
  are registered with `kind: "component"` and reviewable on their own,
  through an additive harness route or an existing story, never by stripping
  a page down.

## 5. Non-goals

- **Stavy never renders the prototype.** No page modules, no render hook, no
  bundler plugin on the prototype's side. If the viewer needs to import
  something from the prototype to work, that's a bug in the viewer, not a
  missing hook to add.
- **Stavy never dictates the prototype's architecture.** No required router,
  store, UI kit, or URL scheme. The only requirement is that some URL renders
  a given dimension assignment — how is entirely the prototype's business.
- Not a component library or design system — components come from the host
  kit.
- Not a data-mocking framework — fixtures are the prototype's business.
- Not production routing/state — prototypes are throwaway by design; the
  manifest is the durable artifact.

---

## Changes from v0.1

v0.1 had the viewer *render* the prototype: page modules exporting
`Page({ dims, nav, portalContainer })`, mounted inside canvas cards and the
page view by a viewer that imported the prototype's code. Adoption failed in
practice — making an existing prototype fit that contract meant gutting it:
stripping app shells, routers, and providers down to what the viewer's mount
point could host, producing half-functioning screens and leaking modals.

v0.2 makes the viewer an overlay instead. It is a static page served next to
the prototype, same origin, that loads the prototype's own URLs into a frame
and never imports its code. Concretely, this removes:

- Page modules, the `module` field, `nav`, `portalContainer`.
- **Overlay containment** as a viewer concern — a modal that portals to
  `document.body` now portals to the *iframe's* body, which the frame already
  clips and scales correctly. No container prop to thread, no escape-hatch
  cheat sheet per UI kit.
- The **State** rules (no module-level stores, no routers, no import-time
  side effects, fixtures-not-fetch) — they existed only because the viewer
  mounted many instances of the same module in one document. The prototype is
  now a real, independently-running app; it can have exactly the singletons,
  routers, and stores a real app has. (Deterministic fixtures — fixed clock,
  seeded ids, no network — remain good practice for scannable, diffable
  states, but they're no longer a document-sharing hazard.)
- The Vite slice plugin and `PROTO=<id>` sliced builds. `prototypes[]`
  survives as an informational grouping only (§1.9).
- `templates[]` as *code* — a template id no longer selects a render path;
  it's an optional label (§1.2).
- `prebuilt/stavy.css`, the containment-diagnostics warnings, and
  `snapshot.mjs` (replaced by `scan.mjs`, which now also checks targets
  instead of only screenshotting).

And it adds: the `url` field (§2.1) as the entire binding contract, the
player as a first-class mode distinct from the canvas, drift detection for
in-frame navigation, and a scan step that is simultaneously the contract
check and the source of the canvas's pins/anatomy/snapshots.

Later in v0.2, after the first outside adopters reported manifests where every
app parameter had become a dimension and every card wore a row of values that
never changed:

- `pages[].dimensions` is **optional** (§1.3), alongside `instances`. A page
  with no axes is a first-class page: one screen, one card. Validators may no
  longer warn about either.
- `pages[].group` (§1.3): free-text sections, so a workspace can be organised
  the way a design file is.
- A card is labelled with what varies, and the coverage matrix appears only
  when two or more dimensions actually vary (§3).
- The **site map** area (§3), with arrows derived from the scenarios.
- Scenarios must run **end to end** (§1.4), with a validator warning for the
  walkthrough that never leaves one page.
- **Figures** (§1.7): `boards[].page` anchors a board inside a page's area,
  and an image board may carry its own numbered `callouts` — the way a design
  file pastes a menu crop next to the screen it opens from.

## Changes in v0.3 (alpha)

v0.3 narrows the core to what a team uses to explain an app: screens, their
named states, flows, and authored boards and docs.

- **Named states** (§1.3a): `pages[].states`, one `?scene=` param as the
  recommended shape, `layout: "matrix"` only on request. Dimensions and
  instances remain supported but secondary (§1.1, §1.3).
- **Boards and docs** in `stavy-content/` (§1.7a): free-form boards with
  screens, crops, `do` captures, flows, Markdown, notes, sections, images,
  Mermaid and arrows; Markdown docs with `stavy:` embeds; a changelog and a
  decision log.
- **Flow steps** gain `state`, `via` and `hold` (§1.4).
- **Dev plugin, editing and on-demand scans** (§3b).
- **Snapshots are a gitignored cache** in `.stavy/snapshots`, WebP, incremental,
  outside `public/` (§2.3, §3b). `stavy:publish` makes a static build with
  its own snapshots.
- Commands are named `stavy:validate`, `stavy:scan`, `stavy:migrate`,
  `stavy:publish`, `stavy:tests` and `stavy:update`.
