# Plugin removal resilience — every plugin can go, and everything else keeps working

| Field | Value |
|---|---|
| **Status** | Implemented (rules 1–32) — rules 33–37 Approved 2026-12-16 — rules 38–39 Approved 2026-12-21 |
| **Branch** | `feature/plugin-removal-resilience` (from `inte/plugins` at 645e812d) |
| **Created** | 2026-10-28 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Builds on** | [`plugins-phase-0-foundation.md`](plugins-phase-0-foundation.md) rule 28 (bare install), [`plugins-phase-1-sdk.md`](plugins-phase-1-sdk.md) rules 2–4, [`plugins-phase-4-registry.md`](plugins-phase-4-registry.md) rules 14, 19 |
| **Summary for review** | [`docs/specs/2026-10-28-plugin-removal-resilience.html`](../../docs/specs/2026-10-28-plugin-removal-resilience.html) |

> **Amended 2026-12-16 (rules 33–37, [`ci-lite-local-proof.md`](../tech/ci-lite-local-proof.md) rule 13).** The matrix leaves GitHub Actions: it cost 361 of the ≈ 470 job-minutes the account still spent each week after the 2026-12-12 flag, 85–90 % of each cell being a full server suite. A cell now runs a selection of the server suite, one bare pass replaces nineteen full runs, and the whole matrix runs on the Mac before every release (rule 37). Rules 7, 13, 15 and 30 keep their checks; where they say « nightly », « workflow » or « issue », rules 36–37 now apply.

> **Reviewed 2026-11-26 (spec reorganization).** The « 16 plugins » counts are the 2026-10-28 audit snapshot: the catalogue now holds 18 manifests (`guest-app`, `gift-vouchers` added); the matrix is driven by the plugin folders, so the rules apply to them unchanged.

---

## 1. Context

Feedback of 2026-10-28 on the `inte/plugins` shadow: « Il faut que tu testes si le retrait de plugin
permet tout de même à tout le reste de fonctionner. Ce que je veux c'est que tu testes le retrait de
chaque plugin, et pour chaque retrait tu t'assures que tout le reste fonctionne encore. »

GuestFlow ships 16 plugins (re-audited on 2026-10-28 against `inte/plugins` 645e812d, which holds the whole 28/10 wave: the catalogue is unchanged — 16 manifests, the same ids and requirements — and the wave added no host slot a core file reads by plugin id; `online-payment` gained its reconciliation tables and `linen` its schedule tables, already declared in their erasure lists) (`server/src/plugins/<id>`, `client/src/plugins/<id>`, one `manifest.json`
each). Today CI proves two extremes only:

- **everything installed** — the server suite, the client suite and the E2E smoke (`e2e.yml` « smoke »);
- **nothing installed** — the bare-install suite (phase 0 rule 28, `e2e.yml` « bare install »).

Nothing proves the 16 states in between — « every plugin but this one » — nor the three ways a plugin
leaves: **deactivated** (row `enabled = 0`, data and settings kept, phase 0 rule 5), **uninstalled**
(row deleted, data kept, rule 6, optionally purged, phase 1 rules 12, 21–24), and **absent** (its code
is not shipped: a package missing or incompatible, phase 4 rule 14, or a distribution without it).

### 1.1 What was measured on 2026-10-28

Three experiments, all reproducible from the scratchpad scripts described in §7.4.

**A. Deactivate / uninstall / reinstall, one plugin at a time, on real data.** A copy of the shadow
database (prod data of 2026-10-22), the production build (`GUESTFLOW_PLUGINS=packages`, built client,
`plugins-dist/`) on port 4860. For each of the 15 installed plugins: deactivate through
`POST /api/plugins/:id/deactivate` → headless sweep of 40 pages (the core pages, five fiches carrying
plugin data, the plugin pages typed by hand), recording page errors, console errors, every `/api`
answer ≥ 400 and the error boundary → reactivate → `DELETE /api/plugins/:id` (data kept) → **restart**
(the package is then really not loaded: `entries.json` no longer lists it) → same sweep → reinstall →
restart → same sweep.

Result: see §1.3 — the runtime holds; the breakages are elsewhere.

**B. The plugin's code absent.** For each of the 16 plugins, a sandbox copy of the worktree with
`server/src/plugins/<id>` and `client/src/plugins/<id>` deleted and its line removed from both module
lists, then: boot, the full server suite, the full client suite, diffed against an untouched sandbox.

**C. Static map.** Every import, hard-coded id, `isLive(...)` call, plugin-owned table read by the core,
and cross-plugin collaboration (§1.2).

### 1.2 Dependency map — what depends on each plugin

Runtime couplings are all gated by `registry.isLive(id)` (core) or by the plugin registry hooks
(`emailProviders`, `sasProviders`, `sasCommits`, `priceLineContributor`, `reservationBlocks`,
`attention`, `pushChannels`, events, client slots) — a plugin that is not live contributes nothing.
No core source file imports a plugin folder (guarded by `tests/plugins-phase-1-sdk.unit.test.js` and
`client/src/plugins/sdk/__tests__/registry.test.jsx`), and no plugin source imports another plugin.

