# Accounting sales connector — the month's sales journal for the Qonto tool's FEC

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/accounting-sales-connector` |
| **Created** | 2026-12-15 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Counterpart** | Qonto tool (`QontoUpdate`), monthly FEC for the cabinet's ACD software; its client of this route is already written against §3.C |

---

## 1. Context

From December 2026 (first file sent early January 2027) the Qonto tool builds, every month, a FEC that the accounting
firm imports into ACD: bank, purchases and sales journals, with the supporting documents. For SOLIO's **sales journal**
the tool has no source of its own: the sales are what GuestFlow already books for the monthly accounting CSV
(`accountant-accounting-export.md` rules 10-16, engine `server/src/domains/finance/utils/accounting/`).

The tool already reads `GET /connector/accounting/v1/receipts` (`accounting-receipts-connector.md`): the month's bank
credits, each allocation carrying `paymentId` (the Mollie or Qonto-link payment id when there is one). It lacks the
journal entries themselves, as structured lines it can write into a FEC.

A FEC differs from the cabinet's CSV on three points this connector must settle:

- **`PieceRef` is mandatory.** The CSV leaves `Pièce` empty for stays (`accountant-accounting-export.md` rule 13b,
  still open). This spec settles a numbering **for this flow only**; the CSV does not change.
- **Collective and auxiliary accounts are separate columns.** The CSV puts the client code (`CLEROUX`) in `Compte`; the FEC
  wants `CompteNum = 411…` and `CompAuxNum = CLEROUX`.
- **Amounts are exact.** The tool works in integer cents and rejects an entry it cannot trust.

## 2. Goal

The Qonto tool fetches, for one month, every entry of SOLIO's sales journal — exactly the CSV's entries, same accounts,
same cents — with a stable piece reference, the client's auxiliary account and the payment ids it letters the bank with.

## 3. Functional rules

### 3.A Call and authentication — identical to `/receipts`

1. **Route.** `GET /connector/accounting/v1/sales?month=YYYY-MM`, no body, JSON answer. It is mounted on the **same
   router** as `/receipts` (`online-payment` plugin): same rate limiter (the shared public limiter), same signed guard,
   same secrets `ACCOUNTING_API_KEY` / `ACCOUNTING_SIGNING_SECRET`, same headers (`Authorization: Bearer`,
   `X-Accounting-Timestamp`, `X-Accounting-Signature`), same canonical string, same ± 2 min freshness. **No new secret.**
2. **Refusals, as `/receipts`.** Missing or wrong key, signature or timestamp → `401 { error: { code: 'UNAUTHENTICATED' } }`
   (the guard answers 401 only; `/receipts` has no 403 and neither has this route). A malformed month, a month before
   2000 or after the current Paris month → `400 { error: { code: 'INVALID_MONTH' } }`. Authentication is checked before
   the parameter. Plugin `online-payment` off → `404 PLUGIN_INACTIVE` (every plugin mount).
3. **The journal is someone else's.** The entries come from the `accounting-export` plugin through the accounting journal
   provider (`ctx.accountingJournal`, SDK 2.75.0), extended with `salesOfMonth`. With `accounting-export` off or without
   that method → `503 { error: { code: 'JOURNAL_UNAVAILABLE' } }`: never an empty month that would read as « no sales ».
4. **The CSV's own refusal.** When the CSV export of the month is refused (drinks sold with no drinks revenue account,
   `drinksGuard`), the route answers the same status and body: the FEC never carries an entry the CSV would not.
5. **Frozen vector** (secret `test-accounting-secret`, timestamp `1796112000000`), captured at implementation and
   pinned in the tests and here:

   | Path | Signature |
   |---|---|
   | `/connector/accounting/v1/sales?month=2026-12` | `12a2c0c11b19a1d796fe8e86bb8985b380af3d83183069ea63cdc9be276770af` |
6. **Strictly read-only.** A call writes nothing (no table, no setting, no « last CSV export » stamp, no frozen month)
   and makes no external call (no Qonto, no Mollie read).

### 3.B Same engine as the CSV

7. **Same entries.** The entries are the CSV's entries of the same month, in the same order: the stream of
   `monthEntries` (sales, refunds, compensations, discounts, tips, penalties, tax falls, sales outside a stay), each
   rendered by the CSV's own `entryToRows` with the operator's account plan. Nothing is recomputed: the connector reads
   the rows the CSV writes. **The Mollie journal is included** (entries `direction: 'mollie'`,
   `mollie-rolling-reserve-and-incoming-payments.md` rules 28-29; decided 2026-12-15): a paid link, a Mollie credit
   received and its fees, on the accounts and the journal code of the Mollie settings, exactly as in the CSV. The
   Mollie credit's bank line follows the same setting as the CSV (« Exporter les versements Mollie reçus », rule 29).
   Each entry carries its CSV journal code (`journal`, rule 12), so the tool can keep the Mollie journal apart from the
   sales journal.
8. **Same lines.** One line per CSV row of the entry, in the CSV's order, same account, same amount. The customer row
   (`Compte = C…`) becomes `{ account: '411', aux: 'C…' }`; every other row `{ account: <CSV Compte>, aux: null }`.
   Platform commissions (`6226xx` debit, deductible or self-assessed VAT) are lines like any other.
9. **Cents.** `debitCents` / `creditCents` = the row's euros × 100, exact (the engine works in cents:
   `amountCents / 100` → × 100 is lossless). Both ≥ 0 and integers. A row whose amount would be negative is written
   on the other side with its absolute value (no such row is expected; the test proves it on every golden month).
10. **Balanced.** Σ `debitCents` = Σ `creditCents` for every entry, proved by a test over every month of the golden
    database and of a copy of the production database.
11. **The CSV does not move.** No byte of the CSV, of the Comptabilité page's sales JSON or of the synthesis changes:
    the existing `accounting-output-replay` baseline stays as it is, untouched.

### 3.C Contract v1

12. **Body.**

    ```json
    { "version": 1, "month": "2026-12", "entries": [ {
        "journal": "VT",
        "pieceRef": "202611045-SOLDE-2612",
        "date": "2026-12-03",
        "label": "PAUL LEROUX",
        "client": { "account": "CLEROUX", "label": "LEROUX Paul" },
        "reservationId": 4517,
        "reservationNumber": "202611045",
        "paymentIds": ["tr_WDqYK6vllg"],
        "ledgerKey": "balance",
        "lines": [
          { "account": "411", "aux": "CLEROUX", "debitCents": 42820, "creditCents": 0 },
          { "account": "70600000", "aux": null, "debitCents": 0, "creditCents": 38927 },
          { "account": "44571100", "aux": null, "debitCents": 0, "creditCents": 3893 }
        ],
        "invoice": null
    } ] }
    ```

13. **`date`** — the entry's journal date (`paidDate`, `AAAA-MM-JJ`, the CSV's Jour/Mois/Année), always inside `month`.
14. **`label`** — the CSV's `Libellé de l'écriture` (uppercased « FIRSTNAME LASTNAME », or the engine's fallback),
    transliterated to latin-1 by the CSV's `toLatin1Text` (`accountant-accounting-export.md` rule 31).
