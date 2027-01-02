# Invoices of the sales paid online, joined to the bank credit that carries them

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-online-payment`: rules 1-22, 29 |
| **Branch** | `feature/online-sale-invoices-attached` |
| **Created** | 2026-12-07 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary page** | `docs/specs/2026-12-07-online-sale-invoices.html` |
| **Extends** | [resource-booking-pricing-and-invoicing.md](https://github.com/adn-dev-adrien/guestflow-plugin-hourly-resources/blob/main/specs/resources/resource-booking-pricing-and-invoicing.md) (rules 13-19), [gift-vouchers.md](https://github.com/adn-dev-adrien/guestflow-plugin-gift-vouchers/blob/main/specs/gift-vouchers/gift-vouchers.md) (rules 42-46), [mollie-settlement-receipts.md](https://github.com/adn-dev-adrien/guestflow-plugin-online-payment/blob/main/specs/accounting/mollie-settlement-receipts.md), [mollie-rolling-reserve-and-incoming-payments.md](../payments/mollie-rolling-reserve-and-incoming-payments.md) |

---

## 1. Context

Qonto asks for a supporting document on every transaction, and the accountant expects one invoice per sale.
Two sales are paid online on the site today, through a payment link that Mollie acquires:

- **A nordic-bath session** (`hourly-resources`, `publicSessionService.paid`, and `gift-vouchers` `useService.paid`
  for the remainder of a voucher-paid session). The session is booked with a `card` tender whose `source` is
  `payment-link:<id>`, but **no invoice is issued**: the Qonto invoice exists only once the operator clicks
  « Créer la facture » on the booking.
- **A gift voucher** (`gift-vouchers`, `orderPaid`). The voucher is issued and the buyer receives a receipt PDF by
  mail. **No invoice exists at all**: `books.js` lists the sale with `invoiceNumber: null`. Vouchers sold at the
  desk (card, cash, cheque, transfer) have no invoice either.

When a bath invoice does exist, its PDF is joined to **the wrong transaction**: `invoicing.attach` looks for the
day's on-site card batch (`Paiements-En-Personne-<dd-mm-yyyy>`, rule 17 of the resource-booking spec). Money paid
online never lands there. It lands in the Mollie settlement credit `REF T<settlement reference>`. So the invoice is
attached to the desk terminal's batch when one exists that day, and it is marked « failed » after 7 days when none
does.

Two facts shape the target (measured 2026-11-16, see `mollie-rolling-reserve-and-incoming-payments.md`):

- **Mollie pays a payment in two credits.** 80 % arrives in the settlement 3 to 5 days later. The other 20 % is held
  as a rolling reserve and arrives in another settlement 90 days later, to the day. GuestFlow already reads both
  movements (`mollie_settlement_payments.kind` = `immediate` | `release`) and pairs each one with its sale
  (`mollie_payment_splits`, `pairPayment`).
- **Every Mollie credit already carries GuestFlow's own statement** (`mollie-settlement-receipts.md`), one line per
  payment. That statement explains the credit. It does not replace the invoice of each sale.

Mollie is the acquirer only for now. Qonto is due to collect these payments itself, and how its credits will look
is not yet known.

## 2. Goal

Every sale paid online (a bath session or a gift voucher) has its Qonto invoice, issued without the operator doing
anything, and that invoice is joined in Qonto to each bank credit that carries its money. Every gift voucher sold
at the desk has its invoice too, unless its money stayed in the caisse interne.

## 3. Functional rules

### 3.F Seeing and sending the invoice (Adrien, 2026-12-07)
23. **Three actions on every issued invoice**, on the bath booking and on the gift voucher alike, beside its
    number: « Voir la facture », « Ouvrir dans Qonto », « Envoyer par mail ». They apply to any invoice the two
    plugins issued, by hand or automatically, whatever its attachment state. A cancelled invoice keeps « Voir »
    and « Ouvrir dans Qonto » only, drawn with the cancelled note above whatever offers a new invoice.
24. **Voir la facture** shows Qonto's own PDF inside GuestFlow: the server fetches it
    (`issuer.invoicePdf(invoiceId)`, built on `qontoClient.getClientInvoicePdf`) and streams it; nothing is
    stored. From `sm` it opens in a `FormDialog` with the PDF and a « Télécharger » action; on `xs` it opens the
    PDF in a new tab (mobile browsers draw embedded PDFs poorly). A PDF Qonto has not rendered yet answers 409
    « PDF pas encore prêt chez Qonto. Réessayer dans un instant. ».
25. **Ouvrir dans Qonto** opens the invoice in the operator's Qonto web app (signed-in), in a new tab. The URL is
    built by the server from the invoice id (`issuer.invoiceAppUrl(invoiceId)`); its pattern is measured on a real
    invoice before implementation and written here. If Qonto offers no stable per-invoice URL, the button opens
    the Qonto invoices list instead, and this rule is amended. *(Implemented 2026-12-07 with the list: the per-invoice
    pattern was not measured, see Q5.)*
26. **Envoyer par mail** sends from GuestFlow, never from Qonto: a new outside-stay template
    `outside_invoice` (« Facture », section « Bain et bons cadeaux » of the mail templates, French and English,
    first person, editable like the five others), with the Qonto PDF attached as `<number>.pdf`. It is a manual
    template (not in `AUTOMATIC_KEYS`): no invoice mail ever leaves without the operator's click. **Amended 2026-12-17
    (`sale-invoice-billing-address` rule 13):** the invoice also rides with the voucher mail and the bath confirmation
    when it exists within 30 s; a later one is never sent by itself.
27. **Before sending**, a dialog shows the recipient (prefilled: the booking's customer e-mail, the voucher
    buyer's `senderEmail`; editable), the language (the customer's, else French), the rendered subject and text,
    and the attachment name. An invalid or empty address is refused on the field; an English side missing is
    refused (`onEnglishMissing: 'refuse'`, like every operator click). « Envoyer » sends; the dialog closes on
    success with a toast « Facture envoyée à <address> ».
28. **Traced and resendable.** The mail is written to the outside-stay mail history (`outsideStayMailLog.record`,
    kind `invoice`), shown in the fiche's mail list, and sendable again from there (`ctx.mail.onResend`), with the
    PDF fetched again at that moment.
## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/invoicing.js` | T | `issueAtPayment(id)` (rules 1-4); `attach` chooses the target from where the money arrived (rule 12) and records one attachment per credit part; `watch` retries pending issues. |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/publicSessionService.js` | T | Calls `issueAtPayment` after the booking commits (outside the transaction, like `announce`). |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/bookingsModel.js` | T | Reads/writes `invoiceAutoState`, `invoiceAutoError`; the attachment view lists its parts. |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/migrations.js` | T | Idempotent columns `invoiceAutoState`, `invoiceAutoError` on bookings. |
| plugin `gift-vouchers` | `server/src/plugins/gift-vouchers/invoicing.js` | C | Voucher invoice: refusals (offered, caisse interne, issuer not ready), request (rule 9), issue, retry, cancelled detection. |
| plugin `gift-vouchers` | `server/src/plugins/gift-vouchers/orderPaid.js`, `server/src/plugins/gift-vouchers/offerService.js` (desk sale), `server/src/plugins/gift-vouchers/useService.js` | T | Issue after an online sale and after a desk sale; `useService.paid` calls the bath's `issueAtPayment` for the remainder. |
| plugin `gift-vouchers` | `server/src/plugins/gift-vouchers/books.js` | T | `invoiceNumber` from the voucher; nothing for a caisse-interne voucher (rules 7, 10). |
| plugin `gift-vouchers` | `server/src/plugins/gift-vouchers/migrations.js` | T | Columns `internalCash`, `qontoInvoiceId`, `invoiceNumber`, `invoiceIssuedAt`, `invoiceState`, `invoiceError`, `invoiceCancelledAt` on vouchers. |
| plugin `gift-vouchers` | `server/src/plugins/gift-vouchers/index.js` | T | Declares `gift-voucher-invoices-watch` (hourly). |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/invoiceIssuers.js` | T | Contract adds `invoicePdf(invoiceId) → { bytes, fileName } \| null` and `invoiceAppUrl(invoiceId) → string` (rules 24-25). |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/outsideMailTemplates.js`, `server/src/domains/emails/models/defaultEmailTemplatesSeed.js` | T | Template `outside_invoice`, FR + EN, manual; variables `invoiceNumber`, `saleLabel`, `amount`. |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/outsideStayMailLog.js` | T | Kind `invoice`, resend through the owner plugin. |
| plugins `hourly-resources`, `gift-vouchers` | `server/src/plugins/gift-vouchers/invoiceMail.js`, `server/src/plugins/hourly-resources/invoiceMail.js` (one each) | C | Facts of the mail (rule 26) and its send with the PDF; resend handler (rule 28). |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/basketPayments.js` (behind `sdk.core.payments`, `server/src/plugins/sdk/coreServices.js`) | T | `creditsOf(paymentLinkId)` delegating to the provider that registered it, `[]` when none. |
| plugin `sdk` | `server/src/plugins/sdk/createContext.js` + SDK version | T | Exposes `core.payments.creditsOf` and the issuer to `gift-vouchers`; SDK minor bump. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin `hourly-resources` | `client/src/plugins/hourly-resources/BookingInvoiceBlock.jsx` | T | Renders `attachment.parts` and `creditLabel` (rule 18); « Facture en attente » state. |
| plugin `gift-vouchers` | `client/src/plugins/gift-vouchers/GiftVoucherDetail.jsx` | T | « Facture » line (rule 19), reusing `BookingInvoiceBlock` in its stored mode. |
| plugin `gift-vouchers` | `client/src/plugins/gift-vouchers/NewVoucherPage.jsx` | T | « Caisse interne » for a cash desk sale (rule 20). |
| plugin `gift-vouchers` | `client/src/plugins/gift-vouchers/giftVoucherTexts.js` | T | New French strings. |
| `client/src/components/` | `client/src/components/InvoicePdfDialog.jsx` | C | Rule 24: the PDF in a `FormDialog` with « Télécharger »; new tab on xs. Generic: any Qonto invoice. |
| `client/src/components/` | `client/src/components/InvoiceMailDialog.jsx` | C | Rule 27: recipient, language, preview, send. Generic, fed by the server's preview endpoint. |

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `FieldNote`, `StatusBadge`, MUI `Alert` | Already in use on both screens. |
| **Moved to generic** | `BookingInvoiceBlock` → `client/src/components/InvoiceAttachmentBlock.jsx` (stored-invoice part only) | Two plugins now show the same invoice states; the draft part (checkbox, pending height reserve) stays in `hourly-resources`. Exposed through the SDK. |

### 4.3 API contract

| Method | Endpoint | Request body | Response | Notes |
|---|---|---|---|---|
| GET | `/api/resource-bookings/:id` | — | `invoice.attachment` becomes `{ state, creditLabel, parts: [{ part, settledOn, state }] }`, plus `invoice.autoState` | Additive; `state` keeps its values. |
| POST | `/api/resource-bookings/:id/invoice/attach` | `{ transactionId? }` | unchanged | Now routes by rule 12. |
| GET | `/api/gift-vouchers/:id` | — | adds `invoice: { number, state, error, attachment } \| null`, `internalCash` | |
| POST | `/api/gift-vouchers/:id/invoice` | `{ billing? }` | `{ ok, invoice }` or `{ error, code }` | « Réessayer » / address given. Admin. |
| POST | `/api/gift-vouchers/:id/invoice/attach` | `{ transactionId? }` | `{ ok, attachment }` | « Choisir la transaction ». Admin. |
| GET | `/api/resource-bookings/:id/invoice/pdf` · `/api/gift-vouchers/:id/invoice/pdf` | — | `application/pdf` (inline) or 409 `ISSUER_PDF_PENDING` | Rule 24. Admin. |
| GET | `…/invoice/app-url` (both) | — | `{ url }` | Rule 25. Admin. |
| POST | `…/invoice/mail/preview` (both) | `{ to?, lang? }` | `{ to, lang, subject, text, attachmentName }` or 422 `ENGLISH_MISSING` | Rule 27. |
| POST | `…/invoice/mail` (both) | `{ to, lang }` | `{ sent: true, to }` or 400 `INVALID_EMAIL` / 502 `MAIL_FAILED` | Rules 26-28. |
| POST | `/api/gift-vouchers` (desk sale) | adds `internalCash: boolean` | unchanged | Refused unless `paymentMethod === 'cash'`. |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

- `server/src/tests/outside-invoice-mail.unit.test.js` — rules 26-28 (manual only, PDF attached, FR/EN, refused
  address, history row, resend fetches the PDF again).

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.

## 10. Implementation progress

- [x] Spec approved (2026-12-07)
- [x] Server: SDK 2.61.0 seams (`ctx.paymentCredits`, `ctx.saleInvoices`, `core.payments.creditsOf / invoiceOf / attachmentView / attachToCredits / attachInvoice`), core module `invoiceMail`, template `outside_invoice` (FR + EN, manual)
- [x] `online-payment`: table `sale_invoice_attachments` (`reconciliation_v6`), `saleInvoiceAttachments.js`, hourly job `sale-invoice-attachments` and a pass after each settlement sync, issuer `invoicePdf` / `invoiceAppUrl`
- [x] `hourly-resources`: `issueAtPayment` (hooked in `bookOutside` for a payment link), routing by where the money arrived, voucher part left out, endpoints, mail
- [x] `gift-vouchers`: `invoicing.js`, `internalCash`, books carry the invoice number, hourly job `gift-voucher-invoices-watch`, endpoints, mail
- [x] Client: `InvoiceAttachmentBlock`, `InvoicePdfDialog`, `InvoiceMailDialog`, `GiftVoucherInvoice`, « Caisse interne » on the desk sale
- [x] Tests: server 5 new files (`session-invoice-at-payment` 13, `gift-voucher-invoice` 16, `sale-invoice-attachments` 13, `credits-of` 4, `outside-invoice-mail` 9), client 5 new files (`InvoiceAttachmentBlock.states` 7, `InvoicePdfDialog` 4, `InvoiceMailDialog` 6, `GiftVoucherDetail.invoice` 9, `NewVoucherPage.internal-cash` 3), plus 5 cases in `BookingInvoiceBlock.test` (owed invoice states, cancelled invoice actions)

### Implementation notes — where the code differs from the text above (all additive)

- Sending a late invoice automatically (rule 26: manual only; the invoice rides with the confirmation, `sale-invoice-billing-address` rule 13).
- **Invoice state values.** A booking's `invoiceAutoState` and a voucher's `invoiceState` also take `failed` (`ISSUER_AMOUNT_MISMATCH` / `ISSUER_AMOUNT_UNREACHABLE` / `ISSUER_REFUSED`: shown with Qonto's message, never retried), beside `pending`. A booking exposes them as `invoiceAuto: { state, error }` (an invoice not issued yet has no `invoice` to hold `autoState`).
- **Voucher billing address.** The address typed when Qonto asks for one is kept on the voucher (`gift_vouchers.invoiceBilling`, JSON) so the hourly job can resume; the voucher has no other address.
- **Voucher detail `invoice`** also carries `creditNoteDue`, `mailable`, `canOpen` and `billing`; `attachment` is `{ state, creditLabel, paidLabel, parts: [{ part, settledOn, settledLabel, state }], error }`, with `part` ∈ `immediate | release | manual | batch`.
- **One `outside_invoice` template, two plugins.** `PLUGIN_OF_TEMPLATE` may name several plugins (`pluginsOfTemplate`). The mail kinds are `bath-invoice` and `voucher-invoice` (the history resolves one owner per kind). The template variable is `invoiceAmount` (not `amount`), beside `invoiceNumber` and `saleLabel`. The send, preview and « Renvoyer » logic is the core's `invoiceMail.createMailer`, shared by both plugins; each plugin's `invoiceMail.js` states only its facts.
- **SDK seam.** The provider answers through four calls (`creditsOf`, `attachmentView`, `attachToCredits`, `attachInvoice`) rather than `creditsOf` alone, and the sellers declare `ctx.saleInvoices` so the provider can find an invoice from a payment link. `invoicePdf` and `invoiceAppUrl` are optional members of the issuer contract, like `markPaid`.
- **« Voir la facture » on a phone** opens a tab born of the click and pointed at the PDF once read.
- **Voucher invoice « marquer payée ».** A mark Qonto did not take at issue is not retried for vouchers (the bath's rule 38 retry stays as it was).
- The voucher part of a session (rule 3) also applies to a session invoiced by hand: the same request builder.
