# Every released version set by the release, from fragments

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/release-versions-from-fragments` |
| **Created** | 2026-12-17 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

Since 2026-10-17 (`specs/plugins/plugins-phase-4-registry.md` rule 28), the pull request that changes a plugin
bumps its `version`, writes its French lines under `changelog["<version>"]` with the line
« Demande le SDK x.y.z de GuestFlow. », and a pull request that changes the SDK bumps
`server/src/plugins/sdk/version.js`. `check-plugin-versions --base` enforces it in `prepush`, `verify` and `ci lite`.
The WordPress connector (`integrations/wordpress/guestflow-booking/`) follows the same habit without a gate: the
feature PR that changes it moves `Version:`, `GF_BOOKING_VERSION` and `Stable tag` and writes its `readme.txt`
entry (PRs #1317, #1324, #1335, #1339: 1.35.0 → 1.38.0 between two releases).

A release publishes four kinds of versioned things: the **core** (root, `server/` and `client/` `package.json`),
the **SDK**, the **plugins** and the **WordPress connector**. The core already works the way this spec wants: each
PR writes a `changelog.d/` fragment, the release derives the version from the categories. The three others do not.

In practice that rule keeps costing:

- **Parallel branches collide.** Two branches both move the SDK from 2.89.0 to 2.90.0, or the same plugin to the
  same version; the second one conflicts or goes red after the first merges.
- **One release ships several intermediate versions nobody installs.** Release 4.31 carries `online-payment`
  1.17.0 → 1.17.1 → 1.18.0 and `accounting-export` 1.5.3 → 1.5.4 → 1.6.0 (release queue of 2026-12-15): only the
  last one is published, the others are noise in the plugin's changelog.
- **CI round-trips for a forgotten bump or SDK line** (PR #1160: three runs for one plugin version). A
  memory rule and a paragraph in every Sonnet brief exist only to work around it.

Plugins are published only by a core release (the release skill's pre-flight and `release.yml`): a version only
matters at that moment.

## 2. Goal

Every element a release publishes is versioned the same way: a session that changes it says **what** changed in a
fragment; the release decides **which version** it carries, once per release, with no conflict between branches.

## 3. Functional rules

### 3.A Fragments, written by the pull request

1. A pull request that changes a plugin (what `check-plugin-versions` counts as changed: its server or client
   folder, tests excepted, plus the core client files its web apps build in) adds one fragment per plugin:
   `versions.d/<plugin-id>--<category>--<branch-unique-slug>.md`.
2. A pull request that changes the SDK (`server/src/plugins/sdk/**` other than `version.js`, the client SDK,
   `client/src/plugins/hostModules.json`, `server/src/plugins/sdk/coreModules.json`) adds
   `versions.d/sdk--<category>--<branch-unique-slug>.md`.
2bis. A pull request that changes the WordPress connector (`integrations/wordpress/guestflow-booking/**`,
   `languages/` included) adds `versions.d/wordpress--<category>--<branch-unique-slug>.md`.
2ter. The core keeps its `changelog.d/` fragments (`changelog.d/README.md`): they already are this mechanism, and
   the release keeps deriving the core version from them. Nothing changes for the core but rule 19 (one plan).
3. `<category>` ∈ `added` | `changed` | `fixed` | `removed`, the same words as `changelog.d/`.
4. A plugin fragment holds the French bullets the operator reads in the update dialog (`- …` lines, no heading),
   short and impersonal. An SDK fragment holds one English bullet naming the entry points added, changed or removed
   (it goes into the release report, not into a manifest). A WordPress fragment holds the French bullets of the
   connector's `readme.txt` changelog (`- …` lines, written as `* …` by the release).
5. **A pull request never moves a version**: no change to a manifest's `version` or `changelog`, to
   `SDK_VERSION`, to the connector's `Version:`, `GF_BOOKING_VERSION`, `Stable tag` or `readme.txt` changelog, nor
   to the three core `package.json` versions (already the rule). Rule 28 of `plugins-phase-4-registry` is superseded by this rule.
   > **2026-12-17 (review):** a plugin's `sdk` range is not frozen: a PR may raise its floor to the current SDK, to
   > call an entry point already shipped (the floor tests ask for it); rule 62 of `check-plugin-versions` still
   > refuses a range the SDK does not satisfy. The release then sets `^<new SDK>` anyway (rule 15).
   > **2026-12-29:** one exception, the pull request `publish-plugin.mjs prepare` makes (`plugin-repositories.md` rule 7b): nothing
   > but plugin manifests and the deletion of their fragments, each version moved by the level those fragments ask for.
6. A core module or name added to `coreModules.json` is recorded in `coreModuleHistory.json` under the key
   `"next"` (the SDK number does not exist yet). The floor test treats `"next"` as the SDK under development.
7. The English `plugin:<id>` bullet of `changelog.d/` (the core's CHANGELOG) is unchanged.

### 3.B The gate (`check-plugin-versions --base`, in `prepush`, `verify` and `ci lite`)

8. A changed plugin without a `versions.d/<plugin-id>--…` fragment in the branch fails, with the command to copy.
9. A changed SDK without a `versions.d/sdk--…` fragment fails; a changed WordPress connector without a
   `versions.d/wordpress--…` fragment fails.
10. Any version field of rule 5 that moved in the branch fails (rule 5), except in
    the release PR, recognised as the branch that moves the root `package.json` version: there the whole gate
    (rules 8–10) is off, since the release applies and deletes the fragments it would otherwise ask for.
11. Rule 35 (core modules lost without an SDK major) is satisfied by an `sdk--removed--…` fragment instead of a
    major bump in the branch.
12. A fragment that does not parse (unknown plugin id, unknown category, empty, a heading) fails.

### 3.C The release decides

13. **Level per component, deduced from the categories** (user's choice, 2026-12-17):
    - plugin: `added` or `changed` → minor; `fixed` → patch; `removed` → minor;
    - SDK: `added` → minor; `fixed` → patch; `changed` or `removed` → **major, which stops the release** for the
      user's explicit decision (it refuses every published plugin, `sdk/version.js` semver note);
    - WordPress connector: `added` or `changed` → minor; `fixed` → patch; `removed` → minor. A major is never
      deduced: the user asks for it at release time;
    - core: unchanged, from `changelog.d/` (release skill step 1).
    Several fragments for one component → the strongest level wins.
14. **New version = previous tag's version + that level.** If the manifest already carries a higher version (a
    plugin bumped by a pull request merged before this spec — the 4.31 transition), the higher one is kept, with no
    second bump.
    > **2026-12-29:** « previous tag's version » is the higher of it and the last version the plugin published on its own
    > (tags `plugin-<id>-v…`, `plugin-repositories.md` rule 7b).
15. The SDK moves first; then **every plugin the release bumps declares `sdk: "^<new SDK>"`** and gets, under its
    new version, its fragments' French lines followed by « Demande le SDK <new SDK> de GuestFlow. ». Plugins are
    always shipped with the core they are built against, so a floor at the release's SDK refuses nothing that
    can actually be installed. An SDK **major** (user's decision) bumps **every** plugin, a patch at least, with the
    new floor and the SDK line only when it has no fragment: a plugin left at `^<old major>` would be refused at boot.
15bis. The WordPress connector gets its new version in its three places (`Version:` header, `GF_BOOKING_VERSION`,
    `Stable tag`) and a `= x.y.z =` entry at the top of `readme.txt`'s `== Changelog ==` with its fragments' lines.
16. `coreModuleHistory.json`'s `"next"` key is renamed to the new SDK version (merged into it if it exists).
17. The release deletes the fragments it applied, in the release PR.
18. A plugin that changed since the previous tag with neither a fragment nor a new version (only possible if the
    gate was bypassed) stops the release, as `check-plugin-versions --core-version` does today.
19. The release skill's step 0 prints **one plan for the whole release** (core, SDK, each plugin, WordPress
    connector → old version → new version, level, number of fragments) **before** anything is written; the list « plugins to publish » of the release queue
    (`release-a-venir.md`) is derived from it, and the queue only keeps the post-install checks. The plan lists the
    SDK fragments' bullets for the release report, and stops when `--sdk-version` / `--wordpress-version` is given
    for a component no fragment moves. A late fragment re-applies from master's state, never on top of a first
    `--apply` (release skill, step 6).
19bis. The release pre-flight `check-plugin-versions --built` (a built package differing from the published one under
    the same version) spares a plugin that carries a fragment: its version moves at step 4.
20. The release PR's allowed content (release skill, `check-release-tree`) widens to: the plugin manifests, `sdk/version.js`,
    `coreModuleHistory.json`, the connector's `guestflow-booking.php` and `readme.txt` (already allowed) and the
    deleted `versions.d/` fragments, besides today's files.

**Edge cases:**
- Two branches add a fragment for the same plugin → two files, no conflict; one bump at the release.
- A `fixed` fragment and an `added` fragment for one plugin → minor.
- A branch that only changes a plugin's tests → no fragment needed (tests do not count, as today).
- A fragment for a plugin that a later PR deletes → the gate fails on that PR (unknown plugin id): the deleting
  PR deletes the fragment too.
- A release with no fragment at all → no plugin and no SDK move; the plan says so.
- A change to the connector's translations only (`languages/*.po`) → it is a connector change: fragment needed.
- A core client change reaching a plugin's web app (`coreClientClosure`) → that plugin needs a fragment, the gate
  names it.

## 4. Architecture

No server or client runtime code changes: only repository tooling, the release skill and the tests.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/coreModuleHistory.json` | T | Accepts the `"next"` key (rule 6) |
| tests | `server/src/tests/plugins-sdk-core-module-floor.unit.test.js` | T | Treats `"next"` as the SDK under development |
| tests | `server/src/tests/release-versions-from-fragments.unit.test.js` | C | Fragment parsing, level deduction, bump, transition, SDK major stop, range and SDK line, `"next"` rename, gate, release PR, SDK major, raised floor (28 tests) |
| tests | `server/src/tests/check-plugin-versions-core-client.unit.test.js` | T | The core-client closure now asks for a fragment, not a version |
| tests | `server/src/tests/plugin-packages-release.unit.test.js` | T | The release-mode check accepts a fragment in place of a bumped version; `bumpPatch` is gone |

### 4.2 Client side (`client/src/`)

None.

### 4.3 Tooling

| File | T/C | Responsibility in this change |
|---|---|---|
| `scripts/apply-version-fragments.mjs` | C | Reads `versions.d/`, computes versions from the previous tag (14), writes `SDK_VERSION`, manifests (`version`, `sdk`, `changelog`), the connector (15bis), renames `"next"`, deletes fragments (`--apply`, with `--sdk-version` / `--wordpress-version` for a major the user decided); `--plan` prints the whole release's plan, core included (19) |
| `scripts/lib/versionFragments.mjs` | C | The pure decisions: fragment parsing (3, 4, 12), level per category and kind (13), version decision and transition (14), manifest, connector and `"next"` writers (15, 15bis, 16) |
| `scripts/check-plugin-versions.mjs` | T | `--base`: fragment required for a plugin, the SDK and the connector, versions frozen (rules 8–12), judged from the merge-base; the release release modes accept a fragment in place of a bumped version; `--bump` removed. The release PR is the one that moves the root `package.json` version |
| `scripts/check-release-tree.mjs` | — | Not touched: it only refuses secrets and `node_modules` in the staging tree. The release PR's allowed content (rule 20) is stated by the skill, `docs/agent/releases.md` and `CLAUDE.md` §5.6 |
| `versions.d/README.md` | C | Fragment convention, examples, the level table |
| `changelog.d/README.md` | T | « A line about one plugin »: the French lines go to `versions.d/`, no bump |
| `.claude/skills/guestflow-release/SKILL.md` | T | Step 0: `--plan` and derived publish list; step 4: apply after the core bump, the connector no longer « the user picks »; release PR content |
| `specs/plugins/plugins-phase-4-registry.md` | T | Rules 23, 24, 28, 35 annotated « superseded by `release-versions-from-fragments` » |
| `docs/architecture/model.mjs` | — | Not touched: `scripts/` is not an analysed root |

Claude's own memory (outside the repository): the rule « plugin version before the PR » becomes « fragment before
the PR », and every Sonnet brief that touches a plugin says so.

## 5. Data model

None.

## 6. UI / UX

None. The operator still reads one changelog entry per plugin version in the update dialog, now one per release
instead of one per pull request.

## 7. Test plan

- Unit (`release-versions-from-fragments.unit.test.js`): 28 tests (rules 3, 4, 5, 8–16, 18, 19, 19bis and the edge cases).
- Updated: core-module floor (`"next"`, plus one test: a plugin using a `"next"` name carries a fragment), core-client closure, `plugin-packages-release`.
- Dry run on today's master: `--plan` against `v4.30.0` with fragments written for the merged, unreleased work
  must give the versions the 4.31 queue already holds (transition rule 14: plugins already bumped, connector already
  at 1.38.0) and move nothing else.
- `npm run verify` whole.

## 8. Out of scope

- The core's fragments (already this mechanism) and the control plane (`control-plane/`, 0.1.0: deployed on its
  own, never published by a release).
- The committed `integrations/wordpress/guestflow-booking.zip` (the release builds the published zip).
- Publishing a plugin outside a core release.
- Rewriting the changelog history of manifests already published.

## 9. Open questions

None.

**Resolved (2026-12-17):** fragments in the repository rather than one shared file or a memory note (no conflict,
checked by CI, seen by agents); the level is deduced by the release from the category, not chosen by the session;
the mechanism covers every element a release publishes — core (already), SDK, plugins, WordPress connector.