15. **`client`** — `account` = the CSV's client code (`buildClientAccount`: `C` + the first 6 letters of the last name,
    `CXXXXX` when unknown; untouched). `label` = « LASTNAME Firstname » (last name uppercased), latin-1; with no name,
    the entry's `label`.
16. **`reservationId` and `reservationNumber`** (decided 2026-12-15). `reservationId` is the stay's id **as
    `/receipts` publishes it** (`allocations[].reservationId`: the same value and the same JSON type, a number), so the
    tool joins a credit to its entries on it; `null` for an entry with no stay (sale outside a stay, voucher,
    compensation whose stay is gone). `reservationNumber` is the readable number (`AAAAMM###`, the one GuestFlow's
    search finds), a string, and `"R<id>"` for a stay without one (legacy row); `null` without a stay. The `pieceRef`
    uses the `reservationNumber`.
17. **`paymentIds`** — the ids `/receipts` publishes as `allocations[].paymentId` for the same payment, computed by
    the **same functions** (`stayPaymentId`, `salePaymentId`, moved out of the receipts reader into a module both
    readers share). Mollie payment id or Qonto-link provider payment id; `[]` when the payment has none (platform
    payout, bank transfer, cheque, card terminal at check-in, refund, compensation…). Never `null`. See Q2.
