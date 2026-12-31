# Stay invoices: one Qonto invoice per payment of a direct stay, joined to its credit and sent to the guest

| Field | Value |
|---|---|
| **Status** | Implemented (amendment 2026-12-18: rules 8b, 16-18) |
| **Branch** | `feature/stay-invoices` |
| **Created** | 2026-12-17 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

GuestFlow issues Qonto invoices for bath sessions and gift vouchers only (`specs/accounting/online-sale-invoices.md`).
A stay gets none, whatever it is paid with. Reservation 202610002 (Veillas) shows the gap: its 3rd installment
(603 €) arrived by transfer on 2026-12-14, and that credit sits in Qonto with no document attached. Adrien expected
the same automation as the baths.

What already exists:
- Every stay payment goes through `recordInstallmentPayment`
  (`server/src/domains/payments/utils/installmentPayment.js`) or `recordStayPayment`
  (`server/src/domains/reservations/utils/stayPaymentRecorder.js`), and both emit `reservation.paid`.
- The split of an installment is frozen when it is paid: `reservation_installments.paidSplit`, i.e. tax,
  accommodation, options and resources.
- A reconciled transfer is linked to the stay by `bank_reconciliation_lines(reservationId, ledgerKey)`, with
  `ledgerKey` one of `deposit`, `balance`, `installment-<n>`, `complement`, `endOfStayComplement` or `note-<id>`. A Qonto link has its credits through `creditsOf`.
- `saleInvoiceAttachments` already joins an invoice to these credits and keeps track of it in
  `sale_invoice_attachments`.
- Invoice numbers are Qonto's. There is no GuestFlow numbering to keep in step.

## 2. Goal

Each payment received for a direct stay gets its Qonto invoice without a click. The invoice is joined in Qonto to
the bank credit that carries the money, and the guest receives it.

## 3. Functional rules

### 3.A Which stays, which payments

1. **Direct stays** (what a platform guest pays us directly: `platform-stay-direct-payment-invoices.md`; Adrien, 2026-12-17): `isDirectChannel(platform)`, which includes Lodgify. A Booking,
   Airbnb or Gîtes de France stay gets no invoice, because the platform collects the money.
2. **One invoice per payment received** (Adrien, 2026-12-17):
   - each acompte or installment gets a **« Facture d'acompte »**;
   - the payment that settles the stay gets the **« Facture de solde »**;
   - a stay paid in full at once gets a single **« Facture »**.

   **Complements** (`complement`, `checkoutComplement`, `endOfStayComplement`) and **mid-stay notes** are payments
   too: each gets its own invoice. The one that settles the stay is the « Facture de solde ». The stay's total in its
   note includes them. A payment split across several methods (`payment_settlements`) is still one payment, so it
   gets one invoice. An acompte and a solde become one « Facture » only when they were recorded together (one
   payment link for the full amount, or one settlement), never when the acompte already has an invoice. The part of
   a payment taken in internal cash (« caisse interne », kept out of the books) is left out of its invoice, amount
   and split alike. A payment made entirely of internal cash gets no invoice.
   Each invoice names its kind on the Qonto document: the line description begins with « Facture d'acompte »,
   « Facture de solde » or « Facture ».
3. **Every method gets its invoice**: transfer, payment link, card, cash and cheque. Only the attachment depends
   on the method (rule 11).
4. **Start**: payments recorded from **2026-12-01** onward (Q1, Adrien 2026-12-17), so the Veillas installment of
   2026-12-14 gets its invoice. Earlier payments get none. The final invoice still lists them as « acomptes reçus »
   (rule 7).

### 3.B What an invoice says

5. **Client**: the stay's client.
   - The name is the client's first and last name.
   - The address is `street`, `postalCode` and `city` from `clients`, with country FR.
   - A missing field is sent as « . » (`sale-invoice-billing-address` rule 7).
   - A Qonto client is created once per GuestFlow client, then reused.
6. **Lines**: the money of the payment, split as it is frozen (`paidSplit`, or the payment's allocations for a
   deposit or balance bucket):
   - « Hébergement · <property> · du JJ/MM au JJ/MM »;
   - « Options »;
   - « Prestations » (resources);
   - « Taxe de séjour ».

   A line at 0 € is left out. Hébergement, options and prestations carry the VAT rate of the stay's VAT period
   (`vatRegimeModel.forRow`). The tourist tax line is at 0 %, outside VAT. When the stay's period is not subject to
   VAT, every line is at 0 % and Qonto's legal mention applies. The invoice total is the payment, to the cent
   (`expectedTotalCents`).
