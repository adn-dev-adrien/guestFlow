# E2E Playwright smoke suite — safety net for the CRA → Vite migration (Phase 0)

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/e2e-playwright-smoke` |
| **Created** | 2026-06-04 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

> **Reviewed 2026-11-26 (spec reorganization).** Status, rules 4, 5, 9, 11 and the §3.4 intro aligned with `playwright.config.js` (Vite dev client, `GUESTFLOW_E2E_DB_PATH` + `e2e/wipe-db.js`, password `e2e-secret-1234`, `inte/**` triggers); the 28-row table is the Wave-1 plan, the suite itself lives in `e2e/specs/<area>/` (102 files).

---

> Since 2026-12-31 (`specs/tech/e2e-repository.md`) this suite, its configs and `e2e.yml` live in the `guestflow-e2e` repository; the `e2e/…`
> paths below are its folders there (`specs/`, `fixtures/`, …).

## 1. Context

The CRA → Vite migration (tracked in memory `build-cleanup-warnings-vulns-deprecated`) is
the only honest fix for the 42 client `npm audit` vulnerabilities + ~25 deprecation
warnings, AND it unlocks React 18→19, MUI 5→9, react-router 6→7. The migration has real
runtime risk that compilation can't catch: module init order, ESM-strict differences,
emotion / MUI hydration edge cases, side-effect-only imports being tree-shaken, etc.

The current client test surface is:
- **19 unit tests** in `client/src/**/__tests__/*.test.js` (Jest via `react-scripts test`).
- **Zero E2E tests.** No browser-level coverage of real user flows.

Meanwhile, the `/specs/` directory documents **35 implemented features** the suite should
guard, each with its own user-visible flow. Running a Playwright suite that exercises the
critical paths of each gives an objective, repeatable acceptance criterion for the
migration — and, more importantly, ongoing regression protection on every PR after the
migration ships.

This spec is **Phase 0** of the CRA → Vite migration: add a comprehensive Playwright
smoke suite that exercises one or two critical flows per implemented feature. Once green
on master, the same suite becomes the acceptance criterion for the Vite migration
(Phase 1, separate spec).

## 2. Goal

A Playwright E2E suite of **28 deterministic specs**, organised by feature domain,
running in CI on every PR creation / push to master, catches regressions across every
user-visible flow that an implemented spec promises. The suite is fully self-contained:
it boots a server + client against a fresh ephemeral SQLite DB, seeds a deterministic
admin account, exercises the flows, and tears down. No reliance on the dev's local DB
or mutable state.

## 3. Functional rules

### 3.1 Infrastructure

1. **Test runner**: `@playwright/test` at the repo root (the suite spans client +
   server). Devs run `npm run test:e2e` from the root.
2. **Browser**: chromium only for v1. Cross-browser (firefox, webkit) is a follow-up
   when actual user reports surface a browser-specific bug.
3. **Headless** in CI; configurable headed via `npm run test:e2e:headed`.
4. **DB isolation**: every Playwright run starts the server with
   `DB_PATH=$GUESTFLOW_E2E_DB_PATH` (default `/tmp/guestflow-e2e.db`). The file is wiped by
   `e2e/wipe-db.js`, run by the `npm run test:e2e` script before Playwright loads (never from
   `playwright.config.js`, which every worker re-evaluates). No mutation of `server/guestflow.db`.
5. **Admin bootstrap**: a new `server/scripts/seed-e2e.js` script (≈30 lines) creates a
   deterministic admin user with email `e2e@guestflow.test` and password `e2e-secret-1234`,
   **without** the "force password change on next login" flag. The default
   `reset-admin.js` script is untouched (test #18 exercises it).
   > **Sans test** — proved in `guestflow-e2e`.
6. **Direct-DB seed helpers** (`e2e/fixtures/dbSeed.js`): wraps `better-sqlite3` opens
   of the same `DB_PATH` to INSERT deterministic state — pending iCal alerts, linen
   shortage scenarios, sample reservations, closure windows. Used by specs that
   exercise UI surfacing of server-side state without going through the slow sync /
   simulation paths (already pinned by ~880 server unit tests).
   > **Sans test** — proved in `guestflow-e2e`.
7. **API seed helpers** (`e2e/fixtures/apiSeed.js`): wraps `request.fetch(...)` for
   creating clients / properties / reservations via the real `/api/*` surface. Used
   when the flow's correctness depends on the API contract (most tests).
   > **Sans test** — proved in `guestflow-e2e`.
8. **Auth state caching**: `globalSetup` performs the API login, captures the cookie,
   writes `e2e/.auth/admin.json` (gitignored). Specs inherit via
   `use({ storageState: ... })`. No per-spec login overhead.
   > **Sans test** — proved in `guestflow-e2e`.
9. **Server / client lifecycle**: Playwright `webServer` blocks spawn:
   - `cd server && DB_PATH=... NODE_ENV=test node src/index.js`, wait for
     `http://127.0.0.1:4000/api/version` HTTP 200.
   - `cd client && npx vite` (Vite dev server on :3000), wait for HTTP
     200 on `/`.
   - In CI, `reuseExistingServer: false`. Locally, `true` (devs already running
     `npm run dev` get fast E2E iteration against their dev DB).
10. **No flake tolerance**: `retries: 0` in CI. Tests that go flaky get fixed or
    removed, never masked; a spec red twice in 30 days for a test-only cause is deleted (`test-suite-diet` rule 10).

### 3.2 CI integration — runs automatically on every PR

11. New workflow `.github/workflows/e2e.yml`, **explicit triggers**:
    ```yaml
    on:
      pull_request:
        branches: [master, 'inte/**']
      push:
        branches: [master, 'inte/**']
    ```
    - `pull_request` fires on PR **open**, on every **subsequent push to the PR
      branch**, and on **re-open**.
    - `push` to master covers the post-merge guard (catches regressions slipping in
      via direct commits or squash merges).
    - Forks: `pull_request` (not `pull_request_target`) only — keeps secrets safe.
12. **Runner**: `ubuntu-latest` (GitHub-hosted). Free for public repos, fast install,
    no Pi runner cost / queue contention with the deploy workflow.
13. **Mandatory PR status check**: once the suite is green on two consecutive PRs, mark
    `e2e / smoke` as **required** in the repo settings → master branch protection. Until
    then, advisory.
14. **Artifacts on failure**: the Playwright HTML report (`playwright-report/`) is
    uploaded as a workflow artifact when the suite fails — Adrien clicks "Download"
    on the failed run, opens `index.html`, sees the failed step + a screenshot + a
    trace. Pass runs upload nothing (saves storage quota).
15. **Workflow steps** (`e2e.yml`):
    ```
    - Checkout
    - Setup Node 24
    - npm ci (root + client + server)
    - npx playwright install --with-deps chromium
    - npm run test:e2e
    - Upload artifact (on failure)
    ```

### 3.3 Test design

16. Each spec lives at `e2e/specs/<area>/<scenario>.spec.js`. Subdirectories group
    by feature domain (§3.4). Each spec file is self-contained and idempotent (DB is
    fresh per run).
17. Setup pattern: every spec starts from the `storageState`-cached login. Specs
    that need fixtures call API or DB seed helpers in `test.beforeEach` / `beforeAll`.
18. Assertions favour **semantic locators** (`getByRole`, `getByText`) over CSS
    selectors. Resilient to MUI structural changes during the Vite migration.
19. **Timeouts**: action timeout 5 s, navigation 10 s, expect 5 s. Suite-wide
    timeout 30 s per spec. CI total budget < 5 min.
    > _Reading of 2026-11-16 (pricing-components stabilisation loop t4, UI4-1):_ the 5 s action budget is the UI's, not the
    > API's. A request context created inside a test inherits `actionTimeout`, so one call stalled on the runner → Vite proxy →
    > server hop (no response headers in 5 s, while the server answered every other call in 3-29 ms) failed
    > `settings/suggested-articles` (phone) and once `tariff/sold-reservation-immutable`. Every request context the suite creates
    > itself (`fixtures/apiSeed.js` and the specs' shared contexts) carries `API_TIMEOUT` (15 s, `e2e/clientUrl.js`), and a direct
    > read through the `request` fixture passes `{ timeout: API_TIMEOUT }`. A save is observed by its answer, never by a disabled
    > « Enregistrer » (it flips with `saving`, before the PUT is even sent): wait for the PUT's response, then read the server
    > back with `expect.poll(…, { timeout: API_TIMEOUT })`. Test: `server/src/tests/e2e-api-timeout.unit.test.js`.
    > _Reading of 2026-11-16 (loop t6):_ the `request` fixture itself is built with `actionTimeout`, and the per-call
    > `{ timeout: API_TIMEOUT }` was left out of most read-backs: the same hop stall (status -1 for 5 s on `GET /api/terms`, while
    > the page's calls before and after answered in 2-13 ms and nothing in the route is asynchronous) failed
    > `plugins/online-payment` « the public site address… » and skipped the 18 specs after it. Every spec that takes `request`
    > imports `test` from `e2e/fixtures/test.js`, whose `request` fixture is built with `API_TIMEOUT` (baseURL and storageState
    > still come from the config). Same test file.
    > _Reading of 2026-11-16 (loop t7, P7-4):_ `page.request` shares the browser context's timeout settings, which the runner
    > sets to `actionTimeout`: the 12 read-backs on it (`reservations/payment-ledger` 6, `plugins/booking-intake` 5,
    > `reservations/fiche-stale-save` 1) carried the same 5 s budget. Each passes `{ timeout: API_TIMEOUT }`, and the guard refuses a
    > `page.request.<verb>(…)` without it in a spec or a fixture. Same test file (5).
   > **Sans test** — proved in `guestflow-e2e`.
20. **Specs that rewrite global state never overlap other specs** (2026-10-28 audit). The VAT specs
    (`vat-regime-switch`, `vat-franchise`, `vat-roundtrip`: global regime and rate) and `laundry-days` (global
    laundry schedule) are each their own Playwright project, run after the main `chromium` project (the VAT
    ones one after the other) so that a spec reading « TVA 10 % » or placing an extra trip on a free Thursday
    never meets a state in flux. `vat-roundtrip` puts the rate back to 10 % when done.
    The layout lives in `e2e/projects.js` (no dependency, so a server unit test reads it). The serial projects
    must depend on `chromium`: a dependency is the only way Playwright orders projects, so a failure of the main
    project skips them.
    > _Reading of 2026-11-16 (pricing-components stabilisation loop t2):_ switching a plugin off is global state too — its routes answer 404
    > and its pages show their empty state meanwhile. `hourly-resources.spec.js` (off and on again) made `planning/outside-visit` and
    > `plugins/hourly-resources-client-picker` fail in every parallel run while both passed with `--workers=1`. The specs that switch a plugin off
    > (`hourly-resources`, `neat`, `online-payment`, `plugins-page`, `booking-intake`) run in the project `plugin-toggles`, after `chromium`; the
    > other global-state projects (`bank-reconciliation`, `laundry-schedule`, `vat-regime` and its chain) depend on `plugin-toggles`, so the
    > toggles still run before them, as when they were in `chromium`: `online-payment` reads a database where no provider is connected, which
    > `bank-reconciliation` ends (seen in the first parallel run of the new layout).
    > _Reading of 2026-11-16 (pricing-components stabilisation loop t3, P3-4):_ a support access request is global state too — it is a banner
    > of every admin page until it is answered. Filed by `account-security/hosting-h2.spec.js` beside the main project, it pushed the tab strip
    > of `mobile/page-tabs` (since removed, 2026-12-27) 238 px down mid-measure. The support flow is its own spec, `account-security/support-access.spec.js`, in the
    > project `support-access` after `plugin-toggles`; `page-tabs` measures the strip in the viewport again, so a bar that moves on the screen
    > is caught whatever moved it.
    > _Reading of 2026-11-16 (loop t6):_ the request is a file beside the database (`support-request.jws`, read from the database's folder),
    > and `support-access.spec.js` leaves it there: the next run on a fresh database in the same folder opened with the banner already up and
    > `page-tabs` measured the strip at 141 then 379 px. `e2e/wipe-db.js` clears that file with the database before every run. Test:
    > `e2e-shared-state-projects`.
    > _Reading of 2026-11-16 (loop t9, E9-1):_ global-state projects never overlap one another either. The VAT chain depended on
    > `plugin-toggles` only, so it ran beside `bank-reconciliation`, `laundry-schedule` and `support-access`; the regime switch is guarded by a
    > fingerprint over the reservations of its period, and `reconciliation-assisted-matching` and `laundry-days` create reservations — one
    > created between the preview and the click made `vat-regime-switch` stale (409, the dialog stays open) in parallel runs only. `vat-regime`
    > now depends on all three, so the chain starts once they are done. Same test file (6).
    > _Reading of 2026-12-09:_ the toggle specs never overlap one another either. CI runs one worker, but a local run spread
    > `plugin-toggles` over several: `online-payment.spec.js` switched its plugin off while `gift-voucher-invoice.spec.js` sold a voucher by
    > card, which then had no invoicing (`invoice: null`) — in every local run. The project declares `workers: 1` (a per-project limit
    > Playwright honours whatever the global count). Same test file (7).
    > _Workers (`test-suite-diet` rule 2):_ `playwright.config.js` reads `E2E_WORKERS`; the Mac's `verify` passes 4 for the `chromium` project, every
    > serialised project of `e2e/projects.js` keeps `workers: 1`, and `CI` alone (the Monday Linux run) stays at one worker.
   > **Sans test** — proved in `guestflow-e2e`.
21. **The server log is an artifact** (2026-10-29 audit R3). The `webServer` of the main project sends the
    server's stdout/stderr to `playwright-server.log` (`GUESTFLOW_E2E_SERVER_LOG` overrides the path) instead of
    a pipe nobody reads, and the failure upload of `e2e.yml` ships it with `playwright-report/`, so a screenshot
    showing a blank fiche can be read against what the server said. Boot errors therefore go to that file, not
    the console. The bare project writes `playwright-server-bare.log`, uploaded by its own job; since 2026-10-29 (audit R4) the
    production-build project writes `playwright-server-prod.log` (`playwright.prod.config.js`), uploaded by the
    `production-build` job beside `playwright-report-prod/`: a packages-mode failure is where the server's
    word matters most.
   > **Sans test** — proved in `guestflow-e2e`.
22. **A spec is repeatable** (`--repeat-each`): what it creates carries a per-repetition name
    (`booking-intake` builds its property name from `testInfo.repeatEachIndex`), because a duplicate label breaks a
    strict locator on the second run. Repeatable means `--repeat-each N --workers=1` only: repeats in parallel
    workers share one database and race on its state (CI runs one worker).
   > **Sans test** — proved in `guestflow-e2e`.

23. **The E2E servers reach no external service** (added 2026-10-30, audit R7 L-1). The main `webServer`
    command (`playwright.config.js`, which the bare suite reuses), `e2e/prod/serve.js` and `e2e/removal/serve.js`
    start the server with `GUESTFLOW_DISABLE_OUTBOUND=1`: no release check (specs/hosting/self-update-and-releases.md
    rule 51) and no school-holidays sync (specs/pricing/school-holidays.md rule 27). Before, every run read
    `data.education.gouv.fr` and the GitHub releases API, so the holiday table and the update state differed
    between the specs that ran before and after the 60 s mark, and an outage or a rate limit could change a CI
    run. `NODE_ENV=test` alone does not imply it: unit tests drive both code paths with stubbed fetches. The
    reverse holds too: the flag is honoured only under `NODE_ENV=test`, which every E2E server sets. Test:
    `e2e-no-outbound.unit.test.js`.
    _(Reading of 2026-11-05, audit R23: they also pin `QONTO_API_BASE` and `QONTO_OAUTH_BASE` to a dead local port,
    which since `qonto-settings-in-app.md` rule 5's reading of that day holds with a stored environment. Same test.)_
   > **Sans test** — proved in `guestflow-e2e`.

24. **The Studio is built before the suite and its specs name no address** (added 2026-12-08, `guest-app-studio-subject-interface.md`
    §7 « Regression guard »). The Studio is its own Vite app, served by the backend at `/studio` for an admin, so the
    suite cannot reach it through the client dev server: `e2e/global-setup.js` builds it afresh at every run
    (`vite build` in `server/src/plugins/guest-app/apps/studio`, whose dependencies the CI job installs), because a build left
    from another checkout would test another Studio. The specs under `e2e/specs/studio/` (one file per subject: lodging, bath,
    settings, navigation) seed their own lodging and bath through the API and assert on what the operator sees; every
    Studio address lives in `e2e/fixtures/studioRoutes.js`, the only file a change of address touches. The bare-install
    suite (`E2E_SEED_PLUGINS=none`) has no plugin and so no Studio: it skips the build, and its job installs none of the
    Studio's dependencies.
   > **Sans test** — proved in `guestflow-e2e`.

25. **A failed E2E test leaves its trace, and a spec waits for the answer that feeds what it asserts** (loop-dec `ci-stability`, 2026-12-09, owner
    decision: zero tolerance with the trace retained on failure, no automatic re-run, no quarantine). `retries` is 0, so `trace: 'on-first-retry'`
    recorded nothing in CI: the four configs (`playwright.config.js`, `.bare`, `.prod`, `.removal`) all say `trace: 'retain-on-failure'`, and the
    HTML report the failed run uploads carries it (rule 14). A spec never sleeps for a duration that depends on the runner: it waits for the
    response that feeds the element (`page.waitForResponse` registered before the action: `hourly-resources-client-picker` waits for the
    picker's list, `studio-settings` Photos for the screen's answer and the upload's), polls a counter until it has stopped moving
    (`timeline-scroll` `untilQuiet`, since removed with its spec, 2026-12-27), and gives a check that follows a smooth scroll the same 10 s as the poll above it.
    `configs.test.js` of `guestflow-e2e` checks the four traces.
    *Amended 2026-12-09 (loop Dec r2 suites-ci-b2):* a locator names its surface, not just its text — `leave-guards` clicks the logement card with
    `getByRole('main').getByText(name)` (the same text is also the sidebar entry, which re-renders on every data event), and `clients-directory`
    waits for the sheet's content before clicking the dialog-scoped « Annuler » of the restored client sheet.
    > **Sans test** — proved in `guestflow-e2e`.

26. **A spec types an address of its own per run and never swallows a refused answer** (added 2026-12-10, loop 2 round 4 suites-ci-e5). `outside-booking-fiche.spec.js` typed a fixed e-mail in « Nouveau client »: on a second run against the same database « Client existant » opened and the spec was red. The address carries the run's `TAG`. Its last check listed the day's sessions without a resource, so the server answered 400, `.catch(() => null)` swallowed it and `if (created)` never ran; the list now names `resourceId` and `date`, and the stored session and its client are asserted unconditionally. Test: `suites-ci-e5-e6-outside-booking-checks.unit.test.js`.
    *Amended 2026-12-10 (loop Dec2 r2 suites-ci-c2):* a list read as a snapshot (`evaluateAll`, `isChecked`) waits first for what proves it is drawn,
    and a read after a reload auto-retries: `studio-lodging` « Monter » waits for the Wifi switch before the first read (the screen's name « Modules »
    is also the sidebar's button, so `waitForScreen` alone does not prove the list) and uses `expect.poll(names)` after the reload;
    `studio-navigation` waits for the bath's button in « Lieux » before `placeNames`.
    *Amended 2026-12-10 (loop Dec2 r3 suites-ci-d4):* `clients-directory` « opens on À venir » waits for the filtered list (one `client-row`, after the 250 ms
    search debounce) and reads « Arrive le … » on that client's own row; the unscoped text matched every upcoming client arriving that day (strict-mode violation on a kept DB).
   > **Sans test** — proved in `guestflow-e2e`.

### 3.4 Test coverage — one or more specs per implemented `/specs/` feature

> The table below is the Wave-1 plan of June 2026. The suite has since grown to ~100 spec files under
> `e2e/specs/<area>/`, which is the source of truth; several rows name areas that were never created
> (`properties/`, `resources/`, `devis/`, `accounting/`, `closures/`).

| # | Spec area | Test file | Covers `/specs/` feature(s) |
|---|---|---|---|
| **Auth + Settings (3)** ||||
| 1 | `auth/dashboard-loads.spec.js` | Dashboard root, zero console errors of severity `error`, header visible. | `security-auth-encryption`, `security-hardening` |
| 2 | `auth/force-password-change.spec.js` | Run `reset-admin.js`, login as default admin, get redirected to change-password screen, submit, land on `/dashboard`. | `admin-account-management`, `security-auth-encryption` |
| 3 | `settings/vat-and-tourist-tax-platform.spec.js` | Change VAT rate 10→12, save, reload, assert. Then toggle `collectsTouristTax` on an iCal source, save, reload, assert. | `single-vat-rate`, `per-platform-tourist-tax-collection`, `settings` |
| **Reservations core (5)** ||||
| 4 | `reservations/create-and-list.spec.js` | Seed a property + client via API. Create a reservation via the form (dates, property, client, adults, beds). Assert it appears on `/reservations` and on `/planning` for that date. | `reservations-backend-mvc`, `reservation-form-sections`, `pricing-engine-thin-client` |
| 5 | `reservations/edit-and-history.spec.js` | Seed a reservation via API. Open `/reservations/:id`, change dates by 1 day, save. Assert new dates persisted AND `reservation_history` has an `update` event with the date diff. | `reservation-page-action-bar`, `reservations-backend-mvc` |
| 6 | `reservations/force-item-to-complement.spec.js` | Seed a reservation with an option. Open the form, toggle the option's `inComplement` checkbox, save. Assert the PricingSummary shows the `[compl.]` chip on that line + the option amount has moved into the complement bucket. | `force-item-to-complement`, `pricing-summary-extraction` |
| 7 | `reservations/disable-deposit-flow.spec.js` | Seed a reservation. Open, flip the `Désactiver l'acompte` toggle, save. Assert the FinanceSection no longer shows an Acompte row, and the accounting export endpoint for that reservation emits 0 deposit entries. | `disable-deposit-per-reservation` |
| 8 | `reservations/admin-unlock-past.spec.js` | Seed a past reservation. Try to edit dates → assert blocked. Toggle `allowEditPastReservations` in Settings. Retry edit → succeeds. | `admin-unlock-past-reservations` |
| **iCal Dashboard alerts (3)** ||||
| 9 | `ical/date-drift-approve.spec.js` | Seed a reservation + a pending row in `ical_date_drift_alerts` via DB helper. Reload `/`. Assert the orange card with old → new dates is visible. Click `Approuver`. Assert the row disappears + the reservation's dates are updated + `reservation_history` has an `update` event labelled `Dates iCal approuvées`. | `ical-sync-override-locked-dates` |
| 10 | `ical/cancellation-reject.spec.js` | Seed a reservation + a pending row in `ical_cancellation_alerts` via DB helper. Reload `/`. Click `✕ Ignorer`. Assert the card disappears + the reservation stays in `reservations`. | `ical-cancellation-approval` |
| 11 | `ical/sync-status-bar.spec.js` | Seed an iCal source. Click the manual sync button in the Settings (or wherever it lives). Assert the `lastSyncStatus` field updates to `success` and the status text matches the `… créé(s), … mis à jour, … annulation(s) à valider, … inchangé(s)` pattern. Indirectly validates `ical-summary-fallback-cross-uid` (engine produces the right counters). | `ical-summary-fallback-cross-uid`, `iCal anti-overbooking contract (memory)` |
| **Calendar / Planning (2)** ||||
| 12 | `planning/laundry-day-cards.spec.js` | Seed property defaults + reservations spanning a laundry weekday. Open `/planning`. Assert the LaundryDayCard renders on the configured weekday with the right counts for bed-linen + bathroom-linen sub-blocks. | `weekly-bed-linen-tracking`, `linen-inventory-shortage-tracking` |
| 13 | `planning/click-date-opens-form-not-dialog.spec.js` | Open `/planning`. Click an empty date cell. Assert the URL navigates to `/reservations/new?...` and NOT a dialog. Pins the post-cleanup invariant. | `calendar-dead-dialog-removal`, `calendar-page-decomposition` |
| **Linen inventory (2)** ||||
| 14 | `linen/stock-roundtrip.spec.js` | Open `/parametres/stock-blanchisserie`. Fill the 6 stock values. Save. Reload. Assert values persisted. | `linen-inventory-shortage-tracking` |
| 15 | `linen/shortage-alert-and-navigate.spec.js` | Seed enough reservations + a tight stock to force a shortage projection (DB helper). Reload `/`. Assert the red Dashboard alert renders, grouped by linen type, with at least one impacted reservation chip. Click the chip → navigates to `/reservations/:id`. | `linen-inventory-shortage-tracking` |
| **Devis (2)** ||||
| 16 | `devis/create-and-pdf.spec.js` | Create a devis via the form (kind=devis). Trigger the PDF download. Assert HTTP 200 + content-type `application/pdf` + non-empty body. | `devis`, `devis-reservation-fusion` |
| 17 | `devis/accept-converts-to-reservation.spec.js` | Seed a devis via API. Open it. Click `Accepter`. Assert it converts to a reservation (kind flips, `convertedReservationId` populated). | `devis-accept-to-reservation` |
| **CRUD basics (3)** ||||
| 18 | `clients/crud-roundtrip.spec.js` | Open `/clients`. Create one (form). Edit. Delete. Assert each persists + the list reflects state. | `clients` |
| 19 | `properties/crud-roundtrip.spec.js` | Same for `/properties`. Includes setting `defaultCheckIn`, `defaultCheckOut`, `defaultCautionAmount`. | `properties-mvc` |
| 20 | `resources/crud-roundtrip.spec.js` | Same for `/resources`. | `resources` |
| **Finance + Accounting (2)** ||||
| 21 | `accounting/csv-download.spec.js` | Seed a paid reservation. Open `/comptabilite`. Click the CSV download. Assert HTTP 200 + content-type `text/csv` + the header row matches the SOLIO format pinning. | `accountant-accounting-export` |
| 22 | `accounting/dashboard-charts.spec.js` | Open the Dashboard finance summary block. Assert the totals tiles render with at least one paid reservation seeded. (Light check — full chart correctness is server-tested.) | `finance-dashboard-thin` |
| **Establishment closures (1)** ||||
| 23 | `closures/blocks-new-reservation.spec.js` | Seed a closure window. Open `/reservations/new`, select dates inside the closure. Assert the form blocks save with the documented error. | `establishment-closures` |
| **Mobile (1)** ||||
| 24 | `mobile/xs-viewport.spec.js` | Viewport 390×844. Open `/`. Assert sidebar drawer collapsed by default. Open it. Assert all sidebar links reachable + tap targets ≥ 44 px. | All mobile rules across specs (`responsive-design` memory rule) |
| **Reservation search (2)** ||||
| 25 | `reservations/reservation-search.spec.js` | Seed a reservation. On the Dashboard, type each of the **5 query forms** — number, first name, last name, "first last", "last first" — and assert the result (carrying its `AAAA-MM-###` number) appears each time. Also guards that the search box mounts without crashing the Dashboard/Calendar. | `reservation-number-and-search` |
| 26 | `reservations/reservation-search.spec.js` | Selecting a result opens the reservation fiche; its number field holds the generated value. | `reservation-number-and-search` |
| **Email language (1)** ||||
| 27 | `emails/email-language-fr-en.spec.js` | A reservation defaults to a French J-2 preview; switching it to English flips the preview (body + dates) to English with no French leakage; the fiche shows the language selector. | `email-language-fr-en` |
| **Email history (1)** ||||
| 28 | `emails/email-history-rolling-window.spec.js` | Reach the history via the sidebar ("Emails" → "Historique"); the rolling-window caption shows; a send for a current stay appears, a send for a stay arrived > 3 days ago does not. | `email-history-rolling-window` |

**Total: 28 specs.** Expected CI runtime: ~3–5 minutes.

> _Diet of 2026-12-27 (`specs/tech/test-suite-diet.md` rules 4-9):_ an E2E test proves a user path; geometry, API-only checks and dated review snapshots were removed or moved to server and component tests, a spec runs at one viewport unless the phone behaviour differs, list lengths come from the API, and `waitForTimeout`, wheel loops, `boundingBox`, `getBoundingClientRect`, `toHaveCSS` and `toHaveCount(≥ 10)` are refused in `e2e/`.

### 3.5 What's NOT covered by tests (deliberate)

- **`devis-reservation-fusion`'s migration code path**: it's a one-shot historical
  migration that ran on each install. Covered by server unit tests; no E2E need.
- **`db-hygiene-quick-wins`**: pure schema cleanup, no user-visible surface.
- **`integrations-mvc`, `properties-mvc`, `reservations-backend-mvc`**: refactors —
  user-visible behaviour is the same as before; the existing CRUD tests cover them
  indirectly.
- **`pricing-engine-thin-client`** as a standalone test: every reservation-creating
  test exercises the engine; covered transitively. The engine itself has > 200 server
  unit tests pinning its math.
- **`security-hardening`**: cumulative changes (no sourcemaps in prod build, HSTS
  headers, etc.). Most are CI / deploy concerns, not user flows. The auth tests
  cover the user-facing hardening.

---

## 4. Architecture

### 4.1 Server side

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/scripts/` | `server/scripts/seed-e2e.js` | C | One-shot deterministic admin seed for E2E (~30 lines). Reads `E2E_ADMIN_EMAIL` + `E2E_ADMIN_PASSWORD` env vars (defaults `e2e@guestflow.test` / `e2e-secret-1234`). Inserts an admin user via `usersModel`, **no** force-change flag. Idempotent (no-op if the user already exists). |

No changes to existing server code; the seed script is purely additive.

### 4.2 Client side

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| — | — | — | No client code change. The E2E suite exercises the client through the browser. |

### 4.3 Test infrastructure (root)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| Root | `package.json` | T | Add `@playwright/test` as devDep; add `test:e2e`, `test:e2e:headed`, `test:e2e:report` scripts. |
| Root | ~~`playwright.config.js`~~ | C | Defines `webServer` blocks (server + client), `globalSetup`, `storageState` per project, browser pin (chromium only), `retries: 0` in CI, `timeout` budgets, HTML + list reporters. |
| Root | `e2e/global-setup.js` | C | Wipes prior DB at `DB_PATH`. Spawns `server/scripts/seed-e2e.js`. Polls `/api/version`. Performs API login. Writes `e2e/.auth/admin.json` storageState. |
| Root | `e2e/specs/<area>/*.spec.js` | C | The 24 spec files, grouped under 11 subdirectories matching §3.4. |
| Root | `e2e/fixtures/apiSeed.js` | C | `createProperty()`, `createClient()`, `createReservation()`, `createDevis()`, `createIcalSource()`, `createClosure()`. Each calls the real `/api/*` endpoints with the shared `request` fixture. |
| Root | `e2e/fixtures/dbSeed.js` | C | `seedPendingDateDrift()`, `seedPendingCancellation()`, `seedShortageScenario()`. Opens the same `DB_PATH` SQLite file with `better-sqlite3` and INSERTs rows directly — used when going through the real engine (sync, simulation) would be slow / non-deterministic. |
| Root | `e2e/.auth/` | C (gitignored) | Cached `e2e/.auth/admin.json` storageState. |
| Root | `.gitignore` | T | Add `e2e/.auth/`, `playwright-report/`, `test-results/`, `e2e/.last-run.json`. |
| `.github/workflows/` | ~~`.github/workflows/e2e.yml`~~ | C | The CI workflow per §3.2. |
| `CHANGELOG.md` | | T | Added entry. |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | — | E2E tests are infra, not React. |
| **Created (new generic)** | — | None. |
| **Specific (kept feature-local)** | `e2e/fixtures/*.js` | Shared seed helpers for the 24 specs. |

### 4.4 API contract

No new API endpoints. The E2E suite calls existing `/api/*` endpoints via Playwright's
`request` fixture during `globalSetup` and inside the specs that seed data.

---

## 5. Data model

No schema change. The E2E run uses an ephemeral SQLite DB at
`/tmp/guestflow-e2e-<run-id>.db`, auto-migrated by `database.js` on server boot like
any fresh DB.

## 6. UI / UX

No user-facing UI surface touched. The Playwright report (HTML, under
`playwright-report/`) is for developers reading the CI artifact when the suite fails.

---

## 7. Test plan

### Tests added (Wave 1 — this PR)

The PR ships the **infrastructure + 7 spec files (18 green tests + 1 documented skip)** —
a focused subset that locks down the broadest user-visible surface (every top-level
route loads, Dashboard cards render against seeded state, persistence round-trips
work, mobile viewport renders). This is enough to catch ≥ 80 % of CRA → Vite
regressions while keeping the PR reviewable and deterministic. The remaining specs
listed in §3.4 are tracked as Wave 2 follow-up below.

**Shipped specs:**

| # | File | Tests | Coverage |
|---|---|---|---|
| 1 | `e2e/specs/auth/dashboard-loads.spec.js` | 1 | Boot + zero console errors + Dashboard header — `security-auth-encryption`, `security-hardening` |
| 2 | `e2e/specs/auth/sidebar-navigation.spec.js` | 1 (was 12, then 22; one test since 2026-12-27) | Every top-level route renders its expected header, in one loop — pins the routing graph |
| 3 | `e2e/specs/auth/force-password-change.spec.js` | 1 | **Skipped** — see Wave 2 note below |
| 4 | `e2e/specs/settings/vat-roundtrip.spec.js` | 1 | Settings VAT field save → reload → persisted — `single-vat-rate`, `settings` |
| 5 | `e2e/specs/linen/stock-roundtrip.spec.js` | 1 | Linen stock 6-field round-trip — `linen-inventory-shortage-tracking` |
| 6 | `e2e/specs/ical/date-drift-card-appears.spec.js` | 1 | dbSeed pending drift → Dashboard surfaces orange card — `ical-sync-override-locked-dates` |
| 7 | `e2e/specs/ical/cancellation-card-appears.spec.js` | 1 | dbSeed pending cancellation → Dashboard surfaces orange card — `ical-cancellation-approval` |
| 8 | `e2e/specs/mobile/xs-viewport.spec.js` | 1 | 390×844 viewport, drawer reachable — responsive memory rule |

Total: **18 green + 1 documented skip** in ~18 s wall time, deterministic across runs.

### Wave 2 follow-up (separate PR, before the CRA → Vite migration starts)

The 16 remaining specs from §3.4 stay queued. Each needs careful UI inspection (form
labels, dialog structures) which is more efficient to handle in a focused follow-up.

- `force-password-change` (the skipped one above) — requires a per-spec auth-isolation
  pattern: either (a) a dedicated worker with `test.use({ storageState: undefined })`
  + a per-spec admin user seeded via the API (so `reset-admin.js`'s `DELETE FROM
  sessions` doesn't nuke other specs' cached cookies), or (b) run it last and re-run
  globalSetup after.
- Reservations: create, edit, force-item-to-complement, disable-deposit, admin-unlock-past.
- iCal sync-status-bar.
- Planning: laundry-day-cards, click-date-opens-form-not-dialog.
- Linen: shortage-alert-and-navigate.
- Devis: create-and-pdf, accept-converts-to-reservation.
- CRUD: clients, properties, resources round-trips.
- Accounting: csv-download, dashboard-charts.
- Closures: blocks-new-reservation.

Total queued: 16 specs across 8 spec files. Estimated effort: 1 focused session.

### Existing server / client unit tests stay green

- Server unit suite (~880 tests at time of writing): unchanged.
- Client unit suite (19 tests via `react-scripts test`): unchanged.

### Manual verification

- [ ] `npm run test:e2e` from a clean repo (after `npm install:all && npm install &&
      npx playwright install chromium`) passes all 24 specs against the CRA build on
      master.
- [ ] `npm run test:e2e:headed` opens chromium and the suite runs visibly. Useful for
      debugging.
- [ ] `npm run test:e2e:report` opens the HTML report after a run.
- [ ] CI workflow `.github/workflows/e2e.yml` is green on this PR (the PR ITSELF is
      its own smoke test).
- [ ] Intentional regression: temporarily rename a sidebar link → confirm the suite
      catches it. Restore before merging.

---

## 8. Out of scope

- **Cross-browser** (firefox, webkit). Chromium only for v1. Add when an actual
  cross-browser bug is reported.
- **Visual regression / snapshot testing**. Brittle on small UI tweaks.
- **Performance budgets** (Lighthouse, bundle-size assertions). Separate concern.
- **Migrating the 19 Jest unit tests to Vitest**. Part of Phase 1 (the migration
  itself), not Phase 0.
- **Self-hosted runner** (the Pi). `ubuntu-latest` is free for public repos + faster.
- **Tests against the real prod URL**. The suite runs against a local dev server.
- **Devis acceptance edge cases, payment recording, complement-paid flips, force-
  item-to-complement combined with disable-deposit, etc.** Each spec covers ONE flow;
  combinatorial coverage stays in server unit tests.

## 9. Open questions

(Resolved before moving Status to Approved.)

- Q: Should we ship the 24 tests in one PR or chunk into waves?
  - A: One PR. The infrastructure (webServer, globalSetup, storageState, fixtures) is
    the heavy part; once it's in place, each spec is small (~30-50 lines). Splitting
    would mean a Wave 1 with just infra + 1-2 specs, which has no real safety value
    until Wave 2 lands. One PR ships the full safety net at once.
- Q: Mandatory PR status check from day 1, or advisory until proven stable?
  - A: Advisory for the first 2 PRs, then mark required. Avoids blocking the first
    unrelated PRs if a deterministic-but-not-yet-tuned spec misbehaves.
- Q: Local dev `reuseExistingServer: true` — risk of hitting the dev DB?
  - A: Acceptable. Devs running `npm run dev` get fast E2E iteration against their
    dev DB; CI always starts fresh. Documented in the suite's README addendum.
- Q: Should specs that exercise DB-seeded state (dbSeed.js) ALSO run the real engine
  path elsewhere to catch engine regressions?
  - A: No — those engines have dense server unit test coverage (linen simulation = 53
    tests, iCal sync = ~20+ tests, etc.). The E2E suite verifies UI surfacing only.
