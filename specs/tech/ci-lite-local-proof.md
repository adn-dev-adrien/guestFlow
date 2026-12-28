# CI lite — the full suites run locally, GitHub checks the proof

| Field | Value |
|---|---|
| **Status** | Implemented (rules 1–16, 18–24; rules 19–24 approved 2026-12-21) |
| **Branch** | `feature/ci-lite-local-proof` |
| **Created** | 2026-12-13 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

On 2026-12-12 at 10:24 UTC GitHub flagged the `computingify` account: every Actions run was cancelled with the
annotation « owner marked spammy » and every later run stayed queued with no job created. The repository is hidden from
anonymous visitors (404). A support ticket is open.

The most likely trigger is the volume of Actions we consume, the « Excessive Service Use » clause of GitHub's
Acceptable Use Policies (section 9) and community reports of the same disable after heavy CI usage (discussion #184661,
2026). Measured on the repository:

| Month | Workflow runs |
|---|---|
| 2026-10 | 1 652 |
| 2026-11 | 1 640 |
| 2026-12-01 → 12 | 814 (58 on 12-11) |

One pull-request push runs 14 jobs, about 65 job-minutes (`Unit tests`: 11 jobs ≈ 45 min; `E2E smoke`: 3 jobs
≈ 20 min); the squash-merge reruns both workflows on `master`; `node-canary.yml` and `plugin-removal.yml` (19 cells of
13-18 min) run every night. Order of magnitude: 50 000 job-minutes a month.

Most of that work is already replayed locally: `npm run prepush` (`test-suite-overhaul` rule 28) runs the gates, the
meta tests, the burn-in and the touched E2E specs before every push.

## 2. Goal

The full test suites run on the developer's machine; GitHub only runs a short « CI lite » that re-checks the fast gates
and refuses a pull request whose last commit carries no green local proof. Actions consumption drops by about 90 %.

## 3. Functional rules

### 3.1 Local verification — `npm run verify`

