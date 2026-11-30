# Stavy — every state of your product, on one canvas

**An open standard for AI-assisted prototyping.** Stavy is a viewer of
existing things, not a way to build them: it reads a manifest and overlays a
zoomable canvas, a real interactive player, guided tours, and dev-mode
inspection *on top of* your prototype — without ever rendering it, importing
its code, or telling it how to be built.

Code prototypes beat static design mocks at interactivity, but they lose the
thing Figma had: the bird's-eye view. Nobody knows where to click, which
scenarios and states are covered, and reviewing means running the whole app
and clicking around to find a state. Stavy fixes that with one manifest file
and a static viewer that lives next to your app:

```
https://your-app/            → the prototype, unchanged
https://your-app/stavy/      → the viewer
https://your-app/stavy.json  → the manifest
```

## Three lines to try it on something you already have

```bash
# Run this in the folder that holds your repo, not inside the repo: the download must not land in it.
V=v0.5.0   # the release you are installing: its tag from the Releases page, not "latest"
curl -fLO https://github.com/klarasch/stavy/releases/download/$V/stavy.tgz
curl -fLO https://github.com/klarasch/stavy/releases/download/$V/stavy.tgz.sha256
shasum -a 256 -c stavy.tgz.sha256        # must print: stavy.tgz: OK
mkdir stavy-x && tar -xzf stavy.tgz -C stavy-x --no-same-owner   # → stavy-x/stavy, no npm install
node stavy-x/stavy/scripts/init.mjs my-prototype-repo
# register a page's URL in public/stavy.json, run its dev server, open http://localhost:5173/stavy/
```

**Testing a nightly?** A nightly is the newest unreleased build: not a release, replaced every night, for trying
a change before it ships. Use the same lines with `V=nightly`. `shasum -a 256 -c` still checks the download
against the `.sha256` next to it, and you still compare that hash with the one in the nightly's release notes on
the Releases page. Don't use a nightly for real work.

