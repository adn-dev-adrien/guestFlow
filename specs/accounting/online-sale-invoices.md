# Invoices of the sales paid online, joined to the bank credit that carries them

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/online-sale-invoices-attached` |
| **Created** | 2026-12-07 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary page** | `docs/specs/2026-12-07-online-sale-invoices.html` |
| **Extends** | [resource-booking-pricing-and-invoicing.md](../resources/resource-booking-pricing-and-invoicing.md) (rules 13-19), [gift-vouchers.md](../gift-vouchers/gift-vouchers.md) (rules 42-46), [mollie-settlement-receipts.md](mollie-settlement-receipts.md), [mollie-rolling-reserve-and-incoming-payments.md](../payments/mollie-rolling-reserve-and-incoming-payments.md) |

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

### 3.A Bath session paid online

1. **Issued at payment.** When a payment link confirms a session (`publicSessionService.paid`, `useService.paid`
   with a card remainder), the plugin issues the session's Qonto invoice, marked paid, right after the booking
   commits. The rule-13 refusals of the resource-booking spec still apply, judged the same way. The booking never
   waits on Qonto: an issue that fails leaves the booking and its payment intact.
2. **Retried, never lost.** An issue that Qonto refuses or does not answer is recorded on the booking
   (`invoiceAutoState = 'pending'`, its error kept) and tried again by the existing hourly job
   (`resource-invoices-watch`). The booking shows « Facture en attente » and keeps the « Créer la facture » button.
   A billing detail the booking lacks never blocks the invoice: Qonto gets « . » in its place
   (`sale-invoice-billing-address` rules 7-8; the `needs-address` state and `ISSUER_NEEDS_ADDRESS` are removed).
   **Bounds (review, 2026-12-07).** A Qonto answer that is a 4xx
   validation refusal (any 4xx but 403 scope, 408 timeout and 429 rate limit — the issuer throws it as
   `ISSUER_REFUSED` carrying Qonto's own message) turns the booking `failed`: the message is shown, the hourly job
   does not retry it, « Créer la facture » stays. A network error, a timeout, a 429 or a 5xx stays `pending`. The
   automatic retry covers the sessions of the last **60 days** (the window the attachment watch keeps), then the
   booking is left to the operator.
3. **Voucher part.** A session paid partly with a gift voucher is invoiced for the card part only: the voucher's
   VAT was declared on the voucher's own invoice (rule 9, and gift-vouchers rule 42). A session paid entirely with
   a voucher gets no invoice (`NOTHING_TO_INVOICE`). A test pins this.
4. **Idempotent.** The webhook and the polling backup can both confirm the same payment. The issue keeps the
   existing idempotency key (`resource-booking:<id>:invoice:…`), so a second confirmation never makes a second
   invoice.

### 3.B Gift voucher

5. **Which vouchers.** Every voucher sold gets an invoice: online, and at the desk by card, cheque, transfer or
   cash. A voucher given away (« Offert », gift-vouchers rule 41) is no sale and gets no invoice. A voucher whose
   cash stayed in the caisse interne gets no invoice (rules 7-8).
6. **When.** Online: right after `orderPaid` issues the voucher, like rule 1. At the desk: when the sale is
   recorded, **without holding the desk's response**: the sale answers at once with « Facture en attente » and the
   attempt runs behind it (like `orderPaid`; an unexpected error is recorded as `pending`). Same retry and same
   bounds as rule 2 (a Qonto 4xx → `failed` with its message; a watch of 60 days), run by a new hourly job of the
   plugin (`gift-voucher-invoices-watch`). A voucher that can no longer be invoiced while its invoice waits
   (cancelled before the invoice exists, offered, caisse interne) drops the waiting state: nothing shows, nothing
   is retried.
7. **Caisse interne at the desk.** A desk sale paid in cash offers « Caisse interne », the same choice and the
   same wording as a bath payment (`paymentTenders`: cash only). A voucher sold into the caisse interne is out of
   the books: `books.salesOf` lists nothing for it, and nothing is invoiced. *(Q1, resolved 2026-12-07.)*
8. **Fixed at the sale.** The caisse-interne choice is made once, when the voucher is sold. It cannot be changed
   afterwards: an invoice may already exist.
9. **Content.** One invoice per voucher. Its client is the buyer (`senderName`, `senderEmail`). It has one line
   per VAT rate the voucher carries (`voucherRules.vatLinesOf`, as `books.salesOf` already splits it), titled
   « Bon cadeau <n°> » plus the campaign title. The issue date and the performance date are the day the money was
   collected. The total is the voucher's `amountCents`: the issuer's `expectedTotalCents` check refuses any gap.
10. **Number in the books.** Once issued, the voucher's sale entries (`books.salesOf`) carry the invoice number in
    place of `null`. The accounting export shows it like a bath session's number.
11. **Cancellation.** Cancelling an invoiced voucher does not cancel its invoice. The voucher shows « Facture
    <n°> : avoir à faire dans Qonto ». An invoice cancelled by hand in Qonto is detected by the hourly job, as the
    bath's are (A2), and the voucher shows it as cancelled.

### 3.C Joining the invoice to the bank credit

12. **Where the money arrived decides the transaction.** Each invoice issued by this spec, and each bath invoice
    issued by hand, is joined to the credit(s) that carry its payment:
    - paid **through a payment link** (`source` `payment-link:<id>`, or a voucher order paid online) → the
      **payment provider's** credit(s) (rule 13);
    - paid **by card at the desk** → the day's on-site card batch, unchanged (resource-booking rules 17-19);
    - paid in **cash, cheque or transfer** → no attachment, unchanged.
    An online payment never looks for the on-site card batch again. This fixes the current misattachment.
    **Mixed payment.** A sale document paid partly by payment link and partly by card at the desk has its one
    invoice joined to **both**: the provider's credits for the link part and the day's on-site card batch for the
    desk part; its attachment is « jointe » only once both are.
13. **Two Mollie credits, two attachments.** With Mollie, the same invoice PDF is joined to **both** credits: the
    settlement carrying the `immediate` movement (80 %, a few days later), and the settlement carrying the
    `release` movement (20 %, 90 days later). Each is joined when its settlement is synced. Neither waits for the
    other.
14. **Driven by the settlement sync.** The Mollie settlement sync (`syncSettlements`, hourly) already pairs every
    payment movement with its sale. After pairing, for each `immediate` or `release` movement whose sale has an
    invoice, it joins that invoice to the settlement's Qonto credit (the transaction the statement of
    `mollie-settlement-receipts.md` is joined to). The idempotency key is
    `invoice:<qontoInvoiceId>:credit:<transactionId>`, so a re-sync never joins the PDF twice. An invoice issued
    after its settlement was synced is joined at the next sync.
15. **Provider-neutral.** The plugins never name Mollie. They ask the core payments service which credits carry a
    payment link's money (`creditsOf(paymentLinkId) → [{ part: 'immediate' | 'release' | 'whole', transactionId,
    settledOn }]`). Mollie answers that today from `mollie_settlement_payments` + `mollie_payment_splits`. When Qonto
    collects these payments itself, a Qonto answer is added there, and nothing else changes. Until a provider
    answers, the invoice stays « En attente du virement » and « Choisir la transaction » works.
16. **Waiting is normal, not an alarm.** An `immediate` part not found **10 days** after the payment turns
    `failed`: the block offers « Réessayer » and « Choisir la transaction », as the on-site batch does after 7
    days. The `release` part is not expected before 90 days: it is never shown as late. A payment refunded before
    its release (`refundedCents` > 0) expects no `release` part. **The hourly pass** leaves a credit given up
    (`failed` after 24 attempts) to the operator's « Réessayer », walks the settlements newest first and counts
    only the credits it actually tried against its 20-per-pass cap, so old failures never starve a newer sale; a
    Qonto that asks to be reconnected ends the pass.
17. **Several sales, one credit.** A settlement credit receives the invoice of each sale it carries, beside its
    statement. Qonto keeps one attachment per upload.

### 3.D Operator view

18. **Bath booking** — the invoice block names the credit: « Facture F-… jointe au virement Mollie du 12/11 dans
    Qonto. » After the release: « … et à celui du 10/02 (retenue de 20 %). » Pending: « Facture F-… créée dans
    Qonto. En attente du virement pour y joindre la pièce. » Failed after rule 16: « Facture F-… · pièce non
    rattachée : aucun virement trouvé en 10 jours. » plus the two buttons. The on-site batch wording is unchanged
    for desk card payments. The provider's name comes from the server (`attachment.creditLabel`), never from the
    client. A booking whose invoice is owed and not made yet (`booking.invoiceAuto`, from the server) reads like
    the voucher: « Facture en attente » + « Réessayer » (`pending`), « Facture non créée : <Qonto's message> » + « Créer la facture » (`failed`), « Facturation
    Qonto non connectée » when Qonto is not ready.
19. **Gift voucher** — the voucher detail gets an « Facture » line, from the server: the number and the same
    attachment states as rule 18, « Facture en attente » with « Réessayer » while issuing is retried, « Facture non créée : <Qonto's message> » + « Créer la facture » after a refusal (no address field, `sale-invoice-billing-address` rule 9), « Caisse interne : pas de facture », « Offert : pas de facture », « Facturation
    Qonto non connectée ». Nothing is shown on a voucher sold before this release (rule 21).
20. **Desk sale form** — the cash method shows the « Caisse interne » checkbox (rule 7), with the same `FieldNote`
    as on a bath payment.

### 3.E Past sales

21. **Forward only.** *(Q2, resolved 2026-12-07.)* Rules 1-17 apply to sales paid from the release on. Past
    online sessions keep their manual « Créer la facture ». Past vouchers get no invoice.
22. **Misattached past invoices** (an online-paid session whose invoice was joined to an on-site batch) are not
    detached: Qonto's API cannot delete an attachment made by another app. The PR lists them, read from the
    production database, so the operator can fix them in Qonto.

    > **Sans test** — a read-only list of production rows given in the PR; no code path detaches anything.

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
29. **The reserve share is the server's (loop 2 b4, 2026-12-09; reads rule 16/18).** « … et à celui du 10/02 (retenue de 20 %) » no longer
    carries a rate typed in the client: `attachmentView` gives the `release` part a `reservePercentLabel` (« 15 % », « 12,5 % ») read from the
    payment's stored split (`reserveCents / grossCents`, the share Mollie really held, whatever the setting was then) and the block prints it;
    no split, or one that held nothing, sends `null` and the block prints no share. « 20 % » stays an example in rule 16's wording only.
    Tests: `sale-invoice-attachments.reserve-percent.unit.test.js`, client `InvoiceAttachmentBlock.states.test.jsx`.

**Edge cases:**
- Qonto disconnected at payment → no attempt; the job issues once it is reconnected (rule 2). The booking or
  voucher shows « Facturation Qonto non connectée ».
- Qonto connection without `attachment.write` → `ISSUER_REAUTH`: the invoice is issued, and the attachment waits
  with « Reconnecter Qonto dans Paramètres › Paiements en ligne ».
- Payment confirmed after the link was withdrawn (late confirmation, gift-vouchers rule 45) → the voucher is
  issued, so it is invoiced.
- Session refused at payment (`unhonoured`: slot taken, price changed) → no booking, so no invoice; the money owed
  back follows its existing path.
- Voucher amount with 3 VAT rates and a rounding cent → the issuer's per-group solver (`toExcludingVatByGroup`)
  must reach `amountCents` exactly, or the invoice is refused (`ISSUER_AMOUNT_MISMATCH`, rule 2 retry is useless:
  shown as an error with the Qonto message).
- Buyer name of 1 character, or 200 characters → sent as typed; Qonto's own limit, if any, comes back as a refusal
  shown on the voucher.
- Qonto disconnected when « Voir », « Ouvrir » or « Envoyer » is clicked → « Facturation Qonto non connectée »;
  the invoice number stays shown.
- Customer with no e-mail (desk sale, voucher bought by phone) → the recipient field is empty and must be typed.
- A Mollie payment the sync cannot pair (`splitId` null) → no attachment; the invoice turns `failed` after 10
  days, and « Choisir la transaction » remains.

---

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
| plugin `online-payment` | `server/src/plugins/online-payment/reconciliation/mollieSettlements.js` | T | After pairing, joins each paired sale's invoice to the settlement's credit (rule 14). |
| plugin `online-payment` | `server/src/plugins/online-payment/reconciliation/saleInvoiceAttachments.js` | C | Finds a paired split's invoice (through the source plugins' `invoiceOf(source)`), joins it, records it; `creditsOf(paymentLinkId)` for Mollie (rule 15). |
| plugin `online-payment` | `server/src/plugins/online-payment/reconciliation/schema.js` | T | Table `sale_invoice_attachments (qontoInvoiceId, transactionId, part, state, attachmentId, attempts, lastError, attachedAt, …)`, primary key `(qontoInvoiceId, transactionId)`. |
| plugin `online-payment` | `server/src/plugins/online-payment/index.js` | T | Registers the Mollie `creditsOf` with the core payments service. |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/invoiceIssuers.js` | T | Contract adds `invoicePdf(invoiceId) → { bytes, fileName } \| null` and `invoiceAppUrl(invoiceId) → string` (rules 24-25). |
| plugin `online-payment` | `server/src/plugins/online-payment/invoiceIssuer.js` | T | Implements `invoicePdf`, `invoiceAppUrl`. |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/outsideMailTemplates.js`, `server/src/domains/emails/models/defaultEmailTemplatesSeed.js` | T | Template `outside_invoice`, FR + EN, manual; variables `invoiceNumber`, `saleLabel`, `amount`. |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/outsideStayMailLog.js` | T | Kind `invoice`, resend through the owner plugin. |
| plugins `hourly-resources`, `gift-vouchers` | `server/src/plugins/gift-vouchers/invoiceMail.js`, `server/src/plugins/hourly-resources/invoiceMail.js` (one each) | C | Facts of the mail (rule 26) and its send with the PDF; resend handler (rule 28). |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/basketPayments.js` (behind `sdk.core.payments`, `server/src/plugins/sdk/coreServices.js`) | T | `creditsOf(paymentLinkId)` delegating to the provider that registered it, `[]` when none. |
| plugin `sdk` | `server/src/plugins/sdk/createContext.js` + SDK version | T | Exposes `core.payments.creditsOf` and the issuer to `gift-vouchers`; SDK minor bump. |

Plugin versions (`server/src/plugins/hourly-resources/manifest.json`, `server/src/plugins/gift-vouchers/manifest.json`, `server/src/plugins/online-payment/manifest.json`): `hourly-resources`, `gift-vouchers`, `online-payment` minor bumps, each with its
French changelog line and its « Demande le SDK … » requirement.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin `hourly-resources` | `client/src/plugins/hourly-resources/BookingInvoiceBlock.jsx` | T | Renders `attachment.parts` and `creditLabel` (rule 18); « Facture en attente » state. |
| plugin `gift-vouchers` | `client/src/plugins/gift-vouchers/GiftVoucherDetail.jsx` | T | « Facture » line (rule 19), reusing `BookingInvoiceBlock` in its stored mode. |
| plugin `gift-vouchers` | `client/src/plugins/gift-vouchers/NewVoucherPage.jsx` | T | « Caisse interne » for a cash desk sale (rule 20). |
| plugin `gift-vouchers` | `client/src/plugins/gift-vouchers/giftVoucherTexts.js` | T | New French strings. |
| `client/src/components/` | `client/src/components/InvoicePdfDialog.jsx` | C | Rule 24: the PDF in a `FormDialog` with « Télécharger »; new tab on xs. Generic: any Qonto invoice. |
| `client/src/components/` | `client/src/components/InvoiceMailDialog.jsx` | C | Rule 27: recipient, language, preview, send. Generic, fed by the server's preview endpoint. |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `FieldNote`, `StatusBadge`, MUI `Alert` | Already in use on both screens. |
| **Moved to generic** | `BookingInvoiceBlock` → `client/src/components/InvoiceAttachmentBlock.jsx` (stored-invoice part only) | Two plugins now show the same invoice states; the draft part (checkbox, pending height reserve) stays in `hourly-resources`. Exposed through the SDK. |
| **Specific** | — | — |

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

---

## 5. Data model

- `hourly-resources` bookings: `invoiceAutoState TEXT NULL` (`pending` | null), `invoiceAutoError TEXT NULL`.
- `gift_vouchers`: `internalCash INTEGER NOT NULL DEFAULT 0`, `qontoInvoiceId TEXT`, `invoiceNumber TEXT`,
  `invoiceIssuedAt TEXT`, `invoiceState TEXT` (`pending` | `issued` | `cancelled` | null), `invoiceError TEXT`,
  `invoiceCancelledAt TEXT`.
- `online-payment`: table `sale_invoice_attachments` (rule 14). The bath's existing attachment columns keep
  serving the on-site card batch.

All idempotent `ADD COLUMN` / `CREATE TABLE IF NOT EXISTS`. Existing rows get null / 0. Nothing is backfilled
(rule 21). **Data impact:** none on existing money; a voucher's `books` entry changes only by gaining a number.
CHANGELOG `Migration` note: new columns and table, no data rewritten.

## 6. UI / UX

The interactive summary page shows each state: `docs/specs/2026-12-07-online-sale-invoices.html`.

- **Bath booking**, invoice block: rule 18 wording, one `Alert` per state, buttons ≥ 44 px, stacked under the
  text on xs (`flexWrap`), unchanged layout otherwise.
- **Gift voucher detail**: a « Facture » row under the voucher's identity, before « Mouvements ». It uses the
  same block as the bath. On xs the row stacks, buttons full width (thumb rule).
- **Desk sale form**: « Caisse interne » checkbox under the method when it is « Espèces », with its `FieldNote`
  « Hors comptabilité, pas de facture. »; it disappears for any other method.
- **Invoice actions** (rules 23-27): three text buttons under the invoice line, « Voir la facture », « Ouvrir
  dans Qonto » (`OpenInNewIcon`), « Envoyer par mail »; wrapped on sm+, stacked full width on xs. The mail dialog
  is a `FormDialog` (full screen on xs): « À » field, « Langue » select, subject and text read-only below,
  « Pièce jointe : F-2026-0231.pdf », primary « Envoyer » last.
- No new page, no `PageActionBar` change.

## 7. Test plan

Server unit tests, one file per subject:
- `plugins/hourly-resources/tests/session-invoice-at-payment.unit.test.js` — rules 1-4, 12 (online never looks
  for the card batch; a mixed payment joined to both; 4xx refusal `failed`; 60-day retry bound).
- `plugins/gift-vouchers/tests/gift-voucher-invoice.unit.test.js` — rules 5-11 (offered, caisse interne, VAT
  lines, desk methods, number in the books, cancelled in Qonto, desk sale not awaited, 4xx `failed`, waiting state
  dropped on cancellation).
- `plugins/online-payment/tests/sale-invoice-attachments.unit.test.js` — rules 13-17 (immediate and release
  joined, idempotent re-sync, late invoice, refunded payment, unpaired payment, 10-day failure, given-up credits
  never starve a newer sale, newest first, reconnect ends the pass).
- `plugins/online-payment/tests/invoice-issuer-qonto.unit.test.js` — Qonto's 4xx answers become `ISSUER_REFUSED`.
- `plugins/online-payment/tests/credits-of.unit.test.js` — rule 15 (no provider → `[]`).

- `server/src/tests/outside-invoice-mail.unit.test.js` — rules 26-28 (manual only, PDF attached, FR/EN, refused
  address, history row, resend fetches the PDF again).

Client (Vitest): `InvoicePdfDialog.test.jsx`, `InvoiceMailDialog.test.jsx` (refusal on the field, preview, toast), `InvoiceAttachmentBlock.states.test.jsx` (each rule-18 state), `BookingInvoiceBlock.test.jsx` (the bath's owed invoice states, a cancelled invoice keeps its two actions), `GiftVoucherDetail.invoice.test.jsx`,
`NewVoucherPage.internal-cash.test.jsx`.

E2E: a voucher bought on the public page with a stubbed provider shows its invoice on the detail page.

Manual, after installation: one real bath paid online and one voucher, checked in Qonto 5 days later (80 %
credit), and the 20 % credit checked 90 days later. Checked at ≤600, ~900 and ≥1200.

## 8. Out of scope

- Stays (reservations) paid online: their invoicing has its own flow.
- Automatic credit notes when a voucher or a session is cancelled (rule 11 asks the operator).
- Joining invoices to transfer credits of desk sales paid by transfer.
- Detaching past misattachments (rule 22).
- The Qonto acquiring answer to `creditsOf` (rule 15): added when Qonto collects payments itself.

## 9. Open questions

- ~~**Q1 — Caisse interne on vouchers.**~~ Resolved 2026-12-07: added to the cash desk sale (rule 7).
- ~~**Q2 — Past sales.**~~ Resolved 2026-12-07: forward only (rule 21).
- ~~**Q4 — Seeing and sending.**~~ Resolved 2026-12-07: PDF shown in GuestFlow, « Ouvrir dans Qonto » to the
  Qonto app, mail sent by GuestFlow (rules 23-28).
- **Q3 — Accountant.** One voucher invoice with VAT at the sale, and a session invoice for the card part only
  (rule 3), confirms gift-vouchers Q3 (VAT once, at the sale). To be confirmed with the accountant; the code
  follows rule 3 until then.
- **Q5 — Qonto app URL** of an invoice (rule 25): to measure on a real invoice. Until then `issuer.invoiceAppUrl` answers the list of the invoices of the Qonto web app, from the single constant `QONTO_APP_INVOICES_URL` in `server/src/plugins/online-payment/invoiceIssuer.js` (`https://app.qonto.com/invoices`, to confirm on a real invoice; the per-invoice pattern replaces it there, nowhere else).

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
