# Plugin repositories — one repository per plugin, updated without a GuestFlow release

| Field | Value |
|---|---|
| **Status** | In progress — on the integration branch: lot 1 (registry), the lock file, and the 23 plugins moved to their repositories |
| **Branch** | `inte/plugin-repositories` |
| **Created** | 2026-12-29 |
| **Author** | Adrien |
| **Related PR** | |

---

## 1. Context

The owner wants every plugin in its own repository, and updated without a GuestFlow release (2026-12-29).

Measured that day on `master`:

- The 23 plugins live in this repository. In production (v4.41.0) every installed plugin is `bundled`: it moves only
  with a release.
- The update path exists (`plugins-phase-4-registry.md`): signed index, install, update, rollback, « Mettre à jour » on
  the Plugins page. It has no server: `console.guestflow.fr` does not resolve and production has no
  `GUESTFLOW_REGISTRY_URL`.
- The shipped code of a plugin is already isolated: its server reaches the SDK and the frozen `coreModule()` list, its
  client reaches the SDK. **The ties are in the tests and the tools**: plugin suites load core models and fixtures, 528
  core test and client files name a plugin path, and the removal matrix, the package build and `verify` expect the folders.
- Of the last 29 changes to the four booking-intake plugins (two months), 27 also changed shipped files elsewhere,
  often the SDK.

## 2. Goal

A plugin is changed, versioned and published from its own repository, and the operator installs the new version from the
Plugins page without a GuestFlow release.

## 3. Functional rules

### 3.A The registry

1. **Laid out like Sowel's** (owner's choice, 2026-12-29): everything is public, each package is an asset of a GitHub release,
   and the list of versions lives in the core repository. Here the list is `index.json` and `index.json.sig` on a dedicated
   branch `plugin-registry` of this repository, read over https as plain files. *Two differences with Sowel:* the list is
   signed (phase 4 rule 6), and it is a branch, not a file of `master`, so that publishing needs neither a pull request
   nor a GitHub Actions run. The console keeps its own registry for managed spaces.
1b. **An entry names its package's address.** `url` is optional: without it the instance builds the address as today (the
   console's registry). With it, the address must be an asset of a release of an `adn-dev-adrien` repository on `github.com`;
   the single redirect GitHub answers is followed only to a `githubusercontent.com` host, over https. Size, SHA-256 and
   content are checked as before. Every other redirect stays refused.
2. **Its own key.** The index is signed with an Ed25519 key made for it, kept on the owner's Mac beside the release key,
   never in a repository nor in GitHub. The production instance receives the URL and the public key once, in its
   environment, by the operator or with their explicit agreement.
3. **A published version never changes.** Publishing refuses an existing `id@version`, and never replaces a release asset. It builds the tip of
   `origin/master` with the locked dependencies, refuses files git ignores, an index above the size an instance reads (an entry
   keeps the changelog of ten versions, the package all of it), and an index branch that lost the last commit pushed from the
   owner's Mac. While the SDK has unreleased changes, it asks for an explicit review: a range cannot tell them apart. A bad version is withdrawn from
   the index; the instance that runs it can go back to the previous one (phase 4 rule 16).
4. **Publishing is not installing.** Claude publishes once the checks of rule 6 are green (owner, 2026-12-29). The operator clicks « Mettre à jour »; nothing updates by itself (phase 4 P25).

### 3.B The plugin repository

5. **One public repository per plugin**, `guestflow-plugin-<id>`: `manifest.json`, `server/`, `client/`, their tests, its web apps
   if any, a changelog, and the proprietary `LICENSE`. It starts from one import commit naming the commit it was taken from;
   the earlier history stays in this repository.
   **Sans test** — the content of the other repositories.
