# Owner read views — a domain reads another domain's data only through the views its owner publishes

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `refactor/owner-read-views` |
| **Created** | 2026-12-16 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

`specs/tech/architecture-boundaries.md` rule 5 gives every core table one owner domain and says that reads cross
domains "only through the owner's model". `docs:check` enforces the writes only. Measured on `d67beb6bb`: 140 files of
`server/src/domains/*/models/` name in SQL (`FROM` / `JOIN`) a table of another domain, about 770 times. 116 files
(626 reads) read a domain **below** them (reservations → catalogue 130, payments → reservations 73, finance →
reservations 71, devis → reservations 43…), and 41 files (143 reads) read a domain **above** them (clients →
reservations 26, catalogue → reservations 18, reservations → payments 14, pricing → reservations 13…), which is a
dependency against the order that no import shows.

Replacing those reads by calls to the owner's JavaScript model would cost performance: a query that filters, sorts or
paginates on a joined column (the stay search of
`server/src/domains/reservations/models/reservationsListsModel.js` filters on the stay number **or** the guest's name,
sorts by date and keeps 20 rows) would become two queries merged in memory, or one query per row.

A SQL view that only projects columns of one table is flattened by SQLite into the query that reads it. Measured on a
copy of the dev database (SQLite 3.53.4, better-sqlite3): the stay search joined to `clients` and `properties` through
two views has the same `EXPLAIN QUERY PLAN` and the same VDBE program, opcode for opcode, as the query on the tables
(only the cursor numbers differ); the indexes are used the same way. The one measurable cost is the cursor slots the
flattened view still reserves: about 2 µs on a 21 µs query, constant, not proportional to the rows.

Separately, finance (`server/src/domains/finance/models/financeModel.js`, `financeDashboardModel.js`,
`vatFranchiseModel.js`) and payments (`server/src/domains/payments/models/incomingPaymentsModel.js`) read a platform's
payout delay through `getPayoutDueDaysIn(db, platform)`, wired in `server/src/db/bootstrap.js` as
`platformsModel.create(db).getPayoutDueDays(platform)`: each call builds the whole platforms model (its prepared
statements) to run one query. The two dashboards cache per channel; the VAT franchise model does not cache at all.

## 2. Goal

A domain's tables are read by nobody but that domain: the others read the views it publishes, the columns it chose to
expose. A domain may change its tables freely as long as its views keep their columns. No request gets slower beyond
the constant cost measured above, and no query plan changes.

## 3. Functional rules

### Published views

1. A domain that lets other domains read one of its tables publishes a **read view** of it, named `read_<table>`, in
   `server/src/domains/<domain>/models/readViews.js`; the persistence layer publishes its own in
   `server/src/db/readViews.js`. The file exports a list of `{ name, sql }`, one per view.
2. A read view is a plain projection of **one** table the domain owns: `SELECT <columns> FROM <table>`, with an explicit
   column list. No `*`, no `WHERE`, no `JOIN`, no aggregate, no `DISTINCT`, no `GROUP BY`, no `ORDER BY`, no `LIMIT`, no
   window function, no subquery: SQLite flattens exactly that form into the reading query (rule 9). A column may be
   renamed (`SELECT a AS b`); an expression is allowed only when the owner turns a stored value into the exposed one.
3. The columns of a view are the ones other domains read today, found while rewriting the reads (§4.1). A column no
   foreign reader uses is not published.
4. Views are not part of `server/src/schema.sql` and carry no boot migration: at every start,
   `server/src/db/bootstrap.js` drops every view named `read_%` **first**, before the schema replay, the boot steps and
   the hygiene pass (SQLite refuses a table rebuild or a column drop on a table a view reads), and creates the
   published ones again **last**, after the schema and the boot migrations. A changed view is therefore live at the next
   start, and a removed one disappears. Drop and create are unconditional: skipping the writes when a view is unchanged
   would need to know whether a migration will touch the table, and a wrong guess blocks the migration.
   Each view is compiled once it is created, so a view over a column the database lacks stops the start instead of
   failing at its first read. Drop and create run around the whole boot: a second process booting on a live database
   (an operator script such as `reset-admin`) leaves the server without views for the length of its boot; such scripts
   are run with the server stopped.

### Reading

5. In `server/src/domains/*/models/`, a SQL statement names only tables of its own domain and read views of domains
   **below** its own (the order of `architecture-boundaries` rule 2). It never names a table of another domain.