1. `npm run verify` (`scripts/verify.mjs`) is the one command run before every push. It first fetches the base
   (`git fetch --no-tags origin <base-branch>`) so the changed files are computed against it, then runs, in order, fast
   first, and every step runs even after a red one so the summary is complete. Every `gh` call carries
   `--repo <owner/repo>` taken from `git remote get-url origin`:
   1. everything `npm run prepush` runs today (gates, lockfile, burn-in of added tests), except its meta-test and touched-plugin-test steps: those files all sit under the globs of the server suite (`server/src/tests/**/*.test.js`, `server/src/plugins/**/tests/*.test.js`), which step 2 runs whole;
   2. the full server suite (one run of every file, 8 at a time — `GUESTFLOW_TEST_CONCURRENCY=8 node ../scripts/test-runner/run-test-shard.mjs 1/1`; the two shards stay for GitHub's weekly run, server-test-isolation rules 19 and 24; amended 2026-12-18), the full client suite (the three shards), the guest app
      (Vitest + bundle budget), the studio app (Vitest + build), the control-plane server and client;
      **amended 2026-12-26 (loop dec3 tests-ci-5): the guest, studio and control-plane suites and the four builds run in a second lane beside the server suite** (one step at a time, Vitest at 4 workers, joined before the isolated pass; server-test-isolation rule 24);
   3. the E2E the branch touches (rule 2; the three jobs whole only with `--full-e2e`, at the release), then the burn-in of the E2E specs
      the branch adds (`node scripts/test-runner/burn-in.mjs --base <base> --suite e2e`, only when it adds some).
   `npm run prepush` stays as the fast subset (no full suites) for intermediate local checks; it publishes nothing.
2. **E2E scope.** Three jobs, as `e2e.yml` ran them, each with `CI=true` (one worker, as on the runner), except that every `smoke` step (touched, whole, and the burn-in's E2E replay) also carries `E2E_WORKERS=4` on the Mac (`test-suite-diet` rule 2; `bare` and `production-build` stay at one worker), the `local/verify` description then giving the smoke wall time and test count (`test-suite-diet` rule 3): `smoke` (`npm run test:e2e`),
   `bare` (`npm run test:e2e:bare`) and `production-build` (`cd client && npm run build`,
   `node scripts/build-plugin-packages.mjs`, `npm run test:e2e:prod`). Only with `--full-e2e` do all three run **whole**:
   that is the release's run (`/guestflow-release`, which fixes any red itself before tagging). A feature or fix branch,
   pull request open or not, runs only what it touches *(amended 2026-12-17, Adrien: the whole E2E took too long on every
   branch)*: `smoke` runs only the specs the branch modifies (the `prepush` selection), through `npx playwright test --no-deps` — without the flag Playwright also runs every project a touched spec's project depends on, i.e. nearly the whole suite (2026-12-26; the burn-in's E2E replay carries it too); a spec it adds is left to the burn-in (rule 1), which already replays it twice, `bare` runs (whole) only
   when the branch touches `e2e/bare/`, `e2e/fixtures/`, `e2e/global-setup.js`, `e2e/wipe-db.js`, `e2e/projects.js`,
   `e2e/clientUrl.js` or `playwright.bare.config.js`, and `production-build` runs (whole) only when it touches `e2e/prod/`,
   `playwright.prod.config.js`, `scripts/build-plugin-packages.mjs` or a plugin's `manifest.json` / `package.json`; a job
   not selected is a green no-op named as such. `--no-e2e` is refused by `verify` (a proof always includes E2E).
3. **Exact commit.** `verify` refuses to start when tracked files are modified or staged, or when untracked files exist
   that `.gitignore` does not cover: the proof describes `HEAD` and nothing else. It records the tested SHA at start and refuses to publish if `HEAD` moved during the run.
4. **Node version.** `verify` refuses to start when `process.version` does not match `.nvmrc` (major and minor), so
   the local run uses the Node CI used.
5. **Push.** On a branch, `verify` compares `HEAD` with the remote branch (`git ls-remote origin refs/heads/<branch>`):
   when they differ and every step is green, it pushes the branch (`git push -u origin <branch>`, never `--force`). The
   decision never relies on a SHA being known to GitHub through another branch. `--no-push` skips the push (and therefore
   the publication when the remote branch does not hold `HEAD`). A rejected push stops the script with the git message;
   nothing is published.
6. **Proof.** Once `origin/<branch>` holds `HEAD`, `verify` publishes a commit status through the REST API
   (`POST /repos/{owner}/{repo}/statuses/{sha}`, via `gh api`): context `local/verify`, state `success` when all
   steps are green, `failure` otherwise (a red run on a SHA the remote branch already holds is published too, so the
   pull request shows it). The description (≤ 140 characters) gives the test totals, the E2E scope (`e2e full` /
   `e2e touched`), the duration and the Node version. A commit status costs no Actions minute. **Red proof, then green:**
   when `verify` publishes `success` on a SHA whose previous `local/verify` was `failure`, or whenever that SHA is the
   head of an open pull request, it re-runs the failed `ci lite` run (`gh run list --workflow ci-lite.yml --commit <sha>
   --json databaseId,conclusion`, then `gh run rerun <id> --failed`) and prints what it did, so the pull request turns
   green without a new commit.
7. A proof belongs to one SHA: a new commit has no proof until `verify` runs on it. Re-running `verify` on the same SHA
   overwrites the status (same context).
8. **Existing SHAs** (a detached HEAD on a SHA GitHub already knows, e.g. a Dependabot or release commit): `verify` on a
   clean checkout runs the suites and publishes on that SHA without pushing. This is the only case where « the SHA is on
   GitHub » decides; on a branch, rule 5 does.
9. The summary printed at the end lists every step with its result and duration, then `proof published on <sha>` or
   why nothing was published. Exit code 0 only when every step is green and the proof is published.

### 3.2 CI lite on GitHub

10. A new workflow `ci-lite.yml` runs on `pull_request` to `master` and `inte/**`: **one** job `ci lite` on
    `ubuntu-latest`, timeout 20 minutes (the 10-minute proof wait, the 3-minute usage step of rule 18 and the checkout plus gates must fit), which:
    1. runs the spec-rules gate (`check-spec-coverage --changed`, against the base, as the current `spec rules` job);
    2. runs `check-plugin-versions`, `check-test-dates --strict`, `check-schema-probes` (specs/tech/tests-on-the-full-schema.md rule 13) and the release lockfile test;
    3. checks the local proof: reads the combined statuses of the pull request's head SHA and passes only when
       `local/verify` is `success`. Because `verify` publishes right after pushing, the step waits for the status:
       it polls every 20 s for at most 10 minutes, fails at once on `failure`, and fails on timeout with the message
       « Aucune preuve locale : lancer `npm run verify` sur <sha> ».
    4. runs `php -l` on every `integrations/wordpress/**/*.php` (`ubuntu-latest` ships PHP; no PHP runs on the Mac), before the
       proof check: a syntax error in the connector would reach the site through its self-update.
11. `ci-lite.yml` installs only what those gates need (no client or E2E dependencies, no Playwright).
12. `unit-tests.yml` and `e2e.yml` no longer run on `pull_request` nor on `push`. They run on `workflow_dispatch`
    (as today) and on a **weekly** schedule on `master` (Monday night), which catches what differs between the
    developer's Mac and Linux. Their `spec rules` and `burn-in` jobs are removed (moved to `ci-lite.yml` and to
    `verify`).
