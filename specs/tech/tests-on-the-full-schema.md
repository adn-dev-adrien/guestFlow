# Tests on the full schema — one real-schema fixture, schema probes out of production code

| Field | Value |
|---|---|
| **Status** | Implemented (2026-12-18) |
| **Branch** | `feature/tests-on-the-full-schema-lot-<n>` (one branch and one PR per lot, §10) |
| **Created** | 2026-12-18 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Inputs** | Audit of 2026-12-18 (lean-code pass), re-measured on `b3b5b9743`; `specs/tech/server-test-isolation.md` (rules 1-4, 22, 24 amended here); `specs/tech/test-suite-overhaul.md` (rule 7 amended, rule 8 read); `specs/tech/migrations-baseline.md` |

---

## 1. Context

Production always runs `server/src/db/bootstrap.js` before anything else: `server/src/schema.sql` replayed, the boot
migrations, the read views. Every table and column `schema.sql` declares is therefore there when a model runs. The
tests do not work that way: a large share of them write their own small tables by hand (`CREATE TABLE reservations
(id, propertyId, startDate, …)` with the dozen columns the test thought of). To let the models run on these loose
tables, production code grew **schema probes**: `PRAGMA table_info(<t>)` or `sqlite_master` lookups, with a fallback
such as `'0 AS depositPaidCash'`, `NULL AS …`, a skipped write or a `try { … } catch { /* minimal schema */ }`.
In production these branches never run.

### 1.1 Inventory (grep-measured on `b3b5b9743`)

| What | Count |
|---|---|
| Probe statements (`PRAGMA table_info`, `pragma_table_info`, `sqlite_master`) in `server/src/domains/` | **215 lines in 98 files**, all under `models/` |
| Same in `server/src/plugins/`, outside `migrations.js`, `hostSupport/` and `sdk/` | **50 lines in 33 files** |
| Same in plugin `migrations.js`, `server/src/plugins/hostSupport/pluginsSchema.js`, `server/src/plugins/sdk/` (legitimate, §3 rule 14) | 47 lines |
| Probe call sites through a local helper (`hasReservationColumn('x')`, `hasTable('t')`…) | ≈ 220 lines in 62 files |
| `HAS_*` constants read in production code | 87 distinct, 363 lines (30 probes of `server/src/domains/reservations/models/reservationsModelContext.js` alone, ≈ 155 of its 179 lines) |
| `catch` fallbacks commented « schema without the table / column » (not a probe statement, same purpose) | 11 lines in 8 files |
| Comment lines that justify a guard by a test schema (« minimal test schema », « test schema », « older test fixture »…) | 175 (77 say exactly « minimal test schema ») |
| Test files (`*.test.js` + test fixtures) that hand-build **at least one core table** | **443** (344 in `server/src/tests/`, 99 in `server/src/plugins/*/tests/`) |
| … of which hand-build `properties` / `reservations` / `options` / `app_settings` | 242 / 218 / 184 / 126 |
| Lines of hand-written `CREATE TABLE` (+ `shimReadViews` calls) in test files | 8 246 in 484 files (≈ 17 per file) |
| Test files that open `DB_PATH = ':memory:'` | 804 |
| `INSERT INTO` lines in server test files | 4 554 |
| Test files that define their own generic object → `INSERT` builder | 31 (strict: column list joined from an object) to 42 (any `INSERT INTO ${…}`) |
| Server test files in total | 2 815 |

**Classification of the 270 probe statements outside `db/` and `migrations/`** (by the table they name):
172 name a table `schema.sql` creates (dead in production), 29 name a plugin-owned table (a real runtime question
when the caller is outside that plugin: the plugin may not be installed), 69 take the table name from a variable
(helpers `tableColumns(db, table)`, `pragmaTableInfo(db, table)`; called with core tables in all but a handful).

**No probe can be deleted today.** For each of the 145 column probes whose table and column could be parsed, at
least 11 test files hand-build that table without that column (`email_log.kind`: 11; `properties.maxGuests`: 231;
`reservations.splitSoldeBooksShare`: 218). Deleting one makes those files fail. This fixes the order of the work (§10):
a probe goes when the last test file that hand-builds its table without its column has moved to the real schema.

### 1.2 Cost

