# Billing address of a sale invoice: asked on the site, never a blocker

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/sale-invoice-billing-address` |
| **Created** | 2026-12-17 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

Gift voucher BC-2026-0004 (70 €, sold on the website, paid by Qonto link on 2026-12-12) never got its invoice. When
the invoice was issued, Qonto answered `422 billing_address must have a value`. The site's order form asks for no
address, and `createIndividualClient` (`server/src/domains/payments/utils/qonto/qontoClient.js`) leaves out an address
that is not whole. The issuer turned the refusal into `ISSUER_NEEDS_ADDRESS`, so the voucher went to `needs-address`
(`specs/accounting/online-sale-invoices.md` rules 3, 19). That state waits for an address typed on the voucher
detail. Nothing tells the operator, so the sale stays without an invoice in Qonto. Rule 25 / Q2 of
`resource-booking-pricing-and-invoicing` left it open whether Qonto accepts no address at all. The production answer
is no.

The invoice is also made out to `senderName`, which is optional on the form (« De la part de »). It is a free text
such as « Fabienne », and the code uses « Client » when the field is empty.

## 2. Goal

Every invoice of a sale that is paid gets issued in Qonto with no click. The website asks the buyer of a gift voucher
for their billing details. When a detail is missing, a discreet placeholder takes its place, so the invoice is never
blocked. The customer receives the invoice as soon as it exists: in the mail that carries their voucher or confirms
their bath; one that comes too late is sent by hand from the sale.

## 3. Functional rules

### 3.A The site's gift voucher form

1. After « E-mail de réception du bon », the form gets a group **« Facturation »** with five fields:
   « Nom et prénom », « Adresse », « Code postal », « Ville » and « Pays ». « Pays » is a select that defaults to
   France and also offers Belgique, Suisse, Luxembourg, Allemagne, Pays-Bas, Royaume-Uni, Espagne and Italie.
   **All five are required** (Q1, Adrien 2026-12-17): the buyer cannot pay without them.
2. **Validation, the server deciding** (`BILLING_INVALID` with the field's name, like `EMAIL_INVALID`):
   - with France, the postcode is 5 digits;
   - with another country, the postcode is 1 to 20 characters;
   - every text is at most 200 characters.

   The form shows the server's message under the field it names and puts the focus on that field. It also gives
   the same hints before sending. A connector older than this group sends no `billing` at all: the order is then
   accepted and the placeholder covers the invoice (the connector is deployed with the release); a `billing` that
   is sent is judged whole.
3. The English page gets the same group (« Billing », « Full name », « Address », « Postcode », « City »,
   « Country »). The texts live in `class-gf-blocks.php` with the other `gv*` texts.
4. On mobile the fields stack. From 480 px, « Code postal » and « Ville » share a row (postcode ⅓, city ⅔). Every
   field is at least 48 px tall, the same as the existing ones.

### 3.B From the order to the invoice

5. The order keeps what was typed (`gift_voucher_orders.billing`, JSON `{ name, street, postcode, city, country }`).
   Issuing the voucher copies it into `gift_vouchers.invoiceBilling`.
6. **Name on the invoice**: the billing name, otherwise `senderName`, otherwise the placeholder (rule 7). It is
   split into first and last name exactly as `nameOf` does today.

### 3.C The placeholder: never blocked for an address

7. `createIndividualClient` always sends a whole `billing_address`. A missing field (street, postcode, city), or
   one that is only spaces, is sent as **the placeholder « . »** (Q2, Adrien 2026-12-17). The country defaults to `FR`.
   A missing last name gets the same placeholder. This holds for every invoice issued to a private person: gift
   vouchers, baths sold on the site and at the desk.
8. Qonto requires no postcode format outside Italy (documentation: 20 characters at most), so « . » is expected
   to pass. If Qonto still refuses the placeholder, the refusal becomes `ISSUER_REFUSED`: the invoice goes to
   `failed`, Qonto's message is shown and « Créer la facture » stays available (current rule 3). It never
   becomes `needs-address` again.
9. **The `needs-address` state goes away.** The issuer no longer produces `ISSUER_NEEDS_ADDRESS`, so the voucher
   and the booking no longer show address fields. The « Facture » line keeps its other states
   (`online-sale-invoices` rules 18-19, amended accordingly).
10. **Catch-up**: a boot step of the plugin migration moves every voucher and every booking in `needs-address` to
    `pending`, keeping the address already typed. The next hourly pass issues their invoices and the existing
    path then joins each one to its bank credit. In production this concerns BC-2026-0004 only.

### 3.D The invoice goes to the customer (Adrien, 2026-12-17)

11. **Joined to the mail that is already sent.** These mails carry the invoice PDF (`<number>.pdf`, the Qonto PDF
    that « Envoyer par mail » sends, `online-sale-invoices` rule 3.F) whenever the invoice exists when they leave:
    - the mail that delivers a gift voucher (its number and code), whether sold on the site or at the desk;
    - the confirmation of a bath session, whether booked on the site or in the app.

    This holds for the French and the English versions. An offered voucher and a sale in internal cash have no
    invoice, so they have nothing to join.
12. **Issue first, then mail.** When a payment is taken (link paid, desk sale), the invoice is issued before the
    mail is built, and the mail waits **at most 30 seconds** for it. If the invoice is ready, it is joined. If it is
    still pending or has failed, the mail leaves without it. The voucher or the confirmation is never held back
    beyond that wait.
    - **The wait is for the invoice's PDF, not only its creation** (Adrien, 2026-12-23: BC-2026-0005's invoice was
      created 0.4 s after the payment, Qonto had not rendered its PDF yet, and the mail left 3 s later without it).
      Once the invoice is created, the PDF is asked of Qonto at once, then **every 10 seconds**, within the same
      30-second budget counted from the payment; the mail leaves as soon as the PDF is there.
    - A mail that leaves without its invoice says why in the server log (no invoice, PDF not rendered yet, Qonto
      error), with the sale's number.
13. **Invoice made later → no automatic mail** (Adrien, 2026-12-17: the invoice travels with the confirmation).
    When the invoice did not make it into the voucher mail or the bath confirmation, nothing leaves by itself. This
    covers the hourly retry, « Créer la facture » and the catch-up of rule 10. Instead, the « Facture » line shows
    « Facture non envoyée au client » next to « Envoyer par mail ». The `outside_invoice` template stays `manual`
    and locked, as before. `invoiceMailedAt` records that the invoice reached the customer, by the confirmation or
    by « Envoyer par mail ». A later voucher mail joins the invoice only while `invoiceMailedAt` is empty and only
    when it goes to the buyer's address. A resend to another address never carries it.
14. The address is the e-mail the sale carries: the buyer's for a voucher, the customer's for a bath. With no
    e-mail, nothing is sent and the operator's « Envoyer par mail » stays available.

### 3.E Unchanged

15. The desk gift voucher form and the bath forms on the site and in the app keep their fields. The placeholder
    covers them.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| domains/payments utils | `server/src/domains/payments/utils/qonto/qontoClient.js` | T | `createIndividualClient` always sends a whole address, missing fields as the placeholder (rule 7). |
| plugin `online-payment` | `server/src/plugins/online-payment/invoiceIssuer.js` | T | Removes `isAddressRefusal` / `ISSUER_NEEDS_ADDRESS`; an address refusal becomes `ISSUER_REFUSED` (rule 8). |
| domains/finance utils | `server/src/domains/finance/utils/invoiceIssuers.js` | T | Contract comment: `ISSUER_NEEDS_ADDRESS` removed. |
| shared | `server/src/shared/billingAddress.js` | C | `readBilling`: the five fields judged (rule 2), the country list; moved here from the plugin by `session-booking-billing-address` (core module `billingAddress`). |
| plugin `gift-vouchers` | `server/src/plugins/gift-vouchers/controllers/publicOrdersController.js`, `server/src/plugins/gift-vouchers/offerService.js` | T | `partiesOf` reads `billing` (rule 2); the controller refuses with `BILLING_INVALID` + the field. |
| plugin `gift-vouchers` | `server/src/plugins/gift-vouchers/models/ordersModel.js` | T | Column `billing`. |
| plugin `gift-vouchers` | `server/src/plugins/gift-vouchers/issuance.js`, `server/src/plugins/gift-vouchers/models/vouchersModel.js` | T | Copies the order's `billing` to `invoiceBilling` at issue (rule 5); `setInvoiceMailed`. |
| plugin `gift-vouchers` | `server/src/plugins/gift-vouchers/invoicing.js` | T | `nameOf` reads the billing name first (rule 6); `needs-address` branches and `billingRefusal` removed. |
| plugin `gift-vouchers` | `server/src/plugins/gift-vouchers/migrations.js` | T | Adds `gift_voucher_orders.billing`; `needs-address` → `pending` (rule 10). |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/invoicing.js`, `server/src/plugins/hourly-resources/bookingsModel.js`, `server/src/plugins/hourly-resources/migrations.js` | T | Same removal and catch-up for the bookings; `invoiceFile` for the confirmation; a booking's invoice view carries the « Facture non envoyée au client » notice (rule 13). No mail of its own after a later issue. |
| plugin `gift-vouchers` | `server/src/plugins/gift-vouchers/receipt.js`, `server/src/plugins/gift-vouchers/mailTemplate.js`, `server/src/plugins/gift-vouchers/invoiceMail.js` | T | Voucher mail joins the invoice PDF when issued (rules 11-12), only while `invoiceMailedAt` is empty and only to the buyer's address, and records `invoiceMailedAt` (rule 13); the voucher's invoice view carries the notice. No mail of its own after a later issue. |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/publicSessionService.js`, `server/src/plugins/hourly-resources/outsideOffer.js`, `server/src/plugins/hourly-resources/invoiceMail.js` | T | Issue awaited (≤ 30 s) before the confirmation, which runs off the request; PDF joined to a confirmation sent to the customer's own address while the invoice has not reached them; it records `invoiceMailedAt`. |
| domains/emails | `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js`, `server/src/domains/emails/utils/emailTemplateLocks.js`, `server/src/domains/emails/controllers/emailTemplatesController.js`, `server/src/domains/emails/utils/templateWhen.js` | T | Unchanged by this spec: `outside_invoice` stays `manual`, locked and « à la demande » (rule 13). |
| domains/emails | `server/src/domains/emails/utils/invoiceMail.js` | T | `settleWithin` (the 30 s wait, rule 12) and the wait for the invoice's PDF, asked every 10 s within it (rule 12, 2026-12-23); the mailer's `markMailed` (« Envoyer par mail » records it, rule 13). New SDK names, SDK 2.90.0 (v4.31.1). |

### 4.2 Client side (`client/src/`) and the WordPress connector

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| plugin `gift-vouchers` | `client/src/plugins/gift-vouchers/GiftVoucherInvoice.jsx` | T | Address fields and the `needs-address` state removed; draws the server's « Facture non envoyée au client » notice. |
| components | `client/src/components/InvoiceAttachmentBlock.jsx` | T | `notice` prop: the server's line under the invoice (rule 13). |
| plugin `hourly-resources` | `client/src/plugins/hourly-resources/BookingInvoiceBlock.jsx`, `client/src/plugins/hourly-resources/ResourceBookingMoney.jsx`, `client/src/plugins/hourly-resources/ResourceArrivalDialog.jsx` | T | Same. |
| WordPress connector | `integrations/wordpress/guestflow-booking/blocks/gift-voucher/view.js` | T | « Facturation » group, hints, `BILLING_INVALID` shown under its field, `billing` in the order body. |
| WordPress connector | `integrations/wordpress/guestflow-booking/includes/class-gf-blocks.php` | T | FR/EN texts. |
| WordPress connector | `integrations/wordpress/guestflow-booking/assets/style.css` | T | The postcode + city row (rule 4). |

### 4.3 API contract

| Method | Path | Change |
|---|---|---|
| POST | public gift voucher order (existing) | Body gets `billing: { name, street, postcode, city, country }`; refusal in the public envelope: `400 { error: { code: 'BILLING_INVALID', message, details: [{ field: 'billing.postcode' }] } }`, the message in the page's language. |
| POST | `/api/gift-vouchers/:id/invoice` | `billing` no longer accepted (« Réessayer » / « Créer la facture » only). |

## 5. Data model

- `gift_voucher_orders.billing TEXT NULL` (JSON). Existing orders: `NULL`, the placeholder applies.
- `gift_vouchers.invoiceBilling` also carries `name` and `country`.
- `invoiceState` / `invoiceAutoState`: `needs-address` is no longer written; existing rows → `pending` (rule 10).
- `gift_vouchers.invoiceMailedAt`, `resource_bookings.invoiceMailedAt` (TEXT NULL): when the invoice reached the
  customer, by either mail (rule 13). Existing rows: `NULL`, except those already sent by hand, read from the mail
  history.

## 6. UI / UX

Interactive mock-up: `docs/specs/2026-12-17-sale-invoice-billing-address.html`. It shows the « Facturation » group
on desktop and on mobile, the refusals under the fields, and the resulting invoice with and without the placeholder.

## 7. Test plan

### Server unit tests

Seven files, one per owner (27 tests): `server/src/tests/sale-invoice-billing-address.unit.test.js` (4: placeholder client, `settleWithin`, the template stays `manual` and locked, « Envoyer par mail » recorded), `server/src/plugins/online-payment/tests/sale-invoice-billing-address.unit.test.js` (1: address refusal),
`server/src/tests/invoice-wait-for-pdf.unit.test.js` (4: `waitForFile`), `server/src/plugins/gift-vouchers/tests/invoice-wait-for-pdf.unit.test.js` (3), `server/src/plugins/hourly-resources/tests/invoice-wait-for-pdf.unit.test.js` (2),
`server/src/plugins/gift-vouchers/tests/sale-invoice-billing-address.unit.test.js` (9), `server/src/plugins/hourly-resources/tests/sale-invoice-billing-address.unit.test.js` (4). Client: `client/src/components/__tests__/InvoiceAttachmentBlock.notice.test.jsx` (2). They cover:

- between them:
  - `createIndividualClient` with no address, with a partial address and with a whole one: the payload is always
    whole, the placeholder appears only where a field is missing;
  - an address refusal becomes `ISSUER_REFUSED`;
  - order `billing` validation (French and foreign postcode, lengths, wrong type);
  - billing copied to the voucher;
  - name resolved as billing name, then `senderName`, then the placeholder;
  - the catch-up moves `needs-address` to `pending`;
  - the voucher mail and the bath confirmation join the PDF when the invoice is issued and leave without it after
    30 s;
  - a PDF Qonto renders after the invoice's creation is waited for (asked again every 10 s) and joined; a PDF
    still missing at 30 s lets the mail leave without it, the reason logged (`server/src/plugins/gift-vouchers/tests/invoice-wait-for-pdf.unit.test.js`,
    `server/src/plugins/hourly-resources/tests/invoice-wait-for-pdf.unit.test.js`); with no invoicing plugin no invoice is due: no wait, nothing logged;
  - an invoice issued later sends no mail, and the sale shows it as not sent;
  - a voucher mail or a bath confirmation resent to another address carries no invoice.
- Existing tests that assert `needs-address` are rewritten, not kept (server: the invoice, session-invoice, booking-invoice, visit-invoice and issuer suites; client: `GiftVoucherDetail.invoice`, `BookingInvoiceBlock.online-sale-invoices`, `ResourceArrivalDialog`).

### Manual UI verification

- Site form at 390 px and 1280 px, in FR and EN: postcode refused with France, accepted with Belgique « 1000 »,
  the error shown under its field.
- In the app, a voucher's « Facture » line no longer shows any address field.
- After installation: BC-2026-0004 is invoiced at the first hourly pass, then joined to the Qonto credit of
  2026-12-12; Adrien sends it with « Envoyer par mail » (its voucher mail left on 2026-12-12).
- A test voucher bought on the site (dev, Qonto sandbox or a faked issuer): the voucher mail carries `<number>.pdf`.

## 8. Out of scope

- Asking for the address on the bath booking form on the site (the placeholder covers it).
- Correcting the address of an invoice already issued: Qonto cannot replace the client of an invoice.
- Invoices for stays: their own spec.

## 9. Open questions

None.

Resolved (Adrien, 2026-12-17):
- Q1. The billing fields on the site are required.
- Q2. The placeholder is « . ».
- The invoice is sent to the customer in the voucher mail or the bath confirmation, which waits at most 30 s for
  it; a late invoice is sent by hand, never by an automatic mail of its own (rules 11-14). Stays: `stay-invoices` spec.