5b. **Publishing from a plugin's repository.** `prepare`, `check` and `publish` of `scripts/publish-plugin.mjs` take `--repo <clone>` for a
   locked plugin (refused without it, and with it for a plugin still in git). `prepare` applies the clone's own
   `versions.d/<id>--<category>--<slug>.md` fragments to its manifest. `check` lays a copy of the clone in the GuestFlow tree, runs
   rule 6 (its web apps' own suites and first-load budget included), then lays the locked version back, whatever happened. It also refuses, on the lines added since the plugin's previous `v*`
   tag (its first commit when it has none; a shallow clone is refused), a test date the calendar will pass and a schema probe: the gates `verify` cannot run on
   a moved plugin. `publish` builds the clean tip of the clone's `origin/main`, in a clean GuestFlow tree (the lock of a previous publication aside) at `origin/master`
   (`--core-ref <ref>` names another branch, for the integration branch only); the release `v<version>` is one of the plugin's repository.
   It then writes the new version, commit and SHA-256 in `scripts/plugins.lock.json`.
   _(2026-12-30, owner)_ Publishing a plugin opens no pull request in GuestFlow: an instance reads the registry, not the lock. The entry waits in
   the release queue and joins the next release PR; until then GuestFlow's own tests run with the previous version.
6. **It is tested inside GuestFlow.** There is no separate SDK package: the plugin's check lays its working tree over a
   checkout of GuestFlow, then runs the plugin's suites and the core tests that name it. It runs against the
   **released version production runs** and against `master`; both must pass to publish.
6b. **What a plugin holds never waits for a GuestFlow release** (owner, 2026-12-31). A core test does not list a plugin's content (its migrations, tables,
   screens): it reads it from the plugin, or lives in the plugin's repository. A published release cannot be corrected, so a core test the plugin
   has rightly outgrown is declared in the plugin's repository, in `outdated-core-tests.json`: `[{ "file", "test", "reason" }]`, the file from
   GuestFlow's root, the test's exact name (a subtest by its own name; a client test in a `describe`, as Vitest prints it: « suite > test »). `check` and `publish` read the failures of that file: each entry answers for one of them, printed
   with its reason, and any other failure still refuses the plugin. An entry whose test passes in both trees, or exists in neither, is refused: it is deleted. A plugin's own tests cannot be declared.
   The names of the migrations production has run are pinned in the plugin's own tests, no longer in the core.
   Claude tells the owner of each entry and its reason. Rule 12 stands: a plugin that calls something the released core lacks waits for the release.
7. **Checked on the Mac, no GitHub Actions** in the plugin repositories, like `verify`
   (`specs/tech/ci-lite-local-proof.md`): 23 more workflows would exceed the monthly ceiling.
   **Sans test** — the absence of a workflow in the other repositories.
   What each repository runs on the Mac before a merge is `npm test` in the core kit (`plugin-core-kit.md` rules 4-10).
7b. **What lot 1 publishes comes from `master`**: a plugin still in this repository is published from a merged commit. Its pending
   `versions.d/` fragments are applied in a pull request that holds nothing but the manifests `prepare` writes and the fragments it deletes, the one exception to
   `release-versions-from-fragments.md`; the package is a release `plugin-<id>-v<version>` of this repository, a tag no
   workflow listens to.
8. **The version is set at publication** in the plugin's own manifest, from its change categories, with the French lines
   the update dialog shows. `versions.d/` keeps only the SDK, the WordPress connector and the plugins not yet moved.

### 3.C GuestFlow consumes the plugins

9. **A lock file** (`scripts/plugins.lock.json`) lists, per moved plugin, its repository, version, commit and, once published on its own, package SHA-256.
10. **The sources are put back in place by one command**, run by the install step: each plugin lands in
    `server/src/plugins/<id>` and `client/src/plugins/<id>`, ignored by git. Every current tool, test, budget and the removal
    matrix keeps reading the same paths. For local work the command lays a copy of a sibling clone instead of the locked commit
    (rule 12b). Each laid folder carries its own `.gitignore` naming what was laid: `.git/info/exclude` is shared by every
    worktree. The command overwrites neither a tracked folder nor local changes (edits made in a laid copy included), lays
    deleted files again, refuses a symbolic link, and lays all plugins or none. Work belongs in the clone: git overwrites ignored
    files without a word when it switches to a branch that still tracks them.
11. **The release ships the published packages**, taken from the registry and checked against the lock, not rebuilt: the
    same `id@version` is the same bytes in the archive and in the registry (phase 4 rule 27). From lot 1 on, this holds for any
   plugin whose current version is already published. A version that has its release tag but no entry in the index (withdrawn, or
   the index cannot be found) stops the release: it is never rebuilt. A locked plugin that was published names its
   package's SHA-256 in the lock and needs that entry. **Without a SHA-256 in the lock** (a plugin moved and not yet published on its own, such as one that needs an
   SDK not released yet), the release builds it from the locked commit; an index that lists that version all the same stops the release.
