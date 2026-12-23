# Prune the migrations production has run — core, four plugins, and the legacy `app_settings` bridge

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/prune-run-migrations` |
| **Created** | 2026-12-18 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Builds on** | [`migrations-baseline.md`](migrations-baseline.md) §5 (prune once production has run them, release floor), [`../plugins/plugin-removal-resilience.md`](../plugins/plugin-removal-resilience.md) rule 22, [`../plugins/release-versions-from-fragments.md`](../plugins/release-versions-from-fragments.md) |

---

## 1. Context

The only GuestFlow database is production (decision 2026-12-14, `migrations-baseline.md` §5). v4.32.0 is installed
there since 2026-12-18. Three piles of code still exist only to bring an older database up to date:

- **Core boot migrations of v4.31.0 and v4.32.0** — `server/src/migrations/steps/sinceV4300.js` runs five migration
  files and four inline blocks, and `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js` keeps four
  frozen copies of old e-mail texts for them. `schema.sql` already holds their end state.
- **Plugin migrations** — `hourly-resources` (28 entries, 561 lines), `guest-app` (17, 679 lines), `gift-vouchers`
  (18, 415 lines), `domain-privatization` (7, 97 lines). Most add a column or rebuild a table; some reshape data, and
  several write core tables (custom lines, clients, sales, terms acceptances, settings). Every entry was first shipped
  in a tag ≤ v4.32.0 (inventory §3.3).
- **The bridge to the legacy `app_settings` columns** — 56 columns the plugins copied into `plugin_settings` at
  v3.5–v4.0, the core copy and its rollback resync (`legacy_settings_seen`), five plugin copy migrations, the erasures
  that put the columns back, and an SDK entry for them.

Measured on `b3b5b9743`.

## 2. Goal

Delete the code whose only job was to migrate a database production already migrated, without changing what any
database (production, a fresh install, a plugin erased then reinstalled) ends up holding. Each deletion keeps a
guard so that a database older than what was pruned refuses to boot instead of booting half-migrated.

## 3. Functional rules

### 3.1 Evidence that production has run a migration

1. **A migration is pruned only with three proofs**: (a) the first tag that shipped it (`git tag --contains <sha of the
   commit that added its name>`, the oldest `v4.*`) is ≤ the core version installed in production; (b) for a plugin
   migration, the version of that plugin in that tag is ≤ the version in production's `plugins` table; (c) its name is
   in production's `migrations` ledger (core: the bare name; plugin: `plugin:<id>:<name>`). A migration that records no
   name (an idempotent check-and-fix) is proved by (a) alone. The three are read before implementation (§3.6) and
   written in the PR body.
   > **Sans test** — the proof of a pruning (tag, plugin version, ledger) is gathered by hand before the change; its result is the fixture and the ledger checks of rules 2, 7 and 21.
2. **Ledger names stay.** Nothing deletes a ledger row. Core names are read only by `isRecorded(name)` for a migration
   still in the code, by the release floor (set membership) and by `readSchemaFloor` (prefix `schema_floor:`); a plugin
   name `plugin:<id>:<name>` is looked up only for the names of the plugin's current list, and an erasure removes it
   with the rest (`forgetPrefix`). An orphan name is therefore never read except as a floor member.
3. **A pruned name is never reused** for a new migration: a recorded orphan would silently skip it.

### 3.2 Core (lot A)

4. Every block of `sinceV4300.js` first shipped in v4.31.0 or v4.32.0 is deleted with its file and its tests
   (inventory §3.3). `quoteChoicesLinkPlacementMigration` (merged after v4.32.0, #1375) stays, with
   `QUOTE_CHOICES_PREVIOUS`.
   > **Sans test** — a deletion: what is checked is that the blocks are gone, which the production-database boot of rules 7-8 shows by running no migration of them.
5. The step file is renamed once to `server/src/migrations/steps/sinceInstalledRelease.js` so the next prune
   changes its content, not its name; `server/src/db/bootstrap.js` lists it.
   > **Sans test** — a file rename; nothing observable beyond the step list the bootstrap test reads.
6. `QUOTE_SCHEDULE_OLD`, `QUOTE_SCHEDULE_PREVIOUS`, `SITE_QUOTE_OLD_CHOICES` and `PRE_TRANSFER_BODIES` leave the
   registry; their only readers are the pruned migrations and their tests. `QUOTE_SCHEDULE_NEW` stays (current copy).
   > **Sans test** — four exports deleted from the registry; the tests that used them were deleted with them.
7. **The release floor moves to v4.32.0.** `server/src/db/releaseFloor.js` holds `RELEASE_FLOOR_VERSION = '4.32.0'`
   and `RELEASE_FLOOR_MIGRATIONS` = the 77 current names + `quote_transfer_blocks_v1` + `emails_without_wifi_v1`
   (79), the names a v4.32.0 database holds. A fresh database records them at birth, as today. The refusal reads
   « Database older than v4.32.0: install v4.32.0 first, then this version. Missing migrations: … ».
8. No schema floor is raised by lot A: it changes no schema, so a rollback to v4.32.0 still boots.

**Edge case — v4.31.x is indistinguishable from v4.32.0 by its ledger**: v4.32.0 added no ledger name
(`paymentDueUntilWordingMigration` records none). A v4.31.x database would pass the floor and miss only that rewrite
of stored e-mail wording (no schema). Accepted: one instance, proved on v4.32.0 by §3.6.

### 3.3 Inventory

Verdicts: **P** prune (code and tests go, ledger row stays) · **F** fold (the column, table, index or CHECK moves
into the plugin's first `CREATE`; the entry goes) · **K** keep · **S** seed kept (its fresh-install effect moves into
the first migration). Tag = first `v4.*` tag containing the commit that introduced the name.

**Core**

| Item | File:line | First tag | Verdict |
|---|---|---|---|
| `reservations.quoteOfferSnapshot` ALTER | `sinceV4300.js:28-30` | v4.31.0 | P — in `schema.sql` |
| `clients.qontoClientId` ALTER | `sinceV4300.js:31-33` | v4.31.0 | P — in `schema.sql` |
| `options.moment*` ALTERs | `sinceV4300.js:34-39` | v4.31.0 | P — in `schema.sql` |
| `runQuoteInstallmentsSwitchMigration` | `sinceV4300.js:40`, `quoteInstallmentsSwitchMigration.js` | v4.31.0 | P — no ledger name |
| `runDirectPaymentMigration` | `sinceV4300.js:41`, `directPaymentMigration.js` | v4.31.0 | P — no ledger name |
| `runDevisPaymentsMigration` | `sinceV4300.js:42`, `devisPaymentsMigration.js` | v4.31.0 | P — no ledger name |
| `quote_transfer_blocks_v1` | `sinceV4300.js:44-52`, `migrateTransferBlocks.js` | v4.31.0 | P — name joins the floor |
| `emails_without_wifi_v1` | `sinceV4300.js:23-25, 54-63` | v4.31.0 | P — name joins the floor |
| `runPaymentDueUntilWordingMigration` | `sinceV4300.js:65-66`, `paymentDueUntilWordingMigration.js` | v4.32.0 | P — no ledger name |
| `runQuoteChoicesLinkPlacementMigration` | `sinceV4300.js:68` | unreleased | K — not yet in production |
| `QUOTE_SCHEDULE_OLD` / `_PREVIOUS` | registry `:602`, `:613` | v4.31.0 / v4.32.0 | P |
| `SITE_QUOTE_OLD_CHOICES`, `PRE_TRANSFER_BODIES` | registry `:1301`, `:1305` | v4.31.0 | P |
| `baselineSeeds`, `builtinPluginsSeed`, `everyBootRepairs` (+ iCal split, tourist-tax repair) | `server/src/migrations/steps/` | — | K — seeds and every-boot repairs (`migrations-baseline.md` §5) |

**`hourly-resources`** (`server/src/plugins/hourly-resources/migrations.js`, production must hold ≥ 1.44.0)

| Name | Line | Tag | Verdict |
|---|---|---|---|
| `tables_v1` | 528 | v4.0.0 | K — becomes the complete `CREATE` of `resource_bookings` and runs the `CREATE_SQL` of the four sibling tables |
| `tag_evening_supplements_v1` | 529 | v4.0.0 | P — tags core custom lines written before phase 3c |
| `resource_bookings_v2` | 530 | v4.0.0 | F (22 columns) + P (`paidAt` backfill) |
| `resource_bookings_v3` | 531 | v4.0.0 | F + P (VAT freeze; the `rateOf` parameter of `migrationsFor` goes) |
| `resource_bookings_v4`, `_v5`, `_v6` | 532-534 | v4.0.0, v4.2.0 | F |
| `resource_bookings_counter_floor_v7` | 535 | v4.2.0 | **K** — runs at every reinstall after an erasure (`plugin-removal-resilience.md` rule 22) |
| `resource_booking_holds_v8`, `resource_visit_line_marks_v9` | 536-537 | v4.2.0 | F (tables) |
| `next_hour_rates_v10` | 538 | v4.3.0 | P — its columns are core `resources` columns already in `schema.sql`; an erasure resets the percent table |
| `resource_bookings_people_v11`, `resource_session_orders_v12` | 539-540 | v4.5.0 | F |
| `explicit_hourly_rates_v13` | 541 | v4.8.0 | P — its body moves to the price gate (rule 13) |
| `resource_bookings_engine_rated_v14` | 542 | v4.8.0 | F |
| `_ignition_done_v15`, `_people_locked_v16` | 543-544 | v4.10.0 | F |
| `resource_session_orders_language_v17` | 545 | v4.12.0 | F (column with CHECK) |
| `resource_bookings_fiche_pricing_v18` | 546 | v4.13.0 | F |
| `resource_bookings_buckets_v19` | 547 | v4.13.0 | F + P (old single freeze moved to the Séance bucket) |
| `hourly_weekend_window_v20` | 548 | v4.20.0 | F (bookings, orders) + P (legacy window fill; the `resources` column is in `schema.sql`) |
| `resource_bookings_auto_invoice_v21` | 549 | v4.20.0 | F |
| `resource_bookings_client_record_v22` | 550 | v4.25.0 | P — visitors to client records (writes core clients and sales) |
| `resource_bookings_invitation_sent_v23` | 551 | v4.25.0 | F + P (copied from the e-mail log) |
| `hourly_resource_push_log_v24` | 552 | v4.27.0 | F (table) |
| `resource_session_orders_promo_v25` | 553 | v4.29.0 | F |
| `resource_bookings_invoice_mailed_v26` | 554 | v4.31.0 | F + P (copied from the e-mail log, `needs-address` → `pending`) |
| `resource_session_orders_billing_v27` | 555 | v4.32.0 | F — newest: the guard checks `resource_session_orders.billing` |

**`guest-app`** (`server/src/plugins/guest-app/migrations.js`, production must hold ≥ 1.26.0)

| Name | Line | Tag | Verdict |
|---|---|---|---|
| `guest_app_tables_v1` | 658 | v4.0.0 | K — `TABLES_SQL` gets every table below in its final shape (`guest_orders`, `guest_sessions`, `guest_home_blocks` as rebuilt) |
| `guest_home_blocks_v1`, `guest_home_blocks_grid_v1` | 659, 661 | v4.2.0 | F (the grid rebuild becomes the `CREATE`) |
| `guest_note_payments_v1` | 660 | v4.16.0 | F |
| `guest_app_orders_collect_at_v2`, `_status_v3`, `_items_offered_in_place_v4` | 662-664 | v4.2.0 | F (status rebuild → CHECK with `cancelled`) |
| `guest_orders_counter_floor_v5` | 665 | v4.2.0 | **K** — rule 22, as hourly v7 |
| `guest_app_places_v6` | 666 | v4.6.0 | F |
| `guest_app_demo_mode_v7` | 667 | v4.8.0 | F (demo links table, sessions rebuild) |
| `guest_arrival_times_v8`, `guest_arrival_saves_v9` | 668-669 | v4.14.0 | F |
| `guest_bath_session_v10`, `guest_demo_bath_v11` | 670-671 | v4.21.0 | F (two tables, sessions and orders rebuilds, one column) |
| `guest_app_subject_values_v12` | 672 | v4.23.0 | F (table) + P (`copyLegacyValues`) |
| `establishment_shared_facts_v1` | 673 | v4.24.0 | P — one-shot copy into the core settings |
| `guest_arrival_signals_v2` | 674 | v4.28.0 | F — newest: the guard checks the table `guest_arrival_signals` |

**`gift-vouchers`** (`server/src/plugins/gift-vouchers/migrations.js`, production must hold ≥ 1.29.0)

| Name | Line | Tag | Verdict |
|---|---|---|---|
| `gift_vouchers_tables_v1` | 395 | v4.2.0 | K — complete `CREATE` of every table and the two movement triggers |
| `gift_vouchers_vat_v1` | 396 | v4.2.0 | F |
| `gift_voucher_campaigns_v1` | 397 | v4.2.0 | F + **S** (a fresh install gets the draft lodging campaign « sejour » at the defaults — kept) + P (settings → campaign, `campaignId` backfill) |
| `gift_voucher_visuals_v1` | 398 | v4.2.0 | F + P (order terms → core `terms_acceptances`) |
| `gift_voucher_uses_v1`, `_uses_people_v2`, `_uses_ref_v3` | 399-401 | v4.2.0, v4.5.0 | F (with the unique `ref` index) |
| `gift_voucher_recipient_names_v4` | 402 | v4.6.0 | F + P |
| `gift_voucher_week_weekend_v5` | 403 | v4.8.0 | F + P (validity rounded to the short list) |
| `gift_voucher_uses_language_v6`, `gift_vouchers_mail_gave_up_v7` | 404-405 | v4.12.0 | F (+ P: old receipts closed) |
| `gift_vouchers_deleted_v1` | 406 | v4.13.0 | F |
| `gift_vouchers_weekend_window_v8` | 407 | v4.20.0 | P — contents JSON filled with the legacy window |
| `gift_vouchers_invoice_v9` | 408 | v4.20.0 | F |
| `gift_voucher_uses_names_v10`, `gift_vouchers_promo_v11` | 409-410 | v4.25.0, v4.29.0 | F |
| `gift_vouchers_billing_address_v12` | 411 | v4.31.0 | F + P |
| `gift_voucher_uses_billing_v13` | 412 | v4.32.0 | F — newest: the guard checks `gift_voucher_uses.billing` |

**`domain-privatization`** (`server/src/plugins/domain-privatization/migrations.js`, production must hold ≥ 1.6.12)

| Name | Line | Tag | Verdict |
|---|---|---|---|
| `tables_v1` | 6 | v4.10.0 | K — complete `CREATE` |
| `mode_v1`, `baby_beds_v1`, `linen_beds_v1`, `party_by_hand_v1`, `extra_guest_surcharge_offered_v1` | 50-79 | v4.10.1 → v4.23.0 | F (plain ALTERs) |
| `declared_row_v1` | 86 | v4.25.0 | F — newest: the guard checks `privatization_properties.touristTaxDeclaredRow` |

**Legacy settings bridge** (lot C; every name is in the v4.30.0 floor or recorded since v4.0.0)

| Item | File:line | Verdict |
|---|---|---|
| `copyAppSettingsToPlugins` (`plugin_settings_from_app_settings_v1`), `resyncAfterRollback`, `legacy_settings_seen`, `SETTINGS_COPY` | `server/src/plugins/hostSupport/pluginsSchema.js:8-22, 99-161`; called `server/src/db/bootstrap.js:80-83` | P — a rollback to < v3.5 is refused by the schema floor (≥ 4.2.0) |
| `settings_from_app_settings_v1` of online-payment, accounting-export, neat, linen, website-booking | `online-payment/migrations.js:16-31`, `accounting-export/migrations.js:13-28` (+ `index.js:60`), `neat/migrations.js:57-71`, `linen/migrations.js:17, 55-70`, `website-booking/migrations.js:18-28` (+ `index.js:34`) | P |
| Erasures that put the columns back | `online-payment/index.js:111`, `website-booking/index.js:149`, `accounting-export/index.js:166` (through the SDK), `neat/migrations.js:73-83` (raw `UPDATE app_settings`) | P (lot C1) |
| `sdk.core.settings.resetLegacyColumns` | `server/src/plugins/sdk/coreServices.js:299`, `server/src/domains/settings/models/settingsLegacyColumnsModel.js` | K until an SDK major (lot C2) |
| 56 legacy columns of `app_settings` + table `legacy_settings_seen` | `server/src/schema.sql`, `server/src/domains/settings/models/readViews.js` | dropped by a boot step (rules 15-17) |

### 3.4 Plugin folds (lot B)

9. Per plugin, the first migration's `up` creates every table in its end state (columns, CHECKs, indexes, triggers);
   the F and P entries leave the list; the K entries stay in place; a new last entry `release_floor_v4_32_0` is added.
10. **The guard `release_floor_v4_32_0`** checks the effect of the plugin's newest pruned migration (the column or table
    named in the inventory). Migrations run in order, each in its own transaction, so a database holding the newest one
    holds all earlier ones. Present → recorded, nothing else. Missing → it throws « <plugin> : base antérieure à
    <plugin> <version> (<colonne manquante>) — installer d'abord GuestFlow v4.32.0 ». The host rolls the transaction
    back and the plugin stays off with that message (`server/src/plugins/loader.js`, rule 4 of phase 1). The guard
    reads only the plugin's own tables (`PRAGMA table_info`), no core table and no ledger. A migration added after the
    floor comes after the guard (a database below the floor is refused before it runs); production then runs the guard
    and those migrations only.
11. **What a fresh install or a reinstall after an erasure holds does not change**: same schema (rule 21) and same rows
    — gift-vouchers' draft lodging campaign « sejour » at the defaults, the id counters raised above what the core still
    cites.
12. Exports used only by the pruned code or its tests leave each `migrations.js`; `hourly-resources/index.js` passes
    `MIGRATIONS` (no `rateOf`). The test fixtures that build tables by calling `bookingsV2`, `bookingsV5`… call
    `createTables` instead.
   > **Sans test** — exports deleted with the code they served; a require of a missing export fails every suite that loaded it.
13. `explicitHourlyRates` moves to `scripts/price-gate/legacyBackfills/hourlyExplicitRates.js`, the pattern of
    the other legacy backfills, and `scripts/price-gate/recompute.js:94` requires it there: the gate's fixture is older
    than v4.8.0 and must keep replaying that move on the loaded rows. Nothing else in the price gate changes.
   > **Sans test** — a move of the one-off backfill; the price-gate suites (price-gate*.unit.test.js) stay green.
14. Rules of other specs whose only subject is a pruned migration are retired (`specs/README.md` format, citing this
    spec); the rules of current behaviour they sit next to stay.
   > **Sans test** — the retirement of rules of other specs follows the format of specs/README.md; the spec-coverage gate checks it.

### 3.5 Legacy settings bridge (lot C)

15. **C1, no SDK change**: the core copy, the resync, `legacy_settings_seen`, the five plugin copy migrations, the
    erasures' resets (neat's raw `UPDATE` included) and the linen marker write are deleted; a boot step drops the 56
    columns and the table on a database that still has them, in one transaction, after the read views are dropped
    (`bootstrap` already drops them first), and records `legacy_settings_columns_dropped_v1`.
16. That step **raises the schema floor** to the running core version in the same transaction (self-update rule 57):
    an older release's `read_app_settings` view names the dropped columns and could not boot.
16bis. **The drop waits for the update helper's verdict** (self-update rules 31, 39, 57; added 2026-12-18). A boot the
    helper may still roll back (`thisReleaseAwaitsVerification`) leaves the columns and the floor alone, so the previous
    release still boots on the database; the live process runs the drop, and raises the floor, as soon as the verdict is
    in (`dropWhenVerified`, checked every 3 s from `server/src/index.js`). A fresh install or a development tree has no
    update in flight and nothing to drop.
17. Before dropping, the step checks that every non-empty legacy column has its key in `plugin_settings`, or that its
    plugin's copy is in the ledger (the key was then erased since, e.g. a disconnected Google account); a column
    holding a value with no copy aborts the step (nothing dropped, error logged, boot goes on) rather than lose it.
18. Each plugin's own default equals the value its erasure used to write back (website-booking
    `requireTermsAcceptance` `'1'`, neat `staging`, accounting-export `DEFAULTS`, online-payment empty): a fresh
    install without the copy reads the same settings.
19. **C2, SDK major**: `sdk.core.settings.resetLegacyColumns` and `settingsLegacyColumnsModel.js` go with the next SDK
    major. Until then the entry is harmless: it already skips a column the table lacks, so after C1 it writes nothing.
   > **Sans test** — the SDK major is a later lot (C2); nothing changes here.

**Why C2 waits.** `server/src/plugins/sdk/version.js`: removing an entry point of `ctx` / `guestflow/sdk` is a MAJOR.
`versions.d/sdk--removed--…` makes `apply-version-fragments.mjs --plan` stop the release for Adrien's decision; the
SDK goes 2.x → 3.0.0, and every one of the 21 plugins is re-versioned (a patch at least) with `"sdk": "^3.0.0"`,
because a package built against `^2` is refused at boot and stays installed but unloaded (phase 4 rules 12, 14). For
23 lines that is a whole-catalogue republish: it should ride on an SDK major taken for another reason.

### 3.6 Preconditions — read-only, before any line of code

20. The implementing session collects, with Adrien's go and read-only (`sqlite3 -readonly`, no row values):
    1. the installed core version (`pm2 describe guestflow` or the last `~/guestflow/logs/update-<version>-<ts>.log`)
       — must be 4.32.0;
    2. `SELECT id, version, source, enabled FROM plugins ORDER BY id` — hourly-resources ≥ 1.44.0, gift-vouchers ≥
       1.29.0, guest-app ≥ 1.26.0, domain-privatization ≥ 1.6.12 when installed;
    3. `SELECT name FROM migrations ORDER BY name` — every core name of rule 7, every `plugin:<id>:<name>` of the B
       inventory for each installed plugin, and for C `plugin_settings_from_app_settings_v1`,
       `plugin:<id>:settings_from_app_settings_v1` of the five plugins, `plugin_settings_copied_from_app_settings:linen`;
    4. for each B plugin with no `plugins` row: `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN
       (<its tables>)` — tables left by a removal without erasure would be refused by the guard at a reinstall: report
       them before deciding;
    5. the schema dump `SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'` plus the
       ledger names, committed as `server/src/tests/fixtures/production-schema-v4.32.0.json` — structure and
       names only, never a row;
    6. for C only: the names (never the values) of the non-empty legacy columns
       (`SELECT 'qontoAccessTokenEncrypted' FROM app_settings WHERE COALESCE(qontoAccessTokenEncrypted, '') <> '' UNION …`),
       `SELECT plugin_id, key FROM plugin_settings` (keys only), and `SELECT name, sql FROM sqlite_master WHERE sql LIKE
       '%app_settings%' AND type IN ('trigger', 'index')`.
    Any gap stops the lot and is reported; nothing is worked around.
   > **Sans test** — the collection of the production facts, done once and read-only by the implementing session.

