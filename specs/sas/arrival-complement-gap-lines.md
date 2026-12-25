# Arrival complement gap — itemised line by line

| Field | Value |
|---|---|
| **Status** | Implemented (2026-12-15) |
| **Branch** | `feature/complement-breakdown` |
| **Created** | 2026-12-15 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

When the acompte and the solde are paid and the stay total rises afterwards (a guest added, an option's
units grown), the engine puts the difference in the arrival complement: the **auto-gap**
(`autoGapBetweenDepositAndBalance`, `server/src/domains/pricing/utils/pricing/schedule.js`). Every reader then
shows that gap as **one opaque line**, « Complément d'arrivée · 60,40 € »:

- the fiche's complement detail (`FinanceSection` → `ComplementDetail`, fed by the engine's `complementDetailLines`
  from `server/src/domains/pricing/utils/pricing/settlement.js`);
- the sale detail (`saleDetail`'s `arrivalAdjustment` line, kind `adjustment` → `remainder`, pricing-components rule 91);
- the guest e-mails and the SAS recap (`arrivalComplementDetailFromReservation`, `emailContextBuilder`);
- the adjustment field's ventilation (`complementAdjustment`, `splitComplementByPoste`): the whole gap is read as
  **accommodation**, so its floor is the whole gap and the tourist tax and options inside it are booked under
  « Hébergement » on the fiche.

Yet the books already know better: when the complement is collected, `computeComplementPaidSplit`
(`contribSplit`) cuts it per line from what each line bills now minus what the acompte and solde contributed
(`*AcompteContribTtc`, `*SoldeContribTtc`).

**Case that triggered this (prod, stay 202611001, Granja, 24–26/12/2026).** The solde of 1 732,20 € was quoted
for 10 guests; on 01/11 a 9th adult was added (11 guests, 10 included); on 03/11 the guest paid the 1 732,20 €.
The complement shows « Complément d'arrivée 60,40 € » with nothing else. Per line:

| Line | Billed now | Covered by the solde | Gap |
|---|---|---|---|
| Accommodation (extra guest 25 € × 2 nights) | 1 473,00 € | 1 423,00 € | 50,00 € |
| Linge de toilette (11 × 8 €) | 88,00 € | 80,00 € | 8,00 € |
| Taxe de séjour (1,20 € × 9 adultes × 2 nuits) | 21,60 € | 19,20 € | 2,40 € |
| **Total** | | | **60,40 €** |

## 2. Goal

The operator (and the guest, in the e-mails) sees **what** the arrival complement collects when it comes
from a rise after the solde was paid — one line per thing that rose, with its units — instead of a single
unexplained amount.

## 3. Functional rules

1. **One reading of the gap.** The auto-gap of the arrival complement is itemised by one pure function: for each
   line the plan billed (accommodation, each non-offered option, custom line and resource **not** routed to the
   complement, the tourist tax kept in the plan), its gap part = what it bills now − (its acompte contribution +
   its solde contribution), part sold mid-stay excluded (mid-stay rule §3.3), kept when > 0. It is the reading
   `contribSplit` already applies at collection; the books' frozen split is computed by the same function, so the
   fiche, the e-mails and the books cannot disagree.
2. **The lines sum to the gap.** When the itemised parts fall short of the gap by more than 2 cents (a price edited
   by hand, a discount, a stay without contribution snapshots), the unexplained rest stays a « Complément
   d'arrivée » line — for the rest only. When they exceed it (a fall elsewhere), no itemisation: today's single line.
   A rounding rest of ± 2 cents goes to the largest line, which then drops its arithmetic (`detail`): the lines always
   sum to the gap exactly, in every reader.
3. **Accommodation line label** _(Q1, owner 2026-12-15)_: « Voyageur supplémentaire » with
   `k × 25 € × 2 nuits` when the accommodation gap is exactly k × the extra-guest unit price × the nights
   (k ≤ the stay's extra-guest count, per-night unit), else « Hébergement » with « écart avec le solde réglé ».
4. **Option, custom line, resource lines** keep their own label; the units are shown when the gap divided by the
   unit price is a whole number (« Linge de toilette · 1 × 8 € »), else the amount alone.
5. **Tourist tax line** is « Complément de taxe de séjour » (the label rule 91 already uses), with
   « 1,20 € × 1 adulte × 2 nuits » when the gap divides exactly by rate × nights, else the amount alone.
6. **Everywhere the complement is itemised** reads these lines _(owner, 2026-12-15: « cet affichage doit apparaître
   lorsqu'on clique sur détail dans la page de résa, il faut aussi faire apparaître cette information dans le détail
   du sas d'arrivée pour le complément »)_:
   - the reservation fiche, in the complement row's « Détail » fold (`ComplementDetail`), the merged check-out
     complement card included (the gap lines keep their `detail`);
   - the sale detail: it carries the gap lines as `arrivalGapLines` (what the e-mails read). Its line list splits the
     `arrivalAdjustment` line into them only when that adjustment is the whole gap; when the plan lines already carry
     the money (a stay with a stored plan bucket, such as 202611001) the list adds nothing, which would count it twice;
   - the **arrival SAS**: its complement detail (`planArrivalSas` lines, `group: 'existing'`) lists the gap lines,
     which it does not list at all today; they are read-only there (`offerable: false`) — lowering or offering them
     stays the fiche's adjustment field (rule 7);
   - the J-2/J-1 e-mails (FR and EN, system labels localised as today).
7. **Adjustment field ventilation** (adjustable-complement-amounts §3.6): the floor becomes accommodation share +
   tax share of the itemised gap; the option shares become « Prestations » and may be lowered or offered like any
   prestation. For 202611001: floor 52,40 € instead of 60,40 €. Once the operator adjusts, the ventilation and the
   floor are still read from the **auto** amount (the stored `complementAllocation.auto`): the cut falls on the
   prestations, accommodation and tax keep their shares. The adjusted complement's own detail stays one line, as today.
8. **Books unchanged.** The frozen split written at collection (`complementPaidSplit`) is byte-identical to today's
   for every stay (the function is extracted, not changed). A complement already collected is never re-itemised.
9. **Stays concerned** _(Q2, owner 2026-12-15)_: every stay whose arrival complement is not collected yet, old stays
   (`readsSaleLines = 0`) included: this is a presentation correction, no amount moves.

### 3.1 The rest of an installment plan, and its tourist tax _(owner, 2026-12-15, stay 202610002 Veillas)_

Case: a plan of 3 × 603 € = 1 809 € (the stay price) on a stay of 1 834,20 €, closed; the 25,20 € left for the
arrival is, for the guest, exactly the tourist tax (1,20 € × 7 adultes × 3 nuits). Today the fiche reads
« Reste de l'échéancier 25,20 € » and the books read it as stay money: `taxShares` spread the whole tax over the
**scheduled** installments (1 809 €), so the three paid installments already booked 8,40 € of tax each (frozen
`paidSplit`, months possibly sent to the accountant). Owner: « je veux que ce soit réglé pour toutes les prochaines
correctement » — choices « Séjour d'abord, taxe en dernier » and, for Veillas, « Afficher Taxe de séjour, compta
inchangée ».

10. **Stay first, tax last** (amends direct-installments rules 39 and 59). An installment collected from now on books
    its money to the stay first and to the tourist tax only for what goes beyond the stay: walking the plan in
    order, an installment's tax share = min(its amount − its stay share, tax total − tax already booked), its stay
    share = min(its amount, stay total − stay already covered), where « already » counts the **frozen** splits of
    the installments collected before (whatever rule booked them) and the shares of the earlier scheduled ones. A
    full plan therefore books the tax in its last installment(s); a plan that stops at the stay price books none.
    One function gives these shares to every reader that used `taxShares`: the frozen split at collection
    (`installmentPaidSplit`), the payment-link VAT basket, the accounting export, the cancellation and the quote's
    installment deposit. A split already frozen never moves.
11. **The rest at the arrival** books as tax = tax total − tax the paid installments booked (frozen), capped by the
    rest; the remainder of the rest stays stay money, pro rata of the stay buckets as today (rule 59). Veillas:
    25,20 − 25,20 = 0 → the rest stays stay money, exactly as the months already sent say.
12. **What the screens and e-mails say** is the guest's arithmetic: of the rest R, the part min(R, tax total −
    max(0, paid − stay total)) is the tax — line « Taxe de séjour » with « 1,20 € × 7 adultes × 3 nuits » when it
    divides exactly (rules 4-5) — and the remainder keeps the line « Reste de l'échéancier ». Fiche « Détail »,
    arrival SAS, check-out card and J-2/J-1 e-mails (FR/EN) read it. Each line also carries the **bucket the books
    use** (rule 11): the adjustment field's floor and ventilation (rule 7) read that bucket, never the label, so a
    stay like Veillas (label tax, books stay) is never booked as tax twice. For every plan collected under rule 10
    the label and the bucket agree.

    *Shape of the lines (implementation):* the tax part is a `planTax` line (key `gap:planTax`, label « Taxe de séjour » / « Tourist tax »),
    of its own kind so it is never taken for the auto-gap (`gapTax`, « Complément de taxe de séjour »): the sale detail's e-mail path lists it with the rest, once, and the gap lines never carry it; its `bucket` is the books' poste, or `postes` (`{ tax, accommodation }`) when
    the books split that one line (a plan partly frozen under the proportional rule).

### 3.2 The fiche's preview reads the custom lines' contributions _(owner, 2026-12-18, stay 202611001)_

13. **A stored stay's preview prices its custom lines with their contributions.** The fiche's quote
    (`POST /reservations/calculate-price` with a `reservationId`) carries onto the posted custom lines the acompte
    and solde contributions their stored rows hold (`carryStoredCustomContribs`, the save's own function, after the
    numbering of repeated labels), whatever the request says. Without them a custom line paid in the solde read as
    wholly due, the parts exceeded the gap (rule 2) and the fiche showed one « Complément d'arrivée » line: on
    202611001 the « Option chambre supplémentaire » (130 €, paid on 03/11) turned 60,40 € into 190,40 € of parts.
    A new stay (no `reservationId`) has no stored line: nothing is carried.
14. **Amounts aligned right.** In the complement row's « Détail » fold (`ComplementDetail`) each line is
    label (with its `detail`) on the left and amount on the right, on one row; on `xs` the label wraps and the amount
    stays on the right, never under it.

**Edge cases:**
- Gap and lines forced to the complement together → the forced lines are listed as today, then the gap lines.
- Closed installment plan (« Reste de l'échéancier », rule 58) → split by rules 11-12 (tax part, stay part); not mixed with the auto-gap lines.
- Plan collected partly before and partly after this change → rule 10 counts the frozen splits first; the total tax booked never exceeds the tax.
- Line offered after the solde → offered lines are not gap lines (0 €).
- Platform stay with « Voyageurs ajoutés » (rule 91) → unchanged; this spec only reads the direct auto-gap.
- Complement deferred to check-out → the merged check-out complement lists the same gap lines.
- Party lowered after the solde (trop-perçu, refunds rule 34) → no gap, nothing itemised.
- Party or price lowered, the trop-perçu refunded, then raised back (2026-12-25, loop dec3 tourist-tax-1) → the gap is the refunded amount (the paid buckets hold what they collected less that refund; refunds rule 36 reading); the gap reads each poste (accommodation, tax, options, resources) net of the refunds on the trop-perçu already given back on it (`overpaymentGivenBackCents`), so the fiche, the SAS lines and the adjustment name a refunded tax as « Complément de taxe de séjour » like the books; what cannot be named keeps the « Complément d'arrivée » remainder line.

---

## 4. Architecture

Coordinated on 2026-12-15 with the architecture-boundaries session: paths below are those of `origin/master`
after #1333; no new upward import, no SQL outside models, no file above 1 500 lines
(`docs/architecture/baseline.json` must not grow). The pure function lives in `catalogue`, the lowest of its
consumers, so `pricing`, `reservations` and `emails` import it downward.

### 4.1 Server side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `utils/` | `server/src/domains/catalogue/utils/complementGapLines.js` | C | Pure: lines + contributions + gap → itemised gap lines `{ kind, key, label, detail, qty, unitPrice, amount, bucket }` and the unexplained rest (rules 1-5) |
| `utils/` | `server/src/domains/pricing/utils/pricing/settlement.js` | T | `complementDetailLines`: the gap's « Complément d'arrivée » line replaced by the itemised lines |
| `utils/` | `server/src/domains/pricing/utils/pricing/steps/settlement.js` | T | Builds the gap basis from the live lines and `gapContribs` (the engine's input), hands it to `planSettlement` |
| `utils/` | `server/src/domains/pricing/utils/pricing/steps/loadStay.js` | T | Passes `gapContribs` (what the acompte and the solde captured of the accommodation and the tax) into the context |
| `utils/` | `server/src/domains/reservations/utils/reservationQuoteContext.js` | T | `scheduleQuoteInputs` reads `gapContribs` from the stored stay |
| `utils/` | `server/src/domains/reservations/utils/complementGapBasis.js` | C | Builds the gap basis of a stored stay (lines, accommodation, tax, extra-guest facts) for `getByIdWithDetails` |
| `utils/` | `server/src/domains/reservations/utils/saleDetail.js` | T | `arrivalAdjustment` split into the itemised lines (rule 6); `arrivalGapLines` carries them when the plan lines already hold the money; `arrivalComplementLines` maps them |
| `utils/` | `server/src/domains/reservations/utils/extraSale.js` | T | Hands the stored stay's gap lines to the sale detail (`stored.gapLines`) |
| `models/` | `server/src/domains/reservations/models/reservationsModelShared.js` | T | `arrivalComplementDetailFromReservation` lists the itemised lines (e-mails, SAS, check-out complement) |
| `models/` | `server/src/domains/reservations/models/reservationsSasPlanModel.js` | T | `planArrivalSas` lists the gap lines in the arrival SAS complement detail, read-only (rule 6) |
| `models/` | `server/src/domains/reservations/models/reservationsDetailsModel.js` | T | Attaches `complementGapBasis` and, for a closed plan that carries tax, `installmentsBookedTaxCents` (through the payment ledger port) to the loaded stay; `complementAdjustment` floor and ventilation follow the itemised lines (rule 7) |
| `models/` | `server/src/domains/reservations/models/reservationsExtrasModel.js` | T | `syncComplementAllocation` and `complementAdjustmentFloor` itemise against the auto amount (rule 7) |
| `utils/` | `server/src/domains/reservations/utils/checkoutComplement.js` | T | The merged check-out complement keeps the gap lines' `kind` and `detail` |
| `controllers/` | `server/src/domains/reservations/controllers/reservationsQuoteController.js` | T | The preview of a stored stay carries the stored custom lines' contributions (rule 13) |
| `utils/` | `server/src/domains/reservations/utils/complementAllocation.js` | T | `POSTE_BY_KIND` knows the gap line kinds (`gapAccommodation`, `gapOption`, `gapResource`, `gapTax`) |
| `utils/` | `server/src/domains/reservations/utils/complementPaidSplit.js` | T | `contribSplit` delegates to the pure function — output unchanged (rule 8) |
| `utils/` | `server/src/domains/emails/utils/emailContextBuilder.js` | T | Localised labels/detail of the new kinds |
| SDK | `server/src/plugins/sdk/coreModules.json` | T/— | Only if `complementAdjustmentFloor`'s signature changes (it should not): then SDK bump |

**Rules 10-12 (installment plan rest and its tax):**

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `utils/` | `server/src/domains/pricing/utils/installmentPlan.js` | T | `taxShares` becomes « stay first, tax last », aware of the frozen splits already collected (rule 10) |
| `utils/` | `server/src/domains/payments/utils/installmentPaidSplit.js` | T | The split frozen at collection uses the rule-10 shares |
| `controllers/` | `server/src/domains/payments/controllers/paymentsController.js` | T | Installment link VAT basket from the rule-10 shares |
| `utils/` | `server/src/domains/finance/utils/accounting/accountingOutput.js` | T | Export reads the same shares (frozen split first) |
| `utils/` | `server/src/domains/reservations/utils/cancelReservation.js` | T | Same shares |
| `utils/` | `server/src/domains/pricing/utils/quoteInstallmentDeposit.js` | T | Same shares |
| `utils/` | `server/src/domains/reservations/utils/complementPaidSplit.js` | T | `complementTaxCents` / `planRestSplit`: the rest books as tax what the paid installments did not (rule 11) |
| `utils/` | `server/src/domains/pricing/utils/pricing/settlement.js` | T | The engine's « Reste de l'échéancier » line splits into a tax line and a rest line, each with its books bucket (rule 12) |
| `models/` | `server/src/domains/reservations/models/reservationsModelShared.js` | T | Same split in the stored reader (e-mails, SAS, check-out card) |
| `utils/` | `server/src/domains/reservations/utils/complementAllocation.js` | T | Postes read a line's books `bucket` before its kind (rule 12) |
| `utils/` | `server/src/domains/catalogue/utils/complementGapLines.js` | T | `planRestLines`: pure — the rest R split into the « Taxe de séjour » line (kind `planTax`, key `gap:planTax`, with its `detail`) and the rest, each carrying the books' `bucket` (or `postes` `{ tax, accommodation }` when one line is booked on both) |
| `utils/` | `server/src/domains/payments/utils/installmentSummary.js` | T | `readPlanTaxBooks`: the tax the plan's installments book (frozen split, else the rule-10 share), the stay price its target asks and the stay's frozen rate — one reading for the books, the stored readers and the engine (`planTaxBooks` of the payment-ledger port) |
| `models/` | `server/src/domains/payments/models/installmentSummaryModel.js` | T | Two statements: the plan's rows (`amountCents`, `paid`, `paidSplit`) for those shares, and the stay's `installmentsTarget` / `touristTaxRate` |
| `models/` | `server/src/domains/reservations/models/reservationsSasPlanModel.js` | T | `installmentRestLinesOf`: the rest's lines for the sale detail's e-mail path (`withInstallmentRest` of `server/src/domains/reservations/utils/extraSale.js` lists them after the gap lines, since the sale detail holds the rest out of its adjustment, and names any plan money no gap line explains « Complément d'arrivée »: the lines sum to the complement) |
| plugin | `server/src/plugins/accounting-export/accountingModel.js` | T | The export's stay rows carry `installmentsTarget` so it computes the rule-10 shares (plugin 1.6.1) |

No route, controller, migration or column: the payload fields keep their names (`complementDetailLines`,
`arrivalComplementLines`, `complementAdjustment`), their lines gain an optional `detail` string.
`docs/architecture/model.mjs` needs no edit: its domain patterns already map the new files (`npm run docs:check` green).

### 4.2 Client side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `components/` | `client/src/components/reservation/FinanceSection.jsx` | T | `ComplementDetail.lineLabel` renders the server's `detail` when present (« label · detail ») |
| `components/` | `client/src/components/SaleDetailList.jsx` | T | Renders a line's `detail` under its label (already shaped by the server) |
| plugin | `client/src/plugins/sas/ReservationSasDialog.jsx` | T | Arrival SAS complement detail renders the gap lines and their `detail` (only if its line renderer does not already show `qty × unitPrice`) |

Nothing is computed client-side.

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `SaleDetailList` | Unchanged API, reads an optional field |
| **Created (new generic)** | — | |
| **Specific (kept feature-local)** | `ComplementDetail` (in `FinanceSection`) | Existing |

### 4.3 API contract

`GET /api/reservations/:id` and the pricing quote: unchanged fields; each complement line may carry
`detail` (French, server-shaped, e.g. « 1 × 25 € × 2 nuits »). Kinds added: `gapAccommodation`,
`gapOption`, `gapResource` (an activity that rose, booked on « Activités »), `gapTax` (the remainder keeps `remainder`); a closed plan's rest adds `planTax` (« Taxe de séjour ») beside `installmentRest`. Lines also carry `labelEn` and `detailEn`
(the e-mails); the hydrated stay carries `complementGapBasis` (the parts, in cents, that name the gap).

## 5. Data model

None. Read-only reading of existing columns (`*AcompteContribTtc`, `*SoldeContribTtc`, options' contributions,
stored extra-guest figures).

## 6. UI / UX

The complement detail on the fiche lists, for 202611001:

```
Complément d'arrivée                          60,40 €
  Voyageur supplémentaire · 1 × 25 € × 2 nuits  50,00 €
  Linge de toilette · 1 × 8 €                    8,00 €
  Complément de taxe de séjour · 1,20 € × 1 adulte × 2 nuits   2,40 €
```

Each line is label left, amount right (rule 14). Mobile: the label wraps on its side, the amount stays right; no new control.
Interactive summary: `docs/specs/arrival-complement-gap-lines.html`.

## 7. Test plan

### Server unit tests
- `server/src/tests/quotePreviewCustomContribs.unit.test.js` (C): rule 13 — a stored stay whose solde paid a custom line, a guest and a linen added since: the preview's `complementDetailLines` are the gap lines (50 + 8 + 2,40), not one « Complément d'arrivée » line; a new stay posts no contribution.
- `server/src/tests/complementGapLines.unit.test.js` (C, 17 tests): case 202611001 (50 + 8 + 2,40); unexplained rest kept as
  « Complément d'arrivée »; gap below the lines → single line; offered line ignored; line routed to complement not
  counted twice; mid-stay part excluded; label rules 3-5 (exact and non-exact divisions).
- `server/src/tests/arrivalComplementGapReaders.unit.test.js` (C, 13 tests, on the real schema: acompte and solde paid, a 3rd guest, linen and tax): engine `complementDetailLines`, `saleDetail`,
  `arrivalComplementDetailFromReservation` and `complementAdjustment` give the same lines and the floor of rule 7.
- Client: `FinanceSection.gap-lines.test.jsx` (2), `FinanceSection.complement-detail-amounts.test.jsx` (rule 14: label and amount in two cells of one row), `SaleDetailList.gap-detail.test.jsx` (2), `ReservationSasDialog.gap-lines.test.jsx` (1).
- Proof on a fresh prod copy: `computeComplementPaidSplit` identical for every stay before/after (rule 8); list of
  stays whose display changes.

- `server/src/tests/installmentRestEmailPath.unit.test.js` (C, 5 tests): the e-mail path through the real `extraSale.arrivalComplementDetailOf` — the reference stay lists « Taxe de séjour 25,20 € » with its arithmetic (FR/EN notice); a 50 € gap beside the 25,20 € rest names the tax once and the gap as « Complément d'arrivée », summing to the complement; a stay-first plan with a 40 € complement names no more tax than the plan carries; engine and stored reader agree on kinds, buckets, postes and floor when the rest is capped by the complement.
- `server/src/tests/installmentTaxLast.unit.test.js` (C, 17 tests, pure shares + real schema + the engine's live quote + the e-mail notice): rule 10 shares (full plan → tax in the last
  installment; plan stopping at the stay price → no tax; frozen earlier splits counted; Σ tax never above the tax);
  rule 11 rest booking (Veillas-like fixture with pro-rata frozen splits → rest books stay; same plan collected under
  rule 10 → rest books tax); rule 12 lines (label « Taxe de séjour » + detail, bucket from the books) and the
  adjustment floor never booking the tax twice. Changed on purpose: the 23 tests that asserted proportional tax shares
  (`direct-installments-guards`, `direct-installments-money`, `direct-installments-cancellation`, `installment-cancellation-buckets`,
  `cancelled-stay-refund-from-indemnity`, `refund-before-cancellation`, and the accounting-export plugin's
  `accounting-collected-money-frozen`, `added-guests-tax-pre-arrival-readers`, `tourist-tax-freeze-plan`, `tax-in-complement-locked`,
  `live-refund-per-line`) now assert the tax in the last installment (the tax is pinned and the arrival switch locked once the installment
  carrying it is collected, no longer by the first one); the two golden captures (`vat-regime/golden.json`, `accounting-output/baseline.json`) moved
  for their plan stay only.

### Manual UI verification
- Fiche 202611001 on a prod copy: « Détail » of the complement row, adjustment field floor 52,40 €, J-2 e-mail
  preview; arrival SAS opened on the same stay: complement detail lists the three lines; desktop and mobile (≤ 600 px).

## 8. Out of scope

- Platform « Voyageurs ajoutés » lines (already itemised).
- Re-booking installments already collected (frozen `paidSplit`): never, whatever their month.
- Payment-link baskets (rule 91: not switched).
- Any change to amounts, to the books or to a collected complement.
- Offering or lowering a gap line from the arrival SAS (the fiche's adjustment field does it).

## 9. Open questions

None.

**Resolved (owner, 2026-12-15):**
- Q1 — accommodation label: « Voyageur supplémentaire · k × prix × nuits » when exact, else « Hébergement · écart avec le solde réglé » (rule 3).
- Q2 — every stay whose complement is not collected yet, old stays included (rule 9).
- Q3 — units shown when the division is exact (rules 4-5).
- 2026-12-18 — the fiche's preview lost the custom lines' contributions (rule 13); amounts aligned right in the fold (rule 14).
- Remark — the detail shows in the fiche's « Détail » fold and in the arrival SAS complement detail (rule 6).
