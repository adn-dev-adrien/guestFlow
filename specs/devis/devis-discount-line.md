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
([discounts.js](../../server/src/domains/pricing/utils/pricing/discounts.js) `allocateDiscount`, target `nights`) and the
devis PDF prints it as a struck price plus a « RÉDUCTION LOGEMENT 10 % » badge on the accommodation rows
([devisPdf.js](../../server/src/domains/devis/utils/devisPdf.js)).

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
   « Prix ajusté »), the extra-guest surcharge, and every **not offered** option and resource line sold
   with the stay (`source ∈ fiche | devis`), **settled or not**: money received on a line never shrinks the base,
   so a stored percentage keeps its amount and a stored amount keeps being accepted after a deposit is paid.
   A line **forced to the arrival complement** is not in the base: the complement collects it at its sold price, so
   a discount that shared into it would be asked twice (loop-dec finance-devis-1; rule 18 already assumed it).
   Never to the tourist tax — but the **accommodation's share** of the discount lowers the **percentage-mode** tourist-tax
   base, as the legacy « Réduction (%) » did (decision of Adrien, 2026-12-09: the tax is on what the guest really pays per
   night; 5 % × 2 nights × 100 € × 2 adults is 9,08 €, 4,56 € with a 50 % discount). Only the nights' part of that share counts: the
   extra-guest surcharge is never in the tax base, so its part of the share does not touch it (4 adults, 2 included, surcharge 100 €: 4,56 € with 50 %,
   like the legacy field, loop-dec finance-devis-6 round 1). A per-person tax has no base and is
   unchanged. _(2026-12-10, D-L2-6: the same rule now holds for the legacy « Réduction (%) » aimed at Tout / Articles and the legacy « Remise € » on the nights — pricing-components rule 16.)_ The cancellation-insurance base is **not** lowered: the insurance line is itself a covered line of the discount and takes its own
   share, so it already nets to the rate × the discounted accommodation, once, in percent and amount mode alike (lowering the base too
   would discount it twice: 3 × 100 € at 4 % under 50 % was 153, not 156). Shop and SAS sales made after the booking stay outside the base
   (pricing-components rule 16).
3. **Percent.** `0 < value ≤ 100`, at most two decimals. Amount = `round(base × value / 100)`, half up to
   the cent (rule 40).
4. **Amount.** `0 < value ≤ base`, to the cent. A value above the base is refused, never clamped.
5. **Refusals** are the server's, shown on the field (inline, on type): « Au plus 100 % », « Au plus
   1 045,00 €, le montant du séjour hors taxe de séjour », « Saisissez un nombre positif, deux décimales au
   plus ». A refused value is never saved.
6. **Totals follow.** `finalPrice` is net of the discount; `totalStayPrice = finalPrice + tourist tax`.
   Deposit, balance, payment links, finance, treasury and the accounting export read `finalPrice` and so
   follow without a change of their own.
7. **Allocation.** The discount is split over the base items — settled lines included — in proportion to their
   amount, largest remainder to the cent (rule 40, `money.allocateCents`), so each family (accommodation /
   options / resources) has its net revenue and its VAT cut on the net. A share is an allocation of revenue and
   VAT: it never rewrites the sold price of a line (rule 13). Every save **persists** the amount taken off
   (`stayDiscountAmount`, TTC) and the shares per family (`stayDiscountShares`, TTC, summing exactly to the
   amount); NULL without a discount. The stored lines follow (rule 17) and the accounting export books each
   family net of its own share (rule 18).
