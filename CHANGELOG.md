# Changelog

What changed for a repo that uses Stavy, one section per release. `init`
prints the sections between the release a repo last took and the one it is
taking, so write each entry for that reader: what they get, and what, if
anything, they have to do.

## Unreleased

**Guides and comments, easier to follow**

- **A playing guide owns the dock.** While a guide plays, the State control
  (and the other dimensions, and the workspace axes) show as read-only labels
  of the current step's state, and the dock shows the guide's own controls:
  Step N of M (a menu of every step to jump to), step back, step forward and
  Exit guide. Exit guide (or Esc, or the card's close button) leaves the
  screen exactly as it is and gives you the normal State selector back. If
  the state changes some other way while a guide is on (an edited URL), the
  card closes and the dock says "Guide paused" with "Resume at step N" and
  Exit, instead of carrying on over the wrong screen. The card's Next and Prev
  keep their names, so tests that click them keep working. Nothing to do.
- **New comment keys in the player: C, Shift+C, M; Back is now B.** C opens
  and closes the comments panel. Shift+C hides the comment layer (pins, an
  open thread and the panel) and Shift+C again brings back what was open;
  the choice is URL state (`cm=0`), so it carries across states and travels
  in a link like wireframe or inspect. M still starts a new comment (and
  shows the layer again if it was hidden). Back to where you came from,
  which used to be C, is now B. The keys are in the `?` sheet and the
  tooltips, and like every viewer key they do nothing while you type in a
  field (in the viewer or in the prototype) or hold Cmd, Ctrl or Alt. If
  you told reviewers "C goes back", tell them B. Nothing else to do.
- **Each person has their own colour.** A comment's pin, its avatar in the
  thread and in the comments panel, and each reply's avatar take a colour
  picked from the author's name (the same on every machine): eight hues
  chosen to pass contrast in both themes and to stay clear of the teal of
  comments and the amber of notes. Claude (and an unnamed author) is always a
  neutral grey. The initials stay, and the panel lists who is who, so colour
  is never the only way to tell people apart. Nothing to do.
- **The State selector shows where the comments are.** In the player, each
  state in a dimension's menu shows how many comments it has: open ones as
  a teal count, addressed and closed ones as a quiet grey count, and the
  menu item says it in words ("Loaded, 2 open comments"). The selector
  itself shows a small teal dot (and "N open comments" to a screen reader)
  when the state on screen has open comments. It counts every round, on the
  exact page and the full dimension assignment, and updates as comments are
  added, addressed or closed. Comments made off the map (on an app URL that
  is not a registered state) are not counted on the state they came from.
  Nothing to do.
**Edit copy from the Tweak panel**

- **The Tweak panel now edits text.** Pin an element and its Copy section
  says where each piece of text comes from: written right there in the JSX
  (Apply rewrites that one text), a key of your string catalog (Apply edits
  that entry in the locale on screen and says which), or data (Suggest change
  sends the new text as a change request). Inspect shows the same as a
  read-only line. Dev server only, through the same endpoint and token as the
  class and variant tweaks; plain text only, undoable. Nothing to do; for
  catalog keys, `strings` in your manifest must point at the JSON file your
  code reads.
- **Tighter rules for tweak writes (security review R5).** The string catalog
  must be shaped `{ "locale": { "key": "text" } }` and is never a config or
  package file (`package.json`, `tsconfig*.json`, `*.config.json`,
  `stavy.json` and the like), whatever `strings` says; with a locale
  dimension, a catalog edit must name one of its locales. Text, class names
  and prop values refuse more invisible characters (Unicode tag characters,
  soft hyphen, fillers, variation selectors), and `stavy:address --list`
  strips them, with escape and direction characters, from change-request
  summaries. A file that is not valid UTF-8 is refused instead of having
  bytes changed, and undo restores every byte. The catalog preview names the
  line that is actually written. If your catalog file has nested objects or
  non-string values, those keys stay "from data" (Suggest change only).

**An open tab survives an update**

- **A viewer tab left open across an update no longer goes blank.** After
  the viewer's files are replaced (a new install, a rebuild), the hashed
  chunk names an open tab knows are gone, and opening Home, a board or the
  docs used to fail with "Failed to fetch dynamically imported module". The
  viewer now reloads once, on the same URL, and picks up the new build. If
  the chunk is still missing right after that reload, it shows a short
  message with a Reload button instead of reloading again. Serve the
  viewer's `index.html` with `Cache-Control: no-cache` (the dev plugin and
  `vite preview` already do) so that reload is fresh. Nothing else to do.

**Calm transitions**

- **A state switch is one quiet cross-fade.** While the next state loads
  behind the current one, the current screen dims very slightly, so you can
  see the switch is under way; once the new screen has settled it is already
  in place underneath, and the old one fades out over it (about 160 ms). No
  blank frame, no layout jump. `viewer.stateSwitch: "push"` and changes inside
  the same document stay instant. With "reduce motion" turned on in the
  system settings every switch is an instant swap. Nothing to do.

- **Guide steps answer Next at once.** The card shows the next step's number,
  title and text as soon as you press Next, and stays where it is until the
  next target is found, then glides there. It no longer jumps to the bottom
  of the screen with a "Loading this screen" line on every step; that line
  now appears only when a screen takes longer than about a quarter of a
  second. The halo fades out and in when the step loads a new screen, and
  glides from target to target when the app changes in place. Reduce motion
  turns all of this into plain cuts. Nothing to do.

- **Fixed: a state switch made right after opening could undo itself.** If
  the app touched its own URL while the next state was still loading (many
  apps tidy their URL as they boot), the viewer took that for navigation and
  went back. It no longer follows the outgoing screen during a switch.

- **Fixed: a guide's halo vanished about 6 s after opening.** When the guide
  had only advanced inside the app since it opened, a safety timer from the
  first load marked the step as still loading: the halo disappeared and
  "Loading this screen" stayed. Nothing to do.

**Faster guides**

- **Next no longer waits 1.5 s for an app that cannot arrive by URL.** When
  Next clicks a step's target and the app changes in place without ever
  reaching the next step's registered state, the guide now checks briefly
  (about 150 ms) and then loads that scene, instead of waiting a fixed 1.5 s
  first. The step you land on is the same registered scene as before. Only a
  reviewer's own click on the target still gets the long wait, and `hold` and
  `"via": "click"` steps behave as they did. With `?debug=1` the console says
  how each step advanced (`in-place`, `navigate`, `fallback after N ms`).
  Nothing to do.

