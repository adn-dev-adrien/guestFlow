# Accounting receipts connector — the month's bank credits, who paid and for what

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/accounting-receipts-connector` |
| **Created** | 2026-12-10 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Counterpart** | Qonto tool, spec `010-encaissements-guestflow` (`specs/010-encaissements-guestflow/` of the `qonto` repository) |

---

## 1. Context

Every month the operator's Qonto tool builds SOLIO's accounting zip: the bank statement and the receipts of each
transaction. For many credits the zip says neither **who** paid nor **for what**:

- the card acquiring batches (« Paiements en personne » `card_acquirer_payout`, « Paiements en ligne »
  `card_acquirer_online_payout`) arrive without a client name;
- platform payouts (Booking, Gîtes de France, Airbnb, Mollie…) group several stays and arrive net of commission;
- a sale invoiced at the end of a month can be credited the next month. Real case: invoice F-2026-020, Charlotte
  Kieffer, 50 €, dated 30/11/2026, credited on 01/12/2026 (credit `01a23031-0a08-7b7a-8b54-bc6ab9098d5c`). The
  accountant sees the sale in November, finds no credit, and asks whether the client paid.

GuestFlow already holds the answer in its bank reconciliation (`online-payment/reconciliation`:
`bank_transactions`, `bank_reconciliation_lines`, `bank_reconciliation_sale_payments`,
`bank_transactions_outside`, the expected receipts) and in its accounting journal. The Qonto tool has no access to
GuestFlow. This spec adds a read-only export the tool calls while it generates a month.

The exchange contract was settled with the operator on 2026-12-10 on the tool's side (`spec.md` « Contrat v1 »,
`contrat-v1.json`). It is **frozen**: it changes only with the operator's agreement, on both sides at once.

## 2. Goal

The Qonto tool fetches, for one month, every SOLIO bank credit with its state, who paid it and for what, plus the
month's sales credited later. With that statement, the accountant no longer has to ask whether a client paid.

## 3. Functional rules

### 3.A Call and authentication

1. **Route.** `GET /connector/accounting/v1/receipts?month=YYYY-MM`, no body, JSON answer. It lives in a new
   `/connector` tree: outside `/api` (no session, no same-origin guard) and outside `/public/v1` (not the WordPress
   site's key). Nothing else is added to either API.
2. **Owner.** The route belongs to the `online-payment` plugin (it reads the reconciliation's tables). While the
   plugin is off, it answers `404 PLUGIN_INACTIVE`, like every plugin mount. The tool shows a 404 as « export
   absent ». A path under `/connector` that no plugin owns gets a JSON 404, never the SPA.
3. **Two secrets, distinct from every other key.** `ACCOUNTING_API_KEY` (bearer key) and
   `ACCOUNTING_SIGNING_SECRET` (HMAC secret) are read from the environment (`server/.env.local`) on each call.
   They are **not** auto-generated: the operator generates them on the host and copies them into the tool's
   `confidential.json`. They are distinct from `PUBLIC_API_KEY` and `GATE_API_KEY`: those keys never open this
   route, and this key opens nothing else.
4. **Fail closed.** If either secret is missing or empty, every call is refused with `401`.
5. **Headers.** `Authorization: Bearer <ACCOUNTING_API_KEY>`, `X-Accounting-Timestamp: <ms since epoch>`,
   `X-Accounting-Signature: <hex>`.
6. **Signature.** `HMAC-SHA256(ACCOUNTING_SIGNING_SECRET, canon)`, where `canon` is the gate-access
   `canonicalString`, unchanged: `METHOD\n<path with query, as received>\n<timestamp>\n<sha256 hex of the body>`.
   The body is empty, so its hash is `e3b0c442…b855`. Both the key and the signature are compared in constant time.
7. **Freshness.** The timestamp is accepted at ± 2 minutes from the server clock. A stale or missing timestamp → `401`.
8. **Refusals.** Missing or wrong key, signature, or timestamp → `401 { error: { code: 'UNAUTHENTICATED' } }`.
   A malformed `month`, or a month after the current Paris month → `400 { error: { code: 'INVALID_MONTH' } }`.
   Authentication is checked **before** the parameter: an unauthenticated caller learns nothing about the route.
9. **Frozen vectors** (secret `test-accounting-secret`, timestamp `1796112000000`):

   | Path | Signature |
   |---|---|
   | `/connector/accounting/v1/receipts?month=2026-11` | `5350341440c810d8ef42d224b7d15207ba44dd92f114259fb0d2d725ac881579` |
   | `/connector/accounting/v1/receipts?month=2026-12` | `c99706502b91a580b8bf605e2d05873439c6afed1956b468a47075104c2cdb1b` |

10. **Rate limit.** The route shares the public API limiter (per IP), like the gate connector.

    > **Sans test** — wiring of the shared public limiter (`sdk.middleware.publicApiLimiter`), the same one the gate connector mounts; its counting is tested with that limiter.

### 3.B Strictly read-only

11. **No write.** A call writes nothing, in any table or setting: no reconciliation line, no auto-confirmation, no
    `reconciliationStartDate` initialisation, no fiche write, no invoice attachment. It makes **no external call**
    (no Qonto read, no Mollie read). It reads what GuestFlow already stored.
12. The export therefore has its own reader. It never calls the reconciliation page's `compute()`, which may
    initialise a setting and is tied to the page's flows.

### 3.C The month and the credits

13. **Month of a credit.** A credit belongs to the month when its `settledAt`, **converted to Europe/Paris**, falls
    in it: 01/12 06:00 UTC is in December, and 30/11 23:30 Paris (22:30 UTC) is in November.
14. **Which credits.** These are the positive credits (`amountCents > 0`) of the reconciliation's bank account
    (`reconciliationBankAccountId`) that fall in the month, whatever their state. Ordered by `settledAt`, then id.
15. **Credit fields.** `transactionId`, `settledAt` (ISO 8601 with the Paris offset), `amountCents`, `label`,
    `reference`, `operationType`, all read from `bank_transactions`.
    - `transactionId` is **Qonto's API id** (the UUID the tool reads, `bank_transactions.qontoId`). GuestFlow keys its
      rows on Qonto's readable `transaction_id` (`solio-…-transaction-…`), which the tool never sees. Same id in
      `knownTransactionIds` and `paidLater`.
    - A credit read before the Qonto client kept the UUID (before 2026-12-09) gets it from **one** full read of the
      window, at the next reconciliation read after the upgrade (setting `reconciliationFullReadAt`; any full read
      counts, so it never repeats). Until then the readable id stands in. Found on the first production call,
      2026-12-10: 96 of 99 credits had no UUID.
16. **State.**
    - `outside`: marked « hors activité » (`bank_transactions_outside`). Its `allocations` is `[]`.
    - Otherwise, *allocated* = sum of the credit's `bank_reconciliation_lines` + its `bank_reconciliation_sale_payments`.
      A sale payment that already has a line for the same money (a Qonto link sale, reconciliation_v9) is counted
      once.
    - `reconciled` when allocated ≥ the credit; `partial` when 0 < allocated < the credit; `unmatched` when
      nothing is allocated (a pending proposal is not an allocation).
17. **Contract invariants.** For a `reconciled` credit, the sum of `allocations[].amountCents` equals the credit;
    for a `partial` credit, it is lower. A test checks both on every fixture.

### 3.D Allocations

18. **One allocation per confirmed reconciliation row.** One per `bank_reconciliation_lines` row of the credit, and
    one per `bank_reconciliation_sale_payments` row. A card batch therefore lists each payment it carries.
    Lines that only differ by their tranche suffix (`#immediat`, `#retenue`) on the same receipt and credit are
    merged into one allocation.
