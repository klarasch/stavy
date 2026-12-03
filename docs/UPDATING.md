# Updating Stavy in your repo

This page is for anyone running Stavy in a prototype repo. It's installed
into your repo as `docs/STAVY-UPDATING.md`, and it's replaced by every update.

The short version: **updates are a file copy, never a merge.** Stavy owns a
fixed set of files in your repo and replaces them whole. Everything else is
yours and an update never touches it. Anything you want to change about
Stavy goes in a file you own. The update won't let a change to one of
Stavy's files slip through unnoticed.

---

## 1. Who owns what

**Stavy owns these.** Every update replaces them, and they're listed with their
hashes in `.stavy/lock.json`:

```
public/stavy/                     the built viewer (or public/<dir>/ with --dir)
scripts/stavy/                    validate, scan, gen-tests, the schema
.claude/skills/stavy/SKILL.md     the agent skill (a short core), composed (§2)
.claude/skills/stavy/reference/   reference files the skill loads on demand (boards, docs, handover, fields)
STAVY.md                          the rules for agents, composed (§2)
docs/STAVY-SPEC.md                the spec
docs/STAVY-UPDATING.md            this page
```

**You own these.** `init` may create them once, then never touches them:

```
public/stavy.json                 your manifest (a starter is created if absent)
.stavy/SKILL.local.md             your skill's identity and standing orders
.stavy/RULES.local.md             your repo's own rules
a viewer.inspect.module file      your design system's inspect adapter
package.json                      the stavy:* scripts are added once, when absent
everything else in the repo
```

The skill is a short core plus reference files, loaded on demand: the agent
reads `reference/*.md` only when asked for a board, a doc, a handover or exact
field names. The reference files are replaced on every update; put your own
conventions in `.stavy/SKILL.local.md`.

`.stavy/lock.json` is written by `init`. Commit it with each update and don't edit it.

## 2. The local layer: changing what Stavy ships without editing it

Stavy's files are generic. They don't know your design system, your team, or
your conventions, and they shouldn't. The local layer is where those go.

### The skill: `.stavy/SKILL.local.md`

```markdown
---
name: acme-prototypes
description: Operate the Acme prototype workspace — register pages, write scenarios, …
---

- Pages are grouped by product area: billing, admin, onboarding.
- Every scenario starts from the dashboard.
- Our components come from the Acme kit; never restyle one inline.
- Every board leads with a markdown block linking the PRD and the ticket.
- Notes: yellow for open questions only; decisions go in stavy-content/decisions/ (npm run stavy:decide).
```

After editing either file, run `npm run stavy:update` to compose them into
the installed skill and `STAVY.md`. Agents know about this layer: tell yours
"from now on, …" and it records the convention here.

`init` composes the shipped skill from this file and Stavy's own `skill/SKILL.md`:

- **Frontmatter:** your fields replace Stavy's. `name` also names the
  folder, so the skill above is written to `.claude/skills/acme-prototypes/`.
  The old folder is removed. Keep each value on one line.
- **Body:** your standing orders go first, under "This workspace", followed by
  Stavy's generic instructions. When the two disagree, yours win.

Without this file you get Stavy's skill as it ships.

### The rules: `.stavy/RULES.local.md`

Plain Markdown, appended to `STAVY.md` under "Local rules (this repo)".
Stavy's rules still apply; yours add to them.

```markdown
- Snapshots are never committed here. The deploy repo builds with
  `npm run stavy:publish -- --skip-build --from-cache` and commits them there.
- Every scene pins "now" to 2026-01-15 09:00.
```

### The viewer

The built viewer is never edited. Everything a repo configures is in the
manifest:

- `viewer.*` in `stavy.json`: toolbar, target attributes, viewport, base path.
- `viewer.inspect` for your design system's names, tokens and type scale. For
  anything data can't say, add `viewer.inspect.module`, a file you own
  (`docs/INSPECT-ADAPTERS.md` in the Stavy repo).

### Decisions and the changelog: one file per entry (optional move)

New decisions and changelog entries are one small file each,
`stavy-content/decisions/<date>-<slug>.md` and `changelog/<date>-<slug>.md`
(`npm run stavy:decide` writes the first kind). Two branches that each add one
add two files, so they merge without a conflict. Your existing `decisions.md`
and `changelog.md` keep working: the viewer reads them after the entry files and
nothing rewrites them. You have to do nothing. To split them into per-entry
files, on a clean git tree:

```
npm run stavy:migrate -- --decisions --changelog           # dry run: lists the files it would create
npm run stavy:migrate -- --decisions --changelog --write   # writes them; the old files become *.md.migrated
```

The `*.migrated` copies are kept (delete them when you have looked) and are
left out of `stavy:publish`.

### When none of that is enough

If what you need can't be said in any of those places, that's a gap in Stavy.
Report it (or fix it in Stavy) instead of editing around it. A local patch
to the viewer or the scripts is the one thing an update can't carry for you.

## 3. Take an update

**From a release (recommended).** A release is one file with the viewer
prebuilt. It needs no `npm install`, no build and no git, so it works behind
a locked-down registry. From your repo:

