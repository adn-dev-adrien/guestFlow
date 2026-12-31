# Test suite overhaul — deterministic world, template database, invariant probes

| Field | Value |
|---|---|
| **Status** | Implemented — phase 1 delivered 2026-12-09 for rules 14 (harness; the F-LEAK component naming waits for phase 7), 17, 18 and 28; rules 19 and 20 follow the phases named at their markers; phases 2–9 planned in §10, each ships in its own PR |
| **Branch** | `feature/test-suite-overhaul-p1` (one branch per phase, §10) |
| **Created** | 2026-12-09 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Inputs** | `loop-dec/ci-flakes/DIAGNOSIS.md` (81 failing attempts, 2026-11-20 → 12-09); `specs/tech/server-test-isolation.md` (rules 1-25, kept — rule 1, one process and one DB per file, is the pillar); `specs/tech/spec-rule-coverage.md`; `specs/tech/e2e-playwright-smoke-suite.md`; audited sha `a865a123a` |

---

## 1. Context

Adrien, 2026-12-09, after the CI diagnosis: « Il faut tous les reprendre pour faire des tests beaucoup plus intelligents
et surtout sûrs. » The estate is large, rule-cited and well guarded *after the fact*; its fragility is structural.

### 1.1 Inventory (grep-measured on `a865a123a`, run times from CI 11-20 → 12-09)

| Suite | Files | Tests (≈) | CI time per push | How it boots | Clock | Randomness | Network | DB | Rule citation |
|---|---|---|---|---|---|---|---|---|---|
| server (`server/src/tests` + plugins) | 2 505 | 16 650 | 2 shards × 6.8-7.5 min | **one Node process per file** (`node --test`, ×4), `process.env.DB_PATH=':memory:'` at top, `require('../database')` runs every migration | real `Date`; `mock.timers` in 306 files; `TZ` set in 336 | real `crypto` (46 files) | `realQontoGuard` only (Qonto); 36 files start a fake HTTP server, 28 override `fetch` | migrated per process (669 `:memory:`, 37 temp files) | 2 442 / 2 505 files cite `specs/` |
| client (`client/src`) | 1 250 | 5 450 | 3 shards × 7.2-8.3 (max 9.9) min | Vitest jsdom, one environment per file, 3 setup files | real; `setSystemTime` in 23 files | none | `vi.mock` of the API module in 645 files, **hand-written payloads in 496** | — | 1 229 / 1 250 |
| guest + studio apps | 97 | 520 | 1.2 min | Vitest jsdom, **no `testTimeout`, `restoreMocks` not `mockReset`**, `asyncUtilTimeout 4 s` | real | none | 11 files mock | — | 97 / 97 |
| control-plane | 98 | 590 | 1.3 + 0.9 min | node --test ×1 / Vitest | real (10 files `new Date()`) | 1 | 42 files mock fetch | temp trees | 98 / 98 |
| e2e smoke | 87 specs (117 files) | 244 | 12.7 min (8.7 of tests), 1 worker | one backend + Vite, **one shared DB for every spec**, 9 chained projects | real (34 specs `new Date()`), no `page.clock` | — | `GUESTFLOW_DISABLE_OUTBOUND` | shared, wiped once | 85 / 87 |
| removal matrix (nightly) | 19 cells + 2 sweeps | full server suite per cell | 13-18 min/cell | as server | | | | | |

Billed ≈ 58 job-minutes per push (42 unit + 16 e2e).

### 1.2 Where the time goes (measured on the dev Mac, 2026-12-09)

| Per-process fixed cost | ms |
|---|---|
| `node` start | 140 |
| `require('src/database')` on `:memory:` (97 tables, every migration + seed) | **1 280-1 430** |
| same on an already-migrated copy (idempotent checks still run) | 694 |
| module graph of one route + controller | 745-810 |
| in-place reset of a migrated DB from a template (`ATTACH` + copy 97 tables; measured, not adopted — rule 11) | 4.3 |
| **open a copy of a migrated template (`new Database(buffer)`, adopted — rule 7)** | **0.05** |

Rule 24 of the isolation spec measured the same thing from the other end: 917 s serial, of which ≈ 550 s is process
start + app boot, with a median file of 0.38 s for tests mostly under 5 ms. 509 server files hold 1-2 tests and pay the
whole boot for them. The tests themselves are ≈ 365 CPU-seconds.

### 1.3 Structural causes of fragility, quantified

| Cause | Measure (files) | Failure seen | Why it is structural |
|---|---|---|---|
| Real clock in tests | server 281 `new Date()/Date.now()`, 885 hard-coded `20xx-` dates (most gated by `check-test-dates`); client 29; e2e 34; **server `src/` reads the clock raw 1 435 times in 219 files** — no clock seam | F-TIME (UTC vs Paris day), year-end and quarter-day reds (rule 25 lists 6) | Time is ambient; each test re-derives « today » its own way (`FAR_YEAR`, `today + 480`, `farDay`) |
| Unseeded randomness under a probabilistic assertion | 3 latent sites (PoW nonce 1/256, 1/4 096 ×2) + random `mkdtemp` names (115 files) | F-RAND ×2 | Assertion holds with probability 1 − 2⁻ᵈ |
| Boot per file | 2 505 processes; 735 set `DB_PATH` and migrate | 60 % of CPU; F-LOAD near caps | Process isolation is the suite's isolation, and it stays (rule 11); only the migration cost is removed |
| Shared ports / temp | 37 `listen(0)` + probe-close-rebind (TOCTOU), 86 talk to `127.0.0.1` | — so far | Works only because files are separate processes |
| Leaky process state (harmless only because each file has its own process) | **728 files write `process.env` without restoring it**; 336 set `TZ`; 47 keep module-level seed counters (`let seeded`, `let slot`); 686 files share one DB across tests with no `before/beforeEach` | order dependence inside a file (a `--test-only` run of one test fails) | Harmless today thanks to process isolation; tracked by the hygiene counter (rule 12) so it never becomes a trap |
| UI tests racing on async renders | client 943 files use sync `getBy*` (exposure, not all racy), 664 `findBy`, 515 `waitFor`; guest app least hardened (15 of the 21 F-ASYNC) | **21 F-ASYNC reds, the largest family** | Nothing lints « sync read of a value set in an effect »; shuffle is manual |
| Hand-written fixtures | server: 535 files `INSERT INTO properties`, 428 `INSERT INTO reservations` by hand, 403 fake `res` objects; client: 496 hand-written API payloads | 6 STALE e2e; silent divergence (a hand row the app cannot produce) | A schema/payload change has no single place to land |
| E2E shared world | 1 DB, 1 worker, 9 chained projects, 51 specs `toHaveCount` | 7 F-SHARED | Specs assert global counts / emptiness |
| Wording assertions | server 751, client 782 files assert accented literals (upper bound: many are legitimately about text) | 6 STALE | Behaviour tests break on copy edits; copy tests are not separated |
| Flakes born in new tests | 9 of 16 flaky sources red 0-2 days after their PR | 36 flaky attempts | The PR runs a new test once |

