# Fiche payment coverage — the summary says what each payment paid; the banners go

| Field | Value |
|---|---|
| **Status** | Implemented (2026-12-09) |
| **Branch** | `feature/fiche-payment-coverage` |
| **Created** | 2026-12-09 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Maquette** | `docs/specs/2026-12-09-fiche-payment-coverage.html` |

---

## 1. Context

The top of a fiche stacks `Alert` banners above the cards. On a **session fiche** (bain nordique outside a stay,
`client/src/plugins/hourly-resources/OutsideBookingPage.jsx`) that is invoiced and paid, two of them always show
together and say the money state loudly — the one the operator calls « celle qui dit annulé » is
« Facturée, donc à annuler dans Qonto avant de la modifier. Seule la note reste modifiable. »:

- it repeats, word for word, the line the Finance card's invoice block already draws
  (`BookingInvoiceBlock` → `InvoiceToMake`) — the same information twice on one screen;
- next to it, « Encaissé : CB, 45,00 €, le 12/12. » (green `Alert`) gives the payment of a legacy booking,
  while a payment taken through the sale document is said nowhere near the lines it paid.

Meanwhile the « Résumé tarifaire » lists the lines (session, equipment, options, moments « À l'arrivée » / « En fin de
séance », VAT, total) with only « Déjà payé / Reste à payer » at the bottom. A session can be paid in several goes —
a voucher for the session, card at the door for the towels, cash at the end for a drink — and nothing says which
payment settled which line, although the server already stores it, line by line.

### 1.1 Inventory of the banners at the top of a fiche (2026-12-09, `origin/master` 3b151b3e4)

**Session fiche** — `OutsideBookingPage.jsx` L370-381, above `SeanceCard`:

| # | Component / condition | Text | Introduced by | Proposal |
|---|---|---|---|---|
| S1 | `SavedWarning` — `location.state.savedWarning` after a save whose stored price differs from the preview | « Enregistré à 48,00 € — l'aperçu affichait 45,00 €. » | `resource-supplements-total-server-side` | **Keep** (one-off, money; Q7) |
| S2 | `booking.noShow` | « Client absent : la visite est close. » | `outside-booking-fiche-page` §6 | **Remove** — the bar already shows the « Absent » badge (`cardState`) |
| S3 | `error` (an action failed) | the server's message | `outside-booking-fiche-page` | **Keep** (not a status) |
| S4 | `legacyPayment` = `booking.paid && booking.payment.onTheBooks` (a payment recorded on the booking before the sale document existed) | « Encaissé : CB, 45,00 €, le 12/12. » + « Retirer le paiement » | `resource-booking-pricing-and-invoicing` rule 29, kept by `outside-booking-fiche-page` §10 | **Move into the summary** (green lines + its payment chip); the action moves to the Finance card (Q5) |
| S5 | `booking.frozen` = a Qonto invoice not cancelled | « Facturée, donc à annuler dans Qonto avant de la modifier. Seule la note reste modifiable. » | `resource-booking-pricing-and-invoicing` rules 14-19 | **Remove** (duplicate of the Finance card); a discreet « Facturée » badge in the bar subtitle (Q4) |

Inside the Finance card (not at the top, unchanged): « Facture F-… annulée dans Qonto. Une nouvelle peut être créée. »
(`BookingInvoiceBlock`, cancelled invoice), the invoice outcome error, « Facture en attente », the refunds owed.
They carry an action or a legal fact and stay where the invoice is handled.

**Stay fiche** — `client/src/pages/ReservationPage.jsx` L4449-4529 (no invoice, no « encaissé » banner):

