# CLAUDE.md — GuestFlow

Working agreement between Adrien and Claude on the GuestFlow codebase.
This file is loaded into Claude's context for every session in this repo.

---

## 1. Project at a glance

**GuestFlow** is a web app to manage tourist accommodations: bookings, clients, properties, finances, devis (PDF quotes), Google Calendar sync, iCal sync/export.

- **Frontend:** React 19, Material UI 9, Recharts 3, React Router 8, Vite
- **Backend:** Node.js, Express 5
- **Database:** SQLite (better-sqlite3), auto-migrated on startup
- **Deploy:** versioned releases published by GitHub Actions on a tag; the running app installs them itself on the operator's click (`specs/hosting/self-update-and-releases.md`)

See `README.md` for setup, dev, and deployment details.

---

## 2. Working language

- **Conversation with the user:** French.
- **Code, comments, commit messages, PR descriptions, specs, docs:** English.

Never mix: a French commit or English chat reply is a bug.

---

## 3. Collaboration workflow

The default loop is **spec-driven, user-validated, implemented and reviewed by agents, merged by Claude on a green CI**
(delivery cycle set by the user on 2026-11-25, merge authorised on 2026-11-27).

### 3.1 Standard loop

1. **Discuss the need** in chat (French). Every question goes through `AskUserQuestion` (§3.4).
2. **Write the spec** (main Opus session) in `/specs/<domain>/<feature-name>.md` using `/specs/TEMPLATE.md`, and add its line to `/specs/<domain>/INDEX.md`. Present it for decision as a **summary**: an interactive, self-contained HTML page in `docs/specs/` when the UI/UX moves (its open decisions as multiple-choice questions, with a « Copier » button producing the summary of the choices), otherwise a summary in the chat.
3. **User validates the spec** (Status → `Approved`). No line of code before that. The spec's Architecture section is the implementation plan; no separate `ExitPlanMode` step.
4. **Implement — with Sonnet.** Delegate to an agent `model: "sonnet"` in an isolated worktree, briefed with the approved spec, the files to read, the decisions taken, what is excluded, the repo rules (tests, changelog fragment, `versions.d/` fragment for a plugin or the SDK it touches (the WordPress connector's goes in its repository) — never a version, architecture map — §10) and the validation to replay (§5.1).
5. **Review — with a fresh Opus agent**, given the diff and the spec, not our conclusions (or `/code-review`). Real problems are fixed before going further; when the UI moves, `DESIGN.md` « Before the PR » applies here.
6. **Pull request, CI, merge** (§5.1): Claude opens the PR, watches the CI, and squash-merges it once green; red → fix, push, repeat.
7. **Clean up** everything the session created (worktrees, servers, browsers, scratch files, merged local branch), then a one- or two-line recap to the user.

### 3.2 When to skip the spec

Genuinely trivial changes do not need a `/specs/` entry:

- Typo fixes
- Single-constant tweaks
- One-line obvious bugfixes
- Config adjustments with no functional impact

For these: commit, PR. When in doubt → write the spec.
Everything else (new feature, change in business logic, UI rework, schema change) requires a spec.

### 3.3 Autonomy boundaries

After spec validation, drive the implementation end-to-end without checking in for each step. Report concisely at the end. Pause and ask only if:

- A non-trivial decision wasn't covered by the spec.
- A discovery contradicts the plan (existing code conflict, missed dependency).
- A risky/destructive action becomes necessary (data migration with potential loss, dependency downgrade, force push).

### 3.4 Asking the user

**Every choice put to the user goes through `AskUserQuestion`** (2–4 options, recommended one first, labelled "(Recommended)") — approach, scope, naming, "A or B", "ship now or keep building". Never list options in prose for the user to pick from. Plain French prose only for free-form questions with no discrete option set.

---

## 4. Specifications (`/specs/`)

- **Location:** `/specs/<domain>/<short-kebab-name>.md`, versioned with the code. The name is unique across `specs/` (it is the spec's identity for the coverage script). Only Markdown lives in `specs/`: mock-ups and HTML summaries go to `docs/specs/`, studies and one-off reports to `docs/rapports/`. Method: `specs/README.md`.
- **Finding a spec — read the index, not the folder:** open `specs/INDEX.md` (domains, with keywords), then the domain's `INDEX.md` (one line per spec: what it governs, key code paths), then only the spec you need. Never grep the whole of `specs/` or open specs one after another to find the right one.
- **Index maintenance:** every commit that creates, deletes, renames or changes what a spec governs updates its line in the domain `INDEX.md` in the same commit. A spec replaced by a later one is deleted (git keeps it) and its citations redirected; one only amended is updated in place. After moving a spec or merging master into an old branch, `node scripts/rewrite-spec-paths.mjs <files>` fixes the stale paths in the files named (the `spec rules` job refuses a citation to a path that does not exist).
- **Template:** every spec uses `/specs/TEMPLATE.md`. Mandatory sections: Context, Goal, Functional Rules, **Architecture (Server / Client / API)**, Data Model, UI / UX, Test Plan, Out of Scope, Open Questions.
- **Architecture section is non-negotiable:** every spec must list explicitly which server layers (routes/controllers/models/middleware/utils/tasks/database) and which client layers (pages/components/hooks/services/utils/constants) are touched or created, with a one-line responsibility each. A reader should be able to picture the full code map before reading any code.
- **Write every code path in §4 from the repository root** (`server/src/domains/pricing/utils/x.js`, not `utils/x.js` or `x.js`); `npm run docs:check` fails on an abbreviated path in an `Approved` or `Implemented` spec (`specs/tech/architecture-docs-site.md` rule 4).
- **Status field:** `Draft` → `Approved` → `Implemented`. Keep it up to date.
- **The spec is the source of truth for *why*** a feature exists. Code answers *what*; the spec answers *why*.

### 4.1 Specs must stay in sync with the code — always

**Every user-requested change, whatever its size (a tooltip, an icon, a copy edit), updates the matching spec in the same commit or the same PR** — bug fixes that change observable behaviour, UX tweaks, scope changes, validation rules, API contract changes. A spec that lags behind the code misleads; a spec proved *wrong* matters even more to fix than the code.

Pre-commit checklist:
1. Find the spec in `specs/INDEX.md`; none → write one, even retroactively.
2. Route, endpoint, page, field, button or behaviour added/moved/removed → Functional rules, Architecture, API or UI / UX section.
3. Open Question resolved → move it to "Resolved" with the date and the choice.
4. Test count changed → update the Test plan counts.

Caught committing code without its spec? Fix it before moving on (follow-up commit on the same PR).

---

## 5. Git & branches

**Current policy (2026-11-27): Claude owns the full git pipeline — branch, commit, push, pull request (via `gh`) AND the squash-merge once the CI is green.** The user is told the outcome; they may still review any PR before it is merged by saying so.

### 5.1 What Claude does

For every spec retro-implementation:
1. **As soon as a spec is approved**, create the working branch from up-to-date `master` — in a separate worktree when the main tree is busy (another session, uncommitted work):
   ```bash
   git fetch origin
   git worktree add -b feature/<short-kebab-name> ../worktrees/<short-kebab-name> origin/master
   ```
2. **Implement** the spec on that branch (§3.1 step 4). The full suites run **locally** (step 5), not on GitHub (`specs/tech/ci-lite-local-proof.md`).
3. **Stage explicit files only** — never `git add -A` or `git add .`. List each file by path so secrets and accidental binaries can't slip in.
4. **Commit** with a Conventional Commit message in English (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`), scoped (`feat(settings):`, `feat(db):`) and bodied with bullet points describing what + why. Commits carry the user's identity only: no `Co-Authored-By` trailer and no « Generated with » line, in commits or PR bodies.
5. **Run `npm run verify`** (commit first, clean tree, Node = `.nvmrc`; `-- --base <ref>` when the PR base is not `origin/master`): everything `prepush` runs, then the full server, client, guest app, studio and control-plane suites, the isolated pass of the server tests the branch touches (each with only its plugins, in another day's time zone), and no E2E: the Playwright suites and the plugin removal matrix live in the `guestflow-e2e` repository (`specs/tech/e2e-repository.md`), run before a release and on demand. Green → it pushes the branch itself whenever `HEAD` differs from the remote branch and publishes the commit status `local/verify` on the tested SHA; red = fix, commit, run it again (a new commit has no proof). `npm run prepush` stays the fast subset (no full suites, publishes nothing) for intermediate checks.
6. **Create the pull request** with `gh pr create --base master` — English title (Conventional-Commit style) + a body summarizing what/why, the spec link, the review outcome and the test/verification status. One PR per repository per turn: branches of the same turn are merged into one before opening it.
7. **Watch the checks and merge in one background command** — never "wait for the notification, then merge". The pull request carries two checks: `ci lite` (the fast gates + the proof check, the only workflow a PR runs) and `local/verify` (the proof from step 5):
   `local/verify` is posted before the PR exists and `ci lite` appears about 10 s after `gh pr create`: `master` has no required status check, so a bare `--watch` returns at once with one check and the merge would skip the only check GitHub runs. **The merge therefore requires both names reported and `pass`** (same guard as the release skill, step 6):
   ```bash
   until gh pr checks <PR> --json name -q '.[].name' | grep -qx 'ci lite'; do sleep 5; done
   gh pr checks <PR> --watch --fail-fast && [ "$(gh pr checks <PR> --json name,bucket -q '[.[] | select(.bucket == "pass") | .name] | sort | join(",")')" = "ci lite,local/verify" ] && gh pr merge <PR> --squash --delete-branch
   ```
   **While a PR titled `release:` is open** (`gh pr list --state open --search 'release: in:title'`), merge nothing into `master` — the release proves one tree, once (`.claude/skills/guestflow-release/SKILL.md`); only a fix the release run itself needs, or an urgent fix the release skill's hotfix path names, is merged. Green → merged. Red → read `gh run view --log-failed` (`ci lite`) or rerun `npm run verify` (`local/verify`), fix, push, rerun the command. When `ci lite` went red only because the proof was missing or red, a green `npm run verify` on the same SHA re-runs that failed `ci lite` run itself (`gh run rerun --failed`): re-watch the checks, no new commit needed. A failure that is not the code's (infrastructure, missing secret, persistent flake) → stop and tell the user rather than work around it. Never `--admin`. When a PR's `ci lite` carries the Actions usage warning (month's runs or minutes at the ceiling), merge nothing more that day before telling the user (`specs/tech/ci-lite-local-proof.md` rule 18); the warning sits on a green check, so after each merge read it: `gh run view $(gh run list --workflow 'CI lite' --branch <branch> --limit 1 --json databaseId -q '.[0].databaseId') --log | grep -E 'Actions ce mois|Consommation Actions|##\[warning\]'` (GitHub's log shows a `::warning::` as `##[warning]`).
8. **After the merge**, return to an up-to-date `master` (`git checkout master && git pull`, or `git worktree remove` + `git worktree prune` for a worktree) and delete the merged local branch. A merge is **not** a release (§5.6).

### 5.2 What Claude does NOT do

- Push to `master` directly.
- Force-push anywhere.
- Merge a PR whose checks are not all `pass` (re-read just before merging), or with `--admin`.
- Cut a release, tag, or install one in production without being asked (see §5.6).
- Skip hooks (`--no-verify`), bypass signing, or amend pushed commits.
- Run destructive commands (`reset --hard`, `clean -f`, deleting a branch that is not merged) without explicit user instruction. Deleting the local branch of a PR Claude merged is part of §5.1 step 8.

### 5.3 Conventions

- **Branches:** `feature/<short-kebab-name>` for features, `fix/<short-kebab-name>` for bug fixes.
- **Target branch:** `master`.
- **Merge strategy:** **squash merge** (`gh pr merge --squash`). Keeps `master` history one-commit-per-feature.
- **Weekly full runs:** `unit-tests.yml` (Monday), `node-canary.yml` (Wednesday) and, in `guestflow-e2e`, `e2e.yml` (Monday) run on the main branch only; none runs on a PR or a push. They catch what differs between the Mac and Linux, and the release reads them before it tags (§5.6). The E2E and the removal matrix run on the Mac before every release (§5.6).
- **Release trigger:** the tag `vX.Y.Z` on `master` (see §5.6). There is no deployment branch any more.

### 5.4 Conflict / safety rules

- If `git pull` on `master` reports conflicts or a stale local state, **stop and ask the user** rather than auto-resolving with `--ours` or `--theirs`.
- If the working tree is dirty when a new spec starts, **stop and ask** — never auto-stash or auto-discard. The user may have in-progress work.
- If `git push` is rejected (e.g. someone pushed the same branch name), **stop and ask** — never `--force`.

### 5.5 Detecting whether a branch is already on `master` (squash-merge caveat)

**Squash merges give new SHAs: `git branch --merged` and ancestry checks lie, and a deleted remote branch proves nothing.** Before claiming a branch is merged, `git fetch origin` and check by **content** (`git grep` a distinctive snippet in `origin/master`, or find the squash commit by PR number). Content missing + branch gone = lost work: tell the user.

Full detail: [docs/agent/git-squash-merge-check.md](docs/agent/git-squash-merge-check.md).

### 5.6 Releases and production updates

- Production runs **published releases** (tag `vX.Y.Z` on `master`), cut with the **`/guestflow-release` skill** only; X is always the user's call.
- The release PR (three version bumps, the changelog fold, the rebuilt `docs/architecture/index.html` snapshot and the versions `apply-version-fragments.mjs` writes: plugins, SDK) is squash-merged like any other (§5.1 step 7), **only** once `ci lite`, `local/verify` and `local/e2e` are all reported and `pass`; it is opened as soon as its branch is cut and locks `master` for the other sessions until it is merged; but cutting a release stays the user's decision unless explicitly asked.
- **A release needs two proofs** on the released tree: `local/verify` (`npm run verify` here) and `local/e2e` (`npm run release` in `guestflow-e2e`: smoke, bare install, production build, plugin removal matrix — `specs/plugins/plugin-removal-resilience.md` rule 37). `release.yml` replays no suite: its `verify` job requires both (`specs/tech/e2e-repository.md` rules 10-11). A wrong E2E test is fixed in `guestflow-e2e` and only the E2E run again.
- Release notes are mandatory; the French `### Summary` digest (≤ 6 lines × 160 chars) is the one exception to §2.
- **Publishing is not deploying**: never trigger an install, never SSH into production to finish a release.
- **A pull request never sets a version of a plugin, the SDK or the WordPress connector**: it adds a fragment `versions.d/<plugin-id|sdk>--<category>--<slug>.md` (`versions.d/README.md`), the release deduces every version from the categories (`node scripts/apply-version-fragments.mjs --plan`, step 0 of the skill) and `check-plugin-versions --base` refuses a PR that skips the fragment or moves a version (`specs/plugins/release-versions-from-fragments.md`).
- **A plugin is not in this repository** (§5.7): its fragment goes in its own repository's `versions.d/`; here, `versions.d/` takes only the SDK. The WordPress connector has its own repository too (`guestflow-wordpress`, laid in `integrations/wordpress/`, `specs/site/wordpress-connector-repository.md`): a change and its `wordpress--…` fragment go there.
- **A release queue feeds the skill**: each session that merges a change or publishes a plugin appends its post-install checks (Claude's / the user's) and the plugin's lock entry to `release-a-venir.md` in Claude's auto-memory; the skill takes and empties it at step 0 and runs it once the user has installed the release (step 9b). The plugins to publish come from the plan; the lock entries of those already published come from the queue.
- **Never add `runs-on: self-hosted`** (security regression). The only allowed force-push is re-pointing a release **tag**.
- **The repository is public, the code is not free**: public for now because it keeps the CI simple, under a proprietary licence (`LICENSE`: reading only, no use, copy or distribution without written permission); going private is still planned. Never add an open-source licence header to a file, except the GPL WordPress plugins under `integrations/wordpress/`.

Full detail: [docs/agent/releases.md](docs/agent/releases.md).

### 5.7 Plugins — one repository each

`adn-dev-adrien/guestflow-plugin-<id>` (public, branch `main`), clones in `../plugins/<id>`; `scripts/plugins.lock.json` names the commit
GuestFlow uses (`specs/plugins/plugin-repositories.md`).

- **`node scripts/fetch-plugins.mjs`** lays them in `server/src/plugins/<id>` and `client/src/plugins/<id>`: run it in every new worktree and
  after a pull that moves the lock. **Never edit a laid folder**: edit the clone, then `fetch-plugins.mjs --local <id>=<clone>` to try it.
- **Update a plugin without a GuestFlow release**: commit in the clone with its `versions.d/<id>--<category>--<slug>.md`, then
  `scripts/publish-plugin.mjs prepare | check | publish <id> --repo <clone>`. **No pull request here**: the lock entry `publish` writes goes in
  the release queue (§5.6) and joins the next release PR. Claude publishes once `check` is green; installing stays the user's click.
- **A core test never lists a plugin's content** (migrations, tables, screens): it reads it from the plugin, or lives in its repository. One the plugin has
  rightly outgrown in the published release is declared in the clone, `outdated-core-tests.json` (`file`, `test`, `reason`), never waited for with a release
  (`specs/plugins/plugin-repositories.md` rule 6b); tell the user each entry and its reason.
- **A merge that stops on « modify/delete » under a plugin folder** (a branch older than the move): `scripts/carry-plugin-changes.mjs <from> <to>`
  takes the changes to the clones; commit them there, then move the lock.
- **A change that also touches the core or the SDK** still needs a release: core first, then the plugin.
- **In a plugin's clone, `npm test` before its pull request is merged** (the core kit, `specs/plugins/plugin-core-kit.md`); for a core not
  released yet, `npm run plugin:test -- <clone>` from GuestFlow.

## 6. Architecture

### 6.0 Core principle — **Fat backend, thin frontend**

The backend is the single source of truth and owns **all complexity**: business rules and calculations (finance, pricing, deposits, balances, occupancy, dates), data shaped for display (aggregates, derived fields, statuses, sorting, pagination), persistence, encryption, authoritative validation, domain formatting (invoice numbers, French date labels).
The frontend **renders and handles interaction only**: components, local UI state, input, UX-only validation hints, presentational formatting.

Refuse: totals/prices/balances computed in React, server rules re-implemented on the client "for performance", half-shaped payloads finished by the client. **If a rule could ever matter for correctness, audit or money, it lives on the server** — add an endpoint or a query parameter instead of client post-processing.

### 6.1 Backend (`server/src/`)

```
domains/<domain>/   One folder per domain (settings, clients, catalogue, pricing, reservations, payments, finance, emails,
                    devis, calendar, dashboard): routes/ (Express endpoints, thin), controllers/ (request handlers),
                    models/ (DB access, better-sqlite3), utils/, constants/, ports/
shared/         Cross-domain helpers with no DB and no domain knowledge (money, dates, text, CSV)
middleware/     Auth, roles, rate limits, request guards
plugins/        Plugin host and SDK; each plugin lives in its own repository and is laid here, ignored by git (§5.7)
tests/          Unit tests (node --test)
scheduledTasks.js  Background jobs
database.js     Opens the SQLite handle (pragmas, test isolation)
db/bootstrap.js Schema replay + boot migrations (migrations/), called by every entry point
index.js        Express entry (port 4000)
```

Routes stay thin. Business logic lives in controllers/models with unit tests.

**Boundaries (`specs/tech/architecture-boundaries.md`, checked by `npm run docs:check`):**
- **Order**, lowest first: `shared` → `database.js` → settings → clients → catalogue → pricing → reservations → payments → finance → emails → devis → calendar → plugin host → composition roots (`dashboard`, `index.js`, `plugins/index.js`, `middleware/`, `db/`, `migrations/`, `scheduledTasks.js`, `tasks/`, `server/scripts/`). A file imports its own domain and those below; an upper need goes through a port (`domains/<domain>/ports/`) wired by a composition root, or the event bus. A lazy `require` is an import. No import cycle.
- **One owner per table** (`tableOwners` in `docs/architecture/model.mjs`): only its `models/` write it; another domain reads it only through the owner's published read views (`read_<table>`), downward, an upward read going through a port of named functions (or an owner-written SQL fragment). **SQL only in `models/`, `db/`, `migrations/`.** Plugins write core data through SDK services only.
- **No source file above 1 500 lines.**
- **Ratchet:** `docs/architecture/baseline.json` lists the debt still tolerated; it only shrinks. **Never add a baseline entry to make a check pass** — fix the code. Touching a file in the baseline is the moment to take it out.

Full detail: [docs/agent/architecture-boundaries.md](docs/agent/architecture-boundaries.md).

**Legacy debt:** some routes still hold their logic (1000+ LOC files). A spec that touches such a feature extracts it into `domains/<domain>/controllers/<feature>Controller.js` + `domains/<domain>/models/<feature>Model.js` (helpers in `domains/<domain>/utils/`), with unit tests; the route keeps parse → call → return.

**No breaking change:** an endpoint whose signature or payload changes has its client updated in the same session — no broken state, no compat shim.

### 6.2 Frontend (`client/src/`)

```
pages/          Route-level views
components/     Reusable components — extract progressively
hooks/          Custom hooks
services/       API & business clients
utils/          Helpers
constants/      Enums, fixed values
styles/         Theme overrides
```

**Boundaries:** order kit (`components/`, `hooks/`, `utils/`, `constants/`) → shell (`services/http.js`, theme, navigation) → page groups → app (`App.jsx`). The kit imports no shell or page; the shell imports no page group; page groups never import each other (a shared piece moves to the kit). One API service per domain, `services/<domain>Api.js`. Same 1 500-line cap and ratchet as the server.

**Component extraction policy:** when a page grows large or repeats a UI block, extract a focused component into `components/`. See §7 "Component reuse".

---

## 7. Code conventions

### Design reference — `DESIGN.md`

**Before any UI work, read the root [`DESIGN.md`](DESIGN.md).** It is the self-sufficient design
reference of GuestFlow: tokens, named rules, interaction and motion, the « Before the PR » checklist.
It replaces the `apple-design` and `impeccable` skills on this repository — do not load them; run
`DESIGN.md`'s checklist instead of `/impeccable audit` + `polish`. Token source of truth stays
`client/src/theme.js`; a change there or to `specs/design-system/design-system-reference.md` updates `DESIGN.md`
in the same PR.

### General

- No dead code, no commented-out blocks, no "// removed for X" markers.
- No comments restating what the code does. Only add a comment when the *why* is non-obvious.
- Prefer editing existing files over creating new ones.

### React

- **Render, don't compute** (§6.0): a `reduce`, `groupBy`, price/date math or status derivation in a component means a missing endpoint.
- Match existing patterns (MUI components, hooks, function components).
- Keep new components small and focused; lift state up when shared.
- French UI strings stay in `client/src/constants/` or co-located near the page that uses them — never hardcode in the middle of JSX if reused.
- Local UI state only (modals, tabs, form drafts). Anything that survives a reload or matters for correctness belongs on the server.

### Component reuse — extract early, specialize through composition

**Visual consistency comes from the shared library in `client/src/components/`, not from copy-pasted MUI.** If a UI block could appear on more than one page, extract it as a generic component named by *what it does* (`StatusBadge`, not `SettingsKeyField`), with a JSDoc header listing its props. Reuse the existing ones (`ConfirmDialog`, `FormDialog`, `TableCard`, `DataPageScaffold`, `PageActionBar`…) instead of rolling your own. Every spec says in « Architecture — Client » which components it consumes or creates.

Full detail: [docs/agent/component-library.md](docs/agent/component-library.md).

### Page layout — sticky action bar (`PageActionBar`)

**Every page uses `<PageActionBar>`** (`client/src/components/PageActionBar.js`) at the top: sticky under the AppBar, icon-only buttons with French tooltips, touch targets ≥ 44 px, order `[Back] [Title] … [center] … [actionsBefore] [Save] [Cancel] [actionsAfter]`. Omit `onSave` / `onCancel` on read-only pages.

Full detail: [docs/agent/page-action-bar.md](docs/agent/page-action-bar.md).

### Responsive design — non-negotiable

**Every screen must work on both desktop and mobile.** GuestFlow is used in the field on phones as much as in the office on a laptop.

- Use MUI's responsive system: `sx={{ display: { xs: 'block', md: 'flex' } }}`, `Grid` with breakpoint props, `useMediaQuery` for branch logic when unavoidable.
- Test every UI change at three breakpoints: mobile (≤600px / `xs`), tablet (~900px / `md`), desktop (≥1200px / `lg`).
- Dialogs: use `fullScreen={isMobile}` on small screens (`useMediaQuery(theme.breakpoints.down('sm'))`).
- Tables: prefer cards or stacked rows on `xs`; reserve true `<Table>` for `md+`. If you must keep a table, allow horizontal scroll inside a contained wrapper.
- Buttons that sit side-by-side on desktop should stack vertically (`flexDirection: { xs: 'column', sm: 'row' }`) and become full-width on `xs`.
- Padding/spacing: reduce on `xs` (`p: { xs: 1.5, sm: 3 }`).
- Touch targets: minimum 44×44px (MUI defaults are usually fine; double-check icon-only buttons).
- No horizontal scroll on `xs` ever (except inside an explicitly scrollable container).

**Spec requirement:** the UI/UX section of every spec touching the client must describe mobile behavior explicitly when it differs from desktop. The manual test plan must include at least one mobile check.

### Backend

- Thin routes → controllers → models
- Validate inputs at boundary
- Use better-sqlite3 prepared statements

### Robustness

- **Pragmatic by default:** handle realistic error cases (user input, network, DB constraint violations). Do not add fallbacks for impossible states.
- **Strict for finance & reservations:** payment amounts, dates, deposits, and balance calculations must validate inputs and round consistently. Data integrity > ergonomics here.

---

## 8. Database

### Migrations

- `server/src/schema.sql` is the full schema; a change to it comes with a boot migration for the existing rows, run on startup from `server/src/db/bootstrap.js` (a file or step of `server/src/migrations/`; idempotent). Boot migrations are pruned once the only instance (production) has run them; `schema.sql` is the full schema.
- **Before** any schema change, verify:
  - No existing data is lost or silently corrupted.
  - Default values are sensible for existing rows.
  - The migration is added under `server/src/migrations/` and listed in `server/src/db/bootstrap.js`.
- Document data-affecting changes in `CHANGELOG.md` under a `Migration` note.

### Encryption

- Sensitive fields (Google OAuth refresh token + calendar id, SMTP password, Qonto tokens, Météo-France key) are AES-256-GCM encrypted at rest via `settingsModel`'s `ENCRYPTED_COLUMNS` (shipped by Bloc S / security-auth-encryption). Any new stored secret must join that list.
- Key auto-generated in `server/.env.local` on first run.
- **Never** log or commit decrypted secrets. **Never** commit `.env.local`.

---

## 9. Testing

### Server unit tests — required

Any new or modified **server-side business logic** (calculations, rules, validations, finance, pricing, date logic) MUST ship with a unit test.

- Runner: Node built-in (`node --test`)
- Location: `server/src/tests/*.test.js`
- Run: `cd server && npm test`

### Tests not required for

- Pure styling changes
- Trivial copy edits
- Bug fixes that only adjust constants
- Pure plumbing / routing wire-up with no logic

### One test file per subject — never append to a shared suite

**A feature's tests go in their own file, never at the end of an existing suite** (avoids merge conflicts): server `server/src/tests/<feature>.unit.test.js`, client `__tests__/<Component>.<subject>.test.jsx`, shared fixtures in a sibling non-test module. Never resolve such conflicts with a `.gitattributes` union merge.

Full detail: [docs/agent/testing.md](docs/agent/testing.md).

### UI verification — required for UI changes

Before marking any UI-touching task as done:

1. `npm run dev`
2. Exercise the feature in the browser (happy path + at least one edge case)
3. Watch for regressions on adjacent features
4. Report what was tested

If visual testing is impossible (no browser available, blocked port, etc.), **say so explicitly** — never claim success on an untested UI change.

---

## 10. Documentation

### Changelog (required for every merged change) — use fragments, NOT direct edits

**Never edit `## [Unreleased]` in `CHANGELOG.md`.** Each change adds one fragment `changelog.d/<category>--<branch-unique-slug>.md` (bullets only, no heading; `<category>` ∈ `added | changed | fixed | removed | migration`), so parallel branches never conflict. Convention: `changelog.d/README.md`; preview: `node scripts/build-changelog.mjs`. No `summary` fragment: the operator digest (§5.6) is written at release time.

### Architecture map (required when a file, component or container is added, moved or removed)

`docs/architecture/model.mjs` maps every analysed file to exactly one component and holds the hand-written C4 levels and sequence diagrams (`specs/tech/architecture-docs-site.md`). In the same PR as the change: update the model, then run `npm run docs:check` — it is a gate of `npm run prepush`/`verify` and of `ci lite`. A spec's §4 must also cite paths that exist. `npm run docs:open` shows the map built from the working tree; the committed `docs/architecture/index.html` is refreshed by the release skill, never by hand.

### README.md (major changes only)

Update `README.md` only for: new tech, deployment changes, headline features worth promoting, or breaking changes in setup.

### Specs

The spec in `/specs/` is the canonical "why" — it does not need to be mirrored into README or comments.

---

## 11. Communication style

Concise by default: 2–3 sentences after a task (what changed, what's next), one-line updates at key moments, no narration. Detailed only for trade-offs, surprising discoveries and architectural decisions. File references as clickable markdown links: `[database.js:42](server/src/database.js#L42)`.

---

## 12. Quick command reference

| Action | Command |
|---|---|
| Install all | `npm install && npm run install:all` |
| Dev (both) | `npm run dev` |
| Dev server only | `npm run dev:server` |
| Dev client only | `npm run dev:client` |
| Server tests | `cd server && npm test` |
| Build client | `cd client && npm run build` |
| Reset DB | `rm server/guestflow.db` |
| Stop dev servers (free ports 3000/4000) | `npm run stop` |
| Prod logs | `pm2 logs guestflow` |
| Cut a release | `/guestflow-release X.Y.Z` (skill) |
| Preview the changelog | `node scripts/build-changelog.mjs` |
| Verify before a push (full suites, publishes the proof) | `npm run verify` |
| E2E on demand (in `../guestflow-e2e`) | `npm run e2e` · `e2e:bare` · `e2e:prod` · `removal:all` |
| E2E proof of a release (`local/e2e`) | `npm run release` in `../guestflow-e2e` |
| Fast pre-push subset | `npm run prepush` |
| Update log (prod) | `~/guestflow/logs/update-<version>-<ts>.log` |
| Prod status | `pm2 status` / `pm2 describe guestflow` |