19. **Fields of an allocation.**
    - `client`: the client's first and last name, as on the fiche or the sale. No other personal data: no e-mail,
      phone, or address.
    - `kind`: `stay` for a reservation's receipt, `standalone_sale` for a sale outside a stay.
    - `object`:
      - for a stay, `Séjour du DD au DD/MM/YYYY — <property>` (`Séjour du DD/MM au DD/MM/YYYY — …` across two months,
        `… /YYYY au DD/MM/YYYY` across two years);
      - for a sale, the sale's own label (`Bain nordique · Jour · 17:00–18:00, 23/12/2026`, `Prestation sur place, 08/11`).
    - A sale paid by a payment link whose `saleRef` names no document (a session booked on the website:
      `sale:outsideSession:<token>:<day>:link-<id>`) is read through the payment the link recorded
      (`standalone_sale_payments.source = payment-link:<id>`). Its client, invoice and sale date are that sale's.
      Found on the first production call, 2026-12-10 (F-2026-019, F-2026-020).
    - `ledgerKey`, in the contract's form:
      - for a stay, the receipt's ledger key without its tranche suffix (`deposit`, `balance`, `group`,
        `installment-2`, `settlement-7`, `basket-12`, `complement`…);
      - for a sale outside a stay, `standalone-<sale id>`.
    - `reservationId`: the reservation id for a stay, `null` for a sale (GuestFlow's internal `0` is never exposed).
    - `amountCents`: the reconciled amount of that row (merged as rule 18 says).
    - `paymentId`:
      - for a paid link, its provider payment id (Qonto or Mollie);
      - for a Mollie card source, the Mollie payment id;
      - otherwise `null`, and always `null` for an on-site card payment. The Qonto terminal's payment id
        (`PGMJ…`) is exposed by no Qonto API: it is only in the credit's PDF receipt, which the zip already holds
        (decision 2026-12-10).
    - `invoice`: `{ number, date }` of the sale's live Qonto invoice, else `null`. For a stay, the live invoice of the payment's ledger row
      (`stay-invoices` rule 18), found whatever the receipt's key: `checkoutComplement` reads the `complement` row, `group` the acompte/solde, `settlement-<id>[-card|-cheque]` the row it paid, `basket-<id>` the rows its basket carried; `date` is the day the invoice was issued (the invoice's own date, the payment day when the row has none), `null` without one.
      - A session sold on the website keeps its invoice on its booking, not on its sale document
        (`journal-on-bank-credit-day.md` rule 10): the document's own invoice, else the booking's.
      - `date` is the date printed on the invoice: GuestFlow issues it on the sale's last payment day, the Paris day of
        that payment. It is never `invoiceIssuedAt`, which records when GuestFlow created it (F-2026-020: created
        09/12, dated 30/11). Review 2026-12-10.
    - `saleDate`: the stay's start date for a stay, the sale's Paris day for a sale. It lets the accountant spot a
      credit of the month paying a sale of an earlier month.