*Production.* Some probes run once per stay, not once per model: `server/src/domains/payments/models/paidLineJudgmentModel.js`,
`server/src/domains/payments/models/paymentAllocationsSyncModel.js`, `server/src/domains/reservations/models/stayRepositoryModel.js`,
`server/src/domains/reservations/models/reservationsExtrasModel.js` (`columnsOf(table)` inside `readExtraLines`). The
audit counted ≈ 1 250 probe statements and ≈ 8 % of the CPU of one tourist-tax year report (not re-measured here; each
lot that deletes one of these re-measures it, §3 rule 15). A per-handle memo of the probe answers was tried and refused
because two tests drop and rebuild a table on a live handle (§3 rule 12).

*Tests — per-process database cost, measured 2026-12-18 on the dev Mac (Node 22.22.2, load average 39-58 from other
sessions; medians of 3-6 runs; throwaway scripts outside the repository):*

| Candidate | ms |
|---|---|
| `bootstrap()` on a fresh **file** database (what `npm test` gives every process that loads `server/src/database.js`) | 203-229 first in the process, 135-143 next |
| `bootstrap()` on a fresh `:memory:` handle | 122 first, 77 next |
| … of which one `scrypt` hash (`server/src/migrations/steps/baselineSeeds.js`, two seeded users) | 28 each, 56 per fresh bootstrap |
| `serialize()` of a bootstrapped database | 0.16 (1 167 360 bytes, 100 tables, 41 views) |
| `new Database(buffer)` of that template | 0.06-0.15 |
| handle-level installs on a copy (`stayWriteTrail.install` + `statementCache.install`) | 1.5 |
| `bootstrap()` again on that copy (idempotent path: schema replay, steps, views) | 12 |
| file copy of the template + open + `bootstrap()` | 37-53 |
| read the template file from disk + open | 0.8 |
| content hash of `server/src/schema.sql` + `server/src/db/` + `server/src/migrations/` | 2.5-10 |
| content hash of every non-test source of `server/src/` (1 579 files), for comparison | 53-184 |
| `applyPluginSchema(db, 'hourly-resources')` on a fresh copy (first call loads every bundled plugin module) | 420-570 |
| all 22 plugins' schemas once the modules are loaded | 260 |
| open + bootstrap a copy that already holds every plugin table | 15.5 |
| **Process level:** `node` + preload + `require('server/src/database')`, fresh file | **210** |
| same, the preload first copying a bootstrapped template to `DB_PATH` | **130** |

*Per test file, hand-built vs real schema (template already cached on disk, bare, interleaved runs):*
`clients-model` 223 → 231 ms, `ical-model` 213 → 218, `journal-exported-month-never-moves` 103 → 111,
`pricing-complement` 149 → 160. A migrated file pays ≈ 5-12 ms more; the default-handle template (rule 5) saves
≈ 80 ms in every process that loads `server/src/database.js` (at least the 291 files that require it directly; up to
≈ 2 000 that require a domain module).

### 1.3 What breaks when a test moves to the real schema (sample of 11 files, measured)

Measured by running each file with a throwaway preload that turned every `new Database(':memory:')` into a copy of the
bootstrapped schema and the test's own `CREATE TABLE` into `CREATE TABLE IF NOT EXISTS` (its own inserts unchanged).
« Seeded » = the copy holds what a first boot writes; « bare » = every table emptied.

| File | Domain | Tests | Seeded copy | Bare copy | Cause |
|---|---|---|---|---|---|
| `server/src/tests/clients-model.unit.test.js` | clients | 8 | 8/8 | 8/8 | — |
| `server/src/tests/ical-model.unit.test.js` | calendar | 3 | 3/3 | 3/3 | — |
| `server/src/tests/journal-exported-month-never-moves.unit.test.js` | finance | 3 | 3/3 | 3/3 | — |
| `server/src/tests/finance-refunds.unit.test.js` | finance | 8 | 0/8 | 8/8 | `app_settings.id` 1 already seeded |
| `server/src/tests/pricing-complement.unit.test.js` | pricing | 9 | 0/9 | 9/9 | same |
| `server/src/plugins/accounting-export/tests/phase-2-accounting-export.unit.test.js` | plugin | 8 | 7/8 | 8/8 | `users.id` 1 is the seeded admin |
| `server/src/tests/finance-model.unit.test.js` | finance | 46 | 0/46 | 45/46 | seeds; then one test asserts that *its harness* has no `%Override%` column (it tests the harness, not the model) |
| `server/src/tests/email-log-model.unit.test.js` | emails | 18 | 5/18 | 16/18 | seeded `email_templates` (id, `stableKey`); `reservations.propertyId` NOT NULL |
| `server/src/tests/devis-model.unit.test.js` | devis | 6 | 0/6 | 3/6 | deposit 129 → 0: the hand table lacked `properties.depositEnabled` (real default 0, so no deposit); `UNIQUE reservations.devisNumber`; a converted-lines mismatch |
| `server/src/tests/sas-commit.unit.test.js` | reservations | 57 | 2/57 | 2/57 | `properties.name` NOT NULL (the seed inserts a nameless property) |
| `server/src/plugins/linen/tests/laundry-model.unit.test.js` | plugin | 41 | 2/41 | 2/41 | `reservations.propertyId` / `clientId` NOT NULL (36), `FOREIGN KEY` (3) |

