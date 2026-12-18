# Migrations baseline — schema.sql as the single source of truth

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `chore/migrations-baseline` |
| **Created** | 2026-06-17 |
| **Author** | Adrien |
| **Touches** | `server/src/schema.sql` (new), `server/src/db/bootstrap.js` (formerly `server/src/database.js`) |

---

## 1. Context

`database.js` had grown to ~2185 lines: a base `CREATE TABLE` for each table **plus ~212 guarded
`ALTER TABLE ADD COLUMN` migrations** accreted over time, interleaved with one-time data backfills and
seeds. The "current schema" was therefore `CREATE TABLE` (base) **+ all migrations** — the `CREATE TABLE`
statements alone were an **incomplete** schema, and had even drifted from production (e.g.
`reservations.finalPrice`/`totalPrice` were `NOT NULL DEFAULT 0` on prod but nullable in the base
`CREATE`). With a single prod server already carrying the full schema, the legacy ALTER migrations are
no-ops there — but they can't simply be deleted, because a **fresh** DB (dev reset, CI/e2e, disaster
recovery) is built from the code and would be missing ~200 columns.

## 2. Goal

Make the **complete schema** the single source of truth so the legacy migrations can be removed without
breaking fresh installs, and so a fresh DB reproduces **production exactly**.

## 3. Approach (decision 2026-06-17 — « baseline sûre + gros bloc »)

1. **`server/src/schema.sql`** — the full schema (43 tables + 45 indexes), generated from the **exact
   production DDL** (`sqlite_master`), transformed to `CREATE … IF NOT EXISTS`. It is **executed first**
   at boot (today by `server/src/db/bootstrap.js`; before 2026-12-14 inline in `database.js`), so it is authoritative.
2. The big contiguous schema-migration block (the `SKIP_MIGRATIONS` guard, ~212 `ALTER ADD COLUMN` + the
   3 one-time data backfills it contained: ical-summary, client-phone, resource-property) **and** the now
   redundant base `CREATE TABLE` block were **removed** (database.js 2185 → 1246 lines). With schema.sql
   run first, any remaining guarded `CREATE IF NOT EXISTS` / `ALTER` in the tail are harmless no-ops.
3. **Kept**: all seeds (admin user, app_settings row, school holidays, default options, platforms, repair
   amounts, email templates…), the scattered tail migrations (guarded, now no-ops), and the devis-fusion
   boot logic (self-guarding, harmless on a fresh/clean DB).

Removed data migrations are safe: on prod they already ran; on a fresh DB they are no-ops (no old data),
and the column defaults / seeds produce the correct initial state.

4. **A clean upgrade replays the baseline whole** (added 2026-11-11, shadow trial of 4.0.0: a 3.21.0 → 4.0.0 first boot
   logged « baseline applique partiellement (no such column: provider) »). The one table whose older shape lacks a column
   that `schema.sql` indexes, `payment_links` (`provider`, `providerLinkId`…), is brought to the additive twin-column shape
   (`migratePaymentLinksToProviders`, idempotent, a no-op on a fresh database) **before** the baseline runs, so the index
   creates and no warning is logged. The deferred replay (`replayBaseline` in `server/src/db/bootstrap.js`) stays for any other column a future
   release adds the same way. Test: `upgrade-boot-without-partial-baseline.unit.test.js`.

## 4. Verification (the protocol Adrien specified)

Done against a **read-only copy of the live production DB** pulled to dev:

- **Before** — current code, dev DB: server suite green (reference).
- **Fresh DB from the new code** — `PRAGMA`-level schema diff vs the prod copy → **identical** (columns,
  types, NOT NULL, defaults, PK, indexes). Seeds all present (admin/user_roles, app_settings, 15 school
  holidays, 3 default options, platform `direct`, baby-bed resource, repair amount).
- **Prod copy booted on the new code** — boots clean, **data intact** (36 reservations / 15 options / 37
  clients / 2 users unchanged), no `devis` table, schema unchanged.
- **Full server suite** — 1599 tests pass.

## 5. Maintenance rule going forward

- `schema.sql` is the **full schema** of the code that ships it: every table, index and trigger, plus the rows the schema itself needs
  (`app_settings` row 1, the `line_id_sequence` rows, the initial `vat_periods` period). A fresh database is born from it alone, then
  receives the seeds of `server/src/migrations/steps/baselineSeeds.js` (default admin and support account, default options and
  e-mail templates, the `direct` channel…).