18. **`ledgerKey`** (field added to the tool's contract, decided 2026-12-15) — the key `/receipts` publishes as
    `allocations[].ledgerKey` for the credit that carries the entry (with `reservationId`, the stay's), derived the way
    the expected receipts are (`expectedReceipts.js`), not from the entry's kind alone: `deposit`, `balance`,
    `installment-<n>`, `complement` or `checkoutComplement` (the complement deferred to the check-out),
    `endOfStayComplement`; `group` for an entry of the single arrival payment (non-cash group); `settlement-<id>` for a
    split payment's entry, `settlement-<id>-card` when that payment has a card tranche taken by Mollie (its Mollie id is
    then the payment id); `basket-<linkId>` for a mid-stay note, and the arrival complement, a guest-note link paid
    (its provider payment id is the payment id); `standalone-<id>` / `standalone-resource-booking-<id>` for a sale
    outside a stay. A paid link of the Mollie journal takes the key of the receipt it paid (any of the above). It lets
    the tool letter the credits that carry no payment id (platform payouts, transfers, cheques, card terminals).
    `null` for an entry no bank credit carries (refund, compensation, discount, tip, penalty, tax fall, Mollie credit
    and fees, a note settled at the desk) and for a gift voucher (its credit is explained in `/receipts` through the plugin's sale, receipts rule 29, but no ledger key ties it).
18b. **`invoice`** — `{ number, hasPdf: false }` when the entry belongs to a document with a live invoice (sales
    outside a stay: bath sessions, gift vouchers, standalone documents — the CSV's `Pièce` for them); `null`
    otherwise. A stay payment with a live stay invoice has one too (`stay-invoices` rule 16, 2026-12-18). `hasPdf` is always `false`: see §3.F.
19. **What the tool rejects, the route never sends.** Every entry has a `pieceRef`, a `date` matching `AAAA-MM-JJ`,
    and lines that all carry an `account` with integer cents ≥ 0. An entry that would break this (it cannot with the
    engine's data; the test proves it) is left out and the server logs it, rather than sent and silently rejected.

### 3.D `pieceRef` — settles rule 13b for this flow

20. **Unique and stable.** Unique within the response and across months; the same entry gets the same `pieceRef` on
    every call (no counter, no stored sequence: it is derived from what identifies the entry). The reference follows the
    live invoice: an entry's `pieceRef` changes if its document's invoice is issued or cancelled after a read (the tool
    reads a month once closed).
21. **An invoiced entry** carries its invoice number (Qonto's, e.g. `F-2026-020`). A document paid on several days
    has several entries: the first paid day keeps the bare number, the next ones `F-2026-020-2`, `-3`… in paid-day
    order over the document's whole history (past payments do not move). Its refund: `F-2026-020-AV-<YYMMDD>` (the refund's
    day, so two refunds months apart never collide); a tip kept on it: `F-2026-020-PB<tipId>`.
    A stay invoice (`stay-invoices` rule 16) covers one payment: its ordinal counts the entries of the same month only.
    Known limit (2026-12-18): a payment split over two days that fall in two months (cash on the 31st, its card batch
    credited on the 1st) sends the bare number in both months; accepted as rare.
22. **A stay entry without a live invoice** — `<reservationNumber>-<CODE>-<YYMM>`, `YYMM` the entry's month (with one, rule 21 applies: `stay-invoices` rule 16):

    | Entry | CODE | Example |
    |---|---|---|
    | Deposit (acompte) | `ACPT` | `202611045-ACPT-2611` |
    | Balance / platform payment (solde) | `SOLDE` | `202611045-SOLDE-2612` |
    | Installment *n* | `ECH<n>` | `202611045-ECH2-2612` |
    | Complement | `COMPL` | `202611045-COMPL-2612` |
    | End-of-stay complement | `COMPF` | `202611045-COMPF-2612` |
    | Mid-stay complement | `COMPM` | `202611045-COMPM-2612` |
    | Refund (avoir) | `AV<refundId>` | `202611045-AV17-2612` |
    | Discount | `REM` | `202611045-REM-2612` |
    | Tip | `PB` | `202611045-PB-2612` |
    | Insurance commission (specs/plugins/meetch-cancellation-insurance.md rule 39) | `COMA<id>`, no reservation number | `COMA12-2612` |
    | Platform penalty | `PEN` | `202611045-PEN-2612` |
    | Tourist tax fall | `TS` | `202611045-TS-2612` |

    Two entries of the month with the same reference (a balance paid in two pieces the same month) → the second and
    next get `-2`, `-3` in the engine's order.
23. **A compensation** — `IND<compensationId>-<YYMM>`. **A sale outside a stay without an invoice** — its CSV `Pièce`
    when it has one (a session sold on the website), else `VHS<saleId>-<YYMMDD>` (the document and its paid day).
    **A gift voucher** — document code `BC<voucherId>`: its invoice number when it has one, else `BC<id>-<YYMMDD>`
    (the day it was collected); its refund `BC<id>-AV-<YYMMDD>`. A voucher with several VAT rates is several entries the
    same day, which take the ordinal of rule 22 (`BC5-261109`, `BC5-261109-2`, in the engine's rate order).
23b. **The Mollie journal** — a paid link: the reference of the sale it pays with `-MOLL` before the month
    (`202611045-MOLL-2612`, `VHS31-MOLL-2612`); a Mollie credit received: `MOLV-<settlement reference>`; its fees:
    `MOLF-<settlement reference>`. Same ordinal rule as rule 22 for a second entry of the same reference.
24. Every `pieceRef` is latin-1, without `;` or spaces, ≤ 24 characters.

### 3.E Ordering and envelope

25. `entries` in the CSV's order (paid date, then the engine's order). `version: 1`, `month` echoed. No other key.

### 3.F No invoice PDF route (decided 2026-12-15)

26. GuestFlow does not render invoices: Qonto numbers and renders them (`resource-booking-pricing-and-invoicing.md`
    rule 16), and GuestFlow already joins each one to the Qonto bank transaction that carried the money
    (`online-sale-invoices.md`). The tool imports those documents from Qonto with the bank: a GuestFlow route relaying
    the same PDF would add nothing. No `/sales/<pieceRef>/pdf` route; `invoice.hasPdf` is `false`.

## 4. Architecture

Data flow: Qonto tool → signed router (`online-payment`) → `salesExportReader` → journal provider `salesOfMonth`
(`accounting-export`: `monthEntries` + `entryToRows`, the CSV's own) → shared payment-id functions → pure
`salesExport` builder → JSON.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin routes | `server/src/plugins/online-payment/reconciliation/connectorRoutes.js` | T | Adds `GET /sales` to the connector router (same limiter, guard, `validMonth`) |
| plugin utils | `server/src/plugins/online-payment/reconciliation/salesExport.js` | C | Pure: provider entries + payment ids + ledger keys + invoices in, contract v1 body out (411/aux split, cents, latin-1 labels, `pieceRef` rules 20-24, exclusion rule 19) |
| plugin models | `server/src/plugins/online-payment/reconciliation/salesExportReader.js` | C | Reads the month from the journal provider, resolves `reservationNumber`, payment ids, ledger keys, live invoices and a document's paid days |
| plugin models | `server/src/plugins/online-payment/reconciliation/paymentIds.js` | C | `stayPaymentId` / `salePaymentId` moved out of the receipts reader, shared by both readers (receipts output unchanged) |
| plugin models | `server/src/plugins/online-payment/reconciliation/receiptsExportReader.js` | T | Uses `server/src/plugins/online-payment/reconciliation/paymentIds.js` instead of its own copies; also hands out `saleOf` / `linkSaleOf` (the sale documents) and `receiptsOf` (the receipts a stay expects) to the sales reader |
| core utils | `server/src/domains/finance/utils/accounting/accountingOutput.js` | T | A mid-stay note's entry carries its `noteId` (the guest-note link that paid it is found through it); no row of the CSV changes |
| plugin entry | `server/src/plugins/accounting-export/index.js` | T | Journal provider gains `salesOfMonth({ year, month })`, delegated to `server/src/plugins/accounting-export/salesOfMonth.js` |
| plugin utils | `server/src/plugins/accounting-export/salesOfMonth.js` | C | The CSV stream of the month (`monthEntries` with the plan, Mollie journal included) as `{ identity, rows }` (the identity carries the settlement, the single payment group and the note an entry belongs to), each row the CSV's tuple with its role, cells in latin-1, plus the drinks refusal |
| plugin controller | `server/src/plugins/accounting-export/controller.js` | T | `mollieEntries` also carries the paid link's `ledgerKey` and `saleKey` on its entry (no writer of the journal reads them) |
| core exporters | `server/src/domains/finance/utils/accounting/exporters/csvJournal.js` | T | Exposes `toLatin1Text` beside `entryToRows`; no row, no byte of the CSV changes |
| core utils | `server/src/domains/finance/utils/accounting/latin1.js` | — | Read only: `toLatin1Text` |
| middleware | `server/src/domains/settings/utils/requireSignedConnector.js` | — | Reused unchanged |
| plugin manifests | `server/src/plugins/online-payment/manifest.json`, `server/src/plugins/accounting-export/manifest.json` | T | Version bump + French changelog line |
| docs | `docs/architecture/model.mjs` | T | Maps the new files (by folder: nothing to add when `npm run docs:check` is green) |

No migration, no new table, no new secret, no new dependency.

### 4.2 Client side (`client/src/`)

None. The connector has no screen.

### 4.3 API contract

`GET /connector/accounting/v1/sales?month=YYYY-MM` → §3.C. No PDF route (§3.F).
The 200 body of a fixture month is pinned in `server/src/tests/fixtures/accounting-sales-contract-v1.json` and given
to the Qonto tool.

### 4.4 Deployment

Live in production only with a release (operator's decision), before the first FEC (early January 2027). The secrets
are those `/receipts` already uses: nothing to set on the host.

## 5. Data model

No change.

## 6. UI / UX

None.

## 7. Test plan

Server unit tests, each subject in its own file:

- `accounting-sales-connector.unit.test.js` (14 tests) — rules 1-6: signed 200, 401 (no key, bad signature, stale timestamp, no
  secret), 400 (malformed, before 2000, future month), auth before parameter, 503 without the journal provider, the
  drinks refusal mirrored, frozen vector, nothing written (every table byte-identical), the contract fixture, no PDF route.
- `accounting-sales-connector-engine.unit.test.js` (9 tests) — rules 7-11, 19: on every month of the golden database
  (`buildVatGoldenDb`), the `/sales` lines are the CSV rows one for one (client code ↔ `411` + aux), every entry
  balanced, integer cents ≥ 0, every line with an account, dates in the month; a platform-paid stay carries its
  `6226xx` commission line; the Mollie entries carry their journal code and follow the bank-line setting; the replay
  baseline is not touched.
- `accounting-sales-connector-pieces.unit.test.js` (11 tests) — rules 20-24: every `pieceRef` unique over all golden months, same
  on two calls, each form of the table, the ordinal of a twice-paid balance, an invoice paid on two days, latin-1 and
  length.
- `accounting-sales-connector-payment-ids.unit.test.js` (8 tests) — rules 16-18: a Mollie-paid stay and a Qonto-link sale give
  the same id in `/sales.paymentIds` as in `/receipts.allocations[].paymentId`; a platform payout gives `[]` and the
  same `ledgerKey` as its `/receipts` allocation, on the same stay (`reservationId` the same number on both routes, `reservationNumber`
  the readable one, rule 16); the receipts contract fixture unchanged.
- `accounting-sales-connector-keys.unit.test.js` (6 tests) — rules 18, 21-23: for the single arrival payment (`group`), a split payment
  (`settlement-<id>`, `settlement-<id>-card`), a complement deferred to the check-out, a mid-stay note and a complement paid by a guest-note
  link (`basket-<linkId>`), and the Mollie journal's paid links, the `/sales` entry carries exactly the `reservationId`, `ledgerKey` and
  payment ids of the `/receipts` allocation of the same credit; a gift voucher reads `BC<id>-<YYMMDD>` / `BC<id>-AV-<YYMMDD>`, two rates
  never share a reference, and no credit key.

Manual: one signed call per month on a copy of the production database (`copy-prod-db-to-dev`), October to December
2026: balanced, count of entries = the CSV's, and the Qonto tool's own parser accepts every entry.

## 8. Out of scope

- The CSV's `Pièce` column (rule 13b stays open for the cabinet's CSV).
- The bank journal and the purchases journal (the Qonto tool's).
- A GuestFlow-rendered invoice for stays, and any relay of Qonto's invoice PDF (§3.F).
- Any change to the `/receipts` contract (it already exposes `allocations[].paymentId`).

## 9. Open questions

None.

**Resolved (2026-12-15, Adrien):**
- Q1 — Mollie journal: **included**, with its journal code per entry (rule 7, rule 12 `journal`).
- Q2 — Lettering without a payment id: **`ledgerKey` added** to each entry (rule 18).
- Q3 — Invoice PDF: **no route**, the tool takes the justificatif from its Qonto import (§3.F).
- Q4 — Stay `pieceRef`: **with the month suffix** (rule 22).

## 10. Implementation progress

- [x] Spec approved (2026-12-15)
- [x] Provider `salesOfMonth`, reader, builder, route (2026-12-15)
- [x] Tests: 48 server tests in five files, over every month of the golden database
- [ ] Review, PR, merge

Implementation notes (2026-12-15):

- `reservationId` is the stay's id exactly as `/receipts` publishes it (a number) and `reservationNumber` the readable number (rule 16, decided 2026-12-15 after
  the review): the tool joins a credit's allocations to the entries on `reservationId` + `ledgerKey`.
- The key of a stay entry follows the receipt the stay expects, not the entry's kind: the single arrival payment is `group`, a split payment's entries
  `settlement-<id>` (or `-card` when a Mollie split exists for the card tranche: an entry cannot be told card from cheque, the tranche wins), the complement
  is read from the stay's expected receipts (`complement` / `checkoutComplement`) and from the guest-note link that carried it (`basket-<linkId>`).
- A gift voucher has no ledger key in this connector (its credit allocation in `/receipts` reads the plugin's sale): `ledgerKey` `null`, `paymentIds` `[]`; its entries are told apart by the ordinal of rule 22.
- An entry with no customer row (a Mollie credit or its fees) still carries `client`: its `account` is the plan's `buildClientAccount` of the entry's
  last name (`CXXXXX` when unknown) and its `label` the entry's own, so the object is never missing.
- A sale outside a stay with no invoice reads `VHS<id>` (a session sold on the plugin's own bookings, `VRB<id>`); its avoir `VHS<id>-AV-<YYMMDD>`,
  its tip `VHS<id>-PB<tipId>`. A paid link of the Mollie journal on a sale reads the invoice number or that code, then `-MOLL-<YYMM>`; a Mollie
  credit with no settlement reference reads the last 8 characters of Qonto's reference.
- A paid link of the Mollie journal carries the ledger key and payment ids of the receipt it paid, like the sale entry beside it.