8. **Platform stays.** No stay discount on a platform sale: the gross pin is the price. The control is not
   shown; the server refuses a value sent for a platform sale. A stay that becomes a platform sale with a stored
   discount sheds it at the save: the columns go back to NULL and the history says « Réduction sur le séjour
   retirée : séjour plateforme » — never a 400. The fiche sends the discount cleared as soon as the quote says
   the stay is a platform sale.
   _Amended 2026-12-09 (loop 2 finance-devis-b2, Adrien D-L2-2): the rule judges the SALE CHANNEL, not the gross field. A « Compté comme vente directe » channel with a gross amount entered is a direct sale: it may carry a stay discount, which applies after the gross (the final price falls below it). No code change._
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
    with Sous-total HT. Same placement and label rules in English (`pdfLanguage = 'en'`). When the replayed
    quote is not the stored devis (expired devis re-priced, stored amount now above the base, no quote), the line
    prints from the **stored** amount and label (`stayDiscountAmount`): the document never prints a gross total
    without it. The fiche's stored summary (tariff drift) does the same: its rows read as sold and the stored line
    prints before « Total du séjour ».
12. **Reservation.** A devis and its reservation are one row: the discount survives acceptance and
    stays editable on a direct reservation.
13. **Money already received.** Adding or raising a discount on a stay that has received money may bring
    the total under what was collected; the fiche shows the over-collection as today (`overCollectedTtc`)
    and the refund goes through the existing refund flow. A paid line is never re-priced.
14. **Legacy « Réduction (%) ».** The accommodation-only field disappears from the fiche. A stay
    that already has `discountPercent > 0` keeps its price and its PDF rendering, and the field stays
    visible on that stay only until it is set back to 0. Both can coexist on such a stay (the
    accommodation % applies first, the stay discount on the result). On such a stay (both fields on screen) the legacy field is labelled « Réduction hébergement (%) » — the stay
    discount keeps « Réduction (%) » — so two fields never carry the same words.
15. **History.** Setting, changing or removing the discount is a line in the reservation history (« Réduction
    sur le séjour : 10 % → 150,00 € »).
16. **Audit.** The sold price lock (devis-extras-parity-and-price-lock) covers the discount: an expired devis
    re-prices the lines, the discount's percent re-applies to the new base, an amount stays as typed (and
    is refused at save if it now exceeds the base).
17. **Stored lines and the sale detail.** « Hébergement » (`reservation_stay_lines`) is the accommodation's gross
    less **its own** share (never the options' or resources'); option and resource lines keep their sold prices.
    The stay's sale detail gets one separate negative « Réduction sur le séjour » entry (label = the display
    label, `kind: 'stayDiscount'`) carrying the options' and resources' shares, so Σ lines = `finalPrice`
    exactly, even when the discount exceeds the accommodation. The entry settles nothing and weighs in the
    sale-line VAT and HT readers as a negative amount; refunds and the ledger read the net contribs (rule 18).
18. **Accounting.** The contribs captured when a deposit or a balance is paid, and the stored-money split of a
    stay paid before, are net of the family shares (the share of a family is spread over its lines collected
    before the arrival, in proportion): the export credits each family with its gross less its share, VAT on the
    net, and the accommodation is what the final price leaves. A stay without a discount books what it booked.
