# Architecture documentation site — C4 model, coupled with the specs

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/architecture-docs-site` |
| **Created** | 2026-12-14 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary for review** | `docs/specs/2026-12-14-architecture-docs-site.html` (interactive mock-up, choices made 2026-12-14) |

---

## 1. Context

GuestFlow has grown to ~390 specs, 37 route files, 58 controllers, 72 models, 440+ utils, a server
plugin system (~20 plugins), a guest app, a studio app, a control plane and WordPress plugins.
Nothing shows how these pieces fit together. The specs answer *why* a feature exists; no document
answers *where* it lives and *what it talks to*. Finding the code of a feature means grep or the
local graphify graph, which is neither human-readable nor committed.

## 2. Goal

One browsable architecture documentation of the whole repository, following the **C4 model**
(Simon Brown). A click on a box opens the level below:

| Level | C4 name | What it shows |
|---|---|---|
| L1 | System context | GuestFlow, its people (operator, guest, accountant) and the outside systems (OTAs, Qonto, Mollie, Google, SMTP, Sowel, GitHub Releases, WordPress site). |
| L2 | Containers | Management app, API, SQLite, scheduled tasks, server plugins, guest app, studio app, control plane (server + client), WordPress plugins. |
| L3 | Components | Inside a container: one component per business domain (API: Reservations, Finance… ; client: page groups ; plugins: one per plugin). |
| L4 | Code | Module diagrams (routes served, exported functions, `require`/`import` edges, DB tables read/written), the entity-relationship diagram of the component's tables, and hand-written sequence diagrams of the key flows. |

Every box links to the specs that shaped it; every spec lists the boxes it touches. The
documentation stays current by construction: what code can tell is generated, and a blocking check
refuses a change that leaves the hand-written part wrong.

## 3. Functional rules

1. **Two sources, one site.** `docs/architecture/model.mjs` (a plain ES module, commented, no
   dependency) holds what code cannot tell: L1 people and external systems, L2 containers and their
   protocols, the L3 grouping of files into components with a one-line responsibility each, and the
   sequence diagrams. Everything else (modules, exports, dependency edges, tables touched, ER
   diagram, line counts) is extracted from the code by `scripts/architecture/`.
2. **Every analysed file belongs to exactly one L3 component.** Mapping is by path globs in
   `model.mjs`. A file matched by no glob, or by two components, fails the check with the file path
   and the fix to make. Analysed files: `server/src/**/*.js`, `client/src/**/*.{js,jsx}`, the guest
   and studio apps' sources, `control-plane/{server,client}/src/**`, `integrations/wordpress/**/*.php`,
   excluding tests, `node_modules`, build output and vendored code. **No catch-all**: no component
   claims a whole source tree (`server/src/domains/settings/utils/**`, `client/src/pages/**`, `control-plane/server/src/**`);
   a new util, route, page, plugin folder or control-plane file is unmapped until someone places it.
   The shared-UI kit holds the generic `components`, `hooks`, `utils` and `constants` folders of the
   management app (never `pages` or `plugins`); the server's shared utilities and the control plane's
   core are explicit file lists. **Precedence is a declared, ordered list**, `precedence` in `model.mjs`,
   one list of component ids per container, winner first. When several components of the same
   container claim a file and the container's list names every one of them, the one listed first
   owns it. Two components in different containers, a container without a declared list, or a
   claimant missing from the list still fail with both names. Explicit `except` globs remain for
   one-off carve-outs. `docs:check` also fails on a precedence list naming an unknown component.
3. **Specs are coupled automatically.** A spec is linked to a component when its §4 Architecture
   section (or its domain `INDEX.md` line's `Code:` paths) cites a file of that component.
4. **A dead or abbreviated spec path fails the check** when the spec's status is `Approved` or
   `Implemented`. Every path it cites in §4, and every path of its `INDEX.md` `Code:` line, must be
   **written from the repository root** (`server/src/utils/x.js`) and match a file, a directory or a glob.
   A root-anchored path resolves **exactly**: no layer folder is prepended and no suffix is tried, so
   `server/src/routes/fleet.js` stays dead even though `control-plane/server/src/routes/fleet.js` exists.
   An **abbreviated** path (`utils/x.js`, a bare `x.js`) also fails, even when it would resolve, and the
   message names the spec, the token and the root-anchored spelling when there is only one (« write it
   from the root: `server/src/utils/x.js` »), or lists the candidates when several layers share the name.
   Specs in `Draft`, `Superseded` or any other status only warn (the site shows the warnings on the spec
   page). **Owner decision 2026-12-14**: the abbreviated paths were rewritten as root paths in one pass
   (a spec's `~~`struck`~~` citation of a gone file stays exempt), then this rule became blocking.
   A brace glob (`x/{a,b}.js`) is read like any path: **every** alternative must resolve. An `INDEX.md`
   `Code:` line whose id matches no spec file is an error naming the line.
   **`(planned)` marker** (owner decision 2026-12-14): a token followed right after its closing backtick by
   ` (planned)` cites a file a later phase will create. Rule 4 accepts it while the file does not exist and
   **fails once it exists** (« created — drop the (planned) marker »); it must still be written from the root.
   Strike-through keeps meaning « deleted ».
   **Not citations**: a path in the same table cell or clause as an explicit gone-marker (« removed »,
   « deleted », « renamed », « no longer », « legacy »…, or struck through `~~`x`~~`; the marker is read in
   the prose, never in a backticked token, a capital HTTP `DELETE` is not one, and neither are a bare « was »,
   « replaces », « migrated » or « moved »), a table row of another repository (`| solio-site | … |`),
   runtime or build output (`e2e/.auth/`, `playwright-report*/`, and `build/` / `dist/` only under `client/`,
   `control-plane/client/` and a plugin app (`server/src/plugins/<id>/apps/<app>/`), a whole segment only, never `build.mjs`) and
   `changelog.d/` fragments (the release folds and deletes them). **Exemptions**, each narrow and tested:
   (a) a bare name that is a tracked file at the repository root (`README.md`, `package.json`,
   `release.sh`) counts as anchored; (b) a single-segment folder equal to a layer label of
   `specs/TEMPLATE.md` §4 (`pages/`, `components/`, `hooks/`, `services/`, `utils/`, `constants/`,
   `styles/`, `routes/`, `controllers/`, `models/`, `middleware/`, `tasks/`) is a label, not a path;
   (c) other repositories, by explicit prefix only: `integrations/wordpress/solio-site/…` (private, not
   tracked) and `sowel-core/`, `sowel-plugin-*/`, `sowel-recipe-*/`; (d) the deploy and runtime files of the
   host, an explicit list: `current/`, `releases/`, `data/`, `uploads/`, `logs/`, `backups/`, `sites/`
   (the bare segment alone, or under `~/guestflow/` or `/home/…`; `server/src/data/x.js` is checked like any
   path), `plugins-dist/`, `ecosystem.config.js`, `prometheus.yml`, `manifest.txt`, `seed.json`,
   `rules/adn-rules.yml`; (e) tokens that are not paths: an extension alone (`.js`, `.user.js`), a scoped
   package (`@acme/…`), a `module.member` reference (`utils/occupancy.validateAvailability`) **only when
   the prefix plus `.js`/`.jsx`/`.mjs` is a file** (a root-anchored token is checked before any
   exemption: `server/src/nope/hero.jpg` stays dead). One extension list (`CODE_EXT` in
   `scripts/architecture/specs.mjs`) decides what is a code path for both the reader and the check; (f) a bare glob (`*.test.js`) is read over base names: it
   passes when it matches a file, fails in an `Approved`/`Implemented` spec when it matches nothing and
   is quiet in any other status. A folder that resolves to more than 40 files links no box (too broad to
   say anything).
5. **Sequence diagrams are checked, not trusted.** Each sequence in `model.mjs` names its
   participants by model id (person, external system, container, component) or by file path, and
   each message by the function it calls when there is one. An unknown id, a missing file, a function
   not declared in the target file, or — when the sender is a file — a function the sender file neither
   calls, imports, reads as a property nor defines, fails the check. « Declared in the target file and
   referenced by the caller file » (not « exported »): factory methods are declared, never exported by
   name. A message that crosses HTTP (a WordPress proxy to the public API) carries `http: true`: it is
   not a call, so only the target is verified. First four sequences: direct booking from the website,
   online payment of a link, iCal import with the anti-overbooking guard (parse with `parseIcsEvents`,
   judge with `heldStays` and `classifyBookingEvent`), self-update from a GitHub release.
6. **Output is one self-contained HTML file**: no font, script, style or image fetched from the
   network; it opens from disk, offline, in Safari, Chrome and Firefox.
7. **The check is blocking.** `npm run docs:check` (rules 2–5) runs as a gate of `npm run prepush`
   (therefore of `npm run verify`) and as a step of the `ci lite` job. It does not compare the HTML
   with the code: the committed HTML is a release snapshot (rule 8), so two parallel PRs never
   conflict on it.
8. **The committed snapshot is refreshed at each release.** `docs/architecture/index.html` is
   rebuilt by the `/guestflow-release` skill (folded into the release PR) and shows the version and
   date it was built from.
9. **Local reading, always current, without GitHub.** `npm run docs:open` builds the site from the
   working tree into a git-ignored file and opens it in the default browser (`open` on macOS,
   `xdg-open` on Linux, `start` on Windows). `npm run docs:build` builds without opening.
10. **GitHub Pages publication is ready but dormant.** A workflow publishes the site built from
    `master`, started by hand (`workflow_dispatch`). It is gated on the repository variable
    `ARCH_DOCS_PAGES == 'true'`, so it never publishes (and costs no Actions minutes) until Pages is
    enabled after the GitHub ticket is resolved. Runs never cancel one another
    (`cancel-in-progress: false`: a publication in flight finishes). The workflow holds
    `contents: read`; `pages: write` and `id-token: write` are granted to the deploy job only, the
    build job has no write permission.
    *Amended 2026-12-21* ([`ci-lite-local-proof`](ci-lite-local-proof.md) rule 24): the `push` trigger
    on `master` (analysed files, `docs/architecture/`, `specs/`, `server/scripts/**`, `package.json`)
    is removed: it created 51 of the 109 runs from 13 to 21 December, all skipped, and a skipped run counts in the month's
    consumption. It comes back in the pull request that enables Pages.
11. **Navigation.** Click a box → animated zoom into its level; breadcrumb and level pills to go
    back; `⌘K`/`Ctrl+K` search across boxes, modules, functions, tables, sequences and specs; deep
    links in the URL hash (`#/api/reservations`) restored on load and on `hashchange`; spec pages
    rendered inside the site (status, title, rules list, linked boxes).
12. **Mobile.** The diagram keeps its legibility: on narrow screens it scrolls horizontally inside its
    frame; the detail panel moves below. No horizontal scroll of the page itself.
13. **Readable at scale.** A level never draws more boxes than fit legibly: components with many
    modules list them in a collapsible panel and draw only the top modules by inbound edges; a module
    shows its exports, internal functions fold behind "+ N more".
14. **The delivery loop gains a step.** `CLAUDE.md` (§3.1 standard loop and §10 documentation) and
    `specs/TEMPLATE.md` §4 state it: when a file, component or container is added, moved or removed,
    update `docs/architecture/model.mjs`; run `npm run docs:check`.

## 4. Architecture

### 4.1 Build tooling (new, `scripts/architecture/`)
- `scripts/architecture/build.mjs` — CLI: `--check` (rules 2–5, exit code), `--out <file>`, `--open`; orchestrates load → extract → link → render.
- `scripts/architecture/extract.mjs` — static parse (no `require` of app code): CommonJS/ESM exports and imports, Express route declarations, SQL table names in statements, PHP classes and methods, `server/src/schema.sql` + `server/src/database.js` tables, columns and foreign keys.
- `scripts/architecture/specs.mjs` — reads `specs/**/*.md` (title, status, numbered §3 rules, §4 paths) and `specs/*/INDEX.md` `Code:` paths (with their gone-markers, for rule 4).
- `scripts/architecture/check.mjs` — pure functions for rules 2–5, returning actionable messages.
- `scripts/architecture/render.mjs` + `scripts/architecture/template/` — HTML, CSS and client JS of the site (layout of the SVG diagrams, zoom, search, panels), data embedded as JSON.
- `server/src/tests/architecture-docs-*.unit.test.js` — unit tests (node --test, home of the repository tooling meta tests) citing this spec's rules, one file per subject.

### 4.2 Documentation (new, `docs/architecture/`)
- `docs/architecture/model.mjs` — the hand-written model (rule 1).
- `docs/architecture/index.html` — release snapshot (rule 8).
- `docs/architecture/README.md` — how to read, how to update the model.
- `docs/architecture/.build/` — git-ignored local output of `docs:open` / `docs:build`.

### 4.3 Repository wiring
- `package.json` — `docs:build`, `docs:check`, `docs:open`.
- `scripts/prepush.mjs` — gate `docs:check`.
- `.github/workflows/ci-lite.yml` — step `docs:check`.
- `.github/workflows/architecture-docs.yml` — dormant Pages publication (rule 10).
- `.claude/skills/guestflow-release/SKILL.md` — rebuild the snapshot in the release PR (rule 8).
- `CLAUDE.md`, `specs/TEMPLATE.md` — the new step (rule 14). `specs/tech/INDEX.md` — this spec's line.
- `.gitignore` — the local build output of `docs:open`.

### 4.4 Server / client
No runtime change.

## 5. Data model
None.

## 6. UI / UX
See the mock-up in `docs/specs/2026-12-14-architecture-docs-site.html`: sober, light and dark,
system fonts, C4 colour code (people dark blue, system blue, containers mid blue, components light
blue, externals grey, modules blue outline, tables amber outline), detail panel on the right
(below on mobile) with the linked specs.

## 7. Test plan
### Unit tests (`server/src/tests/architecture-docs-*.unit.test.js`)
- Extraction on fixtures: CommonJS and ESM exports, Express routes, SQL tables, PHP classes, schema foreign keys.
- Rule 2: unmapped file and doubly-mapped file fail with their path; no catch-all (a brand-new util, page, plugin folder, route is unmapped on the real model); precedence resolves inside one container only; mailers, plugin guards and migrations land in their true domain; `a/**/b.js` does not match `a/xb.js`.
- Rules 3–4: spec linked through §4 and through `INDEX.md`; dead path fails for `Implemented`, warns for `Draft`; a brace glob needs every alternative; the `(planned)` marker (accepted while missing, fails once created); an `INDEX.md` `Code:` line of an unknown id fails; solio-site / Sowel / `build` / `dist` / host runtime folders are exempt only under their explicit prefix; `module.member` only when the module file exists; the gone-marker is read in the prose only (`moved` and an HTTP `DELETE` are not markers); a root path resolves exactly (no suffix fallback onto another layer); an abbreviated path fails for `Approved`/`Implemented` with its root-anchored suggestion (or the candidates), warns for `Draft`, and fails on an `INDEX.md` `Code:` line; a struck-through path passes; each exemption (root file, layer label, other repository and deploy files, extension / package / `module.member`, bare glob) and a glob matching nothing; gone-markers are clause-local; `changelog.d/` fragments are exempt while `build.mjs` is not.
- Rule 5: unknown participant, missing file, function no longer declared, caller file that never references the function each fail; an `http: true` hop is exempt; the extraction records what a file references.
- Rule 6: built HTML holds no `http(s)://` resource reference (`src=`, `href=` for stylesheets, `@import`, `url(`). A spec title holding `</script><b>` and U+2028 round-trips through the embedded JSON with a single closing data script tag.
- Rule 10: the Pages workflow's triggers, `cancel-in-progress: false`, write permissions on the deploy job only.
- A tracked file missing on disk is skipped with a warning, not a crash.
- `docs:check` passes on the real repository.