13. `node-canary.yml` and `plugin-removal.yml` go from daily to **weekly**, on different nights from rule 12's runs.
    *Amended 2026-12-16:* `plugin-removal.yml` is gone; the matrix runs on the Mac before every release
    ([`plugin-removal-resilience.md`](../plugins/plugin-removal-resilience.md) rules 36–37).
14. `release.yml` is unchanged (it runs only on a release tag). *Amended 2026-12-21:* its three suite jobs are removed and `verify` reads the full local proof (rule 23); the trigger is unchanged.

### 3.2b The consumption stays far from what got the account flagged

18. **CI lite reads the month's Actions consumption** (2026-12-16). The account was flagged on 2026-12-12 at ≈ 50 000
    job-minutes and ≈ 1 650 runs a month; after this spec and the removal matrix leaving GitHub, ≈ 500 minutes and
    ≈ 100 runs are expected. A last step of `ci lite`, `node scripts/check-actions-usage.mjs` (permission
    `actions: read`), counts on the repository, since the first day of the calendar month (UTC):
    - **runs**: every workflow run created, whatever its event or conclusion (a skipped run counts);
    - **minutes**: per job, `completed_at − started_at` rounded up to the minute, as GitHub bills; jobs are read for
      the runs of workflows with more than one job (`unit-tests`, `e2e`, `release`…) for every **cancelled** run (only
      the jobs that started count) and for every run re-run (`run_attempt` above 1, so the attempts of a single-job
      `ci lite` add up), a `ci lite` run counts its own duration rounded up, a skipped run counts 0; a run
      `queued`, `waiting`, `pending`, `requested` or `action_required`, one ended `skipped`, `action_required`,
      `startup_failure` or `stale`, or any run with no job that started, is a run and counts 0 minutes; a run is
      « in progress » once a job has started, and then counts its elapsed time. Jobs are read with `filter=all`, so the
      minutes of re-run attempts count.
    The run count and its warning are written **before** any job is read. At 500 runs or more, or when the runs list
    is cut by the API (the `created` filter returns at most 1 000 results: pagination stops at page 10 and the line says
    « ≥ 1 000 runs » with the warning), no job is read at all. Otherwise jobs are read 5 at a time, at most 150 reads;
    past that the minutes are a lower bound (« ≥ M min »).
    It writes one line in the job summary, « Actions ce mois : N runs, M min (plafonds 500 runs / 3 000 min) ». At or
    above **either ceiling (500 runs, 3 000 min — Adrien, 2026-12-16)** it adds a `::warning::` annotation with both
    numbers. The step never fails: a red would make more runs. Every API read carries a 20-second timeout
    (`AbortSignal.timeout`, injectable for tests), and the workflow step has `timeout-minutes: 3` and `continue-on-error: true`, so a stuck or
    crashing step cannot turn `ci lite` red either. An API error, a timeout included, gives the warning « Consommation Actions
    illisible : <raison> », never a red. The ceilings are two constants at the top of the script. A month may carry ceilings of its own
    (`MONTH_CEILINGS`): **December 2026 (Adrien, 2026-12-16)** held 835 runs and 27 824 job-minutes on 2026-12-16, almost all
    from before the 2026-12-13 switch (814 runs), so its runs are counted over the month against **1 000**, and its minutes only from 2026-12-13 against
    the usual 3 000 (the line says « min depuis le 13/12 »): from that day the multi-job runs are few enough to be read job
    by job, whereas a ceiling set on the 770 earlier ones would compare to their wall-time fallback. The run count is
    « capped » (« ≥ ») only when the API's tenth page was full; a run created while the pages were read does not warn. January 2027 is back to 500 / 3 000. When a pull
    request's `ci lite` carries the warning, Claude merges nothing more that day before telling Adrien
    (CLAUDE.md §5.1). The warning sits on a green check that the merge command does not read, so Claude reads the
    step's log line after each merge (the command is in CLAUDE.md §5.1 step 7). Only this repository is counted: `GITHUB_TOKEN` reads no other.