| # | Component / condition | Text | Introduced by | Proposal |
|---|---|---|---|---|
| R1 | `Slot reservation.banners` — the intake plugins (`booking-intake`, `gites-de-france-intake`, `airbnb-intake`) | « Rempli depuis le mail… », sender not verified, rent to choose, error | `platforms/*-intake` §4.1 | Keep — one-off, closable, carries choices |
| R2 | `isSupersededReservation` | « Doublon de la réservation n° … » + « Rétablir » | `planning/calendar-property-parity` | Keep — action |
| R3 | admin, `form.bookingConflictAt`, open fiche | « Ces dates chevauchent une autre réservation. » + « Écarter comme doublon » | `reservations/edit-reservation-blocked-by-overlap` | Keep — action (the bar also shows `ReservationConflictBadge`) |
| R4 | `isReservationLocked` | `LOCKED_FICHE_BANNER` / `MID_STAY_EXTRAS_BANNER` + « Déverrouiller cette fiche » | `reservations/admin-unlock-past-reservations` | Kept — a later candidate: a « Verrouillée » badge + the action in the bar |
| R5 | `rereadFailed` | « Fiche non relue après la vente. » + retry | `payments/reservation-payment-ledger` | Keep — error with retry |
| R6 | `pastUnlocked` | `UNLOCKED_FICHE_BANNER` / `UNLOCKED_NEW_FICHE_BANNER` | `reservations/admin-unlock-past-reservations` | Keep |
| R7 | `pastNewReservation && isAdmin` | « L'arrivée est dans le passé… » + « Déverrouiller cette fiche » | `reservations/admin-unlock-past-reservations` | Keep |

The stay's cancelled state is already a chip in the bar (« Annulée le 03/12 », red) — not a banner.

## 2. Goal

On an invoiced, paid fiche, the operator reads the money state in the summary itself: each line a payment settled is
tinted green, and each payment can be picked to see exactly which lines it paid. The top of the fiche no longer
shouts « facturée » or « encaissé ».

## 3. Functional rules

**Top of the session fiche**

1. Banners S2 (« Client absent… »), S4 (« Encaissé : … ») and S5 (« Facturée, donc à annuler… ») are removed from
   the top of the session fiche. S1 and S3 stay.
2. An invoiced booking (`booking.frozen`) shows a neutral `StatusBadge` « Facturée » in the `PageActionBar`
   subtitle, after the card-state badge. Its tooltip (and `aria-label`) is « Facture F-2026-0042 · à annuler dans
   Qonto pour modifier la séance » — the number is the server's `booking.invoice.number`; without one, « Facturée ·
   à annuler dans Qonto pour modifier la séance ». A cancelled invoice shows no badge (the Finance card says it).
3. The legacy payment's « Retirer le paiement » (S4) moves to the Finance card, on the row of that payment, with its
   existing confirmation. Its availability is the server's (`editable`, not invoiced) — unchanged.

**Coverage in the summary**

4. Every priced line of the summary (session, equipment, each option, each line of a moment group) carries the
   server's `coverage`: `{ state, settledCents, totalCents, payments: [{ paymentKey, label, paidAt, amountCents }] }`
   with `state` ∈ `paid` (settled to the cent), `partial` (settled > 0 and < total), `none`, `offered` (offered
   line, nothing to pay). The client never adds, compares or derives a state.
5. `state` is read off the sale document (`line.status` / `line.settledCents`, SETTLEMENT); `payments` off
   `standaloneSale.paidByOf(saleId)` (the `payment_allocations` rows of the document, `lineRef` per line) — one entry
   per payment that filed money on that line, oldest first. A voucher (prepaid) entry carries the instrument's label
   (« Bon BN-2412 »), a money entry the methods of its payment (« CB », « Espèces + CB »).
6. A legacy booking payment (S4: `booking.payment.onTheBooks`, no sale payment) is one entry
   `{ paymentKey: 'booking', label: booking.payment.label, paidAt: booking.payment.paidAt, amountCents }` on the lines
   it paid (the `paidElsewhere` lines of the document, rule 34 of the outside-visit spec).
7. A `paid` line is drawn on a soft success background (`success.soft`), its amount in `success.text`; a `partial`
   line keeps the paper background and says « 20,00 € sur 35,00 € » in a caption under it (Q2); `none` and
   `offered` lines are unchanged.
8. Under a covered line, a muted caption names its payment(s): « CB · 12/12 », « Bon BN-2412 · 08/12 »; two payments
   on one line: « CB · 12/12 + Espèces · 14/12 » (Q3).
9. _(Amended 2026-12-26, loop dec3 hourly-gift-7: the SESSION summary no longer lists them — « Finance » says them once; the stay summary still does.)_ The summary lists the payments under « Déjà payé / Reste à payer » as chips, from the server's
   `summary.payments`: `[{ paymentKey, label, paidAt, amountCents, lineIds }]`, oldest first. Picking a chip marks
   the lines whose id is in its `lineIds` (green kept, outline in `success.main`) and mutes the others; picking it
   again, or another, changes the selection; nothing is written. `lineIds` is the server's.