Implemented: 5 files, 66 tests (`architecture-docs-extraction` 10, `-mapping` 10, `-specs` 27, `-sequences` 9, `-render` 10 — the counts of the last run are in the PR).

### Manual verification
Build, open from disk offline in Safari at desktop and 390 px widths: drill L1 → L4 on three
branches (API Reservations, a client page group, a plugin), back through the breadcrumb, `⌘K`
search, a deep link, a sequence diagram, a spec page.

## 8. Out of scope
- Documenting the Sowel repository or the solio-site theme internals (external boxes only).
- Rewriting existing specs, beyond fixing dead paths the check reveals.
- Enabling GitHub Pages (after the GitHub ticket).

## 9. Open questions
Resolved 2026-12-14 (owner decisions after the first review):
- Abbreviated spec paths (~850: `utils/x.js`, bare names) → stay warnings in the first PR; a follow-up PR rewrites them as root-anchored paths, then rule 4 blocks for all (rule 4).
- Release PR merge authorisation → widened to include the rebuilt `docs/architecture/index.html` snapshot (the release skill already folds it in); `CLAUDE.md` §5.6 aligned.
- Rule 2 catch-alls → removed (`shared-utils`, `ui-kit`, `cp-core` were `**`); precedence is a declared list per container (rule 2).