### 3.7 Delivery

21. **Fold guard**: for each B plugin, a fresh install (new code) and a database built from the production fixture
    (its schema and ledger) end with the same plugin schema, compared on `PRAGMA table_xinfo` keyed by column name
    (type, not null, default, primary key), `index_list` + `index_xinfo` (unique, partial, columns), `foreign_key_list`,
    the CHECK clauses of each table's `sql` and the triggers' `sql` (whitespace and identifier quotes normalised).
    Column order is not compared: production's comes from ALTERs; the PR shows by grep that no code inserts without a
    column list into these tables.
22. Lots ship in order and each alone: **A** (core), **B** (one commit per plugin), **C1**, then **C2** with the next
    SDK major. No lot changes behaviour.
   > **Sans test** — the order of the lots and of the commits is a delivery rule, not a behaviour.

---

## 4. Architecture

No client change, no API change. `docs/architecture/model.mjs` is updated for every file deleted, renamed or created
(`specs/tech/architecture-docs-site.md` rule 14).

### 4.1 Server side (`server/src/`)

| Lot | Layer | File | T/C/D | Responsibility in this change |
|---|---|---|---|---|
| A | `migrations` | ~~`server/src/migrations/quoteInstallmentsSwitchMigration.js`~~, ~~`server/src/migrations/directPaymentMigration.js`~~, ~~`server/src/migrations/devisPaymentsMigration.js`~~, ~~`server/src/migrations/migrateTransferBlocks.js`~~, ~~`server/src/migrations/paymentDueUntilWordingMigration.js`~~ | D | Pruned (rule 4) |
| A | `migrations` | ~~`server/src/migrations/steps/sinceV4300.js`~~ → `server/src/migrations/steps/sinceInstalledRelease.js` | D/C | Only the unreleased link-placement step remains (rule 5) |
| A | `migrations` | `server/src/migrations/quoteChoicesLinkPlacementMigration.js` | — | Kept |
| A | `db` | `server/src/db/bootstrap.js` | T | Lists the renamed step, floor message at v4.32.0 |
| A | `db` | `server/src/db/releaseFloor.js` | T | `RELEASE_FLOOR_VERSION`, 79 names (rule 7) |
| A | `utils` | `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js` | T | Four frozen old texts out (rule 6) |
| B | plugin | `server/src/plugins/hourly-resources/migrations.js`, `server/src/plugins/hourly-resources/index.js` | T | Complete `tables_v1`, counter floor kept, guard, `MIGRATIONS` without `rateOf` |
| B | plugin | `server/src/plugins/guest-app/migrations.js` | T | Complete `TABLES_SQL`, counter floor kept, guard |
| B | plugin | `server/src/plugins/gift-vouchers/migrations.js` | T | Complete `CREATE`, lodging campaign seed kept, guard |
| B | plugin | `server/src/plugins/domain-privatization/migrations.js` | T | Complete `CREATE`, guard |
| B | scripts | `scripts/price-gate/legacyBackfills/hourlyExplicitRates.js`, `scripts/price-gate/recompute.js` | C/T | Rule 13 |
| C1 | plugin host | `server/src/plugins/hostSupport/pluginsSchema.js`, `server/src/db/bootstrap.js` | T | Copy, resync, `legacy_settings_seen` out |
| C1 | plugin | ~~`server/src/plugins/online-payment/migrations.js`~~, ~~`server/src/plugins/accounting-export/migrations.js`~~, ~~`server/src/plugins/website-booking/migrations.js`~~ | D | Whole files: only the copy and the reset lived there |
| C1 | plugin | `server/src/plugins/online-payment/index.js`, `server/src/plugins/accounting-export/index.js`, `server/src/plugins/website-booking/index.js`, `server/src/plugins/neat/index.js`, `server/src/plugins/neat/migrations.js`, `server/src/plugins/linen/migrations.js` | T | Copy migration entries and erasure resets out |
| C1 | `migrations` | `server/src/migrations/dropLegacySettingsColumns.js` | C | Rules 15-17, called from the step file |
| C1 | `database` | `server/src/schema.sql`, `server/src/domains/settings/models/readViews.js` | T | 56 columns and `legacy_settings_seen` out of the schema and the view |
| C2 | SDK | `server/src/plugins/sdk/coreServices.js`, ~~`server/src/domains/settings/models/settingsLegacyColumnsModel.js`~~ | T/D | The SDK entry (major) |