10. Totals rows (« Total HT », « TVA … », « Total de la séance ») and the bucket total rows are never tinted. A moment
    group whose bucket is fully paid keeps its existing muted total; one still owed keeps its red total (rule 36 of the
    outside-booking spec).
11. While the fiche is dirty, or on a booking still to create, the summary shows no coverage and no payment chips —
    the same condition as today's « Déjà payé » (`!isNew && !dirty && stored`). The draft preview
    (`draftSummary.js`) answers `coverage: null`.
12. A line taken off after it was paid is not in the summary (as today); its money is in the refunds owed of the
    Finance card. A refund never tints a line (loop 2 reservations-calendar-sas-b3, 2026-12-09: `coverageOf` sums the rows filed on a line without its negative
    ones, so a paid line stays « paid » after a partial refund; the Finance card says the refund).

**Stay fiche (same PR, Q1 decided 2026-12-09)**

13. The stay's summary (`PricingSummary`) takes the same `coverage` on each line it draws from the stored ledger, built
    by the same core helper from `payment_allocations` (`documentRef reservation:<id>`, `lineRef` from
    `pricing/lineKeys`). Allocations with no `lineRef` (a settlement or an installment filed on the whole stay)
    cover no line: the payment keeps its own name (« Solde », « Acompte », « Échéance 2 », the methods of a settlement) and
    the server adds `scope` — « Séjour entier », or « Taxe de séjour » when only the tourist-tax line carries it; the chip
    reads « Solde · 04/03 · 50,00 € · Séjour entier » (scope last, lighter) and selects nothing. The per-bucket badges (« Acompte payé »)
    stay. A line's total is its revenue **net of its share of the stored stay discount** (the amount the allocations file for it: the accommodation
    less its share, each option / resource line less its proportional part of its family's share), on the stored summary and on the live quote
    alike, so a settled stay with a stay discount never reads « 300,00 € sur 600,00 € » (loop r2 reservations-calendar-sas-r2-3).
    **Money filed on no line pays the lines for the display** (loop 2 reservations-calendar-sas-b2, 2026-12-09): `coverageOf` allocates it virtually, in
    line order (the order `allocateDocumentPayment` files a payment: each line whole before the next), to the lines their own rows leave open, so a stay
    paid partly by bucket (an acompte, filed per line) and partly by a settlement (several methods, filed on no line) reads every line « paid » and never
    « 90,00 € sur 300,00 € » while « Reste à payer » is 0. Display only: `payment_allocations` is never written (the books read it), the chips and their
    `lineIds` are unchanged (a settlement still names no line and selects nothing), an offered line and a line that brings its own settlement are never paid by it.
    Only STAY money pays a line: the money of a mid-stay note (a `settlement:<id>` of target `midStayNote`, a stay-level `note:<id>` row) is flagged `outsideStay` by the stored summary, stays a listed payment and never pays a line. A settlement or a paid installment files whole on no line, its tourist-tax share included: the tax it carries (a settlement's: `computeTaxTtcForKind` of its parts, the solde or the complement when the tax is routed there; an installment's: the `taxCents` of its frozen `paidSplit`, else computed, at most what it filed on no line) is taken off the pool first (`unfiledFirstCents`), so the tax share never pays an option or a resource of the arrival complement nobody settled. (`payment-coverage.stay-money-only.unit.test.js`) A settlement short of the whole stay therefore tints the first lines « paid » and the next one « partial », and a line unpaid while « Reste à payer » is above 0 never reads « paid ».

14. **A composed stay's live coverage is keyed by property + article** (loop December 2026 r1, privatization-b4, 2026-12-09). The same option sold on two properties is two stored lines; each live option line that names its property takes the line ref of THAT property's stored line (in stored order when a property holds several), never the article's first line, so a payment filed on one property's line is read on that line only. Lines naming no property keep the `opt:<id>` / `res:<id>` key of rule 13. When the stay holds property-scoped stored rows for the article, a live line of a property with no stored row left (added on the fiche and not saved yet, or its rows already used up) gets no `lineRef` and no coverage — it never falls back to `opt:<id>`, which would read another property's payment; the fallback stays only for an article stored without any `propertyId` (older privatizations). (`composed-stay-coverage-property-line.unit.test.js`)

