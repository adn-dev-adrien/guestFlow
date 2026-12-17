# Spec — Tourist-tax extraction: "déclarée" checkbox + reservation-dates fix

| | |
|---|---|
| **Feature** | Tourist-tax extraction page — per-reservation "déclarée" tracking + dates display fix |
| **Status** | Implemented |
| **Author** | Adrien + Claude |
| **Date** | 2026-07-01 |

## 1. Context

The **Extraction taxe de séjour** page (`/finance/tourist-tax`, `TouristTaxPage.js`) lists, per property,
the reservations whose tourist tax must be remitted to the commune for a selected month. The operator uses
it to fill the monthly declaration on the commune's portal.

Two problems surface in real use:

1. **Wrong « Dates réservation ».** The column is meant to show the reservation's stay dates (arrival →
   departure, exactly like the fiche réservation). Instead it subtracts one day from the departure date
   (it was showing the *last night*), so a 1-night stay 20/06 → 21/06 renders as « 20/06 au 20/06 ».
2. **No way to track what's already declared.** The declaration is done month by month on an external
   portal; the operator needs to tick each reservation as it's entered, and see *when* it was declared, so
   an interrupted session can be resumed without double-declaring or missing a line.

## 2. Goal

- Show the true reservation dates (arrival → departure) in the extraction table.
- Add a **« Déclarée » checkbox in front of every row**, persisted per reservation, that records **when**
  the reservation was declared and reflects that state on every reload.

## 3. Functional rules

1. **Dates column = arrival → departure.** `Dates réservation` shows `startDate au endDate` — the same two
   dates as the fiche réservation. No day is subtracted. (A stay 20/06 → 21/06 shows « 20/06 au 21/06 ».)
2. **« Déclarée » is per reservation, declared once.** A reservation appears in exactly one monthly
   extraction (`max(last-night month, payment month)` of its tax-carrying échéance since
   `specs/tourist-tax/tourist-tax-declaration-month-stay-end.md` — see `getTouristTaxExtraction`), so a
   single per-reservation marker is sufficient; there is no per-month duplication to disambiguate.
3. **Ticking records the date.** Ticking the checkbox sets `touristTaxDeclaredAt = now` (server clock).
   Unticking clears it back to `NULL`. The stored value is a date-time string; the UI shows the **date**.
4. **The date is visible.** When ticked, the operator can see *when* it was declared (tooltip
   « Déclarée le JJ/MM/AAAA » on the checkbox). Unticked → « Non déclarée ».
5. **Clicking the checkbox never navigates.** The rest of the row still opens the reservation on click; the
   checkbox cell stops event propagation so ticking doesn't navigate away.
6. **Authoritative server state.** The declared marker is persisted server-side and returned in the
   extraction payload; the client only renders it + optimistically reflects the toggle.
7. **A stay with an installment plan ticks like any other** (2026-11-05, D14,
   `tourist-tax-declaration-month-stay-end.md` rule 7; « money due or not » withdrawn the same day by D16, rule 8).
   The tick stamps its date once, unticking clears it, an installment paid afterwards changes neither the row nor
   the date, and the tick freezes the amount as on any stay. A plan removed keeps the tick, which shows again when
   the stay comes back. A cancelled stay answers 404.