Resolved 2026-12-14, done in the follow-up PR (`chore/spec-paths-anchored`):
- Abbreviated paths rewritten from the root in the Approved/Implemented specs (ambiguous names read sentence by sentence, gone files struck through, `solio-site` files anchored under `integrations/wordpress/solio-site/`); rule 4 now fails on an abbreviated path in §4 and on `INDEX.md` `Code:` lines, with the exemptions listed in the rule. `CLAUDE.md` §4 and `specs/TEMPLATE.md` §4 say paths are written from the root.

Resolved 2026-12-14 (mock-up choices + follow-up):
- Rule 4 review fixes (2026-12-14, same PR): a root-anchored token is checked before any exemption; brace globs checked per alternative; the gone-marker is read in the prose (about 27 abbreviated or dead paths, and about 22 hidden by « moved », were then anchored or struck through); `solio-site`, Sowel, `build`/`dist` and host runtime folders exempt only under an explicit prefix; unknown `INDEX.md` ids fail; one extension list.
- `(planned)` marker → a token followed by ` (planned)` cites a file a later phase will create: accepted while missing, failing once created (« drop the (planned) marker »); strike-through keeps meaning deleted. Applied to the phase-gated files of `specs/tech/test-suite-overhaul.md` §4 and to `SasOptionSchedulingPage.jsx` (rule 8, deferred) in `specs/options/unscheduled-card-option.md`.
- Rule 4 scope (at implementation) → root-anchored paths block (6 dead ones found and fixed in 5 specs), abbreviated ones (~850) warn; see rule 4.
- Hosting → GitHub Pages + committed file; Pages workflow ready, enabled later; local `docs:open`.
- Enforcement → blocking check in prepush/verify and `ci lite`.
- L4 → modules + ER schema + hand-written, checked sequences.
- Scope → the whole repository. Language → English. Spec coupling → automatic by paths.
- Committed HTML refresh → at each release (no conflicts between parallel PRs).
- Model format → `model.mjs` rather than YAML: no new dependency, comments allowed.