20. **Breakdown (`breakdown[]`), from the accounting journal of the same payment.** The journal entry of the receipt
    (same reservation and same ledger row; for a sale, the sale's document entry) is read through the core's
    accounting output. Its lines are mapped by account:
    - revenue lines of lodging plus their VAT → `lodging` « Hébergement »;
    - revenue lines of extras and services plus their VAT → `services` « Prestations »;
    - the tourist-tax pass-through account → `tourist_tax` « Taxe de séjour »;
    - the platform commission charge plus its deductible VAT → `commission` « Commission <platform> », negative.
    Amounts are integer cents, VAT included. Zero kinds are omitted.
    The journal dates a reconciled payment on its bank credit day (`journal-on-bank-credit-day.md`, from November
    2026), and other payments on their payment day. The entry is therefore looked for in the credit's month first,
    then in the payment's month. Review 2026-12-10.
21. **Never an invented figure.** The breakdown is published **only if** its sum equals the allocation's
    `amountCents` to the cent, and every credit line of the entry maps to a known kind. Otherwise `breakdown: []`
    (decision 2026-12-10). In practice it stays empty for:
    - a Mollie payment split in tranches (80/20);
    - an acquirer's fee deducted from the credit;
    - a partial allocation of a receipt;
    - a compensation, tip, or refund entry;
    - an entry the journal does not carry.

### 3.E Sales of the month credited later (`paidLater[]`)

22. **Anchor = the sale's date, never the journal month** (decision 2026-12-10). A sale belongs to the month when:
    - a sale outside a stay: its live invoice is dated in the month, or, without an invoice, it was paid in the
      month (Paris day of the payment);
    - a session paid on its own booking (no sale document): paid in the month, and listed **only when a reconciliation
      line names the credit that carries it**. An on-site card payment of such a session leaves no trace of its batch,
      so « not credited yet » cannot be asserted for it. Review 2026-12-10.
    - a stay: one of its bank-reaching receipts is recorded **paid** on a Paris day of the month (`paidDate`).
      Cash and « caisse interne » never reach the bank and are never listed.
    The anchor does not move when the journal later dates an entry on its bank credit day (journal spec of
    2026-12-10).
23. **Credited later.** A Mollie split left on the day of a card payment taken by a payment link Qonto acquired is no
    money to wait for: Qonto credits the link whole the next day (`qonto-online-payouts.md`). It is ignored here
    (seen in production on 2026-12-10).
    Such a sale is listed when its money is not wholly credited on or before the last day of
    the month: either its reconciled credit(s) settle after the month, or no credit carries it yet.
24. **Fields.**
    - `client`, `object`, `kind`, `invoice`: as rule 19.
    - `amountCents`: the part not credited within the month.
    - `settledAt`, `transactionId`, `label`: those of the later credit (the latest when several), or all three
      `null` when it is not credited yet (« pas encore encaissé »).
    Ordered by sale date, then client.
25. **Kieffer.** F-2026-020 (invoice dated 30/11/2026, paid by link on 30/11 at 20:00 Paris, credited 01/12/2026
    « Paiements en ligne ») is in November's `paidLater`, with December's credit. It is in no allocation of
    November.

### 3.F Envelope and freshness

26. `version: 1`, `month`, `timezone: "Europe/Paris"`, `generatedAt` (now, Paris offset), `bankReadAt`: the last
    Qonto read by the reconciliation (`reconciliationLastReadAt`, Paris offset; `null` if never read).
27. `knownTransactionIds`: every credit of the month known to GuestFlow (rule 14), `outside` included. It is the
    list the tool compares with its own reading of Qonto.
28. **Exact shape.** The response has exactly the keys of `contrat-v1.json`, in the same nesting. No key is added
    and none removed. The tool refuses any other `version`.
29. **A gift voucher's credit is explained** _(loop dec3, accounting-export-2 and -8, 2026-12-25)_. A line `sale:giftVoucher:<id>:<day>[:link-<id>]`
    is an allocation of kind `standalone_sale` read through the plugin's own sale of that day (`standaloneSales`, the sale whose `creditKey` is `giftVoucher:<orderId>`): the buyer as `client`,
    « Bon cadeau BC-… » as `object`, its live invoice, and the journal breakdown when the voucher has one VAT rate (several rates: empty
    breakdown). The plugin off, no sale found: the allocation stays unexplained. Tests:
    `server/src/tests/accounting-receipts-connector.voucher.unit.test.js`, `…stay-invoice.unit.test.js`.

**Edge cases:**
- No reconciliation account chosen, or Qonto never read → `200` with `credits: []`, `knownTransactionIds: []`,
  `bankReadAt: null`, and `paidLater` still computed.
- The current month → allowed; the answer is what is known now.
- A credit in another currency than EUR → listed with its amount; it can only be `unmatched` or `outside`.
- A cancelled invoice → `invoice: null`.
- A deleted reservation behind an old line → the allocation keeps its amount, with `client: ""`, `object: ""` and
  `breakdown: []`. It is never dropped: the credit's total must stay right.
- A month before the reconciliation start date → answered from what is stored. It may be empty.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/middleware/` | `server/src/domains/settings/utils/requireSignedConnector.js` | C | Generic signed-connector guard: key + HMAC over `canonicalString` + freshness. Built with a `readSecrets(env)` reader (each binding names its own variables, so the test isolation sees them by name) and the header names, fail closed. `canonicalString` moves here unchanged. |
| `server/src/plugins/gate-access/` | `server/src/plugins/gate-access/requireConnector.js` | T | Becomes a thin binding of the generic guard (`GATE_*`, `X-Gate-*`); same exports, its pinned vectors unchanged |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/createContext.js` | T | `mount(path, router, { public: true })` also accepts `/connector/` prefixes; new `ctx.accountingJournal(provider)` |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/index.js`, `server/src/plugins/sdk/coreServices.js`, `server/src/plugins/sdk/registry.js` | T | `sdk.middleware.signedConnector` (the generic guard, reachable by plugins), `ctx.core.accountingJournal()` (the live provider or null) |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/version.js` | T | SDK minor bump 2.75.0 (new public prefix, signed-connector guard, accounting journal) |
| `server/src/plugins/accounting-export/` | `server/src/plugins/accounting-export/index.js`, `server/src/plugins/accounting-export/manifest.json` | T | Declares the accounting journal provider: `roleLinesOfMonth({ year, month })` → the month's entries with the neutral role lines of the core's `journalLines`. Read-only. Version 1.5.0 |
| `server/src/plugins/gate-access/` | `server/src/plugins/gate-access/manifest.json` | T | Version 1.8.3, SDK `^2.75.0` (its guard now comes from `sdk.middleware.signedConnector`) |
| `server/src/index.js` | `server/src/index.js` | T | JSON 404 for an unowned `/connector` path, mounted next to the `/public/v1` one, before the SPA |
| `server/src/plugins/online-payment/reconciliation/` | `server/src/plugins/online-payment/reconciliation/receiptsExport.js` | C | Pure builder: stored credits, lines, sale payments, receipts, journal entries in → contract v1 body out (rules 13-28) |
| `server/src/plugins/online-payment/reconciliation/` | `server/src/plugins/online-payment/reconciliation/receiptsExportReader.js` | C | Read-only data access for the builder: credits of the month, lines, sale payments, outside ids, links, sales, invoices, journal entries. Never writes |
| `server/src/plugins/online-payment/reconciliation/` | `server/src/plugins/online-payment/reconciliation/receiptsBreakdown.js` | C | Pure: a journal entry + an amount → the breakdown, or `[]` (rules 20-21) |
| `server/src/plugins/online-payment/reconciliation/` | `server/src/plugins/online-payment/reconciliation/connectorRoutes.js` | C | `GET /receipts`: month validation, calls reader + builder; `buildReceiptsConnector` assembles the router (guard `ACCOUNTING_*`, public limiter, one reader per call) |
| `server/src/plugins/online-payment/` | `server/src/plugins/online-payment/index.js` | T | Mounts `/connector/accounting/v1` (public) |
| `server/src/plugins/online-payment/` | `server/src/plugins/online-payment/manifest.json` | T | Version 1.15.0, SDK `^2.75.0`, changelog line (« Demande le SDK 2.75.0 ») |
| `server/src/plugins/online-payment/reconciliation/` | `server/src/plugins/online-payment/reconciliation/dates.js` | T | Paris month bounds, ISO with the Paris offset (DST-correct), Paris month of an instant |

**Notes:**
- No schema change, no migration.
- No new dependency.
- The journal is read through the core accounting output the accounting export already uses (`sdk.coreModule`),
  never re-implemented. Its model and account plan belong to the `accounting-export` plugin, which an `online-payment`
  package cannot require: the plugin hands the month's role lines over `ctx.accountingJournal` (SDK 2.75.0). While
  `accounting-export` is off, every `breakdown` is `[]`.
- **Implementation choices the rules left open** (2026-12-10):
  - the breakdown matches an entry for the ledger rows `deposit`, `balance`, `complement`, `endOfStayComplement`,
    `installment-N`, and for a sale's document entry; any other row (`group`, `settlement-N`, `basket-N`, mid-stay
    notes…) and any ambiguous match (several entries) answers `[]`. The entry is looked up in the month of the
    receipt's `paidDate` (a sale: the sale's day);
  - the commission label reads `Commission <platform name as stored>`;
  - a sale's `object` is its active paid lines' labels joined by ` + `, else `Prestation sur place, DD/MM`; a sale
    paid on a booking (`resource_bookings` without a document) reads `<resource> du DD/MM/YYYY` and its `ledgerKey`
    is `standalone-resource-booking-<id>`;
  - `invoice.date` falls back to the sale's day when an old invoice has no issue date;
  - `paidLater` is empty while the reconciliation has no start date, and counts only what is on or after it. A card
    payment Mollie acquired is credited as soon as a line carries each of its tranches (the credit is net of fees);
    its reserve tranche, held 90 days, is therefore listed « pas encore encaissé » until its credit is read;
  - the cash and caisse-interne tenders are left out of what a sale brought to the bank (card, cheque, transfer count).