**Specs updated in the same PR**: `specs/tech/migrations-baseline.md` §5 and §7 (floor v4.32.0, step name), `specs/tech/architecture-boundaries.md` rule 8 if it names the step, and the rules retired under rule 14 (lot B: e.g. `outside-booking-client-record` 14, 14b, 22, 23, `hourly-weekend-window` 10, `gift-voucher-campaigns` 3, 37, `guest-app-establishment-contacts-and-directions` 16-17, 20, `guest-app-studio-subject-interface` 24-25; lot C: `plugins-phase-1-sdk` 25, `plugins-phase-2-hosts` 19, 25, 27-28, `plugins-phase-3a-online-payment` 13, 16, and the neat and linen copy rules).

### 4.2 Client side (`client/src/`)

None.

| Category | Components | Notes |
|---|---|---|
| Consumed / Created / Specific | — | No UI |

### 4.3 API contract

Unchanged.

---

## 5. Data model

- **A, B**: no schema change. Every pruned `ALTER` is already in `schema.sql` (core) or folded into the plugin's first
  `CREATE`; rule 21 and the core bootstrap test prove the end schema identical. No row is written.
- **C1**: `app_settings` loses 56 columns and `legacy_settings_seen` is dropped, on a database that still has them
  (`ALTER TABLE … DROP COLUMN`, SQLite ≥ 3.35 bundled by better-sqlite3), in one transaction with the schema floor
  raise. **Data impact**: the values dropped are copies already in `plugin_settings` (rule 17 checks it before
  dropping). `CHANGELOG` `Migration` note.