12. **A change that needs the core still needs a release.** Order: the core change first (SDK bumped), then the plugin,
    whose `sdk` range names it. The Plugins page already says « mettre à jour GuestFlow » when the range is not met
    (phase 4 rule 63). A locked plugin may call an SDK entry point not released yet: the two then ship in the same GuestFlow release, which
    raises the plugin's `sdk` floor in its repository once the SDK has its number (`plugins-sdk-core-module-floor.unit.test.js` stops it
    until then), and the plugin cannot be published on its own before. A breaking SDK change is refused while a locked plugin does not admit it.
12b. **No tool loses a moved plugin in silence** (study of 2026-12-29, before the first move). The laid folders are ignored by git,
   so whatever lists files through git stops seeing them; `scripts/lib/pluginLockFiles.mjs` gives the laid files and the lock entries
   that differ from the base:
   - *The release archive* copies `git ls-files server` (`release.sh`): it would ship no manifest for a moved plugin and
     production would drop it with a mere log line. The archive takes the laid server files too (tests included, like the
     tracked ones), and its build **fails** when a plugin of the catalogue has no manifest in it.
   - *Selections made from changed files* (`scripts/prepush.mjs`, the isolated pass, the E2E areas of `scripts/verify.mjs`,
     the burn-in): a changed lock entry counts as a change of that plugin's files.
   - *Checks over tracked files* (`scripts/architecture/extract.mjs`, `scripts/check-spec-coverage.mjs`,
     `scripts/check-machine-paths.mjs`, `scripts/rewrite-spec-paths.mjs`, which reports a laid file and does not write it):
     they read the laid files too, and `ci lite` lays them first. A spec path that no longer exists is only a warning in a laid
     file: the lock moves once the version is published, and a published version never changes.
   - *Gates on added lines* (`scripts/check-test-dates.mjs`, `scripts/check-schema-probes.mjs`) do not read them: a lock entry
     carries no earlier content to compare with, so every line would count as added (3 430 date literals and 25 probes in
     the plugins of 2026-12-29). The plugin's publication check runs them (rule 5b).
   - *Versions* (`scripts/check-plugin-versions.mjs`): a locked plugin needs neither fragment nor bump and may have none; its
     laid version is the lock's, its `sdk`, `guestflow` and `requires` ranges are still judged, and the pull request that moves
     it out of git never lowers its version (its pending fragments are applied first). A lock entry that changes carries a higher version, except to add the SHA-256 of its
     first publication. `scripts/apply-version-fragments.mjs` skips it and refuses a fragment naming it.
   - *Proofs* (`verify`, the removal matrix): refused while a laid folder differs from the lock, or stays after its plugin left it.
     A plugin the matrix takes out of its copy of the tree leaves the copy's lock too.
   - *Local work* uses a **copy** of the sibling clone, not symlinks: test discovery skips a linked folder and Node resolves
     its imports from the clone.
12c. **Before a plugin becomes a public repository**, its fixtures lose what identifies a real booking or place: the real
   Airbnb confirmation code, booking and dossier numbers, street address. Its pending `versions.d/` fragments are applied first.
   **Sans test** — checked by hand before the import (2026-12-29).
12d. **A plugin's specs live in its repository** (2027-01-02, `specs/plugins/plugin-specs-in-their-repositories.md`). A change
   that only touches them needs no `versions.d/` fragment and no publication; they are neither packaged nor laid here.
   > **Sans test** — proven by `plugin-specs-in-their-repositories.md` rule 13.
13. **A new plugin still needs one release**, because the core lists the plugin ids it knows (phase 4 rule 10).
   **Sans test** — the limit of phase 4 rule 10, which has its own test.

### 3.D Order of work

14. **Lot 1, registry:** rules 1–4, 6 (check against the released version and `master`), 7b and 11, publishing from this repository. Every plugin can then be updated without a release,
    before any split. The instance needs the release that carries rule 1b.
   **Sans test** — an order of work.
