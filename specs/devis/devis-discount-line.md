# Stay discount line on the devis

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/devis-discount-line` _(Claude-managed)_ |
| **Created** | 2026-12-09 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary for review** | [`docs/specs/2026-12-09-devis-discount-line.html`](../../docs/specs/2026-12-09-devis-discount-line.html) (interactive) |

---

## 1. Context

The only discount a stay can carry today is `discountPercent`, a percentage of the **accommodation**
typed in the fiche's Finance section (« Réduction (%) », [FinanceSection.jsx](../../client/src/components/reservation/FinanceSection.jsx)).
The engine folds it into the accommodation price
([discounts.js](../../server/src/utils/pricing/discounts.js) `allocateDiscount`, target `nights`) and the
devis PDF prints it as a struck price plus a « RÉDUCTION LOGEMENT 10 % » badge on the accommodation rows
([devisPdf.js](../../server/src/utils/devisPdf.js)).

There is no way to give a discount **in euros** from the fiche, nor one that covers the **options and resources** and
that the guest reads as **its own line**. The pricing engine planned the arithmetic
([pricing-components.md](../pricing/pricing-components.md) rule 16 — `{ percent | amount, target }` with
target `all` — and rule 40 — allocation in cents); `allocateDiscount` and the legacy « Réduction sur » target
(`discountTarget`, `discountAmountCents`) already exist, but they fold the discount **into** the lines (struck
prices, shares on each line) and the fiche only types a percentage. This spec adds the operator's discount as a
separate line, on top of them (see § 10).

## 2. Goal

On a devis (and on the direct reservation it becomes), the operator grants one discount on the stay,
either a percentage or an amount, that the guest reads as a separate negative line just before the total
— on the fiche's pricing summary and as the last line of the devis PDF.

## 3. Functional rules

1. **One stay discount per stay.** It is `{ mode: 'percent' | 'amount', value, label }`. No value (empty or
   0) means no discount and no line.
2. **Base.** The discount applies to the stay's discountable base: the accommodation (after any
   « Prix ajusté »), the extra-guest surcharge, and the **paid, not offered** option and resource lines sold
   with the stay (`source ∈ fiche | devis`). Never to the tourist tax. Shop and SAS sales made after the
   booking stay outside the base (pricing-components rule 16).
3. **Percent.** `0 < value ≤ 100`, at most two decimals. Amount = `round(base × value / 100)`, half up to
   the cent (rule 40).
4. **Amount.** `0 < value ≤ base`, to the cent. A value above the base is refused, never clamped.
5. **Refusals** are the server's, shown on the field (inline, on type): « Au plus 100 % », « Au plus
   1 045,00 €, le montant du séjour hors taxe de séjour », « Saisissez un nombre positif, deux décimales au
   plus ». A refused value is never saved.
6. **Totals follow.** `finalPrice` is net of the discount; `totalStayPrice = finalPrice + tourist tax`.
   Deposit, balance, payment links, finance, treasury and the accounting export read `finalPrice` and so
   follow without a change of their own.
7. **Allocation.** The discount is split over the base items in proportion to their amount, largest
   remainder to the cent (rule 40, `money.allocateCents`), so each family (accommodation / options /
   resources) has its net revenue and its VAT cut on the net. With the single VAT rate the totals do not
   move; the accounting export's per-family revenue drops in proportion.
8. **Platform stays.** No stay discount on a platform sale: the gross pin is the price. The control is not
   shown; the server refuses a value sent anyway.
9. **Label.** Free text, optional, ≤ 60 characters. Empty → « Réduction » (FR) / « Discount » (EN,
   per the devis `pdfLanguage`). In percent mode the rate is appended: « Remise fidélité (10 %) ».
10. **Pricing summary.** The line « <label> − X € » (success colour) sits after the tourist tax and VAT
    lines, immediately before « Total du séjour ». Words and figure come from the quote.
11. **Devis PDF.** The discount is a line of the **totals block**, the last one before TOTAL TTC:
    Sous-total HT · Sous-total TTC · Taxe de séjour (+ its detail) · **<label> − X €** · TOTAL TTC. The
    table rows and both sub-totals stay the lines as sold, before the discount; the line amount is TTC,
    in the brand ink, prefixed « − ». TOTAL TTC = printed rows + tax − discount, and the page-1 summary
    total prints that same figure (devis-pdf-total-parity rule: the document agrees with itself). The VAT
    recap is cut on the **net** amounts (rule 7), so its total HT/VAT reconciles with TOTAL TTC − tax, not
    with Sous-total HT. Same placement and label rules in English (`pdfLanguage = 'en'`).
12. **Reservation.** A devis and its reservation are one row: the discount survives acceptance and
    stays editable on a direct reservation.
13. **Money already received.** Adding or raising a discount on a stay that has received money may bring
    the total under what was collected; the fiche shows the over-collection as today (`overCollectedTtc`)
    and the refund goes through the existing refund flow. A paid line is never re-priced.
14. **Legacy « Réduction (%) ».** The accommodation-only field disappears from the fiche. A stay
    that already has `discountPercent > 0` keeps its price and its PDF rendering, and the field stays
    visible on that stay only until it is set back to 0. Both can coexist on such a stay (the
    accommodation % applies first, the stay discount on the result).
15. **History.** Setting, changing or removing the discount is a line in the reservation history (« Réduction
    sur le séjour : 10 % → 150,00 € »).
16. **Audit.** The sold price lock (devis-extras-parity-and-price-lock) covers the discount: an expired devis
    re-prices the lines, the discount's percent re-applies to the new base, an amount stays as typed (and
    is refused at save if it now exceeds the base).

## 4. Architecture

### Server

| Layer | File | Responsibility |
|---|---|---|
| database | `server/src/database.js`, `schema.sql` | Add `stayDiscountMode TEXT NULL` (`'percent'|'amount'`), `stayDiscountValue REAL NULL`, `stayDiscountLabel TEXT NULL` on `reservations` (devis included, `kind='devis'`). Existing rows: NULL = no discount. |
| utils/pricing | `discounts.js` | `validateStayDiscount({ mode, value, baseCents })` → `{ request, amountCents, error: { code, message } }` (rules 3-5), `stayDiscountDisplayLabel` (rule 9). The existing `allocateDiscount` (target `all`, fixed amount) shares the cents (rule 40). |
| utils/pricing | `steps/stayDiscount.js` (new, after DISCOUNTS), `steps/loadStay.js`, `steps/totals.js`, `totals.js`, `compose.js` | The STAY DISCOUNT step judges the request against its base and shares it per family; TOTALS takes it off `finalPrice` (`discountAmount` stays what the other discounts took off); the quote exposes `stayDiscount: { mode, value, label, displayLabel, amount, base }` and `stayDiscountError`, only when the stay has one. |
| utils/pricing | `steps/vat.js` | Cuts each family's VAT on its net share. |
| utils | `stayDiscountInput.js` (new) | The three columns ⇄ the engine request, the 400 body of a refused save, the history text (rule 15). |
| models | `reservationsModel.js` (`persistStayDiscount`), `devisModel.js` (create / update / `carryOverColumns` on conversion), `reservationEngineInput.js`, `reservationUpdateBody.js`, `reservationAudit.js` | Persist the three columns on create/update/convert, replay them, journal the change (a `stayDiscount` history field). |
| controllers | `reservationsController.js`, `financeValidation.js` | Quote, create and update read the three fields (a body silent about them leaves the stored discount in force); a refused value (`quote.stayDiscountError`) is a 400 on the save; the label is bounded at the boundary. |
| utils | `devisPdf.js`, `devisPdfLabels.js` | The line of the totals block (FR + EN), the rows read back gross. |
| plugins/accounting-export | _(unchanged — see § 10)_ | |
| tests | `server/src/tests/devis-discount-line.unit.test.js` | Rules 1–16. |

### Client

| Layer | File | Responsibility |
|---|---|---|
| components | `reservation/FinanceSection.jsx` | « Réduction sur le séjour » block: %/€ `ToggleButtonGroup`, value field (refusal on the field), optional label. Legacy field per rule 14. |
| components | `PricingSummary.jsx` | Print `quote.stayDiscount` before « Total du séjour ». |
| pages | `ReservationPage.jsx` | Carry the three fields in the form, the quote payload and the save payload. |
| components | `fiche/SummaryRows.jsx` | The label of a row wraps (`overflowWrap: anywhere`): a 60-character discount label never pushes the amount out. |
| tests | `client/src/components/__tests__/PricingSummary.stay-discount.test.jsx` | Line shown / hidden, position, colour. |

No new generic component: the toggle + field pair uses MUI's `ToggleButtonGroup` and a plain `TextField` (not `ArithmeticTextField`,
which commits on blur: the refusal has to show while typing, from the quote the server answers).

### API

`POST/PUT /api/reservations` and the devis endpoints accept `stayDiscountMode`, `stayDiscountValue`,
`stayDiscountLabel`; `POST /api/reservations/quote` accepts them and returns `stayDiscount` (rule 1) and
`stayDiscountError` (`{ code, message }`) when the value is refused. Additive: absent fields = no discount.

## 5. Data model

Three nullable columns on `reservations` (rule 1). Idempotent `ADD COLUMN` in `database.js`; no backfill.
`discountPercent` stays as is (rule 14). CHANGELOG `Migration` fragment.

## 6. UI / UX

See the interactive summary. Desktop: block in the Finance card, summary line in the right column. Mobile
(< 600 px): toggle at its natural width above the full-width value field; the summary line wraps like the
other rows. Platform sale: block hidden.

## 7. Test plan

- Server unit (`devis-discount-line.unit.test.js`, 22 tests): percent and amount on base `all`; rounding half up;
  allocation sums to the cent; offered lines and tourist tax excluded; refusal > 100 % and > base; platform
  refusal; legacy `discountPercent` + stay discount; expired devis re-price (percent re-applies, amount
  refused when above base); PDF rows sum to TOTAL TTC with the discount row (FR + EN).
- Client (`PricingSummary.stay-discount.test.jsx`, 4 tests): summary line rendering.
- E2E (`e2e/specs/reservations/stay-discount-line.spec.js`, 390 and 1280 px): type 10 %, the line appears; 150 % and an amount above the stay are refused on the field; the value survives the save. `extra-sale.spec.js` no longer expects the legacy target selector on a stay without a legacy discount.
- Manual: devis with options at 390 / 900 / 1280 px, PDF FR and EN opened, accept → reservation keeps
  the line, platform reservation shows no block.

## 8. Out of scope

Platform stays; promo codes on the booking site; several discounts on one stay; per-line discounts
(already covered by « Offert » and « Prix ajusté »); stay invoicing (GuestFlow does not issue stay invoices).

## 9. Open questions

None. Resolved 2026-12-09 by Adrien:

1. **Base** — the whole stay except the tourist tax (rule 2).
2. **Legacy « Réduction (%) »** — replaced by the new line; stays that use it keep it until set to 0 (rule 14).
3. **Label** — free, « Réduction » by default (rule 9).
4. **PDF position** — in the totals block, just before TOTAL TTC (rule 11) — not the table row the
   summary recommended.
5. **Reservation** — editable on a direct reservation too (rule 12).

## 10. Implementation notes (2026-12-09)

- **Existing engine pieces.** `allocateDiscount` already knew target `all` and a fixed amount (the « Réduction sur » select of the fiche, `discountTarget`,
  `discountAmountCents`). The stay discount of this spec is a separate layer *after* them: the lines keep the amounts as sold, one
  negative line comes off `finalPrice`. The legacy select stays with the legacy « Réduction (%) » field (rule 14), under the same condition.
- **Rule 14 — when the legacy field shows.** It shows when the stay's `discountPercent > 0` and stays on screen until the fiche is left
  (typing 0 does not make it vanish under the cursor); it is gone on the next load once saved at 0.
- **Rule 7 — accounting.** The quote's per-family net and VAT (`accommodationNetPrice`, `optionsNetPrice`, …) are cut on the net shares. The accounting export
  reads the *stored* `finalPrice` and the stored line totals, exactly as it already does for the legacy `all` target: with a single VAT rate its totals
  and VAT are right, but the discount lands wholly on the accommodation account instead of dropping each family in proportion. Not delivered: persisting
  the shares per line.
- **Stored stay lines.** « Hébergement » is `finalPrice − options − resources` (unchanged), so it carries the whole discount.
- **Replays.** A stored stay whose amount now exceeds the base (a line removed since) replays with no discount; the next save refuses it (rule 16).
- **PDF.** « Sous-total HT » is the rows' own sum when a discount line is printed; the VAT recap is the quote's (net) one. A quote that does not reconcile with the
  stored devis prints the stored rows without a discount line.
