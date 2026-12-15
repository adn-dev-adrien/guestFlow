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

**Edge cases:**
- Gap and lines forced to the complement together → the forced lines are listed as today, then the gap lines.
- Closed installment plan (« Reste de l'échéancier », rule 58) → unchanged, not itemised by this spec.
- Line offered after the solde → offered lines are not gap lines (0 €).
- Platform stay with « Voyageurs ajoutés » (rule 91) → unchanged; this spec only reads the direct auto-gap.
- Complement deferred to check-out → the merged check-out complement lists the same gap lines.
- Party lowered after the solde (trop-perçu, refunds rule 34) → no gap, nothing itemised.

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
| `utils/` | `server/src/domains/catalogue/utils/saleDetail.js` | T | `arrivalAdjustment` split into the itemised lines (rule 6); `arrivalGapLines` carries them when the plan lines already hold the money; `arrivalComplementLines` maps them |
| `utils/` | `server/src/domains/pricing/utils/extraSale.js` | T | Hands the stored stay's gap lines to the sale detail (`stored.gapLines`) |
| `models/` | `server/src/domains/reservations/models/reservationsModelShared.js` | T | `arrivalComplementDetailFromReservation` lists the itemised lines (e-mails, SAS, check-out complement) |
| `models/` | `server/src/domains/reservations/models/reservationsSasPlanModel.js` | T | `planArrivalSas` lists the gap lines in the arrival SAS complement detail, read-only (rule 6) |
| `models/` | `server/src/domains/reservations/models/reservationsDetailsModel.js` | T | Attaches `complementGapBasis` to the loaded stay; `complementAdjustment` floor and ventilation follow the itemised lines (rule 7) |
| `models/` | `server/src/domains/reservations/models/reservationsExtrasModel.js` | T | `syncComplementAllocation` and `complementAdjustmentFloor` itemise against the auto amount (rule 7) |
| `utils/` | `server/src/domains/reservations/utils/checkoutComplement.js` | T | The merged check-out complement keeps the gap lines' `kind` and `detail` |
| `utils/` | `server/src/domains/reservations/utils/complementAllocation.js` | T | `POSTE_BY_KIND` knows the gap line kinds (`gapAccommodation`, `gapOption`, `gapResource`, `gapTax`) |
| `utils/` | `server/src/domains/reservations/utils/complementPaidSplit.js` | T | `contribSplit` delegates to the pure function — output unchanged (rule 8) |
| `utils/` | `server/src/domains/emails/utils/emailContextBuilder.js` | T | Localised labels/detail of the new kinds |
| SDK | `server/src/plugins/sdk/coreModules.json` | T/— | Only if `complementAdjustmentFloor`'s signature changes (it should not): then SDK bump |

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
`gapOption`, `gapResource` (an activity that rose, booked on « Activités »), `gapTax` (the remainder keeps `remainder`). Lines also carry `labelEn` and `detailEn`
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

Mobile: one line per item, label wraps above the amount as `ComplementDetail` already does on `xs`; no new control.
Interactive summary: `docs/specs/arrival-complement-gap-lines.html`.

## 7. Test plan

### Server unit tests
- `server/src/tests/complementGapLines.unit.test.js` (C, 17 tests): case 202611001 (50 + 8 + 2,40); unexplained rest kept as
  « Complément d'arrivée »; gap below the lines → single line; offered line ignored; line routed to complement not
  counted twice; mid-stay part excluded; label rules 3-5 (exact and non-exact divisions).
- `server/src/tests/arrivalComplementGapReaders.unit.test.js` (C, 13 tests, on the real schema: acompte and solde paid, a 3rd guest, linen and tax): engine `complementDetailLines`, `saleDetail`,
  `arrivalComplementDetailFromReservation` and `complementAdjustment` give the same lines and the floor of rule 7.
- Client: `FinanceSection.gap-lines.test.jsx` (2), `SaleDetailList.gap-detail.test.jsx` (2), `ReservationSasDialog.gap-lines.test.jsx` (1).
- Proof on a fresh prod copy: `computeComplementPaidSplit` identical for every stay before/after (rule 8); list of
  stays whose display changes.

### Manual UI verification
- Fiche 202611001 on a prod copy: « Détail » of the complement row, adjustment field floor 52,40 €, J-2 e-mail
  preview; arrival SAS opened on the same stay: complement detail lists the three lines; desktop and mobile (≤ 600 px).

## 8. Out of scope

- Platform « Voyageurs ajoutés » and closed-plan « Reste de l'échéancier » lines (already itemised).
- Payment-link baskets (rule 91: not switched).
- Any change to amounts, to the books or to a collected complement.
- Offering or lowering a gap line from the arrival SAS (the fiche's adjustment field does it).

## 9. Open questions

None.

**Resolved (owner, 2026-12-15):**
- Q1 — accommodation label: « Voyageur supplémentaire · k × prix × nuits » when exact, else « Hébergement · écart avec le solde réglé » (rule 3).
- Q2 — every stay whose complement is not collected yet, old stays included (rule 9).
- Q3 — units shown when the division is exact (rules 4-5).
- Remark — the detail shows in the fiche's « Détail » fold and in the arrival SAS complement detail (rule 6).
