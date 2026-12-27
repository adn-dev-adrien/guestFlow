# Sales journal dated on the bank credit day

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/journal-on-bank-credit-day` |
| **Created** | 2026-12-10 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

Preparing November 2026, the accountant asked whether Charlotte Kieffer's payment "had not happened yet". It had:

| Fact | Value |
|---|---|
| Invoice | F-2026-020 (Qonto QPUKG9X), bath session of 23/12, 50,00 € TTC (41,67 HT + 8,33 VAT 20 %) |
| Client payment | Qonto payment link n° 28, `2026-11-30T19:00:50Z` = 30/11 20:00 Paris |
| Invoice issue date | 30/11 (= payment day; the invoice was created on 09/12 during the catch-up of 4.23.0) |
| Bank credit | « Paiements en ligne », `card_acquirer_online_payout`, `2026-12-01T06:00:50Z` = 01/12 07:00 Paris |

Diagnosis (production copy of 2026-12-10, journal replayed, no production write):

- Every export (CSV, JSON preview, synthesis) reads one stream (`journalEntries` → `monthEntries`) and dates an entry
  on the **client's payment day**, computed in **Europe/Paris** (`stayPaymentRecorder.paidDayOf`, the process zone is
  forced by `serverTimezone`). F-2026-020 was in the **November** journal (`30;11;2026;VT;;CHARLOTTE KIEFFER`). No time-zone
  bug: 19:00 UTC and 20:00 Paris are the same day.
- The bank reconciliation dates the money on the **bank credit day** (01/12). Nothing in the export tied the two: the
  November journal showed a sale with no credit on the November statement.
- **Bug 1 — `Pièce` empty.** `accountant-accounting-export.md` rule 13 says a sale outside any stay carries its invoice
  number. For a session sold on the website the invoice is stored on `resource_bookings` (`invoiceNumber`), while the
  journal reads `standalone_sales.invoiceNumber` (null): F-2026-020 and F-2026-019 never reach the CSV.
- **Bug 2 (latent, never reached).** `standaloneSaleLinks.settlePaidLink` falls back to `String(paidAt).slice(0, 10)` — the
  **UTC** day — when no Paris day is passed: a payment at 00:30 Paris on the 1st would be booked on the 30th.
- Not a code matter, told to the accountant: F-2026-020 (dated 30/11) carries a higher number than F-2026-019 (dated 07/12).

## 2. Goal

The accountant reads each sale in the month its money reached the bank account, on the day of the credit she sees on
the Qonto statement, with the invoice number beside it.

## 3. Functional rules

**Owner's decisions, 2026-12-10.** No extra column and no side list: the entry itself moves to the bank day.

1. **Bank day of an entry.** When the money of a journal entry is matched to bank credit(s) by the bank reconciliation,
   the entry is dated on the Paris day of the credit's `settledAt` — the latest one when several credits carry it. The
   entry's `paidDate`, the CSV `Jour / Mois / Année`, the month it belongs to, the JSON preview and the synthesis all
   follow that day.
2. **Which entries.** Every entry whose money arrives in **one** credit per receipt and has a ledger key:
   - stay entries `deposit`, `balance` (incl. a « full » link and a platform payout), `installment-<n>`, `complement`
     / `checkoutComplement`, `endOfStayComplement`, `settlement-<id>`, and the buckets of a payment group (`group`);
   - standalone sales (core documents): card-batch payments (`bank_reconciliation_sale_payments`) and link payments
     (`sale:<saleRef>:<day>:link-<id>`);
   - plugin sales (gift vouchers, resource bookings) with a `sale:<key>` receipt.
3. **Mollie unchanged.** A receipt split by Mollie (`#immediat` / `#retenue`) keeps today's treatment: the sale on the
   payment day, each credit on its own day in the Mollie clearing journal. The Mollie `link` entries do not move.
4. **Not moved:** mid-stay complements (no key ties a note to a credit), refunds / avoirs, compensations, penalties,
   discounts, tips booked with a group's day stay on the group's day (rule 2 when the group moves).
5. **Not yet reconciled.** An entry of rule 2 paid through a **Qonto-acquired** payment link
   (`qonto-online-payouts.md` rule 1) and not yet matched is dated on the **expected payout day: the Paris day after the
   payment** (the `expectedDate` of `qonto-online-payouts.md` rule 4). The real day replaces it once reconciled. Any
   other unmatched entry keeps its payment day.
6. **Start.** Rules 1-5 apply to entries whose payment day is on or after **2026-11-01**. Earlier months stay as
   exported.
7. **Month selection on the substituted day.** A month M lists every entry whose substituted day falls in M — an entry
   paid on 30/11 and credited on 01/12 is in December and absent from November. The reads behind the month look back
   far enough (payment day up to 62 days before M) to find such entries.
8. **The VAT cut keeps the payment day.** The frozen cut (`receiptCutOf`) and the VAT rate are chosen on the payment day,
   before the date substitution; only the booking day moves.