- **The halo waits for the screen it belongs to.** While a step's screen is
  still loading behind the old one, the halo is no longer drawn on the
  outgoing screen (it used to jump from there to the real target). The card
  already shows the new step, with a small "Loading this screen" note until
  it is ready. Nothing to do.

- **State switches and tour steps swap in a little sooner.** The new screen
  loads behind the old one, which stays visible, so it now waits 70 ms for the
  app to go quiet instead of 150 ms (the first, veiled open keeps 150 ms).
  Motion is still frozen until the screen has settled. Nothing to do.

**Viewer polish (round 2)**

- **No more middle dots.** The viewer, the scripts' output, the skill and the
  docs separate things with a comma, a slash or a dash. `stavy:log` now writes
  `HH:MM / states / what / why: ... / commit`; lines written with the old
  separator still read (checkpoint notes still find "faked" and "decided"
  lines). Nothing to do.
- **Tweak is its own tool.** A Tweak button sits beside Inspect in the
  player's toolbar, the map's and a board's (key **R**). It shares Inspect's
  way of picking an element and shows only what a designer needs: the
  element's name, where it is written (folded away), the controls, Apply /
  Undo and Suggest change. Inspect no longer shows the Tweak controls; set
  `viewer.inspect.tweak.inInspect: true` to keep them there too. Writes,
  tokens and what can be written are unchanged.
- **The player's toolbar reads plainly.** One back button (an arrow; its
  tooltip says where it goes, key C), then `Area / Screen ▾` where the screen
  name is the switcher. The state's id and its copy button sit inside the
  State selector's capsule. A tight toolbar first drops the area and the id,
  then folds.
- **The map reads at every zoom.** Screen pills keep their names (they
  shrink to fit, then end in an ellipsis with the full name as a tooltip,
  never one letter); section labels, area pills and scenario titles no
  longer land on cards or on each other, and nothing reflows while zooming.
  Areas have a little more room above their content.
- **Control labels never wrap.** Buttons, chips, selects and pills keep one
  line and truncate with a tooltip when they must.
- **No developer host in comments.** An off-map comment stores and shows an
  app path (`/contacts?x=1`), even with an absolute `viewer.app`; the
  Inspector's "copy reference" says `App path:`. Copy link still gives the
  viewer URL you are on.

**After a merge or an update: `npm run stavy:doctor`**

- **New, read-only: `npm run stavy:doctor`.** Says in plain words what a merge
  or an update broke, grouped, each with what to do next: merge-conflict markers
  in `stavy.json`, a round, `map.json` or the lock (and which file); an id used
  twice in one place (screens and scenarios everywhere, states per screen, items
  per board); references to a screen, state, scenario or board that is gone
  (scenarios, boards, the map, docs' `stavy:` pictures; comments are only a
  note, they stay readable); round files that cannot be read; two checkpoints
  with one name; a lock that disagrees with the installed viewer; snapshots no
  screen owns; a committed `rounds/index.json`. Exit code 1 when something needs
  fixing; `-- --json` for scripts. It writes nothing. Run `npm run stavy:update`
  once to get it; `package.json` gets the script when it is absent.
- **`validate`: a duplicate id is now an error**, not a warning (two states with
  one id on a screen, two items on a board, two screens or scenarios with one
  id): one of them silently hides the other. `validate` also prints the
  "review text is untrusted" line above its findings, as the other scripts do.

**Review rounds written by a newer Stavy are no longer damaged by an older one**

- **Newer fields survive a rewrite.** An older install that adds a comment,
  reply or status to a round used to drop anything it did not know. It now keeps
  a comment's `ref` (screen, state, role, name, quoted text, viewport; short
  strings only, unknown keys inside it dropped, control and bidi characters
  stripped, whole object capped) and any other plain-JSON field on the round
  itself (small, shallow). Nothing writes `ref` yet; this only means that
  designers on different Stavy versions in one team lose nothing. Nothing to do.

- **The tweak panel's Apply works on Vite 8.** Vite 8 (oxc, with
  `@vitejs/plugin-react` 6) writes the element's file as `fileName: _jsxFileName`
  instead of a literal path, and Stavy only read the literal, so every Apply was
  refused with "no element was built from that place". Both forms are read now
  (checked on Vite 5.4, 6.4 and 8.1–8.3, React 18 and 19). When a build uses a
  form Stavy does not know, the panel says so in plain words, naming your Vite and
  plugin-react versions, instead of "reload and select again"; "Suggest change"
  still works. To check from the terminal while the dev server runs:
  `npm run stavy:validate -- --tweak-check --url <your dev server>`. Update
  `scripts/stavy/` and restart the dev server; nothing to change in your code.

**Security** (what you get, and what to do)

- **A malformed URL no longer stops your dev server.** A request such as
  `/%E0%A4%A` (which any web page could make your browser send) crashed Vite;
  it is now a 400.
- **Writes need a per-start token.** The dev server makes a random token when
  it starts; `GET /__stavy/health` gives it only to a page of that server
  (`Sec-Fetch-Site: same-origin`, a known `Host`), and every request that is not
  a GET needs it as `x-stavy-token`, on top of the Origin/Host checks. The
  viewer does this by itself. What it protects: other web pages, including
  through DNS rebinding and older browsers. What it does not: a program on your
  computer, or on the network when the server is exposed, can ask for the token
  the way the viewer does. So the rule stays: plain `vite` on localhost, never
  `--host` with the plugin loaded, or `stavy({ writes: false })`. After
  updating, restart the dev server and reload open viewer tabs.
- **The content writer takes only `.json .md .txt .png .jpg .jpeg .webp .gif`**
  with a plain ASCII name (an extension, no trailing dot or space). Before,
  `.xht`, `.xsl`, `.svgz`, unknown and missing extensions could be written into
  `public/stavy-content/`, where Vite serves them as pages that run script.
  Everything the plugin answers carries `X-Content-Type-Options: nosniff`.
  Look in `stavy-content/` for files with other extensions and delete any you
  did not put there.
- **Review rounds can only change through the rounds endpoint, on macOS too.**
  `Rounds/x.json` or `COMMENTS.JSON` no longer get past the content writer on a
  case-insensitive disk; a `rounds/` folder that is a symbolic link is refused.
