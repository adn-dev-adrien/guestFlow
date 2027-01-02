# Platform-commission accounting + no-deposit-on-platform

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-accounting-export`: rules 3, 4, 10-17, 17b, 18-21, 23 |
| **Branch** | `feature/accounting-platform-commission-and-no-deposit` _(user-managed)_ |
| **Created** | 2026-06-04 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

> **Reviewed 2026-11-26 (rule-by-rule money audit).** Rules 3, 4, 11-13, 17, 17b, 19, 21 and 25 amended to the current model: settings live in `plugin_settings`, the commission is operator-entered per échéance (no `clientGrossAmount − finalPrice`), pro-rata is per destination, accounts are 3 to 12 digits, the commission VAT rate is edited on the Plan comptable page. Rule 7 reported (UNVERIFIABLE).

> **Reviewed 2026-11-26 (spec reorganization).** « No deposit on platform reservations » (rules 5-10) now holds only for platforms whose `platformTakesDeposit` is off (the default), per `specs/platforms/platform-deposit-toggle.md`; the commission lines, the per-platform accounts page and the `6226xx` config are as specified (`server/src/plugins/accounting-export/platformAccountsModel.js`).

---

## 1. Context

Adrien's accountant reviewed the current Comptabilité CSV
(`accountant-accounting-export.md`, Implemented PR 1+2+3, 2026-05-29 → 2026-06-01)
and pushed back on two structural points by email on 2026-06-04:

### 1.1 Commission must be a real journal line, not a trailing info column

Today the export reconnaît le CA sur le **net** that the owner receives
(`finalPrice`), with the platform's commission shown only as an information column
(`Commission`) in the CSV — not as a debited charge account. Result: the
turnover declared on the 70xxx accounts is the **net** the owner banks, not the
**brut** the customer paid. The CA is under-stated and the platform commission
(an actual operating expense) is unrecorded as such.

Verbatim example the accountant gave for a Gîtes de France booking:

> Vous avez reçu de Gîtes de France 626 € : le client a payé 687 € (soit 624,55 € HT)
> et en face on a une commission de 61 € (soit 50,83 € HT).
>
> Du coup l'écriture aurait donné :
> ```
> CCLIENT     626
> 706000           624,55
> 445711            62,45
> 622605       50,83
> 445660       10,17
> ```

So the balanced entry must:
- Recognise the **gross** (687 €) as turnover at 706000 + 445711.
- Debit the commission expense (50.83 € HT) on a platform-specific charge account
  (`6226xx`).
- Debit the deductible VAT on commission (10.17 €) on `44566000` — when the
  platform charges VAT.
- Keep the CCLIENT debit at the **net** amount the owner actually banks (626 €).

Per-platform commission account map provided by the accountant:

```
62260300  FRAIS AIRBNB
62260400  FRAIS ABRITEL
62260500  FRAIS GITE DE FRANCE   (avec TVA déductible 20 % sur 44566000)
62260600  FRAIS STRIPE           (avec TVA déductible 20 % si GREENGO, sinon non)
44566000  TVA déductible sur commission
```

The map is **not exhaustive** — Adrien wants it **configurable per iCal source**
(plus a Settings "generic platform" fallback) rather than hard-coded.

### 1.2 No deposit on platform reservations

Per Adrien's clarification on 2026-06-04: every platform booking is paid as a
**single bank transfer** (= the platform forwards the full amount after the stay,
minus its commission). There is no deposit/balance split on the platform side.
Operators today still enter both `depositAmount` + `balanceAmount` on the
reservation form for platform bookings — that produces phantom acompte entries
in the CSV that don't match the bank's single line, and a confusing
"pro-rata-commission-across-two-entries" footprint.

The complement (`complementAmount` — extras the host adds after the stay starts)
**stays available** on platform reservations: it represents money the host
collects **directly** from the guest at check-in, **outside the platform**, so
it carries **no commission**.

### 1.3 What this spec does NOT touch

- The dual-VAT model (10 % accommodation + 20 % standard) and the 70/44571
  account mapping — unchanged.
- The per-platform tourist-tax-collection flag (`ical_sources.collectsTouristTax`)
  and the 46710000 pass-through — unchanged.
- The accountant role gating, the existing Comptabilité page UX + the open
  Pièce-numbering question from the original spec — unchanged. The new
  "Plan comptable" page widens the accountant's allow-list by
  one route pair only.
- The 3-bucket accounting model (deposit / balance / complement) — kept; the
  platform constraint just forces `depositAmount = 0` on platform reservations,
  it does not remove the bucket from the schema.

## 2. Goal

Make every monthly CSV match the écriture model the accountant validated:

1. **Turnover reconnu sur le brut** (`clientGrossAmount`) for every reservation,
   not on the net. For directs `clientGrossAmount === finalPrice` so the entry
   stays mathematically equivalent to today's; for platforms the CA HT grows
   and the difference flows out as commission debit lines.
2. **Commission as real journal lines** (debit on a per-platform `6226xx` charge
   account + deductible VAT on `44566000` when applicable) inside the same
   balanced double-entry as the encaissement.
3. **Configurable per iCal source** — each platform's commission account
   number + has-VAT-on-commission flag is set in the iCal source settings,
   with a generic Settings-wide fallback `622600` / no-VAT.
4. **Platform reservations: deposit hidden, single balance encaissement** —
   the reservation form stops asking for a deposit when `platform !== 'direct'`;
   the engine enforces `depositAmount = 0`; the complement bucket stays for the
   on-site extras case.
5. **Commission attached entirely to the balance entry** on platform
   reservations (no pro-rata across the missing deposit). On the complement
   entry (= on-site extras): no commission line.

## 3. Functional rules

### 3.1 Data model — per **platform** commission config (deduped across iCal sources)

1. **New `platforms` table** — the single source of truth for "per-platform
   accounting config", deduplicated across every iCal source and including
   `direct` for visual consistency:
   ```sql
   CREATE TABLE platforms (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT UNIQUE NOT NULL,            -- 'direct', 'Airbnb', 'Gîtes de France', 'Stripe', …
     commissionAccountNumber TEXT,         -- 8-digit French chart code, NULL = falls back to default
     hasVatOnCommission INTEGER NOT NULL DEFAULT 0
   );
   ```
2. **Auto-seeding at boot** (idempotent — `INSERT OR IGNORE`):
   - Always ensures a `'direct'` row exists (id reserved as the lowest, never
     editable through the UI — see rule 19).
   - Union of TWO sources:
     - `SELECT DISTINCT platformLabel FROM ical_sources WHERE platformLabel IS NOT NULL`
       — every platform configured as an iCal source.
     - `SELECT DISTINCT platform FROM reservations WHERE platform IS NOT NULL
       AND LOWER(platform) != 'direct'` — covers manually-entered platform
       reservations (e.g. operator typed "Booking" on a one-off reservation
       without an iCal sync). Without this branch, a platform that only ever
       appeared in a manual reservation would stay invisible on the config
       page until the operator added an iCal source matching the same name.
   - Re-runs on every successful iCal source create/update (so a freshly
     added Booking source surfaces immediately on the page without a server
     restart).
   - **Operator-triggered rescan**: a "Actualiser" button on
     `/comptabilite/plateformes` reposts to `POST /api/accounting/platform-
     accounts/refresh` which re-runs the union (idempotent). Returns
     `newCount = <number of fresh rows added>` so the UI flashes a friendly
     toast: *"+N nouvelle(s) plateforme(s) ramassée(s)"* or *"Aucune nouvelle
     plateforme à ramasser — la liste est à jour."*.
   - Never deletes — a platform that no longer has any iCal source or
     reservation stays visible (operator can manually delete from the new
     page if they want).
### 3.2 Data model — `clientGrossAmount` on direct bookings

24. (Test: `client-gross-on-every-stay.unit.test.js`.) `reservations.clientGrossAmount` is now **populated for every reservation**
   (not only platform). For a direct booking, `clientGrossAmount = finalPrice`
   at save time. Migrated for existing data on boot: `UPDATE reservations SET
   clientGrossAmount = finalPrice WHERE clientGrossAmount IS NULL AND (platform
   IS NULL OR platform = 'direct')`. The "gross < net = error" rule of the
   original spec (rule 8) stays — for directs it can never fire because
   gross = net.

### 3.3 Data model — no deposit on platform reservations

5. Adding a new platform reservation (form save where `platform !== 'direct'` **and the platform does not take an acompte**, `platforms.platformTakesDeposit = 0`, the default — `specs/platforms/platform-deposit-toggle.md`; a platform that does keeps the normal acompte/solde split, rules 5-8 do not apply to it):
   server enforces `depositAmount = 0`, `depositPaid = 0`, `depositPaidDate =
   NULL`, `depositDueDate = NULL`. Whatever the client sent is overridden
   silently with a one-time warning log. The whole `clientGrossAmount` lands on
   the **balance** by default at quote time.
6. Editing an existing platform reservation: same enforcement on save.
7. Switching a direct reservation to a platform: server zero-collapses the
   deposit into the balance (`balanceAmount += depositAmount; depositAmount =
   0; deposit* flags cleared`). The per-line `acompteContribTtc` snapshots, if
   any, are zero'd out — the contrib-driven path falls back to legacy
   pro-rata for that reservation (rare edge case).
8. Switching a platform reservation to a direct: no automatic split — the
   operator sees the full amount on the balance and can move part of it to a
   new deposit manually if they want.

### 3.4 Legacy migration on boot

9. **One-time migration** at server start (idempotent — protected by a
   schema-version flag `migrations.platform_no_deposit_done = 1`):
   - For every `kind='reservation'` row with `platform != 'direct'` AND
     `depositAmount > 0`:
     ```
     UPDATE reservations
       SET balanceAmount = balanceAmount + depositAmount,
           depositAmount = 0,
           depositPaid = 0,
           depositPaidDate = NULL,
           depositDueDate = NULL
     ```
     The per-line `acompteContribTtc` snapshots on the matching `reservation_*`
     children are also nulled out (the legacy pro-rata path catches up for any
     reservation already fully paid).
   - The migration is logged: `[migration:platform-no-deposit] migrated N
     reservation(s)`.
   - **Past CSV exports change retroactively** on these migrated reservations
     (deposit lines disappear, balance lines now carry the full amount +
     commission). This is acceptable per Adrien's call on 2026-06-04 (the past
     CSV was already imprecise per the accountant's feedback; a one-shot wave of
     corrected lines is the cleanest break).
### 3.8 Reservation form UI

25. **FinanceSection** — when `platform !== 'direct'`:
    - The whole **Acompte block** is hidden (title, amount input, "Marquer
      payé" toggle, "Payé le" date). A subtle caption replaces the block:
      *"Pas d'acompte (réservation plateforme — virement unique)"*.
    - The Solde block becomes the only encaissement (plus the optional
      Complément). Its title can stay "Solde" or shift to "Encaissement" — see
      Q1.
    - *(Amended: the « Prix payé par le client » field was retired on 2026-06-21; the operator types the commission instead,
      `platform-commission-line.md`.)*
    - A small computed caption beneath the gross field shows the **commission
      that will be journalised**: "Commission plateforme: 61,00 € TTC (50,83 €
      HT + 10,17 € TVA) sur le compte 62260500" — reading from the resolved
      `(commissionAccount, hasVat)` of the matched `platforms` row.
22. **ReservationPage save logic** — if the operator types into the Acompte
    fields and later changes the platform from direct to non-direct (or
    selects a non-direct iCal source on a new reservation), the form
    auto-collapses deposit into balance client-side so the UI matches the
    server-side enforcement (rule 5). The opposite direction (platform →
    direct) shows a snackbar: *"Tu peux maintenant ajouter un acompte si
    besoin"*.

**Edge cases:**
- **Platform reservation with `clientGrossAmount` not yet entered** (legacy or
  fresh import): `commissionTtc = 0`, the entry behaves like a direct (CA HT
  on the net). A warning chip on the journal card surfaces the missing gross:
  *"Brut client non renseigné — commission non comptabilisée"*. Operator fills
  it → next export run picks it up.
- **`clientGrossAmount` < `finalPrice`** on a platform: already a 400
  validation error (original rule 8). Unchanged.
- **`hasVatOnCommission = 1` but `commissionTtc = 0`** (zero-commission
  platform, e.g. a partner gift): no commission lines emitted; the entry
  shape collapses to a direct's. Verified by a test case.
- **Tourist tax in complement** on a platform reservation: the complement
  entry has 0 commission (host-billed), 0 tax-collected-on-arrival routing
  only applies to deposit/balance pro-rata, complement's tax stays on
  46710000. No change to the existing rule.
- **Legacy reservation with no `clientGrossAmount`** and `platform !=
  'direct'`: after the migration the deposit collapses into the balance but
  the `clientGrossAmount` migration only fires for directs (§3.2). The
  operator has to fill the field to unlock commission accounting. Surfaced
  via the existing "Prix payé par le client" required field.
- **A platform reservation imported via iCal** (current PR #106 flow): the
  iCal sync sets `platform` from the source's name; the sync now also sets
  `depositAmount = 0` (already de facto since iCal sync doesn't set deposit
  fields). No code change in the iCal worker.

**Review fixes (2026-10-18, mega review #5)**

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/src/database.js` | T | Migrations: NEW `platforms` table (idempotent CREATE) + auto-seed `'direct'` row + auto-seed from `DISTINCT ical_sources.platform`; +2 columns on `app_settings` (`defaultCommissionAccountNumber`, `vatRateCommission` default 20); idempotent `migrations.platform_no_deposit_done` flag table. Backfill `clientGrossAmount = finalPrice` for direct rows. |
| `server/src/domains/calendar/models/platformsModel.js` | C | NEW: `listAll()`, `upsertByName(name)` (used by the iCal sync hook to auto-add fresh platforms), `update({id, account, hasVat, ratePercent})`, `findByName(name)` (used by `accountingModel.buildEntry` to resolve the commission config). |
| ~~`server/src/models/icalSourcesModel.js`~~ | T | After successful create/update of a source whose `platform` is new, call `platformsModel.upsertByName(platform)` so the new platform appears immediately on the dedicated page (rule 2). |
| `server/src/domains/settings/models/settingsModel.js` | T | Read/write `defaultCommissionAccountNumber` + `vatRateCommission`. The latter sits alongside the existing two VAT rates in the Settings → Général card. |
| `server/src/domains/settings/controllers/settingsController.js` | T | Accept/validate the new `vatRateCommission` (0–100) alongside the existing VAT fields. |
| `client/src/components/SettingsVatSection.jsx` | T | Add a third number field "TVA déductible commissions" (% default 20) — same shape as the existing two. |
| `server/src/domains/finance/routes/accounting.js` | T | Mount two new routes `/api/accounting/platform-accounts` (GET + PUT). Both gated by the accountant allow-list (see `server/src/middleware/enforceRoleAccess.js`). |
| `server/src/middleware/enforceRoleAccess.js` | T | Allow-list extension: add `GET /api/accounting/platform-accounts` and `PUT /api/accounting/platform-accounts` for the accountant role. |
| `server/src/domains/reservations/models/reservationsModel.js` | T | Enforce `depositAmount = 0` server-side when `platform !== 'direct'` on insert/update. Populate `clientGrossAmount = finalPrice` for directs at save time. |
| `server/src/domains/reservations/controllers/reservationsController.js` | T | Plumb the platform → no-deposit enforcement through the create/update paths. |
| ~~`server/src/controllers/icalSourcesController.js`~~ | T | Accept/validate the two new fields on PATCH. |
| `server/src/domains/settings/controllers/settingsController.js` | T | Accept/validate the two new fields on PATCH. |
| `server/src/tests/` | C | New test files (see §7). |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `client/src/App.jsx` (routing + sidebar) | T | New route `/comptabilite/plateformes`. Sidebar wiring: admin sub-item under Suivi financier; accountant gets the link in the minimal sidebar; redirect-rule allow-list extended. |
| `client/src/components/reservation/FinanceSection.jsx` | T | Hide Acompte block when platform !== direct; surface the resolved commission account + computed TTC/HT/VAT under the gross field. |
| `client/src/pages/ReservationPage.jsx` | T | Client-side auto-collapse deposit → balance on platform change + snackbar for the opposite direction (rule 22). |
| `client/src/services/financeApi.js` | T | New `getPlatformAccounts()` / `savePlatformAccounts({…})` clients. |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