9. **The invoice keeps its date** (30/11 for F-2026-020): the issue date stays the payment day.
   > **Sans test** — this change does not touch the invoice issuers; their issue date (the payment day) is pinned by the invoicing suites.
10. **`Pièce` for a session sold on the website** (fixes bug 1): a standalone sale whose own `invoiceNumber` is empty
    and whose origin is a resource booking (`originRef = resource-booking:<id>`) carries that booking's live (not
    cancelled) invoice number. The core reads it without requiring the plugin.
11. **Paris day only** (fixes bug 2): a link's payment day is always `paidDayOf(paidAt)`; the UTC slice is removed.
12. **A stay born from a devis keeps its devis's links.** The paid link of a devis (« Payer la totalité » = `full`, « Payer l'acompte » =
    `installment-deposit`) stays on the devis row after the conversion; rule 5 reads it through `convertedReservationId`, and an
    `installment-deposit` link is installment 1 of the plan it created. Unreconciled, that money is dated on the Paris day after the payment
    like any Qonto-acquired link (`quote-full-or-installments.md` rule 17); before this rule it sat on the payment day and jumped a month when
    the credit crossed the month end.

13. **An exported month never moves** _(audit 2026-12-17)_. The first download of each month is stamped once (`exports` in the `lastCsvExport` row of the accounting plugin, `{ 'YYYY-MM': epoch ms }`, never rewritten;
    a database stamped before it reads its last download as the stamp of that month and of every month before it). For an entry, the journal looks at each exported month from the entry's payment month on: if, with only the credits
    reconciled **before that export**, the entry's day (rules 1-5) fell in that month, the entry belongs to that month, on that day, for good: it stays there on every re-export (same cents, same day) and no
    other month holds it. A reconciliation done after the export (the transfer marked on 28/11, November exported on 01/12, the credit of 02/12 reconciled on 03/12; the Qonto link paid on Sunday 29/11,
    exported on its expected day 30/11 and credited on 01/12) changes nothing of it. A month not exported yet still follows the bank day (rules 1-8). The choice of the first download is deliberate: the file
    the accountant received is the reference. Entries not captured by any export (backdated afterwards) keep today's behaviour.

14. **A gift voucher sold online is dated on its bank credit** _(loop dec3, accounting-export-2, 2026-12-25)_. The voucher's entries
    (`giftVoucher:<id>`, or `giftVoucher:<id>:<rate>` for each VAT rate) carry the `creditKey` of their sale, `giftVoucher:<orderId>`: the
    document its payment link and its bank credit name (`sale:giftVoucher:<orderId>:<day>:link-<id>`). They read the credits whose reconciliation key
    starts with `sale:<creditKey>:` (`:` is the boundary: order 6 never reads order 60) and, without a credit, the expected payout day
    of that document's paid link (rule 5). The entries of every rate move together; rule 13 holds for them like for any entry.
    Test: `server/src/tests/gift-voucher-bank-credit-day.unit.test.js`, `server/src/plugins/gift-vouchers/tests/gift-voucher-books-credit-key.unit.test.js`.
15. **« Encaissements du mois » follows the bank day** _(loop dec3, accounting-export-4, 2026-12-25)_. The table under the journal cards
    lists the month's placed stay entries (the stream the cards read), never the raw payment days: a link paid on the 30th and credited
    on the 1st is a row of the next month, a cheque not cashed yet is in no row. Test:
    `server/src/plugins/accounting-export/tests/accounting-platforms-preview-bank-day.unit.test.js`.

## 4. Architecture

### 4.1 Server

| Layer | File | Responsibility |
|---|---|---|
| utils (new) | `server/src/domains/finance/models/bankCreditDays.js` | Reads `bank_transactions`, `bank_reconciliation_lines`, `bank_reconciliation_sale_payments` (with `hasTable` guards, the `salePaymentReconciliation` pattern) and returns the Paris bank day per ledger key / sale payment id; computes the expected payout day for a Qonto-acquired link (rule 5). Pure date logic exported for tests. |
| utils | `server/src/domains/finance/utils/accounting/accountingOutput.js` | `journalEntries`: builds the widened window, substitutes the day (rules 1-6) after the VAT cut (rule 8), filters on the substituted day (rule 7). |
| plugin model | `server/src/plugins/accounting-export/accountingModel.js` | Month reads (`encaissementsIn`, `standaloneSalesByMonth`) accept the widened window. |
| utils | `server/src/domains/finance/utils/accounting/standaloneDocuments.js` / `server/src/domains/payments/utils/standaloneSales.js` | Carry the payment ids / link sources an entry needs to find its credit; `Pièce` fallback (rule 10). |
| utils | `server/src/domains/payments/utils/standaloneSaleLinks.js` | Rule 11. |
| plugin | `server/src/plugins/accounting-export/settings.js` / `server/src/plugins/accounting-export/accountingModel.js` | `readCsvExports` / `exportedMonths()`: the first download instant of each month (rule 13), handed to `place`. |
| plugin | `server/src/plugins/accounting-export/synthesisModel.js` | No change expected (it reads `monthEntries`); verified by test. |