`init` drops the prebuilt viewer, a self-contained static folder, into
`public/stavy/`. Run it again to update. Before using a download at work, read
[“Safe use at work”](docs/ADOPTION.md#safe-use-at-work). No bundler plugin, no imports, no required router or UI kit
— see [`docs/ADOPTION.md`](docs/ADOPTION.md) for the full walkthrough and
[`docs/MONDAY.md`](docs/MONDAY.md) for a half-day trial plan.

## What it does

- **Canvas = map, not playground.** Every pinned page variant shows as a
  pre-rendered snapshot, clustered by section and by scenario, with a site
  map over the top. Clicking a card opens the **player** — the canvas itself
  never runs your app.
- **Player = the real thing.** One same-origin frame of your actual
  prototype, fully interactive, with viewer chrome floating over it.
  Switching a dimension rewrites the frame's URL; navigating inside the app
  is followed if it lands on a registered state, or flagged as "off the map"
  if it doesn't.
- **The contract is a coverage check, not a rewrite.** A page is "in Stavy"
  when it has a `url` template with `{dim}` placeholders for the axes it
  varies by — nothing about your router, store, or components changes.
  `npm run scan` visits every registered state in a real browser, asserts
  every referenced target exists, and writes the canvas's snapshots; `npm
  run validate` checks the manifest statically (schema, cross-references, the
  URL contract) without touching your code at all.
- **Guided tours** — scenarios are executable step lists; the player runs
  them as spotlight walkthroughs inside the real frame. Clicking the
  highlighted element advances the tour.
- **Generic dimensions** — states, roles, lifecycle stages, process progress:
  all just named axes. Every page × dimension combination is addressable,
  linkable, and switchable live from the toolbar.
- **Annotations & pointing notes** — pins attached to target ids on the page
  and on canvas thumbnails (drawn from the scan's measurements — no live DOM
  needed to view them), plus sticky "pointing notes" on the canvas with
  leader lines to a screen or a part of one.
- **Everything is a URL** — dimensions, wireframe, annotations, inspect, tour
  step, and even the canvas viewport (`?v=x,y,zoom`) live in the link, so
  "look at this detail" is a paste, not a screen recording.
- **Chrome that stays out of the way** — a toolbar docked at the bottom (or floating),
  independent light/dark, a "Mock only — not a real product" label, and
  ⌘\ / Ctrl+\ to hide all viewer UI for clean demos. Because the prototype
  renders in its own frame document, the chrome shares no CSS with it —
  nothing to reset, nothing to fight.
- **Fidelity ladder** — pages declare `static` / `navigable` / `interactive`;
  the skill only climbs a rung when a scenario step needs it, and the canvas
  shows the rung so scope creep is visible.
- **Components & anatomy** — bespoke organisms (panels, widgets) registered
  through an additive harness route or an existing Storybook/Ladle story,
  with their own states; each page's annotations double as its anatomy —
  numbered callouts with *what each part does*, right next to the states.
- **Site map** — every screen as one node, arrows derived from your
  scenarios, laid out by section. It answers "how do these fit together"
  before you zoom into any of them; screens no scenario walks through are
  shown unconnected rather than hidden.
- **Areas and sections, not a noodle** — the canvas is organised into named
  areas (the site map, scenarios, one per page/component, boards) with titles
  that stay readable from orbit, clustered into sections by `group`, plus a
  table of contents to jump around.
- **Home** — the front page when `stavy-content/index.json` exists: what
  this is, links (PRD, tickets, Figma, repo), boards and docs as cards, what
  changed (`changelog.md`), decisions (`decisions.md`), and, in dev, recent
  commits. With the dev server, links and the titles, state labels and notes
  on the Map are editable in place (double-click).
- **Boards** — IA, flow and state diagrams (Mermaid), images, notes:
  supporting material next to the prototype, explicitly outside the contract.
- **Figures** — a board anchored to a page sits *inside* that page's area,
  after its anatomy: the cropped menu, hover state or old design you would
  paste next to a screen in a design file, with its own numbered callouts.
  For what never earns a URL of its own; anything a scenario points at is a
  real state instead.
- **Coverage matrix — only where there is coverage to show** — when two
  dimensions actually vary, the pinned variants are laid out on them with
  labels that stay legible when zoomed out and unpinned cells showing as
  gaps. A page with one axis is a plain row; a page with none is one card,
  which is a perfectly normal page. Cards are labelled with what varies, and
  nothing else.
- **Inspector for engineers** — on the player and on canvas thumbnails,
  reaching into the real frame: the React component and its props, the
  element's classes (copyable), type/spacing tokens, and *where each color
  comes from* (the class that sets it, the ancestor it inherits from, the
  token variable behind it).
- **Generated, not written** — changelog between manifest versions, a
  handoff sheet per page, and Playwright specs from scenarios.
- **Comments without a server** — leave comments on any element in the
  player, any item on a board or the map, or any passage of a doc; one panel
  lists them all. Share them as a link or a Slack-ready Markdown digest,
  unpack a colleague's link back in, or plug in your own backend
  ([`docs/COMMENTS.md`](docs/COMMENTS.md)). Separate from annotations by design.
- **Manifest schema** — `spec/stavy.schema.json` gives editor autocompletion
  and is enforced by `npm run validate`.
- **AI-native** — `stavy.json` doubles as machine-readable context: the
  bundled Claude skill (`skill/SKILL.md`) registers pages against a running
  prototype and keeps the manifest true while vibe-coding, following
  additive-only rules (`skill/RULES.md`) so it never rewrites your app to fit
  the contract.

## Three ways into this repo

This repo is the standard, its reference viewer, and a demo product exercising
both.

### (a) The standard

The manifest format and binding contract that any viewer implements — this
is what makes a Stavy workspace portable across frameworks, routers, and UI
kits.

- [`SPEC.md`](SPEC.md) — the spec itself: manifest format + binding contract
- [`spec/stavy.schema.json`](spec/stavy.schema.json) — the JSON Schema behind
  it, enforced by `npm run validate` and giving editors autocompletion

**Status:** v0.2, draft. Dimensions are deliberately generic — open an issue
with the axes your product needs before assuming the schema doesn't fit.

### (b) The reference viewer

`src/stavy/` — canvas, player, tours, annotations, inspector — builds as a
self-contained static bundle (`npm run build:viewer` → `dist-viewer/`) with
relative asset paths, so it drops into any prototype's `public/` folder
unchanged, whatever that prototype is written in.

```bash
node scripts/init.mjs ../that-repo
```

This builds the viewer and copies it to `<repo>/public/stavy/`, copies the
validator/scan scripts and schema into `<repo>/scripts/stavy/`, the skill
into `<repo>/.claude/skills/stavy/`, and `skill/RULES.md` to `<repo>/STAVY.md`
for your agent's CLAUDE.md/AGENTS.md to reference. Run it again to **update**:
files Stavy owns are replaced, files you edited are skipped and named, and
your own conventions live in a local layer the update composes in rather
than overwrites (`.stavy/SKILL.local.md`, `.stavy/RULES.local.md`). You then register a page
by writing its `url` (SPEC §2.1) and run the scan — no route to mount, no
binding-contract hooks to implement.

- [`docs/ADOPTION.md`](docs/ADOPTION.md) — the full hands-on guide: adopting
  on an existing prototype in an afternoon, making states URL-addressable
  without touching page code, CI, and comments without a server
- [`docs/MONDAY.md`](docs/MONDAY.md) — a half-day trial on a branch of an
  existing prototype, step by step
- [`docs/UPDATING.md`](docs/UPDATING.md) — taking updates: who owns which
  file, the local layer for your skill and rules, `--check` for CI
- [`scripts/init.mjs`](scripts/init.mjs) — the installer and updater above

### (c) The demo — Orbit

`src/demo/` is **Orbit**, an expenses & approvals app (employee / manager /
finance) built on `src/ui/`, a vendored shadcn/ui kit — used to exercise the
standard and the viewer end to end. Its routes read dimensions from the URL
at `src/demo/app/dims.ts` — a reference for what "the prototype's own URL
contract" looks like in practice, not code Stavy requires.

```bash
npm install
npm run dev          # Orbit at http://localhost:5173, the viewer at /stavy/
```

**First run:** pre-rendered canvas snapshots aren't committed to this repo.
Generate them with `npm run scan` (needs the dev server running, plus
Playwright's Chromium installed once via `npx playwright install chromium`).
Without them the canvas still works — cards fall back to live frames (Live
mode) or label placeholders instead of snapshots.

## This repo

| Path | What it is |
|---|---|
| `SPEC.md` | The standard (v0.2 draft): manifest format + binding contract |
| `stavy.json` | The manifest for the demo workspace (Orbit) |
| `skill/SKILL.md` | Claude skill that operates any Stavy workspace |
| `skill/RULES.md` | Additive-only rules for an existing prototype repo, copied to `STAVY.md` by `init` |
| `docs/ADOPTION.md` | Hands-on guide: adopting on an existing prototype, URL-addressable states, CI |
| `docs/MONDAY.md` | A half-day trial plan on a branch of an existing prototype |
| `docs/UPDATING.md` | Taking updates in an adopting repo: ownership, the local layer, the lock |
| `CHANGELOG.md` | What changed per release, written for adopters (`init` prints the new sections) |
| `scripts/release.mjs` | `npm run release` — packs `release/stavy.tgz` and self-tests it; CI runs it on a `v*` tag |
| `scripts/validate.mjs` | `npm run validate` — manifest ↔ schema/cross-ref validation, coverage summary |
| `scripts/scan.mjs` | `npm run scan` — the contract check (targets exist) + canvas snapshots, via Playwright |
| `scripts/changelog.mjs` | `npm run changelog [ref]` — Markdown diff of the manifest for PRs |
| `scripts/handoff.mjs` | `npm run handoff` — a handoff sheet per page/component |
| `scripts/gen-tests.mjs` | `npm run test:scenarios` — Playwright specs generated from scenarios |
| `scripts/strings.mjs` | `npm run strings` — copy review document (Markdown + CSV) from the catalog |
| `scripts/init.mjs` | `node scripts/init.mjs ../other-repo` — installs or updates the built viewer + skill in any repo (logic in `scripts/lib/install.mjs`) |
| `src/stavy/` | Reference viewer (canvas, player, tours, annotations, inspector) |
| `vite.viewer.config.ts` | Builds `src/stavy/` alone as the redistributable `dist-viewer/` |
| `src/demo/` | Demo product **Orbit** — expenses & approvals (employee / manager / finance) |
| `src/ui/` | Vendored shadcn/ui components (the "public UI kit" of the demo) |

## License

See [`LICENSE`](LICENSE).

## Status

v0.2 proof of concept. The spec is a draft — open an issue with your axes,
we made dimensions generic on purpose.