7. **The final invoice** carries the same kinds of lines, for the money of that last payment. Its header note gives
   the total of the stay, then the acomptes already received, each with its invoice number or, before rule 4's
   start, its date: « Total du séjour 1 809,00 € · acomptes reçus : F-2026-041 (603,00 €), 15/11 (603,00 €) ». Each
   credit is therefore covered by exactly one invoice, whose amount is that credit.
8. **Dates**: the issue date is the day the invoice is made. The performance date is the stay's dates. The title is
   « Séjour 202610002 · <property> », the reservation number and never its id. The Qonto client has no header field: the title is the description of each line, and the
   acomptes note of rule 7 is added to the first line's description.
8b. **The rank of the payment** (Adrien, 2026-12-18), so an invoice is found at a glance in Qonto. After the kind
    of rule 2, the heading names the ledger row(s) the payment covers:

    | Row | Rank |
    |---|---|
    | `deposit` | « Acompte » |
    | `installment-<n>` | « Échéance n/N », N the number of installments of the stay's plan |
    | `balance` | « Solde » |
    | `complement`, `checkoutComplement` | « Complément » |
    | `endOfStayComplement` | « Complément de fin de séjour » |
    | `note-<id>` | « Note de séjour » |

    A payment covering several rows joins their ranks with « et » (« Acompte et solde »). A rank that repeats the
    kind is left out (« Solde » after « Facture de solde », « Acompte » after « Facture d'acompte »). The heading reads
    « Facture d'acompte · Échéance 3/4 · Séjour 202610002 · Les Veillas »: the legal kind stays first.
    The heading is sent twice: as the line description of rule 8 (unchanged place) and as the Qonto invoice's
    `header`, which Qonto prints at the top of the document.
    An invoice already issued keeps its heading: Qonto does not edit a finalised invoice.

### 3.C When it is issued

9. **At the payment**: on `reservation.paid`, the plugin issues the invoices of that stay's paid payments that have
   none yet, and on `reservation.updated` it cancels the invoices of undone payments (rule 10). An hourly job does
   both for every direct stay with a payment or an active invoice in the last **60 days**, so a failed or missed
   issue is retried. The job also retries « marquer payée » when Qonto numbered the invoice but did not mark it
   paid (`markPending`), as the baths do. A failure
   is recorded on the payment (`pending`, `failed` with Qonto's message) and never blocks the payment itself.
10. **A payment undone** (« Annuler le paiement », an installment unmarked) whose invoice exists → the invoice is
    cancelled in Qonto (`cancelClientInvoice`) and recorded as cancelled. A payment marked again gets a new invoice.
    A **refund** issues no credit note (out of scope): the invoice stays and the fiche shows « Remboursé : avoir à
    faire dans Qonto ».

### 3.D Joined to the credit

11. **Where the money arrived**, as in `online-sale-invoices` rule 12:
    - **transfer**: the credit reconciled to the stay for that payment's `ledgerKey`. When the transfer is
      reconciled after the invoice exists, the invoice is joined at the next hourly pass;
    - **cheque** _(Adrien, 2026-12-30)_: the same, once the cheque is reconciled to its credit. A stay whose cheque has a planned
      bank date is watched until 60 days after that date, however old the invoice is. The fiche says « Elle sera jointe à
      l'encaissement du chèque dès son rapprochement. », then « jointe à l'encaissement du chèque du 15/01 »;
    - **payment link**: the provider's credits (`creditsOf`);
    - **card at the desk**: the day's card batch;
    - **cash**: no attachment.

    A payment recorded by settlement is reconciled under the settlement's own key (`settlement-<id>`, `settlement-<id>-cheque`): the
    invoice is joined to the credits of every settlement that paid its rows _(2026-12-30)_. Test:
    `server/src/plugins/online-payment/tests/sale-invoice-attachments.stay-keys.unit.test.js`.

    Attachments go through `saleInvoiceAttachments`, keyed `invoice:<id>:credit:<transactionId>`, so the same PDF
    is never joined twice.

### 3.E Sent to the guest

12. **The reservation confirmation** (`reservation_confirmation`, sent after the first payment) carries the
    invoice of that payment when it is issued within 30 s. Otherwise it leaves without it
    (`sale-invoice-billing-address` rule 12). The invoice counts as sent only once the confirmation actually left. If
   the confirmation is refused or fails, the invoice goes out by its own mail (rule 13). The wait never holds a
   payment request: the guest's return page and the provider's webhook answer without waiting for the mail.
13. **Every other invoice**, and one issued after the confirmation has left, goes out by its own mail: the new
    template **`stay_invoice`** (FR/EN, first person, editable, `auto` by default). It has the PDF attached as
    `<number>.pdf`. Each invoice is sent once (`mailedAt`). With no e-mail on the client, nothing is sent.
14. « Envoyer par mail » on the fiche sends it again, by hand, whatever the state.

### 3.F The fiche

15. Under each paid row of the « Paiements » ledger, a direct stay shows the existing `InvoiceAttachmentBlock`.
    Every state comes from the server:
    - « Facture d'acompte F-… jointe au virement du 14/12 dans Qonto. »;
    - while waiting: « … Elle sera jointe au virement dès son rapprochement. »;
    - for cash: « Facture F-… créée dans Qonto. »;
    - « Facture en attente » + « Réessayer »;
    - « Facture non créée : <message> » + « Créer la facture »;
    - « Facture annulée ».

    It also offers « Voir la facture », « Ouvrir dans Qonto » and « Envoyer par mail ».

    A platform stay shows nothing. On a phone the block wraps under the row, and the three actions become
    full-width buttons, as on a bath booking.

### 3.G The invoice number in the accounting exports (Adrien, 2026-12-18)

16. **Every stay journal entry whose payment has a live invoice** (`state = 'issued'`) carries its number:
    - the CSV journal: column `Pièce` (`accountant-accounting-export` rule 13);
    - the Comptabilité page's JSON preview: the entry's `invoiceNumber`;
    - the sales connector: `invoice: { number, hasPdf: false }` and the `pieceRef` of `accounting-sales-connector`
      rule 21 (the bare number, then `-2`, `-3` when one invoice covers several entries).

    The link is the payment's ledger rows: an entry of the deposit, the balance, installment *n*, a complement or a
    note takes the invoice whose `ledgerKeys` holds that row.
17. **No invoice, nothing changes**: a platform stay, a payment before 2026-12-01, a cancelled invoice, a stay
    entry that is not a payment (discount, tip, penalty, refund, compensation, tax fall) keep today's empty `Pièce`
    and today's `<reservationNumber>-<CODE>-<YYMM>` reference.
18. **The plugins never depend on each other.** `accounting-export` and `online-payment` ask the core for the
    invoice of a ledger row. The core answers from the live plugins' `ctx.ledgerInvoices` (rule 15's seam) and
    answers nothing when `stay-invoices` is off or removed: the exports then read as today. `ledgerRows` also gives `days`
    (`{ ledgerKey: Paris issue day }`), published as `core.payments.ledgerInvoiceDays`, for the date printed on the invoice.
19. **A payment kept in the caisse interne gets no invoice** _(loop dec3, accounting-export-1, 2026-12-25)_. Rule 2's
    « payment made entirely of internal cash » includes the row flag: an acompte, a solde, an arrival or end-of-stay
    complement or a mid-stay note marked « caisse interne » with no tender of its own and no payment link is
    kept out of `paidPaymentsOf`, whatever the method it falls back to. A mixed settlement keeps rule 2's scaling. An
    invoice already issued is not touched by code: `syncStay` leaves an ISSUED row issued while its payment is still paid but
    kept out of the books (`paidPaymentsOf(..., { includeInternal: true })`), only an undone payment cancels it (rule 10); a `pending` or `failed` row (no invoice ever issued) is cancelled as soon as its payment is flagged;
    the owner decides (F-2026-024). Tests: `server/src/tests/stay-payments-read.internal-cash-flag.unit.test.js`,
    `server/src/plugins/stay-invoices/tests/stay-invoices.internal-flag-keeps-invoice.unit.test.js`.

20. **A processor-priced insurance line is invoiced in two lines** _(loop dec3, insurance-8, 2026-12-26; specs/payments/cancellation-insurance.md rule 36)_. `paidPaymentsOf` adds
    `insurance: { premiumCents, marginCents, marginVatRate }` to a payment of a stay that holds a split line — the part of the payment's options that is the insurance (the options of the payment weighed by the stay's
    insurance share). The invoice then carries « Options » (the rest), « Assurance annulation · prime » at 0 % and « Assurance annulation · frais de gestion » at the margin's rate (0 % under a franchise); the payment's total does not move. Test: `server/src/plugins/stay-invoices/tests/stay-invoices.insurance-split.unit.test.js`.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| plugin `stay-invoices` | `server/src/plugins/stay-invoices/index.js` | C | Registers the listener on `reservation.paid`, the hourly job, the routes and the mail template. |
