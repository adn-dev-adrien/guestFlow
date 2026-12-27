# Cheques — a planned bank date, booked on the day the bank credits them

| Field | Value |
|---|---|
| **Status** | Implemented (2026-12-24) |
| **Branch** | `claude/eloquent-faraday-b9evsp` |
| **Created** | 2026-12-24 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary page** | [docs/specs/2026-12-24-cheque-planned-bank-date.html](../../docs/specs/2026-12-24-cheque-planned-bank-date.html) — interactive mock and the decisions |

---

## 1. Context

A cheque is handed over one day and reaches the bank account another day, sometimes weeks later. GuestFlow holds a
single date per payment, the day it is received, and most of the time does not even know the payment was a cheque:

- The ordinary gesture is one button, « CB / Chèque », on the fiche (`client/src/components/reservation/FinanceSection.jsx`,
  `client/src/components/reservation/MidStayNoteDialog.jsx`) and in the SAS (`client/src/components/sas/SasSettlementButtons.jsx`).
  It stores no method. A cheque is told apart only in « Plusieurs moyens » (`payment_tenders.method = 'cheque'`) and on an
  installment (`paidMethod = 'cheque'`).
- The sales journal already dates a **reconciled** entry on its bank credit day
  ([journal-on-bank-credit-day.md](../accounting/journal-on-bank-credit-day.md) rule 1). An unreconciled cheque, however, is
  booked on the day it was received (its rule 5, last sentence), then moves once the credit is matched.
- The reconciliation expects a cheque on the day it was received, and calls it « Saisi, rien sur le compte » 7 days later
  ([qonto-bank-reconciliation.md](../accounting/qonto-bank-reconciliation.md) rule 19), even when the operator agreed to deposit it later.

**Decisions (Adrien, 2026-12-24; D4-D6 on the summary page):**

- D1 — The operator types only the **planned** bank date. The **actual** date comes from the bank reconciliation, never typed.
- D2 — The accounting entry of a cheque appears **on its bank reconciliation date**.
- D3 — « CB » and « Chèque » become **two separate choices everywhere**: fiche, arrival, departure, « Plusieurs moyens », installments.
- D4 — In the Suivi financier, a cheque not yet credited counts in « Reste à encaisser », on its planned date.
- D5 — The home page reminds of the « Chèques à déposer » from their planned date.
- D6 — The sales made outside a stay (bath session, counter sale) are included in this version.

## 2. Goal

When a guest pays by cheque, the operator records it with the date they plan to have it cashed; the books show it on the
day the bank actually credits it.

## 3. Functional rules

### 3.1 Recording a cheque

1. Every place that offers « CB / Chèque » offers « CB » and « Chèque » instead: the single arrival payment and the
   mid-stay note on the fiche, the arrival and departure SAS, and the pending complement card of the home, and the
   arrival and departure of a visit outside a stay. The counter sale already types its methods line by line.
2. A ledger row marked by hand (acompte, solde, complement, end of stay) today asks no method. Its form gains a
   « Payé par chèque » switch, off by default, so the ordinary mark keeps its number of clicks. Never on a platform payout,
   a refund or the caution.
3. Choosing « Chèque » shows one date field, **« Encaissement prévu le »**, wherever the choice is made: under the buttons, under
   the switch, under a « Chèque » line of « Plusieurs moyens », under the method of an installment.
4. The planned date is **required** on a cheque and prefilled with the day the cheque is received. It is a real calendar day,
   not before the received date and at most one year after it. Refusals: « Date d'encaissement prévue manquante. »,
   « L'encaissement ne peut pas précéder la réception du chèque. », « Date trop lointaine : un an au plus après la réception. »
5. A planned date on any other method is refused (400). « Chèques-vacances » are not cheques: they carry no planned date.
6. A payment made by one cheque is stored as a settlement of **one line** (`cheque`, whole amount), through the path of
   [mixed-method-payments.md](mixed-method-payments.md) §3.4. « CB » keeps writing what « CB / Chèque » writes today, no settlement.