## 6. UI / UX

None. The only visible effect is the refusal message of an older database (rules 7, 10), which no production database
will meet.

## 7. Test plan

Counts measured from the test titles on `b3b5b9743`; the PR body states the exact ones.

### Lot A
- [x] `server/src/tests/architecture-boundaries-bootstrap.unit.test.js` (11 tests) — on `release-v4.32.0-schema.json`
      (planned, fresh database of the tag) and the regenerated golden dump: a fresh database equals v4.32.0's schema; a
      v4.32.0 database runs no pruned step; one missing floor name is refused with the v4.32.0 message — rules 7, 8.
      `bootstrap-schema-v4.30.0.json` and `release-v4.30.0-schema.json` are replaced.
- [x] Production fixture: the core tables of `production-schema-v4.32.0.json` equal a fresh database's — rule 7.
- [x] Deleted (14): `transfer-blocks-migration.unit.test.js` (4); in `payment-due-until-wording` 3, `settings-direct-payment`
      3, `quote-installments-switch` 1, `quote-installment-deposit-link` 1, `emails-without-wifi` 1,
      `option-moment-pricing-sales` 1. The kept link-placement step stays covered by
      `devis-send-by-email.link-placement.unit.test.js`.
- [x] `architecture-docs-mapping.unit.test.js` — paths updated.

