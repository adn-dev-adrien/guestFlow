# Plugin repositories — one repository per plugin, updated without a GuestFlow release

| Field | Value |
|---|---|
| **Status** | Draft |
| **Branch** | `feature/plugin-repositories` |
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

1. **One static registry.** A repository `guestflow-plugins` holds `index.json`, `index.json.sig` and
   `packages/<id>-<version>.tgz`, read over https as plain files. No server is run for it; the instance's client
   (`plugins-phase-4-registry.md` rules 6, 9) is unchanged. The console keeps its own registry for managed spaces.
2. **Its own key.** The index is signed with an Ed25519 key made for it, kept on the owner's Mac beside the release key,
   never in a repository nor in GitHub. The production instance receives the URL and the public key once, in its
   environment.
3. **A published version never changes.** Publishing refuses an existing `id@version`. A bad version is withdrawn from
   the index; the instance that runs it can go back to the previous one (phase 4 rule 16).
4. **Publishing is not installing.** The operator clicks « Mettre à jour »; nothing updates by itself (phase 4 P25).

### 3.B The plugin repository

5. **One repository per plugin**, `guestflow-plugin-<id>`: `manifest.json`, `server/`, `client/`, their tests, its web apps
   if any, a changelog, and the proprietary `LICENSE`. It starts from one import commit naming the commit it was taken from;
   the earlier history stays in this repository.
6. **It is tested inside GuestFlow.** There is no separate SDK package: the plugin's check lays its working tree over a
   checkout of GuestFlow, then runs the plugin's suites and the core tests that name it. It runs against the
   **released version production runs** and against `master`; both must pass to publish.
7. **Checked on the Mac, no GitHub Actions** in the plugin repositories, like `verify`
   (`specs/tech/ci-lite-local-proof.md`): 23 more workflows would exceed the monthly ceiling.
8. **The version is set at publication** in the plugin's own manifest, from its change categories, with the French lines
   the update dialog shows. `versions.d/` keeps only the SDK, the WordPress connector and the plugins not yet moved.

### 3.C GuestFlow consumes the plugins

9. **A lock file** at the root lists, per moved plugin, its repository, version, commit and package SHA-256.
10. **The sources are put back in place by one command**, run by the install step: each plugin lands in
    `server/src/plugins/<id>` and `client/src/plugins/<id>`, ignored by git. Every current tool, test, budget and the removal
    matrix keeps reading the same paths. For local work the command links a sibling clone instead of the locked commit.
11. **The release ships the published packages**, taken from the registry and checked against the lock, not rebuilt: the
    same `id@version` is the same bytes in the archive and in the registry (phase 4 rule 27).
12. **A change that needs the core still needs a release.** Order: the core change first (SDK bumped), then the plugin,
    whose `sdk` range names it. The Plugins page already says « mettre à jour GuestFlow » when the range is not met
    (phase 4 rule 63). A breaking SDK change is refused while a locked plugin does not admit it.
13. **A new plugin still needs one release**, because the core lists the plugin ids it knows (phase 4 rule 10).

### 3.D Order of work

14. **Lot 1, registry:** rules 1–4, publishing from this repository. Every plugin can then be updated without a release,
    before any split.
15. **Lot 2, pilot:** rules 5–12 for `abritel-intake`, `airbnb-intake`, `gites-de-france-intake` and `booking-intake`.
    Lot 3 starts only after one real update of a pilot plugin in production.
16. **Lot 3, the others**, smallest first, those another plugin requires after their dependants (`sas`,
    `website-booking`), and `guest-app` last (three applications, 47,000 server-side lines).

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
| plugin host | `server/src/plugins/registryClient.js` | — | Unchanged: reads the signed index |
| plugin host | `server/src/plugins/packageStore.js` | — | Unchanged: verifies and installs a package |
| plugins | `server/src/plugins/airbnb-intake/` and the other plugin folders | T | Leave git, laid back in place by the lock |

No route, controller, model or middleware changes.

### 4.2 Client side (`client/src/`)

The plugin folders leave git the same way (`client/src/plugins/airbnb-intake/`…). No component is created or changed; the
Plugins page (`client/src/pages/PluginsPage.jsx`) already renders updates and refusals.

### 4.3 Tooling

| File | T/C | Responsibility |
|---|---|---|
| `scripts/publish-plugin.mjs` (planned) | C | Checks, builds, signs and pushes one plugin version to the registry (lot 1) |
| `scripts/fetch-plugins.mjs` (planned) | C | Lays the locked sources, or sibling clones, in place (lot 2) |
| `plugins.lock.json` (planned) | C | Repository, version, commit and SHA-256 per moved plugin (lot 2) |
| `scripts/build-plugin-packages.mjs` | T | Builds one plugin for publication; the release takes published packages |
| `scripts/check-plugin-versions.mjs` | T | Checks the lock for a moved plugin instead of its fragment |
| `scripts/apply-version-fragments.mjs` | T | Skips the moved plugins |
| `scripts/verify.mjs` | T | Refuses a tree whose plugins are linked to unpublished work |
| `.github/workflows/release.yml` | T | Packages from the registry, checked against the lock |

### 4.4 API contract

None changed.

## 5. Data model

No schema change. `plugins.source` already takes `registry`. Each plugin keeps its tables and its settings through the
move: the id is unchanged.

## 6. UI / UX

No screen changes. On desktop and mobile the operator sees what phase 4 describes: « Mise à jour disponible », the French
lines, « Mettre à jour », then « Revenir à la version précédente ».

## 7. Test plan

- [ ] Lot 1: unit tests of publication (existing version refused, bad key refused, index readable by
  `registryClient.js`); on a copy of production, a real update from the online registry, then a rollback.
- [ ] Lot 2: unit tests of the lock (missing commit, wrong SHA-256, linked clone refused by `verify`); package bytes equal
  in the archive and in the registry; full suites and removal matrix green with the four pilots outside git.
- [ ] Lot 2, manual: one pilot update in production by the operator, desktop and 390 px.
- [ ] Lot 3: the lot 2 checks for each group moved.

## 8. Out of scope

- Third-party plugins, automatic updates, installing a brand-new plugin without a release.
- Publishing the SDK as an npm package.
- Moving the plugins' git history.

## 9. Open questions

1. Visibility of the plugin repositories: public like this one, or private.
2. Who decides a publication: the owner each time, or Claude once the checks are green.

### Resolved

- 2026-12-29 — scope: registry **and** one repository per plugin, for all of them (owner's choice over « registry only » and
  « registry + the four intake plugins »).