19. **The percentage tourist tax follows the stay discount on every path** (Adrien, 2026-12-09; loop Dec r2 finance-devis-11 and -12; completes rule 2). (a) **A composed stay** lowers each property's percentage base by the nights' part of the discount, like its own fiche (composed-stay-solo-parity rule 13). (b) **A line gesture** (« Offert », a removal, a line discount) on a stay whose amount discount re-spreads over the lines moves the stored `touristTaxTotal` by the **same delta as the buckets** (`pinSaleDelta`: `stored + quote − base`, so Σ buckets = `finalPrice` + tax stays true; a tax the engine holds still — frozen, a platform's — has delta 0 and keeps its stored figure): 5 %, 600 nights, « Prestation » 400, 300 € off, « Offert » on the Prestation → tax 13,64 (not 19,08), solde 313,64, nothing declared that was not collected. Every sale pipeline (fiche gesture, SAS, shop) shares `pinSaleDelta`; a line collected at arrival stays outside the base, so it moves nothing (tests: `stay-discount-tourist-tax-gesture`).

## 4. Architecture

### Server

| Layer | File | Responsibility |
|---|---|---|
| database | `server/src/database.js`, `server/src/schema.sql` | Add `stayDiscountMode TEXT NULL` (`'percent'|'amount'`), `stayDiscountValue REAL NULL`, `stayDiscountLabel TEXT NULL` (what is typed) and `stayDiscountAmount REAL NULL`, `stayDiscountShares TEXT NULL` (what a save took off, rule 7) on `reservations` (devis included, `kind='devis'`). Existing rows: NULL = no discount. |
| utils/pricing | `server/src/domains/pricing/utils/pricing/discounts.js` | `validateStayDiscount({ mode, value, baseCents })` → `{ request, amountCents, error: { code, message } }` (rules 3-5), `stayDiscountDisplayLabel` (rule 9). The existing `allocateDiscount` (target `all`, fixed amount) shares the cents (rule 40). |
| utils/pricing | `server/src/domains/pricing/utils/pricing/steps/stayDiscount.js` (new, after DISCOUNTS), `server/src/domains/pricing/utils/pricing/steps/loadStay.js`, `server/src/domains/pricing/utils/pricing/steps/totals.js`, `server/src/domains/pricing/utils/pricing/totals.js`, `server/src/domains/pricing/utils/pricing/compose.js` | The STAY DISCOUNT step judges the request against its base and shares it per family; TOTALS takes it off `finalPrice` (`discountAmount` stays what the other discounts took off); the quote exposes `stayDiscount: { mode, value, label, displayLabel, amount, base }` and `stayDiscountError`, only when the stay has one. |
| utils/pricing | `server/src/domains/pricing/utils/pricing/steps/vat.js` | Cuts each family's VAT on its net share. |
| utils | `server/src/domains/pricing/utils/stayDiscountInput.js` (new) | The three typed columns ⇄ the engine request, the 400 body of a refused save, the history text (rule 15). |
| utils | `server/src/domains/pricing/utils/stayDiscountStored.js` (new) | The two stored columns (`stayDiscountColumnsOf(quote)`, `storedStayDiscount(row)`), the options'+resources' share (`extrasShareCentsOf`), and the net-of-share lines of the accounting split (`netStayDiscountLines`, `netOfStayDiscount`). |
| models | `server/src/domains/reservations/models/reservationsModel.js` (`persistStayDiscount`, `persistStayLines`), `server/src/domains/devis/models/devisModel.js`, `server/src/domains/devis/models/devisConversionModel.js` (create / update / `carryOverColumns` on conversion), `server/src/domains/reservations/utils/reservationEngineInput.js`, `server/src/domains/reservations/utils/reservationUpdateBody.js`, `server/src/domains/reservations/utils/reservationAudit.js` | Persist the five columns on create/update/convert, replay them, journal the change (a `stayDiscount` history field); « Hébergement » = its own share only (rule 17). |
| controllers | `server/src/domains/reservations/controllers/reservationsController.js`, `server/src/domains/pricing/utils/financeValidation.js` | Quote, create and update read the three fields (a body silent about them leaves the stored discount in force); a refused value (`quote.stayDiscountError`) is a 400 on the save; a platform sale sheds a stored discount (rule 8); the label is bounded at the boundary. |
| utils | `server/src/domains/reservations/utils/saleDetail.js`, `server/src/domains/reservations/utils/extraSale.js`, `server/src/domains/pricing/utils/pricing/vat/index.js` (`htOfLines`) | The separate negative sale-detail entry and its VAT / HT / settled handling; the stay lines' backfill adds the stored extras share (rule 17). |
| utils | `server/src/domains/payments/utils/forceItemContribsCapture.js`, `server/src/domains/reservations/utils/storedMoneySplit.js`, `server/src/domains/pricing/utils/pricing/refunds/overpayment.js` | Contribs, the stored-money split and the refund postes read the families net of their shares (rule 18). |
| utils | `server/src/domains/devis/utils/devisPdf.js`, `server/src/domains/devis/utils/devisPdfLabels.js`, `server/src/domains/reservations/utils/storedSummary.js` | The line of the totals block (FR + EN) from the quote, or from the stored amount when the quote is not the stored devis; the stored summary prints its stored line (rule 11). |
| plugins/accounting-export | _(no file of the plugin changes: it reads the split through the core's `storedMoneySplit`; its own test file `server/src/plugins/accounting-export/tests/accounting-stay-discount-shares.unit.test.js` covers the journal, rule 18)_ | |
| tests | `server/src/tests/devis-discount-line.unit.test.js` | Rules 1–16. |

### Client

| Layer | File | Responsibility |
|---|---|---|
| components | `client/src/components/reservation/FinanceSection.jsx` | « Réduction sur le séjour » block: %/€ `ToggleButtonGroup`, value field (refusal on the field), optional label. Legacy field per rule 14. |
| components | `client/src/components/PricingSummary.jsx` | Print `quote.stayDiscount` before « Total du séjour ». |
| pages | `client/src/pages/ReservationPage.jsx`, `client/src/utils/ficheQuoteBody.js` | Carry the three fields in the form, the quote payload and the save payload; the save payload sends them cleared when the quote says the stay is a platform sale (rule 8, `stayDiscountFieldsOf`). |
| components | `client/src/components/fiche/SummaryRows.jsx` | The label of a row wraps (`overflowWrap: anywhere`): a 60-character discount label never pushes the amount out. |
| tests | `client/src/components/__tests__/PricingSummary.stay-discount.test.jsx` | Line shown / hidden, position, colour. |

No new generic component: the toggle + field pair uses MUI's `ToggleButtonGroup` and a plain `TextField` (not `ArithmeticTextField`,
which commits on blur: the refusal has to show while typing, from the quote the server answers).

### API

`POST/PUT /api/reservations` and the devis endpoints accept `stayDiscountMode`, `stayDiscountValue`,
`stayDiscountLabel`; `POST /api/reservations/quote` accepts them and returns `stayDiscount` (rule 1) and
`stayDiscountError` (`{ code, message }`) when the value is refused. Additive: absent fields = no discount.

## 5. Data model

Five nullable columns on `reservations`: the three typed ones (rule 1) and `stayDiscountAmount` (REAL, TTC taken off, to the
cent) and `stayDiscountShares` (TEXT, JSON `{ accommodation, options, resources }` in TTC euros, summing exactly to the amount),
written at every save from the quote (rule 7). Idempotent `ADD COLUMN` in `database.js`; no backfill.
`discountPercent` stays as is (rule 14). CHANGELOG `Migration` fragment.

## 6. UI / UX

See the interactive summary. Desktop: block in the Finance card, summary line in the right column. Mobile
(< 600 px): toggle at its natural width above the full-width value field; the summary line wraps like the
other rows. Platform sale: block hidden.

## 7. Test plan

- Server unit (`devis-discount-line.unit.test.js`, 31 tests): percent and amount on base `all`; rounding half up;
  allocation sums to the cent; offered lines and tourist tax excluded; refusal > 100 % and > base; platform
  refusal; legacy `discountPercent` + stay discount; expired devis re-price (percent re-applies, amount
  refused when above base); PDF rows sum to TOTAL TTC with the discount row (FR + EN); the review fixes — a paid line
  stays in the base and every later save succeeds (rule 2), amount and shares stored, lodging = its own share, one negative
  entry, Σ lines = `finalPrice` (rules 7, 17; with and without a discount), the PDF and the stored summary print the stored
  line when the quote is not the stored devis (rule 11), a platform stay sheds its discount with a history line (rule 8).
- Accounting plugin (`accounting-stay-discount-shares.unit.test.js`, 3 tests): the journal credits each family gross less its share
  (rule 18), a discount larger than the lodging never books a negative lodging, a stay without a discount books what it booked.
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
2. **Legacy « Réduction (%) »** — replaced by the new line; stays that use it keep it until set to 0 (rule 14). Whatever its target it lowers the percentage-mode tourist-tax base by its accommodation share, like the new line (D-L2-6, 2026-12-10).
3. **Label** — free, « Réduction » by default (rule 9).
4. **PDF position** — in the totals block, just before TOTAL TTC (rule 11) — not the table row the
   summary recommended.
5. **Reservation** — editable on a direct reservation too (rule 12).
7. **Counts-as-direct channel with a gross entered** (2026-12-09, loop 2 finance-devis-b2, D-L2-2) — yes, it may carry a stay discount, applied after the gross (rule 8, amended).
6. **Percentage tourist-tax base** (2026-12-09, loop-dec finance-devis-6) — the accommodation's share of the discount lowers it, while the cancellation insurance, a covered line, nets to the rate × the discounted accommodation through its own share and its base stays unlowered (rule 2).

## 10. Implementation notes (2026-12-09, revised after the review)

- **Existing engine pieces.** `allocateDiscount` already knew target `all` and a fixed amount (the « Réduction sur » select of the fiche, `discountTarget`,
  `discountAmountCents`). The stay discount of this spec is a separate layer *after* them: the lines keep the amounts as sold, one
  negative line comes off `finalPrice`. The legacy select stays with the legacy « Réduction (%) » field (rule 14), under the same condition.
- **Rule 14 — when the legacy field shows.** It shows when the stay's `discountPercent > 0` and stays on screen until the fiche is left
  (typing 0 does not make it vanish under the cursor); it is gone on the next load once saved at 0.
- **Rule 2 — the base keeps settled lines.** The STAY DISCOUNT step hands the shares' allocation the lines with `settledCents` at 0: paying a deposit spreads
  contribs onto option lines, and a base that dropped them made a percentage shrink or a stored amount be refused on every later save.
- **Rule 7 — what is persisted.** `stayDiscountAmount` and `stayDiscountShares` are rewritten from the quote at every save that writes the stay's money
  **and on a line gesture that pins the stay when the stay has (or had) a discount**: the gesture moves `finalPrice`, so the
  amount, the shares and « Hébergement » follow the quote (the other stay records stay as stored). `quote.stayDiscount.shares` carries them in euros.
- **Refusal from a line gesture.** A gesture (remove, « Offert », line discount) that would leave an amount discount above the base answers 400 without
  `field: stayDiscountValue` and with « Réduction sur le séjour supérieure au séjour restant : à baisser d’abord. » — the sale dialog has no such field
  (loop-dec finance-devis-10). Nothing is written.
- **Live refund register (rule 17 reading).** `refundsController.buildRegister` hands the refundable lines and the per-line collected figures the option and resource
  lines net of the stay's stored shares (`netStayDiscountLines`, as `storedMoneySplit` does): a discounted live stay offers by line exactly what it collected,
  « Hébergement » being `finalPrice − the net extras` (loop-dec finance-devis-3).
- **Rule 5 — shape before figure.** `validateStayFinance` refuses (400, nothing written) a value that is not a finite number or a text (`true`, `[5]`, an object:
  « Montant invalide : saisir un nombre. ») and a mode or label that is not a text (« Réduction sur le séjour invalide. »); `stayDiscountOf` never stringifies
  an array into a label nor reads `true` as 1 (loop-dec finance-devis-7).
- **Rule 17 — stored lines.** « Hébergement » = `finalPrice + options' and resources' shares − options − resources`; the sale detail adds the negative
  `stayDiscount` entry (plan moment, no VAT class of its own: its VAT is the VAT of its amount at the stay's rate, negative). The payment allocations
  follow the contribs, not the line totals, so they are untouched.
- **Rule 18 — accounting.** A family's share is spread over the lines of that family collected before the arrival (a line forced to the complement is billed at
  its sold price by the complement, so it carries no part of the discount). A share no line can carry (every line offered or forced) stays on the accommodation.
- **Replays.** A stored stay whose amount now exceeds the base (a line removed since) replays with no discount; the next save refuses it (rule 16).
  The PDF and the stored summary then print the stored line (rule 11).
- **PDF.** « Sous-total HT » is the rows' own sum when a discount line is printed; the VAT recap is the quote's (net) one when the quote is the stored devis.