15. **What a line is judged against, and which money pays it** (loop December 2026 r2, reservations-calendar-sas-c1 and -c2, 2026-12-09; completes rule 13). (a) A line's coverage total is **what is due on it**: its catalogue amount less its own discount (pricing-components rule 39) and less the legacy stay-discount share it carries (rule 16), offered = 0, then less the new stay discount's family share (rule 13). Live lines already carry that figure in `totalPrice`; stored lines expose it as `totalPrice` too (the catalogue amount stays in `originalTotalPrice`), which also corrects the stored « Prix hébergement » (the nights, not the nights less a line's discount). (b) **Money filed on no line pays by moment**: a settlement of the acompte or the solde, an instalment (a settlement of one, or its own row) and a stay-level `bucket:deposit|balance` row pay the accommodation and the lines collected before the arrival (`inComplement` = 0); a settlement of the complement, and a `bucket:complement` row, pay the lines forced to the arrival complement (`inComplement` = 1); a settlement of the end of stay, and a `bucket:endOfStay` row, pay the lines collected at departure (`collectAt` = `departure`: a line sold during the stay, or moved to the end of stay) first, then the complement's; a line's moment reads `collectAt` before `inComplement`, so a departure line is never a pre-arrival line, whatever its place in the sort order (loop 2 r2 second pass: money for the end of stay paid no line sold during the stay, and pre-arrival money poured onto it). Pre-arrival money the allocations filed on a departure line, and what a moment's money pays beyond its own lines (a stay discount's share moved between families by a sale, a rounding), pay the lines still open once every moment has paid its own; a stay discount's share carries no departure line (what no line can carry goes back to the accommodation), as it carries no complement line; a settlement mixing pre-arrival and complement moments, or an unknown payment, pays any line; note money pays nothing (rule 13). The tourist-tax share of a settlement is taken off the pool of its own moment first. What the allocations filed on a line beyond what is due on it (a stay discount's share does not follow the contributions an acompte was filed by) joins the pool of that line's moment, so « Reste à payer » 0 never leaves a line partly paid. Display only: `payment_allocations` is never written. Proved generatively: `payment-coverage.sequences.unit.test.js` (seeded random sequences, judged after every step).

15b. **A line collected at departure is never named by the arrival complement** (loop 2 r3, reservations-calendar-sas-d1, 2026-12-10; completes rule 15). A line
    forced to the arrival then moved to the departure (`collectAt: 'departure'`, `inComplement` kept at 1), and a sale during the stay on a platform stay
    (CanalRev / CanalPlat / CanalOwner store it `inComplement = 1`), are the end-of-stay's: the frozen split of the complement
    (accounting-books-the-money-collected rule 16) weighs each forced line by its total less its mid-stay share, so no `bucket:complement` money is
    filed on them. Their coverage reads « none » until the end of stay is collected, and the arrival line reads « paid » once the complement is.
    Tests: `complement-split-departure-line.unit.test.js`; the generative harness `payment-coverage.sequences.unit.test.js` now draws the platform, « taxe en
    complément » (40 %) and a move to the departure (`toDeparture`, before the complement is collected).
    *Amended 2026-12-10 (loop 2 r4, reservations-calendar-sas-e1 / -e2):* (1) the sale detail and the gestures read the same « paid » as the coverage (pricing-components rule 37): the harness
    tries `toDeparture` after the complement too, whatever the way it was paid. (2) A negative share of a payment — the tourist tax that fell after the solde, written as a `bucket:complement`
    row of −996 next to +4000 on the accommodation — lowers that payment's chip (`coverageOf` adds up the rows of a payment with their sign: 30,04 €, not 40,00 €) and pays no line.
    (3) The tourist tax collected beyond what the stay now declares (`surplusCents`, from `storedSummary`) pays the lines still open after every moment paid its own, as the next entry netted
    it, so « Reste à payer » 0 never leaves the accommodation « partiel » (owner-mode platform 690, tax forced to the complement 640). The generator draws a party corrected after a payment
    (`party`, on a percentage-tax property of the pool, so a child really lowers the tax: the per-person properties exempt children and never move it); `toDeparture` is a floored family (a refused `LINE_PAID` move counts, nothing moved); the tax-fall shape is floored as `party-tax-fall`; invariant D is judged against the ledger's own rows, and the pre-arrival invariant A stops after a party change (the price may have risen). A refund of the tax line never lowers the surplus (only a payment's rows count: rule 12). The seeds that fail on the code before the fix (31337053, 9100187, 5000109) are replayed alone by `payment-coverage.sequences.pinned.unit.test.js`. Tests:
    `payment-coverage.tax-fall.unit.test.js`, `payment-coverage.sequences(.b).unit.test.js`.

**Edge cases**
- Session paid by a voucher for the session and card at the door for two towels → session line green « Bon BN-2412 ·
  08/12 », towels green « CB · 12/12 »; chip « CB » selects the towels only.
- One card payment covering the whole document → every line green, one chip; selecting it selects every line.
- Partial payment of a line (shortfall kept due) → `partial`, caption « 20,00 € sur 35,00 € » + « Espèces · 12/12 ».
- Offered line → `offered`, never green (nothing was paid), no caption.
- Invoice cancelled in Qonto, payment kept → no « Facturée » badge, lines stay green, the Finance card says
  « Facture … annulée dans Qonto ».
- Absent client (no-show) with a voucher already taken → « Absent » badge, session line green.

---

## 4. Architecture

> Fat backend: the coverage (state, payments per line, lines per payment) is shaped by the server; the client renders
> a background, a caption and a selection held in local state.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/payments/utils/` | `server/src/domains/pricing/utils/paymentCoverage.js` | C | Pure: `coverageOf({ lines, allocations, extra })` → `{ byLine: Map<ref, coverage>, payments }` from document lines (`id`, `ref`, `status`, `settledCents`, `totalCents`, `offered`) and `paidBy`-shaped rows (`lineRef`, `amountCents`, `paymentKey`, `label`, `paidAt`); shared by the session and the stay. `coverage.lineId` is the line's id, or its ref while it has none (a line paid on the booking, every stay line) |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/standaloneSale.js` | — | Unchanged: `paidByOf(saleId)` is the source (already per line, per payment) |
| core module registry | `server/src/plugins/sdk` server side | T | Exposes `paymentCoverage` as a core module — SDK 2.69.0 (`server/src/plugins/sdk/index.js`, `server/src/plugins/sdk/coreModules.json`, `server/src/plugins/sdk/coreModuleHistory.json`, `server/src/plugins/sdk/version.js`); `hourly-resources` 1.33.0 requires `^2.69.0` |
| plugin model | `server/src/plugins/hourly-resources/summaryFigures.js` | T | Accepts `coverage` (from `paymentCoverage`) and attaches it to `session`, `equipment`, `options[]`, `buckets[].lines[]`; adds `payments` |
| plugin model | `server/src/plugins/hourly-resources/ficheModel.js` | T | `summaryOf` passes `paidByOf(saleId)` and the legacy booking payment (rule 6) |
| plugin model | `server/src/plugins/hourly-resources/draftSummary.js` | T | `coverage: null`, `payments: []` on a draft (rule 11) |
| plugin model | `server/src/plugins/hourly-resources/visitBuckets.js` | T | Bucket lines carry `ref` next to `lineId`, so coverage maps a bucket line without a second lookup |
| same PR `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/storedSummary.js` (+ `reservationsController.calculatePrice`) | T | Stay fiche: per-line `coverage` (`optionLines[]`, `resourceLines[]`, `accommodationCoverage`) and `payments` on the stored summary, from `paymentLedger.allocations(id)`; each line carries its `lineRef` |

No route, no controller, no migration: `GET /api/resource-bookings/:id/fiche` (`fiche.summary`, the payload of `pageOf`) carries the new
fields.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/components/fiche/` | `client/src/components/fiche/SummaryRows.jsx` | T | `SummaryRow` accepts an optional `coverage`; the generic `CoverageFrame` (any line: session rows, bucket lines, the stay's option rows) renders rule 7-8 (tint, caption) and reads the picked payment from `CoverageContext`, which `SummaryCard` provides (it holds the selection: the lines are rendered before the chips, so the chips cannot be the provider) |
| `client/src/components/fiche/` | `client/src/components/fiche/PaymentCoverageChips.jsx` | C | Generic: the payment chips of a summary, single selection through `CoverageContext`; used by the session summary and the stay summary |
| `client/src/plugins/sdk` (client) | `sdk` index, `LazyFicheComponents`, `ficheBundle` | T | Export `CoverageFrame` and `PaymentCoverageChips` |
| plugin page | `client/src/plugins/hourly-resources/OutsideBookingPage.jsx` | T | Removes S2, S4, S5; adds the « Facturée » badge (rule 2) |
| plugin component | `client/src/plugins/hourly-resources/ResourceBookingMoney.jsx` | T | `SessionSummary` / `BucketGroup` wrap each line in `CoverageFrame`; chips under « Reste à payer »; `FinanceCard` gets the legacy payment row (`data-testid="legacy-payment"`: « CB · 04/03 · 60,00 € ») with « Retirer le paiement » (rule 3) |
| same PR | `client/src/components/PricingSummary.jsx` | T | Stay fiche, stored mode only: the accommodation, option and resource rows are wrapped in `CoverageFrame`; the chips sit above « Acompte » |

**Component reuse declaration**

| Category | Components | Notes |
|---|---|---|
| Consumed | `PageActionBar`, `StatusBadge`, `SummaryCard`, `SummaryRow`, `SummaryGroupLabel`, `OfferedAmount`, `FicheLayout`, `ConfirmDialog` | |
| Created (generic) | `PaymentCoverageChips` | Every fiche summary that shows paid lines (session and stay, gift voucher detail later) |
| Specific | — | |

### 4.3 API contract

`GET /api/resource-bookings/:id/fiche` → `fiche.summary` gains:

```json
{
  "session": { "lineId": 81, "…": "…", "coverage": { "state": "paid", "settledCents": 4500, "totalCents": 4500,
               "payments": [{ "paymentKey": "standalone-payment:12", "label": "Bon BN-2412", "paidAt": "2026-12-08", "amountCents": 4500 }] } },
  "options": [{ "lineId": 82, "…": "…", "coverage": { "state": "partial", "settledCents": 2000, "totalCents": 3500, "payments": ["…"] } }],
  "buckets": [{ "key": "arrival", "lines": [{ "lineId": 83, "ref": "line:83", "…": "…", "coverage": { "…": "…" } }] }],
  "payments": [{ "paymentKey": "standalone-payment:12", "label": "Bon BN-2412", "paidAt": "2026-12-08", "amountCents": 4500, "lineIds": [81] }]
}
```

`coverage` is `null` and `payments` `[]` on a draft. Backward-compatible addition; no consumer outside this repository.

---

## 5. Data model

None. `payment_allocations` (`lineRef` per line) and the sale payments already hold everything; nothing is written.

## 6. UI / UX

- **Bar:** « Modifier la séance » · [Payé] [Facturée] (neutral soft badge, tooltip rule 2) · client centred.
- **Summary:** paid lines on `success.soft`, radius 1 (14 px) inset `px: 1`, amount `success.text` 600; caption
  `caption` muted « CB · 12/12 ». Under « Reste à payer »: the chips (`StatusBadge`-sized, outlined, selected =
  `success.soft` + 1 px `success.main`), « Paiements » as `SummaryGroupLabel`. Tint change 150 ms ease-out, none under
  `prefers-reduced-motion`.
- **xs:** the summary lives in the sticky total bar's sheet: same rows; chips wrap; each chip ≥ 44 px tall on touch.
  **md:** same as xs (one column). **lg:** right column.
- Copy: « Facturée », « Paiements », « 20,00 € sur 35,00 € », « Séjour entier » / « Taxe de séjour » (scope of a stay payment, after the amount). No text on the mechanics.

## 7. Test plan

### Server unit tests (one file per subject)

- [x] (2026-12-10, loop 2 r4) `payment-coverage.tax-fall.unit.test.js` (4: chip signed 30,04 / 80,04 / 37,60, end of stay carrying the fall on two shapes) and the harness's `party` step (a child added after a payment) — rule 15b.
- [x] (11) `server/src/tests/payment-coverage.unit.test.js` — rules 4-5, 12: paid / partial / none / offered; two payments
      on one line; one payment on three lines; refund rows ignored; lines in document order, payments oldest first.
- [x] (6 + 4) `server/src/plugins/hourly-resources/tests/fiche-payment-coverage.summary.unit.test.js` and `…voucher.unit.test.js` — rules 4-6, 9-11 on
      `pageOf`: voucher + card at the door; legacy booking payment (`paymentKey: 'booking'`); draft → `null`; bucket lines carry `ref` and `coverage`.
- [x] (8) Stay fiche: `server/src/tests/fiche-payment-coverage.stay.unit.test.js` — rule 13, a payment with no `lineRef` keeps its name + `scope` « Séjour entier »; « Échéance 1 / 2 »; tourist-tax-only → « Taxe de séjour ».

- [x] (2) `server/src/plugins/domain-privatization/tests/composed-stay-coverage-property-line.unit.test.js` — rule 14: a composed stay's live coverage is keyed by property + article (the same option on two properties, paid in order)
- [x] (3) `server/src/tests/payment-coverage.scope.unit.test.js` — rule 13: `scope` is opt-in (`wholeScope`, `scopes`).
- [x] (2026-12-09, loop 2 r2) `payment-coverage.line-discount.unit.test.js` (3: own discount, legacy « Réduction % » extras / all, paid live and stored) and `payment-coverage.pool-by-moment.unit.test.js` (5: split solde, acompte + split solde, instalment, complement control, `coverageOf` pools) — rule 15; `payment-coverage.sequences.unit.test.js` (400 seeded sequences, invariants A-E after every step; bucket or split payments of acompte, solde, complement and end of stay, instalment plans, sales during the stay) — rules 12, 13, 15; `payment-coverage.departure-lines.unit.test.js` (3: end of stay pays a departure line, a solde split does not pour onto one, `coverageOf` pools) — rule 15b; plugin `domain-privatization/tests/payment-coverage.sequences.composed.unit.test.js` (60 composed stays: one article on one or both properties, bucket or split payments, instalment plans, live == stored line by line).
- [x] (2026-12-10, loop 2 r3 suites-ci-d1) rules 12-13: the 400 seeded runs of the generative harness are split over `payment-coverage.sequences.unit.test.js` and `payment-coverage.sequences.b.unit.test.js` (200 runs each, under the 60 s file cap; generator `paymentCoverageSequencesHarness.js`, `COVERAGE_BASE` explores another block of seeds). `discount`, `refund`, `deposit`, `installment` and `plan` are drawn more often and every exploration floor is 4 % of the file's runs, so the default seed and the bases 9100001, 4242, 555, 5043 and 8025 all hold.
- [x] (2026-12-10, loop 2 r4 suites-ci-e2) the two halves ran 59,98 s / 58,61 s on the CI runner against the 60 s cap: the 400 runs are now split over FOUR files (`payment-coverage.sequences.unit.test.js`, `.b`, `.c`, `.d`, 100 runs each, about 15 s on the runner); every exploration floor is 1 % of the file's runs (at least once per file), a stay refused at creation judges no step, `plan` is drawn more often so `installment` keeps its floor; the default base and the bases 4242000, 9100087 and 31337000 hold on the four files. The pinned seeds replay in `payment-coverage.sequences.pinned.unit.test.js`.

### Client tests (one file per subject)
- [x] (9) `client/src/components/fiche/__tests__/SummaryRows.payment-coverage.test.jsx` — rules 7-9: background and caption
      from `coverage`, chip selection marks the `lineIds` and mutes the others, second click clears.
- [x] (8) `client/src/plugins/hourly-resources/__tests__/OutsideBookingPage.top-banners.test.jsx` — rules 1-3: no S2/S4/S5,
      « Facturée » badge + tooltip, « Retirer le paiement » in the Finance card.
- [x] (4) `client/src/plugins/hourly-resources/__tests__/OutsideBookingPage.payment-coverage.test.jsx` — rule 11: dirty fiche hides coverage and chips.
- [x] (1) `client/src/pages/__tests__/ReservationPage.payment-coverage-dirty.test.jsx` — rule 11: a locked (started) stay shows coverage while pristine, none once dirty.
- [x] (2) `client/src/plugins/hourly-resources/__tests__/OutsideBookingPage.sale-paid-invoice.test.jsx` — rule 3: a session paid by its sale still offers « Créer la facture » (also after a cancelled invoice).
- [x] (1) `client/src/components/fiche/__tests__/PaymentCoverageChips.scope.test.jsx` — rule 13: the chip's scope.
- [x] (5) `client/src/components/__tests__/PricingSummary.payment-coverage.test.jsx` — rule 13 on the stay's summary.

### Manual UI verification
- [x] (2026-12-09, Playwright 390 / 900 / 1280, no horizontal scroll) Invoiced + paid session (voucher + card): ≤600 (sheet), ~900, ≥1200 — no banner at the top, green lines, chips select.
- [x] (unit-tested, not driven in a browser) Legacy paid booking: « Retirer le paiement » from the Finance card, confirmation, lines lose their green.
- [x] (e2e outside-visit, outside-booking-fiche, stored-summary: 16 passed) Regression: arrival / departure SAS of a session, Finance ledger « Modifier ».

## 7bis. Implementation notes (2026-12-09)

Deviations forced by the code, none touching the decisions of §9:

- **The selection lives in `SummaryCard`**, not in `PaymentCoverageChips`: the lines are drawn before the chips, so the chips cannot be the context's provider. A payment that disappears from the list (taken back, fiche re-read) clears the selection.
- **Line keys.** `coverage.lineId` / `summary.payments[].lineIds` use the line's id; a line with no id (the session paid on the booking, all stay lines — three tables share ids) is named by its ref (`line:reservation_options:5`).
- **Stay labels.** `payment_allocations` of a stay carry no method: a bucket payment reads « Acompte », « Solde », « Complément d’arrivée », « Complément de fin de séjour », a note « Note du séjour », an installment « Échéance », a settlement the methods of its tenders (« CB », « Espèces + CB »); a payment filed on no line keeps that name and carries `scope` « Séjour entier » (« Taxe de séjour » when only the tourist-tax line holds it); installments read « Échéance N » (their `number`) when the plan has several. The tourist-tax line carries no coverage (its row has several shapes); its money stays in the chips.
- **Legacy booking payment** (rule 6): the entry `booking` is added for any payment recorded on the booking, a caisse-interne one included (its label says « (caisse interne) »); only « Retirer le paiement » stays limited to `onTheBooks`.
- **The stay fiche shows the LIVE quote unless the stored money drifted** (`storedDrift`), so the coverage is attached to both: `buildStoredSummary` (stored mode) and `attachLiveCoverage` on the `calculate-price` answer of a stored stay (lines matched to their `lineRef` by `lineRefsByKey`), and `PricingSummary` draws it when `mode === 'stored'` or `showCoverage` (the page passes `!showLiveMoney && !isDirty`: nothing edited, locked fiche included). A line the quote cannot match to a stored line has none.
- **« Créer la facture »** (rule 3) depends on the sale's payment (`paid` and `onTheBooks`), never on the `booking` entry; only the **« Retirer le paiement » row** shows only when the server lists the entry `booking` in `summary.payments`: a payment of the sale document is the sale's, never taken back from there.
- **Chip text** is « label · dd/mm · amount » (the maquette's), not « label » alone.
- **Server tests** are split in two plugin files because the voucher fixture (`outsideBookingFixture`) and the fiche fixture (`ficheFixture`) cannot share a process: `fiche-payment-coverage.voucher.unit.test.js` (voucher + card) and `fiche-payment-coverage.summary.unit.test.js` (legacy booking payment, partial, offered, draft).
- « Facturée, donc à annuler… » still reads inside the Finance card (the invoice block's own line, kept): only the copy at the top is gone.

## 8. Out of scope

- Any change to how payments are allocated (SETTLEMENT, `payment_allocations`) — read only.
- The Finance card's invoice block and its alerts (cancelled invoice, pending, address) — they stay.
- Stay fiche banners R1-R3, R5-R7 — they carry actions or one-off events.
- The planning cards, the guest app, the PDF/e-mails.

## 9. Open questions

None. Resolved on 2026-12-09 by the operator:
- Q1 — Scope: **the session fiche and the stay fiche in the same PR** (not the recommended split).
- Q2 — A partly paid line: no tint, caption « 20,00 € sur 35,00 € ».
- Q3 — The payment of a line: caption always visible (« CB · 12/12 »).
- Q4 — The invoice status: « Facturée » badge in the bar.
- Q5 — « Retirer le paiement » of a legacy payment: in the Finance card, on the payment's line.
- Q6 — « Client absent » banner: removed (the bar's « Absent » badge says it).
- Q7 — « Enregistré à … — l'aperçu affichait … »: kept as a banner.