6. A query that needs data of a domain **above** its own moves into that upper domain's `models/`, which joins its own
   tables and the views of the lower domain; the lower domain calls it through a port of named functions
   (`architecture-boundaries` rules 3 and 4, the `docs/agent/architecture-boundaries.md` rule on ports), wired by
   `server/src/db/bootstrap.js`. The statement keeps its text apart from the table and view names, so its plan stays
   the same. A lower-domain DELETE or UPDATE filtered by an upper table selects its ids through the port, then writes by
   id. Where the lower domain must keep an upper predicate inline in its own query (it filters or joins on its own
   columns), the owner writes the SQL fragment and hands it back through the port, and the lower domain embeds it:
   `paymentMoneyTerms` of `server/src/domains/payments/models/stayPaymentReadsModel.js` for
   `server/src/domains/reservations/utils/stayMoney.js`, and the three-way tourist-tax predicates
   (`weRemitPlatformSql`, `taxOnArrivalPlatformSql`, `platformCollectsSql`) of the calendar models for the pricing and the
   finance. A boot step that reads the tables before the views exist moves into `server/src/migrations/steps/` (rule 7).
7. `server/src/db/` and `server/src/migrations/` keep reading and writing any table (schema, boot migrations, the
   views of rule 4). Writes do not change: only the owner writes its tables (`architecture-boundaries` rule 5).
8. `architecture-boundaries` rule 5 is rewritten to say the above: reads of another domain's data go through its read
   views (downward) or through a port (upward); the "through the owner's model" wording goes.

> **Sans test** — a rewrite of three documents; `npm run docs:check` reads the rule it states (rule 11).

### Proof that nothing changes

9. Every statement rewritten here has, on the same database, the same `EXPLAIN QUERY PLAN` before and after, once the
   view names are mapped back to the tables. A view SQLite would not flatten (a `CO-ROUTINE` or `MATERIALIZE` line in
   the plan) is refused. Proof tool: `server/scripts/query-plan-log.cjs`, preloaded with `node --require`, records the
   plan of every statement prepared while the server suites and the E2E run; the logs of master and of the branch are
   compared statement by statement.