### Lot B
- [x] Added `server/src/tests/plugin-schema-folds.unit.test.js`, 4 plugins × 4 = 16 tests: fresh install ≡
      production fixture (rule 21); the production fixture boots with only `release_floor_v4_32_0` running; the fixture
      without the newest pruned effect leaves the plugin off with the message (rule 10); no current migration name is a
      pruned one (rule 3).
- [x] Kept and adapted: gift-vouchers « a plugin never set up starts the campaign as a draft » and « a new database
      gets the campaign too »; both counter-floor suites — rule 11.
- [x] Deleted, about 64: hourly-resources ≈ 20 (`hourly-lodging-priced-as-master` and `hourly-migration-planning-scope`
      whole; visitor-migration cases of the client-record suites; `nextHourRates`, `explicitHourlyRates`, weekend-window
      v20, buckets, invitation, tagging cases); guest-app ≈ 33 (`establishment-shared-facts.migration`,
      `guest-orders-rebuild`, `guest-home-grid-migration`, `guest-app-orders-migrations`,
      `studio-subject-values-migration` whole, demo-mode rebuild case); gift-vouchers ≈ 10
      (`gift-voucher-validity-migration` whole, 4 campaign-migration cases, order terms 2, mail gave up, recipient names,
      vouchers weekend window); domain-privatization 1.
