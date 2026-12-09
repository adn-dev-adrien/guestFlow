# CI flakes — diagnosis (window 2026-11-20 → 2026-12-09, master a865a123a)

Source: GitHub API (`gh run list` / `gh run view --log-failed` / `actions/runs/<id>/attempts/1/jobs`) for the 4 workflows,
every failed run AND every first attempt hidden by a successful re-run. No suite was run locally. Raw data:
`raw/runs-*.json`, `raw/logs/*.log`, `raw/logs-a1/*.log`, per-run classification `raw/class.txt`.

## 1. Headline numbers

| Workflow | Runs | Cancelled (newer push) | Completed | Failed (final) | Failed then green on re-run | Fail rate PR | Fail rate master |
|---|---|---|---|---|---|---|---|
| unit-tests.yml | 513 | 84 | 429 | 48 | 10 | 38/263 = **14.4 %** | 10/166 = **6.0 %** |
| e2e.yml | 513 | 92 | 421 | 16 | 7 | 11/260 = 4.2 % | 5/161 = 3.1 % |
| plugin-removal.yml (nightly) | 21 | 0 | 21 | **16** | 0 | — | 15/18 scheduled nights red (+1 of 3 manual runs) |
| release.yml (tags) | 29 | 1 | 28 | 2 | 0 | — | — |

81 failing attempts on unit+e2e (58 unit, 23 e2e), all classified (§3, appendix). What they really are:

| Cause class | Unit | E2E | Total | Share | Nondeterministic? |
|---|---|---|---|---|---|
| **Flaky test** (async race, shared state, load timeout, time, random, leak) | 24 | 12 | **36** | 44 % | yes |
| **Environment drift / network** (Node `check-latest`, npm/apt timeouts) | 4 | 2 (+1 co-occurring) | 6 | 7 % | yes |
| **Process gate / meta test caught a forgotten step** (plugin bump, rule cite, date literal, lockfile, SDK changelog line, requirePlugins) | 17 | 0 | 17 | 21 % | no — would fail locally |
| **Dependabot can never pass the plugin-version gate** | 7 | 0 | 7 | 9 % | no |
| **Stale test** (product changed in the PR, the e2e spec was not updated) | 0 | 6 | 6 | 7 % | no — would fail locally |
| **Real bug caught** | 6 | 3 | 9 | 11 % | no |

So **≈ 52 % of reds are noise** (flake + infra), **≈ 37 % are « forgot a step / didn't run the suite before pushing »**, and only
**≈ 11 % are CI doing its real job**. Per push, the nondeterministic part alone turns unit-tests red ≈ 6.5 % of the time
(28/429) and e2e ≈ 3.3 % (14/421) → **≈ 9.6 % of PR pushes go red for a reason that is not in the PR**. The nightly
plugin-removal matrix is a separate problem: not flaky, **rotting** (red 9 nights in a row, then 6 more, issue #1033 still
open with 22 bot comments although the last 3 nights are green).