| Plugin | Core couplings (all gated) | Other plugins | Tables it owns (left behind on uninstall) | Tests outside its folder that import it |
|---|---|---|---|---|
| `accounting-export` | role `accountant` (`ROLE_PLUGINS`, uninstall blocker), Finance menu for accountants | — | none (settings only) | 12 core server tests (`arrival-payment-books`, `cancellation-accounting`, `reservation-ledger-*`, `tourist-tax-collection-coverage`…) |
| `airbnb-intake` | intake banner (SDK `IntakeBanner`), attention | — | `airbnb_intakes` | — |
| `booking-intake` | public route `/public/booking-intake` (operator userscript) | — | `booking_intakes`, `booking_dismissals` | `dashboard-attention` |
| `domain-privatization` | stay composer / holds / save / conversion / tourist-tax seams (`utils/stayComposers.js`, `stayHolds.js`, `staySeams.js`), the `reservationBlocks` fiche payload; **while off, a saved privatization is refused any save that would re-price it** (`400 STAY_COMPOSITION_UNAVAILABLE`, `staySeams.judge`) instead of being re-priced as a one-property stay; **it cannot be deactivated or uninstalled while a non-cancelled privatization reservation has not ended** (`409 PRIVATIZATIONS_UPCOMING`: the holds are read only while live, so its non-lead properties would go back on sale) | `hourly-resources` (resource holds, outside bookings asked through `resourceBookingOffer`) | `privatizations`, `privatization_properties`, `privatization_property_nights`, `privatization_extra_beds` | `stay-composer-pipeline`, `stay-holds-consumers`, `stay-holds-dates` |
| `gate-access` | email tokens `gateAccessCode`/`gateAccessUrl` + flag (empty when not live, `emailContextBuilder.js:463`), public `/public/v1/gate` (the house calls it) | its step inside `sas` | `gate_key_results`, `gate_connector_state` | `dashboard-attention`, `hosting-h2-support-*` (2), `plugins-phase-1-sdk` |
| `gites-de-france-intake` | intake banner, attention | — | `gdf_intakes` | `dashboard-attention` |
| `google-calendar` | legacy settings map (`utils/pluginsSchema.js`) | — | none | `plugins-phase-0`, `plugins-phase-1-sdk` |
| `google-vacation-rentals` | — | **requires `website-booking`** (manifest); listens to `pricing.changed` from `tariff-recipes` | `gvr_*` (3) | `wordpress-plugin-landing-stay`; its own fixtures import `tariff-recipes` |
| `hourly-resources` | price type `per_hour` (`utils/priceLineContributors.js:30`, lines kept read-only `utils/resourceOffer.js`), `emailContextBuilder.js:106`, `stayFactsModel.js:23`, `resource_bookings` read by `resourceOtherUsesModel.js:30` and `resourcesModel.js:345` when the table exists | its « créneaux » step inside `sas` (`sasCommits`) | `resource_bookings` | 4 core tests; its own tests import `sas/controller` (2) |
| `linen` | bed-linen alert (`reservationsModel.js:1018`) | its steps inside `sas` | `laundry_*` (3) | `dashboard-attention`, `reception-planning-and-date-caps`, `plugins-phase-4-registry`, `plugin-packages-release` |
| `neat` | push column `user_push_prefs.neat` (legacy, `database.js:2266`) | its insurance offer in `website-booking`'s public projections | `neat_subscriptions`, `neat_price_cache` | `insurance-offer-follows-neat`, `plugins-phase-0`, `hosting-h2-support-guard`; its own tests import `website-booking` |
| `online-payment` | payment provider registry, `PLUGIN_OF_TEMPLATE` (4 request templates), `publicPaymentController.js:81`, deactivation/uninstall blocker on open links; **`emailsController.js:151-158` re-offers an open link in `deposit_reminder` whatever the plugin's state** | `website-booking` pay routes (`requireProvider`) | `bank_*` reconciliation (5); `payment_links` is a core table | 4 core tests |
| `sas` | role `reception` (blocker), `arrivalDeparturePushRunner.js:26`, `/parametres/tarifs` redirect (`App.jsx:822`), `productisationMigration.js:316` | hosts the steps of `linen`, `weather-alerts`, `gate-access`, `hourly-resources` | none (`linen_priced_items`, `repair_amounts` are core) | 3 core tests, 2 `hourly-resources` tests |
| `school-holidays` | settings menu label (`constants/settingsMenu.js:48`), calendar markers (slot) | — | `school_holidays`, `school_holidays_sync_state` | `settings-rationalization` (calls `applyPluginSchema('school-holidays')`), `plugins-phase-0/1` |
| `tariff-recipes` | emits `pricing.changed` | `google-vacation-rentals` fixtures | `tariff_recipe_runs` | `discount-monotonicity`, `pricing-changed-event`, `tariff-change-journal`, `dashboard-attention`, 2 `google-vacation-rentals` tests |
| `weather-alerts` | legacy settings map | its step inside `sas` | `weather_vigilance_cache` | `plugins-phase-1-sdk`, `hosting-h2-support-guard`, the `sas` client tests |
| `website-booking` | the whole `/public/v1` tree (the WordPress plugin's contract) | required by `google-vacation-rentals`; shows `neat`'s offer | `public_request_*` (4) | 5 core tests (`site-meal-portions`, `translation-resolver`, `wordpress-plugin-proof-of-work`…), `dashboard-attention`, `neat` tests |

Three blockers refuse a deactivation/uninstall while their data is live (`pluginsController.js:41`):
`online-payment` with an open link (the shadow has 5 → `409 OPEN_PAYMENT_LINKS`), `sas` with an
« Accueil »-only account, `accounting-export` with a « Comptable »-only account. One declared
requirement refuses the reverse order (`google-vacation-rentals` → `website-booking`, `REQUIRED_BY`).

### 1.3 Breakages found

**Runtime (experiment A): none on the 15 plugins.** With each plugin deactivated, uninstalled
(after a restart, package really not loaded) and reinstalled, the 40 pages render, no page error,
no error boundary, no console error, no `/api` answer ≥ 400 other than the Qonto API being
unreachable on purpose in the copy (`/api/payments/qonto/bank-accounts → 502`, present in the baseline
too). Each reinstall answers 200 and the plugin's data is back (data kept, rule 6). The architecture
of phases 0–4 holds where it matters most: the running app.

The two stays carrying per-hour « Bain nordique » lines (one with a session, one without) keep the
same `finalPrice` and the same line (quantity 1, 30 €/h, sessions kept) with `hourly-resources`
installed and uninstalled — `utils/resourceOffer.js` freezes them as designed. The three blockers
answered as specified (`OPEN_PAYMENT_LINKS` ×5 links, `ACCOUNTANT_USERS`, `RECEPTION_USERS`); the
sweep then forced the row in the database to go on.

| Plugin | Deactivated | Uninstalled + restart | Reinstalled + restart | Code absent: server boot | Code absent: test files newly failing (server) |
|---|---|---|---|---|---|
| `hourly-resources` | ok | ok | ok | **crash (B1)** | 9 |
| `linen` | ok | ok | ok | **crash** | 2 |
| `website-booking` | ok | ok | ok | **crash** | 7 |
| `gate-access` | ok | ok | ok | **crash** | 2 (one is `website-booking`'s own test) |
| `neat` | ok | ok | ok | **crash** | 0 files, engine subtests |
| `online-payment` | refused (5 links), forced: ok | refused, forced: ok | ok | **crash** | 2 |
| `google-calendar` | ok | ok | ok | **crash** | 0 files, engine subtests |
| `accounting-export` | refused (1 Comptable), forced: ok | refused, forced: ok | ok | **crash** | 8 |
| `sas` | refused (1 Accueil), forced: ok | refused, forced: ok | ok | **crash** | 1 |
| `tariff-recipes` | ok | ok | ok | **crash** | 6 (two are `google-vacation-rentals`') |
| `school-holidays` | ok | ok | ok | **crash** | 1 + 9 engine subtests |
| `weather-alerts` | ok | ok | ok | **crash** | 0 files, 16 engine subtests |
| `gites-de-france-intake` | ok | ok | ok | **crash** | 1 |
| `booking-intake` | ok | ok | ok | **crash** | 1 |
| `airbnb-intake` | ok | ok | ok | **crash** | 0 |
| `google-vacation-rentals` | not installed on the copy | — | — | **crash** | 1 (`plugins-activate-requires-active`: `findPlugin(...)` null) |

**The breakages are in the code layout and the test suites (experiment B), and in one latent path:**

| # | Breakage | Where | How reproduced |
|---|---|---|---|
| B1 | **The server does not boot without a plugin's folder.** `PLUGIN_CATALOG = CATALOG_ORDER.map(readSourceManifest)` reads `server/src/plugins/<id>/manifest.json` at module load and throws `ENOENT`. `constants/plugins.js` is required by every boot, packages mode included. | `server/src/domains/settings/utils/pluginCatalogue.js:33`, `server/src/shared/pluginManifest.js:88` | sandbox without `weather-alerts` (any id): `require('./src/constants/plugins')` → `Error: ENOENT … plugins/weather-alerts/manifest.json`, exit 1 |
| B2 | **A row without a module counts as live in `sources` mode.** `registry.isLive(id)` answers `isActive(id)` when no record exists unless `requireRecord`, which only the `packages` boot sets. A deleted folder with its row still `enabled = 1` is then « live »: `/api/auth/me` lists it in `enabledPlugins`, `isLive('hourly-resources')`/`isLive('linen')`/`isLive('sas')` turn the core's branches on for code that is not there. | `server/src/plugins/sdk/registry.js:83-88`, `server/src/plugins/host.js` (`registry.configure({ requireRecord: true })` in the packages branch only) | sandbox without `weather-alerts`, its row `enabled = 1`, `host.boot` in `sources` mode: `registry.has('weather-alerts')` → false, `registry.isLive('weather-alerts')` → **true**, and it is in the `enabledPlugins` list `/api/auth/me` builds (`authController.js:289`) |
| B3 | **The core suites import plugin code.** 40 files under `server/src/tests/` (39 suites and one fixture) require a plugin folder; 3 client core tests too. Removing one plugin fails between 1 and 12 of them. | list in §1.2, last column; client: `pages/__tests__/Dashboard.server-today.test.jsx`, `Dashboard.beds-empty.test.jsx`, `pages/settings/__tests__/TermsSettingsPage.test.jsx` | sandbox without `tariff-recipes`: `discount-monotonicity`, `pricing-changed-event`, `tariff-change-journal`, `dashboard-attention` fail with `Cannot find module`; without `school-holidays`: `settings-rationalization` |
| B4 | **Plugins' tests import other plugins.** `google-vacation-rentals/tests/gvrFixtures.js:14-16` (tariff-recipes), `hourly-resources/tests/sas-preview-hook…:61`, `hourly-evening-billed-once…:210` (sas), `neat/tests/neat-guest-pricing…:22` (website-booking), `website-booking/tests/phase-2-website-booking.unit.test.js:27` (gate-access); client `sas/__tests__/ReservationSasDialog.plugins.test.jsx` (weather step). | as listed | sandbox without `tariff-recipes`: 2 `google-vacation-rentals` suites fail; without `weather-alerts`: « rule 13: active and alerting, the weather step shows before the recap » fails |
| B5 | **The engine's own tests use real plugins as their subject, and count them.** « catalogue: sixteen plugins… », « rule 5: every moved route keeps its URL… », « rule 8: the jobs keep today's intervals… », the erasure tests (weather-alerts, school-holidays, gate-access); client « rule 2: the modules are listed once » and `settingsIntegrations.contributions` deep-equal the full list. | `tests/plugins-phase-0.unit.test.js`, `tests/plugins-phase-1-sdk.unit.test.js`, `tests/plugins-setup-state.unit.test.js`, `client/src/plugins/sdk/__tests__/registry.test.jsx`, `settingsIntegrations.contributions.test.js` | sandbox without `weather-alerts`: 16 engine subtests fail; without `school-holidays`: 9 |
| B6 | **Latent — a payment link re-offered without the payment plugin.** `deposit_reminder` (and an installment request's `openLinkUrl`) inject the stored open link whether or not `online-payment` is live. The blocker prevents a deliberate deactivation while a link is open, but not the other ways a plugin stops being live: register failure, package missing/incompatible, licence. The guest then receives a Qonto link nobody polls or reconciles. Not reproduced on the shadow (its open links are `full`, the reminder looks for `deposit`). | `server/src/domains/emails/controllers/emailsController.js:144-158` | code reading |

The suites were run at concurrency 5 with one SQLite file per test process (§7.4); 35 server and 55
client failures exist in the untouched baseline sandbox (missing `integrations/`, `control-plane/`
and machine load) and are excluded from the diffs above.

## 2. Goal

Any plugin can be deactivated, uninstalled (with or without its data) or left out of the code, and
the core and the other plugins keep working — proved every night and on demand, for every plugin,
including the ones added later.

## 3. Functional rules

### 3.A Fixes

1. **The catalogue survives a missing plugin folder.** `PLUGIN_CATALOG` is built from the manifests
   that exist: an id of `CATALOG_ORDER` whose `manifest.json` is missing or invalid is left out with
   one log line `[plugins] <id>: manifest introuvable, plugin ignoré` — never a boot failure. The boot
   (`host.boot`) passes to `loadPackages` the catalogue ids **plus** the ids of `plugins` rows outside
   it, so an installed plugin whose code is gone is reported `PACKAGE_MISSING` (« Paquet introuvable :
   à réinstaller. », phase 4 rule 14) under the name its row's stored manifest carries (else its id),
   and can be uninstalled. Nothing else changes for a shipped plugin.
2. **No record, not live — in every mode.** `registry.isLive(id)` is false for an id with no registered
   record, in `sources` as in `packages` mode (`requireRecord` becomes the default). Unit suites that
   probe `isLive` without registering a module register a fixture record or configure the registry
   explicitly. Consequently `/api/auth/me` never lists a plugin whose module is not loaded.
3. **A core test never needs a plugin it does not name — and never loses a test it does not need to.** A
   test or fixture under `server/src/tests/` that reads a `plugins/<id>/` folder loads it with
   `optionalPlugin(() => require(...))` (a folder that is not shipped reads as `{}`, so the file still loads
   and a fixture can test a name for `undefined`; any other error — a file missing inside a plugin that is
   there — is rethrown, and a test file with such a load must mark the tests that need it)
   and the tests that really use it are marked `skipWithout(['<id>'])`; a whole file is guarded with
   `requirePlugins` only when every test in it needs the plugin (the recipes' fixtures, the Google Vacation
   Rentals data builders). A plugin's own tests import its own folder freely. The static guard
   (`plugin-removal-matrix.unit.test.js`) scans every `.js` under the test folders, fixtures included, and
   fails on an unwrapped, unnamed read. Where a core test only read one plugin's sources, the assertion
   moved into that plugin's `tests/`. The guards were audited by deleting each plugin in turn and running
   the files that name it: a test that passes without the plugin — the Neat insurance leaving every option
   list (P13), the nordic-bath reminder without hourly resources, the ledger tests that do not read the
   ledger — must run in that plugin's cell. Client side, no core test mocks or imports a plugin folder; the
   suites that need a plugin skip with `lacksPlugins` (rule 4).
4. **A test that needs a plugin says so.** `requirePlugins(ids)` (server: `plugins/sdk/testing.js`) skips a
   whole file — one test named `skipped: requires <ids>` — when a plugin is not shipped; `skipWithout(ids)`
   gives `{ skip }` for a single test; `listPlugins()` / `missingPlugins(ids)` read the folders. Client:
   `lacksPlugins(ids)` and `shippedPlugins()` in `plugins/sdk/testing.js`, for `test.skipIf(...)`. A test
   proving a collaboration (`sas` hosting a step, `neat` offered by `website-booking`, `google-vacation-rentals`
   fed by `tariff-recipes`) names all the plugins it needs.
5. **The engine is proved on a module of its own, and no assertion counts the shipped plugins.**
   `plugin-engine-fixture.unit.test.js` exercises mount, gate, job gating, secret settings and erasure on an
   inline module, so the engine is proved whichever plugins a cell removed. The older engine suites
   (`plugins-phase-0`, `plugins-phase-1-sdk`, `plugins-phase-4-registry`, `plugins-setup-state`,
   `hosting-h2-support-*`, client `plugins/sdk/__tests__/*`) keep real plugins as subjects where they always
   did, but every test that needs one names it (rule 4) and any assertion about « the plugins » (count,
   ids, order, contributions) compares to the folders (`listPlugins()`, `shippedPlugins()`), never to a literal.
6. **A payment link is offered only while a payment provider is live.** `deposit_reminder` and an
   installment request inject `paymentLink` / `hasPaymentLink` only while `online-payment` is live;
   otherwise the template's `{{#if hasPaymentLink}}` fallback is used, whatever links are stored.
   The stored links are untouched (they reappear when the plugin is live again).

### 3.B The guarantee in CI

7. **One removal job per plugin, nightly and on demand.** *Superseded in part on 2026-12-16 by rules 33–37: the workflow,
   its schedule, `--in-place` and its `CI=true` guard are gone; a cell runs on a copy of the tree, from `all` or alone.* A workflow `plugin-removal.yml` (`schedule` +
   `workflow_dispatch`, never a pull-request trigger — Resolved 2026-10-28, Q1) runs a matrix
   with one cell per plugin. A cell starts from the checkout, builds the **seeded database with every
   plugin present** (rule 11), then removes the plugin `P` — its server and client folders, its `versions.d/` fragments (a fragment
   naming a plugin no longer in the tree is refused, 2026-12-17) and its
   lines in both module lists (`node scripts/plugin-removal.mjs remove P`) — and runs, in order:
   (a) the server suite (`npm test`, with P's tests gone and rule 4's files skipped); (b) the client
   production build and the plugin packages (`vite build`, `build-plugin-packages.mjs` — P has no
   package); (c) the production server on the seeded database (`GUESTFLOW_PLUGINS=packages`), where
   P's row is still installed, so P is reported `PACKAGE_MISSING`; (d) the removal E2E (rules 8–12). The
   whole cell is `node scripts/plugin-removal.mjs cell <id>`: the workflow runs it in place (`--in-place`),
   a developer runs it on a copy of the tree (the default, under `TMPDIR`).
   The cell is named `removal: <P>`. The matrix is **not blocking**: it gates no pull request; a failing
   cell fails the nightly run, which opens or updates one issue (rule 15's alert), and anyone can run it
   against a branch from the Actions tab before merging a risky change. A `schedule` and a `workflow_dispatch`
   run only from the repository's default branch: the matrix is effective once this workflow reaches `master`
   (until then, `workflow_dispatch` works on the branch that holds the file only after it is merged there; locally,
   `node scripts/plugin-removal.mjs cell <id>` runs the same cell). `--in-place` refuses to run unless `CI=true`.
8. **Boot and health.** In the removal E2E, the server answers `GET /api/version` 200 within 60 s,
   logs no `register failed`/`migration failed` for a plugin other than P, and `GET /api/plugins`
   lists P with `incompatible.code = 'PACKAGE_MISSING'` and every other plugin `active`.
9. **API contract smoke.** Logged in as the admin, each endpoint of the core contract list
   (`e2e/removal/coreContract.js`: dashboard attention, today, reservations list and one fiche of rule 11,
   calendar, planning, clients, devis, finance dashboard, tourist tax, VAT franchise and pace, the
   cancellation compensations, the email templates, pending list and history, properties, options &
   resources, settings, users, platforms, the plugins list and status) answers 200 with its documented
   top-level keys; the preview of every guest template on both seeded stays answers 200 (rule 12). The
   core's scheduled passes (iCal sync, the arrival/departure and breakfast pushes, the email auto-send
   pass with the guest sequence, the digest flush) and the job of every live plugin are run once by
   `server/scripts/run-scheduled-passes.js` (booted like the server, same database); none throws.
   > **Sans test** — proved in `guestflow-e2e`.
10. **Pages smoke.** In a headless Chromium, each core page of the bare suite's list (phase 0 rule 28)
    plus the fiches of rule 11 renders its `main`, raises no page error and no error boundary, makes no
    `/api` call answered 5xx, none answered `404 PLUGIN_INACTIVE` and none under P's API prefixes (read
    from its manifest-adjacent route list, rule 13), and shows no link to P's pages. P's pages typed by
    hand show « Cette page dépend du plugin « <nom> », qui n'est pas activé. » (phase P rule 42). Every
    other plugin's main page still renders. Desktop 1280 px and phone 390 px.
   > **Sans test** — proved in `guestflow-e2e`.
11. **The seed carries every plugin's data.** `server/scripts/seed-plugin-data.js` builds, on the E2E
    database, one property with a per-hour resource, one client, one direct stay and one platform stay,
    then runs every shipped plugin's own part, `plugins/<id>/tests/removalSeed.js` (`seed(db, { stays })`):
    a per-hour session and an external resource booking, a paid and a cancelled payment link and a bank
    transaction reconciled to the stay, a gate key result, a Neat subscription, laundry skips, additions, an
    extra trip and a schedule version, a Booking, Airbnb and Gîtes de France intake applied to the platform
    stay, a tariff recipe run, a school holiday, a weather cache row, a public request and its CGV
    acceptance, the Google Vacation Rentals snapshots. A plugin with nothing to seed exports `seed: null`
    with a one-line `reason` (`accounting-export`, `google-calendar`, `sas`: no table of their own). A
    missing file or a throwing seed fails the script naming the plugin; it never seeds less. The core part
    also creates a sent quote (`quote` in `seed.json`); `online-payment` gives it an open deposit link. The script
    also writes `seed.json` — the stays, and for every plugin the row count of each table its erasure
    declaration (`ctx.data({ tables })`) lists — read before the plugin's code is removed, and stores each
    bundled plugin's manifest in its row, as a booted release does.
   > **Sans test** — proved in `guestflow-e2e`.
12. **Data left behind is harmless.** Before any removal, `e2e/removal/snapshot.js` boots the server with
    every plugin, saves each seeded stay once (which settles it with the pricing engine) and writes its
    money to `reference.json`. On the removal cell's server, for each fiche of rule 11: `GET
    /api/reservations/:id` answers 200 with that money; a save that changes nothing (`PUT` of the payload
    the fiche loaded) answers 200 and leaves it identical to the cent — `finalPrice`, deposit, balance,
    tourist tax, every option and resource line with its quantity, price and sessions — and P's tables
    keep the rows `seed.json` counted. The previews of the guest emails render, carry no `{{…}}` left
    unreplaced. The `deposit_reminder` preview of the seeded quote — which `snapshot.js` checked offers its open
    link with every plugin present — must offer it in every cell but `online-payment`'s, where it must not
    (rule 6: the check fails if the rule is reverted).
13. **A new plugin is in the matrix by construction.** The matrix is not written by hand: a first job
    runs `node scripts/plugin-removal.mjs list`, which returns every folder of `server/src/plugins/`
    holding a `manifest.json` (sorted), and the matrix is `fromJSON` of it. A guard unit test
    (`server/src/tests/plugin-removal-matrix.unit.test.js`) asserts that this list equals `PLUGIN_IDS`
    and the folders of `client/src/plugins/` (minus `sdk`), that `remove P` on a temporary copy leaves
    two module lists that still parse and no longer name P, for every P, and that every plugin has its
    `removalSeed.js`. A new plugin therefore gets its cell, its seed and its checks in the PR that adds
    it, or that PR fails. *(2026-12-16)* The reverse holds too, judged on git's index so a removal cell still passes: every
    id of `CATALOG_ORDER` has a tracked `manifest.json`, or `skipWithoutWholeCatalogue()` would skip its tests for good.
14. **A plugin another one requires is removed with it.** `remove P` also removes the plugins whose
    manifest `requires` P, transitively (`website-booking` takes `google-vacation-rentals` with it), and
    prints them; the cell's checks apply to all the removed ids.
15. **Deactivated, uninstalled, purged, back: one nightly sweep job.** A job `plugin toggle sweep` (same
    workflow, nightly and on demand, **not blocking**; on a scheduled failure it opens — or comments on — one
    issue titled « Plugin removal matrix failing », Resolved 2026-10-28, Q2; sharded in 2 by plugin index)
    starts the production server on the rule 11 database with every plugin, and for each plugin P — with
    the plugins that require it, which move first when going down and last when coming back — through the
    real API: (a) deactivate → the pages smoke of rule 10 on the core pages and the fiches; (b) activate
    → P's own pages render, P's tables hold at least the rows `seed.json` counted (a plugin may add its own once it runs again; the Google Vacation Rentals snapshots, rewritten by its catch-up, are not compared), and the scheduled passes and jobs
    run without a throw; (c) uninstall keeping data → restart → pages smoke and rows kept; reinstall →
    restart → P's pages render and its rows are back; (d) when P is erasable: uninstall with purge →
    restart → pages smoke → reinstall **without** a restart → P's pages render (no statement prepared on
    a dropped table) → restart → same.
   > **Sans test** — proved in `guestflow-e2e`.
16. **Blockers and requirements are part of the sweep.** For `online-payment` (an open link),
    `sas` (an « Accueil » account) and `accounting-export` (a « Comptable » account), the sweep first
    creates the cause and asserts the `409 PLUGIN_BLOCKED` with its code, then clears it (the link is
    cancelled, the accounts deactivated — straight in the sweep's own database, since cancelling a link
    reaches the provider) and goes on. For `website-booking` it asserts `409 REQUIRED_BY` while
    `google-vacation-rentals` is active, then deactivates the dependent first.
   > **Sans test** — proved in `guestflow-e2e`.
17. **Re-enabled plugins catch up from their own state.** The event bus drops an event while a plugin is not
    live and never replays it (proved on the engine fixture), so each plugin that reacts to events must
    recover from the data at its next pass. `google-calendar` (the 15-minute reconcile diff-pushes every
    changed or missing stay) and `neat` (the 5-minute pass subscribes every stay that qualifies) already
    do, and a fake-backed case per plugin proves it (`catch-up-after-reactivation`).
    `google-vacation-rentals` did not: its triggers were lost and only the nightly pass would have re-sent
    the prices, up to 24 hours stale on Google. The SDK had no activation hook, so SDK 2.11.0 adds
    `ctx.onActivate(fn)`: it runs, in the background, each time a plugin goes from off to live — activated
    through the Plugins API (or the reconciler), or installed, after its install hooks — never at boot. The
    feed's hook re-sends everything (`reason: 'catch-up'`) once a partner id is set, which covers an off window
    of any length, a restart while off, and an uninstall → restart → reinstall (plugin 1.0.2, `sdk ^2.11.0`).
    In the sweep, the Google Vacation Rentals seed carries a partner id and an enabled property; step (b) and
    the reinstall of step (c) assert that its push log gains a `catch-up` run, and the scheduled passes and
    jobs run once without a throw. The hook also fires when the licence starts allowing a plugin whose row was
    already enabled (a plan upgrade): the live set is recorded at boot and re-read after every provisioning pass,
    firing the hooks of the plugins that turned live, once per transition. Install hooks wait for the whole
    install — requirements included — to commit, so a requirement rolled back with its dependant never announced
    itself. *Known limit:* an install that needs a restart (a version other than the loaded one) goes live at the
    next boot, and boot fires nothing; the plugin then catches up through its own passes (GVR: the nightly re-send).
18. **A plugin reached through a controller is guarded like one that is required** (audit R3, 2026-10-29). The
    static guard of rules 3-4 only sees a file that names a plugin folder; a test that reaches a plugin's real
    module through `pluginsController` / `findPlugin` (a business blocker such as `payment_links`) names none.
    Such a test carries `{ skip: skipWithout([...]) }` by hand: `plugin-dependencies-actions` rules 8 and 12 now
    skip without `online-payment`, which had turned the `removal: online-payment` cell red. The guard is not
    extended to infer it: the plugin is reached by table name or catalogue id, which no cheap scan separates from
    the synthetic manifests those files build on purpose.

19. **The guard also sees a plugin named by its id, and every cell of the matrix is green** (audit R4, 2026-10-29).
    Round 4 ran the 10 cells of the plugins changed since 46beac96 and 7 were red in the server-suite step: 17
    core test files needed a shipped plugin without saying so, because the guard of rules 3-4 only reads path
    literals. Three ways of naming a plugin are now caught in a core test file, unless a `requirePlugins` /
    `skipWithout` names the id (or, for a loop, a variable): (a) a fake package that carries a shipped id
    (`{ id: 'linen', serverCode … }` in a file built on `pluginPackagesFixture`); (b) an array of shipped ids that a
    loop walks into a `require`, `readSourceManifest`, `applyPluginSchema`, `path.join`…; (c) a path built from a
    variable (`` `../plugins/${id}` ``, `path.join(SRC_PLUGINS, id)`). A bare id in a message, a URL, a settings
    key or a fixture row is not matched: a test that only mentions a plugin runs whatever the tree holds. The fix of
    the 17 files: the loops over the real intakes and the hardening floor skip per id; the suites that install a
    real id through `pluginsController` open with `requirePlugins` (the controller installs only an id of the
    catalogue, which lists the manifests that exist, so a test-only id cannot be installed through it and the
    engine fixtures of rule 5 keep installing their own row); the 10 tests of `plugin-dependencies-actions` that
    read the website-booking and google-vacation-rentals cards skip without them; rule 44 of
    `self-update-and-releases` compares only the tables whose owning plugin is shipped (the floor now has an owner
    per table, pinned by a test). The cell of a plugin that was never changed is therefore as green as the others.
    Amended 2026-10-30 (PR #873 review): a variable guard (`skipWithout([p])`) only covers the loop that carries
    `p`, and a path built from a variable is guarded only by a guard on that same variable; a guard elsewhere in
    the file silences neither. The guard also sees `require('../plugins').find((m) => m.id === '<id>')`,
    `findPlugin('<id>')`, `applyPluginSchema(db, '<id>')` and a `.find(…id === '<id>').prop` that would throw
    without the plugin. **The guard is heuristic** (regexes, a 400-character window): the matrix of rule 7 is the
    net, and a cell going red on a test the guard missed is a reason to widen the guard, not to skip the cell. The
    owners of rule 44's floor must be catalogue ids (a misspelled owner would silently drop its tables).
    Reading of 2026-11-03 (audit R21-S2): six cells were red on one test, the date sweep of
    `test-suite-calendar-and-ci-budget`, which read plugin files by a path from the repository root
    (`server/src/plugins/<id>/…`) the guard did not see. The sweep now keeps only the files the tree ships. The guard
    reads that form too, unless the file filters on `fs.existsSync(path.join(ROOT, f))` or the literal is only an input
    of `pluginsOf([…])`.
    Reading of 2026-11-05 (audit R24-S1): 15 cells were red on two suites of #977 that named plugins by their URLs and
    a price type, which the guard does not read. `route-census` judges only the routes of the plugins the tree ships,
    through a list of each plugin's write routes held equal to the plugin registry (hosting-h2-account-security
    rule 68, census); `catalogue-text-enums` skips its `per_hour` case without hourly-resources. The guard is not
    widened to URLs: a core test names a plugin's URL on purpose in many places that run whatever the tree holds,
    and the census's owner list is now the record of which URL belongs to which plugin. All 16 cells green after.
20. **The snapshot server's port is a flag** (audit R4, 2026-10-29). `plugin-removal.mjs cell <id>` took the
    seed-time snapshot server's port as `--port` + 2, which collided with another process or another cell run on the
    same machine. `--snapshot-port` sets it; without it the port is still `--port` + 2.
21. **A plugin's own tests name a sibling plugin by its relative path too** (audit R36-S1, 2026-11-10). From
    `plugins/<id>/tests/`, another plugin is `'../../<other>/…'`, a form the guard of rules 3-4 did not read:
    `hourly-resources/tests/booking-invoice-numbered-kept` required online-payment's issuer unguarded, and the
    `removal: online-payment` cell died at load (MODULE_NOT_FOUND) while the guard stayed green. The guard now reads
    `(../){2,}<id>/` in a file under a plugin's `tests/` (never in core tests, where it names no plugin), and that file
    runs inside `requirePlugins(['online-payment'])`.
22. **An erased then reinstalled table never reuses an id the core still cites** (loop t1 D-4b, 2026-11-16). A purge
    drops `guest_orders` and `resource_bookings` with their `sqlite_sequence` rows, while the stays' lines keep
    `orderRef 'order:<id>:<n>'` and the outside sales keep `originRef 'resource-booking:<id>'`. A migration of each plugin
    (`guest_orders_counter_floor_v5`, `resource_bookings_counter_floor_v7`) raises the AUTOINCREMENT counter to the highest id
    still named (`plugins/sdk/citedIdCounterFloor.js`), never lowers it, and is a no-op where nothing is cited. Tests:
    `cited-id-counter-floor.unit.test.js`, `guest-orders-counter-floor.unit.test.js`,
    `resource-bookings-counter-floor.unit.test.js`.
23. **A card link pays the order it was issued for** (loop t2 D2-2, 2026-11-16; completes rule 22). An unpaid card order
    records nothing on the fiche (guest-app rule 108): only its payment link names it (`payment_links.basketJson.ref`, source
    `guestOrder`), and a Qonto link never expires. `guest_orders_counter_floor_v5` also counts those refs
    (`highestBasketRef`), and the guest app's paid basket refuses an order whose own `paymentLinkId` is another link
    (« commande introuvable »: the money opens an `orderConflict` refund obligation). Before, after a purge and a
    reinstall, an old 30 € link paid sold the NEW order that took its id, and that order's own 18 € link was then kept with no
    obligation. Tests: `guest-orders-counter-floor.unit.test.js`, `guest-order-link-pays-its-own-order.unit.test.js`.
    _Reading of 2026-11-18 (loop t18 A18-1, rule 3)_: the `removal: accounting-export` cell was red on two price-gate tests (rule 68
    « 988 figure(s) moved on stay(s) 22271 », rule 72 « 7108 figure(s) moved »), on origin/master too. `scripts/price-gate/recompute.js`
    `refundInputsOf` required the plugin's journal for every refunded stay; without the folder that threw and the stay's figures became one
    `quote.error`. The journal is now read through `optionalPlugin` (a tree without the plugin has no journal, the other figures are still read),
    and `price-gate.unit` / `price-gate-synthetic`, whose captured figures hold that journal, skip without `accounting-export` beside
    `hourly-resources` (rule 4). Both: the shared loader degrades like every other plugin read, and a test whose expectation needs the plugin
    says so.
24. **The cells' seed holds the vouchers' pepper** (loop r1 R2a, 2026-11-28). `gift-vouchers/tests/removalSeed.js` inserts vouchers, so
    rule 32 of that plugin (`assertPepperKept`) refused to register in every cell and in the sweep from 2026-11-24 on, and the nightly
    matrix was red for four releases. `scripts/plugin-removal.mjs` now gives the `baseEnv` of the cell and of the sweep a fixed
    `GIFT_VOUCHER_PEPPER` (a constant that is not a secret): the seed never writes `server/.env.local`, which the checkout shares.
    Test: `plugin-removal-matrix.unit.test.js`.
   > **Sans test** — proved in `guestflow-e2e`.
25. **A guard covers its own test, not the file** (loop r1 R2b, 2026-11-28; tightens rules 3, 4, 19). The static guard cuts a test file at its
    top-level `test(` / `describe(` / `it(` / loop lines: a plugin folder a block reads must be named by that block's `skipWithout` /
    `requirePlugins` (or by one declared before the tests); what the preamble names (a helper) is judged by the whole file, as before. An
    id held in a constant and handed to `readSourceManifest` / `buildPackage` / `applyPluginSchema` / `findPlugin` names that plugin. Fixed
    in the same change: `gift-voucher-sdk` (the `website-booking/publicPrepaid.js` read moved to its own guarded test),
    `build-plugin-packages-floor` (`airbnb-intake`), and the price-gate family (`price-gate`, `pricing-compose`, `pricing-discounts`,
    `pricing-tourist-tax-figures`, `pricing-allocations-backfill`, `platform-intake-replay`) which now also skip without `school-holidays`
    (the fixture names its table). Test: `plugin-removal-matrix.unit.test.js`.
26. **The sweep tries a plugin's blocker once its dependants are off** (loop r1 R2c, 2026-11-28; refines rule 16). The controller refuses
    `REQUIRED_BY` before it looks at the plugin's own blocker (`RECEPTION_USERS`…), so `e2e/removal/toggle-sweep.spec.js` expects
    `REQUIRED_BY` first, deactivates the dependants, then expects the blocker. Test: `plugin-removal-matrix.unit.test.js`.
   > **Sans test** — proved in `guestflow-e2e`.
27. **A binding of `optionalPlugin` is not used at the top level of a test file without a guard** (loop r2 RR2-11, 2026-11-28). With the plugin
    removed the binding is `undefined`, so `const contributor = createHourlyContributor();` at the top of
    `hourly-extra-hour-rates.quantity-path.unit.test.js` threw while the file loaded and turned the whole `hourly-resources` removal cell red.
    A static guard reads every server test file and fixture: a top-level statement (not a function, a test block, an arrow-function constant)
    that calls a name taken from `optionalPlugin(...)` or reads a member of it, with no `&&`, `||`, `?` or `if`, is a violation; a file that
    returns early with `if (!requirePlugins([...])) return;` is judged guarded. The line is now `createHourlyContributor ? createHourlyContributor() : null`.
    Test: `plugin-removal-top-level-optional.unit.test.js`.
28. **A group holding the feed writes its seed back** (loop r2 RR2-12, 2026-11-28; refines rule 17). In shard 2/2 an earlier
    Google Vacation Rentals case purges `partnerId` and `properties`, the only things that give the catch-up something to send; the next
    group holding the feed (`website-booking`'s) then found no catch-up and failed. `toggle-sweep.spec.js` writes the partner id and an
    enabled property back (`reseedFeed`) before the first move of every group holding `google-vacation-rentals`, and again right after the
    reinstall that follows a purge. Test: `plugin-removal-matrix.unit.test.js`.
   > **Sans test** — proved in `guestflow-e2e`.
29. **A cell run from a clone has git in its sandbox** (loop r4 suites-ci-12, 2026-11-29; refines rule 24's local-cell contract). `copyTree` copied `.git` only
    when it is a file (a worktree); from a normal clone (`.git` a directory) the sandbox had no git, and `plugins-bundled-admit-release` (which runs
    `check-plugin-versions --base HEAD`) was always red there. The sandbox now gets a `.git` file `gitdir: <source>/.git`. Test: `plugin-removal-sandbox-git.unit.test.js`.

30. **The nightly's issue follows its result** (loop-dec `ci-stability`, 2026-12-09). The `alert` job runs on every scheduled night: a red night
    (any of `list`, `removal`, `sweep` failed) comments on the issue « Plugin removal matrix failing », **reopens it first when it was closed**, or
    opens it when there is none; a night where all three succeeded **closes the open issue** with a comment naming the run (issue #1033 sat
    open through three green nights); a cancelled or skipped night changes nothing. The issue is found by its title, open before closed, never by
    number. Test: `plugin-removal-workflow.unit.test.js`.
31. **The optionalPlugin guard is judged per test** (loop-dec r3 hourly-ci-1, 2026-12-09; refines rules 3 and 4). A file that loads a plugin with `optionalPlugin`
    must guard (`skipWithout([id])`) every top-level test block that uses the binding or a name destructured from it, not only one of them:
    `refund-register-stay-discount` and `stay-discount-forced-line` each had one guarded test and several that failed « free is not a function »
    in the `accounting-export` cell, and the file-level check let them through. A name inside a string (a test title) is not a use.
    Test: `plugin-removal-matrix.unit.test.js`.
    *Amended 2026-12-09 (loop Dec r2 suites-ci-b1, the nightly red of `stay-discount-tourist-tax-gesture` in the `accounting-export` cell and
    `hourly-resource-minimum-multiple-of-step` in `hourly-resources`):* rule 27's guard also follows the names an `optionalPlugin` binding hands on
    (`const { db } = J;`, `const db = J.db;`) — `db.prepare(...)` at the top level is as undefined as `J` — reads a statement without its string and
    template text (a SQL `?` placeholder is not a guard), and judges a loop that declares tests without its test callbacks (what the body runs at load time is still judged); rule 31's per-test judgement also
    reads the file preamble (a top-level use of the binding with no guard anywhere in the file is flagged; a `skipWithout` on any test of the file covers
    the preamble for rule 31, so the preamble of a partly guarded file is caught by rule 27 alone, not by rule 31). A file whose top level needs the plugin
    returns early with `if (!requirePlugins([id])) return;`; a file that only loads the plugin through a shared fixture is judged by the
    fixture-importer rule: a core test file under `server/src/tests` that `require`s a non-test module calling `optionalPlugin` (6 today: `accountingOutputFixture`,
    `cancelledStayCommissionFixtures`, `disabledAcompteLinkFixture`, `hourlyResourcesFixture`, `hourlyPricingInvariantsFixtures`, `vatRegimeGoldenCapture`; 28 importing test files)
    must name each plugin that module loads in a `skipWithout` / `requirePlugins` guard, or carry the one exemption comment token `removal-matrix: fixture-core-only` (the file
    uses the fixture for core behaviour and is green in the plugin's cell: 4 files carry it — `cancelled-stay-refunded-solde-commission`, `cancelled-stay-withheld-commission`,
    `cancelled-stay-absorbed-refund-deletion`, `deposit-link-paid-on-paid-solde`). The rule is direct (a fixture requiring another fixture is not followed) and covers core tests only.
    Tests: `plugin-removal-top-level-optional.unit.test.js` (names handed on), `plugin-removal-matrix.unit.test.js` (per-test judgement, fixture importers).

**Edge cases:**
- A plugin folder exists on one side only (server without client, or the reverse) → rule 13's guard
  fails with the id and the missing side.
- A plugin's `removalSeed.js` throws → the seed script fails the cell that runs it, naming the plugin;
  it never silently seeds less.
- A cell fails only because the external world is unreachable (Qonto, Neat, Météo-France, Google) →
  impossible by construction: the servers of the removal E2E point every provider base URL at a dead
  local port, as the shadow copies do, and the smoke ignores nothing else.
- Two plugins removed at once → not a matrix cell (16 × 15 cells); the bare suite already proves
  « all removed », rule 14 proves the chained case.

32. **A manifest looked up and kept in a variable is a use of the plugin** (added 2026-12-10, loop 2 round 4 suites-ci-e4; widens rule 19). `plugin-surfaces-wording` read the domain-privatization manifest as `const manifest = manifests.find((m) => m.id === 'domain-privatization')` and dereferenced it two lines later: with the plugin removed it threw, the one real red of the nightly removal matrix, and rule 19 only saw a lookup dereferenced on the spot. The identity guard now names a plugin by any `const|let|var x = <list>.find((m) => m.id === '<id>')`, and that test is `{ skip: skipWithout(['domain-privatization']) }`.
   > **Tests** — `suites-ci-e4-privatization-surfaces-guard.unit.test.js`, `plugin-removal-matrix.unit.test.js` (rule 19 self-test).


---

33. **A cell runs the part of the server suite that can tell P is gone** (2026-12-16; amends rule 7 (a)). Rule 7's step (a)
    ran the whole suite (11 to 18 minutes per cell on GitHub, 85–90 % of the cell) to prove that removing P breaks no test.
    A test can only change verdict without P if it reaches P, so step (a) runs the test files, outside the folders removed,
    that match at least one of:
    (a) **names a removed plugin**: its id as a whole token anywhere in the source (a path, a string literal, a URL
    segment, a `skipWithout`/`requirePlugins`/`optionalPlugin`/`lacksPlugins` argument), one of its route prefixes
    (`routes <id>`), or one of the tables its erasure declaration lists. (a) and (c) are judged on the test file **and on
    the test fixtures it loads, transitively**: the non-test `.js`/`.cjs`/`.mjs` files under a `tests/` folder
    (`server/src/tests/**`, `server/src/plugins/*/tests/**`) reached by relative `require`/`import`; a production file is not
    followed. The criterion reported is the one met, with the fixture path;
    (b) **belongs to a surviving plugin whose production code names a removed plugin**: any file of
    `server/src/plugins/<id>/` outside its `tests/` folders that meets one of the forms of (a), such as
    `registry.isLive('linen')` in `server/src/plugins/sas/controller.js` (a soft dependency), selects the plugin's whole
    test folder. The `requires` dependants need no clause of their own: the cascade already puts them in the removed set;
    (c) **reads the plugin set generically**: every token the static guard of rules 3, 4, 18, 19, 25, 27, 31, 32 reads
    (`listPlugins`, `missingPlugins`, `shippedPlugins`, `PLUGIN_CATALOG`, `PLUGIN_IDS`, `pluginsController`, `findPlugin`,
    `applyPluginSchema`, `pluginPackagesFixture`, `require('../plugins')`, a walk over the plugin folders with
    `readdirSync`), from one shared list that the guard and the selection both import; the loader and the host are
    recognised by the **resolved target** of any relative `require`/`import` (`../../loader`, `../plugins/host`), not by a
    spelling. The guard builds its patterns from the pieces of the list it needs and is unchanged; the selection reads the
    whole list, a superset.
    *Amended 2026-12-16 (precision, no false negative):* sources are read **without their comments** (line, block and
    JSDoc; string, template and regular-expression literals are kept: the comment ranges come from a real parse with
    `@babel/parser`, error recovery on, found in `client/node_modules`, and when the parse throws or reports an error, or
    the parser is not installed, the raw source is read, which over-selects) and **without `specs/…/*.md` paths**, in the test files, the fixtures and
    the production sources (b) reads: a comment never executes, and a spec's file name is not a plugin the test reaches.
    `applyPluginSchema` is a generic token (c) unless its second argument is exactly one plain string literal (`'x'`, `"x"` or a
    template without `${`; a concatenation or an interpolation builds the id at run time) or the call has fewer than two
    arguments: a literal equal to a removed id is already caught by (a), any other literal reaches no removed
    plugin. Measured on the real tree, this takes the selected files from 12 385 to 5 934 over the 20 cells (22.4 % to
    10.7 % of the 2 765 server test files on average) with no file newly selected. Restricting (b) further (to imports,
    routes and tables) waits for rule 35's full comparison.
    *Why a name or a generic token is enough (liveness):* a plugin's code only runs in a test that registers or installs
    it, by its id (a) or through a generic read of the plugin set (c); `registry.isLive(P)` is true only when P is
    registered; and no plugin's production code requires another plugin's files (checked 2026-12-16: no relative
    `require`/`import` from a plugin folder, outside its `tests/`, into another plugin's folder, over the 20 plugins), so a
    test cannot reach P's code through another plugin without naming one of them or reading the set.
    Booting the whole app is such a read: it registers every shipped plugin, so a test that loads `server/src/index.js`
    (`require('../index')`) or forks the input-shape child (`inputShapeAppChild`, through `server/src/tests/inputShapeApp.js`)
    is selected by (c), since no `require` leads from the test to the forked file; so is a test that starts the app as a
    separate process on its entry (`spawn(process.execPath, ['src/index.js'])`, as `property-documents-private` does).
    The closure of (a) and (c) also follows a test into the script modules it loads (a file under a `scripts/` folder,
    outside `src/`): `scripts/price-gate/recompute.js` calls `listPlugins()`, so the seven price-gate suites run in every cell.
    The cell's log prints the count and, per file, the criterion that selected it. `cell <id> --full-suite` runs the
    whole suite as before (to compare, or to chase a doubt). Rule 34's bare pass adds two helpers to
    `server/src/plugins/sdk/testing.js`: `skipWithoutAnyPlugin()` (a test that walks every shipped plugin and asserts at least
    one) and `skipWithoutWholeCatalogue()` (a test run on the real repository's architecture check, which needs every plugin).
34. **One bare pass replaces the core part of every cell** (2026-12-16). `node scripts/plugin-removal.mjs bare` removes
    every plugin (both module lists empty) and runs the whole server suite once. A core test that needs a plugin without
    naming it — the very miss of rules 18, 19 and 32 — fails there, whichever plugin it needs. A core file that names no
    plugin can only pass bare and fail in a single cell if it needs P absent while another plugin is present; that
    collaboration lives in a plugin's tests, which rule 33 (b) and (c) select. The client build and the removal E2E of a
    cell (rule 7 (b)–(d)) are unchanged; the bare pass has no E2E (the bare install suite of phase 0 rule 28 already boots
    with no plugin).
35. **The selection is proved on the misses it must catch** (2026-12-16). Before rule 33 ships, the past reds are
    reintroduced one at a time on a scratch copy and the selective cell (or the bare pass) must go red on each: the
    `plugin-surfaces-wording` manifest lookup (rule 32), a `plugin-dependencies-actions` case without its `skipWithout`
    (rule 18), the root-path sweep of R21-S2, the URL census of R24-S1 and the 2026-12-11 `hourly-resources` red
    (`server-test-isolation` rule 32 reading `client/src/plugins/hourly-resources/__tests__/…`, fixed in the same PR by
    skipping it without the plugin). On the PR's head, `all` (rule 36) and the former full-suite matrix
    (`all --full-suite`: every cell on the whole suite, no bare pass nor sweep) give the same verdict per cell; both runs are reported in the PR.
> Since 2026-12-31 (`specs/tech/e2e-repository.md`) the matrix and its removal E2E live in the `guestflow-e2e` repository, which tests a
> GuestFlow checkout: rules 7 to 16, 20 to 37 and 40 are run there (`npm run removal:all`, and `npm run release` for the proof). GuestFlow
> keeps the tree helpers, the test selection, the static guards and the isolated pass (rule 38).

36. **The matrix runs on the Mac, not on GitHub** (2026-12-16; replaces the workflow of rules 7, 13, 15, 30).
    `.github/workflows/plugin-removal.yml` is deleted with its `alert` job; issue « Plugin removal matrix failing » is
    closed with a link to this rule. `node scripts/plugin-removal.mjs all [--jobs N]` (`npm run removal:all`) runs, on
    copies of the tree under `TMPDIR`: the bare pass, one cell per plugin (rule 13's list) and the two sweep shards
    (rule 15), `N` at a time (default 3; *amended 2026-12-26:* the two sweep shards start at once outside that cap, one Playwright worker each waiting on restarts, so they no longer hold two of the three slots for 13 minutes), each on its own ports (rule 20 flags, allotted by the runner). It prints one
    line per job (`pass`/`FAIL`, seconds, failing tests or E2E titles), writes the logs to one folder it names, and exits
    1 on any red. A job still running after 45 minutes is killed and reported red (`JOB_TIMEOUT_MS`), so a step that never
    returns cannot hold the release; each job runs in its own process group, and at the cap the group is killed with
    every descendant read from `ps` beforehand and their own groups (Playwright detaches the E2E server and the browser), so
    nothing it started outlives it. The suites of a job run with a 180 s per-file cap (`GUESTFLOW_TEST_FILE_CAP_MS`): three jobs share the Mac, and the 60 s
    cap of server-test-isolation rule 15 is a speed rule `npm run verify` enforces, not what a removal cell judges. *Amended 2026-12-21:* the
    variable reaches only the reporter, so `testCommand` also replaces `--test-timeout` in the command it derives from `npm test` (node cut
    a 65.9 s file at 60 s while the two sweeps ran), for the selection, the bare pass and `--full-suite` alike.
    `removal:all` refuses to start while `server/`, `client/`, `scripts/` or `e2e/` hold an uncommitted change (modified,
    staged or untracked): every job copies the working tree, so the matrix would judge code the release does not contain.
    A Ctrl-C, a kill or a closed terminal (SIGINT, SIGTERM, SIGHUP) of `removal:all` kills its running jobs the same way and
    removes their copies. A job's copy of the tree is removed when it ends, red or green; its logs stay, and a red job's
    Playwright report and traces are moved next to them first. Target: under 35 minutes on the Mac. Node must match `.nvmrc` (as `verify`, ci-lite-local-proof
    rule 4). `cell <id>` and `sweep` stay runnable alone; `--in-place` and its `CI=true` guard go (nothing runs a cell in
    place any more). `npm run verify` does not run the matrix (Adrien, 2026-12-16).
37. **No release while the matrix is red** (2026-12-16; *amended 2026-12-31, `e2e-repository` rules 10-13*). The matrix is part of
    `npm run release` in `guestflow-e2e`, run by `/guestflow-release` on the release tree; a red publishes `local/e2e` red and `release.yml`
    refuses the tag. A wrong test is fixed in `guestflow-e2e`; a real bug through the ordinary cycle, then both proofs again. A red is never
    skipped, rerun « to see », or set aside for the next release. `--no-matrix` is for an urgent fix only. Test: `server/src/tests/release-proof-decision.unit.test.js`.

38. **No test file the branch touches needs a plugin it does not declare — proved before the merge** (Approved 2026-12-21; amends rules 19 and 36). The
    release of v4.33.0 found three test files red that `verify` had passed (#1376, #1379, #1383), v4.31.0 one more (#1357): `verify` only ever ran
    the suite with every plugin present. In the four cases the pull request itself had added or modified the file.
    `node scripts/plugin-removal.mjs isolated --base <ref>` takes the server test files the branch adds or modifies, plus those that load a test
    fixture it adds or modifies (rule 33's closure), and runs them on **one** copy of the tree, without build nor E2E:
    (a) a **core test** (`server/src/tests/**`) with no plugin at all; (b) a **plugin's own test** with only that plugin and its `requires`,
    transitively; (c) a file that **declares plugins** (what `requirePlugins`, `skipWithout` and `missingPlugins` are asked for while it runs, recorded by the preload
    `scripts/record-declared-plugins.cjs`: a constant, a loop or a guard held in a fixture counts like a literal) once more with only the plugins it
    declares, its own and their `requires`, until that set stops growing: (a) and (b) skip a guarded test, so one plugin more than the guard names only shows here.
    Whatever a test needs beyond its declaration is absent, so it fails whatever way the test names it: nothing is recognised by its spelling.
    Eight files at a time, under `npm test`'s own cap. Measured on 2026-12-21 on eight recent pull requests, on the files each one touched: 3 to 8 s for
    five of them, 23 s (#1383), 33 s (#1378), 52 s (#1379, 464 files). No touched test = a green no-op named as such.
    *Rejected:* the same pass on the whole suite, 4 min 23 s per pull request (Adrien, 2026-12-21: too long); the cells of the plugins a
    branch concerns: among the 18 most recent commits that touch server tests, 12 reach at least 21 of the 22 cells, at 83 to 133 s each.
    *Left to the matrix of rule 36:* a production change that breaks a test file the branch does not touch; a file that declares A for one test and
    B for another, where the first also uses B; the client build, the removal E2E and the toggle sweep (two causes of #1219); a fault of the
    matrix's own tooling (cause 1 of #1359).
39. **The static guard is frozen** (Approved 2026-12-21; amends rule 19). It stays, for its immediate answer in the server suite, but rule 38 is the
    net: a miss is no longer a reason to add a pattern to `pluginsNamedByIdentity`.
    > **Sans test** — a maintenance decision (what not to add), nothing a test can execute; rule 38's own tests pin the net that replaces it.
40. **After a fix that holds test files alone, only the red jobs rerun** (loop dec3 release-9, owner decision 2026-12-26; relaxes rule 37's « one run entirely green » for that case;
    *amended 2026-12-31*). `npm run removal:all -- --redo` (or `npm run release -- --redo`), in `guestflow-e2e`, runs only the red jobs of the last recorded run, and refuses
    unless the GuestFlow SHA is unchanged and what changed there since holds test files and fixtures alone; anything else reruns the whole matrix.
    > **Sans test** — proved in `guestflow-e2e`.


## 4. Architecture

> Fat backend, thin frontend: nothing of this spec runs in the browser except the E2E driver. The fixes
> are server-side (catalogue, registry, email context) and in the test layout.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/emails/routes/` | — | — | (none) |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailsController.js` | T | Rule 6 — payment link injected only while a payment provider is live |
| `server/src/domains/settings/controllers/` | `server/src/plugins/hostSupport/pluginsController.js` | T | Rule 1 — lists, resolves and uninstalls an installed id outside the catalogue (name from its row's manifest) |
| `server/src/domains/emails/models/` | — | — | (none) |
| `server/src/middleware/` | — | — | (none) |
| `server/src/domains/emails/utils/` | — | — | (none) |
| `server/src/domains/settings/constants/` | `server/src/domains/settings/utils/pluginCatalogue.js` | T | Rule 1 — `readCatalogue()`: the catalogue from the manifests that exist, one log line per missing id |
| `server/src/plugins/` | `server/src/plugins/host.js` | T | Rule 1 — `order` = catalogue ∪ installed rows; an installed row without a module is `PACKAGE_MISSING` in both modes |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/registry.js` | T | Rule 2 — no record, not live: `requireRecord` removed |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/testing.js` | T | Rules 4, 13 — `listPlugins`, `missingPlugins`, `requirePlugins`, `skipWithout` |
| `plugins/<id>/tests/` | `server/src/plugins/*/tests/removalSeed.js` (×16) | C | Rule 11 — the plugin's part of the seed, or `seed: null` and a reason |
| `plugins/<id>/tests/` | `mount-wiring`, `inactive-plugin`, `attention-summary` | C | Rule 3 — assertions that read one plugin's sources, moved out of core suites |
| `server/src/plugins/google-calendar/tests/`, `server/src/plugins/neat/tests/` | `catch-up-after-reactivation` | C | Rule 17 — a change made while the plugin was off is handled by its next pass |
| `server/src/plugins/google-vacation-rentals/` | `server/src/plugins/google-vacation-rentals/pushService.js`, `server/src/plugins/google-vacation-rentals/manifest.json` (1.0.2) | T | Rule 17 — the hourly tick re-sends everything after a silence of more than 90 minutes |
| `server/src/domains/settings/utils/pluginCatalogue.js`, `server/src/plugins/hostSupport/pluginsController.js` | `PLUGIN_DISPLAY_NAMES` | T | Rule 1 — a page names a plugin this release never shipped and no row remembers |
| `server/src/tests/` | ~45 existing files | T | Rules 3–5 — `requirePlugins` / `skipWithout`; catalogue and module counts read from the folders |
| `server/src/tests/` | `plugin-removal-fixes`, `plugin-removal-matrix`, `plugin-removal-selection`, `plugin-removal-local`, `plugin-engine-fixture` | C | Rules 1, 2, 6 · 3, 4, 13, 14 · 33, 34 · 36, 37 · 5 |
| `scripts/` (server) | `server/scripts/seed-plugin-data.js` | C | Rule 11 — runs every shipped plugin's seed on the E2E database, writes `seed.json` |
| `scripts/` (server) | `server/scripts/run-scheduled-passes.js` | C | Rules 9, 17 — one run of every scheduled pass and live plugin job, same database |
| `server/src/database.js` | — | — | (none) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/__tests__/Dashboard.server-today.test.jsx`, `client/src/pages/__tests__/Dashboard.beds-empty.test.jsx` | T | Rule 3 — no longer mock a plugin's component |
| `client/src/plugins/sdk/` | `client/src/plugins/sdk/testing.js` | C | Rule 4 — `shippedPlugins()`, `lacksPlugins(ids)` for `test.skipIf` |
| `client/src/plugins/sdk/__tests__/` | `client/src/plugins/sdk/__tests__/registry.test.jsx`, `client/src/plugins/sdk/__tests__/settingsIntegrations.contributions.test.js` | T | Rule 5 — compare to the shipped folders, not to a literal |
| `client/src/plugins/sas/__tests__/` | `client/src/plugins/sas/__tests__/ReservationSasDialog.plugins.test.jsx` | T | Rule 4 — the gate and weather cases skip when their plugin is not shipped |
| `client/src/components/`, `client/src/hooks/`, `services/`, `client/src/utils/`, `client/src/constants/`, `client/src/services/pluginsApi.js` | — | — | (none) |

**Component reuse declaration:** no component is created or changed. The Plugins page already renders
the `PACKAGE_MISSING` state (phase 4 rule 14) with `StatusBadge`; rule 1 only feeds it one more case.

### 4.3 Repository, CI and E2E

| Area | File | T/C | Responsibility |
|---|---|---|---|
| `scripts/` | `scripts/plugin-removal.mjs` | C | `list` (rule 13), `remove <id>` with the requirement cascade (rules 7, 14), `routes <id>`, `cell <id>` with the selective suite (rules 7, 33), `bare` (rule 34), `sweep` (rule 15), `all` (rule 36) |
| `scripts/` | `scripts/plugin-removal.mjs`, `scripts/verify.mjs` | T | Rule 38: the `isolated` command (and `keepOnlyPlugins`, shared with `bare`), and the `verify` step that runs it |
| `scripts/` | `scripts/plugin-isolated-pass.mjs` | C | Rule 38: the pure parts — touched tests, plugins present per group, the other-day zone |
| `scripts/` | `scripts/record-declared-plugins.cjs` | C | Rule 38 (c): the preload that records what the guards are asked for |
| `server/src/tests/` | `server/src/tests/plugins-list-themes.unit.test.js`, `server/src/tests/plugins-phase-4-registry.unit.test.js`, `server/src/tests/plugin-page-owner.unit.test.js` | T | Rule 38 (c): three tests red on master with only their declared plugins |
| `scripts/` | `scripts/plugin-removal-selection.mjs` | C | Rule 33: the test files a removal can reach, with the criterion per file; the guard tokens shared with `server/src/tests/plugin-removal-matrix.unit.test.js` |
| `scripts/` | `scripts/plugin-removal-tokens.cjs` | C | Rule 33 (c): the one list of plugin-set tokens (and the guard's helper names) that the static guard and the selection both import |
| root | `package.json` | T | `removal:all` (rule 36) |
| `.claude/skills/` | `.claude/skills/guestflow-release/SKILL.md` | T | Step 2 runs `removal:all`; a red stops the release until a green rerun (rule 37) |
| `.github/workflows/` | ~~`.github/workflows/plugin-removal.yml`~~ | D | Deleted (rule 36) |
| `e2e/removal/` | `e2e/removal/removal.spec.js`, `e2e/removal/coreContract.js`, `e2e/removal/smoke.js`, `e2e/removal/money.js`, `e2e/removal/helpers.js` | C | Rules 8–10, 12 |
| `e2e/removal/` | `e2e/removal/snapshot.js` | C | Rule 12 — the money of the seeded stays, settled with every plugin present |
| `e2e/removal/` | `e2e/removal/toggle-sweep.spec.js` | C | Rules 15–17 |
| `e2e/removal/` | `e2e/removal/serve.js`, `e2e/removal/global-setup.js` | C | Production server on the seeded DB, supervised, with a restart and a passes endpoint on the next port |
| root | ~~`playwright.removal.config.js`~~ | C | Its own port and work directory, report `playwright-report-removal` |
| root | `.gitignore` | T | `playwright-report-removal/` |

### 4.4 API contract

No public or `/api` endpoint changes. Two observable differences:

| Endpoint | Before | After |
|---|---|---|
| `GET /api/plugins` | an installed id outside the catalogue is not listed | listed with `state: 'incompatible'`, `incompatible: { code: 'PACKAGE_MISSING', message: 'Paquet introuvable : à réinstaller.' }`, only « Désinstaller » offered |
| `GET /api/auth/me` | `enabledPlugins` may name an installed plugin with no module | only plugins with a registered, live module |

The passes have no HTTP trigger and the app gained no test-only switch: `e2e/removal/serve.js` runs
`server/scripts/run-scheduled-passes.js` as a child process on the same database when its own control port
(the removal port + 1, like `e2e/prod/serve.js`) is asked, and the server restarts through the same port.

---

## 5. Data model

No schema change, no migration. Rules 11–12 read and write only the E2E database. Rule 1 reads the
`plugins.manifest` column that phase 4 already stores.

**Data impact:** none on real data. Rule 6 changes what a reminder email contains only while
`online-payment` is not live — the case where the link must not be offered.

## 6. UI / UX

No screen changes. The only visible effect: an installed plugin whose code is gone appears on the
Plugins page in the existing « Paquet introuvable : à réinstaller. » state (rule 1) instead of being
invisible. Mobile: unchanged, the Plugins page already stacks its cards on `xs`; the rule 10 smoke
checks every page at 390 px as well as 1280 px.

## 7. Test plan

Every new rule (1–20) is cited by at least one test (spec-rules CI).

### 7.1 Server unit tests
- [x] `tests/plugin-removal-fixes.unit.test.js` — rules 1, 2, 6 (10 cases; rule 6 also in `emails-controller` and `direct-installments-emails`).
- [x] `tests/plugin-removal-matrix.unit.test.js` — rules 3, 4, 13, 14, 19, 20 (9 cases: the matrix is the folders, every plugin has its seed, removal leaves parseable lists for each of the 16 plugins, the requirement cascade, the static guard on unguarded plugin imports, the identity guard on fake packages, loops and variable paths with its own cases, the helpers; rule 20 pins `--snapshot-port` in the script usage).
- [x] `tests/plugin-removal-workflow.unit.test.js` — rules 7, 18 (4 cases). *2026-12-16:* replaced by `tests/plugin-removal-local.unit.test.js` (rule 36: no workflow left, `all` plans bare + every cell + 2 sweep shards with distinct ports; rule 37: the release skill's step 2 names `removal:all` and the stop-fix-rerun loop).
- [x] `tests/plugin-isolated-pass.unit.test.js` — rule 38 (touched tests directly and through a fixture, the requires closure, the declared plugins recorded at run time through the runner and the suite's preload, the groups of rule 38 (a)(b)(c), `keepOnlyPlugins` / `restorePlugins` on a fixture tree)
- [x] `tests/plugin-removal-selection.unit.test.js` — rule 33 (each criterion selects its file on a fixture tree; a file naming no plugin is left out; the guard and the selection share one token list), rule 34 (`bare` empties both module lists).
- [x] Rule 35, first half (2026-12-16): the five misses reintroduced one at a time each turn the selective cell red (`plugin-surfaces-wording` → domain-privatization, `plugin-dependencies-actions` → online-payment, root-path sweep → linen, URL census and `hourly-resources` client read → hourly-resources); `removal:all` green (23 jobs, 19.7 min). Second half (2026-12-16): `all --full-suite`, 3 at a time, gave 17 green and 3 red cells, all three from load (a 70 s file over the 60 s per-file cap in `sas` and `school-holidays`, a 30 s page-load timeout in `online-payment`'s E2E); rerun alone on the full suite, the three are green (18 737 to 20 172 tests, 0 failure). Every cell has the same verdict with the selection and with the full suite.
- [x] `tests/plugin-engine-fixture.unit.test.js` — rule 5 (4 cases on a module of its own).
- [x] The 12 suites that probed `isLive` without a module register a fixture record (Q3: 12 cases in 8 files).
- [x] Rules 24-26 (loop r1 R2, 2026-11-28): `plugin-removal-matrix.unit.test.js` (4 cases: the guard per test block, the id held in a constant, the pepper of the cells, the sweep's order); `gift-voucher-sdk`, `build-plugin-packages-floor` and six price-gate suites now skip without the plugin they read.
- [x] Rules 22-23 (loop t1 D-4b, loop t2 D2-2): `cited-id-counter-floor` (2 cases), `guest-orders-counter-floor` (3 cases: lines, fresh install, an open card link), `resource-bookings-counter-floor`, `guest-order-link-pays-its-own-order` (1 case).

### 7.2 Client unit tests
- [x] `plugins/sdk/__tests__/registry.test.jsx`, `settingsIntegrations.contributions.test.js` read the shipped folders; `ReservationSasDialog.plugins.test.jsx` skips with `lacksPlugins`.

### 7.3 E2E
- [x] `e2e/removal/removal.spec.js` — rules 8, 9, 10, 12 (4 tests per cell).
- [x] `e2e/removal/toggle-sweep.spec.js` — rules 15, 16 and the passes of 17 (1 test per plugin, 2 shards).
- [x] The existing smoke, bare and production-build suites are untouched.

### 7.4 Reproducing the 2026-10-28 measurement
The scripts that produced §1.3 are the prototype of rules 7–15: a packages-mode server on a copy of the
shadow, a 40-page headless sweep (page errors, console errors, `/api` ≥ 400, error boundary), the
deactivate → reactivate → uninstall → restart → reinstall → restart loop per plugin, and a sandbox copy
per plugin with its folders removed running both suites with one SQLite file per test process
(`NODE_OPTIONS=--require <preload>` setting `DB_PATH` per `process.pid`). They are rewritten as the
committed files of §4.3; nothing of the scratchpad is committed, and no real guest name is.

### 7.5 Manual verification
- [x] *(2026-12-16, rule 36)* `npm run removal:all` on the Mac: one line per cell, all green (replaces the Actions-tab run).
- [ ] Add a throw-away plugin folder on a branch: its cell appears in `removal:all` without touching anything else, and
  the guard fails until it has its `removalSeed.js` (rule 13).
- [x] Positive control (done locally): with every plugin present but `school-holidays` declared removed,
  the pages smoke names `/calendar` and `/parametres/vacances-fermetures` as calling its API.
- [x] The Plugins page on a copy of the real shadow data with `weather-alerts`' folder deleted: the server
  boots, the card reads « Vigilance Météo-France — Paquet introuvable : à réinstaller. » and « Désinstaller »
  is offered, at 1280 and 390 px.

- [x] Rule 21 (2026-11-10, audit R36-S1): `plugin-removal-matrix.unit.test.js` reads `'../../<id>/'` inside a plugin's
  tests (three new cases of the rule 3 reader) and named `booking-invoice-numbered-kept → online-payment` before that
  file was wrapped in `requirePlugins(['online-payment'])`.

## 8. Out of scope

- Removing two or more plugins in every combination (the bare suite covers « all », rule 14 the chained
  case).
- The external consumers of a removed plugin: the WordPress plugin talking to a `/public/v1` without
  `website-booking`, the house calling `/public/v1/gate` without `gate-access`, the operator's
  userscript without `booking-intake`. They receive `404 PLUGIN_INACTIVE` today; what each shows is the
  consumer's spec.
- Refactoring the hard-coded ids that are gated by `isLive` (`PLUGIN_PRICE_TYPES`, `ROLE_PLUGINS`,
  `PLUGIN_OF_TEMPLATE`, `PLUGIN_PAGES`, `publicPaymentController.js:81`…): they are the inert bricks the
  SDK expects, and the matrix is what proves them harmless.
- Third-party plugins from the registry that are not in `CATALOG_ORDER` (phase 4 scope).
- The client unit suite per cell: replaced by rules 3–5's static guard (a core client file importing a
  plugin is the only way the client suite could break on a removal) and by rule 10, which compiles and
  renders the client without the plugin.

## 9. Open questions

None open.

### Resolved 2026-10-28

- **Q1 — When do the 16 cells run?** Nightly plus on demand (`workflow_dispatch`), **not blocking** pull
  requests. Rule 7 rewritten; rule 18 rewritten (the 12-minute budget is per cell, nightly).
- **Q2 — Is the toggle sweep blocking?** No: nightly with an alert — one issue opened or updated on
  failure. Rule 15 rewritten.
- **Q3 — `requireRecord` in `sources` mode (rule 2).** Default as written: the unit suites it exposes are
  fixed in the same PR (see §10).

## 10. Implementation progress

All three lots are implemented. Deviations from the draft, each written into the rule it changes:
rule 3 (core tests name the plugins they need instead of moving or being rewritten on a fixture), rule 5
(engine suites keep real subjects but name them; one fixture suite added), rules 9, 11, 12 (a child-process
pass runner instead of an in-process trigger; row counts taken from the erasure declarations; a
pre-removal money snapshot), rule 16 (blockers cleared in the sweep's database), rule 18 (no per-process database preload: the suite is serial; it took ~3½ minutes when this was written and 13 to 15 minutes on CI by
2026-11-10, so the removal cell's cap is 35 minutes — audit R38-S1). *Amended 2026-11-23 (specs/tech/server-test-isolation.md rule 24):* the preload now gives every test process its own database and replaces the cell's `DB_PATH`, so the suite runs four files at a time there too; the 35-minute cap stays. Qonto and Neat are pointed at a dead local port (`QONTO_API_BASE`,
`NEAT_API_BASE`); Google and Météo-France have no credentials in the seeded database, so no cell reaches them.
The wave's operator-managed mode hides the plugin lifecycle routes; the matrix removes code, not rows, and the
sweep runs on a space that is not operator-managed.