7. A user limited to reception may record a payment by one cheque, as they may today with « CB / Chèque ». Several
   methods stay reserved to the administrator (mixed-method-payments rule 45).

A payment made by one cheque never reads « CB », « CB / Chèque » or « plusieurs moyens » (fiche, history, dashboard,
mid-stay note). A card payment recorded from this version reads « CB »; a single arrival payment stored before, which cannot
tell the two apart, keeps « CB / Chèque ». A note paid by cheque reads « Chèque » and is not edited in place (its total,
date and means are its settlement's).

### 3.2 On the fiche

8. A cheque is a payment received: the row is settled, the guest owes nothing, no reminder is sent, the invoice and the receipts
   are unchanged. The row says « Chèque reçu le 24/12 · encaissement prévu le 15/01 ».
9. Once reconciled, the row says « Chèque reçu le 24/12 · encaissé le 16/01 », 16/01 being the Paris day of the credit. Undoing
   the reconciliation brings the planned wording back.
10. « Modifier » corrects the planned date like the rest of the payment, until the cheque is reconciled; from then on the
    existing refusal applies (mixed-method-payments rule 43). The history records the old and the new planned date.
    **A SAS opened again** never changes, removes or redates a recorded cheque, whoever recorded it (the SAS or the fiche). The part
    of a block the cheque paid is read-only: « Chèque · 30,00 € · encaissement prévu le 15/01 », « Déjà enregistré : à corriger
    depuis la fiche. » — its part only, when one cheque paid the stay and the complement; one line per cheque when several did. No method is asked for it and the screen
    sends none. The server enforces it whatever the body says: a body asking another method or date leaves everything as it is and
    answers the warning `CHEQUE_KEPT` (« Le chèque déjà enregistré n’a pas été modifié : à corriger depuis la fiche. »).
    **Money added since** is shown as « Reste à percevoir » and settled on its own, with its own method (CB, chèque, cash);
    nothing selected leaves it owed. On a check-out, and on a stay partly paid, the same holds. An acompte or an installment paid by cheque earlier leaves
    the rest of the stay and the complement to the single payment, as an acompte paid by CB does. A new cheque never covers a
    bucket a payment already says, and is refused (409, nothing written) on money already matched at the bank. A cheque that replaces
    part of a single CB payment (« Régler séparément » after it) ends that single payment (`single-payment-at-check-in.md` rule 8):
    what stays paid by CB is expected at the bank on its own, never the old total on top of the cheque. Reception is not
    served the cheque of the stay payment.

    **Installment plan.** « Chèque » at the check-in records one cheque per installment it collects, with the planned date, for
    the single payment and for « Régler séparément »: pending, listed in « Chèques à déposer » and booked like any cheque.
    « Modifier » on an installment keeps `paidMethod` in step: the method of its one kind of line, else `mixed`.

### 3.3 Bank reconciliation

11. The cheque line of a payment is **a receipt of its own** (`settlement-<id>-cheque`, « Chèque »), expected on its planned date. The card
    and transfer lines of the same payment keep their own receipt: the cheque is credited apart from them.
12. The proposals look for its credit around the **planned** date, in the existing window (±30 days). Only a credit the bank calls a cheque
    is ever confirmed alone: a transfer naming the stay may pay something else of the same amount, so it waits for a click.
13. A cheque not credited is « Attendu le 15/01 » until its planned date + 7 days, then « Saisi, rien sur le compte ».
14. A cheque received in one month and credited in another is « Rapproché », never « Date à corriger »: the gap is normal.
15. Confirming writes no date on the payment: the actual date is **read** from the credit. No screen lets it be typed.

### 3.4 Accounting

16. **A cheque is booked on the Paris day of its bank credit** — the latest one when several credits cover it — **or on the day
    it was received when the credit is dated earlier**, as other receipts are. The fiche still words the true credit day. CSV,
    preview, synthesis, VAT, the dashboard and the sales connector follow, since they read one journal.
17. **Until it is reconciled, a cheque has no entry in any month.** Neither the received date nor the planned date books it. A cheque only partly
    covered by its credits has no entry either.
18. In a payment mixing a cheque with other methods, the entry is cut in two: the cheque's share follows rules 16-17, the
    other share keeps today's rules. The two add up to the uncut entry to the cent, line by line; a « Geste
    commercial » is shared the same way.
19. The 62-day look-back of journal-on-bank-credit-day (rule 7) does not limit a cheque: one credited four months after it was
    received is booked in the month of the credit.
20. The VAT rate and the cut by sale line stay those of the received day (journal-on-bank-credit-day rule 8).
21. The Comptabilité page names the money left out: « 2 chèques en attente d'encaissement : 640,00 € », listing client, amount,
    received date and planned date. Each line opens its fiche.
22. **Without a bank reconciliation** (plugin absent or no Qonto connection), nothing can ever date the credit: the cheque is then
    booked on its planned date, once that day has come.
23. **Existing payments do not change.** Rules 11-22 apply to cheque lines that carry a planned date, so only to those recorded
    from this version on. An exported month never moves (journal-on-bank-credit-day rule 13). Correcting an older cheque keeps
    its line without a date; only a new cheque line needs one.

    **A download keeps the cheques it held.** A cheque of a downloaded file stays on the day written there, and is not
    pending, whatever happens afterwards (a later credit, Qonto connected or disconnected, the plugin switched off). A cheque
    a downloaded month did not hold, and that would now date inside it (on or before the download day), is booked on the
    1st of the first later month not so covered. Each cheque is booked at most once, and is always in the journal or in the
    pending list. A download made before its month is over still takes the credits dated after it.
    A cheque recorded anew after that download (deleted then recorded again, a sale's payment corrected) on the same stay or
    sale takes the exported day of the one it replaces, once; a cheque that already existed at the download never does.
    A month downloaded before this version counts as downloaded.

    **What the files could not follow is refused** (409, nothing changes, the message names the month): money a download
    writes becoming a cheque (internal cash is in no file and may); an exported cheque changing method; a pending cheque corrected
    to another method on a day inside a downloaded month (choose a day of a month not downloaded). Where a file's content is
    known, the content alone decides whether a payment is in it. Where it is not (downloaded before this version), the month
    counts as holding every payment booked in it up to its download day, and a payment taken back on the fiche is remembered at
    that moment, so recording it again as a cheque is refused like correcting it. The month in progress is never closed for
    « choisissez une date » : it is downloaded again once over. A refund or money kept is not a payment a new cheque could
    replace.

### 3.5 Suivi financier (D4)

24. A cheque not yet credited counts in « Reste à encaisser », expected on its planned date, and feeds the
    dashed part of « Trésorerie de l'exercice ». It moves to « Encaissé » on the day of its credit. Encaissé + Reste à encaisser still equals the
    revenue ([mobile-dashboard-exercise-cash.md](../planning/mobile-dashboard-exercise-cash.md) rule 12). The guest's own balance is not touched (rule 8).

### 3.6 Reminder (D5)

Without a bank connection the reminder is empty by design: a cheque is booked on its planned day (rule 22), so none is left
pending from that day on.

25. From the planned date on, the home's « À traiter » shows « Chèques à déposer » with the count and the total. A line
    leaves when the cheque is reconciled.

### 3.7 Sales outside a stay (D6)

26. A cheque taken on a standalone sale carries its planned date in the payment's tenders; rules 3-5, 8-10 apply to its payment as
    written on the visit's fiche. No table changes: `standalone_sale_payments.tendersJson` holds it.
27. The reconciliation now expects that cheque: one receipt per payment, `sale:standalone:<saleId>:cheque-<paymentId>`, with rules 12-15.
    Its confirmation writes the bank proof only. The payment's badge reads « À rapprocher », then « Rapproché ».
28. In the journal, the cheque's part of a sale day is an entry of its own, dated by rules 16-17 and 22; the rest of the day keeps its entry.
    The two add up to the uncut day to the cent, per VAT class and rate, and the VAT is cut in the order the money was written, as today.
29. Correcting or removing a payment whose cheque is reconciled is refused, like a payment covered by a card batch.
30. The activity card of the plugin counts the cheque as rule 24 does.

### 3.8 A cheque handed back

31. A cheque handed back to the guest before it was cashed is **undone on the fiche** (« Annuler » on its payment, whole when it
    paid several rows: [mixed-method-payments.md](mixed-method-payments.md) rule 51; « Modifier » when it is one
    of several methods), then the stay is cancelled. The dialog « Annuler le séjour » says so when the stay has a cheque not cashed yet:
    « Chèque pas encore encaissé : 180,00 €. S’il est rendu au client, annulez d’abord ce paiement sur la fiche. » It blocks nothing: a
    cheque kept is cashed as planned. Once the stay is cancelled its payments are closed, as for any method.
    Two payments have no « Annuler », by cheque or otherwise: a collected installment (the notice then names the amount only) and a payment
    of a sale or a visit. Their cheque handed back stays in « Chèques à déposer »; « Modifier » records what replaced it.
    A gesture taking the cheque back **after** the cancellation was built then dropped (2026-12-24): the cancellation has already written the
    indemnity and the credit note of the money kept, which it would have had to unwrite.

**Edge cases:**
- Payment undone → its settlement goes and so does its planned date; refused once reconciled.
- Cheque credited before its planned date → booked on the credit day.
- Cheque credited on a day before the received day (a date typed late) → booked on the received day.
- Cheque reconciled after the month of its credit was downloaded → that month does not move; booked on the 1st of the next
  month not downloaded.
- A refund on a stay whose cheque is pending → the refund counts in « Encaissé » (which may be negative on that stay); the
  cheque stays whole in « Reste à encaisser ». A stay whose amount fell below its cheque lists only what is left of it.
- Amount credited differs from the cheque → « Écart de montant », as today.
- Stay cancelled while the cheque is not credited → the cheque stays listed (rule 21) until it is reconciled, or the payment undone before the cancellation (rule 31).
- Cheque re-recorded or corrected with a received day later than the month it was held in → still booked there.
- Stay out of the reconciliation's period → the cheque is still expected: a planned date is enough to put it in scope.

### 3.9 Amendment of 2026-12-25 — the cheque number

[reservation-fiche-declutter.md](../reservations/reservation-fiche-declutter.md) rules 14 to 18 add `payment_tenders.chequeNumber`: an
optional number (spaces removed, 1 to 20 digits kept as text, leading zeros kept), asked beside « Encaissement prévu le » wherever it is asked
(the shared `ChequeDateField`), validated in `paymentTenders.js` (400, field `chequeNumber`, also on another method), kept by a correction
that does not mention it, cleared by `null` or `''`, never changed by a SAS opened again. It is read on the fiche (« Chèque n° 1234567 reçu le
25/12 · encaissement prévu le 15/01 »), in « Chèques à déposer », in the awaited cheques of the accounting page and on the receipt of the bank
reconciliation, where a credit holding the number as a whole word with the exact amount is proposed « sûr » (never confirmed alone, `autoConfirm.js`).
The accounting exports are unchanged. §8 no longer leaves the cheque number out of scope.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| schema | `server/src/schema.sql` | T | `payment_tenders.plannedBankDate`. |
| bootstrap | `server/src/db/bootstrap.js` | T | Idempotent boot step adding the column (a new file of `server/src/migrations/`). |
| utils | `server/src/domains/pricing/utils/arrivalPaymentGroup.js` | T | A group keeps that it was said « CB »; the words of its means (§3.1). |
| utils | `server/src/domains/reservations/utils/arrivalPaymentHistoryText.js` | T | History sentence with those words. |
| models | `server/src/domains/reservations/models/reservationsSettlementModel.js` | T | Marks a new group « CB ». |
| models | `server/src/domains/reservations/models/reservationsSasCommitModel.js` | T | Same from the SAS; a recommit keeps it. |
| controllers | `server/src/domains/reservations/controllers/reservationsReadController.js` | T | `midStayNoteCheques`. |
| models | `server/src/domains/finance/models/financeModel.js` | T | The pending share of a stay, refunds included. |
| utils | `server/src/plugins/accounting-export/settings.js` | T | Each download keeps the cheques it held (rule 23). |
| plugin | `server/src/plugins/accounting-export/index.js` | T | Hands the downloaded entries to it. |
| plugin | `server/src/plugins/online-payment/reconciliation/receiptsExportReader.js` | T | Breakdown of a sale's cheque receipt. |
| plugin | `server/src/plugins/hourly-resources/bookingsModel.js` | T | A refused payment names its field. |
| utils | `server/src/domains/pricing/utils/paymentTenders.js` | T | Validates the planned date (rules 4-5), the cheque share of a settlement, the history wording. |
| models | `server/src/domains/payments/models/paymentSettlementsModel.js` | T | Reads and writes `plannedBankDate`. |
| models | `server/src/domains/payments/models/readViews.js` | T | Exposes the column in `read_payment_tenders`. |
| utils | `server/src/domains/payments/utils/paymentSettlementService.js` | T | One-line cheque settlement; the « already reconciled » guard knows the cheque's key. |
| controllers | `server/src/domains/reservations/controllers/reservationsPaymentController.js` | T | Accepts a cheque on a ledger row; reception limited to one cheque (rule 7). |
| controllers | `server/src/domains/reservations/controllers/reservationsArrivalPaymentController.js` | T | Single arrival payment by cheque. |
| controllers | `server/src/domains/payments/controllers/installmentsController.js` | T | Installment by cheque, `paidMethod` stays `cheque`. |
| utils | `server/src/domains/reservations/utils/reservationLedger.js` | T | Row wording of rules 8-9. At 1 021 lines: the wording goes to a sibling helper. |
| models | `server/src/domains/finance/models/bankCreditDays.js` | T | Day of a cheque share: credit day, planned day without reconciliation, or no day (rules 16-19, 22). |
| utils | `server/src/domains/finance/utils/accounting/accountingOutput.js` | T | Cuts a mixed settlement in two entries (rule 18). |
| models | `server/src/domains/finance/models/pendingChequesModel.js` | C | The cheques not credited yet: the one source of rules 21, 24 and 25. |
| models | `server/src/domains/finance/models/financeDashboardModel.js` | T | Rule 24. |
| utils | `server/src/domains/finance/utils/accounting/chequeCut.js` | C | The cheque's share of a journal entry, to the cent (rules 18, 28). |
| utils | `server/src/domains/reservations/utils/chequeWording.js` | C | The sentences of rules 8-9 and 31. |
| controllers | `server/src/domains/reservations/controllers/reservationCancellationController.js` | T | `chequeNotice` in the preview (rule 31). |
| ports | `server/src/domains/reservations/ports/finance.js` | T | `withChequeBankDays`, `pendingChequesOfStay`. |
| plugin | `server/src/plugins/online-payment/reconciliation/autoConfirm.js` | T | Rule 12: never a cheque on a transfer. |
| controllers | `server/src/domains/dashboard/controllers/chequesToDepositController.js` | C | The « Chèques à déposer » subject (rule 25). |
| plugin | `server/src/plugins/sas/chequeSettlement.js` | C | A SAS or pending-card cheque recorded as a one-line settlement; what a commit replaces or refuses. |
| models | `server/src/domains/payments/models/accountingDownloadsModel.js` | C | What the accountant's downloads hold (rule 23). |
| utils | `server/src/domains/payments/utils/exportedPaymentRefusal.js` | C | The words of the refusals of rule 23. |
| sdk | `server/src/plugins/sdk/index.js` | T | Exposes the downloads model to the accounting plugin. |
| plugin | `server/src/plugins/accounting-export/accountingModel.js` | T | Finds a stay by its cheque credit, beyond the 62 days (rule 19). |
| plugin | `server/src/plugins/accounting-export/controller.js` | T | Adds `pendingCheques` to the month payload (rule 21). |
| plugin | `server/src/plugins/online-payment/reconciliation/expectedReceipts.js` | T | The cheque's own receipt (rule 11). |
| plugin | `server/src/plugins/online-payment/reconciliation/receiptStates.js` | T | Rules 13-14. |
| plugin | `server/src/plugins/online-payment/reconciliation/salesExportReader.js` | T | Publishes the cheque's key to the sales connector. |
| utils | `server/src/domains/finance/utils/accounting/standaloneDocuments.js` | T | The cheque's own entry on a sale day (rule 28). |
| utils | `server/src/domains/payments/utils/salePaymentReconciliation.js` | T | Badge and « already reconciled » guard of a cheque payment (rules 27, 29). |
| utils | `server/src/domains/payments/utils/standaloneSale.js` | T | Validates the planned date on a sale's payment (rule 26). |
| plugin | `server/src/plugins/hourly-resources/financeActivity.js` | T | Rule 30. |
| plugin | `server/src/plugins/sas/controller.js` | T | Arrival and departure by cheque. |
| plugin | `server/src/plugins/sas/pendingController.js` | T | « CB » and « Chèque » on the pending complement. |
| models | `server/src/domains/payments/models/installmentsModel.js` | T | `setPaidMethod`, after « Modifier ». |
| models | `server/src/domains/payments/models/standalonePaymentsModel.js` | T | Reads a month's sales whatever their received day. |
| utils | `server/src/domains/payments/utils/standaloneSales.js` | T | A month's sales include those whose cheque is booked in it. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| components | `client/src/components/ChequeDateField.jsx` | C | « Encaissement prévu le », shared by every place below; renders the server's refusal. |
| components | `client/src/components/reservation/PaymentMarkForm.jsx` | T | « Payé par chèque » switch and the field. |
| components | `client/src/components/reservation/FinanceSection.jsx` | T | « CB » / « Chèque » on the single payment. |
| components | `client/src/components/reservation/MidStayNoteRow.jsx` | T | A note paid by cheque reads « Chèque », not edited in place. |
| pages | `client/src/pages/reservation/useFicheState.js` | T | Holds `midStayNoteCheques`. |
| pages | `client/src/pages/reservation/useFicheLoad.js` | T | Reads it on load. |
| pages | `client/src/pages/reservation/useFicheSave.js` | T | Refreshes it after a save. |
| pages | `client/src/pages/reservation/buildFicheSections.jsx` | T | Passes it to the finance section. |
| constants | `client/src/constants/tenderMethods.js` | T | The words of the cheque field. |
| components | `client/src/components/reservation/MidStayNoteDialog.jsx` | T | Same on a note. |
| components | `client/src/components/reservation/InstallmentPlanCard.jsx` | T | Field under the method « Chèque ». |
| components | `client/src/components/TenderLines.jsx` | T | Field under a cheque line. |
| components | `client/src/components/sas/SasSettlementButtons.jsx` | T | Two buttons instead of one. |
| plugin | `client/src/plugins/sas/renderSasStepContent.jsx` | T | Arrival step. |
| plugin | `client/src/plugins/sas/renderSasDepartureRecap.jsx` | T | Departure step. |
| plugin | `client/src/plugins/sas/ArrivalPendingAlert.jsx` | T | Pending complement card. |
| plugin | `client/src/plugins/hourly-resources/ResourceArrivalDialog.jsx` | T | Visit arrival. |
| plugin | `client/src/plugins/hourly-resources/ResourceDepartureDialog.jsx` | T | Visit departure. |
| plugin | `client/src/plugins/hourly-resources/sasSettlement.js` | T | The cheque tender of a visit's SAS. |
| plugin | `client/src/plugins/accounting-export/AccountingPage.jsx` | T | List of rule 21. |
| components | `client/src/components/ReservationCancelDialog.jsx` | T | Shows `chequeNotice` (rule 31). |
| components | `client/src/components/ChequesToDepositAlert.jsx` | C | The home card of rule 25 (`GET /api/dashboard/cheques-to-deposit`), registered in `client/src/components/attentionSubjects.js`. |
| components | `client/src/components/FinanceDetailPanel.jsx` | T | A stay row names its cheque still to be credited (rule 24). |
| plugin | `client/src/plugins/accounting-export/PendingChequesBlock.jsx` | C | The block itself, from `pendingCheques` of the journal's month. |
| utils | `client/src/utils/chequeDate.js` | C | The date a screen holds (untouched: follows the received day), the single cheque tender, the refusal test. |
| components | `client/src/components/StandaloneSaleDialog.jsx` | T | A refused date shown on its cheque line. |
| plugin | `client/src/plugins/sas/ReservationSasDialog.jsx` | T | Holds the SAS's planned dates and sends them in place of the card / cash mode; sends nothing for what a recorded cheque paid. |
| plugin | `client/src/plugins/sas/ChequeKept.jsx` | C | The read-only part a recorded cheque paid (rule 10). |
| utils | `client/src/utils/isoDay.js` | T | Today in Paris, the prefill and floor of the planned date. |

The client holds no rule: the prefill is a convenience, the server validates.

### 4.3 API contract

New route: `GET /api/dashboard/cheques-to-deposit` → `{ count, totalCents, items }` (rule 25, admin only).
`GET /api/reservations/:id/cancel-preview` gains `chequeNotice`, the sentence of rule 31, when there is one. Dates are `YYYY-MM-DD`. Every refusal of the planned date is a 400 with `field: 'plannedBankDate'`.

- **A tender** gains `plannedBankDate`, required when `method` is `cheque`, refused otherwise, on every endpoint that takes `tenders`, and the optional `chequeNumber: string | null` (§3.9).
  A payment by one cheque on the fiche (ledger row, single arrival payment, note, installment) and on a sale outside a stay is
  `tenders: [{ method: 'cheque', amountCents, plannedBankDate }]` on those same endpoints (`mode: 'split'` for the single arrival payment).
- **SAS commits** answer `warning.code: 'CHEQUE_KEPT'` when the body asked to change a recorded cheque (rule 10).
- **SAS commits** take `{ plannedBankDate }` under `stayPaymentCheque`, `arrivalPaymentCheque` (arrival) or `complementsCheque`
  (departure) in place of the card / cash mode of the same block; the amount is the server's. Accepted from reception.
  A refused planned date also names its `block` (that key). A block a recorded cheque paid needs no key at all.
- **SAS read**: `cheques: { stay, arrival, departure }`, each `{ plannedBankDate, amount }` of the recorded cheque's part of that
  block, or `null`; several cheques add `lines`, one per cheque. The recap previews add `cheque: { plannedBankDate, amount, remaining }` (arrival complement, departure) and,
  on arrival, `stayCheque` (same shape), `unifiable` staying true only while the stay still owes money and no cheque paid the complement.
- **Fiche read**: `midStayNoteCheques: { [noteId]: true }`; `arrivalPayment.means` carries the words of §3.1.
- **Booking payment** (outside visit): a refused planned date answers `field: 'plannedBankDate'`.
- **Pending complement**: `mode: 'cheque'` with `plannedBankDate`; the payload lists the mode like the others. The answer of
  the settle carries `warning` (`SPLIT_NOT_RECORDED`) when the date could not be recorded, shown by the card.
- **Ledger row** (read): `action.cheque: { dueCents }` when the row can be paid by cheque; each settlement line of a cheque carries
  `plannedBankDate` and `bankedOn` (`null` until reconciled); the wording of rules 8-9 is the server's.
- **Accounting month** (read): `pendingCheques: { count, totalCents, items: [{ label, amountCents, receivedDate, plannedBankDate, opens }] }`, absent when nothing is pending.
- **Home « À traiter »** (read): one item in the existing shape (rule 25).

---

## 5. Data model

`payment_tenders.plannedBankDate TEXT` — nullable, `NULL` on every existing row (rule 23) and on every other method. The actual
date has no column (rule 15). No existing data is rewritten.

The cheques a download held (rule 23) are kept in the `lastCsvExport` value of `plugin_settings` (plugin
`accounting-export`): `cheques: { 'YYYY-MM': { at, list, held } }`, `list` = the dated cheques
`{ ledgerKey, source, buckets, amountCents, day, seen }` (`seen` = the last settlement and sale payment ids at the download),
`held` = the cents of every other payment by key (stay and bucket, installment, note, sale). No column. A download recorded
before this version has neither: its month still counts as downloaded.

---

## 6. UI / UX

- Label « Encaissement prévu le »; helper « La date réelle viendra du rapprochement bancaire. »
- « CB », « Chèque » and the cash button share a row on desktop and stack full width on `xs`, 44 px each; the date field
  opens right below, full width on `xs`, max 200 px on `sm+`.
- Selecting another method hides the field and drops its value.
- A SAS opened again: the part a cheque paid is two lines of text, no buttons; « Reste à percevoir » and its buttons follow when
  money was added. Same on `xs`.
- Comptabilité: the pending cheques are a muted block under the month's totals; stacked lines on `xs`, no block when there is none.
- « À traiter »: the item opens the list of rule 21 (the fiche directly when there is one cheque).

---

## 7. Test plan

Server, one file per subject (`cheque-planned-bank-date.<subject>.unit.test.js`), tests in parentheses:
- `validation` (3): rules 4-7. `correction` (4): rule 10.
- `journal` (7): received in December and credited in January; never reconciled; four months; cheque + CB cut to the cent;
  no bank connection; existing cheque unchanged; credit dated before the received day.
- `exported-months` (5): connect, disconnect, credit and download in every order: each cheque booked at most once, a
  downloaded month unchanged, nothing lost from both journal and pending list.
- `download-memory` (8): latest download day, a payment taken back and remembered (a dated cheque is not), refunds against what a file holds, the month
  in progress, « Modifier » on an installment, one line never « plusieurs moyens ».
- `export-guards` (11): the refusals and exported days of rule 23, months read whatever the received day, stays and sales.
- `sequence` (1): 160 seeded sequences of corrections and downloads; no payment in two files, none lost.
- `cancel-notice` (3), `whole-undo` (4): rule 31. `single-payment-replaced` (1): a single CB payment partly replaced by a cheque (rule 10). `transfer-auto-confirm` (1): rule 12.
- `reconciliation` (3), `receipts` (1): own receipt, window, states, undo, the breakdown of a sale's cheque.
- `finance` (7): rules 24, 25, tiles against rows, refund and reduced stay. `standalone` (6), `visit` (3), `activity` (1),
  `booking-field` (1): rules 26-30. `mid-stay-note` (1).
- `sas` (3), `sas-arrival` (4), `sas-reopen` (9), `sas-blocks` (13), `sas-installments` (4), `sas-after-acompte` (8): both SAS, the pending card,
  reopening, what each block's cheque pays, installment plans.
- `sas-screen-bodies` (5): the reopened SAS fed the bodies the screen sends (`cheque-reopen-bodies.json`, shared with the client).

Client, tests in parentheses: `ChequeDateField` (3), `TenderLines.cheque` (5), `PaymentMarkForm.cheque` (4),
`SasSettlementButtons.cheque` (1), `InstallmentPlanCard.cheque` (1), `MidStayNoteRow.cheque` (1), `ChequesToDepositAlert` (3),
`ArrivalPendingAlert.cheque` (2), `ReservationSasDialog.cheque` (4), `ReservationSasDialog.cheque-reopen` (5), `ChequeKept` (2),
`ReservationCancelDialog.cheque-notice` (2), `FinanceSection.whole-payment-undo` (3).

Manual, at 390, 900 and 1280 px: a cheque on the solde, on the single arrival payment, in both SAS, in « Plusieurs moyens »; reconcile
one and read the journal of both months.

---

## 8. Out of scope

- Bounced cheques, deposit slips and issuing bank (the cheque number: §3.9).
- The caution cheque, which is not cashed.
- « Chèques-vacances ».
- A reminder « Chèques à déposer » without a bank connection (§3.6).
- Undoing an exported cheque and marking it « CB » on another date: as for every other method, the earlier file is not corrected.
- Removing a sale's refund (no gesture exists), so the payment of a refunded sale stays as it is.
- Re-dating cheques recorded before this version.

---

## 9. Open questions

- To confirm with the accountant: rule 17 also moves the VAT of the cheque to the month of the credit.

**Resolved**
- 2026-12-24 — D1 to D6 (§1).