### 4.2 Client side (`client/src/`)

None. No page and no setting (the tool's spec, « Ce qu'on ne fait pas »).

**Component reuse declaration:** not applicable, there is no UI.

### 4.3 API contract

`GET /connector/accounting/v1/receipts?month=YYYY-MM` — see §3.A. The 200 body is `server/src/tests/fixtures/accounting-receipts-contract-v1.json`, copied
verbatim into `server/src/tests/fixtures/accounting-receipts-contract-v1.json`.

### 4.4 Deployment

- `README.md` (deployment / secrets section): the two variables, what they open, how to generate them
  (`openssl rand -hex 32`), and where to put them (`~/guestflow/data/.env.local`, then restart).
- `server/.env.example`: created, listing `ACCOUNTING_API_KEY=` and `ACCOUNTING_SIGNING_SECRET=` with no values.

## 5. Data model

No change. Tables read: `bank_transactions`, `bank_reconciliation_lines`, `bank_reconciliation_sale_payments`,
`bank_transactions_outside`, `payment_links`, `mollie_payment_splits`, `standalone_sales`, `standalone_sale_payments`,
`resource_bookings` (invoice), `reservations`, `clients`, `properties`, `app_settings`.

## 6. UI / UX

None.

## 7. Test plan

Server unit tests in `server/src/tests/accounting-receipts-connector.unit.test.js` (one file for this subject):