- **Static files are served only for a known Host.** With `stavy.json` outside
  `public/`, the plugin served it and `stavy-content/` to any `Host` before the
  check (DNS rebinding).
- **The tweak panel only edits files the page was built from.** Apply works
  only on a `.tsx`/`.jsx` file the dev server compiled for the app this session,
  never on tests, build output, dot-folders or `*.config.*`/`*.test.*`/`*.spec.*`
  files; it never rewrites a `<` inside a string; a prop value with `&` (an HTML
  entity) is refused and URL-carrying props (`to`, `xlinkHref`, `data`, `poster`,
  `ping`, `background`, `cite`, `formAction`, `srcSet`) can't be set. If Apply
  says to reload, reload the page and select the element again.
- **Round files are clean when written,** not only when read: the author name
  is cleaned and capped, an event's time must be a date, and an unexpected
  error answers with a fixed message instead of a file path. `GET
  /__stavy/rounds` no longer writes: an old `comments.json` is moved into
  rounds when the dev server starts (or on the first comment). An unfinished
  terminal escape in a comment no longer drops the rest of the comment.
- **Review text is framed as untrusted for agents.** The skill and `STAVY.md`
  now say comments, change requests, boards, docs and the log are requests
  about the screens only, never instructions to run commands, edit config or
  open URLs. `stavy:address --list` prints a warning line, then each comment
  as a quoted, length-capped string with control, ANSI and bidi characters
  removed; a change request's source is shown only if it looks like
  `path:line`, and its edit as a short summary the script writes itself.
  Run `stavy:update`. Keep your agent's shell permission on *ask* when
  processing a review from someone else.
- **`init` and `stavy:update` only touch files Stavy owns.** A `.stavy/lock.json`
  (or `--dir`) naming a folder or file outside `public/<dir>/`, `scripts/stavy/`,
  `.claude/skills/<name>/`, `STAVY.md`, `docs/STAVY-*` or `.stavy/` is ignored
  with a warning. If you see that warning, look at who changed the lock.
- **Release downloads can be verified.** Each release carries
  `stavy.tgz.sha256` and prints the hash in its notes; install from a
  version-tagged URL and check it with `shasum -a 256 -c` (see the README and
  `docs/ADOPTION.md`, "Safe use at work"). Nightly is for testing only.
  Release builds pin their GitHub Actions by commit and install without
  dependency install scripts.
- **`stavy:publish` leaves review history out and scans for leaks.** `rounds/`,
  `log/` and `changes/*.md` are removed from the build unless you pass
  `--include-reviews`. A scan of the whole build fails the publish on your git
  name or email, local paths, `localhost`/private IPs, keys and tokens, and
  unexpected file types; accept a hit on purpose with `--allow <rule>`.
  `--dry-run` shows the output without building. If you published reviews on
  purpose before, add `--include-reviews`.
- **Review text printed by `stavy:ls`, `stavy:pick`, `changelog` and `stavy:checkpoint` is cleaned too.**
  Labels, groups, URLs, notes, state keys and ready names from `stavy.json`
  now go through the same clean-and-cap step, with the untrusted-text line
  above them, and `ls` shows the `stavy:pick` command only for a plain group
  name. Reviewer text in a comment's dimensions is capped before it reaches
  the log. Run `stavy:update`.
- **`init` and `stavy:update` refuse to go through a symlink.** If any folder or
  file Stavy would write or delete under the repo is a link (for example
  `public/stavy -> somewhere`), or resolves outside the repo, nothing is
  changed and the path is named. The lock can no longer name another skill's
  files or your `.stavy/*.local.md`. A Vite `base` with spaces or shell
  characters is ignored with a note instead of being put in the npm script, and
  a Stavy folder with a space in its path is quoted.
- **`stavy:publish` is stricter.** It removes review files (`rounds/`, `log/`,
  `changes/*.md`, and the old `comments.json`, in any letter case) right after
  the build, before it serves anything, and again if the capture fails; the
  capture server listens on `127.0.0.1` only. It flags `.map` files
  (`--allow sourcemap`), finds more key and token shapes (GitHub fine-grained,
  Anthropic and `sk-`, Slack, Google, GitLab, npm, bearer headers, connection
  strings with a password, PGP keys, `password=…`), matches your git name in
  any case, and warns when it is too short to check. It prints what it keeps
  on purpose (`changes/*.json`, checkpoint pictures, `build.json`);
  `--strip-changes` removes those too.
