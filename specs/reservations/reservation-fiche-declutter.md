# Reservation fiche — only what concerns the stay

| Field | Value |
|---|---|
| **Status** | Implemented (approved 2026-12-25) |
| **Branch** | `feature/reservation-fiche-declutter` |
| **Created** | 2026-12-25 |
| **Author** | Adrien |
| **Related PR** | The squash commit of `feature/reservation-fiche-declutter` |
| **Summary page** | [docs/specs/2026-12-25-reservation-fiche-declutter.html](../../docs/specs/2026-12-25-reservation-fiche-declutter.html) — interactive mock and the decisions |

---

## 1. Context

Three stored fiches measured at 1440 px are 4560, 5184 and 5813 px tall. « Options et ressources » takes 1480 to 2283 px, mostly
for options nobody took. The amounts are repeated by « Ventes du séjour », the « Finance » ledger, the installment card and the
« Résumé tarifaire ». « Marquer perçu », the button that records a payment (a cheque and its planned bank date included, since
[cheque-planned-bank-date.md](../payments/cheque-planned-bank-date.md)), is an outlined button at the bottom of the page.

**Decided by Adrien on 2026-12-25:** one button for all the options not taken; resources and « toujours visibles » options fold
too; a quote being created stays unfolded as today; the cheque form is right but its button must be more visible and it must take
the cheque number; the whole fiche must be tidied.

## 2. Goal

The operator opens a fiche and reads the stay, what was taken and what is still owed, without scrolling past what does not
concern it, and records a payment, cheque number included, from what they see first.

## 3. Functional rules

Rules marked (Qn) carry the decision taken on that question (§9).

### 3.1 Options and resources

1. On a stored reservation the card shows only what is taken: options and resources with a quantity, included or mandatory options,
   bed linen forced by the property, custom lines, and read-only lines the stay carries.
2. Everything else, categories, `alwaysVisible` options and resources together, sits behind one button: « Voir les N autres »,
   « Voir l'autre », or « Voir les N options » / « Voir l'option » when nothing is taken. « Réduire » folds it back.
3. The fold is local UI state, closed at each opening. Unfolded, the card is today's: same order, same categories.
4. An option switched on stays in view, before saving too. Switching it off while folded hides it. Switching never remounts the row
   nor loses the keyboard focus.
5. A fold never hides a charge, a refusal, a resource in conflict on the dates, nor an option a live plugin reports on for this stay
   (an insurance still active although its line was removed).
6. A fiche being created (reservation or quote) shows its options as today. (Q7) So does a stored quote.
7. « Options personnalisées » shows its title only when it has a line; « Ajouter une ligne » stays in view.
8. On a composed stay each property card, and « Options du séjour », folds on its own with rules 1 to 5.
9. This amends rules 7 to 11 of [option-categories.md](../options/option-categories.md) for a stored reservation. The public site is unchanged.

### 3.2 Recording a payment