- **Frozen vectors:** the two signatures of rule 9.
  (44 tests in the file in all, listed below.)
- **Authentication:**
  - a valid signature passes;
  - a stale timestamp, a missing key, a wrong key, a wrong signature, and an altered query are refused (`401`);
  - each secret missing in turn refuses everything (`401`).
  - The gate-access vectors still pass after the extraction.
- **Month validation:** `2026-13`, `26-11`, a missing `month`, or next month → `400`. An unauthenticated bad
  month → `401`.
- **Paris month bounds:** a credit at 01/12 06:00 UTC is in December; a payment at 30/11 23:30 Paris (22:30 UTC)
  is in November.
- **Credits:**
  - a card batch with two payments (a stay receipt + a sale payment) → two allocations, `reconciled`;
  - a grouped platform credit with commission → breakdown lodging + tax + negative commission, summing to the
    allocation;
  - a partial credit;
  - an `outside` credit;
  - an `unmatched` credit;
  - a Mollie tranche → `breakdown: []`.
- **paidLater:** the Kieffer case (sale of November credited 01/12) and a sale not credited yet (`null` fields).
- **Contract shape:** the builder's output on a fixture has exactly the keys of `contrat-v1.json` at every level.
  The invariants of rule 17 and the breakdown sum hold.
- **Read-only:** a full call on a seeded database leaves every table and `app_settings` byte-identical, and makes
  no outbound HTTP call.