What the real schema adds over a hand table: NOT NULL without default on `properties.name`, `clients.firstName` +
`lastName`, `reservations.propertyId` + `clientId` + `startDate` + `endDate`, `options.title`,
`reservation_options.reservationId` + `optionId`, `pricing_rules.propertyId`…; 70 foreign keys on 54 tables, enforced
(better-sqlite3 opens with `foreign_keys = ON`); unique indexes (`devisNumber`, `reservationNumber`); about 40 triggers
(tax-mode snapshots, `trg_alloc_dirty_*`, `trg_reservations_vat_period`, line ids) that stamp columns on write; real
defaults where the hand table had no column at all (`properties.depositEnabled` 0, `depositPercent` 30); 183 columns on
`reservations`, 45 on `properties`.

## 2. Goal

Every server and plugin unit test runs on the schema production runs, through one shared fixture, so the schema probes
that exist only for hand-built test tables leave production code — smaller models, fewer statements per stay — and the
pattern cannot come back. No production behaviour changes and the server suite does not get slower.

## 3. Functional rules

**A. The fixture**

1. **One fixture builds a test database: `server/src/tests/testDb.js`.** `testDb()` returns a new better-sqlite3 handle
   on a private in-memory copy of the **bare template**: every table, index, trigger and read view `bootstrap()` creates,
   no row outside the migration ledger (`migrations`) and the schema floor. The handle-level installs `bootstrap()` makes
   (`server/src/domains/reservations/utils/stayWriteTrail.js`, `server/src/shared/statementCache.js`) run on each copy.
   Cost per call after the first in a process: ≈ 1.6 ms (§1.2). A test file that hand-builds tables today calls
   `testDb()` instead and keeps only the rows it means.

2. **`testDb({ seeded: true })` gives what a first boot leaves**: the `app_settings` row, the default admin and the
   support account, the seeded options, email templates and mentions — for a test whose subject reads them. The seeded
   template pays the two `scrypt` hashes once per template key, never per process.

3. **`testDb({ plugins: ['linen', …] })` adds those plugins' tables** (`applyPluginSchema` of
   `server/src/plugins/sdk/testing.js`, unchanged) to the copy. Each distinct sorted plugin set is its own cached
   template, so a plugin test file opens a copy (≈ 15 ms) instead of paying 420-570 ms of `applyPluginSchema`. A set
   holds only the plugins named: a core probe of another plugin's table keeps seeing it absent.

4. **The templates are cached on disk by content hash.** Location: `.cache/guestflow-test-db/` inside the server's `node_modules`
   (per checkout and per worktree, git-ignored, outside the per-process temp root of isolation rule 4 on purpose).
   Key: SHA-256 of `server/src/schema.sql`, every file under `server/src/db/` and `server/src/migrations/`, every
   non-test file under `server/src/domains/`, `server/src/shared/` and `server/src/plugins/hostSupport/` (the bootstrap reaches
   schema-shaping modules across the domains; about 35 ms), and every non-test file of each named plugin folder (plugin variant), its apps' `node_modules` and `dist` excluded (11 s of hashing for `guest-app`, 2026-12-26). File name `<key>-<bare|seeded|plugins-a+b>.db`. On a miss
   the fixture builds the template in a child process — the bootstrap re-reads module state (the direct channels) a test
   may have set before its first `testDb()` — (`bootstrap()` on `:memory:`, rows emptied for the bare variant,
   `serialize()`), writes it to a temp name and `rename`s it (atomic; four processes racing write the same bytes), and
   removes the files of other keys. A template is only ever read into a `Buffer`: no test opens it as a database. A
   stale template cannot be used: any edit to an input changes the key. `node --test <file>` alone works (it builds on
   a miss).

