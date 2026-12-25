# An unpaid quote gives back its gift voucher and its promo code

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/payment-followups` |
| **Created** | 2026-12-19 |
| **Author** | Adrien |
| **Related PR** | — |

---

## 1. Context

A site quote can carry a gift voucher (a `hold` movement, `server/src/plugins/gift-vouchers/redemption.js`)
and a promo code (a `held` use, `server/src/plugins/promo-codes/model.js`).

- **Gift voucher**: a job gives the hold back after 72 h when the quote did not become a stay
  (`releaseLapsed`, `specs/gift-vouchers/gift-vouchers.md` rule 37). Nothing lets the operator do it by hand.
- **Promo code**: the use is given back only when the quote is deleted or replaced; it was also given back past the quote's validity.
  A code with `maxUses` can stay blocked by quotes nobody pays: the operator releases the use by hand.
- **A quote paid after the release** is still converted (`specs/payments/quote-full-or-installments.md`
  rule 19). The promo use is then confirmed again with no check of `maxUses`
  (`server/src/domains/devis/models/devisConversionModel.js`), so a « 10 uses » code can serve 11. For a
  voucher, nothing takes it again: the stay is created at the reduced price the guest was shown.
- **A quote paid by bank transfer** is converted by the bank reconciliation without settling the prepaid
  money: the voucher's hold is never turned into a `redeem` (only the paid-link path calls
  `settleAtConversion`, `server/src/domains/finance/utils/prepaidReceipts.js`). The voucher stays « Réservé
  sur une fiche » for ever and its balance is never debited.

## 2. Goal

A voucher or a code applied to a quote that is not paid within 72 h is available again, by itself or on
the operator's click, and a late payment can neither use a voucher twice nor exceed a code's limit.

## 3. Functional rules

1. **72 h for the voucher; the promo code stays.** A hold of a gift voucher taken by a quote is given back
   72 h after it was taken when the quote has not become a stay (the existing job; the delay is a constant,
   not a setting). A promo code attached to a quote whose payment simply did not go through **stays on it**
   (owner, 2026-12-19): no clock and no validity date gives the use back while the quote exists. The use is
   released only when the quote is deleted or replaced (including the 30-day purge of a request) or by hand
   (rule 2). The fiche shows the code as the labelled stay discount line (`specs/site/promo-codes.md` rule 12), so
   the operator asks for the payment again from the fiche by mail.
2. **By hand.** On a voucher's page, a hold line « Réservé sur une fiche » carries « Remettre en service »
   while its quote is not a stay; in a promo code's uses, a held use carries « Libérer ». Both ask for a
   confirmation naming the quote, and write who did it (movement `release` with the actor; use `released`).
   Refused once the quote is a stay.
3. **A late payment takes it again, or pays without it.** When a quote whose voucher or code was given
   back becomes a stay (paid link or bank transfer):
   - the voucher is held again for what its balance still covers, the code is counted again if `maxUses`
     still allows it → the stay is as the guest was quoted;
   - otherwise the stay is created **without** the part that is gone: the price is the quote's without the
     code's discount, the voucher pays only what it still can, and what the guest's payment does not cover
     is due on the fiche (« Reste à percevoir »). The home's attention list says so: « Séjour 22412 : bon
     cadeau déjà réutilisé, 150,00 € restent dus ».
   A code never serves more than `maxUses`; a voucher is never spent beyond its balance.
4. **A new payment link asks the right amount.** Already true for a voucher (the link reads what is held,
   `server/src/domains/payments/utils/publicDevisPaymentLink.js`); the same holds for a code: once the use
   is released and the code exhausted, « Payer » on the quote shows and asks the price without the discount.
5. **A transfer settles the voucher.** A quote converted by the bank reconciliation, or confirmed by hand
   from the home, settles the prepaid money exactly as a paid link does: the hold becomes a `redeem` of
   what the stay takes, and the stay's buckets are marked by the voucher for that amount.
6. **No repair of past stays (none exists).** Checked on production data on 2026-12-19: no voucher hold and no promo-code use was ever taken on a quote, so there is nothing to repair; and a repair could not tell a stay paid in full by transfer (voucher to give back) from one paid less the voucher (voucher to redeem).
   > **Sans test** — nothing is built: the rule records why no repair exists.
7. **What does not change**: a quote deleted or replaced still gives everything back at once; the 15-minute
   hold of a « Mon bain » use; the 7-day purge of unpaid voucher orders.
   > **Sans test** — existing behaviours this change leaves alone, each covered by its own spec.
8. **The « Acompte » of the installment offer gives the voucher back (2026-12-25, loop dec3 money-3).** The offer splits the whole price and ignores prepaid money, so a quote that holds a voucher and is converted on the `installments` choice (transfer, « Confirmer », paid link — one entry point) releases the hold (`releaseFor(devisId, 'converted')`): the voucher returns to its balance, nothing is redeemed. Open owner question: no plan while a voucher is held, or a plan net of the voucher.
   > Test: `server/src/plugins/gift-vouchers/tests/gift-voucher-installments-choice.unit.test.js`.

**Implementation readings (2026-12-19).**
- Rule 3, the gap: a payment short of the quote is booked by the existing amount-changed path (`bookPaidAfterAmountChange`): the gap rides on the solde and the operator's « payé un autre montant » notification carries it. The dedicated home line « bon cadeau déjà réutilisé, X € restent dus » is not built.
- Rule 3, a promo code gone: the quote is repriced without its discount (`devisQuoteModel.settleGonePromo`) at conversion and when « Payer » is opened (rule 4).
- Rule 5: a transfer is accepted at the price less the held voucher, at the whole price (the hold then goes back to the voucher), or, when the hold was given back, at the price less the voucher as it was held at the quote (the guest paid what he was shown). The voucher is looked at without being held (`reclaim({ dryRun })` answers `{ heldCents, quotedCents }`); it is held again only once the payment is judged acceptable, and given back if the conversion then fails, so a refused payment holds nothing. The voucher pays what it still can; what neither it nor the transfer covers is booked as the amount-mismatch path books it (the gap rides on the solde, then the arrival complement) and stays due on the fiche. The installments choice is left alone: no voucher is held again for it.
- Rule 3, what is recorded is what was received, against the stay as the conversion re-priced it (promo code gone): both the paid-link path (`paymentPollRunner`) and the transfer path (`devisPaymentConfirmation`) compare the payment with the converted stay, never with the quote's old discounted amounts. A quote re-priced by `settleGonePromo` renews its printed offer, so a transfer at the new price is accepted. The operator sees the gap the way he sees a voucher gap (the amount-mismatch notice and « Reste à percevoir »).
- Rule 3, a promo code gone paid by bank transfer (`markPaid: false`, the reconciliation's road): already right, nothing routed. The stay is re-priced, the credit is linked to the solde for what was received, so the bucket stays « partiel » and the gap stays due; it is never marked paid for more (`server/src/plugins/online-payment/tests/reconciliation-promo-gone-transfer.unit.test.js`).
- Rule 3, the re-pricing is part of the conversion: `convertToReservation` runs in one transaction, so a conversion that fails (dates taken) gives back the re-priced quote and its snapshot and a later payment of the amount the guest was shown is still accepted (`server/src/tests/quote-promo-gone-failed-conversion.unit.test.js`).
- Rule 3, a voucher exhausted, expired or cancelled when the transfer arrives answers `{ heldCents: 0, quotedCents }` (`reclaim`): the transfer at the price as quoted is accepted, the voucher pays 0 and its whole part stays due (`server/src/plugins/gift-vouchers/tests/gift-voucher-transfer-spent.unit.test.js`).
- Rule 3, a promo code gone paid by the Acompte: the plan totals the re-priced stay price, the gap lands on the last installment, and only installment 1 is paid (`server/src/tests/quote-promo-gone-installments.unit.test.js`).
- Accounting: a voucher stay converted by transfer writes the same settlement lines and export entries as the paid-link path (the bank part booked, the voucher part already booked by its own sale).
- The automatic bank-credit pass (`decide`) does not take a voucher again; the manual « Confirmer » does.

**Edge cases:**
- The voucher was cancelled or expired meanwhile → treated as « gone » (rule 3, second branch).
- The voucher's balance is lower than at the quote → held again for the lower balance; the gap is due.
- Two late payments compete for the last use of a code → the first conversion takes it (one transaction).
- Operator releases by hand, then the guest pays within the hour → rule 3 applies, nothing special.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin | `server/src/plugins/gift-vouchers/redemption.js` | T | Manual release of one hold; re-hold at a late conversion |
| plugin | `server/src/plugins/gift-vouchers/routes/admin.js` | T | `POST /:id/holds/:movementId/release` |
| plugin | `server/src/plugins/promo-codes/model.js` | T | `confirm` refuses beyond `maxUses`; manual release |
| plugin | `server/src/plugins/promo-codes/provider.js` | T | Late confirmation answers « counted » or « gone » |
| plugin | `server/src/plugins/promo-codes/routes.js` | T | `POST /:id/uses/:useId/release` |
| `models/` | `server/src/domains/devis/models/devisConversionModel.js` | T | At conversion: takes the code and the voucher again or reprices without them (rule 3) |
| `utils/` | `server/src/domains/devis/utils/devisPaymentConfirmation.js` | T | The transfer and manual confirmations settle the prepaid money (rule 5) |
| `utils/` | `server/src/domains/finance/utils/prepaidReceipts.js` | T | `settleAtConversion` usable outside the paid-link path |
| port | `server/src/domains/payments/ports/finance.js`, `server/src/domains/payments/ports/devis.js` | T | `reclaimPrepaid`, `settleGonePromo` for the paid-link and public « Payer » paths |

SDK: the prepaid-source and promo contracts gain the late-conversion answer → fragment
`versions.d/sdk--…`, plus one per plugin touched. The plugins write the core data through SDK services only.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin | `client/src/plugins/gift-vouchers/GiftVoucherDetail.jsx` | T | « Remettre en service » on a hold line |
| plugin | `client/src/plugins/promo-codes/PromoCodeUsesDialog.jsx` | T | « Libérer » on a held use |

**Component reuse declaration:** consumes `ConfirmDialog`; creates nothing.

## 5. Data model

No new table. `promo_code_uses.releasedBy` (TEXT, null = automatic) records a manual release; the voucher
ledger already stores the actor of a movement.

## 6. UI / UX

Mock-up: `docs/specs/2026-12-19-payment-followups.html`. Both actions are text buttons at the end of their
line, 44 px high; on a phone they go under the line.

## 7. Test plan

- Server unit, own files: promo manual release, an unpaid quote keeping its use and its labelled discount line; `confirm` at the limit (taken again /
  gone); voucher manual release and refusals; late conversion in the four cases (voucher back / gone,
  code back / gone); transfer conversion redeems the voucher and books like a paid link in the accounting export; a re-held voucher covering less is accepted at the quoted price and refused payments hold nothing; a voucher spent or expired at the transfer pays 0 (`gift-voucher-transfer-spent`, 2); a code gone paid by transfer (`reconciliation-promo-gone-transfer`, 1), a failed conversion that leaves the quote untouched (`quote-promo-gone-failed-conversion`, 1) and the Acompte of a code gone (`quote-promo-gone-installments`, 2).
- Client: the two actions and their confirmation.
- E2E, in a real browser at 1280 and 390 px, with screenshots (project `plugin-toggles`): `e2e/specs/plugins/gift-voucher-release-hold.spec.js` and `e2e/specs/plugins/promo-code-release-use.spec.js` (rule 2: the action, the confirmation, the release, the balance / the code's card read again).
- Manual: desktop and phone — release a held voucher, book again with it.

## 8. Out of scope

- Cancelling the unpaid quote itself after 72 h.
- A setting for the delay.
- Content vouchers bought with a promo code (their use follows the order's 7-day purge).

## 9. Open questions

None.

**Resolved**
- 2026-12-19 — Rule 3, voucher or code gone at a late payment: the stay is created and the gap is due on the fiche.
- 2026-12-19 — Rule 1, owner: a promo code stays on an unpaid reservation; payment is asked again from the fiche by mail. Only the voucher keeps its 72 h release.
- 2026-12-19 — Rule 6: no repair of past stays; nothing to repair on production data (checked 2026-12-19), and a repair could not tell a stay paid in full from one paid less the voucher.