- **Route:** the plugin off → `404`; an unowned `/connector/x` → JSON 404.

Manual check: a signed `curl` against the dev server on a prod copy for November 2026 (Kieffer in `paidLater`).

## 8. Out of scope

- Any write to GuestFlow or Qonto triggered by the call.
- The Qonto terminal payment id (`PGMJ…`): no Qonto API exposes it.
- Prorating a breakdown.
- The Kieffer sale's month in the accounting journal (its own spec, 2026-12-10).
- The gap between stay invoices and GuestFlow amounts.
- Any UI or setting. ADN-Dev and ADN-Group.

## 9. Open questions

Resolved on 2026-12-10:
- **paidLater anchor:** the sale's date (invoice date, or recorded payment day), not the stay's dates.
- **Breakdown:** only when exact to the cent, otherwise `[]`. Never prorated.
- **`paymentId` on site:** `null`. Reading Qonto's PDF was rejected as fragile.
- **`ledgerKey`:** the contract's form (`standalone-<id>`, the bare ledger key).

## 10. Implementation progress

- [x] Signed-connector guard extracted, gate-access unchanged
- [x] SDK `/connector/` public prefix + JSON 404
- [x] Reader + builder + breakdown
- [x] Route mounted, plugin and SDK bumped
- [x] Tests (§7): 44 in `accounting-receipts-connector.unit.test.js`, plus the existing gate-access and SDK floor suites unchanged
- [x] README + `server/.env.example`
- [x] Changelog fragment