- [x] `server/src/tests/price-gate*.unit.test.js` stay green with the moved backfill — rule 13.

### Lot C
- [x] Added `server/src/tests/drop-legacy-settings-columns.unit.test.js`, 6 tests: columns and table dropped
      once, floor raised; a value without its copy stops the drop; a column holding its default is no data; a second boot
      does nothing; the production boot runs the drop and a fresh install has none of the columns (rule 18: each plugin's
      own default is covered by its own suite).
- [x] Deleted ≈ 5 (C1): the copy and resync cases of `plugins-phase-1-sdk.unit.test.js`, the copy cases of the three
      `core-writes-through-sdk` suites; the linen marker assertion goes. C2: the accounting-export reset case.

### Whole suites
- [x] `npm run verify` through `verify-lock.sh` per lot; lot B and C also `npm run removal:all` (plugin removal
      matrix), since they change install and erasure paths.

### Fragments
- A: `changelog.d/migration--prune-run-migrations-core.md` (a database older than v4.32.0 is refused).
- B: `changelog.d/changed--prune-run-migrations-plugins.md`; `versions.d/<id>--changed--prune-run-migrations.md` for
  `hourly-resources`, `guest-app`, `gift-vouchers`, `domain-privatization` (« Migrations des versions passées
  retirées ; une base antérieure est refusée. »). No `sdk--` fragment (no SDK file touched).
