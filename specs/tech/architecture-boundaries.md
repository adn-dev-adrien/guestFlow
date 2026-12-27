# Architecture boundaries — domain modules, one-way dependencies, owned tables

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/architecture-boundaries` |
| **Created** | 2026-12-14 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

The C4 site (`specs/tech/architecture-docs-site.md`) made the structure measurable. Measured on master at v4.30.0:

- **One knot.** 141 server files form a single import cycle (one strongly connected component): reservations 37, payments 27,
  emails 23, finance 17, pricing 11, plus `database.js` and the plugin SDK. Domains import each other both ways
  (reservations ↔ pricing 143/41 imports, ↔ payments 64/62, ↔ finance 50/70, ↔ emails 37/35). The pricing engine, which
  should be a leaf, imports `reservationsModel`, `reservationSettlement`, `storedReservationQuote`…
- **Tables without an owner.** `reservations` is written by 14 components, four of them plugins with raw SQL
  (website-booking, domain-privatization, online-payment, guest-app); `properties` by tariff-recipes, `options` by
  domain-privatization, `reservation_history` by guest-app — beside the SDK, beside the core's invariants.
- **Data access everywhere.** 110 files of `utils/` run SQL; `reservationsController.js` holds 20 `db.prepare`.
- **Giant files.** `reservationsModel.js` 5 226 lines (one closure), `ReservationPage.jsx` 4 778 (89 `useState`),
  `reservationsController.js` 4 019, `database.js` 3 376 (116 `require`, every migration).
- **A flat `utils/`** of 499 files, 68 of them migrations, repairs or backfills; `model.mjs` needs dozens of name globs and a
  precedence list to say which domain owns what.
- **Client cycles.** The shell imports every page group and every page group imports the shell; the shared kit imports
  the shell (`PageActionBar`, `PageTabs`, `useDirtyFormGuard`, `withReturnTo`); `client/src/api.js` is 1 106 lines,
  imported by 113 files.
- **Doc drift.** The management app is labelled « React 18 · MUI 5 » (it is React 19 · MUI 9); the scheduler is drawn as
  its own container though it runs in the API process; `server/src/tasks/` is filed under the plugin host.

What is sound and stays: no route runs SQL, no plugin imports the core except through the SDK, the core imports no plugin.

## 2. Goal

Every domain of the server can be read, tested and changed on its own: it sits in its own folder, depends only on the
domains below it, owns its tables, and the checks refuse any step back. Behaviour, payloads, schema, texts and amounts
do not change.

## 3. Functional rules

### Server layout

1. Server business code lives in `server/src/domains/<domain>/`, one folder per domain: `settings`, `clients`,
   `catalogue`, `pricing`, `reservations`, `payments`, `finance`, `emails`, `devis`, `calendar`, `dashboard`. Inside a
   domain: `routes.js` (or `routes/`), `controllers/`, `models/`, `utils/`, `constants/`, `ports/` as needed. Pure
   cross-domain helpers (money, dates, text, CSV) live in `server/src/shared/`. The root keeps only `index.js`,
   `scheduledTasks.js`, `database.js`, `schema.sql`, `db/`, `migrations/`, `middleware/`, `plugins/`, `studio/`,
   `tasks/`, `assets/`, `tests/`; the root `routes/`, `controllers/`, `models/`, `utils/` and `constants/` are gone.
2. Domain order, lowest first: `shared` → `db` (`database.js`) → `settings` → `clients` → `catalogue` → `pricing` →
   `reservations` → `payments` → `finance` → `emails` → `devis` → `calendar` → plugin host (`plugins/host`, `plugins/sdk`)
   → composition roots (`dashboard`, `index.js`, `middleware/`, `db/bootstrap.js`, `migrations/`, `scheduledTasks.js`,
   `tasks/`, `server/scripts/`, `plugins/index.js` — the list of the bundled plugins, handed to the plugin host through its port; decided 2026-12-15). A file imports its own domain and the domains below it, never one above; composition
   roots import anything. The order is declared once, in `docs/architecture/model.mjs` (`layers`).
3. When a lower domain needs an upper one's behaviour (a saved stay starts an e-mail sequence, a property delete checks
   its stays), it goes through a port of its own (`domains/<domain>/ports/`) wired at boot by a composition root, or
   through the event bus. A lazy `require` inside a function is an import like any other and does not escape rule 2.
   > **Sans test** — a port is a design choice, not an observable behaviour: what is checked is its absence of upward
   > import, by the rule-2 check of `npm run docs:check` (`server/src/tests/architecture-boundaries-ratchet.unit.test.js`).
4. No import cycle between server files (plugins included). The knot left after this PR is frozen in the baseline and
   broken in the follow-up PRs of §8, after which none remains.

### Data ownership

5. Every core table of `server/src/schema.sql` has exactly one owner domain, declared in `model.mjs` (`tableOwners`).
   `INSERT`, `UPDATE`, `DELETE` or `REPLACE` on a table happens only in its owner's `models/`, in `migrations/`, or in
   `db/`. Reads of another domain's tables go only through the views its owner publishes (`read_<table>`, in the owner's
   `models/readViews.js`), and only downward; an upward read goes through a port of named functions, or through an SQL
   fragment the owner writes and hands back (`specs/tech/owner-read-views.md`, checked by `npm run docs:check`).
6. SQL (`prepare`, `exec`, `pragma`) is written only in a domain's `models/`, in `db/` and in `migrations/`. Plugins keep
   their SQL on their own tables wherever they put it; on a core table they have none (rule 7).
7. Plugins write core data only through SDK services (`server/src/plugins/sdk/coreServices.js`): the public-request
   origin and attribution of a quote (website-booking), the bed counts of a privatised stay and its fee option
   (domain-privatization), the platform payout and commission of a stay (online-payment), a history line (guest-app),
   the `sessions` of a resource line (hourly-resources: `reservation_resources` stays core-owned, the core writes its
   rows), the tariff-recipe columns of a property (tariff-recipes), the platform commission accounts and the legacy
   `app_settings` columns reset at a plugin's erasure (accounting-export, online-payment, website-booking). Every service
   takes the caller's handle first and is implemented by the table's owner (`models/*WritesModel.js`); the plugin host
   records its migrations through `utils/migrationLedger.js`. The guest-app demo writes its demo stay through the same
   services, on the demo's transient copy. A plugin's one-shot copy of legacy `app_settings` columns stays a plugin
   migration (`ctx.migrations`), in the plugin's `migrations.js`. Each service keeps the caller's transaction. The SDK
   minor and every touched plugin's version go up, with their French changelog line and the SDK they now require.
8. `server/src/database.js` opens the handle (pragmas, immediate transactions, test isolation) and nothing else.
   `server/src/db/bootstrap.js` replays `schema.sql` and runs `server/src/migrations/` in the current order, once;
   `index.js`, the scheduled-passes runner, every `server/scripts/` entry and the test template builder call it before
   any other work. Decision of 2026-12-14: the only GuestFlow database is production, at v4.30.0, so the boot migrations of
   every release up to v4.30.0 are deleted (the files of `server/src/migrations/`, the inline blocks of `database.js`, the
   backfills of `index.js`) and `schema.sql` is the full schema; what stays is the seeds a fresh install needs
   (`server/src/migrations/steps/baselineSeeds.js`) and the migrations of the changes made since v4.30.0
   (`server/src/migrations/steps/sinceInstalledRelease.js`), pruned once production has run them. A database that has core tables
   but lacks any of the 77 migration names a production v4.30.0 database has recorded (`server/src/db/releaseFloor.js`; a database
   born here records them all) is refused before anything runs, the message listing the missing names: « Database older than
   v4.30.0: install v4.30.0 first, then this version. Missing migrations: … »
   A database already at v4.30.0 runs none of the old migrations when it boots on this code.
   The repairs master ran at every boot with no marker are not migrations and are kept (rule 15): the tourist-tax stamps of a paid,
   unstamped platform stay (`server/src/migrations/steps/touristTaxSnapshotRepair.js`) and the split of the shared iCal
   placeholder clients, both the last bootstrap step (`server/src/migrations/steps/everyBootRepairs.js`), and the stay-level payment
   allocations (`backfillStayLevelAllocations` in `server/src/domains/payments/utils/paymentAllocationsSync.js`, called by
   `server/src/index.js` once the models are loaded). Tests: `server/src/tests/every-boot-repairs.unit.test.js`,
   `server/src/tests/stay-level-allocations-repair.unit.test.js`.

### Size

9. No source file above 1 500 lines. The four giants are split now: `reservationsModel.js` into
   `domains/reservations/models/` by concern, `reservationsController.js` into `domains/reservations/controllers/`,
   `database.js` per rule 8, `ReservationPage.jsx` into a page of at most 800 lines plus section components and hooks.
   The module the SDK names `reservationsModel` exports exactly the names listed in
   `server/src/plugins/sdk/coreModules.json` today; the file of every other `CORE_MODULES` name moves, its names stay.

### Client

10. Management-app order, lowest first: shared UI kit (`components/`, `hooks/`, `utils/`, `constants/` that are generic)
    → shell (HTTP client, theme, navigation helpers) → page groups → app (`App.jsx`, router, menu). The kit imports no
    shell or page file; the shell imports no page group; page groups do not import each other — a piece two groups
    share moves to the kit. Declared in `model.mjs` like rule 2.
11. `client/src/api.js` splits into `client/src/services/http.js` (fetch, auth, coalescing of identical GETs) and one
    `client/src/services/<domain>Api.js` per domain; callers import their domain service and `api.js` is removed. The
    client plugin SDK keeps its surface.

### Checks and rules of work

12. `npm run docs:check` enforces rules 2, 4, 5, 6, 9 and 10 against a ratchet, `docs/architecture/baseline.json`: an
    upward import, a cycle, a foreign write, SQL outside its place or a file over 1 500 lines that is not in the baseline
    fails; a baseline entry that no longer happens fails too (it must be removed), so the baseline only shrinks. `npm run docs:baseline -- --allow-new` is used only to re-key entries after a pure
    move or split of files already listed (same knot, new names; the before/after diff goes in the PR). This PR leaves
    in the baseline the files over 1 500 lines not split here (rule 9), each frozen at its size, and the upward
    imports, cycles and the few foreign writes and SQL outside models that need ports (rules 2–6): the follow-up PRs of
    §8 empty those lists, one domain at a time; the end state is a baseline holding only the frozen sizes.
13. `CLAUDE.md` §6.1 and §6.2 state the domain layout, the order, ports, table ownership, SQL in models only, the
    1 500-line cap, and the ratchet: never add a baseline entry to make a check pass. Detail in
    `docs/agent/architecture-boundaries.md`.
14. `model.mjs` follows the folders (one glob per domain, no precedence list left for the API), labels the management app
    « React 19 · MUI 9 », draws the scheduled passes inside the API container, and files `server/src/tasks/` with the
    composition roots.
15. Behaviour is unchanged: no endpoint, payload, status code, schema, UI text, e-mail or computed amount differs.
    Proof: the full suites and E2E pass, and the JSON of a fixed list of read endpoints, served from the same copy of
    the production database by master and by the branch, is identical.
16. **The cap and the formula guards reach the whole repository** (loop dec3 architecture-4, owner decision 2026-12-26). The 1 500-line cap of rule 9 applies to `integrations/` and
    `control-plane/` as it does to `server/` and `client/` (`scripts/architecture/check.mjs`). `integrations/wordpress/guestflow-booking/blocks/booking/view.js` (1 914 lines) was split
    by moving whole functions, unchanged, into `assets/booking-start-parts.js` (month names, date helpers, `init`, the payment success page), `assets/booking-options-parts.js` (option
    rows, supplements, the limits a quote sets) and `assets/booking-extras-parts.js` (insurance, voucher, promo, contact inputs), registered as `gf-booking-start|options|extras` and
    dependencies of the block's view script; behaviour is unchanged (every function is defined once, the connector's static and jsdom tests are green). The `money`, `dates` and
    `families` formula guards of `no-duplicate-formulas` also scan `client/src` (tests excepted); the client's own home of the money formula is `client/src/utils/formatters.js`.
    The files that still hold a copy — 14 for money (field calculator, tender lines, payout, season price, percent labels, cents conversions), 2 for dates (the fiche's past-date hint
    and the save check), 1 for families (the displayed quantity of an option line) — are excused by name AND by count (`CLIENT_GUARDS` in `formulaGuards.js`: file -> copies held today, not an allow-list), each to
    leave when its page moves the figure to the server; any new copy, in an excused file too, fails. Tests: `no-duplicate-formulas.unit.test.js`, `architecture-wide-cap.unit.test.js`.
17. **`docs:check` names the files a branch adds to the shared kit** (loop dec3 architecture-9, owner decision 2026-12-26). `client/src/components/` is flat and a component whose name matches
    no page group's glob is kit by default, so any page group may import it. After a green check, `node scripts/architecture/build.mjs --check [--base <ref>]` (default `origin/master`)
    prints, as a notice and never a failure, the client files the branch adds (`git diff --diff-filter=A`) whose owner is `ui-kit`, tests excepted, so the author names a one-page component
    with its group's prefix or accepts it as shared. Test: `architecture-wide-cap.unit.test.js`.

**Edge cases:**
- An external plugin package published before this PR → reaches the core only through `coreModule(name)` and SDK
  services, whose names do not change; it keeps working.
- A spec citing a moved path → rewritten by `node scripts/rewrite-spec-paths.mjs` in the same PR.
- A bug found while moving code → not fixed here (the proof of rule 15 would lie); listed in the PR description.

---

## 4. Architecture

> Paths below are those of today. Once implemented, this section cites the new paths (`server/src/domains/…`,
> server/src/db/bootstrap.js, server/src/migrations/, client/src/services/) and `docs/architecture/model.mjs` is
> updated (`specs/tech/architecture-docs-site.md` rule 14).

### 4.1 Tooling and documentation

| File | T/C | Responsibility |
|---|---|---|
| `scripts/architecture/extract.mjs` | T | Detects SQL calls and writes per file (already reads tables), cycles |
| `scripts/architecture/check.mjs` | T | Rules 2, 4, 5, 6, 9, 10 against the ratchet; stale baseline entries fail |
| `docs/architecture/model.mjs` | T | `layers`, `tableOwners`, folder globs, labels (rule 14) |
| `docs/architecture/baseline.json` | C | The ratchet: what is still tolerated, shrinking only |
| `CLAUDE.md`, docs/agent/architecture-boundaries.md | T / C | Rules of work (rule 13) |
| `scripts/rewrite-spec-paths.mjs` | — | Run on `specs/` after the moves |

### 4.2 Server (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| domains | `routes/`, `controllers/`, `models/`, `utils/`, `constants/` | moved | Into `domains/<domain>/` and shared/ (rule 1) |
| domains | `server/src/domains/reservations/ports/` | moved | Into the owning domain's ports/; new ports where rule 3 needs them |
| db | `server/src/database.js` | T | Handle only (rule 8) |
| db | `server/src/db/bootstrap.js` | C | Schema replay + migrations, once per handle, called by every entry point |
| migrations | 65 `*Migration*` / `migrate*` / backfill / repair files of `server/src/domains/reservations/utils/` | deleted | Production has run them (decision of rule 8, 2026-12-14); the three of the changes made since v4.30.0 stayed in `server/src/migrations/` until v4.32.0 had run them (~~`server/src/migrations/devisPaymentsMigration.js`~~, ~~`server/src/migrations/directPaymentMigration.js`~~, ~~`server/src/migrations/migrateTransferBlocks.js`~~, pruned by `specs/tech/prune-run-migrations.md`); the runtime part of `pricingLinesMigration` is `server/src/domains/pricing/models/pricingStayLines.js` |
| migrations | the inline blocks of `server/src/database.js` | C | Two files of `server/src/migrations/steps/`, listed in order by `server/src/db/bootstrap.js`: the seeds (`server/src/migrations/steps/baselineSeeds.js`) and the changes since the installed release (`server/src/migrations/steps/sinceInstalledRelease.js`, ~~`server/src/migrations/steps/sinceV4300.js`~~) |
| reservations | `server/src/domains/reservations/models/reservationsModel.js` | split | Façade over 4 helper builders (`server/src/domains/reservations/models/reservationsModelContext.js`, `server/src/domains/reservations/models/reservationsModelPersisters.js`, `server/src/domains/reservations/models/reservationsModelOfferedExtras.js`, `server/src/domains/reservations/models/reservationsModelSasLines.js`) and 9 concern files (`server/src/domains/reservations/models/reservationsListsModel.js`, `server/src/domains/reservations/models/reservationsDetailsModel.js`, `server/src/domains/reservations/models/reservationsAvailabilityModel.js`, `server/src/domains/reservations/models/reservationsSaveModel.js`, `server/src/domains/reservations/models/reservationsSettlementModel.js`, `server/src/domains/reservations/models/reservationsSasOffersModel.js`, `server/src/domains/reservations/models/reservationsSasPlanModel.js`, `server/src/domains/reservations/models/reservationsSasCommitModel.js`, `server/src/domains/reservations/models/reservationsExtrasModel.js`) in `server/src/domains/reservations/models/`; shared pure helpers in `server/src/domains/reservations/models/reservationsModelShared.js` (rule 9) |
| reservations | `server/src/domains/reservations/models/reservationsSdkSurface.js` | C | What `coreModule('reservationsModel')` returns: exactly the `server/src/plugins/sdk/coreModules.json` names, read live from the façade |
| reservations | `server/src/domains/reservations/controllers/reservationsController.js` | split | Façade re-exporting the endpoints of 7 files (`server/src/domains/reservations/controllers/reservationsReadController.js`, `server/src/domains/reservations/controllers/reservationsQuoteController.js`, `server/src/domains/reservations/controllers/reservationsCreateController.js`, `server/src/domains/reservations/controllers/reservationsUpdateController.js`, `server/src/domains/reservations/controllers/reservationsPaymentController.js`, `server/src/domains/reservations/controllers/reservationsArrivalPaymentController.js`, `server/src/domains/reservations/controllers/reservationsLifecycleController.js`) and 3 helper modules (`server/src/domains/reservations/controllers/reservationsSupport.js`, `server/src/domains/reservations/controllers/reservationsOverpayment.js`, `server/src/domains/reservations/controllers/reservationsMidStayWindow.js`); the routes import the right file (rule 9) |
| plugin host | `server/src/plugins/sdk/index.js` | T | `CORE_MODULES` paths follow the moves; names unchanged |
| plugin host | `server/src/plugins/sdk/coreServices.js` | T | New write services (rule 7); SDK minor bump, `server/src/plugins/sdk/coreModuleHistory.json` |
| plugins | `website-booking`, `domain-privatization`, `online-payment`, `guest-app`, `tariff-recipes` | T | Raw core writes → SDK services; version bump |
| entry | `server/src/index.js`, `server/src/scheduledTasks.js`, `server/scripts/`, `scripts/price-gate/` | T | Call `server/src/db/bootstrap.js` before any other work |
| tests | `server/src/tests/setup/isolateDefaultDb.js` | T | Bootstraps the handle `server/src/database.js` hands over, after the test chose its DB_PATH (no up-front template: a test sets its own path); test imports follow the moves |

### 4.3 Client (`client/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| services | `client/src/services/http.js` | C | Fetch wrapper, session and read-only handling, coalescing of identical GETs (the former `request` of `api.js`, unchanged) |
| services | `client/src/services/settingsApi.js`, `client/src/services/clientsApi.js`, `client/src/services/catalogueApi.js`, `client/src/services/pricingApi.js`, `client/src/services/reservationsApi.js`, `client/src/services/paymentsApi.js`, `client/src/services/financeApi.js`, `client/src/services/emailsApi.js`, `client/src/services/devisApi.js`, `client/src/services/calendarApi.js`, `client/src/services/dashboardApi.js`, `client/src/services/pluginsApi.js` | C | One endpoint object per server domain; callers import theirs. `client/src/api.js` is removed |
| plugin SDK | `client/src/plugins/sdk/coreApi.js` | C | The flat `api` object plugins have always received, read live through the twelve services (the SDK surface is unchanged) |
| pages | `client/src/pages/ReservationPage.jsx` | T | Page of 494 lines: the early returns and the render |
| pages | `client/src/pages/reservation/useFicheRoute.js`, `client/src/pages/reservation/useFicheState.js`, `client/src/pages/reservation/useFicheDerived.js`, `client/src/pages/reservation/useFicheLoad.js`, `client/src/pages/reservation/useFicheQuoteEffects.js`, `client/src/pages/reservation/useFicheOptions.js`, `client/src/pages/reservation/useFicheLines.js`, `client/src/pages/reservation/useFicheHandlers.jsx`, `client/src/pages/reservation/useFicheSave.js`, `client/src/pages/reservation/useFicheLedger.js` | C | The fiche's state, effects and handlers, moved out of the page in order; each reads what the previous ones returned |
| pages | `client/src/pages/reservation/deriveFicheView.jsx`, `client/src/pages/reservation/buildFicheSections.jsx`, `client/src/pages/reservation/reservationPageHelpers.js` | C | What the loaded fiche shows (bounds, locks, action bar), the sections' context, and the module-level constants and date helpers |
| components | `client/src/components/PageActionBar.jsx`, `client/src/components/PageTabs.jsx`, `client/src/hooks/useDirtyFormGuard.js`, `client/src/utils/withReturnTo.js` | T | Belong to the shared kit (rule 10), with the files two page groups or the shell import (`kitShared` in `docs/architecture/model.mjs`) |
| app | `client/src/App.jsx` | T | The only file that knows every page group |

## 5. Data model

None. No table, column or index changes (rule 8): `schema.sql` holds the end state of the schema the boot migrations used to build.

## 6. UI / UX

None: every screen, mobile and desktop, is identical.

## 7. Test plan

### Unit tests (`server/src/tests/architecture-boundaries-*.unit.test.js`)
- Rule 2/10: an upward import on a fixture fails; a downward one passes.
- Rule 4: a two-file cycle on a fixture fails.
- Rule 5: a foreign `UPDATE` fails; the same in `migrations/` passes.
- Rule 6: SQL in a domain's `utils/` fails.
- Rule 9: a 1 501-line file fails unless frozen in the baseline at that size or more; growing past it fails.
- Rule 12: a baseline entry that no longer happens fails.
- Rules 1, 11, 13, 14: the layout, the client API split, the rules of work and the model (`server/src/tests/architecture-boundaries-layout.unit.test.js`).
- Rule 7: one test per new SDK service (writes, keeps the caller's transaction), in each plugin's own test file.
- Rule 8: booting `server/src/db/bootstrap.js` twice runs no migration the second time; a fixture at the v4.30.0 schema runs none; a fresh database ends with the v4.30.0 schema (`server/src/tests/architecture-boundaries-bootstrap.unit.test.js`, golden dump `server/src/tests/fixtures/bootstrap-schema-v4.30.0.json`).

### Whole suites
- `npm run verify`, whole (server, client, guest app, studio, control plane, E2E), green on the final commit.

### Manual verification
- Boot the branch on a copy of the production database: `migrations` unchanged, no migration run, row counts identical.
- Rule 15 golden diff: the JSON of reservation detail, reservation list, planning, finance dashboard, tourist tax,
  quotes list, settings and attention inbox, served by master and by the branch on the same database copy, is identical.
- The reservation page (`ReservationPage.jsx` split), opened on a real stay at 390 px, 900 px and 1 280 px: identical to
  master, save and cancel work.

## 8. Out of scope

- The control plane, the guest app, the studio app, the WordPress plugin.
- Splitting files over 1 500 lines other than the four giants: frozen by the ratchet (rule 12).
- Any change of behaviour, including bug fixes found on the way (listed in the PR).
- Breaking the remaining upward imports and cycles (rules 2–4) and the last foreign writes and SQL outside models
  (rules 5–6) that need a port: measured at ~1 000 import sites with nearly every domain pair importing both ways, too
  large to prove unchanged in one PR. Follow-up PRs, one per importing domain, each shrinking the baseline
  (decision 2026-12-14).
- 2026-12-15 — lot 7, low domains (persistence, settings, clients, calendar): 16 import entries, 3 SQL-outside-models entries and 5
  foreign-write entries removed from the ratchet; no behaviour change. Pure helpers moved down to `server/src/shared/`, settings-only
  helpers (mail transport, plugin catalogue, the four authentication and upload middlewares) into `server/src/domains/settings/utils/`,
  the plugins management controller and routes into `server/src/plugins/hostSupport/`, the start assistant into the dashboard root, the
  welcome pack route into reservations and the VAT regime routes into finance. Ports: `settings/ports/pluginHost.js` (wired by the plugin
  host modules when they load), `settings/ports/vatRegime.js`, `settings/ports/foreignTables.js` and `clients/ports/paymentLinks.js`
  (wired by `server/src/db/bootstrap.js`). Left: `clients -> pricing` (one site: `stayClock` is a pricing unit that may neither be moved
  nor import) and the two calendar cycles, which run through `reservations -> calendar` imports and belong to the reservations lot.
- 2026-12-15 — lot 7, catalogue and pricing: every `catalogue -> …` import entry, the catalogue's SQL-outside-models and foreign-write entries,
  and the `pricing -> calendar | devis | finance` entries removed from the ratchet (baseline 184 → 160 entries); no behaviour change. Moved to the
  domain that owns them: extra sales (`extraSale`, `extraSalesModel`, `extraSalesController`), `saleDetail`, `saleLinesReaders` and
  `planningOptionCardsModel` to reservations (they write its rows); the tourist-tax report to finance; `externalArticleFields` to payments;
  `installmentPlan`, `paymentSchedule`, `devisHelpers`, `devisValidity`, `paymentTenders`, `settlementBookShare`, `taxFall`, `legacyBucketSplit`,
  `reservationSettlement`, `midStayExtras` and other pure stay calculations to pricing; the platform-channel lookups, `pricingChanged`,
  `poolSeason`, `quotePostProcessors`, `stayHolds`, `stayComposers`, `lineInputBounds` and `stayWideOptions` to the catalogue; `directPaymentPolicy`
  to settings; pure helpers (`platformPaidGuests`, `platformColors`, `attributionChannel`, `emailMoney`, `sendRooted`) to `server/src/shared/`.
  The property iCal and arrival-facts routes are mounted from calendar and reservations (as the welcome pack already was). Ports:
  `catalogue/ports/{calendar,devis,emails,externalArticle,pricing,reservations}.js` and `pricing/ports/devis.js` (wired by `server/src/db/bootstrap.js`),
  `resourceHolds` and a late-bound `emit` on `settings/ports/pluginHost.js`, `forRow` on `settings/ports/vatRegime.js`. Left: `pricing -> reservations`
  (8 sites: the engine input model and catalogue provider, the tourist-tax freeze, fall and booking chain through `complementPaidSplit` and
  `storedReservationQuote`, the departure and removed-line readers) and `pricing -> payments` (2 sites: `installmentPaidSplit`), the four pricing
  cycles they form, and the SQL still held by `splitReceived`, `touristTaxBooksHeld`, `touristTaxFall`, `touristTaxFreeze` (+ its `reservations` write).
- 2026-12-15 — lot 7, the rest of pricing: every `pricing -> reservations | payments` import entry, the five pricing and payments cycles they formed (and the
  `pricingInputModel` cycle), the SQL-outside-models entries of `splitReceived`, `touristTaxBooksHeld`, `touristTaxFall` and `touristTaxFreeze`, the
  `touristTaxFreeze` write on `reservations` and the `clients -> pricing` entry removed from the ratchet (baseline 160 → 143 entries); no behaviour change.
  Pure readers moved down into pricing (`server/src/domains/pricing/utils/storedComplementSplit.js` for `readComplementPaidSplit`,
  `server/src/domains/pricing/utils/removedLineContribsParse.js` for `parseRemovedLineContribs`; the reservations modules import them and still export them) and
  `parsePaidSplit` is read from `installmentPlan`. Ports: `pricing/ports/reservations.js` (the engine input, the catalogue as sold, a stored stay quoted again,
  the solde capture check, the departure-charge filter, the tourist-tax freeze write), `pricing/ports/payments.js` (the installment paid split) and
  `clients/ports/stayClock.js`, all wired by `server/src/db/bootstrap.js`. SQL moved to models: `touristTaxFreezeModel` and `splitReceivedModel` (new) and
  `touristTaxReadsModel` (pricing), the statement texts unchanged and run on the handle the caller passes; the freeze `UPDATE` to
  `server/src/domains/reservations/models/touristTaxFreezeWritesModel.js`. `reservations/ports/settingsProvider.js` reads the platform tax row from the
  catalogue instead of through `pricingInputModel`. Left in pricing: nothing upward. Spec paths cited by specs follow the earlier lot-7 moves.

- 2026-12-15 — lot 7, the side edges of reservations: every `reservations -> plugin-host | calendar | emails | devis | http-entry` import entry and the cycles they closed
  (`icalDateDriftModel`, `cancellationKeptForEmail`, `guestEmailSequenceRunner`) removed from the ratchet (baseline 143 → 134 entries); no behaviour change. Reservations read the
  plugin registry, the event bus and the plugins' e-mail context through `settings/ports/pluginHost.js` (`emailContext` added, wired by the event bus and
  `server/src/db/bootstrap.js`); `pluginReservationBlocks` moved to `server/src/domains/settings/utils/` (a pure reader of that port, shared with devis). Pure helpers moved down:
  `planningDateRange`, `calendarInvitation`, `emailTemplateRenderer` and `emailTemplateLanguage` to `server/src/shared/`, `planningDays`, `ficheVersionHeaders` and `guestEmailSequence`
  to reservations (the SDK name `planningDateRange` keeps its name, its path follows). Ports, wired lazily by `db/bootstrap.js`: `reservations/ports/calendar.js` (platform rows, establishment
  closures, the iCal drift entry), `reservations/ports/devis.js` (the convert-to-devis lock) and `reservations/ports/emails.js` (render context, sequence runner, HTML message, send policy,
  e-mail models, operator push, stay texts): a sequence still starts at the same call, in the same order, synchronous or asynchronous as before. Two try/catch that already existed around
  a port call are kept as they were (`reservationQuoteContext` platform deposit and payout reads, `stayFactsModel` stay texts and mentions); the cancellation controller resolves the e-mail
  models before its own try block. Left: `reservations -> payments | finance` (the next PR).

- 2026-12-15 — lot 7, the money core of reservations: every `reservations -> payments | finance` import entry and the cycles they closed removed from the ratchet (baseline 134 → 83 entries);
  no behaviour change. Pure helpers moved down: `refunds`, `vatRecap`, `financeValidation`, `paymentStatus` and `paymentCoverage` to `server/src/domains/pricing/utils/`,
  `paymentLinkLabel`, `paymentLinks` (the link constants) and `moneyExpression` to `server/src/shared/`, the paid-line refusal text to `reservations/utils/paidLineMessages.js`. Misfiled files moved
  to their owner: `paidLineSessions` (+ its model), `paymentMarkHistory`, `resultRecorder`, `operationalCollection`, `platformStatementOptions` (+ `platformOptionsAdjustment` from calendar),
  `platformStatementReadout`, `ledgerAmountEdit`, `platformCommission` (reads the platform tax mode through `reservations/ports/calendar.js`) and `refundUntickGuard` into reservations;
  `bookingPaceModel`, `stayProfileModel` and `stayProfileController` into finance (the finance router already mounted them). Ports: `reservations/ports/payments.js` and
  `reservations/ports/finance.js` name each function reservations call (never a module handed out by its name, decided on 2026-12-15), throw
  `RESERVATIONS_PAYMENTS_PORT_UNWIRED` / `RESERVATIONS_FINANCE_PORT_UNWIRED` until wired, and are wired lazily by `server/src/db/bootstrap.js`, which also
  hands the payment links model to the link deactivations and the payment effects' dependencies to `retryLinkCancellation`; a call on another database takes it as its first argument (`listSettlementsIn`, `syncSettlementsIn`, `retireSettledLinksIn`, `listInstallmentsIn`, `refundTotalsIn`), never a model built for the caller; `cancelReservation` receives narrow models built from those functions. The router resolves the finance and payments handlers when a request arrives. A stay's VAT regime is read
  through the existing `settings/ports/vatRegime.js`. Every `try/catch` around one of these calls already wrapped the same call on master (`reservationsSupport`, `reservationsModelShared`,
  `reservationsPaymentController`, `reservationsUpdateController`, `datesTaken`); none was added. Left: the reservations cycles that stay inside the domain, the payments / finance imports of other domains, and the five e-mail models `reservations/ports/emails.js` still hands out whole (`templatesModel`, `logModel`, `ledgerModel`, `preferencesModel`, `mentionsModel`), to be turned into named functions with the emails domain.
- 2026-12-15 — lot 7, the rest in one PR (Adrien: fewer PRs to spare the CI): the ratchet now holds only the four frozen sizes (baseline 83 → 4 entries);
  no behaviour change. Payments, finance, e-mails and devis reach the domains above them through ports of named functions (`server/src/domains/<domain>/ports/`),
  wired lazily by `server/src/db/bootstrap.js`; `reservations/ports/emails.js` no longer hands out the e-mail models (the composition root supplies them, a model
  passed by a test still wins). `server/src/plugins/index.js` becomes a composition root (component « Bundled plugins »); the plugin host receives the list through
  `server/src/plugins/hostSupport/bundledPlugins.js`. The reservations cycles through their façades go through `server/src/domains/reservations/ports/stayFacade.js`;
  the SQL and foreign writes of `extraSale`, `datesTakenNotice` and `staleLinksOfStay` move to their owners' models (same statements, same transactions); the
  guest-app field types catalogue binds itself to its rows type (guest-app 1.27.1). Pure files moved down or to their owner: `safeFeedFetch` and `publicDevisToken`
  to `server/src/shared/`, `platformLinks` to catalogue, the platform-stay refusal and model to payments, the public-route helpers (`publicHttp`, `requirePublicApiKey`, the public limiters) to catalogue, the admin API and login limiters (`settings/utils/authRateLimiters.js`, still re-exported by the SDK's `rateLimiters`) and `requireSignedConnector` to settings, `visitorContext` to `server/src/shared/`, `requirePlugin` to the plugin host. Rule 6's check now accepts SQL only in a domain's `models/` (not any `models/` folder); `server/scripts/diagnose-shared-clients.js` reads `booking_intakes` through the booking-intake plugin's model (booking-intake 1.4.2).

## 9. Open questions

None.

**Resolved (2026-12-14, Adrien):** one PR for everything; domain modules (`server/src/domains/`) rather than layered folders;
a ratchet that only shrinks, written into the rules of work; merge automatic once `v4.30.0` is tagged (tagged 2026-12-14).
**Resolved (2026-12-14, Adrien):** the server's upward imports and cycles are broken in follow-up PRs, domain by domain,
not in this PR (§8); this PR freezes them in the ratchet.