No schema change, no new route, no API contract change (same payloads, different dates). Rule 13 adds a field to the existing `lastCsvExport` row.

### 4.2 Client

None. The « Écritures » cards already show the entry's day (« Encaissé le … »), which becomes the bank day.

## 5. Data model

No change. Reads only: `bank_transactions.settledAt`, `bank_reconciliation_lines(reservationId, ledgerKey, transactionId)`,
`bank_reconciliation_sale_payments(salePaymentId, transactionId)`, `payment_links`, `resource_bookings.invoiceNumber`.

## 6. UI / UX

No visual change. On a phone and on a desktop the journal of a month simply lists different entries.

## 7. Test plan

Server unit tests, `server/src/tests/journal-on-bank-credit-day.unit.test.js` (own file):

1. **Last day of the month, evening payment, payout on the 1st**: link paid `2026-11-30T22:30:00Z` (23:30 Paris), credit
   « Paiements en ligne » `2026-12-01T06:00:50Z` → December journal on 01/12 with `Pièce` = invoice number; absent from
   November.
2. Same payment not yet reconciled → December, 01/12 (rule 5).
3. Payment `2026-11-30T23:30:00Z` (00:30 Paris on 01/12) → payment day 01/12, never 30/11 (rule 11).
4. Stay balance by transfer marked on 28/11, credit reconciled on 02/12 → December.
5. Mollie-split receipt → unchanged (payment day).
6. Payment on 31/10, credit 02/11 → stays in October (rule 6).
7. VAT cut unchanged by the move (rule 8).
8. Website session: `Pièce` = `resource_bookings.invoiceNumber`; cancelled invoice → empty.
9. Devis paid by its `installment-deposit` link, not yet credited → installment 1 dated the day after the payment, like the same Acompte paid by a reconciled credit (rule 12; `online-payment/tests/quote-payment-accounting.e2e.unit.test.js`).
10. **Rule 13**: `tests/journal-exported-month-never-moves` (3: the 28/11 transfer, the Sunday Qonto link, a credit reconciled before the export) and `plugins/accounting-export/tests/accounting-csv-export-first-stamp` (2).

Existing suites (`accounting-export/tests`, `online-payment/tests`, `platform-statement-after-payout`) stay green.
Manual: replay November and December 2026 on a production copy — Kieffer in December (01/12, F-2026-020), Romero on 08/12.

## 8. Out of scope

- The « encaissements du mois » export and its read-only API key for the Qonto tool (separate spec).
- The gap « location seule / location + taxe + prestations » on stay invoices (separate spec).
- Splitting Mollie payments per credit; dating mid-stay complements on a credit.
- Renumbering or re-issuing F-2026-020.

## 9. Open questions

Resolved 2026-12-10 (owner): column / side lists → none, the entry moves; scope → every reconciled payment except
Mollie splits and mid-stay complements; unreconciled Qonto link → next day; start → November 2026; invoice date kept.

## 10. Implementation progress

- [x] Rules 1-11 implemented (`utils/accounting/bankCreditDays.js`, `journalEntries`, `accountingModel` windowed reads, `standalonePaymentsModel` / `standaloneDocuments` carry the sale payments and the website invoice, `standaloneSaleLinks` Paris day).
- [x] Tests: `server/src/tests/journal-on-bank-credit-day.unit.test.js` — 14 tests: plan cases 1-8 (case 4 and 7 also through the real accounting model and its widened SQL read), rule 4 (settlement discount), rule 5 (« full » link), rule 7 (late credit) and the window.
- Implementation notes (review of 2026-12-10 included):
  - a credit **earlier** than the payment day moves nothing (a closed month never gains an entry);
  - a credit so late that its own month's window (62 days) no longer reads the payment day moves nothing either: the entry would otherwise leave every month;
  - a settlement's discount follows its settlement (`settlement-<id>`), a payment group's adjustments follow the group (rule 4);
  - a « full » link pays the deposit and the balance: both look for it (rule 5);
  - a link is « Qonto-acquired » when it has no stored Mollie split and was paid on or after 2026-11-01 (the core never requires the plugin's constant); a stay link is found by type on the entry's own payment day;
  - the expected payout day (rule 5) is used only when the payment is matched neither by its card batch nor by its link key;
  - rule 10's number reaches the journal's `Pièce` only (`piece` on the journal sale): `standaloneSales.list` keeps the document's own `invoiceNumber`, which the Mollie card sources read;
  - not moved, beyond rule 4: a link surplus kept as a tip (`standaloneTip`, dated on the day it was kept, which no credit identifies);
  - the third item of rule 2 (plugin sales, `sale:<key>`) has no effect today: the reconciliation never writes a bare `sale:<key>` line (only Mollie `#immediat` / `#retenue`, excluded by rule 3).