Trend of flaky reds per week (unit + e2e): 11-20→26: 9 · 11-27→12-03: 19 · 12-04→09: 14. Each wave is fixed within
1–4 days (#1091, #1094, #1176, #1191, #1257, #1266) — **and the next wave comes from tests added that same week.**

## 2. The key finding: flakes are born in new tests, and are only caught after merge

| Flaky source | Test added / last changed | First flaky red | Reds (final + hidden) | Status on master |
|---|---|---|---|---|
| guest app `HomePage.change-session-lock` (findByRole('alert') after refusal) | 11-29 (#1146/#1148) | 11-29 | **10** (4 on master) | quiet since #1191 (12-03); cause « not proven » (memory) |
| guest app `HeatingRoomPage.render` / `.curve-reading` (getByRole on an aria-label set in an effect) | 12-05 / 12-08 (#1251) | 12-08 | 4 | fixed #1257 (findByRole) |
| guest app `App.session-title` (document.title set in an effect, read synchronously) | 12-08 (#1249) | 12-08 | 1 | **open** |
| e2e `studio-lodging` Livret (typed into the exiting dialog's « Titre ») | 12-09 (#1264) | 12-09 | 2 (master) | fixed #1266 |
| e2e `studio-settings` Photos (img count poll 15 s) | 12-09 (#1264) | 12-09 | 1 | **open** |
| e2e `sas-day-window` (counted other specs' stays of today in the shared DB) | 11-20 (#1054) | 11-22 | 5 (2 master) | fixed #1094 |
| e2e `online-payment` toggle (plugin switched off under another spec) | 11-26 | 12-07 | 1 | fixed #1266 |
| e2e `timeline-scroll` ×2 tests (toBeDisabled 5 s after smooth scroll; fixed `waitForTimeout` window counting on a « empty » planning in a shared DB) | 12-01 (#1182) | 12-01 | 2 | **open** |
| e2e `hourly-resources-client-picker` (input visible 15 s) | 12-01 (#1182) | 12-08 | 1 | **open** |
| client `FinanceSection.single-arrival-payment` (click on a MUI button still `pointer-events:none`) | 11-26 | 11-30 | 1 (on a dependabot PR that touched no client file) | **open** |
| client `ReservationPage.stickyStrip` (debounced quote resolves after jsdom teardown → unhandled rejection fails the shard though 1873/1873 pass) | 11-29 (#1151) | 12-04 | 1 (master) | **open** |
| server `gift-voucher-orders` rule 15 (nonce `'wrong'` with a random salt at difficulty 12 = valid 1 time in 4 096) | 11-22 | 12-05 | 1 (master) | **open**; same bug at difficulty 8 = **1/256** in `public-request-challenge.unit.test.js:58` (`'zz-not-a-nonce'`) and 1/4 096 in `gift-voucher-checks.unit.test.js:33` |
| server `guest-app-feedback-4-14.bath-own` (machine day UTC vs Paris day, 00:00–01:00 Paris) | 12-04 | 12-04 23:01 UTC | 1 | fixed in its PR |
| server `public-contact-messages` rule 29 (PoW grows per address, 8 sends → 37 s, ECONNRESET) | 11-30 | 11-30 | 1 | fixed in its PR |
| server `inputShapePerField` rule 68 (60 s per-test cap) / client `moneyDialogs.invariants.sas` (180 s harness) | — | 11-23 | 4 | fixed #1091 / no recurrence since 11-23 |
| control-plane `hosting-drivers` rule 12 (secret « SK » spelled by a random mkdtemp suffix) | — | 12-08 | 1 (co-occurring) | fixed #1257 |

9 of the 16 flaky sources went red **0–2 days after the PR that added or reshaped the test**, i.e. the PR's own CI
passed by luck once and the flake was found on master or on the next unrelated PR. The existing rules (isolation spec
rules 11, 16, 17, 21, 23, 25; e2e spec rule 10) are good, but they are enforced **after** the flake, by reading logs.

## 3. Root-cause families — why each one flakes

| Family | Count | Mechanism (read in the code) | Existing guard | Gap |
|---|---|---|---|---|
| **F-ASYNC — UI race** (jsdom + Playwright) | 21 | A `getBy*`/sync read right after a render whose value lands in an effect, a click on a control that is not yet enabled, typing while an MUI exit transition keeps a twin field. Guest app suite has **no shared timeout budget** (`apps/guest/vite.config.js` sets only `asyncUtilTimeout: 4000`, no `testTimeout`, `restoreMocks` not `mockReset`), so it is the least hardened suite and produced 15 of the 21. | isolation rule 11/23 (client only); `npm run test:shuffle` is manual | Nothing runs a new test more than once before merge. |
| **F-SHARED — e2e shared state** | 7 | `playwright.config.js` runs one worker on **one DB for all 230 specs**; a spec that reads « today » or toggles a plugin sees the others' data/state, and the outcome depends on spec order and on what earlier specs created. | rule 20 of the e2e spec (workers: 1 for plugin-toggles) | Specs assert global counts / emptiness instead of their own rows. |
| **F-LOAD — timeouts under CI load** | 5 | 4-vCPU runner; heavy property-based harness tests (`moneyDialogs.invariants.*`, 180 s) and per-field fuzz (`inputShapePerField`, 60 s cap) sit near their caps; PoW work grows with requests. | rules 15, 17, 22, 24 | Quiet since 11-23; remaining risk is the 7 `harnessTimeout(180000)` files in client shard 1/3 (8.3–9.9 min of 15). |
| **DRIFT — `check-latest: true`** | 4 | Node 24.23.0 shipped 12-01; every run (master + 3 PRs) red on `server-test-env-trace` until #1176. Deliberate « early warning » (comment in unit-tests.yml), but it lands on every open PR at once. Runner image also moved to ubuntu-26.04 in the window. | — | Freshness is tested on PRs instead of on a canary. |
| **INFRA — network** | 3 | `npm ci` from the registry with **no `cache: npm`** in any setup-node (EIDLETIMEOUT ×2); `npx playwright install --with-deps` fetches apt packages each run (security.ubuntu.com 4 min then fail ×1, 2 jobs). Also ≈ 4 of the smoke job's 12.7 min are installs. | — | No cache, no retry. |
| **F-TIME** | 1 | Machine day (UTC) compared with the server's Paris day. | rules 6, 7, 25 + `check-test-dates` gate | Gate catches literals, not `new Date()` vs Paris day. Low residual. |
| **F-RAND** | 1 (+1) | Assertions that hold with probability 1 − 2⁻ᵈ (PoW nonce), random tmp names containing a test secret. | — | 3 latent sites left (§2). |
| **F-LEAK** | 1 | Vitest fails a shard on an unhandled rejection after teardown; the fiche's debounced quote is not cancelled on unmount. | — | App-side cleanup missing. |
| **GATE / META** (not flaky) | 17 | `check-plugin-versions`, `check-spec-coverage`, `check-test-dates`, plus meta unit tests (`release-lockfile-root-versions` — **4 of the last release PRs went red on their first push**, `sdk-v2-plugin-ranges`, `plugin-core-hardening-floor`, `plugin-removal-matrix` static). All are deterministic and run in < 5 s locally. | release skill documents the lockfile step | No pre-push run; the author learns it 10 min later from CI. |
| **DEPBOT** | 7 | Dependabot bumps a plugin web app's deps (`server/src/plugins/guest-app/apps/*`); `check-plugin-versions` demands a plugin version bump + French changelog lines that a bot cannot write → every such PR is red by construction. | — | Policy gap. |
| **STALE e2e** | 6 | A PR changes a label/flow (« Location (relevé) », « Options proposées », Booking host amount…) and only discovers in CI that an e2e spec asserted the old UI; the fix commit touches only the spec. | « tout tester en local avant de pousser » (memory) | E2E is 8–9 min serial; nobody runs the affected specs before pushing. |
| **NIGHTLY ROT** (plugin-removal) | 15 nights | Product PRs add tests/files that read a plugin without `requirePlugins`/`optionalPlugin`, or change seed/blockers; the matrix only runs at night and its issue (#1033) accumulates comments nobody acts on; it is never closed on a green night. | removal rules 3, 4, 27 + static check in the PR suite (caught 1 case) | The static check covers files, not behaviour (seed, blockers, e2e); fixed in batches (#1142, #1219) 6–9 days later. |

## 4. Suite shape

| Suite | Files | Runner / parallelism | Retries | Typical job time (cap) |
|---|---|---|---|---|
| server | 2 513 test files (`server/src/tests` 1 664 + plugins) | `node --test --test-concurrency=4 --test-timeout=60000`, 2 shards, exit watchdog 30 s grace, completeness reporter | 0 | 6.8 / 7.5 min (15) |
| client | 1 250 files | vitest jsdom, 3 shards, `testTimeout 30 s`, `asyncUtilTimeout 5 s`, `mockReset`, late-chunk harness | 0 | 7.2–8.3, max 9.9 min (15) |
| guest app | 97 files (guest + studio) | vitest jsdom, defaults + `asyncUtilTimeout 4 s` | 0 | 1.2 min (10) |
| control-plane | — | node --test concurrency 1 / vitest | 0 | 1.3 / 0.9 min |
| e2e smoke | 87 spec files, ≈ 231 tests | Playwright, **1 worker, one shared DB**, `retries: 0`, **`trace: 'on-first-retry'` in CI ⇒ no trace is ever recorded** (only a screenshot) | 0 | 12.7 avg, 14 max (20), of which ≈ 8.7 min of tests |
| removal matrix | 19 cells + 2 sweeps, nightly | each cell reruns the full server suite (≈ 11–15 min) + build + removal e2e | 0 | 13–18 min (35) |

Watchdogs: `scripts/test-runner/test-exit-watchdog.cjs` fails a file that does not exit 30 s after its last test (no
stall); the completeness reporter fails a shard that left tests unrun. They work: no run in the window was cancelled at a
job cap. Billed time per push ≈ 42 job-min (unit) + 16 (e2e); wall clock ≈ 10 + 14 min.

## 5. Ranked plan (impact × cost)

Expected effect is measured against the 81 failing attempts of the window.

| # | Action | Evidence | Removes | Cost | Who |
|---|---|---|---|---|---|
| 1 | **Burn-in of added/changed tests on the PR**: a job that runs every test file added or modified by the PR 10× (client/guest app: `vitest run <files> --sequence.shuffle` ×10; server: `node --test <files>` ×10 with the npm-test preloads; e2e: `playwright test --only-changed=origin/master --repeat-each=3`), on a CPU-starved setting (`--pool-options` / `taskset -c 0`) so races surface. | 9/16 flaky sources went red 0–2 days after their test was added or reshaped; the PR's single run passed by luck. | most future high-rate F-ASYNC/F-SHARED (89 % of 20 %-flakes on unit, 49 % on e2e) | M (one workflow job + one script) | **owner: blocking or advisory** |
| 2 | **Fix the open flaky tests at the root** (list below). | §2 « open » rows | 8 known residual sources (8 attempts) | S | do now |
| 3 | **Pre-push gate** `npm run prepush`: `check-spec-coverage --changed`, `check-plugin-versions`, `check-test-dates`, the deterministic meta tests (release-lockfile, sdk-v2-plugin-ranges, plugin-core-hardening-floor, plugin-removal-matrix static, useLatestPreview registries), bundle budget when client changed, and the e2e specs whose files or whose pages' components the PR touched (`--only-changed`). Called by the release skill and by every Claude implementation brief. | 17 GATE/META + 6 STALE = **23 of 81** reds (28 %), all deterministic, all < 1 min locally except the e2e part | 28 % of reds | S | do now (script); **owner: git hook or not** |
| 4 | **Infra hardening**: `cache: npm` + `cache-dependency-path` on every setup-node; `npm ci` retried once on network error; Playwright browsers cached by version and `install-deps` with a retry (or run e2e jobs in `mcr.microsoft.com/playwright:<version>` which has the deps). | 3 network reds (+1 co-occurring); ≈ 4 min of each smoke job spent installing | INFRA reds, −3 to −4 min per e2e job | S | do now |
| 5 | **Playwright `trace: 'retain-on-failure'` in CI** (all 4 configs; `on-first-retry` with `retries: 0` records nothing). | `playwright.config.js:56` | diagnosis time of every e2e red | XS | do now |
| 6 | **Node freshness on a canary, not on PRs**: pin Node in `.nvmrc` (read by all workflows), a daily `node-latest` canary workflow with `check-latest: true` that opens a PR bumping `.nvmrc` when green / an issue when red. | DRIFT 4 reds in one morning, on master + 3 PRs | DRIFT class | S | **owner** (reverses a 2026-08-07 decision) |
| 7 | **Dependabot vs plugin-version gate**: group the plugin-app ecosystems monthly and let the gate accept a lockfile-only / devDependency-only change of a plugin's web app with a bump done by a follow-up commit (or auto-bump job). | 7 reds, every plugin-app dependabot PR | DEPBOT class | S | **owner** |
| 8 | **Removal matrix: affected cells on the PR + issue lifecycle**: on a PR, run the removal cell of each plugin whose folder (or whose `requirePlugins` users) the PR touches, server-suite part only (≈ 12 min, parallel); the nightly keeps the full matrix and **closes #1033 on a green night / reopens on red**. | 15 red nights; fixes landed 6–9 days late (#1142, #1219); #1033 open while green | nightly rot | M | **owner** (2026-10-28 decision: « never a PR check ») |
| 9 | **e2e data ownership**: each spec asserts only on rows it created (filter by its own property/client) and never on « empty »/global counts; plugin-toggle specs restore state in `afterEach`. Add a static check: e2e specs calling `/api/today` or counting `[role="dialog"]` without a scope. | 7 F-SHARED | F-SHARED | M | do now for the 2 open specs; rule for the rest |
| 10 | **Guest-app suite gets the client's harness**: `testTimeout: 30000`, `mockReset: true`, a shuffle script, `asyncUtilTimeout 5000`. | 15 of 21 F-ASYNC in the guest app; its config is the least hardened | part of F-ASYNC | XS | do now |
| 11 | Quarantine with expiry (`test.fixme`-style list with a date, CI fails when expired) | — | masks, does not remove; flakes are already fixed in 1–4 days | S | **owner — recommend not now** |
| 12 | Automatic re-run of failed files with a flake ledger | — | turns a flaky red into a green + tracked entry | M | **owner** |

**Root fixes for the open flaky tests (item 2):**

| Test | Fix |
|---|---|
| `server/src/plugins/website-booking/tests/public-request-challenge.unit.test.js:58` (1/256), `server/src/plugins/gift-vouchers/tests/gift-voucher-orders.unit.test.js:145` and `gift-voucher-checks.unit.test.js:33` (1/4 096) | Build the wrong nonce by search, as line 60 of the first file already does (`while (leadingZeroBits(hash(salt+n)) >= difficulty) n++`), or put it in a fixture `wrongNonce(challenge)`. |
| `apps/guest/src/__tests__/App.session-title.test.jsx:20` | `await waitFor(() => expect(document.title).toBe('Mon bain'))`. |
| `client/src/components/reservation/__tests__/FinanceSection.single-arrival-payment.test.jsx:88` (and siblings) | `await waitFor(() => expect(button).toBeEnabled())` before `user.click` (rule 23 pattern). |
| `client/src/pages/ReservationPage.jsx:1736` (`refreshBasePrice`) | On unmount: clear the quote debounce timer and bump `pricingQuoteRequestRef.current` so a late answer is dropped — a real app cleanup, not a test tweak. |
| `e2e/specs/planning/timeline-scroll.spec.js:71` | `toBeDisabled({ timeout: 10_000 })` (same budget as the poll above it). |
| `e2e/specs/planning/timeline-scroll.spec.js:76-106` (« empty planning ») | Replace the fixed `waitForTimeout(1500/3000)` window counting by `expect.poll` until the request count is stable for N ms, and filter the planning to the spec's own property (the shared DB is not empty). |
| `e2e/specs/plugins/hourly-resources-client-picker.spec.js:53`, `e2e/specs/studio/studio-settings.spec.js:206` | Wait for the network answer that feeds the element (`page.waitForResponse`) before asserting; no longer timeout. |
| `apps/guest/vite.config.js` | Item 10. |

## 6. What it takes to be green ≥ 95 % on PRs, and the remaining risk

- Today: ≈ 9.6 % of PR pushes red for a cause outside the PR + ≈ 9 % red for a forgotten step (gate/meta/stale) ⇒ ≈ **82 %** of
  pushes green first time (measured: unit 85.6 % PR green, e2e 95.8 %).
- With items 2, 4, 5, 10 (do now): the still-open sources (8 attempts) and the network (2) go; the other 32 nondeterministic
  attempts were already fixed by #1091/#1094/#1176/#1191/#1257/#1266 ⇒ what remains is the inflow of new flaky tests,
  ≈ 3–4 % of pushes at the observed rate (3–5 new sources a week).
- + item 1 (burn-in, blocking): the costly flakes are the frequent ones (change-session-lock went red 10 times in 4 days,
  HeatingRoom 4 times in one day ⇒ ≥ 20 % per run). 10 repeats catch a 20 % flake with 1 − 0.8¹⁰ = 89 %, a 10 % flake with
  65 %; 3 e2e repeats catch a 20 % flake with 49 %. A 2 % flake slips through ⇒ residual ≈ **1–2 %**.
- + item 3 (pre-push) and 6–7: deterministic reds stop reaching CI ⇒ **≈ 95–97 % green first time on PRs**.
- Remaining risk: rare flakes (< 5 % per run) that burn-in cannot see; GitHub runner/queue incidents; a Node/runner image
  change if item 6 is refused; the nightly matrix staying red if item 8 is refused (does not affect PR colour).

## 7. Do now (this loop, no decision needed)

1. Item 2 — the 8 root fixes above (3 PoW nonces, App.session-title, FinanceSection, ReservationPage unmount cleanup, timeline-scroll ×2, client-picker, studio-settings), each cited in `specs/tech/server-test-isolation.md` / the e2e spec.
2. Item 5 — `trace: 'retain-on-failure'` in the 4 Playwright configs.
3. Item 4 — npm cache + one retry on `npm ci` and on `playwright install --with-deps`.
4. Item 10 — guest-app vitest harness aligned on the client's.
5. Item 3 (script part) — `npm run prepush`; the release skill runs it before its push (stops the « release PR red on rule 58 » pattern, 4 occurrences).
6. Item 8 (issue part only) — the nightly closes #1033 when green (no decision needed: it is bookkeeping).

## 8. Owner decisions (to ask with AskUserQuestion, in French)

1. **« Les tests ajoutés ou modifiés par une PR sont rejoués 10 fois avant le merge (3 fois pour l'E2E). Ce contrôle bloque-t-il la PR ? »**
   - Bloquant (Recommandé) — un test instable n'arrive plus sur master ; +3 à 8 min par PR qui touche des tests.
   - Indicatif une semaine, puis bloquant — on mesure d'abord le bruit.
   - Non — on garde la correction après coup.
2. **« Node : CI sur la dernière 24.x à chaque PR (alerte précoce) ou version épinglée + sonde quotidienne ? »**
   - Version épinglée dans `.nvmrc`, sonde quotidienne qui propose la montée (Recommandé) — le 01/12, Node 24.23.0 a mis 4 runs au rouge d'un coup.
   - Garder `check-latest` sur les PR.
3. **« Dependabot sur les applis des plugins (appli séjour, Studio) : comment passer la barrière de version du plugin ? »**
   - Lots mensuels, Claude ajoute la montée de version et les lignes de journal (Recommandé) — 7 PR rouges par construction.
   - La barrière accepte un changement de dépendances seul, la version monte à la prochaine PR fonctionnelle.
   - Couper Dependabot sur ces dossiers.
4. **« Matrice de retrait des plugins : rouge 15 nuits sur 18. On la fait aussi tourner sur les PR concernées ? »**
   - Oui, la cellule des plugins touchés, partie suite serveur seulement (Recommandé) — +12 min en parallèle, seulement sur ces PR.
   - Non, nocturne seulement, mais Claude lit le ticket chaque matin.
   - Hebdomadaire au lieu de nocturne.
5. **« Un test E2E instable : on relance automatiquement ? »**
   - Non, zéro tolérance comme aujourd'hui, mais avec la trace enregistrée (Recommandé) — la règle 10 tient, le diagnostic devient immédiat.
   - Relance des seuls fichiers en échec ; si c'est vert, la PR passe et le test est inscrit dans un ticket « instables » à corriger sous 7 jours.
   - Quarantaine datée : un test instable est mis de côté avec une date d'expiration.
6. **« Vérification avant push : crochet git automatique ou commande lancée par Claude ? »**
   - Commande `npm run prepush` lancée par Claude et par le skill de release (Recommandé) — rien d'imposé à la main.
   - Crochet `pre-push` installé pour tout le monde.

## Appendix — every failing attempt in the window

`U` unit-tests, `E` e2e, `*` = first attempt failed, re-run green (hidden). Classes: F-ASYNC, F-SHARED, F-LOAD, F-TIME,
F-RAND, F-LEAK (flaky); DRIFT, INFRA (environment); GATE, META, DEPBOT, STALE (process); REAL.

```
48047162169 U F-ASYNC HeatingRoomPage.curve-reading (also attempt 1)
48032665093 U F-ASYNC HeatingRoomPage.render
47757781672 U DEPBOT plugin-version gate (guest-app)
47757779860 U DEPBOT plugin-version gate (guest-app)
47628524322 U META release-lockfile-root-versions
47499732315 U F-RAND gift-voucher-orders rule 15 (nonce 'wrong' valid 1/4096)
47443290489 U F-TIME guest-app-feedback-4-14.bath-own (UTC vs Paris day, 00:01 Paris)
47395788461 U F-LEAK ReservationPage.stickyStrip (setState after jsdom teardown)
47317038052 U META release-lockfile-root-versions
47203754290 U META plugin-removal-matrix static (new tests without requirePlugins)
47192061008 U GATE plugin-version + INFRA npm EIDLETIMEOUT
47189769887 U GATE spec rule numbering
46986767973 U F-ASYNC HomePage.change-session-lock
46837073768 U F-ASYNC HomePage.change-session-lock
46692652663 U META release-lockfile-root-versions
46663937295 U REAL bundle budget +31.6 kB
46590329723 U DRIFT Node 24.23.0 env-trace (also attempt 1)
46587539538 U DRIFT Node 24.23.0 env-trace (also attempt 1)
46586224337 U DRIFT Node 24.23.0 env-trace
46586158485 U DRIFT Node 24.23.0 env-trace
46495824579 U F-ASYNC HomePage.change-session-lock
46462085242 U F-ASYNC HomePage.change-session-lock
46405753791 U F-LOAD public-contact-messages (PoW growth, 37 s, ECONNRESET)
46381742568 U META sdk-v2-plugin-ranges + hardening-floor
46371352377 U META sdk-v2-plugin-ranges
46361283841 U F-ASYNC FinanceSection.single-arrival-payment (pointer-events) + DEPBOT gate
46361235228 U DEPBOT plugin-version gate
46312086272 U F-ASYNC HomePage.change-session-lock
46279338803 U META release-lockfile-root-versions
46257345427 U META sdk-v2-plugin-ranges
46181699326 U GATE date literal
46179867740 U GATE stale spec path
46122247385 U REAL DirectionsLink mock (guest app)
45813279880 U REAL accounting replay + duplicate formula
45704343829 U META sdk-v2-plugin-ranges + hardening-floor
45239488922 U GATE date literal
45237738188 U GATE added rule not cited
45152621818 U META hardening-floor (guest-app changelog SDK)
45152126580 U F-LOAD inputShapePerField rule 68 60 s cap
45137768931 U F-LOAD moneyDialogs.invariants.sas 180 s cap
45133400457 U REAL bundle budget +0.3 kB
45119374959 U DEPBOT plugin-version gate
45119340456 U DEPBOT plugin-version gate
45119337117 U DEPBOT plugin-version gate
45119336661 U DEPBOT plugin-version gate
45061542527 U GATE added rule not cited
44696841069 U REAL useLatestPreview registry + GATE rule cites
44685858643 U REAL ReservationSasDialog.stay-step-plan (PR in progress)
48135799222 U* F-ASYNC App.session-title (document.title after effect)
48105868813 U* F-ASYNC HeatingRoomPage.render + F-RAND control-plane Litestream « SK » in mkdtemp
48031019064 U* F-ASYNC HeatingRoomPage.render
46734901732 U* F-ASYNC HomePage.change-session-lock
46606781972 U* F-ASYNC HomePage.change-session-lock
46595060407 U* F-ASYNC HomePage.change-session-lock
46310954386 U* F-ASYNC HomePage.change-session-lock
46280363490 U* F-ASYNC HomePage.change-session-lock
45154594508 U* F-LOAD inputShapePerField rule 68 60 s cap
45138009167 U* F-LOAD moneyDialogs.invariants.sas 180 s cap
48244835990 E F-ASYNC studio-lodging Livret (dialog exit transition)
48198935640 E F-ASYNC studio-lodging Livret
48148261087 E F-ASYNC timeline-scroll « Aujourd'hui » disabled after smooth scroll
47911473493 E STALE hourly-resource-sold-by-hour (spec not updated with rule 34/35)
46834515793 E STALE email-texts strict-mode (new button)
46671930635 E INFRA apt mirror (playwright install-deps)
46663937303 E F-SHARED timeline-scroll « empty planning » (fixed sleeps, shared DB)
46607186096 E REAL calendar-property-parity (InfiniteMonthScroller fixed)
46374294718 E REAL domain-privatization pricing
46250500102 E STALE domain-privatization spec
45816581461 E STALE suggested-articles (UI renamed)
45812158349 E STALE booking-intake (host amount rule 21)
45810834791 E STALE payment-ledger (« Location (relevé) »)
45062749300 E F-SHARED sas-day-window (other specs' stays today)
45058087585 E F-SHARED sas-day-window
44696841064 E REAL plugin host exports (--write-host)
48195447188 E* F-ASYNC studio-settings photo upload poll
48180248983 E* F-ASYNC hourly-resources-client-picker 15 s
47838234350 E* F-SHARED online-payment toggle (plugin state across specs)
47203754296 E* INFRA npm EIDLETIMEOUT
45152504941 E* F-SHARED sas-day-window
45139566641 E* F-SHARED sas-day-window
45051084593 E* F-SHARED sas-day-window
```

Plugin-removal nightly (all REAL rot, none flaky): red 11-20→11-28 (cells airbnb-intake, school-holidays server-suite,
then every e2e cell from 11-23), fixed by #1142; red 11-30→12-06 (hourly-resources/linen server-suite, every e2e cell,
sweep 2/2; 12-04 every server-suite cell), fixed by #1219 (12-06). Release: 48254699401 (Studio deps missing in the
release e2e job, fixed #1268), 47320924805 (a changelog fragment not folded).