9a. A view deprives SQLite of its `EXISTS`-to-semi-join rewrite (measured: same index, about +20 % on the `EXISTS`
    part). A correlated `EXISTS (… FROM <foreign table> …)` is therefore never just renamed: a point check on a few
    rows becomes a named function of the owner (`server/src/domains/settings/models/termsAcceptancePresenceModel.js`
    `hasTermsAcceptanceIn(db, reservationIds)` is the first), and a filter over a list becomes
    `id IN (SELECT … FROM read_<table>)`, kept only when its plan, measured on a copy of the production database, is as
    fast or faster; otherwise the query moves into the owner (rule 6). A plan that differs only by a label naming the
    table instead of its alias (`BLOOM FILTER ON`) is the same plan. Decided by Adrien on 2026-12-16. A one-shot plugin
    migration (run once per install, never on a request) may keep a correlated `EXISTS` through a view. Measured on the
    catalogue PR (SQLite 3.53.4, a database of 20 000 stays and 5 000 resources): an `EXISTS` whose own table is not the
    foreign one (`reservation_options JOIN read_options`), or the pair `EXISTS … OR NOT EXISTS` on the resources
    linked to a lodging, has the same plan and the same time through the views as on the tables (the semi-join
    rewrite does not apply to them either way), and is kept; the `IN` form of the pair is slower (5.4 µs against 3.5).
    On the reservations PR the three correlated `EXISTS` over a stay view are all `NOT EXISTS` (the purge of a website request's history,
    the orphan e-mail log purge, the paid links of no stay): SQLite has no anti-join rewrite, so the plan is the same through the view
    (`server/src/tests/read-views-reservations.unit.test.js`), and they are kept.
    On the payments PR every correlated `EXISTS` over a payment table sits in an `OR` chain (`stayMoney`, the accounting export's installment and
    settlement clauses, finance's `HAS_PLAN_SQL`) or is a `NOT EXISTS` (the devis without an open link, the website request without a paid link): no
    semi-join rewrite applies to them, the plan log shows the same plan through the view, and they are kept. The `EXISTS` of the payment deadline
    candidates over the links moved into the payments with its statement (it reads the stays, the e-mail log and the links).
    On the emails PR the correlated `EXISTS` over the log (the devis' « operator touched » checks, the website booking's `findOpenSameStay`) are `NOT EXISTS` or sit in a `CASE` of the select list: no semi-join rewrite applies, the plan log shows the same plan through the view, and they are kept.
    On the calendar PR no correlated `EXISTS` crosses a view: the three-way tourist-tax predicates (`EXISTS` over the platforms and the iCal sources, inside an `OR` chain) are the
    owner's own SQL text, handed back through the pricing and finance `calendar` ports (rule 6) and run on the tables, as before; the plugins read the three views with plain joins and
    `IN` lists only.
    In the plugins, the one-shot `gate-access` migration (`stay_property_v1`) keeps its `EXISTS` over `read_reservations` (rule 9a), and
    the `EXISTS` of the website-booking `findOpenSameStay` over `read_reservation_history` sits in a `CASE` of the select list, not a
    `WHERE`: no semi-join rewrite applies to it, and the plan log shows the same plan through the view and through the table.
9b. Schema introspection (`PRAGMA table_info`, `sqlite_master`) is not a data read: a plugin migration that checks which
    legacy columns a core table still has, or a core model that checks whether an optional column exists, may name the
    table; the values themselves are read through the view.
9c. `read_app_settings` exposes the encrypted legacy secrets (Qonto, Neat, Google, Météo-France) only because the
    plugins copy them once at install; they stay AES-256-GCM encrypted, and any reader could already read the table.
10. Behaviour is unchanged: no endpoint, payload, status code, schema table, UI text, e-mail or amount differs. Proof:
    the full suites and E2E pass, and the JSON of the fixed list of read endpoints used by lot 7, served from the same
    copy of the production database by master and by the branch, is identical.

> **Sans test** — proven by the full suites, the E2E and the plan comparison of rule 9 (`server/scripts/query-plan-compare.cjs`), not by a unit test.

### Check

11. `npm run docs:check` (`scripts/architecture/check.mjs`) fails on:
    - a statement in a domain's `models/` naming another domain's table (`read:<file>:<table>`);
    - a read view named from a domain at or below its owner (`upread:<file>:<view>`);
    - a read view that breaks rule 2, or whose name does not match `read_<table>` of a table its file's domain owns;
    - a `read_` name that no `readViews.js` publishes;
    - a view name published by two files.
    The shape of every published view is checked.
    The extractor (`scripts/architecture/extract.mjs`) records the views a file reads next to the tables it reads. The
    check applies to every owner of `tableOwners` (`docs/architecture/model.mjs`), so an owner added later is held to it from
    its first table: there is no list to extend. No entry is ever added to `docs/architecture/baseline.json` for a read.
12. The architecture site lists, for each view, its owner, its columns and the files that read it, so a schema change
    shows who reads the table.

> **Sans test** — rendering of the architecture site, read by eye when the site is built (`npm run docs:open`).

### Platform payout delay

13. `server/src/domains/calendar/models/platformsModel.js` exports `readPayoutDueDaysIn(database, name)`: the same
    lookup as `getPayoutDueDays(name)` (own channel → the default; match by slug, not by name; a missing table or
    column → the default), one statement, no model built. `getPayoutDueDays` delegates to it. The two port wirings of
    `getPayoutDueDaysIn` in `server/src/db/bootstrap.js` call it; the four callers and their caches do not change.

### Plugins

14. Bundled plugins (`server/src/plugins/<id>/`) and the plugin host (`server/src/plugins/sdk/`,
    `server/src/plugins/hostSupport/`) sit above every domain: their SQL reads core data only through read views, never
    a core table (`architecture-boundaries` rule 6 already forbids them any write). Rule 11 covers their files, tests
    excepted; a plugin's own tables are not concerned.
15. A plugin migration that reads a core table is rewritten to the view too, including one already recorded in the
    production ledger (it will not run again there; its text must still pass the check and still work on a fresh
    install, where views exist before any plugin migration runs, rule 4).

> **Sans test** — held by rule 11's check, which covers the plugin files, and by the plugin suites on a fresh install.
16. The first PR raises the SDK minor version (`server/src/plugins/sdk/`): read views are a contract plugins rely on.
    Every plugin a PR touches gets its version bumped (`node scripts/check-plugin-versions.mjs --bump`), a French
    changelog entry in its `manifest.json` stating that it now reads the core through the published views, and the line
    « Demande le SDK <version> de GuestFlow. ». An external plugin package built before this work keeps working: the
    tables it reads still exist.

> **Sans test** — held by `node scripts/check-plugin-versions.mjs` in `npm run prepush`, which refuses a changed plugin that kept its version.

### Delivery

17. The mechanism, the settings and the clients shipped one pull request per owner; every owner after the clients
    (catalogue, pricing, reservations, payments, finance, emails, devis, calendar) ships in one pull request, one series
    of commits per owner, each rewriting **every** reader of that owner's tables (core models downward → views; core
    models upward → the query moves into the owner behind a port, rule 6; plugins and plugin host → views):
    1. Mechanism: `server/src/db/readViews.js`, the boot step, rule 11's check, the plan-log tool, the SDK bump, the
       persistence owner (`migrations` table) and rule 13 (platform payout delay).
    2. settings · 3. clients · 4. catalogue · 5. pricing · 6. reservations · 7. payments · 8. finance · 9. emails ·
       10. devis (no outside reader: it publishes no view) · 11. calendar (its core readers are all below it and move
       up; it publishes only the views the plugins read) — the last owner also makes the check cover every owner of
       `tableOwners` and updates `architecture-boundaries` rule 5, `docs/agent/architecture-boundaries.md` and
       `CLAUDE.md` §6.1.
    The pull request carries the plan-log proof (rule 9) and the endpoint replay (rule 10).

