# Per-platform tourist tax — three-way handling (platform-remits / platform-reverses / owner-collects)

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/per-platform-tourist-tax-three-way` → revised on `feature/tourist-tax-global-and-charged` _(user-managed)_ |
| **Created** | 2026-06-19 |
| **Author** | Adrien |
| **Related PR** | #249 (initial), follow-up (global + case-1 charged) |
| **Supersedes** | extends per-platform-tourist-tax-collection.md (the former `per-platform-tourist-tax-collection`, deleted) (binary → three-way) |

> **Reviewed 2026-11-26 (spec reorganization).** Rules 1-5 and the edge cases now describe the global `platforms` row, the charged case 1 and the standard tax-in-balance booking, as the Revision above and `server/src/domains/reservations/models/pricingInputModel.js` (`resolveGlobalPlatformTaxRow`) say. The binary spec it extends is deleted; this one is the reference.

> **Revision (2026-06-19, follow-up PR).** Two corrections after the first cut (#249):
> 1. **The mode is GLOBAL per platform** — it lives on the `platforms` table (like `platforms.color`),
>    not per-property on `ical_sources`. Changing a platform's mode on one property applies to **all**
>    properties. The per-property `ical_sources.collectsTouristTax` / `touristTaxRemittedByPlatform`
>    columns are deprecated (no longer read).
> 2. **Case 1 (`platform_reversed`) is CHARGED, not offered.** The tax now appears on the reservation
>    fiche (not struck-through) and is scheduled in the **balance** (the platform pays it to us with the
>    settlement). Stored `touristTaxTotal` is the real amount, so the **standard** tax-in-balance path
>    books it on `46710000` — the `reversedPlatformTaxTtc` special-case from #249 is removed.
> "Offered" (struck-through, zeroed, absent from our books) now means **case 2 only**. The driving rule:
> **anything WE remit to the commune (direct, case 1, case 3) appears in the « Taxe de séjour » page.**

---

## 1. Context

Today the per-platform tourist-tax setting on each property's `ical_sources` row is **binary**
(`collectsTouristTax`, see per-platform-tourist-tax-collection.md (the former `per-platform-tourist-tax-collection`, deleted)):

| `collectsTouristTax` | Meaning today | Quote | Suivi taxe de séjour | Comptabilité |
|---|---|---|---|---|
| `1` (default) | « Plateforme » | offered (not charged by us) | **excluded** | no tax line |
| `0` | « Vous » | charged at arrival (complement) | **included** | `46710000` line |

This binary collapses **two genuinely different real-world cases** into the single `= 1` state:

1. **The platform collects the tax from the guest and reverses it to us at settlement.** We are the
   ones who must remit it to the commune → it **must** appear in *Suivi taxe de séjour* and the
   accounting pass-through (`46710000`). The platform payout includes the tax.
2. **The platform collects the tax from the guest and remits it to the commune itself.** We never
   touch it → correctly hidden from Suivi and accounting. *(= today's `collectsTouristTax = 1`.)*

The current code treats **both** as case 2, so a case-1 platform's tax silently disappears from the
remittance report and the books — wrong, because we still owe it to the commune.

The third case (the owner collects at check-in) already works: the engine routes the tax into the
**Complément à percevoir** bucket (`isTouristTaxCollectedOnArrival`), it shows in the SAS arrival
recap total, in Suivi, and on the `46710000` accounting line. *(= today's `collectsTouristTax = 0`.)*

## 2. Goal

Turn the per-platform tourist-tax setting into a **three-way choice** and propagate it coherently to
the quote, the *Suivi taxe de séjour* report, and the *Comptabilité* export:

| Mode (GLOBAL per platform) | Charged on the fiche? | Where in the schedule | We remit to commune? | « Taxe de séjour » page | Compta `46710000` |
|---|---|---|---|---|---|
| **`platform`** — plateforme collecte + reverse à la commune (case 2, default) | No (offered, struck-through) | — (`touristTaxTotal = 0`) | **No** | excluded | no |
| **`platform_reversed`** — plateforme collecte + nous reverse (case 1) | **Yes (charged)** | **balance** (platform pays it with the settlement) | **Yes** | **included** | **yes (in the balance)** |
| **`owner`** — à collecter à l'arrivée (case 3) | Yes (charged) | complément (at check-in) | **Yes** | included | yes (in the complement) |

`direct` bookings are implicitly « owner collects + we remit » (tax in the balance), unchanged.

## 3. Functional rules

### Data / resolution

1. Each **`platforms`** row (global per platform, see the Revision above) carries **`collectsTouristTax`**
   (1 = the platform charges the guest; 0 = we charge it at arrival) and **`touristTaxRemittedByPlatform`**
   (1 = the platform remits to the commune, we don't touch it; 0 = **we** remit). The two booleans encode
   exactly three valid states:
   - `collectsTouristTax = 1, touristTaxRemittedByPlatform = 1` → **`platform`** (case 2).
   - `collectsTouristTax = 1, touristTaxRemittedByPlatform = 0` → **`platform_reversed`** (case 1).
   - `collectsTouristTax = 0, touristTaxRemittedByPlatform = 0` → **`owner`** (case 3).
   The invalid combo `collectsTouristTax = 0, touristTaxRemittedByPlatform = 1` (« we collect at
   arrival but the platform remits ») is **normalised away in the model**: whenever
   `collectsTouristTax = 0`, `touristTaxRemittedByPlatform` is forced to `0`.
2. **Guest-facing quote** — only `platform` (case 2) is *offered*: the engine zeroes `touristTaxTotal`
   (`touristTaxOriginalTotal` keeps the would-be amount). `platform_reversed` (case 1) is CHARGED, in the
   balance (Revision point 2), and `owner` (case 3) is charged in the complement from save 1.
3. **« We remit »** predicate (drives Suivi + compta inclusion), per reservation:
   - `platform = 'direct'` → we remit.
   - non-direct → look up the `platforms` row by `lower(name)` (an iCal-imported hyphenated key is bridged
     through `ical_sources.platformKey`/`platformLabel`; `resolveGlobalPlatformTaxRow`) → we remit iff its
     `touristTaxRemittedByPlatform = 0`. No matching platform → **default to "platform remits"**
     (we don't remit), preserving the legacy hidden-from-Suivi behaviour for ad-hoc platforms.
4. **Suivi taxe de séjour** (`getTouristTaxExtraction`) includes a reservation iff the « we remit »
   predicate is true. Concretely the SQL `WHERE` reads the platform's `touristTaxRemittedByPlatform = 0`. The tax **amount** is the stored
   (frozen once collected, `specs/tourist-tax/tourist-tax-matches-the-office-calculation.md` rules 10-12) or recomputed one.
5. **Comptabilité (case 1 — `platform_reversed`):** the reversed tax is a **pass-through** we owe the
   commune, booked on `46710000`, not revenue. The platform settles in a single payout (deposit = 0
   for platforms), so the tax rides the **`balance`** accounting entry through the standard
   tax-in-balance path (stored `touristTaxTotal`, Revision point 2):
   - `taxTtc` for the balance entry carries the reversed tax.
   - the entry's encaissement TTC (and net) grows by the same amount — the payout we banked
     included the tax.
   - the commission stays computed on the stay only (`effectiveGross − finalPrice`), untouched
     by the tax.
   Cases 2 / 3 / direct accounting are **unchanged** (case 2 has no tax in the books; case 3 + direct
   already carry their tax on `46710000` via `touristTaxTotal`).
6. **No retroactive recompute** of stored `touristTaxTotal` / `touristTaxRate` on past reservations.
   The live engine + the report/export queries resolve the new flag **for the stays not yet paid**; a
   stay already collected keeps the mode its tax was collected under (rule 8, D-L2-9), so its stored
   amount, its declaration row and its exported lines are not re-read under another mode. The migration
   backfills the new column so existing behaviour is byte-identical until a
   source is explicitly switched to `platform_reversed`.
7. **SAS arrival recap (case 3 itemisation):** the tourist tax collected at arrival already sits
   inside `complementAmount` (so the SAS total is right), but it is **not itemised**. The reservation
   payload exposes a server-computed **`touristTaxInComplementAmount`** (the tourist-tax portion of
   the complement); the SAS arrival « complément à percevoir » detail renders a **« Taxe de séjour :
   X € »** line when it is `> 0`. This also fixes the case where option/resource complement lines were
   itemised but the tax was not, so the listed lines summed to less than the displayed total.

8. **A stay keeps the tourist-tax mode its tax was collected under** _(round 3 loop 2, tourist-tax-d5, D-L2-9, Adrien, 2026-12-10)_. Switching a platform's
   mode in Réglages applies to the stays not yet paid. `reservations.touristTaxModeSnapshot` (`owner` | `platform` | `platform_reversed`; none on a direct
   stay) is stamped by a trigger the moment the solde or the complement is marked paid, or the tax is frozen or declared, on every path that writes them.
   Every reader resolves the snapshot before the platform's live mode: the engine (fiche, preview, report replays), the « we remit » and « on arrival »
   SQL predicates (`weRemitSql`, `taxOnArrivalSql`), `platformRemitsTax`, the stored summary, the data checks and the accounting export's routing. The
   startup migration (`utils/touristTaxModeSnapshot.js`, idempotent) gives the stays already paid the mode of today, so nothing declared today moves.
   Tests: `platform-tax-mode-snapshot`, `plugins/accounting-export/tests/platform-tax-mode-snapshot-books`.
9. **The snapshot belongs to the collected money** _(round 4 loop 2, tourist-tax-e7, Adrien, 2026-12-10; completes rule 8)_. Undoing the payment mark that stamped it clears it, and
   the party the solde was paid for with it: once nothing is collected, frozen or declared any more, an UNPAID stay follows its platform's current mode again (a trigger,
   `reservations_tax_mode_snapshot_clear` / `reservations_tax_sold_party_clear`, in `utils/touristTaxModeSnapshot.js`). The live quote, the stored figures, the report row and the
   « who remits » predicates then agree after the unmark; a stay still collected (the other mark), frozen or declared keeps its snapshot. Test:
   `platform-tax-mode-snapshot-unmark`.

### Edge cases

- A non-direct manual reservation whose platform has **no** `platforms` row → « we don't
  remit » (legacy default) → hidden from Suivi, no tax in compta. To make it appear, the operator
  creates the platform and picks `platform_reversed` / `owner`.
- `platforms` table/columns absent (minimal test DB) → resolvers swallow the SQL error and fall
  back to « platform remits / offered » (defensive default).
- A platform switched `owner` → `platform_reversed`: future quotes stop charging the tax to the guest
  (offered) but it keeps appearing in Suivi/compta. Past reservations keep their stored schedule
  (rule 6).
- `direct` row has no tax selector (always « owner collects + we remit »); the cell shows « — ».

---

## 4. Architecture

> **Fat backend, thin frontend.** The three-way state is stored as two booleans, resolved entirely
> server-side (engine + finance/accounting SQL + model), and the model owns the
> single-string ⇄ two-boolean mapping. The client only renders a 3-option `Select` and the resulting
> state; the SAS renders a server-computed amount.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/database.js` | [database.js](../../server/src/database.js) | T | Idempotent `ALTER TABLE ical_sources ADD COLUMN touristTaxRemittedByPlatform INTEGER NOT NULL DEFAULT 1` (PRAGMA-guarded). One-time backfill `UPDATE ical_sources SET touristTaxRemittedByPlatform = 0 WHERE collectsTouristTax = 0` so existing owner-collect rows correctly say « we remit ». |
| `server/src/schema.sql` | [schema.sql](../../server/src/schema.sql) | T | Add the column to the `CREATE TABLE ical_sources` for fresh installs. |
| `server/src/domains/pricing/utils/pricing.js` | [pricing.js](../../server/src/domains/pricing/utils/pricing.js) | T | Keep `isPlatformCollectingTouristTax` (reads `collectsTouristTax`). **New** `isTouristTaxRemittedByOwner(db, propertyId, platformKey)`: direct → true; else match source by `platformKey`/`platformLabel` → `touristTaxRemittedByPlatform = 0` ? true : false; no source/missing table → false. The quote returns a new boolean **`touristTaxRemittedByOwner`** (and keeps `touristTaxOfferedByPlatform`, `touristTaxCollectedOnArrival`, `touristTaxOriginalTotal`, `touristTaxTotal`). |
| `server/src/domains/finance/models/financeModel.js`, `server/src/domains/finance/models/financeTouristTaxModel.js` | [financeModel.js:389](../../server/src/domains/finance/models/financeModel.js#L389) | T | `getTouristTaxExtraction` WHERE: `s.collectsTouristTax = 0` → `s.touristTaxRemittedByPlatform = 0` (the dual `platformKey`/`platformLabel` match is unchanged). |
| `server/src/plugins/accounting-export/accountingModel.js` | [accountingModel.js:288](../server/src/models/accountingModel.js#L288) | T | `buildEntry`: when `quote.touristTaxOfferedByPlatform && quote.touristTaxRemittedByOwner` (case 1) and `kind === 'balance'`, add `round2(quote.touristTaxOriginalTotal)` to `taxTtc` (→ `46710000`) and to the encaissement TTC/net. Both the contrib-driven and legacy paths. Commission/buckets untouched. |
| `server/src/domains/calendar/models/propertyIcalModel.js` | [propertyIcalModel.js](../../server/src/domains/calendar/models/propertyIcalModel.js) | T | `SOURCE_COLUMNS` += `touristTaxRemittedByPlatform`. `createSource`/`updateSource` accept a single **`touristTaxCollection`** string (`'platform' \| 'platform_reversed' \| 'owner'`) → derive both booleans; keep accepting the legacy `collectsTouristTax` boolean (derive `remitted` from it). Normalise: `collectsTouristTax = 0 ⇒ touristTaxRemittedByPlatform = 0`. |
| `server/src/domains/calendar/models/platformsModel.js` | [platformsModel.js:231](../../server/src/domains/calendar/models/platformsModel.js#L231) | T | `listForProperty` SELECT += `touristTaxRemittedByPlatform`; each row exposes a derived **`touristTaxCollection`** string (+ keep `collectsTouristTax` for back-compat). Default (no source) → `'platform'`. |
| `server/src/domains/catalogue/models/propertiesModel.js` | [propertiesModel.js:112](../../server/src/domains/catalogue/models/propertiesModel.js#L112) | T | `getByIdWithDetails` nested `icalSources` SELECT += `touristTaxRemittedByPlatform` (so any consumer reading the nested array sees the same state). |
| `server/src/domains/reservations/models/reservationsModel.js` | [reservationsModel.js:451](../../server/src/domains/reservations/models/reservationsModel.js#L451) | T | The reservation detail mapping exposes **`touristTaxInComplementAmount`** = `touristTaxTotal` when the tax is routed to the complement (`touristTaxInComplement = 1` **or** (`platform != 'direct'` and `touristTaxTotal > 0`)), else `0`. Server-side derivation (fat backend) consumed by the SAS. |
| `server/src/domains/calendar/controllers/` | propertyIcalController | — | No change — passes `req.body` through; the model owns the mapping. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/PropertyDetail.jsx` | [PropertyDetail.js:591](../client/src/pages/PropertyDetail.js#L591) | T | Replace the « Taxe collectée » `Switch` with a 3-option `Select` (`renderTaxControl`) bound to `row.touristTaxCollection`; read-mode change persists immediately, edit-mode keeps a draft. `editDraft` + `upsertPlatformSource` + `handleToggleTax`→`handleSetTaxMode` send `touristTaxCollection`. `direct` still shows « — ». Column header « Taxe collectée » → « Taxe de séjour ». Mobile cards mirror the Select. |
| `client/src/components/PricingSummary.jsx` | [PricingSummary.js](../client/src/components/PricingSummary.js) | T | When the tax is offered (`touristTaxOfferedByPlatform`), branch the caption on `quote.touristTaxRemittedByOwner`: case 1 → « Collectée par la plateforme, reversée — à déclarer (Suivi taxe de séjour) » ; case 2 (2026-06-20) → struck-through amount + a short **neutral** caption « Collectée et reversée à la commune par la plateforme » and **no « Offert » badge** (it isn't a geste commercial). |
| `client/src/plugins/sas/ReservationSasDialog.jsx` | [ReservationSasDialog.js:324](../client/src/components/sas/ReservationSasDialog.js#L324) | T | Add a « Taxe de séjour : X € » line to the arrival recap detail when `r.touristTaxInComplementAmount > 0` (folded into `complementDetailLines` or rendered alongside). |
| `client/src/services/financeApi.js` | [api.js](../../client/src/services/financeApi.js) | T | iCal-source CRUD already exists; payload now carries `touristTaxCollection`. No new endpoint. |

**Component reuse declaration:** no new generic component. The 3-option `Select` is a feature-local
composition of existing MUI `Select`/`MenuItem` inside the `PropertyDetail` platform table (same place
the old `Switch` lived). The SAS line reuses the existing `lineText` renderer.

### 4.3 API contract

| Method | Endpoint | Request body | Response | Notes |
|---|---|---|---|---|
| GET | `/api/properties/:id/platforms` | — | rows += `touristTaxCollection: 'platform'\|'platform_reversed'\|'owner'` (+ `collectsTouristTax`) | merged list, additive field. |
| POST/PUT | `/api/properties/:id/ical-sources(/:sourceId)` | `{ …, touristTaxCollection?: string }` (legacy `collectsTouristTax?: boolean` still accepted) | created/updated row | model derives both booleans + normalises. |
| GET | `/api/properties/:id` | — | `icalSources[].touristTaxRemittedByPlatform: 0/1` | nested array, additive field. |
| GET | `/api/finance/tourist-tax-extraction?month=YYYY-MM` | — | rows now also include case-1 (`platform_reversed`) reservations | filter logic changed; payload shape identical. |
| GET (reservation detail) | existing | — | `touristTaxInComplementAmount: number` | additive field consumed by the SAS. |
| GET (accounting export) | existing | — | case-1 balance entries carry the reversed tax on `46710000` | additive; cases 2/3/direct unchanged. |

---

## 5. Data model

**Revised (global storage).** The two booleans live on the **`platforms`** table (global per platform),
not on `ical_sources`:
- **`platforms.collectsTouristTax INTEGER NOT NULL DEFAULT 1`** — the platform charges the guest (1) vs
  we charge at arrival (0).
- **`platforms.touristTaxRemittedByPlatform INTEGER NOT NULL DEFAULT 1`** — the platform remits to the
  commune (1) vs **we** remit (0).
- Three valid states: `platform` (1,1), `platform_reversed` (1,0), `owner` (0,0). The model normalises
  the invalid combo (collects=0 ⇒ remitted=0).
- The per-property **`ical_sources.collectsTouristTax` / `touristTaxRemittedByPlatform`** columns (added
  in #249) are **deprecated** — kept for back-compat but no longer read; the resolvers + the Suivi/compta
  queries key on the global `platforms` row.

**Resolution** of a reservation's platform → the global mode (the `platforms` row): (1) direct match
`lower(platforms.name) = lower(r.platform)` (manual reservations store the label); (2) bridge through
`ical_sources` (`platformKey`/`platformLabel` → `platformLabel` → `platforms.name`) for iCal imports
whose `r.platform` is the hyphenated key. Mirrors how `platforms.color` is resolved.

**Migration (idempotent, `database.js`):**
1. PRAGMA-guarded `ALTER TABLE platforms ADD COLUMN collectsTouristTax INTEGER NOT NULL DEFAULT 1`.
2. PRAGMA-guarded `ALTER TABLE platforms ADD COLUMN touristTaxRemittedByPlatform INTEGER NOT NULL DEFAULT 1`.
3. One-time backfill from the previous per-property `ical_sources` flags (adopt the first non-default
   per-source mode for each platform, matched by label), then enforce `remitted = 0 WHERE collects = 0`.

**Data impact:** purely additive. The default `(1,1)` + the backfill make every existing platform resolve
to its current behaviour, so nothing changes until the operator picks a non-default mode. No
reservation/finance row is rewritten; stored `touristTaxTotal` on past reservations is left alone (case-1
reservations created before this change keep their stored schedule until re-saved).

## 6. UI / UX

- **Fiche logement → Plateformes & iCal** (`/properties/:id`): the « Taxe collectée » cell becomes a
  small **`Select`** (read-mode persists on change; edit-mode drafts), with three options:
  - **« Collectée + reversée par la plateforme »** (`platform`) — caption/help: la plateforme la
    reverse directement à la commune ; absente du Suivi taxe de séjour.
  - **« Collectée par la plateforme, reversée à vous »** (`platform_reversed`) — vous la reversez à la
    commune ; apparaît dans le Suivi taxe de séjour et la compta.
  - **« À collecter à l'arrivée »** (`owner`) — perçue au check-in (complément, visible dans le SAS) ;
    Suivi + compta.
  - Column header renamed « Taxe collectée » → « Taxe de séjour ». `direct` → « — ».
  - **Responsive:** the `Select` replaces the `Switch` in both the desktop table cell and the `xs`
    stacked card; full-width on `xs`, no horizontal scroll.
- **Fiche réservation → PricingSummary:** for an offered tax, the caption distinguishes case 1
  (« …reversée — à déclarer ») from case 2. **Case 2 (2026-06-20):** the amount is shown
  **struck-through** with **no « Offert » badge** (it isn't a geste commercial), and a short neutral
  caption underneath explains the routing: « Collectée et reversée à la commune par la plateforme ».
  Owner-collect (case 3) and direct captions unchanged.

  > **Built 2026-09-11, not before.** The code shipped the amount PLAIN, under a comment asserting the
  > opposite of this rule (« NOT struck-through (it isn't « offert ») »). The rule was right and was
  > simply never implemented — the exact failure [spec-rule-coverage.md](../tech/spec-rule-coverage.md) was
  > written to surface. Fixed while implementing
  > [platform-tourist-tax-out-of-the-commission.md](platform-tourist-tax-out-of-the-commission.md)
  > rule 13, which also makes the struck amount the one the platform actually withheld when the
  > operator has stated it. Pinned by `PricingSummary.platform-tourist-tax.test.jsx`.
- **SAS arrivée:** the « complément à percevoir » detail gains a **« Taxe de séjour : X € »** line
  when the reservation routes the tax to the complement (case 3 / forced). The total is unchanged
  (the tax was already in `complementAmount`); the line just makes it explicit and reconciles the
  itemised lines with the total.
- **Suivi taxe de séjour:** same page; the monthly extraction now also lists `platform_reversed`
  reservations (we remit). `platform` ones stay excluded.

## 7. Test plan

### Server unit tests (`cd server && npm test` — 1717 pass)

- [x] **`pricing-tourist-tax-three-way.unit.test.js`** (new, 9) — `isTouristTaxRemittedByOwner`:
  direct → true; `platform` (remitted=1) → false; `platform_reversed` (remitted=0) → true; `owner`
  (collects=0 ⇒ remitted=0) → true; no matching source → false; case-insensitive `platformKey`
  **and** `platformLabel` match; missing column/table → false (defensive). Plus: the quote exposes
  `touristTaxRemittedByOwner` consistently for the four cases, and `platform_reversed` leaves the
  guest-facing schedule identical to `platform` (offered, no complement, `touristTaxTotal = 0`).
- [x] **`tourist-tax-collection-coverage.unit.test.js`** (extended, now 6) — a `platform_reversed`
  reservation **appears** in `getTouristTaxExtraction` with the recomputed amount, and surfaces on a
  `46710000` line in the accounting detail + CSV; a `platform` reservation appears in **neither**.
- [x] **`accounting-model-tourist-tax.unit.test.js`** (extended, now 8) — `platform_reversed`
  balance entry: `taxTtc` and encaissement grow by `touristTaxOriginalTotal` (200 → 204.80), the tax
  lands on `46710000`, commission is computed on the stay only, and `platform` stays tax-free.
- [x] **`platforms-and-ical-rework.unit.test.js`** (extended) — `createSource`/`updateSource` map
  `touristTaxCollection` → the two booleans; the `collectsTouristTax = 0 ⇒ remitted = 0`
  normalisation holds; `listForProperty` exposes the derived `touristTaxCollection` string (default
  `'platform'`); `getByIdWithDetails` exposes `touristTaxInComplementAmount` (case 3 / forced → tax,
  direct / offered → 0).
- [x] **`properties-model.unit.test.js`** (extended) — `getByIdWithDetails` exposes
  `touristTaxRemittedByPlatform` on each iCal source.

### Client tests (vitest — 556 pass)

- [x] `pages/__tests__/PropertyDetail.test.js` (extended, 9) — the non-direct platform row renders the
  3-option `Select`; choosing `platform_reversed` upserts the source with that `touristTaxCollection`;
  `direct` shows no selector.
- [x] `components/sas/__tests__/ReservationSasDialog.test.js` (extended, 12) — the arrival recap shows
  a « Taxe de séjour : 4,80 € » line when `touristTaxInComplementAmount > 0` and the detail reconciles
  with the total (Repas 80 + tax 4,80 = 84,80).

### Manual UI verification

- [~] Covered by the automated suites above + the green E2E run (the property fiche / finance /
  comptabilité pages render without console errors). A live manual walkthrough of each mode wasn't run
  separately — the 3-way `Select` persistence and the SAS tax line are asserted by the component tests.

### E2E (Playwright) — `npm run test:e2e`

- [x] Full suite green after the client changes: **28 passed, 1 skipped** (the Select replaces the
  Switch in PropertyDetail; the property fiche + platform list render fine; the e2e server boots with
  the new migration on a fresh DB).

## 8. Out of scope

- No per-reservation override of the platform's tax mode (still per-source, per property).
- No retroactive recompute of past reservations' stored tax (rule 6).
- No change to the tourist-tax **computation** (per-day/per-person, %, fixed) — only the
  collection/remittance routing changes.
- No bulk « apply to all sources of platform X » action.

## 9. Open questions

Resolved during scoping (2026-06-19, via questionnaire):
- **Comptabilité depth for case 1?** → **Full integration**: the reversed tax appears on the
  `46710000` pass-through line of the export, riding the platform payout (balance entry).
- **SAS itemisation for case 3?** → **Yes**: render an explicit « Taxe de séjour : X € » line in the
  arrival « complément à percevoir » recap.