10. « Marquer perçu » and « Marquer reçu » read « Encaisser ». The caution keeps « Recevoir » / « Restituer ».
11. The server names the next row to collect (`ledger.nextDueKey`): the first unpaid row, in ledger order, whose action records a
    payment and is not disabled, or the first unpaid installment of a plan (marked from the plan's card); never the caution. Its button
    is the only filled one. A row paid in part is still to collect: its reste carries the button (« Encaisser » too).
12. (Q1, amended by rule 26 below lg) A platform payout is announced at its expected net. The summary shows « Reste à percevoir », its amount and « Encaisser · <row> <amount> ». Below `lg` the button sits in the
    sticky bottom bar. It brings « Finance » into view, opens that row's form and focuses its date. It writes nothing itself.
    A row paid in part is announced at its reste, and the form of that reste opens.
13. That button is absent when nothing is due, on a cancelled or replaced stay and on a quote. With unsaved changes it behaves as the
    row's own: an installment, whose card is then frozen, cannot be collected.

### 3.3 Cheque number

14. Wherever « Encaissement prévu le » is asked, « N° de chèque » is asked beside it: fiche, SAS, « Plusieurs moyens », installments,
    mid-stay note, bath visits, counter sale.
15. (Q6) It is optional. Spaces are removed; 1 to 20 digits, kept as text so that leading zeros survive. Refusal:
    « Numéro de chèque : chiffres uniquement. », on the field. A number on another method is refused (400).
16. It is corrected through « Modifier », under the rules that govern the planned date, and the history records it. A correction
    that does not mention the number keeps it. A SAS opened again never changes it.
17. It is read on the fiche (« Chèque n° 1234567 reçu le 25/12 · encaissement prévu le 15/01 »), in « Chèques à déposer », in the
    awaited cheques of the accounting page and on the receipt offered by the bank reconciliation. Accounting exports are unchanged.
18. The reconciliation never confirms on the number alone. When the credit's label, reference or note holds it as a whole word and
    the amount is exact, the proposal is ranked « sûr » with the reason « Numéro de chèque dans le libellé ». A credit that also names the reservation keeps the proposal of the reservation number.
    The only cheque credit in the data examined carries the drawer's name and an empty reference: the number is first a visual check.

### 3.4 The rest of the fiche

19. (Q2) On a stored reservation « Séjour » and « Voyageurs » open in reading mode with « Modifier ». A warning, a refusal or a
    capacity overrun opens the card concerned, which stays open once it is answered. « Plateforme » moves into « Séjour ».
20. (Q3) « Ventes du séjour » shows the number of lines, what remains to pay and « Ajouter un produit »; « Détail » unfolds the lines.
21. (Q4) The adjusted price and the discount fold under « Ajuster le prix ». When either is set, its value is shown in plain text
    while folded. « Actualiser tarifs » stays in view.
22. (Q5) The summary no longer lists the payments, acompte, solde and caution already in « Finance ».
23. A plan entirely paid, without excess, hides its card too: its installments are the ledger's rows. Rows hidden from the display only (the ledger still serves them, flagged `hidden`): « Acompte » without object, « Caution restituée » before the caution is received, the installment card when no plan
    exists and none can be created. An installment plan keeps its card for what the ledger does not say: amounts and dates to
    change, transfer label, what remains to plan.
24. A locked or cancelled fiche folds in the same way; « Modifier » is then absent. On a locked stay « Plateforme » stays editable, as before,
    beside the facts of « Séjour ».
25. **Loop r1 reading of 2026-12-25 — polish.**
    (a) « Reste à percevoir » and « Encaisser » are one footer of the summary's scroll area (`position: sticky; bottom: 0`, from `lg` only: below it the card does not scroll and the sticky bar carries « Encaisser »): in view on a laptop whatever the fiche's length.
    (b) The caption under « Prix hébergement » prints its « · » only when something follows it (a stay paid by an installment plan names no payment).
    (c) The reading cards name their facts « Dates » (card « Séjour ») and « Composition » (card « Voyageurs »), never the card's own title again; « Modifier » sits on the title line in both, the capacity line moves to the card's body — since 2026-12-28 a muted caption « Jusqu'à N voyageurs · N bébés » at the card's foot ([property-capacity-single-total.md](property-capacity-single-total.md)).
    (d) A plugin's bar action reads its own tooltip in the phone's overflow menu, never a generic label.
    (e) The planning/arrival card says « Complément perçu : X » once collected (planning-arrival-alerts).
26. **« Reste à percevoir » is said once below `lg` (2026-12-26, loop dec3 reservations-10 a, owner decision).** When the sticky bar carries « Reste à percevoir » beside « Encaisser » (something to collect), the summary opened from the bar ends on « Total du séjour » and does not print the closing line again; « Finance » keeps its row. With nothing to collect the closing line stays (the bar then carries the total). From `lg` unchanged (rule 25 a). Test `PricingSummary.reste-once.test.jsx`.
27. **The « Client » card reads like « Séjour » and « Voyageurs » (2026-12-26, loop dec3 reservations-10 b, owner decision).** On a stored reservation (not a quote, not a fiche being created) « Changer le client » and « Nouveau client » sit behind « Modifier » on the title row (`FoldableClientCard`, a fold around `ClientSectionCard`), closed at each opening; the client chip, badges and CGV lines stay in view. Test `FoldableClientCard.test.jsx`.

## 4. Architecture

`docs/architecture/model.mjs` is updated for each created file.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `utils/` | `server/src/domains/reservations/utils/reservationLedger.js` | T | « Encaisser », `nextDueKey`, rows hidden by rule 23 |
| `utils/` | `server/src/domains/reservations/utils/chequeWording.js` | T | The number in the wording |
| `utils/` | `server/src/domains/pricing/utils/paymentTenders.js` | T | Validates and normalises `chequeNumber` |
| `models/` | `server/src/domains/payments/models/paymentSettlementsModel.js` | T | Reads and writes it |
| `models/` | `server/src/domains/payments/models/readViews.js` | T | Publishes it |
| `utils/` | `server/src/domains/payments/utils/paymentSettlementService.js` | T | Correction keeps or changes it, history |
| `utils/` | `server/src/domains/payments/utils/standaloneSale.js` | T | Counter sale |
| `controllers/` | `server/src/domains/payments/controllers/installmentsController.js` | T | Installments |
| `controllers/` | `server/src/domains/dashboard/controllers/chequesToDepositController.js` | T | « Chèques à déposer » |
| `models/` | `server/src/domains/finance/models/pendingChequesModel.js` | T | Awaited cheques |
| plugin | `server/src/plugins/sas/chequeSettlement.js` | T | Arrival and departure |
| plugin | `server/src/plugins/hourly-resources/visitLedger.js` | T | Bath visits |
| plugin | `server/src/plugins/online-payment/reconciliation/expectedReceipts.js` | T | Number on the receipt |
| plugin | `server/src/plugins/online-payment/reconciliation/matcher.js` | T | Rule 18 |
| `server/src/migrations/` | `server/src/migrations/steps/sinceInstalledRelease.js` | T | Adds the column |
| schema | `server/src/schema.sql` | T | Adds the column |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `components/` | `client/src/components/reservation/ExtrasSection.jsx` | T | Taken lines in view, one fold for the rest |
| `components/` | `client/src/components/reservation/OptionCategorySection.jsx` | T | Unfolded view and creation |
| `components/` | `client/src/components/FoldToggle.jsx` | C | The button of a fold (« Détail », « Modifier », « Voir les N autres ») |
| `components/` | `client/src/components/reservation/FoldableClientCard.jsx` | C | Rule 27 |
| `components/` | `client/src/components/fiche/ClientSectionCard.jsx`, `client/src/components/PricingSummary.jsx` | T | Rules 26, 27 |
| `components/` | `client/src/components/reservation/FactList.jsx` | C | Facts of a card in reading mode |
| `components/` | `client/src/components/reservation/StaySection.jsx` | T | Reading mode, platform |
| `components/` | `client/src/components/reservation/GuestsBedsSection.jsx` | T | Reading mode |
| `components/` | `client/src/components/reservation/FinanceSection.jsx` | T | Folded price block, opens the row asked by the summary |
| `components/` | `client/src/components/reservation/InstallmentPlanCard.jsx` | T | Rule 23 |
| `components/` | `client/src/components/LedgerList.jsx` | T | Filled button on `nextDueKey` |
| `components/` | `client/src/components/fiche/PaymentLedger.jsx` | T | « Encaisser » on the reste of a row paid in part, opened on the summary's request |
| `components/` | `client/src/components/PricingSummary.jsx` | T | What remains to collect and its button |
| `components/` | `client/src/components/StickyTotalBar.jsx` | T | The button below `lg` |
| `components/` | `client/src/components/ExtraSalesPanel.jsx` | T | Folded lines |
| `components/` | `client/src/components/ChequeDateField.jsx` | T | Date and number together, so that every place gets both |
| `components/` | `client/src/components/TenderLines.jsx` | T | Carries the number |
| `components/` | `client/src/components/reservation/PaymentMarkForm.jsx` | T | Carries the number |
| `utils/` | `client/src/utils/chequeDate.js` | T | Number in the cheque tender |
| `pages/` | `client/src/pages/ReservationPage.jsx` | T | Platform card removed, summary button wired |

### 4.3 API contract

- A cheque tender accepts and returns `chequeNumber: string | null`, wherever it carries `plannedBankDate`. Refusal: 400, field `chequeNumber`.
- The reservation ledger returns `nextDueKey: string | null`.

## 5. Data model

`payment_tenders.chequeNumber TEXT`, nullable. Existing rows stay null; nothing is lost.

## 6. UI / UX

See the summary page. Phone: one column, the bottom bar carries « Reste à percevoir » and « Encaisser », the date and the number
stack, targets are 44 px. Folds follow `DESIGN.md`: they keep the focus, expose `aria-expanded` and respect `prefers-reduced-motion`.

## 7. Test plan

- Server: cheque number (spaces, leading zeros, letters, 21 digits, other method, correction with and without it, migration),
  `nextDueKey` (acompte, solde, complement not collectible yet, platform payout, paid in part, all paid, cancelled), rule 23 rows, rule 18 proposal.
- Client, one file per subject: options fold (reservation, creation, quote, composed stay, switch on and off, focus, conflict),
  summary button, reading mode opened by a refusal, folded sales and price.
- Manual: a direct, a platform, an installment, a composed, a locked and a cancelled stay, and a quote, at 390, 900 and 1440 px.

## 8. Out of scope

- Reordering the cards; changing any price, tax or accounting entry; the public site.
- The content of the bath fiche (its options fold is `feature/bath-fiche-fold-unselected-options`); it inherits rules 10, 11 and 14. _(Taken up on 2026-12-26: outside-booking-fiche-page rule 46.)_
- Reading the number from a photo of the cheque.

## 9. Open questions

None. Resolved by Adrien on 2026-12-25, on the summary page:

1. « Encaisser » in the summary and in Finance.
2. « Séjour » and « Voyageurs » in reading mode, with « Modifier ».
3. « Ventes du séjour » folded on one line.
4. Adjusted price and discount folded under « Ajuster le prix ».
5. The summary shows only what remains to collect.
6. The cheque number is optional.
7. A stored quote shows all its options, as at creation.