15. **Lot 2, pilot:** rules 5–12 for `abritel-intake`, `airbnb-intake`, `gites-de-france-intake` and `booking-intake`.
    One real update of a plugin from the online registry, on a copy of production, comes before the merge into `master` (the owner had
    all lots done without waiting for it, 2026-12-29).
   **Sans test** — an order of work.
16. **Lot 3, the others**, smallest first, those another plugin requires after their dependants (`sas`,
    `website-booking`), and `guest-app` last (three applications, 47,000 server-side lines): the guest app, the studio and the
    booklet import tool (`tools/livret/` there, neither laid nor shipped).
   **Sans test** — an order of work.
17. **One merge into `master`** (owner, 2026-12-29): the lots gather on `inte/plugin-repositories`, without a pull request of their
    own, and reach `master` together through a single one. `master` stays free for other work, plugins included, and is merged
    into the branch regularly. The plugins leave git on that branch at once (owner, 2026-12-29): a plugin file changed on `master`
    meanwhile stops the merge (modify/delete), or leaves a tracked folder the laying command refuses, and is carried to the
    plugin's repository, its fragment included, by `scripts/carry-plugin-changes.mjs`. A branch opened before the merge does the same.

**Edge cases:**
- Registry unreachable → the instance offers the versions of its archive (phase 4).
- Index read between two pushes (new index, old signature) → ignored, read again at the next check.
- A GuestFlow release carrying an older plugin than the one installed from the registry → the newer one stays (phase 4).
- A locked commit that cannot be fetched → the install step stops; no build without a plugin by accident.

---

## 4. Architecture

`docs/architecture/model.mjs` is updated in each lot.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin host | `server/src/plugins/registryClient.js` | T | Reads the optional `url` of an entry (rule 1b) |
| plugin host | `server/src/plugins/packageStore.js` | T | Follows GitHub's one redirect for a named address (rule 1b) |
| settings | `server/src/domains/settings/utils/releaseClient.js` | T | A page of 100 releases: plugin releases do not push GuestFlow's off it (rule 7b, lot 1) |
| plugins | `server/src/plugins/airbnb-intake/` and the other plugin folders | T | Leave git, laid back in place by the lock |

No route, controller, model or middleware changes. An instance reads the registry with
`GUESTFLOW_REGISTRY_URL=https://raw.githubusercontent.com/adn-dev-adrien/guestFlow/plugin-registry` and
`GUESTFLOW_REGISTRY_PUBLIC_KEY`.

### 4.2 Client side (`client/src/`)

The plugin folders leave git the same way (`client/src/plugins/airbnb-intake/`…). No component is created or changed; the
Plugins page (`client/src/pages/PluginsPage.jsx`) already renders updates and refusals.

### 4.3 Tooling

| File | T/C | Responsibility |
|---|---|---|
| `scripts/publish-plugin.mjs` | C | `keygen`, `prepare`, `check`, `publish`, `withdraw`: one plugin version, signed (lot 1) |
| `scripts/lib/pluginRegistry.mjs` | C | Where the registry is, its public key, how the tooling reads it |
| `scripts/lib/ed25519Key.mjs` | C | Key generation shared with `scripts/sign-release.mjs` |
| `scripts/fetch-plugins.mjs` | C | Lays the locked sources, or sibling clones, in place (lot 2) |
| `scripts/carry-plugin-changes.mjs` | C | Carries a plugin's changes made on a branch that still tracks it to the plugin's clone (rule 17) |
| `scripts/plugins.lock.json` | C | Repository, version, commit and SHA-256 per moved plugin (lot 2) |
| `scripts/build-plugin-packages.mjs` | T | Builds one plugin for publication; `--published` ships the published packages |
| `scripts/check-plugin-versions.mjs` | T | Accepts the `prepare` pull request (lot 1); checks the lock for a moved plugin (lot 2) |
| `scripts/apply-version-fragments.mjs` | T | Counts from the version published on its own (lot 1); skips the moved plugins (lot 2) |
| `scripts/verify.mjs`, `scripts/plugin-removal.mjs` | T | Refuse a tree that differs from the lock (local copy included) |
| `scripts/lib/pluginLockFiles.mjs` | C | The laid files and the changed lock entries, for the tools that list files through git (rule 12b) |
| `scripts/check-release-catalogue.mjs` | C | Fails the release archive when a catalogue plugin has no manifest in it (rule 12b) |
| `scripts/prepush.mjs`, `scripts/test-runner/burn-in.mjs`, `scripts/architecture/extract.mjs`, `scripts/check-spec-coverage.mjs`, `scripts/check-machine-paths.mjs`, `scripts/rewrite-spec-paths.mjs` | T | See the laid files (rule 12b) |
| `.github/workflows/ci-lite.yml` | T | Lays the locked plugins before its gates (lot 2) |
| `.github/workflows/release.yml`, `release.sh`, `scripts/release-preflight.mjs` | T | Packages from the registry (lot 1), checked against the lock (lot 2) |