8. **« Déclarée » waits for a stay paid and over** (2026-11-05, D16, Adrien's decision). A new tick, on the main row
   or on the added guests' own row, is refused with 409 `TOURIST_TAX_NOT_DECLARABLE` unless the stay is paid AND
   today > `endDate`, today being the server's local day, Europe/Paris (`utils/localDate`). Paid is what the page's
   gate reads on a stay without a plan (`balancePaid`, or `complementPaid` when the tax rides the complement), and
   every installment paid on a plan, plus `complementPaid` when the plan's tax rides the complement (Adrien's rule,
   2026-11-05: declarable only when the stay is paid). The
   only write path is `setTouristTaxDeclared` (no bulk path exists), so the judgment lives there and in the
   helper `isTouristTaxDeclarable`. Each row carries `declarable`; the checkbox is disabled while it is false and
   nothing is ticked, with « Déclarable une fois le séjour payé et terminé. » on desktop and mobile. Unticking stays
   possible. A tick sent back unchanged passes and keeps its date, the own row's too. Stored ticks are not rewritten.
   *Why:* the commune must not be told a tax that may still change or was not collected.
   _Reading of 2026-12-09 (loop 2 finance-devis-c3, Adrien): on a platform that remits the tax itself, our only tax is the added guests', collected in the complement, so the bucket judged is `complementPaid` there (`touristTaxFreeze.isTouristTaxDeclarable`, through `platformRemitsTax`), not the solde the platform pays out. Test: `tourist-tax-remitted-platform-bucket.unit.test.js`._