## 2. Goal

Every red on a PR means the PR broke a rule. A test is deterministic by construction (time, randomness, network, data
and order are owned by the test), the suite pays migration once per run instead of once per file (process isolation kept), and a new test cannot
reach `master` before it has proven it is stable.

## 3. Functional rules

**A. The deterministic world**

1. **One world per test file.** `server/src/tests/world/` (server, control-plane) and `client/src/test/world.js` (client,
   guest, studio) give a file: a frozen clock, a seeded random source, a database, an outbound guard and the builders. A
   file obtains them with `const w = world({ now: '2027-03-10T10:00:00+01:00' })`; nothing else in the file may read the
   real clock, the real environment or the network.
    > **Sans test** — planned: delivered by phase 2 of §10; that phase's PR replaces this marker by the citing test.

2. **The clock is frozen by default and injectable everywhere** (decided 2026-12-09: every new test, server, client, apps
   and e2e where feasible). Server: `utils/clock.js` (`now()`, `todayParis()`, `nowParis()`) is the only reader of the wall
   clock in `src/`; the world installs `mock.timers` on `Date` at its instant. The 1 435 raw reads in `src/` move to
   `clock.js` by ratchet (a guard counts them and fails when the count rises; it only goes down). Client: `vi.setSystemTime`
   at the same instant, `shouldAdvanceTime` for UI waits. E2E: `page.clock.setFixedTime` plus `GUESTFLOW_TEST_NOW` read by
   `clock.js` in the backend (test builds only, refused when `NODE_ENV=production`); where a journey cannot run frozen
   (a real elapsed wait), it is a `// real-clock:` test (rule 27). A test needing the real clock says
   `world({ now: 'real' })` **and** carries the justification comment of rule 27.
    > **Sans test** — planned: delivered by phase 2 of §10; that phase's PR replaces this marker by the citing test.

3. **Dates are asked of the world, never written.** `w.day(+3)`, `w.farDay()`, `w.month(+16).first()`; `check-test-dates`
   keeps refusing literals. `FAR_YEAR`/`farDay` become world methods.
    > **Sans test** — planned: delivered by phase 2 of §10; that phase's PR replaces this marker by the citing test.

4. **The clock sweep is a nightly job, not a calendar accident.** It runs the files marked `real-clock`, the files not yet on the world and the client suite
   (the whole server suite weekly) with the world instant moved to each risky instant: 23:30 UTC (00:30 Paris), the two DST days at 01:59/03:01, 31 Dec
   23:59 Paris, 1 Jan, 29 Feb, a Saturday, 11 Nov, the last day of a quarter. A file whose result changes with the
   instant is red there, with the instant in the title. (Replaces the `FAKE_NOW` probe of the December loop.)
    > **Sans test** — planned: delivered by phase 4 of §10; that phase's PR replaces this marker by the citing test.

5. **Randomness is seeded and printed.** `w.rand` is a seeded PRNG (seed from `GUESTFLOW_TEST_SEED` or the file path
   hash, printed on failure). Code that must use `crypto` (salts, tokens, PoW) is tested on assertions that hold for
   **every** value: a « wrong » nonce is found by search (`w.wrongNonce(challenge)`), never written as a literal. A
   guard refuses a literal nonce/token passed where a PoW or HMAC is verified.
    > **Sans test** — planned: delivered by phase 2 of §10; that phase's PR replaces this marker by the citing test.