### 4.4 API contract

None changed.

## 5. Data model

No schema change. `plugins.source` already takes `registry`. Each plugin keeps its tables and its settings through the
move: the id is unchanged.

## 6. UI / UX

No screen changes. On desktop and mobile the operator sees what phase 4 describes: « Mise à jour disponible », the French
lines, « Mettre à jour », then « Revenir à la version précédente ».

## 7. Test plan

- [x] Lot 1: unit tests of the named address (foreign host, second redirect, http refused; an entry without `url` as
  before), of publication (existing version refused, bad key refused, index readable by `registryClient.js`), of the check,
  of the published packages, of `prepare` and of plugin release tags
  (`server/src/tests/plugin-registry-named-address.unit.test.js`, `plugin-publish.unit.test.js`,
  `plugin-publish-check.unit.test.js`, `plugin-published-packages.unit.test.js`, `plugin-prepare.unit.test.js`,
  `plugin-release-tags.unit.test.js`: 33 tests).
- [x] Lot 1, manual (2026-12-30): `airbnb-intake` 1.8.1 published for real; a production-mode instance shipping 1.8.0 (fresh database,
  API calls) saw it in the online registry, updated, restarted, then went back to 1.8.0. The same on screen: lot 2, manual.
- [ ] Lot 2: unit tests of the lock (missing commit, wrong SHA-256, local copy refused by `verify`); package bytes equal
  in the archive and in the registry; full suites and removal matrix green with the four pilots outside git.
- [x] Core tests declared outdated (rule 6b): `server/src/tests/plugin-publish-outdated-core-tests.unit.test.js` (8)
- [x] Publishing from a plugin's repository (rules 5b, 9, 11): `server/src/tests/plugin-publish-from-repo.unit.test.js`, `plugin-lock-without-sha.unit.test.js`
  (refusals, `prepare` in the clone, locked version laid back, both gates, publication and lock, dry run, lock without SHA-256).
- [x] Lot 2 tooling: `server/src/tests/fetch-plugins.unit.test.js`, `plugin-lock-files.unit.test.js`,
  `plugin-lock-release-archive.unit.test.js`, `plugin-lock-selections.unit.test.js`,
  `plugin-lock-tracked-checks.unit.test.js`, `plugin-lock-versions.unit.test.js`.
- [ ] Lot 2, manual: one pilot update on a copy of production, desktop and 390 px; after the release, the first one in
  production by the operator.
- [ ] Lot 3: the lot 2 checks for each group moved.

## 8. Out of scope

- Third-party plugins, automatic updates, installing a brand-new plugin without a release.
- Publishing the SDK as an npm package.
- Moving the plugins' git history.
- The WordPress connector: `specs/site/wordpress-connector-repository.md`.

## 9. Open questions

None.

### Resolved

- 2026-12-29 — scope: registry **and** one repository per plugin, for all of them (owner's choice over « registry only » and
  « registry + the four intake plugins »).
- 2026-12-29 — the three lots, lot 3 after one real update in production; the same day, all lots merged at once from an
  integration branch (rule 17), repositories created and plugins removed on it without waiting, so that update is made on a copy of production, and in production after the release.
- 2026-12-29 — visibility: as on Sowel, all public.
- 2026-12-29 — Claude publishes when the checks are green; installing stays the operator's click.
- 2026-12-29 — the test-date and schema-probe gates of a moved plugin run in its publication check, against its previous version (rule 5b).
