# Platform stays: a Qonto invoice for what the guest pays Solio directly

| Field | Value |
|---|---|
| **Status** | Implemented (approved 2026-12-30) |
| **Branch** | `fix/invoice-join-quote-and-cheque` |
| **Created** | 2026-12-30 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

`stay-invoices.md` rule 1 gives no invoice to a platform stay, « because the platform collects the money ». That is true of the
stay itself, not of what the guest buys on top: a cleaning, breakfast or late departure is paid to Solio, by payment link,
card, transfer, cheque or cash, and lands in Qonto with no document.

Read in production on 2026-12-30, two payments of December are in this case:

- HA-CLTSM7 (Abritel): 80 € of cleaning ordered in the guest app and paid by link on 2026-12-30 (a mid-stay note);
- HMN2HQHJAQ (Airbnb): 122 € of cleaning, an end-of-stay complement marked paid on 2026-12-30.

A second gap, found on the way, concerns every stay, direct ones included: a mid-stay note paid by a guest-app link carries no
`paymentLinkId` in `paidPaymentsOf`, so its invoice looks for a transfer under `note-<id>` while the credit is reconciled under
`basket-<link id>`. It would never be joined.

## 2. Goal

Every sum a platform guest pays directly to Solio gets its Qonto invoice, joined to its credit, as for a direct stay.

## 3. Functional rules

1. **Which payments.** On a stay whose platform is not a direct channel (`isDirectChannel`), only three kinds of ledger rows are invoiced:
   the complement (`complement`), the end-of-stay complement (`endOfStayComplement`) and each mid-stay note (`note-<id>`).
   > **Sans test** — in the plugin's own repository: `stay-invoices.platform-direct-payments.unit.test.js`.
2. **Never the platform's money.** The rows `deposit`, `balance` and `installment-<n>` of a platform stay get no invoice: the platform
   collects them and issues its own document, options sold with the booking included. An option bought afterwards from us (a cleaning in the
   guest app's shop) is paid to us, so it is invoiced (Adrien, 2026-12-30).
   > **Sans test** — in the plugin's own repository: `stay-invoices.platform-direct-payments.unit.test.js`.
3. **Every method**, as `stay-invoices.md` rule 3. A payment kept in the caisse interne gets none (its rule 19).
   > **Sans test** — in the plugin's own repository: `stay-invoices.platform-direct-payments.unit.test.js`.
4. **Start:** payments recorded from 2026-12-01 (Adrien, 2026-12-30), so both payments of §1 get their invoice.
   > **Sans test** — in the plugin's own repository: `stay-invoices.platform-direct-payments.unit.test.js`.
5. **Kind and heading.** Each one is a plain « Facture », never « de solde » nor « d'acompte », and carries no note about the total of the stay:
   the rest was not paid to Solio. An end-of-stay complement is billed as « Options », never as nights. Heading: « Facture · Note de séjour · Séjour HA-CLTSM7 · <property> ».
   > **Sans test** — in the plugin's own repository: `stay-invoices.platform-direct-payments.unit.test.js`.
6. **Client, lines, VAT, tourist tax:** unchanged (`stay-invoices.md` rules 5-6). Platforms often hide the address: « . » is sent.
   > **Sans test** — nothing changes here: the plugin's suites of `stay-invoices.md` rules 5-6 hold it.
7. **Joined to its credit** as `stay-invoices.md` rule 11. The reconciliation expects no receipt for a platform stay's complement paid by transfer,
   card or ordinary link: its credit is attached to the fiche by hand (« Rattacher un virement »), and the invoice follows.
   > **Sans test** — nothing changes in the joining: the plugins' suites of `stay-invoices.md` rule 11 hold it.
8. **A note paid by a guest-app link** carries its `paymentLinkId`, on a direct stay as on a platform one: the paid link whose basket has the
   note's `source` and `ref`. A complement carried by such a link (`carries`) names it too. The invoice then follows the credit reconciled under `basket-<link id>`.
9. **Mail** (Adrien, 2026-12-30): sent by the `stay_invoice` mail as for a direct stay, when the client has an e-mail address. With none (Airbnb), nothing is sent and
   « Envoyer par mail » stays on the fiche.
   > **Sans test** — in the plugin's own repository: `stay-invoices.platform-direct-payments.unit.test.js`.
10. **Undo:** an undone payment cancels its invoice (`stay-invoices.md` rule 10).
    > **Sans test** — in the plugin's own repository: `stay-invoices.platform-direct-payments.unit.test.js`.
11. **Exports:** the invoice number fills `Pièce` and `pieceRef` as `stay-invoices.md` rule 16.
    > **Sans test** — nothing changes here: the suites of `stay-invoices.md` rule 16 hold it.

**Edge cases:**
- A complement and a note paid by one link → one invoice each, both joined to the same credit.
- A complement still unpaid, or offered → no invoice.
- A platform changed to a direct channel later → an invoice already issued stays; the other rows follow `stay-invoices.md` from then on.
- A direct stay corrected to a platform → its issued invoices stay, and are not mailed by themselves any more.

## 4. Architecture

### 4.1 Server side

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| domains/payments models | `server/src/domains/payments/models/stayPaymentsReadModel.js` | T | The paid basket links of a stay, with their `basketJson` |
| domains/payments utils | `server/src/domains/payments/utils/stayPaymentsRead.js` | T | Rule 8: the `paymentLinkId` of a note paid by a basket link |
| plugin `stay-invoices` (own repository) | `server/src/plugins/stay-invoices/invoicing.js` | T | Rules 1-6: which rows of a platform stay are invoiced, their kind and heading |

The core change ships with a GuestFlow release, the plugin through the registry. Either works alone: without the core change a note's
invoice is issued but not joined.

### 4.2 Client side

None. `client/src/components/fiche/PaymentLedger.jsx` already draws `row.invoice` under a paid row, whatever the platform.
Components consumed: `InvoiceAttachmentBlock`. Created: none.

### 4.3 API contract

Unchanged (`specs/accounting/stay-invoices.md` §4.3).

## 5. Data model

No change: `stay_invoices` already holds a row per payment.

## 6. UI / UX

The existing invoice block (state, « Voir la facture », « Ouvrir dans Qonto », « Envoyer par mail ») appears under the paid complements and
notes of a platform stay, desktop and mobile alike (full-width buttons on `xs`). No new screen, no new wording.

## 7. Test plan

- `server/src/plugins/stay-invoices/tests/stay-invoices.platform-direct-payments.unit.test.js` (5 tests): complement, end-of-stay complement and note of a platform stay invoiced; its deposit, balance and
  installments never; the caisse interne never; kind and heading; undo; start date; no mail without an address.
- `server/src/tests/stay-payments-read.note-link.unit.test.js` (1 test): a note paid by a basket link carries the link; a note paid otherwise does not; another note's link is not taken.
- Manual, 390 px and 1280 px: the fiches HA-CLTSM7 and HMN2HQHJAQ show their invoice; the 80 € credit carries it once reconciled.

## 8. Out of scope

- The platform's own documents (Airbnb, Booking, Gîtes de France…) on their payouts.
- Invoices for platform payments before the start date.
- Credit notes.

## 9. Open questions

None.

### Resolved

- 2026-12-30 — start on 2026-12-01: both payments of §1 get their invoice.
- 2026-12-30 — the mail leaves by itself, as for a direct stay.