5. **The default handle starts from the seeded template too.** The preload `server/src/tests/setup/isolateDefaultDb.js`
   copies the seeded template to the process's private `DB_PATH` before `server/src/database.js` opens it; its load hook
   still calls `bootstrap()` (the idempotent path, 12-40 ms instead of 135-229 ms). Measured: 210 → 130 ms per process
   that loads `server/src/database.js`. No branch is added to `server/src/database.js` or `server/src/db/bootstrap.js`:
   the change is test-only. A file that asserts first-boot behaviour (migration and floor tests) keeps opening its own
   path, as today.

6. **Isolation holds.** Rule 1 of the isolation spec: each process still owns its database (an in-memory copy, or its
   private `DB_PATH` file for the default handle). Rule 2: the template directory is not the checkout's database, and
   the guard is unchanged. Rules 3-4: a file run alone builds the template itself; the private temp root and its removal
   are unchanged. Rule 24 is **amended**: « write a fixed path outside its own temp root » gains its one exception, the
   template cache of rule 4 (content-keyed, atomic rename, identical bytes for every writer). Rule 22 is **amended**: its
   « build once, open a copy per case » is what `testDb()` does for every file; a file following rule 22 by hand moves
   to `testDb()` when its lot comes.

7. **Row seeders live in the same module and fill only what the schema requires.** `insertRow(db, table, row)` → id
   (the generic object → `INSERT` the 31-42 files each redefine). `settings(db, over)` writes the `app_settings` row 1.
   `property(db, over)` → id (`name` « Logement n »). `client(db, over)` → id (`firstName`/`lastName`).
   `reservation(db, over)` → id: creates a property and a client when `propertyId` / `clientId` are not given; dates
   default to today + 30 and + 33 nights through the existing date helpers (isolation rules 6, 25: never a literal).
   `option(db, over)` → id (`title`). Every other column takes the schema's default: a seeder never decides a money
   column. Seeders write raw rows, as the tests do today (relation to the overhaul's rule 8: §9 question 2).

**B. Migrating a test file (the recipe)**

8. **What a migrated test must now seed**, derived from §1.3:
   - its `CREATE TABLE` / `ALTER TABLE` / `shimReadViews` lines go (the views exist);
   - the `app_settings` row through `settings(db, {…})` when the code reads it (never `INSERT … id 1` on a seeded copy);
   - parents before children: a property and a client before a reservation, the option before a `reservation_options`
     line (foreign keys);
   - every NOT NULL column without default (the seeders do it);
   - **every column its assertion depends on whose real default differs from « absent »** (`properties.depositEnabled`,
     `depositPercent`, `reservations.platform`…), written explicitly with a one-line why;
   - no hard-coded id that a seed or an autoincrement could hold (use the returned id);
   - an assertion about the harness itself (« this schema has no override column ») is deleted with a line in the PR.
   > **Sans test** — a recipe: the pilot files of lot 0 and every later lot apply it (recipe in `docs/agent/testing.md`).

9. **A figure that changes is investigated, never re-pinned.** When a migrated test asserts a different number, the
   lot classifies it: *harness artefact* (the hand table lacked a column whose real default changes the answer: seed
   the value the test meant, rule 8) or *finding* (on the real schema the code gives a wrong answer that a silent
   `0 AS col` hid). A finding stops that file: it stays hand-built in this lot (its probes stay too), and the finding goes
   to Adrien and to its own `fix/` branch with its spec. **Any change in a journal, accounting-export, FEC, VAT or
   tourist-tax figure is a finding until Adrien has seen it** (those figures leave for the accountant).
   > **Sans test** — planned: from lot 1.

**C. Deleting the probes**

10. **A probe is deleted only when no remaining test builds its table by hand without its column.**
    `scripts/check-schema-probes.mjs` `--report` lists, for every probe in production code, the test files whose
    hand-built table lacks the probed column (or the table); a lot deletes exactly the probes whose list is empty, keeping
    the branch production took (`cond ? 'r.col' : '0 AS col'` → `'r.col'`; a guarded write → the write; a `catch`
    fallback → no `try`). The full server suite green (`npm run verify`) is the proof; the report is the plan. A test that
    proves only that a probe tolerates a missing column is deleted with that probe.
    A test marked `// legacy schema:` whose subject is an old shape (a migration, a hygiene check) and that never reaches
    the probe's code stays listed by the report without holding the probe: it is run after the deletion as the proof.
    > **State on 2026-12-18**: the shared fixtures (`financeDashboardFixture`, `vatFranchiseFixture`,
    > `hourlySchedulingFixture`, `standaloneBookingFixture`, `pluginPackagesFixture`) are on `testDb()` and 200 of the 257
    > probes are deleted. Most of the 57 left are kept on purpose: a table or column name that is a parameter, a
    > plugin-owned table read from outside the plugin, plugin migration code, the legacy `app_settings` columns production
    > drops after boot, `create-first-admin`. **Still to delete** (core tables the schema guarantees): the `HAS_*` flags of
    > `bookingLinesModel`, `sasLineKey` in `sasCommitHooks`, `ready()` of `refundObligationsModel` (exposed through two
    > ports), `taxAbsorbedCents` in `touristTaxFall`, the table checks of `paymentAllocationsSync`, three
    > `hourly-resources` models (`holdsModel`, `lineMarksModel`, `ficheModel`: ~42 plugin tests still hand-build partial
    > plugin tables), and the tolerance `catch`es four tests keep alive by dropping a column or a table from `testDb()`
    > (`platform-counts-as-direct`, `platform-payout-due-days-reader`, `pricing-tourist-tax-platform-collection`,
    > `data-access-ports`).

11. **The lots run in the order of §10**, each one PR, each ending green: a lot migrates the test files that hand-build
    the tables it frees, then deletes the probes those tables unlock. The order follows the tables, not the domains
    (§1.1: the densest probes, on `reservations` and `properties`, need the most files moved and come last).
    > **Sans test** — planned: every lot.

12. **The two tests that rebuild a table on a live handle.**
    - `server/src/tests/reservation-engine-input-card-options.unit.test.js`, « a schema without the two columns still
      builds an input », drops `reservation_options` and recreates it without `cardOccurrences` / `cardPersons`. It
      proves only that the `HAS_RO_CARD_*` probes tolerate the old shape. It is deleted with those probes (lot 5); the
      file's four other tests migrate.
    - `server/src/tests/arrival-payment-fiche-model.unit.test.js`, « une capture qui échoue ne fait pas perdre le
      paiement » (specs/payments/single-payment-from-the-fiche.md rule 7), drops `reservation_custom_options` to make the
      contribution capture throw inside the settlement transaction. The behaviour is real; the mechanism is a
      schema hack. It becomes a `t.mock.method` that throws where the dropped table made the capture throw, same
      assertions, and is proved by mutation (removing the guard turns it red) — lot 0.
    After them no test mutates the schema of a live handle outside migration tests, so a per-handle cache of schema
    facts is never needed again.
    > **Sans test** — the first half (the throwing mock) is cited by `server/src/tests/arrival-payment-fiche-model.unit.test.js`; the second half is delivered by lot 5.

**D. The ratchet**

13. **The pattern cannot return.** `scripts/check-schema-probes.mjs` `--base <ref>`, run by
    `scripts/prepush.mjs` and `.github/workflows/ci-lite.yml` beside `check-test-dates`, fails a branch that **adds**:
    (a) a probe statement (`PRAGMA table_info`, `pragma_table_info`, `sqlite_master`, `PRAGMA index_list`) in
    `server/src/` outside the allow-list of rule 14 and outside tests; (b) a `CREATE TABLE <table of schema.sql>` in a
    test file without a `// legacy schema: <why>` comment on the line above. Diff-based like `check-test-dates`: what
    exists is not refused, so no baseline is seeded; what the lots delete cannot come back.

14. **The allow-list holds the probes that answer a real runtime question:**
    - `server/src/db/**` (`bootstrap.js` fresh-database test, `schemaFloor.js`, `releaseFloor.js`, `readViews.js`,
      `dbHygiene.js`) and `server/src/migrations/**`;
    - each plugin's `migrations.js`, `server/src/plugins/hostSupport/pluginsSchema.js`,
      `server/src/plugins/sdk/citedIdCounterFloor.js` (counters over whatever plugin tables exist);
    - boot migrations still living in a domain (`server/src/domains/catalogue/models/optionCategoriesMigration.js`,
      `server/src/domains/calendar/models/icalPlaceholderClientsMigration.js`), until the migrations-pruning spec removes them;
    - a probe naming a table `schema.sql` does not create, from outside the plugin that owns it (the plugin may not be
      installed: `resource_bookings`, `standalone_sales`, `gate_key_results`, `airbnb_intakes`…). A plugin probing its
      own table is not allowed: its migrations ran before its code.
    The script derives the last item from `schema.sql` and the plugins' `migrations.js`; the others are a list in the
    script, each with its reason.

**E. Measurement and coexistence**

15. **The suite does not get slower; the measurement decides.** Lot 0 records the server suite (`cd server && npm test`,
    concurrency 4, one machine, the same hour) before and after: it must not be slower (rule 5's saving is expected to
    more than pay the ≈ 5-12 ms each migrated file adds). Each later lot runs its migrated files with
    `node --test --require ./src/tests/setup/isolateDefaultDb.js` before and after, interleaved, 3 runs: the sum of the
    median `duration_ms` may not grow by more than 3 %, and the numbers go in the PR body. A lot that deletes a
    per-stay probe (§1.2) reports the statements counted by `server/src/tests/helpers/statementCounter.js` on a year
    report before and after.
    > **Sans test** — planned: every lot.

16. **Merge-conflict policy (≈ 440 test files over 6 PRs, parallel sessions).** A lot's file list is produced by the
    report at the start of the lot and frozen in its PR body; a lot is merged within the day it is opened. From lot 0 on,
    rule 13 refuses new hand-built tables, so the population only shrinks. On a conflict in a test file, take master's
    version and replay the mechanical migration on it (rule 8); never a union merge, never a hand merge of two schemas
    (`docs/agent/testing.md`). A probe deletion conflicting with a session that edits the same model keeps that
    session's change and re-applies the deletion.
    > **Sans test** — planned: every lot.

17. **Production behaviour does not change.** Each deletion keeps the branch production executed; no query, column,
    default or endpoint changes. The only production-visible effect is fewer statements per request.
    > **Sans test** — planned: every lot.

**Edge cases:**
- A test of a migration or of an old database (`// legacy schema:`) → stays hand-built; the gate lets it through.
- Two test processes miss the same template at once → both build, both rename; the bytes are identical.
- A test that needs a column absent from the real schema → there is none to need: the test is wrong (rule 8).
- A plugin test that also reads another plugin's table → names both in `plugins:`.

---

## 4. Architecture

No production module gains code; the production files below only lose probes. Tests and the root `scripts/` folder are
outside the architecture analysis (`scripts/architecture/extract.mjs` `EXCLUDED_SEGMENT`, `ANALYSED_ROOT`), so
`docs/architecture/model.mjs` does not change; the §4 paths are checked by `npm run docs:check` as usual.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| tests (fixture) | `server/src/tests/testDb.js` | C | `testDb({ seeded, plugins })`, template cache (rule 4), seeders `insertRow`, `settings`, `property`, `client`, `reservation`, `option` (rules 1-3, 7) |
| tests (setup) | `server/src/tests/setup/isolateDefaultDb.js` | T | Copies the seeded template to the private `DB_PATH` before `server/src/database.js` opens (rule 5) |
| tests (fixture) | `server/src/tests/readViewsFixture.js` | T | `shimReadViews` loses its callers lot by lot; deleted in lot 5 if no legacy-schema test still needs it |
| tests (fixture) | `server/src/plugins/sdk/testing.js` | — | `applyPluginSchema` unchanged, called by `testDb({ plugins })` |
| tests | the ≈ 443 test files of §10 | T | Hand-built schema → `testDb()` + seeders (rule 8) |
| tests | `server/src/tests/arrival-payment-fiche-model.unit.test.js` | T | Table drop → throwing mock (rule 12) |
| tests | `server/src/tests/reservation-engine-input-card-options.unit.test.js` | T | Old-shape test deleted with its probe (rule 12) |
| `models/` (lot 1) | `server/src/domains/emails/models/emailLogModel.js`, `server/src/domains/emails/models/emailTemplatesModel.js`, `server/src/domains/emails/models/emailTextsModel.js`, `server/src/domains/emails/models/defaultEmailTemplatesSeed.js`, `server/src/domains/payments/models/paymentLinksModel.js`, `server/src/domains/payments/models/paymentLinkLifecycleModel.js`, `server/src/domains/payments/models/paymentPollRunnerModel.js`, `server/src/domains/payments/models/paymentsReceivedModel.js`, `server/src/domains/payments/models/paidLineJudgmentModel.js`, `server/src/domains/payments/models/paymentAllocationsSyncModel.js`, `server/src/domains/finance/models/refundsModel.js`, `server/src/domains/finance/models/refundObligationsModel.js`, `server/src/domains/finance/models/vatRegimeModel.js`, `server/src/domains/reservations/models/staleLinksOfStayModel.js`, `server/src/domains/reservations/models/paymentLedgerModel.js` | T | Probes of the email, payment-link, refund and VAT tables deleted (+ their callers in `utils/`) |
| `models/` (lot 2) | `server/src/domains/calendar/models/propertyIcalModel.js`, `server/src/domains/calendar/models/icalDateDriftModel.js` | T | Probes of `ical_*`, `platforms`, closures deleted |
| `models/` (lot 3) | `server/src/domains/settings/models/settingsModel.js`, `server/src/domains/settings/models/settingsLegacyColumnsModel.js`, `server/src/domains/settings/models/usersModel.js`, `server/src/domains/settings/models/supportAccessModel.js`, `server/src/domains/settings/models/passwordResetModel.js` | T | Probes of `app_settings` and user tables deleted |
| `models/` (lot 4) | `server/src/domains/catalogue/models/optionsModel.js`, `server/src/domains/catalogue/models/resourcesModel.js`, `server/src/domains/catalogue/models/propertiesModel.js`, `server/src/domains/catalogue/models/propertyOptionDefaultsModel.js`, `server/src/domains/catalogue/models/breakfastModel.js`, the six `server/src/domains/catalogue/models/*Seed.js`, `server/src/domains/reservations/models/planningOptionCardsModel.js`, `server/src/domains/reservations/models/settingsProviderModel.js`, `server/src/plugins/linen/laundryModel.js`, `server/src/plugins/linen/linenInventoryModel.js` | T | Probes of the catalogue and pricing tables deleted |
| `models/` (lot 5) | `server/src/domains/reservations/models/reservationsModelContext.js` (≈ 179 → ≈ 30 lines) and the ≈ 45 other files of §10 lot 5, among them `server/src/domains/finance/models/financeModel.js`, `server/src/domains/finance/models/financeDashboardModel.js`, `server/src/domains/reservations/models/stayRepositoryModel.js`, `server/src/domains/reservations/models/reservationsExtrasModel.js`, `server/src/domains/reservations/models/departureChargeLinesModel.js`, `server/src/plugins/accounting-export/accountingModel.js`, `server/src/plugins/hourly-resources/schedulingModel.js`, `server/src/plugins/guest-app/models/stayLinesModel.js` | T | Probes of `reservations`, `properties`, `clients` and the stay lines deleted; `HAS_*` readers simplified |
| `server/src/database.js`, `server/src/db/` | — | — | Unchanged (rule 5) |

### 4.2 Client side

None.

### 4.3 API contract

None.

### 4.4 Scripts and CI

| File | T/C | Responsibility |
|---|---|---|
| `scripts/check-schema-probes.mjs` | C | `--base <ref>`: the diff gate of rule 13; `--report`: probes × hand-built tables lacking the column (rule 10) |
| `scripts/prepush.mjs` | T | Runs the gate beside `check-test-dates` |
| `.github/workflows/ci-lite.yml` | T | Same gate in `ci lite` |

## 5. Data model

No schema change. The templates are built by the existing `bootstrap()`; production databases are untouched.

## 6. UI / UX

None.

## 7. Test plan

- `server/src/tests/test-db-fixture.unit.test.js`, lot 0: two `testDb()` handles share no row; a bare copy
  holds every table of a bootstrapped database (same `sqlite_master` names and `PRAGMA table_info` of each table) and
  no row outside the ledger; the seeded copy holds the first-boot rows; a plugin set holds that plugin's tables and not
  another's; editing an input of the key (a temp copy of `schema.sql` through an injected path) changes the key; a
  stale file under another key is removed; a write through a copy never reaches the template file.
- `server/src/tests/test-db-seeders.unit.test.js`, lot 0: each seeder inserts a row the real schema accepts
  (NOT NULL, foreign keys), `reservation()` without parents creates them, dates follow today, overrides win.
- `server/src/tests/check-schema-probes.unit.test.js`, lot 0 (self-test of `scripts/check-schema-probes.mjs`, beside the tests of `scripts/check-test-dates.mjs`):
  an added probe in a model fails; one in `server/src/db/` or a plugin `migrations.js` passes; an added hand-built core
  table fails, the same with `// legacy schema:` passes; a removed probe passes.
- Every lot: the full server suite (`npm run verify`) green, the timing of rule 15 in the PR body, and the report of
  rule 10 showing an empty list for every probe deleted.
- Lot 0 mutation check: removing the guard around the capture turns the rewritten arrival-payment test red.

## 8. Out of scope

- Pruning the boot migrations and their tests (`specs/tech/migrations-baseline.md` and its follow-up).
- Changing the suite's concurrency (`--test-concurrency=4`, isolation rule 24) or its shards.
- Any production behaviour change: no query, default, endpoint or figure changes (rule 17). A finding (rule 9) is
  fixed in its own PR.
- Rewriting fixtures through the controllers (overhaul rule 8, its phase 5) and the `world()` of the overhaul.
- Core code that probes a plugin-owned table: kept (rule 14); moving it behind a port is another subject.
- Plugin tables hand-built by their own plugin's tests (`applyPluginSchema` is already the norm there), except where
  `testDb({ plugins })` is simply the shorter path.

## 9. Open questions

None open.

### Resolved

Decided by Adrien on 2026-12-18; scope approved: the whole chain, lots 0 to 5, shipped in as few pull requests as possible.

1. **`testDb()` holds nothing by default (2026-12-18, choice a).** Bare: every table, no row; seeders add what the test means.
2. **Seeders write raw rows now (2026-12-18, choice a).** The overhaul's phase 5 moves the money families onto the controllers later.
3. **Lots run by freed tables, smallest first (2026-12-18, choice a).** Emails/payments/finance, calendar, settings, catalogue/pricing, stays.
4. **The ratchet is the diff gate `scripts/check-schema-probes.mjs` (2026-12-18, choice a),** in `prepush` and `ci lite`.
5. **The default-handle template ships in lot 0 (2026-12-18, choice a).**

## 10. Migration plan

Counts from the report of rule 10 prototyped on `b3b5b9743`. « Files » = test files to migrate *new* in the lot (a file
hand-building tables of several lots goes in the first lot that needs it). Probe lines = probe statements deleted
(call sites through a local helper and `HAS_*` readers go with them). Line estimates: ≈ 14 test lines removed per file
(17 lines of hand-built schema, + ≈ 3 seeder calls), ≈ 4.5 production lines per probe (IIFE, `try`, comment) plus the
fallback branches.

| Lot | Frees (tables) | Test files | Probe lines deleted (files) | Lines removed (tests / production) |
|---|---|---|---|---|
| **0** | — foundation: `testDb.js`, seeders, template cache, default-handle template (rule 5), gate + report, `arrival-payment-fiche-model` rewritten, pilot = the 11 files of §1.3 | 11 (pilot) | 0 | ≈ −150 / +0 (≈ +250 fixture, gate and tests added) |
| **1** | `email_log`, `email_templates`, `payment_links`, `payment_settlements`, `reservation_installments`, `reservation_refunds`, `refund_obligations`, `vat_periods`… | 53 (49 core, 4 plugin) | ≈ 24 (≈ 19 files), incl. the per-stay `paidLineJudgmentModel` and `paymentAllocationsSyncModel` | ≈ −740 / −150 |
| **2** | `ical_sources`, `ical_import_events`, `ical_date_drift_alerts`, `platforms`, `establishment_closures` | 102 (84 core, 18 plugin) | 4 (4 files) | ≈ −1 430 / −30 |
| **3** | `app_settings`, `users`, `user_roles`, `password_resets` | 90 (75 core, 15 plugin) | 2 + dynamic ones of the user models (≈ 6 files) | ≈ −1 260 / −30 |
| **4** | `options`, `property_options`, `property_option_*`, `resources`, `property_resource_prices`, `pricing_rules` | 113 (73 core, 40 plugin) | ≈ 45 (20 files: `optionsModel` 12, `resourcesModel` 10, seeds, linen) | ≈ −1 580 / −220 |
| **5** | `reservations`, `properties`, `clients`, `reservation_options`/`_resources`/`_custom_options`/`_nights`, histories, the 19 files on other core tables | 85 (≈ 72 core, ≈ 13 plugin) | ≈ 97 named + ≈ 60 dynamic (≈ 50 files; `reservationsModelContext` 30), the per-stay `stayRepositoryModel` and `reservationsExtrasModel`; `shimReadViews` and the card-options old-shape test | ≈ −1 190 / −750 |
| **Total** | | **≈ 443** (+ 11 pilot, already inside) | **≈ 235** of 270 (≈ 35 stay on the allow-list) | **≈ −6 200 / ≈ −1 200** |

Each lot: worktree from up-to-date `master`, the report run first (file list frozen in the PR body), files migrated by
rule 8, findings handled by rule 9, probes deleted by rule 10, timing of rule 15, `npm run verify` through the shared
verify lock, PR, CI, squash merge. Lot 0 ships alone first; lots 1-5 in order, one open at a time.