- A **new column / table** → add it to `schema.sql` (and to the relevant model/queries). If **existing rows** must be transformed, add a
  **guarded** boot migration in `server/src/migrations/` (a file of its own, called from `server/src/migrations/steps/sinceInstalledRelease.js` or a
  later step file, listed in `server/src/db/bootstrap.js`; idempotent) **in addition** to the schema.sql change.
- **Boot migrations are pruned once production has run them** (decision 2026-12-14: the only GuestFlow database that exists is the
  one installed at the owner's). When a release is installed and verified, the migrations of the changes it carried are deleted (file, entry in
  `bootstrap.js`, tests), `schema.sql` stays the full schema, and the guard below moves up to that release.
- **Not every boot step is a migration**: the repairs that master ran at every boot with no marker are kept, as the last bootstrap step
  (`server/src/migrations/steps/everyBootRepairs.js`: the Qonto column names of `payment_links`, the tourist-tax stamps of a paid platform
  stay, the inert support-account trigger, the shared iCal placeholder clients) and in `server/src/index.js` (the stay-level payment
  allocations). They are idempotent, cheap and carry no marker, so they are never pruned with a release.
- **Guard**: `server/src/db/bootstrap.js` refuses a database that has core tables (`reservations`) but whose `migrations` ledger lacks
  any of the 79 names of `server/src/db/releaseFloor.js` — every migration a production v4.32.0 database has recorded (the 72 of a
  fresh v4.30.0 ledger, plus the 5 its `index.js` recorded after the boot: `pricing_order_refs_v1`, `pricing_refund_nettings_v1`,
  `pricing_stored_sale_figures_v1`, `platform_host_statement_brut_v1`, `solde_tax_recapture_v1`, plus the 2 of v4.31.0:
  `quote_transfer_blocks_v1`, `emails_without_wifi_v1`; v4.32.0 added none, so a v4.31.x ledger is not told apart); a database born on a later version records them all at creation. The message names the missing ones:
  « Database older than v4.32.0: install v4.32.0 first, then this version. Missing migrations: … ». An empty file takes the normal path.
- Never rely on "no link / empty = …" implicit schema; `schema.sql` is the contract.

## 6. Out of scope

- The plugin migration machinery (`server/src/plugins/sdk/pluginMigrations.js`, each plugin's `migrations.js`) and the `migrations` ledger
  table, which the plugins still use.

## 7. Where it lives since 2026-12-14

`specs/tech/architecture-boundaries.md` rule 8: `server/src/database.js` only opens the handle; `server/src/db/bootstrap.js` replays
`schema.sql`, then the two steps of `server/src/migrations/steps/` once per handle: `baselineSeeds.js` (seeds, helpers on the handle) and
`sinceInstalledRelease.js` (the changes made after v4.32.0: only the quote's link placement; the v4.31 and v4.32 steps are pruned,
`specs/tech/prune-run-migrations.md`).
Test: `server/src/tests/architecture-boundaries-bootstrap.unit.test.js` (a fresh schema is contained in production's v4.32.0 dump
`server/src/tests/fixtures/production-schema-v4.32.0.json`, a database at v4.32.0 boots with no migration, a database older than v4.32.0 is refused).

## 8. History

- 2026-06-17: `schema.sql` generated from the production DDL, ~212 `ALTER ADD COLUMN` removed; the tail migrations kept as no-ops.
- 2026-11-11: a clean upgrade replays the baseline whole (`payment_links.provider` added before it).
- 2026-12-14: `schema.sql` made complete (the 114 objects and 18 tables that only the boot migrations built are in it), every boot
  migration of the releases up to v4.30.0 deleted, the guard added; the partial-baseline tolerance and its replay are gone with them.
- 2026-12-14 (review): the guard requires every migration name a production v4.30.0 database holds (`server/src/db/releaseFloor.js`),
  not one marker; the marker-less every-boot repairs are restored; the exports and the tests of the pruned code are deleted with it, the
  tests of current behaviour that only imported a pruned module are back.
- 2026-12-18: the release floor moves to v4.32.0 (79 names); the steps of v4.31.0 and v4.32.0 and their registry texts are pruned, the step file
  is renamed `sinceInstalledRelease.js` (`specs/tech/prune-run-migrations.md`).