- C1: `changelog.d/migration--drop-legacy-settings-columns.md`; `versions.d/<id>--changed--…` for `online-payment`,
  `accounting-export`, `neat`, `linen`, `website-booking`. C2: `versions.d/sdk--removed--legacy-settings-reset.md`.
- Every merge appends its post-install check (« boot log shows no refusal, plugins live ») to `release-a-venir.md`.

## 8. Out of scope

- `scripts/price-gate/legacyBackfills/` as it stands (only the new `hourlyExplicitRates.js` is added).
- The schema probes in models (`hasColumn` / `PRAGMA` checks at runtime): another spec.
- Any behaviour change, and the unread guest-app legacy columns (`guest_app_lodgings` Studio values, « à supprimer à la
  release suivante »): they stay in the folded `CREATE` because production has them.
- The other plugins' migrations (linen, neat, website-booking request tables, stay-invoices, promo-codes) beyond the
  settings copies of lot C; the `plugins` host table's `ensurePackageColumns`.
- The `server/src/index.js` one-shots (`migrateEncryption` since V02.00.00, `normalizeLegacyChannels` since v4.25.0,
  `moveLegacyDocumentsToPrivate`) — see Q5.

## 9. Open questions

None open.

### Resolved (2026-12-18, owner)

- Scope approved: lots A, B and C1. C2 (removing `sdk.core.settings.resetLegacyColumns`) waits for the next SDK major taken for another reason (Q2).
- Q1 → each pruned plugin carries its own `release_floor_v4_32_0` schema-check migration that leaves the plugin off on an older database.
- Q3 → the fold guard's reference is the read-only dump of production's schema and ledger.
- Q4 → lot B is one branch, one commit per plugin (the lead ships everything in a single pull request).
- Q5 → the `index.js` one-shots (`migrateEncryption`, `normalizeLegacyChannels`, `moveLegacyDocumentsToPrivate`) are a later pass.