| plugin `stay-invoices` | `server/src/plugins/stay-invoices/invoicing.js` | C | Finds paid payments without an invoice (rules 1-4), builds the request (rules 5-8), issues through the core issuer, cancels (rule 10), hands attachments to `saleInvoices`, triggers the mail (rule 13). |
| plugin `stay-invoices` | `server/src/plugins/stay-invoices/stayInvoicesModel.js` | C | Table `stay_invoices`. |
| plugin `stay-invoices` | `server/src/plugins/stay-invoices/migrations.js` | C | Creates the table. |
| plugin `stay-invoices` | `server/src/plugins/stay-invoices/invoiceMail.js` | C | `stay_invoice` mail (rule 13), « Envoyer par mail » (rule 14). |
| plugin `stay-invoices` | `server/src/plugins/stay-invoices/routes.js` | C | Fiche endpoints (4.3). |
| domains/payments utils | `server/src/domains/payments/utils/stayPaymentsRead.js` | C | `paidPaymentsOf(reservationId, db, { keepApart })`: each paid payment of a stay (acomptes, installments, complements, notes) with its `ledgerKey`, date, method, payment link, frozen split, internal cash left out, and whether it settled the stay. Published to the plugins through `coreServices`. |
| plugin `sdk` | `server/src/plugins/sdk/coreServices.js`, `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/registry.js` | T | Exposes `core.payments.paidPaymentsOf` / `attachToLedger` / `ledgerAttachmentView`, `core.clients.setQontoClientId`, and the seams `ctx.ledgerInvoices`, `ctx.confirmationAttachments` and `ctx.mail.autoSends` (SDK 2.90.0, v4.31.1). |
| domains/payments utils | `server/src/domains/payments/utils/paymentPollRunner.js` | T | `processPaidLink` fires the confirmation without awaiting it: the return page and the webhook never wait for the 30 s (rule 12). |
| domains/payments models | `server/src/domains/payments/models/stayPaymentsReadModel.js` | C | The SQL of `paidPaymentsOf`: installments, settlements and tenders, paid links (those of the quote the stay was converted from included), the stay through `read_reservations`. |
| domains/payments utils | `server/src/domains/payments/utils/basketPayments.js`, `server/src/domains/payments/utils/pluginLedgerTranches.js` | T | Routes `attachToLedger` / `ledgerAttachmentView` to the payment provider; `decorateLedger` gives a paid row its `invoice` from `ctx.ledgerInvoices`. |
| domains/clients | `server/src/domains/clients/models/clientsWritesModel.js`, `server/src/domains/clients/models/readViews.js` | T | `setQontoClientId` (the only writer of `clients.qontoClientId`), the column in `read_clients`. |
| db | `server/src/schema.sql`, ~~`server/src/migrations/steps/sinceV4300.js`~~ | T | `clients.qontoClientId` (`server/src/schema.sql`), added on boot to an existing database. |
| plugin `online-payment` | `server/src/plugins/online-payment/reconciliation/saleInvoiceAttachments.js`, `server/src/plugins/online-payment/reconciliation/index.js`, `server/src/plugins/online-payment/invoiceIssuer.js` | T | `attachToLedger` joins a stay invoice to the credits `bank_reconciliation_lines` tie to its ledger rows (a transfer never turns « failed »); the issuer gets `cancel` and a `performanceEndDate`. |
| domains/finance utils | `server/src/domains/finance/utils/invoiceIssuers.js` | T | Contract of the issuer: `cancel`, `performanceEndDate`. |
| domains/reservations | `server/src/domains/reservations/utils/reservationEmailSender.js`, `server/src/domains/reservations/utils/confirmationInvoice.js` | T/C | The confirmation waits up to 30 s for the first invoice and joins it (rule 12), through the live plugins' `confirmationAttachments` (`{ files, commit }`: the sender calls `commit()` once the confirmation left). |
| domains/emails | `server/src/domains/emails/utils/guestEmailSequenceRunner.js`, `server/src/domains/emails/utils/invoiceMail.js`, `server/src/domains/reservations/ports/emails.js`, `server/src/db/bootstrap.js` | T | `sendSequenceMail` takes the attachments; `createMailer` takes a `stableKey`. |
| domains/emails | `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js`, `server/src/domains/emails/utils/templateTokens.js`, `server/src/domains/emails/utils/templateWhen.js`, `server/src/domains/emails/utils/emailTimeline.js`, `server/src/domains/emails/utils/outsideMailTemplates.js`, `server/src/domains/emails/utils/outsideMailSamples.js` | T | `stay_invoice` template, `auto`, its tokens, its place in the timeline. |
| plugin host | `server/src/plugins/index.js`, `server/src/domains/settings/utils/pluginCatalogue.js` | T | The plugin joins the built-in list and the catalogue. |
| plugin `stay-invoices` | `server/src/plugins/stay-invoices/invoicing.js` | T | Rule 8b: the rank of each ledger row (N from the stay's installments), the heading, `header` on the request; `ledgerRows` also answers the invoice number for the exports (rule 16). |
| domains/payments utils | `server/src/domains/payments/utils/qonto/qontoClient.js` | T | `createClientInvoice` takes `header` and sends it as Qonto's `header`. |
| plugin `online-payment` | `server/src/plugins/online-payment/invoiceIssuer.js` | T | The issuer passes `header` through. |
| domains/finance utils | `server/src/domains/finance/utils/invoiceIssuers.js` | T | Contract of the issuer: `header` (optional). |
| domains/payments utils | `server/src/domains/payments/utils/pluginLedgerTranches.js` | T | `ledgerInvoiceNumbers(reservationId)`: row → live invoice number, from the live plugins' `ctx.ledgerInvoices` (rule 18). |
| plugin `sdk` | `server/src/plugins/sdk/coreServices.js` | T | Exposes `core.payments.ledgerInvoiceNumbers` (SDK minor bump through a `versions.d/` fragment). |
| plugin `accounting-export` | `server/src/plugins/accounting-export/accountingModel.js`, `server/src/plugins/accounting-export/salesOfMonth.js` | T | Gives each stay payment entry its `piece` from `ledgerInvoiceNumbers` (rule 16); `salesOfMonth` hands it to the connector. |
| domains/finance utils | `server/src/domains/finance/utils/accounting/exporters/csvJournal.js`, `server/src/domains/finance/utils/accounting/exporters/salesJson.js` | T | `Pièce` / `invoiceNumber` filled for a stay entry with a `piece`, no longer only for a standalone one. |
| plugin `online-payment` | `server/src/plugins/online-payment/reconciliation/salesExport.js`, `server/src/plugins/online-payment/reconciliation/salesExportReader.js` | T | A stay entry with a `piece`: `invoice` filled and `pieceRef` per `accounting-sales-connector` rule 21. |
| architecture | `docs/architecture/model.mjs` | T | The new plugin's component. `stay_invoices` is a plugin table: it is not in `server/src/schema.sql`, so it has no entry in `tableOwners`. |


### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| components | `client/src/components/InvoiceAttachmentBlock.jsx` | T | Reused; gains `kindLabel` (« Facture d'acompte », « Facture de solde », from the server) and the transfer wording (`attachment.transfer`). |
| components/fiche | `client/src/components/fiche/PaymentLedger.jsx` | T | Draws `row.invoice` under a paid row through the `ledger.invoice` slot. |
| plugin `stay-invoices` | `client/src/plugins/stay-invoices/StayInvoiceSlot.jsx`, `client/src/plugins/stay-invoices/index.js` | C | Fills the `ledger.invoice` slot with `row.invoice` and the plugin's endpoints. |
| plugin host | `client/src/plugins/index.js`, `client/src/constants/plugins.js` | T | The module joins the built-in list. |

### 4.3 API contract

| Method | Path | Body | Response |
|---|---|---|---|
| GET | (existing fiche ledger) | — | Each paid row of a direct stay gets `invoice: { number, kind, state, attachment, mailable }`. |
| POST | `/api/stay-invoices/:reservationId/:ledgerKey/issue` | — | `{ ok, invoice }` or `{ error, code }` — « Réessayer » / « Créer la facture ». |
| GET | `/api/stay-invoices/:reservationId/:ledgerKey/pdf` | — | The PDF. |
| GET | `/api/stay-invoices/:reservationId/:ledgerKey/app-url` | — | The Qonto address. |
| POST | `/api/stay-invoices/:reservationId/:ledgerKey/attach` | — | `{ ok, attachment }` — « Réessayer » of the attachment. |
| POST | `/api/stay-invoices/:reservationId/:ledgerKey/mail/preview`, `.../mail` | `{ to?, lang? }` | The mail dialog's preview, then `{ sent }`. |

## 5. Data model

`stay_invoices`:

| Column | Type / content |
|---|---|
| `id` | PK |
| `reservationId` | — |
| `ledgerKey` | — |
| `ledgerKeys` | JSON: every row a merged payment covers (acompte and solde of a stay paid at once: `deposit`, `balance`). |
| `paymentKey` | Unique: the stay, the ledger key and a sequence, so a payment marked again gets a new invoice. |
| `paymentLinkId` | The payment link that carried the money, when it was a link. |
| `kind` | `deposit`, `final` or `full` |
| `qontoInvoiceId`, `number` | Qonto's |
| `amountCents` | — |
| `state` | `pending`, `issued`, `failed` or `cancelled` |
| `error`, `attempts` | — |
| `markPending` | 1 while Qonto has not taken « marquer payée » (retried by the hourly job, rule 9). |
| `mailedAt`, `issuedAt`, `cancelledAt` | — |

`clients` gains `qontoClientId TEXT NULL`. Only the `clients` model writes it, through a core service.

## 6. UI / UX

Interactive mock-up: `docs/specs/2026-12-17-stay-invoices.html`. It shows the « Paiements » ledger of a direct stay
with three payments in different states, on desktop and on mobile, plus the mail and the invoice of each kind.

## 7. Test plan

### Server unit tests

- `server/src/plugins/stay-invoices/tests/stay-invoices.review-fixes.unit.test.js` (9 tests) and `server/src/tests/stay-invoices.confirmation-claim.unit.test.js` (1): an undone payment cancelled after the mail, the 60-day window, complements and notes, the row recording amount and kind, internal cash, the kind on the document, `markPending` retried, quote links, the confirmation claim and « Envoyer par mail » recording itself.
- `server/src/plugins/stay-invoices/tests/stay-invoices.unit.test.js` (16 tests):
  - direct versus platform stay;
  - acompte, final and full invoices;
  - a split invoice that adds up to the payment;
  - the tourist tax at 0 %;
  - a stay not subject to VAT;
  - the start date;
  - « . » for a missing address;
  - one invoice per payment, never two;
  - undo → cancel;
  - the transfer reconciled later → joined;
  - the mail sent once, and only when the template is `auto`.
- `stay-payments-read.unit.test.js` (4 tests): an installment plan, a deposit or balance bucket (and the two recorded together, never when the acompte has its invoice), and a mixed settlement.
- Client: `client/src/plugins/stay-invoices/__tests__/StayInvoiceSlot.states.test.jsx` (6 tests): every state of the block.

- Amendment 2026-12-18, `server/src/plugins/stay-invoices/tests/stay-invoices.rank-and-pieces.unit.test.js` (9 tests): the rank of each row (acompte, échéance n/N, solde, complement, note, « Acompte et solde », rank left out after « Facture de solde »), `header` equal to the line heading; a stay entry's `Pièce` in the CSV, `invoiceNumber` in the JSON, `invoice` and `pieceRef` in the connector; a cancelled invoice and a plugin switched off → today's output; a stay cancelled after its invoice keeps the number.

### Manual UI verification

- Fiche of a direct stay at 390 px and 1280 px: the three states, the three actions, nothing on a Booking stay.
- After installation: Veillas (202610002) 3rd installment → « Facture de solde » joined to the transfer of 14/12,
  sent to the guest.

## 8. Out of scope

- Credit notes for refunds or cancellations: made by hand in Qonto (rule 10).
- The platform's own money on a platform stay (`platform-stay-direct-payment-invoices.md`).
- Payments before the start date (rule 4).
- Rewriting invoices already issued (F-2026-023, F-2026-024): Qonto does not edit a finalised invoice.
- The rank in the fiche's invoice block and in the `stay_invoice` mail: the fiche row already names the payment.

## 9. Open questions

None.

Resolved (Adrien, 2026-12-18):
- The heading keeps the legal kind and adds the rank (« Facture d'acompte · Échéance 3/4 ») (rule 8b).
- The invoice number goes to every export: CSV `Pièce`, the page's preview, the sales connector (rule 16).

Resolved (Adrien, 2026-12-17):
- Direct stays only (rule 1); one invoice per payment (rule 2).
- Q1. Start date: payments recorded from 2026-12-01 (rule 4).
- The confirmation waits up to 30 s for the first invoice, as vouchers and baths do (rule 12).