### 7.1 Server unit tests (new)

| Test file | Cases | Pins |
|---|---|---|
| `accounting-commission-lines.unit.test.js` (C) | (1) Direct booking: no commission line. (2) Platform without VAT (Airbnb): one commission charge debit, no VAT debit, CCLIENT at net. (3) Platform with VAT (GdF): two commission debits, balanced. (4) Configured-per-source account override beats the settings default. (5) Settings fallback when source has no override. (6) Complement entry: 0 commission regardless of platform. (7) Tourist-tax-on-arrival pro-rata interplay: commission computed against the finalPrice-aligned gross, not the full clientGrossAmount + tax. | Rules 11–13. |
| `accounting-no-deposit-on-platform.unit.test.js` (C) | (1) Insert platform reservation with deposit → server overrides to 0. (2) Update direct → platform: deposit collapsed into balance, contribs nulled. (3) Update platform → direct: balance kept as-is, no auto-split. (4) Legacy migration: platform deposits collapsed at boot, idempotent. | Rules 5–9. |
| `accounting-export-gross-denominator.unit.test.js` (C) | (1) Direct: pro-rata uses `finalPrice + touristTaxTotal` (unchanged). (2) Platform: pro-rata uses `clientGrossAmount + touristTaxTotal`. (3) Σ credits == Σ debits to the cent in every case. | Rule 12. |
| `platforms-model.unit.test.js` (C) | (1) Boot creates the table + `'direct'` row. (2) Boot auto-seeds from `DISTINCT ical_sources.platform`. (3) `upsertByName` is idempotent (no duplicate). (4) `findByName('Airbnb')` returns the row. (5) `update` on the Direct row is a no-op (rule 18). | Rules 1–4 + 18. |
| `accounting-platform-accounts-endpoint.unit.test.js` (C) | (1) GET as admin returns default account + platforms list. (2) GET as accountant returns the same shape. (3) GET as unknown role → 403. (4) PUT as accountant updates default account + per-platform rows. (5) PUT with invalid 8-digit account → 400. (6) PUT with empty per-platform account → falls back to default at export time. (7) Default account cannot be cleared (rule 21). (8) PUT silently ignores writes to the Direct row. (9) PUT with rate > 100 → 400. (10) `vatRateCommission` is NOT in the response or write payload (it's in /api/settings). | Rules 16–21. |
| `settings-vat-rate-commission.unit.test.js` (C) | (1) Default 20. (2) Range 0–100 validated. (3) PUT round-trips. (4) Used by the engine in `commissionHt` extraction. | Rules 3, 17b. |

### 7.3 Client Vitest tests (new)

| Test file | Cases | Pins |
|---|---|---|
| `FinanceSection.platform-no-deposit.test.js` (C) | (1) Direct: Acompte block visible. (2) Platform: Acompte block hidden + caption present. (3) Direct → platform: deposit collapsed into balance client-side. (4) Commission preview caption shows resolved account + HT/TTC/VAT. | Rules 18–19. |

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.