### 3.3 Merge rule

15. A pull request is merged (squash, CLAUDE.md §5.1) when `ci lite` passes and `local/verify` is `success` on its
    head SHA; `gh pr checks` lists both (a commit status shows there as a check).
16. **Ended 2026-12-15.** Temporary exception while Actions was blocked (2026-12-12 to 2026-12-15): a pull request
    whose `ci lite` run stayed queued with no job could be merged when `local/verify` was `success` on its head SHA.
    The first green `ci lite` run came on PR #1344; the following PR removed the exception from CLAUDE.md. Rule 15
    alone applies.
17. CLAUDE.md §5.1 (steps 2, 5, 7), `docs/agent/` pages that name `prepush` or the CI checks, and
    `test-suite-overhaul` rule 28 and the skills under `.claude/skills/` (`guestflow-release`, `guestflow-flaky-test`,
    `guestflow-verification-loop`) are updated in the same PR: `npm run verify` replaces `npm run prepush` and a bare
    `git push` before a push; the expected checks are `ci lite` + `local/verify`; the canary is weekly.

### 3.4 What only the release used to find (Approved 2026-12-21)

19. **`verify` runs the isolated pass** of `plugin-removal-resilience` rule 38, after the server suite, on the test files the branch touches. Amends rule 1; 3 to 8 s for most
    branches, 52 s for the largest measured.
