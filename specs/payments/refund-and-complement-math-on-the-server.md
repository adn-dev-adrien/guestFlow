# Refund dialog and complement card: the server does the money, the screens render it

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/refund-and-complement-math-on-the-server` |
| **Created** | 2026-12-18 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

Amends, without renumbering any rule:
- [reservation-refunds.md](reservation-refunds.md) — rule 37 (where the refusal is decided), rules 50 and 51 (the sentences about what « the dialog » does, and the refusal texts), §4.3 API contract (one endpoint added, `quantity` accepted on a keyed line), §6 « Dialogue Nouveau remboursement » items 1, 6, 7.
- [adjustable-complement-amounts.md](../sas/adjustable-complement-amounts.md) — §3.5 rules 29-30 (who converts a typed total into the stored arrival adjustment), §3.6 rule 34 (who decides the « only accommodation » refusal), §4.3 API contract.
- [defer-arrival-complement-to-checkout.md](../sas/defer-arrival-complement-to-checkout.md) — §3.2 rule 7bis (the live `checkoutComplement` block gains read fields).

---

## 1. Context

Two screens still compute money in React and decide a refusal from it (CLAUDE.md §6.0).

**A. « Nouveau remboursement » (`client/src/components/reservation/RefundDialog.jsx:120-179`).** The dialog picks a line's
ceiling by means (`capOf`: `refundableTtc` on « Caisse interne », else `availableTtc`, rule 51), multiplies the stepper's
quantity by the unit price, finds whole units back from a typed amount (`wholeUnits`), adds the lines into the total,
compares each line to its ceiling and the total to `collectedTtc` (rule 50), and disables the save from those comparisons.
The authority is elsewhere: `POST /api/reservations/:id/refunds` → `create` in
`server/src/domains/finance/controllers/refundsController.js` → `validateRefundPayload` in
`server/src/domains/pricing/utils/pricing/refunds/judge.js` (+ `overpaymentRefusal` for a trop-perçu refund). The two
already disagree today:

| Case | Dialog | Server (`validateRefundPayload`) |
|---|---|---|
| Line over its ceiling and total over the collected | shows the line refusal | answers rule 50 first (rule 51 order: rule 7, then 50, then 51) |
| Lines sharing a bucket figure (`sharedBucketTtc`, rule 51) | not checked | 409 `REFUND_EXCEEDS_LINE_COLLECTED` |
| Total above the stay (`REFUND_EXCEEDS_STAY`), trop-perçu already refunded (`REFUND_EXCEEDS_OVERPAYMENT`), book refund dated before the last payment (rule 53), cancelled-stay split (rule 48: `REFUND_CASH_ONLY_IN_CASH`, `REFUND_INDEMNITY_OFF_BOOKS`) | not checked | 400/409 |
| Cancelled stay, « Caisse interne », total above what is reachable | warning, save allowed | 409 `REFUND_EXCEEDS_COLLECTED` |
| A ticked line brought to 0 next to another line | save allowed | 400 « Chaque ligne remboursée doit porter un montant positif » |
| Wording | « <ligne> : dépasse le remboursable de X. », « <ligne> : rien d’encaissé sur cette ligne. », « Dépasse l’encaissé de X. » (the excess) | « « <ligne> » : le remboursement dépasse le montant restant remboursable (X) », « Rien d’encaissé sur cette ligne. », « Disponible sur cette ligne : X. », « Dépasse l’encaissé (X). » (the ceiling) |

Each of these surfaces today only after the click, in the `ErrorAlert` at the top of the dialog.

**B. The merged complement card (`client/src/components/reservation/FinanceSection.jsx:401-436`).** With the arrival
complement deferred to check-out (`checkoutComplement.deferred`), the fiche:
- adds the arrival auto amount and the end-of-stay amount (`mergedAutoAmount`), the stored floor and the end-of-stay amount
  (`mergedFloor`), the stored arrival adjustment and the end-of-stay amount (`mergedOverrideValue`), each rounded to the cent;
- converts a typed TOTAL into the stored arrival adjustment: `max(0, round(max(mergedFloor, typed) − endOfStay))`, and on the
  arrival card alone `max(floor, typed)` (`commitArrivalOverride`). **That figure is what the save stores**
  (`complementAmountOverride`, `client/src/pages/reservation/useFicheSave.js:451,547`);
- decides the « only accommodation » refusal (`arrivalAdjustDisabledReason`, `:414-419`, a `0.005` tolerance);
- rebuilds the end-of-stay lines: stored detail minus `source: 'midStayExtra'` plus the quote's `midStayExtrasLines`
  (`:406-412`) — the very merge `buildLiveCheckoutComplement` already does on the server
  (`server/src/domains/reservations/utils/checkoutComplement.js:138-143`).

The live block is built by `buildLiveCheckoutComplement` (not by `server/src/domains/pricing/utils/pricing/settlement.js`,
which only lends it `isComplementDeferred` / `mergedEndOfStayAmount`), called by `calculatePrice` in
`server/src/domains/reservations/controllers/reservationsQuoteController.js:361`; the stored block and the floor
(`complementAdjustment`) by `server/src/domains/reservations/models/reservationsDetailsModel.js:241-268`.

## 2. Goal

The operator sees the same dialog and the same card, with the same figures. The figures and the refusals come from the
server, so the refund dialog refuses exactly what the save would refuse, and the stored complement adjustment is computed
by the server.

## 3. Functional rules

### 3.1 Refund dialog (lot A)

1. **One judge.** `POST /api/reservations/:id/refunds/preview` runs the code path of `POST /api/reservations/:id/refunds`
   up to the write: `buildRegister` then `judgeRefundRequest` (rule 2). It writes nothing. Preview and post cannot disagree
   on the same body and the same stored state.
2. **The judgment is extracted, not copied.** The lines of `create` from `validateRefundPayload(…)` through
   `overpaymentRefusal(…)` (`refundsController.js:156-184`) move into one controller function
   `judgeRefundRequest(id, register, body)` → `{ refund }` or `{ refusal: { status, code, error } }`. `create` calls it and
   keeps its write; `preview` calls it and shapes the answer with `previewRefund` (rule 6).
3. **The ceiling by means lives on the server.** `lineCapTtc(line, method)` in `server/src/domains/pricing/utils/pricing/refunds/judge.js` returns `refundableTtc` for an
   off-books means (`isOffBooks`) or when `availableTtc` is absent, else `availableTtc` (rule 51 unchanged). The judge's rule-7
   and rule-51 checks use it. The register ships it per line: `refundableLines[].capByMethod` =
   `{ transfer, cash, card, internal }`. The dialog reads `line.capByMethod[method]` for « Max X », the pre-filled amount
   when a line is ticked, and the disabled checkbox at 0. It is a lookup, not a rule.
4. **A keyed line may carry a quantity instead of an amount.** The stepper sends `{ key, quantity }` (whole number ≥ 0);
   the judge turns it into `amountTtc = roundMoneyOrZero(quantity × unitPrice)` before any check, on preview and on post
   alike. A line with `amountTtc` keeps today's reading (the quantity stays derived from the amount, rule 28).
5. **One wording.** The dialog's current texts win (Open question 1). The judge phrases its refusals as the dialog does
   today, and the post answers them too:
   - rule 7 or rule 51 on a line: « <ligne> : dépasse le remboursable de X. » where X is the excess
     (`asked − lineCapTtc`), or « <ligne> : rien d’encaissé sur cette ligne. » when the ceiling is 0;
   - rule 50 (live) and rule 48 total (cancelled): « Dépasse l’encaissé de X. », X the excess.
   Codes do not change. The other refusals keep their text. The order is the spec's: rule 7, then rule 50, then rule 51,
   then the stay cap.
6. **The preview's answer** (`previewRefund` in `server/src/domains/pricing/utils/pricing/refunds/preview.js`, pure):
   - `lines[]` in the request's order: `amountTtc` (rounded), `quantity` = the whole number of units or `null`
     (« Montant libre »; the `0.005` test of today's `wholeUnits`), `refused` = `amountTtc > lineCapTtc(line, method)` for a
     keyed line;
   - `totalTtc` = `roundMoneyOrZero` of the lines' sum;
   - `refusal`: the judge's refusal as `{ tone: 'error', code, text }`, or, when the judge accepts an off-books refund whose
     total exceeds `collectedTtc` on a live stay, `{ tone: 'warning', code: 'REFUND_ABOVE_COLLECTED_OFF_BOOKS', text:
     'Dépasse l’encaissé de X.' }` (today's warning), or `null`;
   - a draft with no line or a total ≤ 0 answers `refusal: null` (no message, as today);
   - `canSubmit` = total > 0 and no `error` refusal.
7. **What stays in React:** parsing the typed text (`evaluateArithmetic`, « 12,5 ») and the two input hints, which never
   reach the server: « Montant illisible. » (a text that is not an amount) and « Libellé manquant. » (a free line with an
   amount and no label). While either shows, no preview is asked and the save is disabled, as today. Formatting the amount
   back into the field (`amountText`) stays too.
   > **Sans test** — client-only input hints, covered by the dialog's Vitest suites (which the coverage script does not read as rule citations)
8. **Latency.** The dialog asks through `useLatestPreview` (200 ms quiet time, the first request at once, only the latest
   answer counts) and commits through `useMoneyCommit` (`client/src/hooks/useMoneyCommit.jsx`), as
   `PlatformPenaltyDialog` does:
   - the save is enabled only on a fresh answer for the draft on screen with `canSubmit`; between a keystroke and its answer
     it is disabled;
   - the total, the line errors and the refusal line show the latest answer while a newer one is pending (no « — » flash);
   - a stepper move shows the server's amount in the field when its answer arrives;
   - a failed preview shows `PreviewFailure` « Calcul impossible. » with « Réessayer » and the save stays disabled;
   - the post re-judges anyway (rule 1): a refusal there still shows in the `ErrorAlert`, the dialog stays open.

**Edge cases (A):**
- A refusal the server made only after the click (rows of the table in §1) now shows on the refusal line before it, save
  disabled. This is the only change on screen.
- Cancelled stay on « Caisse interne » above what is reachable → an error, not the warning of today (the server has always
  refused it).
- Two lines of the same bucket over `sharedBucketTtc` → the judge's refusal, no line drawn in error (no per-line figure).
- `fromOverpayment` draft whose trop-perçu was refunded in another tab → `REFUND_EXCEEDS_OVERPAYMENT` on the refusal line.
- Negative or non-integer `quantity` → 400 `REFUND_INVALID_AMOUNT` from the judge (the stepper never sends one).

### 3.2 Merged complement card (lot B)

9. **The live block carries what the card draws.** `buildLiveCheckoutComplement` adds to `checkoutComplement`:
   `autoAmount` (arrival auto + `endOfStayAmount`), `floor` (stored arrival floor + `endOfStayAmount`), `overrideTotal`
   (arrival adjustment of the draft + `endOfStayAmount`, or `null`), `adjustDisabledReason` (rule 34 text or `''`), each
   amount through `roundMoneyOrZero`. The quote also gains `complementAdjustDisabledReason` for the arrival card alone and
   `endOfStayComplementLines` (the merged end-of-stay list the function already builds). The stored block
   (`reservationsDetailsModel`) gains the same fields, the reservation payload `endOfStayComplementLines`.
10. **The arrival floor is read once.** The `complementAdjustment` block of `reservationsDetailsModel.js:246-268` becomes a
    named model function `complementAdjustmentOf(reservation)`, unchanged; the details payload and the quote read it.
   > **Sans test** — a refactor with no behaviour change; the details and quote suites exercise the function
11. **A typed amount goes to the server as typed.** On the arrival card and on the merged card the fiche sends what the
    operator typed as `complementTypedAmount` in the `calculate-price` body. The quote converts it with
    `arrivalOverrideFromTyped({ typed, floor, endOfStayAmount, deferred })` (rule 12) and answers
    `complementAmountOverrideDerived`. The fiche copies that one figure into `form.complementAmountOverride` and clears
    `complementTypedAmount`. The next quote is asked with the stored-shaped override, as today. Clearing the field (auto)
    clears both, with no round trip.
12. **The conversion** (`server/src/domains/reservations/utils/checkoutComplement.js`): deferred →
    `max(0, roundMoneyOrZero(max(floor + endOfStay, typed) − endOfStay))`; not deferred → `roundMoneyOrZero(max(floor, typed))`.
    Same figures as today's client (`checkout-complement-typed-amount` test, §7). Rule 30 reads « falls to the floor » (0 when the floor is 0), as the code
    always did.
13. **Save.** The save payload is unchanged (`complementAmountOverride`, `endOfStayComplementAmountOverride`). While a typed
    amount waits for its answer (`complementTypedAmount` set), « Enregistrer » is disabled, like the price-review wait
    (`manualPriceReviewAwaited`); the update controller's guards (`complementOverrideMoved`, `newOverrideRefusal`) and the
    `loadedUpdatedAt` check see the same body as today.
14. **The fiche draws.** `FinanceSection` passes `checkoutComplement.autoAmount / floor / overrideTotal /
    adjustDisabledReason / lines` to the merged `ComplementDetail`, `complementAdjustDisabledReason` to the arrival one, and
    `endOfStayComplementLines` (quote, else reservation) to the end-of-stay one. `mergedAutoAmount`, `mergedFloor`,
    `mergedOverrideValue`, `mergedEndOfStay`, the conversion and the line merge are deleted.

**Edge cases (B):**
- End-of-stay amount 0 → merged figures equal the arrival ones.
- Floor above the auto amount → `floor` is drawn as is; the conversion clamps to it.
- Typed total below the end-of-stay amount → stored arrival adjustment = the floor (0 when the floor is 0); rule 30's hint.
- End of stay settled apart (rule 22) → `endOfStayAmount` is the block's own (`mergedEndOfStayAmount`), as the client read it.
- No live quote yet (fiche just opened) → the stored block's fields; today the card drew `0 + endOfStay` as auto there
  (`pricingQuote?.complementAmountAuto || 0`): it now draws the stored `complementAmountAuto` the reservation pins
  (`storedReservationQuote.js:157`). Seen only before the first quote answers.

## 4. Architecture

No new table, column or migration. `docs/architecture/model.mjs` maps the one new file (`server/src/domains/pricing/utils/pricing/refunds/preview.js`, refunds component).

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| routes | `server/src/domains/reservations/routes/reservations.js` | T | `router.post('/:id/refunds/preview', stayId, noWriteOnDuplicate, refundsController.preview)`, mounted like the POST (same admin role guard) |
| ports | `server/src/domains/reservations/ports/finance.js` | T | `previewRefund` delegation |
| composition root | `server/src/db/bootstrap.js` | T | wires `previewRefund` to the refunds controller |
| controllers | `server/src/domains/finance/controllers/refundsController.js` | T | `judgeRefundRequest` extracted from `create` (rule 2); `preview` handler; `buildRegister` adds `capByMethod` |
| utils | `server/src/domains/pricing/utils/pricing/refunds/judge.js` | T | `lineCapTtc`; quantity-only keyed lines (rule 4); refusal texts (rule 5) |
| utils | `server/src/domains/pricing/utils/pricing/refunds/preview.js` | C | `previewRefund`: answer shape of rule 6, pure |
| utils | `server/src/domains/pricing/utils/refunds.js` | T | re-exports `lineCapTtc`, `previewRefund` |
| controllers | `server/src/domains/reservations/controllers/reservationsQuoteController.js` | T | reads `complementTypedAmount`, converts (rule 11), passes floor + arrival auto to the block |
| utils | `server/src/domains/reservations/utils/checkoutComplement.js` | T | rule 9 fields; `arrivalOverrideFromTyped` (rule 12); `liveEndOfStayLines` named out of `buildLiveCheckoutComplement` |
| models | `server/src/domains/reservations/models/reservationsDetailsModel.js` | T | `complementAdjustmentOf` (rule 10); stored block fields; `endOfStayComplementLines` |
| shared | `server/src/shared/money.js` | — | `roundMoneyOrZero` is the one rounding (§7), unchanged |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| components | `client/src/components/reservation/RefundDialog.jsx` | T | draft → `useLatestPreview` + `useMoneyCommit`; renders total, line errors, refusal, amounts from the answer; `capOf`, `wholeUnits`, `round2`, total and refusal logic deleted; new prop `reservationId` |
| components | `client/src/components/reservation/FinanceSection.jsx` | T | passes `reservationId` to `RefundDialog`; renders the rule-9 fields; `commitArrivalOverride` sets `complementTypedAmount`; lines 403-436 math deleted |
| pages | `client/src/pages/reservation/useFicheQuoteEffects.js` | T | copies `complementAmountOverrideDerived` into the form, clears `complementTypedAmount` |
| pages | `client/src/pages/reservation/useFicheDerived.js` | T | `complementTypedAmount` in the quote body and its dependencies |
| utils | `client/src/utils/ficheQuoteBody.js` | T | same field on the other quote path |
| pages | `client/src/pages/reservation/useFicheSave.js` | T | save waits while `complementTypedAmount` is set (rule 13) |
| services | `client/src/services/reservationsApi.js` | T | `previewReservationRefund(id, body)` |

Components consumed: `PreviewFailure`, `MoneyActions` (from `useMoneyCommit`), `ComplementDetail` (unchanged props). Created: none.

**Callers of the changed payloads (graphify `callers` + grep), all updated in the same PR:** `validateRefundPayload` ←
`judge()` (`server/src/domains/pricing/utils/pricing/refunds/judge.js`), `refundsController.create`; refusal texts ← `RefundDialog`, server tests listed in §7;
`buildLiveCheckoutComplement` ← `calculatePrice` only; `buildCheckoutComplement` ← `reservationsDetailsModel`, the two
`operational-collection*` tests; `checkoutComplement` readers on the client: `client/src/components/reservation/FinanceSection.jsx`, `client/src/components/PricingSummary.jsx`,
`client/src/pages/reservation/useFicheLoad.js`, `client/src/pages/reservation/useFicheSave.js` (new fields are additive: no reader breaks). Server readers of
`complementAmountOverride` (SAS plans, installments, ledger, audit, update controller) are untouched: the stored value and
the save body do not change. The SAS plugin (`server/src/plugins/sas/controller.js`) reads `checkoutComplement` as a block
and writes no override. The guest app reads neither.

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| POST | `/api/reservations/:id/refunds/preview` | the POST body: `{ refundDate, method, reason?, providerRefundRef?, fromOverpayment?, overpaymentTtc?, lines: [{ key, amountTtc } \| { key, quantity } \| { label, bucket, amountTtc }] }` | `200 { totalTtc, lines: [{ key, amountTtc, quantity, refused }], refusal: null \| { tone, code, text }, canSubmit }` | Writes nothing. A refusal is a 200 answer; 404 unknown stay; guards as the POST. |
| POST | `/api/reservations/:id/refunds` | as today, plus `{ key, quantity }` lines (rule 4) | as today | Refusal texts of rule 5. |
| GET | `/api/reservations/:id/refunds` (and the reservation payload) | — | `refundableLines[].capByMethod: { transfer, cash, card, internal }` added | |
| POST | `/api/reservations/calculate-price` | adds `complementTypedAmount?: number \| null` | adds `complementAmountOverrideDerived` (when typed), `complementAdjustDisabledReason`, `endOfStayComplementLines`; `checkoutComplement` adds `autoAmount, floor, overrideTotal, adjustDisabledReason` | Additive. |
| GET | `/api/reservations/:id` | — | `checkoutComplement` adds the same four fields; adds `endOfStayComplementLines` | Additive. |

### 4.4 Lots

One PR, two commits (CLAUDE.md §5.1 step 6, one PR per repository per turn; fewer CI runs): A and B touch disjoint files
and can be written in parallel. Estimated: client −70 lines (RefundDialog ≈ −45, FinanceSection ≈ −25), server ≈ +110
(preview util ≈ 50, judge ≈ 15, controller ≈ 15, checkoutComplement ≈ 30), tests ≈ +350. The code does not get smaller;
the money rules get one home. Changelog fragment: `changelog.d/changed--refund-and-complement-math-on-the-server.md`.
No `versions.d/` fragment (no plugin, SDK or connector touched).

## 5. Data model

None. No column, no migration, no stored value changes: the save body is unchanged and the derived arrival adjustment
equals today's client figure (§7 parity test).

## 6. UI / UX

Nothing changes on screen, desktop or mobile (full-screen dialog on `xs`, stacked fields): same layout, same figures, same
texts, same `PageActionBar`. Three differences, all in edge cases:
- the server's refusals listed in §1 show on the refusal line before the click, save disabled;
- after a keystroke the save stays disabled until the answer (≈ one request on the local server); a stepper move fills the
  amount when the answer arrives;
- a failed preview shows « Calcul impossible. » + « Réessayer » (the shared `PreviewFailure`).

**Strings that move from the client to the server response:** « <ligne> : dépasse le remboursable de X. »,
« <ligne> : rien d’encaissé sur cette ligne. », « Dépasse l’encaissé de X. », « Ce complément ne contient que de
l'hébergement. Pour le réduire, utilisez « Prix hébergement ajusté ». ». Server amounts are phrased with `frenchEuros`
(non-breaking spaces), the client's `formatCurrency` with plain ones: same on screen, tests compare after normalising
spaces.

No screen changes, so the owner's summary is plain text, no mock-up.

## 7. Test plan

### Server unit tests (one file per subject)
- [x] `server/src/tests/refund-preview.unit.test.js` — 10 tests: rule 1 (preview = post on the same body, through
  `createRefundsController` with injected models: same `code` and amounts), rule 4 (quantity → amount), rule 6 (whole units,
  `refused`, warning off-books, empty draft silent, `canSubmit`), rule 2 (no row written).
- [x] `server/src/tests/refund-preview-parity.unit.test.js` — 10 cases, each asserting the figures the old
  client functions give (copied into the test as a fixture of the expected values, not re-implemented): (1) one line at
  exactly its ceiling → accepted; (2) one cent over → `refused`, « dépasse le remboursable de 0,01 € »; (3) three lines
  12,5 + 7,33 + 0,005 → total 19,84; (4) `1.005` → 1,00 (float `Math.round`, both sides); (5) quantity 3 × 9,99 → 29,97, whole
  units 3; (6) 10,00 on a 3,00 unit → `quantity: null`; (7) caisse interne over `collectedTtc` → warning, `canSubmit`;
  (8) book means over `collectedTtc` → error « Dépasse l’encaissé de X. »; (9) `availableTtc` 0 → « rien d’encaissé »;
  (10) quantity −1 → `REFUND_INVALID_AMOUNT`.
- [x] `server/src/tests/checkout-complement-typed-amount.unit.test.js` — 13 tests (8 equality cases, rules 14 and 34, 3 through the quote and the fiche view) for rules 9 and 12: end of stay 0;
  floor above auto; typed below end of stay with floor 0 → 0; typed below with floor 12 → 12; typed 100,005 → stored
  rounded as the client did; not deferred → `max(floor, typed)`; end of stay settled apart (rule 22); `endOfStayComplementLines`
  = stored detail minus `midStayExtra` plus live lines.
- [x] Updated for the rule-5 texts: `live-refund-per-line`, `live-refund-above-collected`,
  `cancelled-stay-refund-from-indemnity`, `refund-before-cancellation`, `fixtures/price-gate/writes.json`.

### Client Vitest
- [x] `RefundDialog.*.test.jsx` (8 files, 43 tests): the 4 that assert computed figures or refusals today
  (`RefundDialog.test`, `.amount-input`, `.line-collected`, `.cash-part-amount`) mock `previewReservationRefund` and assert
  that the answer's total, refusal, line error and amount are rendered and that the save follows `canSubmit`; their
  arithmetic assertions are removed. The other 4 get the mock and keep their assertions.
- [x] `client/src/__tests__/moneyDialogs.invariants.refund.test.jsx` + an entry in
  `moneyDialogs.invariants.coverage.test.jsx`: the coverage test fails until `RefundDialog` (now a `useLatestPreview` user)
  has its family.
- [x] `FinanceSection.complement-adjust.test.jsx` — its 5 `updateForm({ complementAmountOverride: … })` conversions become
  `updateForm({ complementTypedAmount: … })`, and the card asserts the quote's `autoAmount / floor / overrideTotal`.
  `FinanceSection.deferred-complement`, `.complement-detail-amounts`, `.mid-stay-notes`, `.deferral-settled-end-of-stay`,
  `.deferred-settled-end-of-stay` get the new quote fields in their fixtures.
- [x] `client/src/pages/__tests__/ReservationPage.typed-complement.test.jsx`, next to
  `ReservationPage.manual-price-review.test.jsx`: the derived figure is copied once, the typed amount cleared, the save
  waits meanwhile.

### Manual UI verification
- [ ] Desktop: refund on a live stay — tick, stepper, type one cent over, switch to « Caisse interne »: same texts as
  `master`; a deferred complement typed below its end of stay: same stored figure after save as `master`.
- [ ] Mobile (`xs`, full-screen dialog): the same refund steps, the refusal line above the stacked buttons.

## 8. Out of scope

- Any change to the refund rules (caps, order, codes) or to the complement rules; only who computes and the wording of rule 5.
- **Seen, not treated** (client computations met on the way, to judge later):
  `client/src/plugins/meetch/SettingsMeetchSection.jsx:138-146` (total percentage and example amounts previewed while the
  margin is typed); `client/src/plugins/sas/ReservationSasDialog.jsx:42` (its own `round2`);
  `client/src/components/reservation/FinanceSection.jsx:511-514` (mid-stay notes and pending lines parsed from stored JSON);
  `client/src/plugins/accounting-export/AccountingPage.jsx:502,536` (`groupEntries`, `groupPreviewRows`: grouping by
  `paymentGroup` for display, no money math — probably fine as is).

## 9. Open questions

None open.

### Resolved

1. **Which refusal wording survives?** (2026-12-18) The dialog's: the server adopts « <ligne> : dépasse le remboursable de X. » and
   « Dépasse l’encaissé de X. » (X the excess) for preview and post; nothing changes on screen; the server tests, the price-gate
   fixture and the quotes of rules 50/51 are updated.
2. **A typed complement total, then the end-of-stay amount moves in the same edit: what stays fixed?** (2026-12-18) The arrival
   part, as today: the quote converts the typed amount at once (rules 11-13), the save body is unchanged.