**Edge cases:**
- A database created before this PR (production) → the views are created at its first start; nothing to migrate.
- A test database built from `schema.sql` without `db/bootstrap.js` → it has no view; every test that reads across
  domains already starts through `db/bootstrap.js`; one that replays `schema.sql` by hand calls `refreshReadViews`, and a
  minimal hand-built database uses `shimReadViews` (`server/src/tests/readViewsFixture.js`, `SELECT *` views). The shim
  hides a column a view does not expose: a test written against it proves nothing about the view's columns, which the
  owner's own `read-views-<owner>` test checks against the real views.
- A plugin migration that renames or drops a core column a view exposes → impossible: plugins have no SQL on core
  tables (`architecture-boundaries` rule 6).
- Two views needed on the same table with different columns → one view, the union of the columns.
- A statement built dynamically (a column or an `ORDER BY` chosen at run time) → each variant the suites prepare is in
  the plan log; the variants the suites do not reach are listed in the PR and checked by hand with `EXPLAIN QUERY PLAN`.
- A bug found while moving a query → not fixed here (the proof of rule 10 would lie); listed in the PR description.

---

## 4. Architecture

No endpoint, page or payload changes. `docs/architecture/model.mjs` is updated for the new files and the views.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `models/` | `server/src/domains/catalogue/models/readViews.js` | C | Views of the catalogue tables read by pricing, reservations, payments, finance, emails, devis, calendar |
| `models/` | `server/src/domains/catalogue/models/settingsFactsModel.js` | C | The counts and property figures the settings screens say of the catalogue, from its tables: settings sits below, so it asks through its `catalogueFacts` port (rule 6) |
| ports | `server/src/domains/settings/ports/catalogueFacts.js` | C | `countProperties`, `countActiveOptions`, `countResources`, `propertiesForTerms`, wired by `server/src/db/bootstrap.js` |
| `models/` | `server/src/domains/reservations/models/clientStayReadsModel.js` | C | The stay and quote rows of a client joined to the property's name, which `clientsModel` showed from below: the stays and the catalogue are above clients (rule 6); also the diagnostic script's statement |
| ports | `server/src/domains/clients/ports/clientStays.js` | C | The clients' named reads of the stays (lists, client card, orphans, deletion guard), wired by `server/src/db/bootstrap.js` |
| `models/` | `server/src/domains/clients/models/readViews.js` | C | `read_clients`, every column: the quote fiche returns the whole client row and the e-mail graphs pass it whole to the templates |
| `models/` | `server/src/domains/settings/models/readViews.js` | C | Views of `app_settings`, terms and users read above |
| `models/` | `server/src/domains/pricing/models/readViews.js` | C | `read_reservation_stay_lines` and `read_tourist_tax_fall_entries`, the two pricing tables payments and finance read; `tariff_change_events` has none (no outside reader) |
| `models/` | `server/src/domains/reservations/models/readViews.js` | C | Views of the stay tables read above: `read_reservations`, `read_reservation_nights`, `read_reservation_options`, `read_reservation_custom_options`, `read_reservation_resources`, `read_reservation_history` (every column), and the narrow `read_cancellation_compensations`, `read_refund_nettings`, `read_property_arrival_facts`; `repair_amounts`, `departure_line_deletes`, `line_id_sequence` and `reservation_number_retired` have none (no outside reader) |
| `models/` | `server/src/domains/reservations/models/settingsStayReadsModel.js` | C | `countUpcomingPrivatizations`, `findTermsAcceptanceOfStay`: the settings reads of the stays, behind the settings `foreignTables` port (rule 6) |
| `models/` | `server/src/domains/reservations/models/catalogueStayReadsModel.js` | C | The cots, option and resource lines, sessions and held quantities the catalogue read from the stays, behind the catalogue `reservations` port (rule 6) |
| `models/` | `server/src/domains/reservations/models/breakfastStayReadsModel.js` | C | `prepareBreakfastReads`: the two breakfast planning statements of `server/src/domains/catalogue/models/breakfastModel.js`, the catalogue and client tables read through their views |
| `models/` | `server/src/domains/reservations/models/pricingStayReadsModel.js` | C | `stayRow`, `listStayLinesWithRowid`, `sumPricedExtrasCents`, `bucketAmountsOf`, `taxOnArrivalOfStay`, `storedFreezeRow`, `stayTaxFacts`: the pricing reads of the stays, behind the pricing `reservations` port (rule 6) |
| `models/` | `server/src/domains/reservations/models/clientDeletionReadsModel.js` | C | The delete guard's reads of the stays and the compensations, behind the `clientStays` port (rule 6) |
| ports | `server/src/domains/clients/ports/clientStays.js`, `server/src/domains/catalogue/ports/reservations.js`, `server/src/domains/pricing/ports/reservations.js`, `server/src/domains/settings/ports/foreignTables.js` | T | The new named functions of the four lower domains that read the stays; a client DELETE that read a foreign `NOT EXISTS` selects its ids through the port, then deletes by id |
| `models/` | `server/src/domains/payments/models/readViews.js` | C | `read_payment_links` (every column: the fiche, the ledger and the reconciliation pass the whole row), and the narrow `read_reservation_installments`, `read_payment_settlements`, `read_payment_tenders`, `read_vat_external_rates`; `payment_allocations` and `payment_allocations_dirty` have none (no outside reader) |
| `models/` | `server/src/domains/payments/models/settingsPaymentReadsModel.js`, `server/src/domains/payments/models/clientPaymentReadsModel.js`, `server/src/domains/payments/models/pricingPaymentReadsModel.js`, `server/src/domains/payments/models/stayPaymentReadsModel.js` | C | What settings, clients, pricing and reservations read of the payment tables, one model per lower domain, behind their `foreignTables`, `paymentLinks`, pricing `payments` and reservations `payments` ports (rule 6): the link counts, the paid link and installment checks of the delete guard, the installments, settlements and tenders of the tourist-tax journal, the links, allocations, settlements and installment numbers of a stay, the VAT rates typed on the catalogue, and `paymentMoneyTerms`, the owner's text of the « money is recorded on this stay » predicate |
| ports | `server/src/domains/settings/ports/foreignTables.js`, `server/src/domains/clients/ports/paymentLinks.js`, `server/src/domains/pricing/ports/payments.js`, `server/src/domains/reservations/ports/payments.js` | T | The new named functions of the four lower domains that read the payment tables |
| `models/` | `server/src/domains/finance/models/readViews.js` | C | `read_receipt_line_splits` only (the accounting export reads the lines each payment day was frozen with); the refund register, the obligations, the penalties and the VAT periods have none: every reader below the finance asks through a port |
| `models/` | `server/src/domains/finance/models/clientFinanceReadsModel.js`, `server/src/domains/finance/models/pricingFinanceReadsModel.js`, `server/src/domains/finance/models/paymentFinanceReadsModel.js`, `server/src/domains/finance/models/stayFinanceReadsModel.js` | C | What clients, pricing, payments and reservations read of the refunds, refund lines, refund obligations and platform penalties, one model per lower domain, behind their `finance` ports (rule 6): the delete guard's refund and penalty checks, the tourist-tax journal's refund lines, the payment allocations' refunds and the lowered-line obligations, the stay's open lowered obligations |
| ports | `server/src/domains/clients/ports/finance.js`, `server/src/domains/pricing/ports/finance.js`, `server/src/domains/payments/ports/finance.js`, `server/src/domains/reservations/ports/finance.js` | C/T | The named functions of the four lower domains that read the finance tables (the two first are new modules, the two others are extended) |
| `models/` | `server/src/domains/emails/models/readViews.js` | C | `read_email_log` (id, templateId, reservationId, sentAt, status, occurrenceKey, mailKey), `read_email_templates` (id, stableKey) and `read_email_manual_queue` (its three key columns); the translations, the push subscriptions and the push preferences have none (no outside reader) |
| `models/` | `server/src/domains/emails/models/paymentEmailReadsModel.js`, `server/src/domains/emails/models/stayEmailReadsModel.js` | C | What payments and reservations read of the e-mail tables, one model per lower domain, behind their `emails` ports (rule 6): the installment notice pass's log and manual queue reads, the confirmation template lookup, the occurrence log lookup and the payment deadline candidates (the whole statement: it reads the stays, the clients, the properties, the payment links and the log, moved up from the payments) |
| ports | `server/src/domains/payments/ports/emails.js`, `server/src/domains/reservations/ports/emails.js` | T | The new named functions of the two lower domains that read the e-mail tables (`listPaymentDeadlineCandidates` leaves the reservations `payments` port) |
| `models/` | the devis domain | - | Publishes no view: `devis_payment_events` and `devis_number_retired` have no outside reader (the boot step `server/src/migrations/steps/baselineSeeds.js` reads the counter table, rule 7); the domain is only enforced |
| `models/` | `server/src/domains/calendar/models/readViews.js` | C | `read_ical_sources` (id, propertyId, url, platformKey, isActive, disabled), `read_platforms` (name, commissionPercent, commissionAccountNumber, hasVatOnCommission, commissionVatRegime) and `read_establishment_closures` (id, propertyId, label, startDate, endDate): only what the plugins read; every core reader of the calendar tables is below it and asks through a port (rule 6); the notes, the dates-taken notices, the other iCal tables and the booking-pace ledger have none (no outside reader) |
| `models/` | `server/src/domains/calendar/models/settingsCalendarReadsModel.js`, `server/src/domains/calendar/models/catalogueCalendarReadsModel.js`, `server/src/domains/calendar/models/pricingCalendarReadsModel.js`, `server/src/domains/calendar/models/stayCalendarReadsModel.js`, `server/src/domains/calendar/models/financeCalendarReadsModel.js`, `server/src/domains/calendar/models/emailCalendarReadsModel.js` | C | What settings, catalogue, pricing, reservations, finance and emails read of the calendar tables, one model per lower domain, behind their ports (rule 6): the platform and closure counts of the settings summary, the catalogue's channel lookups, platform colours, closure ranges and feeds of a property, the pricing's direct channels, the reservations' platform commission, dates-taken notices and last-24-hours list, the finance's closures, booking-pace ledger and iCal label lookup, the reservation row of a notification; and the owner-written SQL fragments of the three-way tourist-tax routing (`weRemitPlatformSql`, `taxOnArrivalPlatformSql`, `platformCollectsSql`) that the pricing and the finance embed in their own queries |
| ports | `server/src/domains/settings/ports/foreignTables.js`, `server/src/domains/catalogue/ports/calendar.js`, `server/src/domains/pricing/ports/calendar.js`, `server/src/domains/reservations/ports/calendar.js`, `server/src/domains/finance/ports/calendar.js`, `server/src/domains/emails/ports/calendar.js` | C/T | The named functions of the six lower domains that read the calendar tables (the pricing and emails ones are new modules, the four others are extended) |
| migrations | `server/src/migrations/steps/touristTaxSnapshotRepair.js` | T | The every-boot tourist-tax stamp catch-up, moved out of the reservations models: a boot step reads the tables, the views not existing yet (rule 7) |
| `models/` | the 140 files of `server/src/domains/*/models/` found in §1 | T | Read views instead of foreign tables (116 files); 41 files hand their upward queries to the upper domain (rule 6) |
| `models/` | `server/src/domains/calendar/models/platformsModel.js` | T | `readPayoutDueDaysIn(database, name)` (rule 13) |
| plugins | the bundled plugins and `server/src/plugins/sdk/`, `server/src/plugins/hostSupport/` | T | Read views instead of core tables (rules 14–16), version bump and changelog per plugin |
| ports | `server/src/domains/*/ports/` | T/C | Named functions for the queries moved up (rule 6), one port per lower → upper pair |
| db | `server/src/db/readViews.js` | C | Persistence's own views, and the drop-and-create of every published view (rule 4) |
| db | `server/src/db/bootstrap.js` | T | Runs the views step after the migrations; wires the new ports and `readPayoutDueDaysIn`; the plugin-settings copy and its resync (`copyAppSettingsToPlugins`, `resyncAfterRollback`) run after the views, which they read |
| migrations | `server/src/migrations/steps/icalPlaceholderClientSplit.js` | C | The every-boot split of the shared iCal placeholder clients, moved out of the calendar model: a boot step reads the tables, the views not existing yet (rule 7) |
| migrations | `server/src/migrations/steps/baselineSeeds.js` | T | The boot push-device cleanup (`pruneIneligiblePushSubscriptions`), moved out of the emails model: a boot step may read any table (rule 7); the boot translation collection passes the option and resource texts it reads from the tables (`TABLE_LOOKUPS`) |
| migrations | `server/src/migrations/steps/builtinPluginsSeed.js` | C | `seedBuiltinPlugins`, moved out of the plugin host's schema file: it runs at boot and reads the property table before the views exist (rule 7) |
| `utils/` | `server/src/domains/emails/utils/translationCollector.js` | T | `collectSources(database, lookups)`: the option and resource texts come from the read views by default, from the tables at boot |
| ports | `server/src/domains/reservations/ports/catalogueProvider.js`, `server/src/domains/reservations/ports/settingsProvider.js` | T | Read the catalogue views (a port outside `models/` is not covered by the check, rewritten all the same) |
| `db` | `server/src/db/readViews.js` | T | `createTempReadViews(db)`: `SELECT *` temp views for a script reading a copy of any age (the diagnostic script) |
| models | `server/src/domains/settings/models/termsAcceptancePresenceModel.js` | C | `hasTermsAcceptanceIn(db, reservationIds)`, the owner's answer to a point check (rule 9a) |
| plugins | `server/src/plugins/hostSupport/pluginsSchema.js` | T | The host's legacy settings copy reads `read_app_settings` |
| plugins | `server/src/plugins/sdk/citedIdCounterFloor.js`, `server/src/plugins/guest-app/migrations.js` | T | The cited-id counter floor accepts a view as a source (`hasTable`), and the guest app names the three `read_reservation_*` line views (reservations PR) |
| tests | `server/src/tests/readViewsFixture.js` | C | `shimReadViews`: `SELECT *` views for minimal hand-built test databases |
| db | `server/src/migrations/` and `server/src/db/dbHygiene.js` | - | Unchanged: they run with no view present (rule 4) |
| scripts | `server/scripts/query-plan-log.cjs` | C | Preload that logs the plan of every prepared statement (rule 9) |
| scripts | `server/scripts/query-plan-compare.cjs` | C | Compares two plan logs: plans keep their table, an unmatched view statement or an empty comparison fails (rule 9) |
| scripts | `server/scripts/create-first-admin.js` | T | Probes this version's migrations on a copy with only the ledger view, comparing schemas without views |
| `models/` | `server/src/domains/settings/models/createFirstAdminModel.js` | T | Reads the ledger through `read_migrations`; its schema listing leaves views out |
| plugins | `server/src/plugins/linen/migrations.js` | T | Reads the ledger through `read_migrations` |
| plugins | `server/src/plugins/sdk/testing.js` | T | `applyPluginSchema` creates the published views after the ledger table |