20. **The isolated pass runs on another day.** It runs in a time zone whose date differs from Paris at that moment: `Pacific/Pago_Pago` before noon in
    Paris, `Pacific/Kiritimati` from noon, chosen when the pass starts. No run is added: the server suite just before ran in the Mac's own zone. The two tests that stopped
    v4.31.0 (#1358, fixed by #1364) are red there at any hour. On 2026-12-21, 33 tests of the whole suite were red in `Pacific/Pago_Pago`, 53 files once
    `Pacific/Kiritimati` and other hours were tried; they are all repaired in the same pull request (Adrien, 2026-12-21), so no later branch inherits one, and a red that turns out to be the
    application's is reported, not hidden in the test. Not seen: a test that fails at one time of day only (#1386, minutes before noon).
21. **No path of a developer's machine in a test.** A gate, `scripts/check-machine-paths.mjs`, refuses, in
    `e2e/` and in every test file, a literal that starts at `/private/tmp`, `/private/var`, `/var/folders` or `/Users/<name>/Documents` (Desktop, Downloads, Library). It reads the
    whole tree in under a second and runs in `prepush`, `verify` and `ci lite` (a step of the existing job: no extra run). Four E2E specs of
    #1381 wrote to such a folder: green on the Mac, they stopped v4.33.0.
22. **The release reads the weekly runs before it tags.** `/guestflow-release` step 2 reads the last `unit-tests.yml` and `e2e.yml` runs on `master`; a
    red one is explained, and fixed when its cause is still on `master`, before the tag. On 2026-12-21 both were red before v4.33.0
    was tagged: the E2E run already showed one of the two causes that then stopped it (the machine paths of rule 21). Reading costs no Actions run.

23. **The release does not replay the suites the Mac has proved** (Approved 2026-12-21; amends rule 14 and `self-update-and-releases` rule 52). From 13 to
    21 December, `release.yml` took 276 of the 395 job-minutes, about 55 per release. Its `server-tests`, `client-tests` and `e2e`
    jobs are removed; `verify` requires instead a green `local/verify` whose description says `e2e full`, on the tagged commit, or on the head of the
    pull request that produced it **when both commits hold the same tree** (true of the last eight releases). A red or pending
    `local/verify` on the tagged commit itself outranks its pull request's green one. Without that proof it is red, before
    anything is built: `npm run verify -- --full-e2e` on the tagged commit (rule 8) publishes it, then the run is re-run. `package` (Linux build,
    package checks) and `publish` do not change. A release takes about 4 job-minutes.
    *What this gives up:* the suites no longer run on Linux on the released commit, only every Monday on `master` (rule 12), read before the tag (rule 22).
    The three Release runs a suite stopped in December (v4.23.0, v4.31.0, v4.33.0) were test or workflow defects, none the application's.
24. **The dormant Pages workflow no longer creates runs** (Approved 2026-12-21; amends `architecture-docs-site` rule 10). `architecture-docs.yml` loses its
    `push` trigger and runs on `workflow_dispatch` only: it created 51 of the 109 runs from 13 to 21 December, all skipped, and a skipped run counts in rule 18.
    The trigger comes back in the pull request that enables Pages.
25. **`verify` remembers what this tree already proved** (Approved 2026-12-27; `test-suite-diet` rule 11). Every unit step (the server suite and the isolated pass, the client shards and build, the guest, studio and control-plane suites and builds) declares the subtrees of `HEAD` it reads; when each one's `git rev-parse HEAD:<path>` equals that of a green run of the same step on this Mac within 7 days (`~/.cache/guestflow-verify/steps.json`), the step is skipped, printed `↷ <step> — proved on <sha> at <time>`, and its test count is carried into the totals and the `local/verify` description. The gates, the burn-in and the E2E steps are never cached. A red step removes its entry. `--no-cache` forces a full run (it still writes); `--dry-run` lists the steps that would be skipped. `scripts/verify.mjs`.

**Edge cases:**
- `gh` not authenticated → `verify` runs the suites, prints « preuve non publiée : gh non authentifié », exits 1.
- A machine that cannot run a browser → `verify` cannot produce a proof; the step is red, not skipped.
- Two sessions verifying at once on the same Mac → allowed but slow; the agent rule stays « one heavy suite at a time ».
- A pull request opened from a branch pushed before this change → no proof; `ci lite` fails until `verify` runs.
- `local/verify` posted on a SHA that is not the head any more (a later push) → ignored; the head SHA needs its own.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/tests/` | `server/src/tests/verify-plan.unit.test.js` | C | `verify`'s pure parts: step plan, E2E jobs and scope (rule 2), refusals (rules 3-4), push decision (rule 5), status description and `ci lite` re-run (rule 6), exit code |
| `server/src/tests/` | `server/src/tests/ci-lite-workflow.unit.test.js` | C | `.github/workflows/ci-lite.yml` shape (rules 10-11) and the triggers of the other workflows (rules 12-14) |
| `server/src/tests/` | `server/src/tests/ci-workflow-hardening.unit.test.js` | T | canary assertion daily → weekly; `spec rules` / `burn-in` job assertions moved to the new test |
| `server/src/tests/` | `server/src/tests/prepush-selection.unit.test.js` | T | only if `scripts/prepush.mjs`'s exports change |

No route, controller, model or migration.

### 4.2 Client side (`client/src/`)

None.

### 4.3 Scripts, workflows, docs

| Area | File | T/C | Responsibility |
|---|---|---|---|
| scripts | `scripts/verify.mjs` | C | The CLI of rules 1-9; pure plan/description helpers exported, I/O in `main` |
| scripts | `scripts/prepush.mjs` | T | Export what `verify` reuses (selection, steps); behaviour unchanged |
| scripts | `scripts/check-local-proof.mjs` | C | Rule 10.3: polls the combined status of a SHA through the REST API (`GITHUB_TOKEN`), exit 0 / 1 with the message |
| root | `package.json` | T | `"verify": "node scripts/verify.mjs"` |
| workflows | `.github/workflows/ci-lite.yml` | C | Rules 10-11 |
| workflows | `.github/workflows/unit-tests.yml` | T | Rule 12: triggers, `spec-rules` and `burn-in` jobs removed |
| workflows | `.github/workflows/e2e.yml` | T | Rule 12: triggers, burn-in step removed |
| workflows | `.github/workflows/node-canary.yml` | T | Rule 13: weekly |
| scripts | `scripts/check-actions-usage.mjs` | C | Rule 18: runs and job-minutes of the month, warning at a ceiling, never red |
| workflows | `.github/workflows/ci-lite.yml` | T | Rule 18: `actions: read`, last step runs `scripts/check-actions-usage.mjs` |
| scripts | `scripts/check-machine-paths.mjs` | C | Rule 21 |
| scripts | `scripts/verify.mjs`, `scripts/prepush.mjs` | T | Rules 19–21: the isolated step after the server suite, the machine-paths gate |
| workflows | `.github/workflows/ci-lite.yml` | T | Rule 21: a step runs the machine-paths gate |
| skills | `.claude/skills/guestflow-release/SKILL.md` | T | Rules 22–23 |
| scripts | `scripts/check-release-proof.mjs` | C | Rule 23: the proof of a tagged commit (or of its pull request's head at the same tree), `e2e full` required; the pure decision is exported |
| scripts | `scripts/plugin-isolated-pass.mjs`, `scripts/plugin-removal.mjs` | C | Rules 19-20: the pure parts of the isolated pass (touched tests, groups, zone) and its runner (`isolated`) |
| scripts | `scripts/test-runner/test-completeness-reporter.mjs`, `scripts/verify.mjs` | T | `server-test-isolation` rule 15: the file over half the cap is announced and listed |
| workflows | `.github/workflows/release.yml` | T | Rule 23: three suite jobs removed, the proof check in `verify` |
| workflows | `.github/workflows/architecture-docs.yml` | T | Rule 24: manual trigger only |
| root | `CLAUDE.md` | T | §5.1: a usage warning stops the merges until Adrien is told |
| docs | `CLAUDE.md`, `docs/agent/*.md` naming prepush / CI checks | T | Rules 16-17 |
| specs | `specs/tech/test-suite-overhaul.md` rule 28, `specs/tech/INDEX.md` | T | Rule 18, index line |
| changelog | `changelog.d/changed--ci-lite-local-proof.md` | C | One bullet |

### 4.4 API contract

GitHub REST only: `POST /repos/{owner}/{repo}/statuses/{sha}` (write, from `verify` with the developer's `gh` token)
and `GET /repos/{owner}/{repo}/commits/{sha}/status` (read, from `.github/workflows/ci-lite.yml` with `GITHUB_TOKEN`,
`permissions: statuses: read, contents: read`).

---

## 5. Data model

None.

## 6. UI / UX

No app screen. The pull request shows two checks, `ci lite` and `local/verify`, the latter with its description
(e.g. `22 950 tests · e2e full · 24 min · Node 24.11`).

## 7. Test plan

### Server unit tests
- [x] `verify-plan.unit.test.js` — rules 1-9 (pure parts)
- [x] `ci-lite-workflow.unit.test.js` — rules 10-14
- [x] `ci-workflow-hardening.unit.test.js` — updated for rules 12-13
- [x] `plugin-isolated-pass.unit.test.js` — rules 19-20 (the zone before and after noon in winter and summer, the verify step and its no-op); rule 38 of `plugin-removal-resilience`
- [x] `check-machine-paths.unit.test.js` — rule 21 (what matches and what does not, the scope, the gate wired in prepush and `ci lite`)
- [x] `release-proof-decision.unit.test.js` — rule 23 (the proof on the tagged commit, on its pull request's head at the same tree, red, pending, absent, without `e2e full`); `test-suite-calendar-and-ci-budget.unit.test.js` pins the jobs of `release.yml`
- [x] `architecture-docs-render.unit.test.js` — rule 24 (manual trigger only)
- [x] `check-actions-usage.unit.test.js` — rule 18 (counting on recorded API pages: skipped run 0, rounding per job, multi-job runs read by job, month boundary UTC, each ceiling alone warns, API error warns and exits 0); `ci-lite-workflow.unit.test.js` pins the step and `actions: read`

### Manual verification
- [ ] `npm run verify` on this branch: every step runs, the summary prints, the branch is pushed and `local/verify`
      shows on the commit (`gh api repos/{owner}/{repo}/commits/<sha>/status`).
- [ ] Dirty tree → refused before any step; wrong Node → refused.
- [ ] `check-local-proof.mjs` against a SHA with and without the status (locally with a token).
- [ ] When Actions is back: `ci lite` green on a PR in ≤ 5 minutes.

## 8. Out of scope

- Making the repository private (planned separately; private repos have a paid minutes quota).
- Self-hosted runners (forbidden, CLAUDE.md §5.6).
- Changing the release workflow.
- Lifting the account flag (GitHub support ticket, outside the code).

## 9. Open questions

Resolved 2026-12-13 (Adrien):
- What stays on GitHub? → the fast gates + the proof check only.
- How is the proof carried? → a commit status `local/verify`.
- Which E2E locally? → the whole suite before the PR opens, touched specs afterwards. *Replaced 2026-12-17 (Adrien): touched specs only on every
  feature or fix branch; the whole E2E (smoke, bare, production build) runs at the release only, which fixes any red itself.*
- Whole E2E on a branch that moves the interface (2026-12-21)? → no, it stays at the release (rule 2 unchanged).
- While Actions is blocked? → merged on a green local proof (rule 16), from 2026-12-12 to 2026-12-15; ended.