6. **No real host, ever.** `realQontoGuard` generalises into `outboundGuard`: every DNS lookup and `fetch` to a
   non-loopback host fails the file (Qonto, Mollie, Google, SMTP, Météo-France, GitHub, Sowel). The world provides
   stubs per service with **recorded contracts** (`world/contracts/<service>/*.json`, request shape + answer, recorded
   once from the real API's documentation or a sandbox, refreshed by hand); a stub answers only requests that match a
   recorded contract and fails the test on any other request.
    > **Sans test** — planned: delivered by phase 2 of §10; that phase's PR replaces this marker by the citing test.

7. **The database is a copy of one migrated template** (amended 2026-12-09: copy per file, no in-place reset — files keep
   their own process, rule 11). The runner migrates once per run into a template (`build-db-template.mjs`, keyed by a hash of
   `database.js` + every plugin migration); each test process opens its own copy (`new Database(buffer)` of the template, 0.05 ms,
   or a file copy for the 37 files that need a file) instead of running 1 280-1 430 ms of migrations; measured
   ≈ −30 % boot per file (≈ 0.6 s of ≈ 2 s). `database.js` gains one branch, active only under the test runner
   (`GUESTFLOW_TEST_TEMPLATE` set) and refused when `NODE_ENV=production`: open the given template copy and skip migrations.
   Migration tests keep migrating a real file (they are the tests of `database.js`, isolation rule 4 stays).
   Amended 2026-12-18 (specs/tech/tests-on-the-full-schema.md rule 5): the default handle starts from a bootstrapped seeded template copied by the preload `server/src/tests/setup/isolateDefaultDb.js` before `database.js` opens, with no branch in `database.js` (the `GUESTFLOW_TEST_TEMPLATE` branch of this rule is not built); files that build a database by hand use `testDb()` of that spec.
    > **Sans test** — planned: delivered by phase 2 of §10; that phase's PR replaces this marker by the citing test.

8. **Fixtures go through the write path.** `w.property()`, `w.client()`, `w.stay({ nights: 3, adults: 2 })`,
   `w.payment()`, `w.plugin('hourly-resources').session()` call the same controllers/models the app uses, so derived
   columns (`finalPrice`, `balanceAmount`, numbers, history) are the app's, not the author's. A raw `INSERT` is allowed
   only to build a state the app can no longer produce (legacy row, migration input) and carries the comment
   `// legacy state: <why>`. A ratchet counts raw `INSERT INTO <core table>` in tests (535 / 428 today) and only lets it fall.
   **Scope (decided 2026-12-09):** the money families are rewritten proactively and first — pricing (273 files),
   payment-link lifecycle (58), Mollie (33), payment schedule (32), plus accounting and reservations ≈ 400 files in all
   (phase 5); every other family is rewritten when a PR touches it.
    > **Sans test** — planned: delivered by phase 5 of §10; that phase's PR replaces this marker by the citing test.

9. **Calling a controller is one line.** `await w.call(reservationsController.create, { body, user })` returns
   `{ status, body }`; the 403 hand-made `res` objects go. API-level tests use `w.http` (the Express app in-process,
   `supertest`-style over an ephemeral listener owned by the world) instead of 37 private `freePort` helpers.
    > **Sans test** — planned: delivered by phase 2 of §10; that phase's PR replaces this marker by the citing test.

10. **A file restores what it touches.** `w.env.set(name, value)` is the only way to change `process.env`; the world
    restores it at file end. `TZ` is a world option, not an assignment. Module-level mutable seed state (`let seeded`)
    becomes `before(() => w.seed(...))`.
    > **Sans test** — planned: delivered by phase 2 of §10; that phase's PR replaces this marker by the citing test.

**B. Runs**

11. **Process isolation is kept** (decided 2026-12-09, after Adrien recalled that sharing had caused instability). One
    Node process and one DB per server test file stays, as `specs/tech/server-test-isolation.md` rule 1 states. History
    confirms it: the instability of the shared-state era (one DB and one process for many files — leaked env, timers,
    module-level seeds, ports) was fixed by the isolation work (#848, #1089). No grouping of files in one process
    (`--test-isolation=none` pooled lanes) is built. The only boot saving adopted is rule 7 (migrated template copied per file).
    > **Sans test** — planned: delivered by phase 2 of §10; that phase's PR replaces this marker by the citing test.

12. **Isolation hygiene is measured, not gated** (replaces the pooled-lane eligibility check). A static counter
    (`test-hygiene.unit.test.js` reports, never fails the build) tracks: files writing `process.env` without restore (728),
    files assigning `TZ` (336), module-level mutable seed state (47), `listen` outside the world (37), raw core-table
    `INSERT`s (rule 8). The numbers go in the phase PR bodies; the world (rule 10) is how a file gets off the list. A nightly
    sample of 100 files runs each test of the file alone (`--test-name-pattern`), so in-file order dependence is found
    before it can block a future change.
    > **Sans test** — planned: delivered by phase 3 of §10; that phase's PR replaces this marker by the citing test.

13. **Order never matters.** Client, guest and studio suites run with `sequence.shuffle` in CI (today manual), seed printed.
    A file whose tests depend on each other's rows seeds in `before` and each test uses its own rows (`w.stay()` gives
    distinct dates and ids). The server suite keeps declaration order inside a file (one process per file); rule 12's
    nightly sample covers order dependence there.
    > **Sans test** — planned: delivered by phase 4 of §10; that phase's PR replaces this marker by the citing test.

14. **Every suite has the same harness.** Guest and studio apps take the client's: `testTimeout 30000`, `mockReset: true`,
    `asyncUtilTimeout 5000`, shuffle script, unhandled rejection after teardown = red with the component named (F-LEAK).
    > **Implementation note** (phase 1, 2026-12-09; studio half completed by the December loop 2, suites-ci-b4): the guest and studio apps carry the client's harness — `testTimeout: 30000`, `mockReset: true`, `asyncUtilTimeout: 5000` (`setup.js`) and the `test:shuffle` script (`vitest run --sequence.shuffle.tests`); `ci-workflow-hardening.unit.test.js` asserts both apps, and that no suite config sets `dangerouslyIgnoreUnhandledErrors`, so an unhandled error stays red. Not delivered: the post-teardown rejection does not yet name its component (F-LEAK) — planned with the async lint of phase 7 of §10.

**C. Tiers and budgets**

15. **Four tiers, each with a budget a reporter enforces** (warning above budget, red above cap):

    | Tier | What | Budget / test | Cap / test | Where |
    |---|---|---|---|---|
    | T0 guards | static checks over the repo (spec coverage, dates, clock, plugin versions, ratchets) | 5 s per guard | 30 s | `prepush` + CI first job |
    | T1 pure | function in, value out; no DB, no app | 50 ms | 5 s | server shards |
    | T2 world | controllers/models/routes on the world DB, stubs, frozen clock | 300 ms | 60 s (today's) | server shards |
    | T3 UI component | jsdom + contract fixtures + world clock | 2 s | 30 s (rule 17) | client/guest/studio shards |
    | T4 E2E | one user journey per spec rule that only a browser proves | 20 s | 30 s | Playwright |

    A test is written at the lowest tier that can prove its rule. An E2E spec that only proves what a T2 test proves is
    moved down.
    > **Sans test** — planned: delivered by phase 9 of §10; that phase's PR replaces this marker by the citing test.

16. **E2E owns its data.** Each spec creates its tenant (`e2e/fixtures/tenant.js`: its own property, client, dates far
    from other tenants) through the API and asserts only on rows of that tenant: no global count, no « empty planning »,
    no read of `/api/today` without a tenant filter (static check). Plugin-toggle and VAT-state specs keep their serial
    projects and restore state in `afterEach`. Then the `chromium` project runs with 2 workers on one backend.
    > **Sans test** — planned: delivered by phase 8 of §10; that phase's PR replaces this marker by the citing test.

17. **E2E zero tolerance, traces kept** (decided 2026-12-09): `retries: 0`, `trace: 'retain-on-failure'` in every config.
    > **Implementation note** (phase 1, 2026-12-09): every Playwright config keeps `retries: 0` and `trace: 'retain-on-failure'` (the bare config inherits both); asserted by `ci-workflow-hardening.unit.test.js` (also e2e-playwright-smoke-suite rule 25).
   > **Sans test** — proved in `guestflow-e2e`.

**D. Flakes**

18. **A new test proves stability before merge (burn-in).** (Amended 2026-12-09: new files only, 2 replays, blocking.)
    A PR job takes the test files the PR **adds** (`git diff --diff-filter=A`) and replays them **2 times** after the
    normal run: server in its own process per file (the two passes differ only by being fresh processes, `node --test`
    has no shuffle), client/guest/studio `--sequence.shuffle.tests` with a different printed seed per pass on a
    one-worker pool, e2e the added specs by explicit path with `--repeat-each=2`. A failure in either replay = red, with
    the seed (when there is one) printed. Modified files and tests added inside an existing file are not replayed (their
    flake risk is lower and the job stays under ≈ 2 min). Detection with the normal run
    included (3 passes): a 20 % flake is caught 49 % of the time, a 10 % flake 27 %, a 50 % flake 88 % — a filter against
    gross flakes, not a proof; the rest is rule 19.
    > **Tests** — `ci-workflow-hardening.unit.test.js` (« rule 18: a pull request job replays the ADDED test files twice… », « burn-in.mjs reads the files the diff ADDS »), `burn-in-selection.unit.test.js` (file selection per suite, seeds, commands).
    > **Implementation note** (phase 1, 2026-12-09): `scripts/test-runner/burn-in.mjs` is the one script; `unit-tests.yml` job `burn-in` (pull requests only, `fetch-depth: 0`, blocking) lists the added files with `--list --github-output`, then installs and replays only the suites that have one; `e2e.yml` replays the added specs with `--repeat-each=2`. The server replay is the package's own `npm test` command with its globs replaced by the added files (same flags, preloads, reporters, one process per file) with no seed (the two passes are fresh processes); client, guest and studio replay `vitest run --maxWorkers=1 --sequence.shuffle.tests --sequence.seed=<seed>`. Seeds derive from `--seed`, else `GITHUB_RUN_ID`, and are printed with the reproduction command. Only added FILES are replayed (decided 2026-12-09), and only specs under `e2e/specs` (the smoke job's config): a spec added under `e2e/bare` is not replayed.

19. **Zero tolerance, no quarantine.** A flaky test on `master` is fixed at its root or the PR that added it is reverted,
    the same day. Rationale: quarantine turns a rule into an unchecked rule (« une règle sans test est une règle non
    livrée »), needs a ledger nobody reads (see #1033), and the data shows flakes are fixed in 1-4 days anyway; burn-in
    moves the grossest detection before merge, where it is cheap. No automatic re-run.
    > **Sans test** — planned: delivered by phase 4 of §10 (the nightly clock sweep and shuffle are what find a flaky test on `master` the same day); that phase's PR replaces this marker by the citing test.

20. **Every fix of a flake adds its mechanism to a guard**, not only to the test: a sync read after an effect → lint rule;
    a literal nonce → rule 5 guard; a global count in e2e → rule 16 check.
    > **Sans test** — planned: delivered phase by phase, each guard with the phase that builds it: the nonce guard with phase 2 (rule 5), the async lint with phase 7, the e2e count check with phase 8 (rule 16); the last of them replaces this marker by the citing test.

**E. Smarter tests**

21. **Invariant probes replace families of one-off instances.** A probe is one runner + one row module per subject:
    `server/src/tests/probes/<invariant>/<subject>.rows.js` (one file per subject, §9 of CLAUDE.md kept — a new subject
    adds a file, never appends to a shared table). First probes:
    - `preview-equals-save`: for every quote-producing path (devis, fiche, site, SAS, guest app, hourly session), the
      preview total equals what the save stores, line by line.
    - `total-equals-lines`: every stored total (reservation, invoice, voucher order, session) equals Σ its lines, to the cent.
    - `write-path-guard`: every write route in `routeCensus.js` × every guard it must hold (auth role, locked fiche,
      past stay, plugin off) answers the refusal the spec states. Rows are generated from the census, so a new route
      without a row is red.
    - `idempotent-replay`: saving an untouched fiche changes nothing (no history row, no price move).
    > **Sans test** — planned: delivered by phase 6 of §10; that phase's PR replaces this marker by the citing test.

22. **Merging is by rule, never by coverage.** A one-off test may be folded into a probe row only when every rule it
    cites stays cited by the row (`check-spec-coverage` proves it before/after), and its specific case (the negative
    price, the leap night) becomes the row's input. Nothing is deleted because its lines are covered elsewhere (decision
    of 2026-11-23 kept).
    > **Sans test** — planned: delivered by phase 6 of §10; that phase's PR replaces this marker by the citing test.

23. **Client payloads come from the server's contracts.** The server world records the real response of each endpoint a
    client screen reads into `contracts/api/<method>-<path>.json` (generated by a T2 test per endpoint, reviewed in the
    PR diff). Client tests build payloads with `apiFixture('GET /api/reservations/:id', overrides)`, which validates
    the overrides against the contract's shape. A payload change on the server fails the client tests that read it in the
    same PR, instead of an e2e spec later. Hand-written `mockResolvedValue({...})` on the API module: ratchet (496 today).
    > **Sans test** — planned: delivered by phase 7 of §10; that phase's PR replaces this marker by the citing test.

24. **Behaviour tests do not pin wording.** They locate by role and by the accessible name taken from the constant the UI
    uses (`client/src/constants/`). Wording is pinned only where the rule is about the text (e-mails, legal, operator
    digest, guest-facing copy) in a `<Subject>.copy.test.jsx` / `<subject>.copy.unit.test.js`.
    > **Sans test** — planned: delivered by phase 7 of §10; that phase's PR replaces this marker by the citing test.

25. **Rule citation stays the backbone** and becomes the index the tooling uses: burn-in, `prepush`, mutation and the
    clock sweep select tests by the spec rules a diff touches (spec file changed → tests citing it; source file changed →
    tests importing it, as file lists).
    > **Sans test** — planned: delivered by phase 9 of §10; that phase's PR replaces this marker by the citing test.

26. **The quality signal is rule-level, not line-level.** Per spec: rules cited / rules total (exists); plus, on money
    paths (`utils/pricing*`, `models/*ledger*`, `controllers/*payment*`, `plugins/*/money*`), a **diff-scoped mutation
    run**: the PR's changed lines are mutated (arithmetic, comparison, boundary ±1, early return; ≤ 30 mutants) and the
    tests citing the touched spec run on each (one process per file); a surviving mutant is reported on the PR with its line.
    Advisory at first (Open Question 4, still open). No line-coverage percentage is ever a gate.
    > **Sans test** — planned: delivered by phase 9 of §10; that phase's PR replaces this marker by the citing test.

**F. Decisions of 2026-12-09 added after the draft**

27. **A real clock needs a written reason, checked by a gate.** A test that reads the real clock (`world({ now: 'real' })`,
    an unfrozen `new Date()`/`Date.now()`, a Playwright test without `page.clock`) carries, on or above the test, the comment
    `// real-clock: <why>` (« watchdog needs elapsed time », « rate-limit window »). `check-test-clock` (T0, next to
    `check-test-dates`) fails a PR when a test file it adds or modifies reads the clock unfrozen without that comment, and
    ratchets the count of legacy files so it only falls. A comment without a reason (`// real-clock:` alone) fails too.
    > **Sans test** — planned: delivered by phase 2 of §10; that phase's PR replaces this marker by the citing test.

28. **Process and tooling decisions kept consistent with this spec** (2026-12-09): Node pinned to `.nvmrc` with a weekly
    canary on the latest 24.x (daily until 2026-12-13, `ci-lite-local-proof.md` rule 13); Dependabot in monthly batches, Claude adding the plugin version bump; `npm run verify` run
    by Claude before every push (a CLAUDE.md rule; it runs everything `npm run prepush` does, which stays the fast subset, then the full suites and the E2E, and publishes the `local/verify` proof, `ci-lite-local-proof.md`), no git hook; E2E zero tolerance with traces kept on failure (rule 17);
    no quarantine, no automatic re-run (rule 19).
    > **Tests** — `ci-workflow-hardening.unit.test.js` (« rule 28: every workflow but the canary takes Node from .nvmrc… », « node-canary.yml runs weekly… », « Dependabot groups… »), `prepush-selection.unit.test.js` (plan, meta-test and E2E selection, summary and exit code).
    > *Amended 2026-12-10 (loop Dec2 r3 suites-ci-d5):* the four « meeting point » reds of round 2 were each red on a single slice tip and no gate selected them. The fixed meta set is now 9 files (`pricing-import-graph` and `pricing-compose` join it: under 6 s together), and prepush also runs the whole `tests/` folder of every plugin the branch touches (`server/src/plugins/<id>/tests`, `pluginTestsFor`). The gift-vouchers manifest test no longer pins the SDK range literally: it reads the floor from the « Demande le SDK x.y.z » line of the manifest's newest changelog entry and asserts `manifest.sdk === ^x.y.z`. Tests: `prepush-meta-set.unit.test.js`, `prepush-selection.unit.test.js`. Per-file cap: see `server-test-isolation.md` rule 27.
    > **Implementation note** (phase 1, 2026-12-09): every `setup-node` reads `node-version-file: .nvmrc`, none uses `check-latest`; `.nvmrc` is now `24.23.0` (it still said 22.22.2, a leftover of April, while CI ran Node 24 through `check-latest`: 24.23.0 is the version master's CI is green on today, 2026-12-09; the 12-01 reds came from the jump itself, not from 24.23.0 staying red, see `server-test-isolation.md`), and the README follows. `.github/workflows/node-canary.yml` runs daily (03:41 UTC) the server (2 shards) and client (3 shards) suites on the latest 24.x (`node-version: '24'` + `check-latest: true`, the only place), and opens, comments, reopens or closes one issue « Node canary failing » exactly as `plugin-removal.yml` does for its matrix; moving `.nvmrc` stays a deliberate change. `dependabot.yml`: the control-plane server and client apps are `monthly` (the guest app and studio too, in the `guest-app` plugin's repository since 2026-12-29), one group per folder (minor and patch; a major still arrives alone); the root, `server/` and `client/` stay weekly. `npm run prepush` (`scripts/prepush.mjs`, no git hook; CLAUDE.md §5.1 step 5) runs in order, against `--base` (default `origin/master`) and the COMMITTED diff: the three gates (`check-spec-coverage --changed`, `check-plugin-versions`, `check-test-dates --strict`), `release-lockfile-root-versions.unit.test.js` (rule 58 of `self-update-and-releases.md`), a fixed set of deterministic meta tests on EVERY push, whatever the branch touches (`FIXED_META_TESTS` in `prepush.mjs`: `sdk-v2-plugin-ranges`, `plugin-core-hardening-floor`, `plugin-removal-matrix`, `plugin-removal-top-level-optional`, `operator-notifications-online-sales`, `ci-workflow-hardening`, whose retry test sets `CI_RETRY_DELAY=0` so the file stays under 5 s, and — added in round 2 (suites-ci-b3 remark, round-1 verifier) — `plugin-client-sdk-floor`, the client half of the SDK floor (under 1 s); added by the December loop 2, suites-ci-b3, because a plugin bump or a new core test touches no tooling and its forgotten step was only seen by CI), plus the server tests that name a touched script / workflow / `.nvmrc` / Playwright config, and the E2E specs the branch touches (`--no-e2e` reports that step SKIPPED instead of dropping it); every step runs even after a red one, the summary lists them all, exit 1 if any is red. The local burn-in of added tests (§4.3 table) is `node scripts/test-runner/burn-in.mjs --base <ref>`, and `prepush` runs it after the meta tests and before the E2E step (skipped when no test file is added).

**Edge cases:**
- A test that must observe real elapsed time (watchdog, rate-limit window) → `world({ now: 'real' })` + the `// real-clock: <why>` comment (rule 27) + T2 cap.
- A plugin test whose plugin is removed in a removal-matrix cell → `w.plugin(id)` skips with the reason (replaces 298 `requirePlugins/optionalPlugin` call sites by one API).
- Template hash mismatch (a migration edited mid-run) → the runner rebuilds the template; a stale template is never used.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/src/domains/settings/utils/` | `server/src/utils/clock.js` (planned) | C | Only reader of the wall clock in `server/src/`: `now()`, `todayParis()`, `nowParis()`; honours `GUESTFLOW_TEST_NOW` under test only |
| `server/src/domains/settings/utils/` | 219 files reading `new Date()`/`Date.now()` | T (ratchet) | Move to `server/src/utils/clock.js` (planned), family by family as they are touched; guard keeps the count falling |
| `server/src/database.js` | `server/src/database.js` | T | Test-only branch: open template copy, skip migrations (rule 7); refused in production |
| `server/src/tests/world/` (planned) | `server/src/tests/world/index.js` (planned) | C | `world()` factory: clock, rand, env, db, outbound, builders, `call`, `http` |
| `server/src/tests/world/` (planned) | `server/src/tests/world/clock.js` (planned), `server/src/tests/world/rand.js` (planned), `server/src/tests/world/env.js` (planned) | C | Frozen clock (mock.timers), seeded PRNG + `wrongNonce`, env set/restore |
| `server/src/tests/world/` (planned) | `server/src/tests/world/db.js` (planned) | C | Opens the file's own copy of the migrated template (rule 7) |
| `server/src/tests/world/` (planned) | `server/src/tests/world/outbound.js` (planned) + `contracts/<service>/` | C | Generalised `realQontoGuard`; contract-matching stubs (Qonto, Mollie, Google, SMTP, Météo-France, GitHub, Sowel) |
| `server/src/tests/world/builders/` (planned) | `server/src/tests/world/builders/property.js` (planned), `server/src/tests/world/builders/client.js` (planned), `server/src/tests/world/builders/stay.js` (planned), `server/src/tests/world/builders/payment.js` (planned), `server/src/tests/world/builders/plugin.js` (planned) | C | Fixtures through controllers/models (rule 8); absorb `FAR_YEAR`/`farDay` and the 37 `*Fixture.js` helpers progressively |
| `server/src/tests/probes/` (planned) | `<invariant>/run.unit.test.js` + `<invariant>/<subject>.rows.js` | C | Rule 21 probes, one row module per subject |
| `server/src/tests/` | `contracts-api.<area>.unit.test.js` | C | Records `server/src/tests/contracts/api/*.json` (planned) from real responses (rule 23) |
| `server/src/tests/` | guards: `server/src/tests/test-hygiene.unit.test.js` (planned) (report), `server/src/tests/test-ratchets.unit.test.js` (planned), `server/src/tests/test-no-literal-nonce.unit.test.js` (planned), `check-test-clock` | C | Rules 2, 5, 8, 12, 23, 27 ratchets and checks (T0) |
| `server/src/tests/setup/` | `server/src/tests/setup/realQontoGuard.js` → `server/src/tests/setup/outboundGuard.js` (planned) | T | Rule 6 |
| `package.json` | `scripts.test` | T | Unchanged shape: per-file processes; the template is built before the shards |

### 4.2 Client side (`client/src/`, `server/src/plugins/guest-app/apps/{guest,studio}`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `deploy/hosting/test/` | `deploy/hosting/test/world.js` (planned) | C | `vi.setSystemTime` at the world instant, seeded rand, `apiFixture()` |
| `deploy/hosting/test/` | `deploy/hosting/test/apiFixture.js` (planned) | C | Builds payloads from `server/src/tests/contracts/api/*.json` (planned), validates overrides (rule 23) |
| config | `client/vitest.config.js`, both apps' `server/src/plugins/guest-app/apps/{guest,studio}/vite.config.js` | T | Rule 14 harness, `sequence.shuffle` in CI, unhandled-rejection naming |
| lint | `.eslintrc` (tests only) | T | `eslint-plugin-testing-library`: `prefer-find-by`, `await-async-events`, `no-wait-for-side-effects`, `prefer-presence-queries`; a local rule « no sync query for a value an effect sets » (heuristic: `getBy*` right after `render` on an element whose prop is set in `useEffect`) — advisory first |
| `client/src/pages/ReservationPage.jsx` | `refreshBasePrice` | T | Cancel the quote debounce on unmount (F-LEAK, a real app cleanup) |

No new UI component. No business logic moves to the client (§6.0 untouched).

### 4.3 E2E, scripts, CI

| Area | File | T/C | Responsibility |
|---|---|---|---|
| `e2e/fixtures/` | `e2e/fixtures/tenant.js` (planned) | C | Rule 16 tenant per spec |
| `e2e/` | ~~`playwright*.config.js`~~ (4) | T | `trace: 'retain-on-failure'`, `page.clock`, `chromium` 2 workers after rule 16 lands |
| `scripts/test-runner/` | `scripts/test-runner/build-db-template.mjs` (planned) | C | Rule 7 template, hash-keyed cache |
| `scripts/test-runner/` | `scripts/test-runner/burn-in.mjs` | C | Rule 18 (added tests → 2 replays with different seeds) |
| `scripts/test-runner/` | `scripts/test-runner/select-by-rule.mjs` (planned) | C | Rule 25 (diff → specs → citing tests; source → importing tests) |
| `scripts/test-runner/` | `scripts/test-runner/budget-reporter.mjs` (planned) | C | Rule 15 tier budgets |
| `scripts/test-runner/` | `scripts/test-runner/mutate-diff.mjs` (planned) | C | Rule 26 diff-scoped mutation |
| `scripts/` | `scripts/check-test-clock.mjs` (planned) | C | Rule 27 gate |
| `scripts/` | `scripts/prepush.mjs` (`npm run prepush`) | C | T0 guards + burn-in of added tests + affected e2e (run by Claude before every push and by the release skill; no git hook) |
| `.github/workflows/` | `.github/workflows/node-canary.yml` | C | Rule 28 daily Node canary (latest 24.x), one issue when red |
| `.github/` | `.github/dependabot.yml` | T | Rule 28 monthly batches, one group per app folder |
| `.github/workflows/` | `.github/workflows/unit-tests.yml` | T | Guards first job; template build step; burn-in job; npm cache + `npm ci` retry |
| `.github/workflows/` | `.github/workflows/nightly-clock-sweep.yml` (planned) | C | Rule 4 clock sweep + rule 12 each-test-alone sample |
| `.github/workflows/` | ~~`.github/workflows/e2e.yml`~~ | T | Browser cache, `install-deps` retry or Playwright container |

## 5. Data model

n/a (no schema change; the template DB is the existing schema, built by the existing migrations).

## 6. UI / UX

n/a (no operator-visible change; one app-side cleanup on unmount in `ReservationPage`).

## 7. Test plan (tests of the overhaul itself)

- World: a file using `world()` restores env and real timers at its end (`world-reset.unit.test.js`).
- Template: hash changes when any migration file changes; two processes opening the template see identical schemas and do not share rows; `database.js` refuses the template branch under `NODE_ENV=production`.
- Clock: under the world, `clock.now()` and `new Date()` agree; `clock.js` refuses `GUESTFLOW_TEST_NOW` with `NODE_ENV=production`.
- Outbound: a `fetch('https://api.mollie.com')` in a world file fails the file; an unrecorded request to a stub fails the test.
- Hygiene: the counter reports a fixture file writing `process.env` raw without failing the build; the each-test-alone sample reds a fixture whose second test depends on the first.
- Clock gate: a file reading `Date.now()` unfrozen without `// real-clock: <why>` fails `check-test-clock`; with the comment it passes; an empty reason fails.
- Burn-in: a synthetic added test failing 50 % of the time (seeded) is caught in ≥ 8 of 10 dry runs; a stable added test adds ≤ 2 min; a modified (not added) test is not replayed.
- Probes: deleting one row module drops the rules it cited from `check-spec-coverage` (proves rows carry rules); a route added to the census without a `write-path-guard` row is red.
- Contracts: renaming a field in a server payload turns red the client test that reads it, in the same run.
- Clock sweep: a test comparing the machine's UTC day to the Paris day is red at the 23:30 UTC instant (re-creates F-TIME of 12-04).
- Mutation: a mutant `>` → `>=` on a changed pricing line is killed by the existing tests citing `pricing-components.md`; the report lists survivors.
- Manual: one PR per phase shows its metric before/after (table in the PR body).

## 8. Out of scope

- Deleting tests by line coverage (refused 2026-11-23, still refused).
- Line-coverage gates or percentages.
- Rewriting the 2 505 server files in one go: migration is by ratchet and by family (§10); only the ≈ 400 money-family files are rewritten proactively.
- Grouping several server test files in one process (`--test-isolation=none`, pooled lane): refused 2026-12-09, rule 11.
- A git hook for `prepush`, a flaky-test quarantine (rule 19).
- Quarantine, automatic re-runs, flake ledgers (rule 19).
- Self-hosted runners (CLAUDE.md §5.6).
- Visual regression screenshots.
- Tracked by the diagnosis, not re-specified here: Node `.nvmrc` pin + daily canary and Dependabot batches (outline in rule 28), removal-matrix issue lifecycle.

## 9. Open questions

1. **Resolved 2026-12-09** — Burn-in: new files and new tests only (not modified ones), replayed 2 times (not 10), blocking
   from day one (a failure in either pass = red); e2e new specs replayed 2 times as well. Rule 18 amended.
2. **Resolved 2026-12-09** — Pooled lane: **no**. Process isolation stays (isolation spec rule 1); only the migrated template
   copied per file is adopted (≈ −30 % boot per file). Why: Adrien recalled that sharing state had caused instability, and
   git history confirms it — the isolation work (#848, #1089) fixed that instability by giving each file its own process
   and DB. Rules 7, 11-13 amended; the étanchéité counter stays as a hygiene metric (rule 12), not a gate.
3. **Resolved 2026-12-09** — Frozen clock by default in every new test (server, client, apps, e2e where feasible); the real
   clock requires `// real-clock: <why>`, checked by a gate like `check-test-dates` (rule 27, rule 2 amended).
4. Diff-scoped mutation on money paths: advisory comment, blocking, or not at all? (open; the spec ships it advisory, phase 9)
5. **Resolved 2026-12-09** — Fixtures through the real controllers: proactive rewrite of the money families first (pricing, payments, accounting, reservations ≈ 400 files, phase 5), the rest when touched (rule 8 amended).
6. Contract recording for external services: recorded from sandbox calls (Mollie test mode, Qonto sandbox) by Adrien once, or written from the providers' docs? (open; phase 2 starts from the docs)

## 10. Migration plan

Each phase is one PR (or a short series), leaves CI green, and reports its metric. Effort in agent-hours (Sonnet implementing, Opus review).

| # | Phase | Content | Effort | Risk | Metric moved (baseline → target) |
|---|---|---|---|---|---|
| **1** | **Stop the inflow** (inside the current loop) | 8 root fixes of open flakes (3 nonces via `wrongNonce`, `App.session-title`, `FinanceSection`, `ReservationPage` unmount, `timeline-scroll` ×2, client-picker, studio-settings); rule 14 harness on guest+studio; `trace: retain-on-failure`; npm cache + retry; `prepush.mjs` (T0 guards + burn-in of added tests locally); **burn-in job** (rule 18: new tests, 2 replays, blocking) | 6 | Low — tests and CI only, one app cleanup | non-PR-caused red per PR push 9.6 % → ≤ 3 %; forgotten-step reds 23/81 → ≈ 0 |
| 2 | World v1 + template DB | `utils/clock.js` + ratchet guard (baseline 1 435); `check-test-clock` gate (rule 27); `database.js` template branch + `build-db-template.mjs` (rule 7); `world()` with clock, rand, env, outbound guard (rule 6); builders for property/client/stay/payment; `w.call`, `w.http`. Opt-in; 20 pilot files converted (the 2 flaky families + 18 of the 509 one-test files) | 9 | Medium — `database.js` branch (guarded, prod-refused, unit-tested) | server CPU per DB file ≈ 2.1 s → ≈ 1.5 s (−30 % boot); boot share 60 % → ≈ 45 %; server shard ≈ 7 → ≈ 5 min |
| 3 | Hygiene counter + env/TZ cleanup | `test-hygiene` report (rule 12) and the each-test-alone nightly sample; `w.env`/`TZ` option adopted when files are touched, by family batches that need no process change | 4 | Low — report only | files writing env without restore 728 → falling per PR; in-file order dependence found nightly, 0 surprises on PRs |
| 4 | Clock sweep + order | nightly `nightly-clock-sweep.yml`; shuffle on in CI for client/guest/studio; fix what they reveal | 6 | Low (nightly first) | time-dependent reds on calendar days → found nightly, 0 on PRs |
| 5 | Money fixtures through the controllers | rewrite the money families onto world builders (rule 8): pricing 273 files, payment-link lifecycle 58, Mollie 33, payment schedule 32, accounting + reservations (≈ 400 files), in 5-6 PRs by family, each with the raw-INSERT ratchet lowered | 20 | Medium — mechanical but wide; each PR keeps every rule citation (gate-checked) | raw `INSERT INTO properties/reservations` 535 / 428 → ≤ 140 / ≤ 30 in the money families; hand rows the app cannot produce → 0 there |
| 6 | Invariant probes | 4 probes (rule 21) with rows for core + the 6 money plugins; fold one-off instances by rule (rule 22), on the freshly rewritten money files | 16 (4 PRs, one per probe) | Medium — merging must keep every citation (gate-checked) | rules covered by a cross-path invariant; server files ≈ −15 to −25 % with rule coverage unchanged |
| 7 | Client contracts + async lint | `contracts/api/*.json` recorded by T2 tests; `apiFixture`; ratchet on hand payloads (496); testing-library lint (advisory, then blocking on new files); copy tests split (rule 24) for the screens that went STALE | 12 | Medium — contract churn in PR diffs | STALE e2e reds → caught in unit; F-ASYNC inflow ≈ 0 |
| 8 | E2E tenants + parallel | `tenant.js`; convert the 51 count-asserting specs; static check; `chromium` 2 workers; demote E2E specs that prove only T2 rules | 10 | Medium — e2e ordering assumptions | e2e 12.7 → ≤ 8 min; F-SHARED → 0 |
| 9 | Rule-level signal | `select-by-rule.mjs`; `mutate-diff.mjs` on money paths (advisory); `budget-reporter.mjs` | 6 | Low | surviving mutants per money PR visible; tier budgets reported |

Total ≈ 89 agent-hours (draft was 76: phase 3 pooled lane 12 h dropped, +4 h hygiene, +20 h money fixtures, +1 h clock gate).
Order rationale: 1 stops new flakes now; 2 is the foundation everything else imports; 3-4 make the suite observable
(hygiene, clock, order) without touching the process model; 5 rewrites the money families on the world before 6 folds
them into probes, so probes are written on a frozen, controller-built base; 7-8 rely on contracts and tenants that need
the world; 9 last because it reads the rule index the earlier phases make reliable.

Target state after phase 9: ≥ 97 % of PR pushes green on first run, non-PR-caused reds ≤ 1.5 %, billed CI ≈ 58 → ≈ 46
job-min per push (template DB; no pooled lane), server boot share ≈ 45 %, zero tests deleted by coverage, every rule
still cited.