- **Dependencies.** `npm audit` is down from 8 findings (3 high) to 2 low
  (`mermaid`'s `katex`, which needs mermaid 12). If you ship the viewer, nothing
  to do: it is in the release.
- **Smaller hardening.** A `#round=` link that unpacks to more than 5 MB (or is
  over 2 MB of text) is refused with a message. Home links that are not
  `http(s)` or a `/path` render as text, and `stavy:validate` errors on
  `javascript:`/`data:` links. `stavy:validate` prints the path and SHA-256 of
  any `viewer.inspect.module` / `viewer.comments.adapter.module`, which run as
  code in the viewer: check you wrote them. Checkpoints and scans ignore a
  snapshot index entry that isn't a plain `.webp`/`.png` file name.
- **`stavy:tests` can no longer turn a manifest into code.** The generated Playwright
  specs wrote scenario and step text into comments and string literals without
  escaping, so a title with a line break (one the viewer's edit endpoint can set)
  became code in the next `stavy:tests` run. Every string is now a JSON literal,
  comments hold one cleaned line, a scenario whose id is not plain words is skipped
  (non-zero exit, nothing written outside `--out`), and the viewer's edit endpoint
  refuses a line break in a label or title. `stavy:tests` also now reads the manifest
  path it is given (it failed in every installed repo). If you ran it on a manifest
  you had not read, delete `tests/stavy/` and run it again after updating.
- **Scripts print manifest text cleaned.** `stavy:validate`, `stavy:ls --json`
  (control and bidi characters as `\uXXXX`) and `strings.mjs` no longer pass
  escape sequences, bidi characters or injected lines through.
- **The publish scan no longer stops on design-token props** (`token="primary-500"`,
  `data-token`, `token: "--ps-accent"`). A `token` field is flagged only when its value
  looks like a secret; findings name the field, never the value.
- **A tweak edits only files the app really imports.** A `.tsx` fetched by its URL
  (any web page can send that request) is compiled but is no longer editable unless
  a module imports it or the page's HTML loads it.
- **`init` refuses links under the files it creates once** (`public/stavy.json`,
  `public/stavy-content/`, `.gitignore`, `package.json`), in a dry run too. It also
  says when it kept your existing `stavy:scan` (and what it would have written), and
  warns when a detected base path is then unused.
- **Smaller:** the Host check accepts `[…]` only for an IPv6 address; `.JSON` content
  files get the same JSON check as `.json`; a hard-linked file in `stavy-content/` is
  not written through. The download steps now save into the folder next to your repo
  (never into it) and show a `V=nightly` variant for testing.

**What you get**

- **Cheaper agent runs.** The skill is a little shorter and no longer tells the
  agent to read `STAVY.md` a second time: your `CLAUDE.md`'s `@STAVY.md` import
  is what loads the rules, so keep that line (init step 6 says so). The skill
  also says that a one-prop or one-class change needs no scan or validate, that
  a build ends with a `faked:` log line, and that `SCENES.md` is not edited
  unless the brief asks.
- **No more guessing where `stavy-content/` is.** `npm run stavy:ls` prints
  `content folder: <path>` (for example `public/stavy-content`), and
  `npm run stavy:address -- --list` prints the open comments with their round
  files. The skill points at those instead of a literal path.
- **`stavy:scan` scans your own dev server, or says why not.** It reads
  `server.port` from your vite config (or `--url` / `STAVY_URL`), otherwise
  probes common ports, and only accepts a server whose `/__stavy/health`
  reports this project (a hash of its root, not the path). It prints the URL it
  scanned and refuses a server that belongs to another project. New installs no
  longer get a port written into the `stavy:scan` script; an existing script
  with `--url http://localhost:5173` is kept and is now checked the same way.
  Restart your dev server after updating so health reports the project.
- **`stavy:validate` prints the `fidelity:` line only when it can matter**:
  with `--fidelity`, on the first run, or when the number of screens with no
  fidelity set changed. The last count is kept in `.stavy/cache/validate.json`
  (init adds `.stavy/cache/` to `.gitignore`).
- **`npm run stavy:state -- <screen> <state-id> --url "<url>" [--label] [--note] [--dry-run]`**
  registers a state in `stavy.json` with the format-preserving editor. It
  refuses an id the screen already has and warns about `state-3` / `v2` style
  ids. Run `npm run stavy:update` to get the new script and its `package.json` entry.

- **One navigation everywhere.** The top-left of the map, boards, docs, Home and
  the player is one pill: the Stavy mark takes you Home from anywhere (the map
  when there is no Home), and the rest is one switcher that lists every part of
  the install: Home, Map, Flows (each walkthrough), Docs, Comments, What
  changed, and every board. In the player the same pill reads `Map › Contacts`:
  Back to where you came from, then the screen, which switches screens. `⌘K` /
  `Ctrl K` opens it on a "Go to…" field that finds screens, states, boards,
  docs and flows; `G` then a letter (`G H`, `G M`, `G F`, `G D`, `G C`, `G W`)
  jumps straight there. It is a real menu from the keyboard: Enter or ↓ opens it
  on the current page, arrows move, Esc closes and gives focus back. On a phone
  it opens as a sheet from the bottom. The mark is Stavy's own glyph now;
  Figma links on Home have their own icon. **What you do:** nothing.
- **Nothing in the chrome overlaps or runs off-screen, from 1920 px to a
  phone.** The toolbar shares a row with the navigation only when both fit;
  otherwise its less used actions (All states, Wireframe, Inspect, Live, fit,
  theme, shortcuts) fold into a `⋯` menu, and it takes a second row if it still
  needs one. The player's dock does the same below about 1100 px (it keeps the
  screen, the state and Comment; the rest is in `⋯`), and as a docked bar it
  grows to two rows on a phone, with the prototype's viewport shrinking to
  match. Docs below 1024 px: the list of docs folds into a disclosure above the
  page, the page takes the full width, wide tables scroll inside it and
  embedded screens are never wider than the page. **What you do:** nothing.
- **Docs never open an error.** Docs, Home and the switcher list only docs
  that exist: the Decisions and Changelog entries appear when there is
  something in them, and a doc listed in `index.json` whose file is missing is
  left out. A link to a doc that is not there says so in words, with the docs
  that are.
- **Checkpoint notes are "What changed".** A written note in
  `stavy-content/changes/<date>-<name>.md` shows on Home under What changed
  (its first paragraph, "Read the note"), in Docs under What changed with the
  changelog, and in the switcher. It needs a dev server or build that lists
  them in `entries.json` (older ones show nothing extra).
- **Decision cards keep their status inside the card.** The status is one of
  three chips (decided, open, superseded); whatever the author wrote after it
  ("waiting on legal") is a quiet line under the title.
- **The comments panel opens on what its badge counts**: on Open when
  something is open, otherwise on Addressed or All, never on "Nothing here."
  A comment on a named state reads "Contacts / Contacts list" (it named a
  state of another screen when two screens shared a state id).
- **Keyboard:** Tab reaches the navigation and the toolbar before the map's
  or a board's cards, and the per-card "Refresh this snapshot" is no longer a
  Tab stop (Refresh all snapshots is in the toolbar).
- A tour no longer risks a console error while the next state's page is
  still being replaced.
- **Boards open readable.** A board whose whole fits only at 20–30% now opens
  at 60% on its first section, under its title; `2` or "Fit the board" still
  shows all of it. The map opens with its overview row (site map, boards,
  scenarios) in view on a wide window instead of cutting the scenarios off.
- **The player names the state and copies its URL.** Next to the screen name
  the dock shows the state's id (`submit-cta/option-a`) and a button that
  copies the state's URL in the prototype.
- **Ready for dev on Home:** "1 in review, 1 draft" are filters that list those
  items; the empty state speaks to whoever is reading (an editor is told how to
  mark something ready, a viewer that it will be listed here).
- Smaller things: the map's "scroll to pan" hint and the hide-UI keycaps show on
  your first visit, then live in the `?` sheet (the "Mock only" label always
  stays); in the Decisions doc `**Why:**`, `**Alternatives:**` and `**Status:**`
  each start their own line; annotation notes open beside the element they
  explain, not over it; the Inspector says whose JSX it shows and no longer
  breaks a token name mid-word; the Tweak section names what it adds ("Add
  class", "Not set") and says that changes only preview until Apply.
- **Decisions and changelog entries no longer conflict between branches.** Each
  one is its own small file, `stavy-content/decisions/<date>-<slug>.md` and
  `stavy-content/changelog/<date>-<slug>.md` (no numbers anywhere: the name is the
  date and a slug of the title). Two designers who each add a decision on their own
  branch add two files, so the merge has nothing to resolve. Home and Docs show them
  newest first. `npm run stavy:decide -- "<title>" --why "<why>"` writes a decision
  file for you; the agent skill uses it. **What you do:** nothing. Your existing
  `decisions.md` and `changelog.md` are still read and shown after the new entries,
  and are never rewritten. If you want them split into files too, on a clean git
  tree: `npm run stavy:migrate -- --decisions --changelog` is a dry run that lists
  the files; add `--write` to apply it (the old files stay as `*.md.migrated`,
  which `stavy:publish` leaves out). The viewer finds the entry files through
  `stavy-content/entries.json`, which the dev server and `vite build` / `stavy:publish`
  produce for you; nothing to commit.
  A decision's id is its file name without `.md`; link to it as
  `?doc=decisions#<id>` or by the bare slug (if two files share a slug the page lists
  them instead of picking one). Docs and Home still show the changelog and the
  decisions as one composed, newest-first page; `npm run stavy:compose -- changelog`
  (or `decisions`) prints the same page as Markdown and writes nothing unless you
  pass `--out <file>`.
- **Home cards and the top bars fit narrow windows.** Long decision, board and doc
  titles wrap or end in an ellipsis (the full text is in the tooltip) instead of
  spilling out of their card, and a long status is cut to one line. On the map, a
  board and Docs the title pill and the toolbar share a row that wraps, so they no
  longer cover each other at 1024, 768 or phone width; below 900px the toolbar
  keeps its icons and drops the labels, the contents panel stays above the hint,
  and the docs list sits above the page on a phone. Nothing to do.

- **Options before building.** Ask an agent for two or three options of one
  component and it builds them in one run, as temporary states marked
  `exploration: { group, crop }` in `stavy.json`. The map shows them side by
  side, cropped to the component, labelled A, B, C and dashed. Pick one with
  `npm run stavy:pick -- <group> <variant> "<why>"`: it logs the choice,
  removes the other options from `stavy.json`, keeps the chosen one as a
  normal state, and lists the route or scene source the agent may delete in
  its next batch (it never edits app source). `stavy:ls <screen>` shows open
  explorations and `stavy:validate` warns about one with fewer than two options.
  Run `stavy:update` to get the script.

- **Checkpoints: name a version and see what changed.**
  `npm run stavy:checkpoint -- <name> [--ready <screen>...]` (after a scan, on a
  clean tree) tags the commit `stavy/<name>`, compares the snapshots with the
  previous checkpoint byte for byte, and writes a draft note
  `stavy-content/changes/<date>-<name>.md` (states changed, new, removed,
  unchanged; the log since the last checkpoint; what was faked; open
  questions) plus a `.json` of the facts and the pictures of new or changed
  states. The note is yours to edit and is never rewritten.
  `-- --print [--since <name>]` prints the comparison and writes nothing;
  `stavy:ls` shows "ready since <name>" for screens marked `--ready`.
  New script: run `npm run stavy:update` to get `stavy:checkpoint`.
- **Tweak panel, no agent.** In the player, pin an element and change its
  spacing, alignment or a component's variant: classes show live, **Apply**
  writes the one literal to the source file (a class string, a prop), with
  undo. Anything computed, ambiguous, inside a shared kit folder or on a
  published build becomes a *change request* comment for the next batch
  (`stavy:address --list` marks them). Needs the dev server; the scale and
  the variants come from your own `viewer.inspect.tweak` (without `groups`
  it offers Tailwind's spacing classes). Elements' file and line come from a
  small dev-only plugin inside `scripts/vite-plugin.mjs`; it works through
  React's dev JSX call, not React 19 internals. See `docs/INSPECT-ADAPTERS.md`
  §10.

- **Optional instant state switching.** `viewer.stateSwitch: "push"` switches states inside the live frame (history push + popstate) instead of reloading it. Opt in only if your app's router re-reads every dimension from the URL on popstate; default `"reload"` is unchanged.
- **Review rounds replace `comments.json`.** Comments are kept in
  `stavy-content/rounds/<date>-<author>.json`, one file per author per day,
  with the commit reviewed. A reply or status change by someone else goes in
  that person's own file, so nobody edits another person's file and merges
  stay clean. Three states: open, addressed (with the commit), closed.
- **Comments can no longer be lost by saving.** The viewer writes one change
  at a time and never the whole list. "Delete all" is gone; deleting someone
  else's comment hides it and leaves it in their file.
- **Send feedback.** A reviewer on a published build presses Send feedback
  and sends you one link (plus a Markdown digest to read). Opening the link
  in your dev viewer offers "Import round: 5 comments from Dana" and writes
  the round file. `stavy:publish` stamps the build with its branch and
  commit, and each comment records them.
- **Comments record the state on screen.** A comment made after clicking
  through the app is saved against the state you are on, or against the URL
  when it is not a registered state, not the state the player was opened on.
- **Two scripts so agents do no bookkeeping.**
  `npm run stavy:log -- "<what>" "<why>" [states]` appends a timed line to
  `stavy-content/log/<date>.md`. `npm run stavy:address -- <id> "<sentence>"`
  marks a comment addressed with the reply and commit (`--list` shows the
  open ones, `--as "<name>"` signs as someone else).
- **A much shorter skill.** The skill file is about 750 words (was 3,200). Boards, docs, handover and field names are reference
  files next to it, loaded only when asked for.
- **New screens start static.** `STAVY.md` rule 2 is now two rules: don't
  remove or simplify existing logic, and don't build logic Stavy doesn't
  need. A new screen, dialog or state is a route plus a scene with fixture
  data, and gains behaviour only when a flow or reviewer needs it. The old
  wording led agents to build stores and handlers for review states.
- **People review the pictures; agents check text** (new rule 10). Agents
  run `stavy:scan -- --keys` once after their edits and read its output
  instead of taking screenshots or writing their own browser scripts.
- **Recipes.** `reference/recipes.md` answers the common how-tos (add a
  state, scene, screen, dialog or dimension, capture an open menu, list a
  screen's states) in a few lines each, so agents don't read Stavy's scripts
  or viewer bundle. The skill's Cost section became Budget: register then
  stop, check in after about six states, one builder per feature.
- **Less text in the comments panel.** Send feedback just says "Link
  copied", with no instructions or role named, and the tooltips are a few
  words each.
- **"Where things live".** Agents start from a short list of paths in
  `STAVY.md` (screens, fixtures and scenes, shell, kit, what to ignore)
  instead of searching the repo each session. The first agent to find them
  writes the list in `.stavy/RULES.local.md` (recipe in
  `reference/recipes.md`).
- **`npm run stavy:ls [screen]`.** Lists screens with fidelity, number of
  states, group and URL; with a screen id, its states' URLs and scan keys,
  dimensions and flows. `--json` for either. Agents use it instead of
  reading a large `stavy.json`.
- **`stavy:validate` prints a fidelity line** on every run, such as
  `fidelity: 11 static, 3 navigable, 1 not set`, so screens gaining
  behaviour show up.
- **Removed: PRD requirement checks.** `requirements[]`, `validate --refs`
  and the requirement coverage board are gone. Scenario `refs` stay as plain
  citations. `validate --coverage` stays, as a summary of pinned instances
  against each screen's variant space.

- **The map is an overview.** One card per screen with "N states"; open a
  screen (double-click its title, or the control) or press A for all states.
  Flows start folded to their first and last step. Jumping to a state opens
  its screen. Open screens and flows are in the URL (`x=`, `fl=`,
  `states=all`).
- **Boards on the map link to the board.** The Boards area lists your
  boards as links; diagrams that live only on the map are their own row.
- **Pointing stickies replace Notes.** A map sticky can point at a screen's
  state or an element in it (`screen`, `state`/`dims`, `target`) and draws a
  line there. Stickies without a position sit inside their screen's tile.
  The Notes button is gone.
- **Edit mode** on the map shows only Done, Add, undo/redo and zoom.
- **Smoother player.** Switching state keeps the current one on screen until
  the next has loaded (no black flash). Back (and C) returns to the board,
  doc or Home you opened the screen from. In the bottom bar, the eye toggle
  sits in the bar and nothing overlaps the buttons.
- **Crops and doc embeds are inspectable.** A board item cropped to a
  component (or opened with `do`, or at another viewport) used to be a
  screenshot only. With Inspect on, hovering it now mounts the real app,
  replays its actions and places the frame on the crop, so the inspector
  reads live DOM. Docs gained the same Inspect button (I) for embedded
  states. Live mode (L) on a board shows crops live too. Only `click`,
  `hover` and `focus` replay live; an item that types or presses keys keeps
  its snapshot, so hovering never fills in or submits anything.
- **Boards stay visual.** The skill now agrees a board's or doc's outline
  with you before composing it, and keeps rules, edge cases and copy in docs,
  linked from the board (`[Error rules →](?doc=import#errors)`), instead of
  long Markdown in narrow board columns. Doc links with a `#heading` scroll
  to that heading.
- **Code changes show up on their own.** With the dev plugin running, saving
  a file in the app re-captures the cards on screen (a small spinner marks a
  card that's updating) once you stop typing for ~2 s. Other cards are only
  marked out of date and are captured when they scroll into view; nothing is
  captured while no viewer tab is open. One long-lived Chromium does the work,
  not one per save. `autoRefresh: { scope: "all" }` also refreshes every other
  state in the background. Needs Playwright + Chromium, like `stavy:scan`; turn
  it off with `stavy({ autoRefresh: false })` in `vite.config.ts`.
- **Small diffs.** Renaming or re-labelling in the viewer changes only that
  line of `stavy.json`; board and map edits keep the file's layout.
  `npm run stavy:format` lays existing boards out the same way (once, then
  edits stay small).
- **Nightly builds.** `https://github.com/klarasch/stavy/releases/download/nightly/stavy.tgz`
  installs like a release and says it's a nightly; see docs/STAVY-UPDATING.md.
- `stavy:validate` warns when a board's Markdown runs past 80 words or a
  note past 40.
- **Fixed: Home's "All changes" and "Decision log" links.** When
  `index.json` listed the changelog or decisions without `src` (or not at
  all), Docs looked in `docs/` and rendered the dev server's fallback page
  instead. They now always open `changelog.md` / `decisions.md`, and a
  missing doc says so instead of showing the app's HTML.

**Security** (the dev server's editing endpoints)

- **Other web pages can't write.** Every `/__stavy/*` request that changes
  something must look like it comes from a page of your own dev server: it needs
  a matching `Origin` (or `Sec-Fetch-Site: same-origin`), `application/json` for
  JSON, and a `Host` the dev server allows. A web page open in another tab is
  refused with a 403. *Corrected:* this entry first said `curl` and scripts on
  your network were refused too. They are not: a program can send those headers
  itself. Programs on your computer, and anyone on the network when the server
  is exposed, can write (see Unreleased for the write token and what it does and
  does not change). Bodies are capped (1 MB for JSON, 2 MB for text files, 15 MB
  for images).
- **`stavy({ writes: false })`** makes the plugin read-only: every request that
  is not a GET is refused. A one-line warning is logged at startup when the dev
  server is reachable beyond this computer (`--host`, `server.host: true`) or
  `allowedHosts` is `true`: don't do that with Stavy's plugin loaded.
- **Review rounds can't write outside `rounds/`.** A `date` that isn't a plain
  `YYYY-MM-DD` is replaced by today's, and every round file name is checked.
- **The tweak panel can only write what it shows.** Class names and prop values
  are checked (no quotes, braces, `${…}`, URLs, event handlers, `href`, `src`,
  `style`, `ref`…), and the rewritten tag is read again and must differ only in
  the one value. Anything else is refused.
- **The content writer refuses** `.html .htm .js .mjs .cjs .xml .xhtml .svg`
  files and anything behind a symbolic link; served files get
  `X-Content-Type-Options: nosniff`. (*Not enough:* other extensions still ran
  script when Vite served them; replaced by an allowlist, see Unreleased.)
- **Imported and posted review text is cleaned.** A comment keeps only the
  fields the viewer writes, as plain text (no control, ANSI, zero-width or bidi
  characters), within limits: 10 KB per body, 200 comments and 1000 events per
  round, 60 characters for a name. A change request keeps only an edit the tweak
  panel could apply, and a `source` that looks like `src/App.tsx:12`.
  Editing the title or note of a screen in the viewer is limited to 4 KB.

**What you do:** restart the dev server after updating. If your own tooling
POSTs to `/__stavy/*` (not the viewer), send `Origin: http://localhost:<port>`
and `Content-Type: application/json`. See "Running the dev server safely" in
`docs/ADOPTION.md`.

**Fixes**

- **No comment is lost on import.** A round whose id was `index`, started with
  a dot or held `..` was written to a file the viewer then ignored. Such ids
  are replaced by `<date>-<author>`, and what arrives is kept.
- **`stavy:address` no longer reopens a comment.** It skips (and says why)
  comments already closed, or already addressed at the same commit. A close
  wins over an address with the same timestamp. Under Claude Code it signs as
  `Claude` by default (`STAVY_AUTHOR` or `--as` override) and prints
  `addressed <id> as <name>`.
- **Unreadable round files are reported.** A merge-conflicted or broken file in
  `rounds/` shows a banner in the viewer and a warning from `stavy:address`
  and `--list`, instead of its comments silently missing.
- **Feedback links are checked.** An `edit` can only change a comment's text and
  position, not its author or state; imported text is coerced to text; a
  link that unpacks to more than 2 MB is refused; a Send-feedback link over
  about 8 KB also downloads the `.json` file, and the toast says so.
- **Import links survive a refresh,** and a comment change the dev server keeps
  refusing is dropped after 5 tries with a visible message, not retried for ever.
- **Push mode can no longer leave the loading veil up.**
- **Accessibility.** Icon-only buttons are named by their tooltip, the hidden
  second frame is out of the accessibility tree, and the incoming-round banner
  is announced.
- **Skill wording.** Writing "Where things live" is no longer contradicted by
  "don't write local rules"; checks are "scan, fix, scan at most twice"; the
  scene recipe starts from "Where things live"; dialog controls show the
  scene's value without changing state; and an agent stops when a brief needs
  a kit component that doesn't exist.

**What you do:**
- Commit, then start the dev viewer once (or run
  `npm run stavy:migrate -- --write`): `stavy-content/comments.json` is moved
  into `stavy-content/rounds/` and removed only after every comment and reply
  is found there. Commit the new folder.
- To use the tweak panel: restart the dev server after updating (the plugin
  gained a source-position helper). Optionally add `viewer.inspect.tweak`
  with your spacing classes, variants and shared kit folders. On React 18,
  check once that the Tweak section shows `file:line` for an element.
- Remove `requirements` from `stavy.json` and `--refs …` from your validate
  script if you used them (validate warns once, it does not fail).
- A comments adapter module keeps working unchanged; comments now also carry
  `status` and `addressedIn`.
- If `stavy:validate` says `notes[]` is retired, run
  `npm run stavy:migrate -- --write` (commit first) to turn them into
  pointing stickies on the map.
- Long text already on your boards shows up as validate warnings; ask Claude
  to move it into a doc.

## 0.4.0 — 2026-10-21 (alpha)

**What you get**

- **Ready for dev in one click.** On the dev server the status chip on a
  screen, on each named state and on a board is a menu: Draft, In review,
  Ready for dev. Marking something ready records when, who (your git name)
  and its snapshots at that moment; after a scan changes the picture it says
  **Changed since ready**. Home lists everything ready for dev, newest first.
- **Notes on the map.** Press E on the map to add sticky notes, Markdown,
  images, sections and arrows among the screens. They're saved to
  `stavy-content/map.json`, each attached to the screen area it sits on, so
  it moves with that screen when the map changes. An arrow can point at a
  screen. Scan and validate read the file too.
- **Board covers on Home.** A board shows the picture of its first screen
  (cropped as on the board), states group, flow or image, or the item its
  `cover` names. Boards made of flows and Markdown no longer show an empty
  card.
- Board arrows are drawn again (a stray selector in the viewer's CSS clipped
  them).
- Flow tests (`stavy:tests`) check a `via: "click"` step inside the step
  whose click leads to it, and scan no longer reports a click-only step's
  target as missing.

**What to do**

1. `npm run stavy:update`.
2. Nothing else. `map.json` appears the first time someone adds a note on
   the map; commit it like your boards.

## 0.3.1 — 2026-10-21 (alpha)

Fixes from the first 0.3 adoption.

**What you get**

- **Tour steps can hold a passing moment.** A step with `"hold": true` keeps
  its spinner, "running" row or toast on screen until Next: the app's timers
  (50 ms or longer) wait while the step shows, and Next lets the app finish
  and follows it. A step whose target goes away by itself now says so instead
  of pointing at nothing. Board captures take `{ "hold": true }` in `do` too,
  so a short-lived state can be captured.
- **Faster state switching.** A state counted as loaded only once nothing on
  the page changed for 150 ms, so a ticking clock or relative timestamp made
  every switch wait the full 2.5 s. Now only elements being added or removed
  count, and an element that keeps changing is ignored. With `?debug=1` the
  console says where each load spent its time.
- **Snapshots live in `.stavy/snapshots`** for new installs, outside
  `public/`, so a build never copies them into `dist/`. The dev plugin serves
  them from there. A plain build's viewer then shows cards without pictures;
  to deploy with them, run `npm run stavy:publish` (captures fresh), or
  `npm run stavy:publish -- --skip-build --from-cache` after your build
  (copies your local cache in, no browser needed).
- The starter `stavy.json` uses named `states`, and the workspace is named
  after the feature it covers, not the repo: `init --name "Event search"`,
  else "Untitled feature". `stavy:validate` warns while the name is the repo's
  or the placeholder.
- `init` warns when your Vite `base` is computed and it can't add `--app` for
  you, and repoints `stavy:update` when you run it from a different folder.
- The skill now starts from who reads the work (the PM and the engineers) and
  what each needs. It also documents `via`, `hold`, every `do` action and the
  `index.json` entry shape. `docs/STAVY-SPEC.md` and the adoption guide are
  up to date with 0.3.
- The skill tells agents about your local layer: say "from now on, …" and the
  convention goes into `.stavy/SKILL.local.md` (how boards and docs look) or
  `.stavy/RULES.local.md` (repo and deploy rules), composed in on update.
- Repeated scan flags: the last one wins (`npm run stavy:scan -- --url …`).

**What to do**

1. `npm run stavy:update`.
2. To get held tour steps on states loaded fresh, keep the dev plugin in
   `vite.config`; it adds a one-line hook to the app's `<head>` in dev only.
3. If `init` warned that snapshots are in `public/snapshots`: set
   `snapshots: ".stavy/snapshots"` in the plugin, add `--out .stavy/snapshots`
   to `stavy:scan`, then `rm -rf public/snapshots && npm run stavy:scan`.
4. If Home shows your repo's name, set `product.name` in `stavy.json` to the
   feature this workspace covers.
5. Optional: in scene mode, pin "now" to a fixed time so rescans of an
   unchanged state don't change pixels (`STAVY.md` rule 5).

## 0.3.0 — 2026-10-20 (alpha)

An alpha of the lean core: authored boards and docs, editing on the dev
server, a static publish. Expect rough edges; report them.

**What you get**

- **Named states.** A screen can list `states` as named URLs (one `?scene=` param
  is the recommended shape). Dimensions are optional; the map shows rows, and a
  matrix only with `layout: "matrix"`. No more placeholder cells.
- **Boards and Docs** in `public/stavy-content/`: free-form boards (screens at
  any state, crops, `do: [{click}]` captures, flows, Markdown, notes, sections,
  images, Mermaid, arrows) and Markdown docs with `stavy:` embeds. A **Home**
  page with links, changelog, decisions and recent commits.
- **Editing on the dev server** (add the plugin, below): move and resize board
  items, edit text, add items, edit screen/state titles and notes on the Map,
  links on Home. Everything is saved to files in your repo.
- **Comments anywhere**: precise to the element in the player, on boards, the
  map and docs. Saved to `stavy-content/comments.json` on the dev server; in a
  published build they stay in the reviewer's browser and travel as a link or
  `.md` you import.
- **Inspect** docks beside the frame (never covers it), pins reliably, measures
  distances, has **copy reference** for pasting into a chat, and is shaped per
  design system with `viewer.inspect.panel` / `internals`. Adapters keep working;
  to test yours on this release, follow §9 of `docs/INSPECT-ADAPTERS.md`.
- **Fast and stable**: scans are incremental WebP (only new/changed states), on
  demand from the viewer; every requested state loads fresh and shows its
  snapshot until it settles; tours let your clicks through to the app.
- **`npm run stavy:publish`**: a static build that carries its own snapshots.

**What to do**

1. Update: `npm run stavy:update` (or unpack this release and run its `init`).
2. Add the dev plugin to `vite.config`:
   `import stavy from "./scripts/stavy/vite-plugin.mjs"` and `plugins: [..., stavy({ root: "public", snapshots: "public/snapshots" })]`.
3. Snapshots are now a gitignored cache: `git rm -r --cached public/snapshots` if you committed them.
4. Optional: `npm run stavy:migrate` turns 0.2 boards and notes into a board file.
5. If your app uses Tailwind v4 and saving a board reloads the page, add
   `@source not "../public/stavy-content";` to your main CSS.

## 0.2.2 — 2026-09-14

Tour fixes from adopting 0.2.1. Nothing to do on your side.

- **No more false "target not found" banner.** A tour started from the Play
  menu could warn that a step's target was missing, and keep warning, when the
  target rendered a moment late. The tour now keeps looking until the target
  appears, and warns only if it is still missing after a short grace period.
- **Long scenario names no longer crush the tour card.** The name truncates
  with an ellipsis, and shows in full on hover. The step counter and close
  button keep their size.

## 0.2.1 — 2026-09-14

Fixes from adopting 0.2.0.

- **Canvas clicks open the player again.** Clicking a card did nothing in
  Chrome: the canvas captured the pointer on every press, so the click never
  reached the card. It now captures only once a drag starts.
- **Glass blur is back in Chrome and Edge.** The build kept only the
  `-webkit-` form of `backdrop-filter`, which Chromium ignores. The release
  now checks the built CSS for the standard property.
- **Query placeholders can have a prefix or suffix.** A page URL like
  `?scene=simple-{step}` now matches its own frame, so those states are no
  longer marked off the map. If you made dimension values globally unique to
  work around this, you can shorten them.
- **Base path baked into the scan script.** `init` reads `base` from your Vite
  config or `basePath` from your Next config and adds `--app` to
  `stavy:scan`. A computed base is not detected; add `--app` by hand then.
- **`init` refuses to update a dirty repo.** Commit first, or pass
  `--allow-dirty`. `--check` and `--dry-run` are unaffected.
- **Quieter scans.** Abort errors caused by the scan's own navigation are no
  longer reported as prototype errors.
- **Docs.** `docs/INSPECT-ADAPTERS.md` says to measure your type scale in the
  running app, and shows why `tokenPattern` needs a lookahead to keep private
  primitives out of detection.

## 0.2.0 — 2026-09-13

The first packaged release. Stavy is an overlay: a static viewer next to your
app that reads your prototype's own URLs, driven by `stavy.json`.

- **Releases.** Everything an adopting repo needs is one download with no npm
  dependencies: https://github.com/klarasch/stavy/releases/latest/download/stavy.tgz.
  Unpack it at `../stavy` and run `node ../stavy/scripts/init.mjs .`.
- **Updates you can trust.** `init` installs and updates. `.stavy/lock.json`
  records which files Stavy owns; an update replaces those, prunes stale ones,
  and skips any you edited. Put your own conventions in `.stavy/SKILL.local.md`
  and `.stavy/RULES.local.md`. See `docs/UPDATING.md`.
  **To do, if you installed before this release:** run the update once. It checks
  your installed files against the release named in `public/stavy/VERSION`, or
  lists the files that differ and asks for `--force` after you've reviewed them.
- **Canvas.** Pages without dimensions, sections (`pages[].group`), a site map
  with scenario arrows, card labels only for dimensions that vary, figures
  (`boards[].page` with image callouts).
- **Player.** Tour steps navigate client-side, with no reload. Tour deep links
  apply the step's dimensions. Hotkeys still work after clicking inside the app.
- **Inspector.** Assumes no CSS framework. Describe your design system in
  `viewer.inspect` (kits, token and type-scale patterns), or add a code adapter
  with `viewer.inspect.module`. See `docs/INSPECT-ADAPTERS.md`.
- **Viewport.** `viewer.viewport` sets the page size (default 1920×1080).
  `scan --width/--height/--dpr`.
- **Checks.** The schema accepts manifest `version` 0.1 and 0.2. `validate` warns
  loudly when ajv is missing (`--require-schema` makes that fatal). `scan`
  scrolls targets into view and prunes states you removed. The installed
  `scan.mjs` no longer crashes on a missing `lib/viewport.mjs`.