### 4.2 Tooling and documentation

| File | T/C | Responsibility in this change |
|---|---|---|
| `scripts/architecture/extract.mjs` | T | Records the views a file reads and the views each owner's read-view file publishes, with their columns |
| `scripts/architecture/check.mjs` | T | Rule 11, for every owner of `tableOwners` |
| `scripts/architecture/render.mjs` | T | Rule 12: views in the table panel, with owner, columns and readers |
| `docs/architecture/model.mjs` | T | Maps the new files; `readViewsEnforced` is gone (the check covers every owner of `tableOwners`) |
| `specs/tech/architecture-boundaries.md` | T | Rule 5 rewritten (rule 8), rule 12 lists the read check |
| `docs/agent/architecture-boundaries.md` | T | How to publish a view and when a query moves up |
| `CLAUDE.md` | T | §6.1 boundaries: "reads of another domain go through its read views" |

### 4.3 Client side (`client/src/`)

None.

### 4.4 API contract

Unchanged.

---

## 5. Data model

No table or column changes. New read views `read_<table>`, created at every start (rule 4), never written. No data
impact; nothing to migrate. Changelog: a `changed` fragment (internal), no `migration` note.

## 6. UI / UX

None.

## 7. Test plan

### Server unit tests
- [x] `server/src/tests/read-views-settings.unit.test.js`: the settings views and their columns, no credential in `read_users`, the plans of two joins.
- [x] `server/src/tests/terms-acceptance-presence.unit.test.js`: rule 9a's first owner function and the deletion guard that uses it.
- [x] `server/src/tests/read-views-clients.unit.test.js`: `read_clients` and its columns against the real view, the plan of a stay-to-client join, no foreign reader of the table left.
- [x] `server/src/tests/read-views-catalogue.unit.test.js`: the catalogue views and their columns against the real views, the plan of an option join and of the resource-to-lodging filter, a write read back through the views, the two ports, the boot translation collection reading the tables, no foreign reader of a catalogue table left.
- [x] `server/src/tests/read-views-pricing.unit.test.js`: the two pricing views and their columns, the plan of the stay-line and fall-entry reads through the views, no foreign reader of a pricing table left.
- [x] `server/src/tests/read-views-reservations.unit.test.js`: the reservations views and their columns against the real views, the plan of a stay-to-client join and of the three `NOT EXISTS` kept over a view, a write read back through the views, the four ports (settings, catalogue, pricing, clients), no domain model outside the reservations naming one of its tables left.
- [x] `server/src/tests/read-views-payments.unit.test.js`: the payments views and their columns against the real views, the plan of an installment, tender and link joined to its stay and of the `EXISTS` kept over a view, a write read back through the views, the four ports (settings, clients, pricing, reservations), no model outside the payments naming one of its tables left.
- [x] `server/src/tests/read-views-finance.unit.test.js`: `read_receipt_line_splits` and its columns against the real view, a write read back through it, the four ports (clients, pricing, payments, reservations), no model outside the finance naming one of its tables left.
- [x] `server/src/tests/read-views-emails.unit.test.js`: the emails views and their columns against the real views, the plan of the `NOT EXISTS` kept over the log, a write read back through the views, the two ports (payments, reservations), no model outside the emails domain naming one of its tables left.
- [x] `server/src/tests/read-views-devis.unit.test.js`: the devis publish no view, no model outside the devis domain naming one of its tables left.
- [x] `server/src/tests/read-views-calendar.unit.test.js`: the three calendar views and their columns against the real views, the plan of a feed joined to its stay, a write read back through the views, the six ports (settings, catalogue, pricing, reservations, finance, emails) and the owner's SQL fragments, no model outside the calendar domain naming one of its tables left.
- [x] `server/src/tests/architecture-read-views.unit.test.js`: rule 11 on fixtures — a foreign table in a
  model fails, a lower view passes, an upper view fails, a view with `WHERE` / `JOIN` / `*` fails, an unpublished
  `read_` name fails; `db/` and `migrations/` pass; an owner added to `tableOwners` is covered with no list to extend.
