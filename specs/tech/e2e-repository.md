# E2E repository — the E2E suites and the plugin removal matrix leave GuestFlow

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/e2e-repository` |
| **Created** | 2026-12-31 |
| **Author** | Adrien |
| **Related PR** | |

---

## 1. Context

Since v5.0.0 every plugin lives in its own repository (`specs/plugins/plugin-repositories.md`), but the tests that cross plugins and core
are still in GuestFlow: four Playwright suites (smoke, bare install, production build, removal) and the plugin removal matrix.

So a plugin that changes a screen needs a GuestFlow commit to repair a test, and a wrong E2E test found during a release costs a commit, a
new `npm run verify` and a new proof in GuestFlow.

Measured on 2026-12-31: 113 tracked files under `e2e/` (9 331 lines, images included). Of the 101 commits that touched `e2e/` since 2026-11-01, 76 also
changed production code and 25 did not. 27 spec rules are cited by an E2E test and by no other test.

Owner's decisions (2026-12-31): the E2E run **before a release and on demand** only; a red **blocks the release, through a proof of its own**;
**publishing a plugin runs no E2E**, as today.

## 2. Goal

An E2E or removal test is changed, repaired or deleted without a commit in GuestFlow or in a plugin, and a GuestFlow or plugin change is
merged without touching an E2E test.

## 3. Functional rules

### 3.A The repository

1. **One repository, `guestflow-e2e`** (public, proprietary licence, branch `main`, cloned in `guestflow-dev/guestflow-e2e`), holds the four
   Playwright suites with their configs, fixtures and servers, the page measurements, the removal matrix (`cell`, `bare`, `sweep`, `all`,
   `--redo`) and the unit tests of these tools. `main` has the protection of the plugin repositories: only the owner's account pushes or merges.
   > **Sans test** — the repository itself and its protection.
2. **It tests a GuestFlow checkout it is given**: `--guestflow <folder>` (or `GUESTFLOW_DIR`), default the sibling `../guestFlow`. It writes no
   tracked file there. It refuses to start on a checkout with uncommitted changes, plugins that differ from the lock, or a Node other than its `.nvmrc`.
3. **What stays in GuestFlow**, because it is the product or its unit tests:
   - the three seed and pass scripts of `server/scripts/`: they write through the core's models, the only place SQL is allowed;
   - each plugin's `removalSeed.js`, in the plugin's repository;
   - the isolated pass of `verify` (`specs/plugins/plugin-removal-resilience.md` rule 38) and the static guards on server tests: they judge unit tests;
   - the plugin tree helpers and the test selection, used by the isolated pass and the core kit. The matrix imports them from the checkout.
4. **A test reads no test file of GuestFlow or of a plugin.** The two fixtures read that way today (the Solio catering catalogue, the Booking page of
   `booking-intake`) are copied into `guestflow-e2e`.
   > **Sans test** — proved in `guestflow-e2e`.
5. **Parallel jobs keep their outputs apart.** Sandboxes used to hold their own Playwright folders; the suites now run from one place, so each job writes
   its report, traces and session file in its own work folder.
   > **Sans test** — proved in `guestflow-e2e`.

### 3.B When they run

6. **Before a release and on demand.** `npm run verify` and `npm run prepush` run no E2E any more: the touched specs, the bare and production-build
   steps, the E2E burn-in and `--full-e2e` are removed. Amends `ci-lite-local-proof` rules 1 and 2, `test-suite-diet` rules 1 and 12.
7. **On demand**: `npm run e2e` (smoke), `e2e:bare`, `e2e:prod`, `removal:all`, or one spec by its path. On demand, nothing is published.
   > **Sans test** — proved in `guestflow-e2e`.
8. **Publishing a plugin runs no E2E.** Nothing changes in `scripts/publish-plugin.mjs`.
   > **Sans test** — the absence of a change.
9. **The weekly Linux run moves too**: `e2e.yml` runs on Monday in `guestflow-e2e`, against `master` of GuestFlow with its locked plugins. The release
   pre-flight reads it there.
   > **Sans test** — proved in `guestflow-e2e`.

### 3.C The proof

10. **`npm run release` in `guestflow-e2e`** runs smoke, bare, production build and the matrix on the checkout's `HEAD`, then publishes the commit status
    **`local/e2e`** on that GuestFlow SHA, green or red. Its description names the `guestflow-e2e` commit, the number of tests and the matrix
    (`matrix 25 jobs`, or `no matrix` with `--no-matrix`, for an urgent fix). It refuses uncommitted or unpushed work in `guestflow-e2e`: a proof names a commit anyone can read.
    > **Sans test** — proved in `guestflow-e2e`.
11. **The release requires both proofs.** The `verify` job of `release.yml` reads `local/verify` and `local/e2e`, each in success on the tagged commit, or on the head
    of its pull request when both hold the same tree. `local/verify` no longer has to say « e2e full ». Amends `ci-lite-local-proof` rule 23.
12. **A wrong test costs an E2E run, nothing else.** The fix is merged in `guestflow-e2e` and `npm run release` runs again on the **same GuestFlow SHA**: `local/verify`
    stays valid. In the matrix, `--redo` reruns only the red jobs when the GuestFlow SHA is unchanged and the fix holds test files alone (`plugin-removal-resilience` rule 40).
    > **Sans test** — proved in `guestflow-e2e`.
13. **A real bug is fixed where it is**: GuestFlow, or the plugin and its lock entry. That moves the SHA, so both proofs are run again.
    > **Sans test** — a working convention.
14. **An urgent fix uses the tests of its release.** Once a release is published, the `guestflow-e2e` commit that proved it gets the tag `guestflow-vX.Y.Z`;
    an urgent fix branched from that release is proved from that tag. Releases before the move still hold their own tests.
    > **Sans test** — proved in `guestflow-e2e` (the tag is the release skill's step 8b).

### 3.D Living apart

15. **`main` follows GuestFlow's `master`.** A GuestFlow pull request that changes a covered screen is merged without waiting for the E2E. The session
    that makes the change also adapts its tests, on a branch of the **same name** in `guestflow-e2e`, merged right after the change (for a plugin:
    once the lock names it), never before. *Amended 2026-12-31 (owner):* each session carries its own E2E changes to `guestflow-e2e`.
    > **Sans test** — a working convention.
16. **The quality rules move with the tests**: refused patterns, no literal date, no machine path, zero retries, a spec red twice in 30 days for a test cause is
    deleted (`test-suite-diet` rules 4 to 10). `npm test` in `guestflow-e2e` checks them, with the unit tests of the tools; it needs no browser.
    > **Sans test** — proved in `guestflow-e2e`.
17. **The 27 rules proved only by an E2E say so** in their spec (« **Sans test** — proved in `guestflow-e2e` »), so the coverage gate stays true when one is edited.
    > **Sans test** — the lines themselves, checked by the coverage gate.

**Edge cases:**
- GuestFlow moves or renames a module the tests import → the E2E run fails naming the module; the import is fixed in `guestflow-e2e`.
- A plugin is added → it enters the matrix by itself (the plugin list is read from the checkout).
- A unit test of GuestFlow or of a plugin is red in a cell → fixed in its own repository (rule 13). This is the one link that remains: a cell replays the server tests without the plugin.
- A branch cut before the move that changes `e2e/` → its merge stops on « modify/delete »; the session that made the change carries it to `guestflow-e2e`, then keeps the deletion.

---

## 4. Architecture

### 4.1 Repository `guestflow-e2e` (new)

| Folder | Content |
|---|---|
| specs/, bare/, prod/, removal/, perf/, fixtures/ | The content of today's e2e/, same names |
| root | The four Playwright configs, package.json, .nvmrc, LICENSE, README.md |
| tools/ | Checkout resolution and refusals (rule 2), the matrix (jobs, cells, sweep, all), the release run and its status (rule 10), the pattern gate |
| tests/ | Unit tests of the tools, moved from GuestFlow and completed |
| .github/workflows/ | e2e.yml, weekly |

### 4.2 GuestFlow — scripts and CI

| File | T/D | Change |
|---|---|---|
| `e2e/`, ~~`playwright.config.js`~~, ~~`playwright.bare.config.js`~~, ~~`playwright.prod.config.js`~~, ~~`playwright.removal.config.js`~~ | D | Moved |
| `scripts/plugin-removal.mjs` | T | Keeps `list`, `remove`, `isolated` and the tree helpers; loses `cell`, `bare`, `sweep`, `all`, `routes` |
| `scripts/plugin-removal-selection.mjs`, `scripts/plugin-removal-tokens.cjs` | — | Unchanged, imported by the matrix |
| `scripts/verify.mjs`, `scripts/prepush.mjs`, `scripts/test-runner/burn-in.mjs` | T | No E2E step (rule 6) |
| `scripts/check-release-proof.mjs` | T | Both proofs (rule 11) |
| `scripts/release-preflight.mjs` | T | Weekly E2E read in `guestflow-e2e`; the matrix step leaves |
| ~~`scripts/check-e2e-patterns.mjs`~~ | D | Moved |
| `scripts/build-core-kit.mjs` | T | No longer carries `e2e/projects.js` |
| `scripts/architecture/check.mjs`, `scripts/architecture/specs.mjs` | T | A path under `e2e/` is no longer checked: 69 specs name one |
| `package.json` | T | The `test:e2e*` and `removal:all` commands leave, with Playwright |
| ~~`.github/workflows/e2e.yml`~~ | D | Moved |
| `.github/workflows/release.yml`, `.github/workflows/ci-lite.yml` | T | Rule 11; the pattern gate leaves |
| `CLAUDE.md`, `docs/agent/releases.md`, `docs/agent/testing.md` | T | Where the E2E live, how a release is proved |
| `.claude/skills/guestflow-release/SKILL.md`, `.claude/skills/guestflow-flaky-test/SKILL.md`, `.claude/skills/guestflow-verification-loop/SKILL.md` | T | Two proofs before the tag; E2E fixes go to `guestflow-e2e` |

Server and client production code: untouched. Unit tests under `server/src/tests/` that judge the E2E or the matrix move; those that judge both are split.

### 4.3 API contract

None.

---

## 5. Data model

No change. No production data is touched; every suite keeps its throwaway database.

## 6. UI / UX

None.

## 7. Test plan

**Unit, in `guestflow-e2e`**: checkout refusals (rule 2), separate outputs per job (rule 5), the `local/e2e` status and its refusals (rule 10), `--redo` (rule 12), the
pattern gate (rule 16), the moved tests of the matrix and of the Playwright projects.

**Unit, in GuestFlow**: `verify` and `prepush` plan no E2E (rule 6), the release refuses when either proof is missing, red or of another tree (rule 11), the core kit still builds.

**Real runs, before `e2e/` is deleted from GuestFlow**, on the same `master` commit:
- [x] Old and new give the same test list and the same verdict on smoke, bare and production build (214, 6 and 5 tests green from `guestflow-e2e`).
- [x] `removal:all` from `guestflow-e2e`: same 26 jobs planned, all green (33 min).
- [x] A test broken on purpose → `local/e2e` red; repaired → green on the same SHA, `local/verify` untouched.
- [x] `npm run verify` green in GuestFlow without `e2e/`.

**Order**: the repository is created and proved first; GuestFlow drops its copy afterwards, in one pull request.

## 8. Out of scope

- Rewriting, adding or pruning E2E tests: they move as they are.
- Carrying the git history of `e2e/`: the first commit names the GuestFlow commit it comes from, where the history stays readable.
- Labelling tests by plugin, and running them when a plugin is published (rule 8).
- Running the E2E after each merge.

## 9. Open questions

None.

### Resolved

- 2026-12-31 — When they run: before a release and on demand.
- 2026-12-31 — A red blocks the release, through its own status `local/e2e`.
- 2026-12-31 — Publishing a plugin runs no E2E.