```bash
cd ..                                    # download next to your repo, never inside it
V=v0.5.0   # the release you are installing: its tag from the Releases page, not "latest"
curl -fLO https://github.com/klarasch/stavy/releases/download/$V/stavy.tgz
curl -fLO https://github.com/klarasch/stavy/releases/download/$V/stavy.tgz.sha256
shasum -a 256 -c stavy.tgz.sha256        # must print: stavy.tgz: OK
tar -tzf stavy.tgz | head                # every path starts with stavy/, none with / or ..
rm -rf stavy && mkdir stavy && tar -xzf stavy.tgz -C stavy --strip-components=1 --no-same-owner
cd -                                     # back in your repo
npm run stavy:update            # = node ../stavy/scripts/init.mjs .
```

The `.sha256` comes from the same release, so also compare the hash with the one
printed in the release notes on the Releases page (or one a colleague got),
which is what catches a swapped download. Releases before 0.5.0 have no
`.sha256` file: compute `shasum -a 256 stavy.tgz` and compare it by hand.
Extract into an empty folder, never over an existing one.

Always unpack to the same place (`../stavy`), so `stavy:update` keeps pointing
at it. If `curl` can't reach GitHub, download `stavy.tgz` from the Releases page
in a browser. `releases/latest/download/stavy.tgz` always serves the newest release, but it moves: use it only to find out which tag is newest.

**From a checkout** (if you work on Stavy itself): `git clone
https://github.com/klarasch/stavy.git ../stavy && (cd ../stavy && npm install)`,
then `git -C ../stavy pull` before each update. The checkout builds the viewer
itself, so it needs the whole npm dependency tree.

What an update does, in order:

1. **Shows what changed** since the release you last took: the release's
   `CHANGELOG.md` sections, or the git log for a checkout. Read it: some
   changes let you delete a local workaround.
2. **Rebuilds the viewer** (checkout only) if `dist-viewer/` wasn't built from
   this commit. A release is already built.
3. **Checks your repo for edits** to Stavy's files, comparing each against the
   hash the last install recorded.
4. **Copies.** Files you haven't edited are replaced. Files an older release
   shipped and this one doesn't are deleted. Edited files are **skipped** and
   named at the end, and the command exits with 1 (§4).
5. **Records** the new commit and hashes in `.stavy/lock.json`.

Commit first, so the update shows up in `git diff` on its own. Then check it:

```bash
npm run stavy:validate && npm run stavy:scan
```

A new release may change the manifest spec. `stavy:validate` tells you what
your `stavy.json` now needs.

Useful flags:

| flag | does |
| --- | --- |
| `--dry-run` | report what would change, write nothing |
| `--check` | only list Stavy's files that you've edited; exits 1 if any. Cheap enough for CI or a pre-commit hook |
| `--force` | take Stavy's copy of edited files too, discarding your edits |
| `--rebuild` | checkout only: rebuild the viewer even if it looks current |
| `--allow-dirty` | checkout only: take from uncommitted changes (the lock then can't name an exact commit) |
| `--dir <name>` | viewer folder under `public/`; remembered in the lock |

## 4. "NOT taken — edited in this repo"

Someone changed a file Stavy owns. The update didn't overwrite it, and it
didn't take the new version either. So that file is now stuck on the old
release until you resolve it:

1. `git log -p -- <file>` in your repo to see what the edit was and why.
2. Move it where it belongs (§2), or report it to Stavy.
3. Re-run with `--force` to take Stavy's copy.

The viewer is all-or-nothing. If one of its files was edited, the whole
viewer is skipped, because a new `index.html` next to old chunks would be broken.

## 5. Repos installed before the lock existed

An older `init` wrote no lock, so there's no record of what it installed. The
first update handles that:

- **The built viewer** is replaced. It was never meant to be edited.
- **Everything else** is checked exactly, as in §4. A release carries the
  hashes of every version each file has ever had, and a checkout compares
  against the commit named in `public/stavy/VERSION`.
- **If a checkout can't** (the VERSION says `-dirty`, or the commit is gone), any file
  that differs from the new release is listed and nothing is written. Review
  them, move local changes into the local layer, then re-run with `--force`.

From then on the lock makes every update exact.

## 6. Removing Stavy

```bash
rm -r public/stavy public/stavy.json scripts/stavy .stavy STAVY.md docs/STAVY-*.md .claude/skills/stavy
```

Then drop the `stavy:*` scripts from `package.json`. The app never knew it was there.

## 7. Trying a nightly

A nightly is the newest unreleased build, for trying a change before it ships.
It is not a release and can break. It is a prerelease on GitHub, so
`releases/latest` never serves it.

```bash
# Testing only. The nightly is replaced every night: the same steps as above, with V=nightly.
cd ..                                    # download next to your repo, never inside it
V=nightly
curl -fLO https://github.com/klarasch/stavy/releases/download/$V/stavy.tgz
curl -fLO https://github.com/klarasch/stavy/releases/download/$V/stavy.tgz.sha256
shasum -a 256 -c stavy.tgz.sha256        # must print: stavy.tgz: OK; then compare the hash with the nightly's release notes
tar -tzf stavy.tgz | head                # every path starts with stavy/, none with / or ..
rm -rf stavy && mkdir stavy && tar -xzf stavy.tgz -C stavy --strip-components=1 --no-same-owner
cd -                                     # back in your repo
node ../stavy/scripts/init.mjs .         # installs or updates
```

`init` says `nightly build <version> — not a release` and prints the
CHANGELOG's `## Unreleased` section along with anything since your last
update. A nightly's version looks like `0.4.1-nightly.20261026.abc1234`.
Run it again later to take a newer nightly.

To go back, install the latest release the usual way
(`releases/latest/download/stavy.tgz`, then its `scripts/init.mjs`). A
release counts as newer than the nightlies built toward it, so this is a
normal update.