- [x] `server/src/tests/owner-read-views-bootstrap.unit.test.js`: rule 4 — after `bootstrap`, every published view
  exists; a stale `read_x` view is dropped; a second bootstrap is idempotent; each view's plan in a join is flattened
  (no `CO-ROUTINE` / `MATERIALIZE`).
- [x] `server/src/tests/platform-payout-due-days-reader.unit.test.js`: rule 13 — slug match
  (`gites-de-france` ↔ `GitesDeFrance`), own channel, unknown platform, missing table → the default; same answer as
  `getPayoutDueDays`.

### Whole suites and proofs
- [ ] `npm run verify` (full suites + E2E).
- [ ] Plan log master vs branch: every statement whose text differs only by view names has the same plan (rule 9).
- [ ] Lot 7's read-endpoint replay on a copy of the production database: identical JSON (rule 10).

### Manual verification
- [ ] Start the server on a copy of the production database: views created, planning, reservation list, finance
  dashboard and a stay fiche open; on a phone too (no UI change expected).

## 8. Out of scope

- Writes: unchanged (`architecture-boundaries` rule 5 already holds them).
- Merging the projections into richer views (a stay with its client and property): a view stays one table, so the
  plan stays the reader's.
- Any optimisation of a query beyond keeping its plan.

## 9. Open questions

### Resolved

- Q: Reads through the owner's JavaScript model, or SQL views? — **2026-12-16, Adrien:** clean and pure, without
  hurting performance → owner-published read views (flattened, same plan), upward reads behind ports.
- Q: The plugins' SQL reads of core tables: now or later? — **2026-12-16, Adrien:** in this work (rules 14–16).
- Q: One PR or one per owner domain? — **2026-12-16, Adrien:** one PR per owner domain (rule 17, amended by the next answer).
- Q: One pull request per owner, or fewer? — **2026-12-16, Adrien:** as few pull requests as possible — catalogue to calendar ship together (rule 17).
- Q: A correlated `EXISTS` through a view loses the semi-join: accept, always `IN`, or the owner answers? —
  **2026-12-16, Adrien:** the owner answers point checks; list filters go to `IN` only when measured no slower (rule 9a).