9. **Only a stay we remit, and only « oui » or « non »** (2026-11-06, review R1 C-2). A new tick on a stay whose platform
   remits the tax itself (the negation of the page's « we remit » predicate, read from the platform's mode) is refused
   400 `TOURIST_TAX_REMITTED_BY_PLATFORM` « La plateforme reverse elle-même cette taxe. »; taking a stored tick off
   stays possible. A `declared` that is not a boolean, or an `addedGuests` present and not a boolean, is refused 400
   « Déclaration invalide : oui ou non attendu. » (it used to be read as true). *Why:* no screen offers that tick, and
   a mode switched later would surface the stay already « Déclarée ». A tick sent back on a stay that already holds one
   passes unchanged, whatever the mode is now (reading of 2026-11-06, review V1-2: rule 8's « sent back » holds).
10. **No tick on a stay no list shows** (2026-11-06, D-HC10, review V1-6). A new tick on a stay whose tax is frozen at
   0 € (the reading of `tourist-tax-declaration-month-stay-end.md` rule 9, which takes it off every page) is refused 400
   `TOURIST_TAX_NOTHING_TO_DECLARE` « Aucune taxe à déclarer pour ce séjour. »; a stored tick can be sent back or taken
   off.
11. **A stay declared then changed keeps the row it declared; the difference is a row of its own** _(round 3 loop 2, tourist-tax-d4, D-L2-8, Adrien,
    2026-12-10)_. A tick keeps what it told the commune (`reservations.touristTaxDeclaredRow`: persons, nights, rate, amount and the gross tax of that
    moment). When the stay's tax moves afterwards (a party correction, « Recalculer la taxe ») the declared row stays as it was, never the new amount, and
    what was collected since is a row of its own, « Complément de taxe de séjour » (the added-guests row of platform-added-guests-tourist-tax rule 12,
    its own tick and reminder), for the stays we remit: direct, owner mode, tax forced to the complement. A tax that fell shows no negative row. A stay
    ticked before this column reads as it always did. The difference is listed once COLLECTED: a complement (or the end-of-stay one) paid on or after the
    tick day; a complement paid before the change proves nothing (owner mode, tax forced to the complement). The kept row reads the mode snapshot the tax
    was collected under (D-L2-9), never the platform's live mode. Test: `tourist-tax-declared-change`.
    A composed stay (domain-privatization rule 19bis) reads the same rule per property row: each ticked part keeps its share and people, the rise collected since is its own « Complément de taxe de séjour » row per property (test `composed-stay-tax-declared-change`).
12. **A tax refund made after the tick is a change of the tax too: a signed row of its own** _(round 4 loop 2, tourist-tax-e6, Adrien, 2026-12-10; completes rule 11)_. The kept row compares
    what was told to the commune with the tax NET of the refunds made after the tick, not only with its gross: a stay ticked « Déclarée » for 7,20 whose night of tax (3,60) is refunded
    afterwards keeps the declared row at 7,20 « Déclarée » (never a lower amount shown as declared) and the refunded part is a SEPARATE row to declare, negative (−3,60, same shape
    as a rise: `addedGuestsRow` with `noGuestAdded`, its own tick through `addedGuests`, its own reminder; attached to the stay's month, or the refund's when later). Every means
    counts (the commune's scope: the caisse interne too). A refund made BEFORE the tick is part of what was declared; a rate that fell shows no negative row (rule 11).
    Test: `tourist-tax-declared-refund`.

**Edge cases:**
- Re-ticking an already-declared reservation changes nothing: its first date stands. Corrected on
  2026-11-05 (`platform-added-guests-tourist-tax.md` rule 25): this date also decides which rows a stay
  declared before the stamp lists, so it is no longer informational.
- A reservation that leaves the month's selection (e.g. its échéance is un-paid) simply stops appearing;
  its `touristTaxDeclaredAt` is retained and reappears if it comes back.

## 4. Architecture

### 4.1 Server (`server/src/`)
| Layer | File | Role |
|---|---|---|
| `server/src/database.js` | `server/src/database.js` | NEW idempotent migration: `reservations.touristTaxDeclaredAt TEXT` (nullable). |
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/financeModel.js`, `server/src/domains/finance/models/financeTouristTaxModel.js` | `getTouristTaxExtraction` also SELECTs + returns `touristTaxDeclaredAt` per reservation. NEW `setTouristTaxDeclared({ reservationId, declared })` → sets the column to `datetime('now')` or `NULL`, returns the new value. |
| `server/src/domains/finance/controllers/` | `server/src/domains/finance/controllers/financeController.js` | NEW thin handler `setTouristTaxDeclared` — parse `:reservationId` + `{ declared }`, call the model, respond `{ ok, declaredAt }`. |
| `server/src/domains/finance/routes/` | `server/src/domains/finance/routes/finance.js` | NEW `PATCH /finance/tourist-tax/:reservationId/declared`. |
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/touristTaxFreeze.js` | Rule 8: `isTouristTaxDeclarable`, read by the tick and by each row's `declarable`. |
| `server/src/domains/finance/controllers/` + `server/src/domains/finance/models/` | `server/src/domains/finance/controllers/financeController.js`, `server/src/domains/finance/models/financeModel.js` | Rule 9: the body's booleans, the platform's stay refused. |

### 4.2 Client (`client/src/`)
| Layer | File | Role |
|---|---|---|
| `client/src/pages/` | `client/src/pages/TouristTaxPage.jsx` | Fix `formatReservationDates` (no −1 day). Add a first « Déclarée » column: a `Checkbox` bound to `row.touristTaxDeclaredAt`, wrapped in a `Tooltip`, with a cell-level `stopPropagation`. Optimistic local update on toggle. Empty-row `colSpan` 7 → 8. |
| `client/src/pages/` | `client/src/pages/TouristTaxPage.jsx` | Rule 8: renders `declarable`: disabled box, tooltip and caption, desktop and mobile; no new component. |
| `client/src/services/financeApi.js` | `client/src/services/financeApi.js` | NEW `setTouristTaxDeclared(reservationId, declared)` → `PATCH /finance/tourist-tax/:id/declared`. |

No new generic component: a single MUI `Checkbox` + `Tooltip` in the existing table is the minimal fit
(the page has no other checkbox to share with). Reuse is revisited if a second "declared/verified" table
appears.

### 4.3 API contract
- `PATCH /finance/tourist-tax/:reservationId/declared` — body `{ declared: boolean }`.
  Response `{ ok: true, declaredAt: string|null }`. 404 if the reservation doesn't exist.
- `GET /finance/tourist-tax?month=YYYY-MM` — each `reservations[]` item gains `touristTaxDeclaredAt: string|null`.
- Rule 8: the PATCH answers 409 `{ error, code: 'TOURIST_TAX_NOT_DECLARABLE' }`; each `reservations[]` item gains `declarable: boolean`.

## 5. Data model

- **`reservations.touristTaxDeclaredAt TEXT`** (idempotent ADD COLUMN, default `NULL`). Set to the server
  time-stamp when the operator ticks « Déclarée », cleared to `NULL` on untick. Purely additive; existing
  rows are `NULL` (= not declared). No recompute.

## 6. UI / UX

- **New first column « Déclarée »**: a checkbox in front of every row. Checked ⇔ `touristTaxDeclaredAt`
  is set. Wrapped in a `Tooltip` (« Déclarée le JJ/MM/AAAA » / « Non déclarée »). The header cell reads
  « Déclarée ».
- **Rule 8:** a row not declarable has its checkbox disabled, a tooltip and a caption under the guest's name
  (desktop) or under the row's title (mobile): « Déclarable une fois le séjour payé et terminé. ». A ticked row
  keeps an enabled checkbox and no caption.
- **Dates column** now shows arrival → departure (fiche-résa dates).
- **Row click** still navigates to the reservation; the checkbox cell calls `stopPropagation` so ticking
  stays on the page.
- **Responsive**: the table already scrolls horizontally inside `TableContainer` (`minWidth`); the extra
  narrow checkbox column keeps it usable on mobile (no layout change beyond the added column). The
  checkbox is a 44×44 MUI touch target.

## 7. Test plan

### Server unit tests (`tests/finance-tourist-tax-declared.unit.test.js`, NEW)
- [x] `setTouristTaxDeclared(declared=true)` sets `touristTaxDeclaredAt` to a non-null date-time; returns it.
- [x] `setTouristTaxDeclared(declared=false)` clears it back to `NULL`.
- [x] `getTouristTaxExtraction` exposes `touristTaxDeclaredAt` per reservation (declared value preserved).

### Server unit tests (`tests/plan-tax-declaration.unit.test.js`, 2026-11-05)
- [x] Rule 7 (4): a stored tick with an installment still due kept, sent back and unticked; amount held when the rate moves; plan removed keeps the tick; cancelled stay 404.

### Server unit tests (`tests/tourist-tax-declarable.unit.test.js`, 2026-11-05)
- [x] Rule 8 (8): stay under way and on its last day refused, the day after allowed; over but unpaid refused; a tax on the complement waits for it; a plan waits for every installment; the own row judged; stored ticks sent back and unticked, main and own.

### Server unit tests (`tests/tourist-tax-review-fixes.unit.test.js`, 2026-11-06)
- [x] Rule 9 (1): a platform's stay refused, its stored tick taken off, four non-boolean bodies refused, a boolean tick passes.
- [x] `tourist-tax-review-fixes-2.unit.test.js`: rule 9 (a tick sent back passes), rule 10 (frozen at 0 € refused, stored tick kept or taken off).

### Client vitest tests (`pages/__tests__/TouristTaxPage.test.js`, NEW)
- [x] **Date non-regression**: a reservation `startDate 2026-06-20 / endDate 2026-06-21` renders
      « 20/06/2026 au 21/06/2026 » (not « au 20/06/2026 »).
- [x] Declared checkbox reflects `touristTaxDeclaredAt` (checked when set, unchecked when null) and toggling
      calls `api.setTouristTaxDeclared` with the right args, without navigating.

### Client vitest tests (`pages/__tests__/TouristTaxPage.declarable.test.jsx`, 2026-11-05)
- [x] Rule 8 (6): disabled with the caption on desktop and on a phone, enabled when declarable, a stored tick can go, the own row's flag, a server refusal reverts with its reason.

### Manual UI verification
- [x] Rule 8 on an isolated copy of the production data (2026-11-05), 1280 and 390 px: see `specs/sas/force-item-to-complement.md` rule 20's replay, same session.
- [ ] Load the page for a month with direct reservations; confirm dates match the fiche, tick a row → date
      tooltip appears + persists across reload; untick clears it. Checked at mobile + desktop widths.

## 8. Out of scope

- Bulk « tout déclarer » action, per-month re-declaration history, export of the declared state.
- Locking a declared reservation from edits.

## 9. Open questions

- None (checkbox + declaration date + single PR confirmed with the operator on 2026-07-01).
