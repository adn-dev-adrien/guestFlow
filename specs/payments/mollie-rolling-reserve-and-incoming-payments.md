# Mollie rolling reserve, incoming payments and their reconciliation

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-online-payment`: rules 1-20, 28-34 |
| **Branch** | `feature/mollie-rolling-reserve` |
| **Created** | 2026-11-16 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary page** | `docs/specs/2026-11-16-mollie-rolling-reserve.html` |
| **Extends** | [qonto-bank-reconciliation.md](https://github.com/adn-dev-adrien/guestflow-plugin-online-payment/blob/main/specs/accounting/qonto-bank-reconciliation.md) (rule 15 replaced), [reconciliation-assisted-matching.md](../accounting/reconciliation-assisted-matching.md), [reservation-payment-ledger.md](reservation-payment-ledger.md), [direct-installments.md](direct-installments.md), [finance-dashboard-redesign.md](../accounting/finance-dashboard-redesign.md), [accountant-accounting-export.md](../accounting/accountant-accounting-export.md) |

> **Reviewed 2026-11-26 (rule-by-rule money audit).** Rule 17 corrected: a network-level failure ends the pass without a 24 h cooldown (test `mollie-final-connection-and-rotation`).

---

## 1. Context

A guest who pays by card pays either through a Qonto payment link or with the Qonto app (an invoice paid by
card, **Tap to Pay** on site); both are acquired by **Mollie** (confirmed by Adrien 2026-11-16). Mollie applies a **rolling reserve** to this merchant: it keeps **20 % of each payment for
90 days** and pays it out afterwards. One card payment therefore reaches the Qonto account in **two
credits, three months apart**.

Measured on the real Qonto export of 2026-10-23 (the only Mollie credits of the account so far):

| Bank date | Counterparty | Reference | Amount | Reading |
|---|---|---|---|---|
| 2025-12-23 | `Stichting Mollie Payments` | `REF T19274230.2512.01` | 157,44 € | 80 % of 196,80 € |
| 2026-03-23 | `Stichting Mollie Payments` | `REF T19274230.2603.01` | 39,36 € | 20 % of 196,80 €, **90 days later to the day** |
| 2026-11 | `Stichting Mollie Payments` | `REF T19274230.2611.01` | 11,20 € | 80 % of a 14,00 € card payment of Qonto invoice `F-2026-013` of 2026-11-05 (client Gruat) |

The Gruat payment as Mollie shows it: description `F-2026-013` (the Qonto invoice number; Qonto files it
as `2610-F-2026-013-SOLIO.pdf`), id `tr_…`, paid 05/11 17:10, **available balance 09/11 17:10**
(4 days), fees **0,446 € = 1,4 % + 0,25 €**.

Four facts follow, and the current code ignores them:

- **The 80 % share is not net of fees**: 157,44 + 39,36 = 196,80 exactly, and 11,20 = 80 % of 14,00
  exactly although the Gruat payment bore 0,446 € of fees. The 2025 pair belongs to the 1 000 € Mollie
  offered without commission at the start. Where Mollie takes its fees is measured (2026-11-16, Q5): **inside
  the settlement**, as cost lines, and every one so far is cancelled by a « Fee Discount » cost line (the first
  1 000 € processed carry no commission, ~943 € used). The reconciliation's rule 15 assumed a single payout net
  of fees and would never match a real Mollie credit.
- **Mollie's payment description is the Qonto invoice number** when Qonto invoiced the sale: an exact
  key from a Mollie payment to the GuestFlow sale or échéance that holds that invoice number.
- **The reference names a Mollie settlement, not a payment**: `<org>.<yymm>.<nn>`. Mollie documents it
  as « the settlement's bank reference, as found in your Mollie account and on your bank statement »,
  and Mollie explicitly **groups payments** in one settlement (several guests, plus reserves released
  that day, minus refunds and costs). A credit can therefore be any mix of 80 % shares and 20 % releases.
- **The operation type is `Transférer`** (a transfer), not `card_acquirer_payout`: Mollie is recognised
  by its counterparty only.

Consequences today: a payment link marked paid on the fiche (by the webhook) shows a permanent gap in
the reconciliation; nobody sees that 20 % of the money is still at Mollie, nor when it will arrive; the
accountant sees a « Stichting Mollie Payments » credit he cannot attach to any client.

Payments in several instalments (direct-installments.md) and platform payouts share the same need: money
the operator expects on the bank on a known date. They are visible today one fiche at a time only.

The production holds one real paid link since the plugin's reconciliation went live (26/10/2026,
732,40 €): its 80 % should have arrived around 28/10, its 20 % is due around 24/01/2027.

Measured on the live Mollie account with a read-only token (2026-11-16) — the account holds three
payments in all:

| Mollie payment | Amount | `description` | `metadata` | What it is |
|---|---|---|---|---|
| 2025-12-18 | 196,80 € | `F-2025-016` | `{"payment_link_id":"<Qonto link id>"}` | an invoice paid through a Qonto link |
| 2026-10-26 | 732,40 € | the **Qonto payment id** of the link (= `payment_links.providerPaymentId`) | null | a GuestFlow payment link |
| 2026-11-05 | 14,00 € | `F-2026-013` (Qonto invoice number) | null | a Qonto invoice paid by card (Gruat) |

Every payment carries its `settlementId` (each of the three is in a different settlement) and a
`settlementAmount` **equal to its gross**: Mollie never nets a fee per payment. The settlement, balance
and invoice endpoints answer 403 « only available with an access token not restricted to a specific
profile »: a profile-restricted token reads payments only.

**Measured on the live account with an organisation-level token, 2026-11-16** (settlements, balance transactions,
Qonto bank dates), which settled the assumptions above:

| Settlement (`stl_…`) | Reference (Mollie) | Settled | Amount | Periods (revenue / costs) |
|---|---|---|---|---|
| 1 | `19274230.2611.01` | 2026-11-10 | 11,20 € | card 14,00 · « Rolling Reserve Reservation » −2,80 · card cost 0,446 · « Fee Discount » −0,446 · « Rounding differences » 0 |
| 2 | `19274230.2610.01` | 2026-10-29 | 585,92 € | card 732,40 · reservation −146,48 · card cost 11,236 (1,5 % + 0,25 €, Visa debit) · « Fee Discount » −11,236 |
| 3 | `19274230.2603.01` | 2026-03-23 | 39,36 € | « Rolling Reserve Release » +39,36 (period 2025-12), **released alone** in its settlement |
| 4 | `19274230.2512.01` | 2025-12-23 | 157,44 € | card 196,80 · reservation −39,36 · card cost 3,0052 · « Fee Discount » −3,0052 |

- **Reference.** Qonto prints `REF T19274230.2611.01`; Mollie's settlement reference is `19274230.2611.01`: « REF » and
  the leading « T » are stripped before the lookup (both forms are the same settlement).
- **A settlement's amount = Σ revenue − Σ costs.** The reserve lines are told by their **description**
  (`Rolling Reserve Reservation` negative = hold, `Rolling Reserve Release` positive = release); their `method` is null.
  Fees are the settlement's costs: the card cost lines, minus « Fee Discount », plus « Rounding differences ».
- **Balance transactions** (`GET /v2/balances/primary/transactions`) are exact, per payment: a `payment` transaction
  (`resultAmount` = the immediate share, `initialAmount` = the gross, `deductions` = the reserve held plus the fees,
  `context.paymentId`), an `api-payment-rolling-reserve-release` transaction that **carries the payment id** of the reserve
  it frees, and an `outgoing-transfer` carrying `context.settlementId`. The transactions between two outgoing transfers
  are exactly what that settlement — hence that Qonto credit — contains. A `payment` appears when the money becomes
  available (paid 26/10 → 28/10; 05/11 → 09/11; 18/12 → 22/12).
- **Bank dates**: the Qonto credit is the outgoing transfer, the same morning; paid 2025-12-18 → 80 % on 2025-12-23 and the
  20 % on 2026-03-23 (immediate bank date + 90 days, to the day; the release transaction itself was created 2026-03-20).
- `GET /v2/balances/primary`: `transferFrequency` daily, `transferThreshold` 5,00 €, `pendingAmount` 149,28 € (the
  146,48 + 2,80 reserves still held), `availableAmount` 0.

Mollie API facts (docs.mollie.com, read 2026-11-16): `GET /v2/settlements/{id|reference}` (reference
lookup supported), `GET /v2/settlements/{id}/payments` (ids `tr_…`, amount, description, paidAt),
settlement `periods.<year>.<month>.revenue|costs[]` with a `rollingreserve` method (in practice the reserve lines are told by their description, above); balance transactions
with rolling-reserve types whose link to a payment is not documented but **measured** (the release carries `context.paymentId`). These endpoints need an
**advanced access token** (Mollie dashboard → Développeurs → Jetons d'accès, admin only) with scopes
`settlements.read`, `payments.read`, `balances.read`; a plain `live_` API key is not documented to work.

## 2. Goal

The operator sees, on the fiche and in Suivi financier, every sum still to arrive on the bank account —
Mollie's immediate share in transit, Mollie's 20 % held for 90 days, the instalments of a payment plan,
the platform payouts — with its expected date, then its real date and the exact Qonto transaction that
brought it; and the accountant receives entries that explain every Mollie credit.

## 3. Functional rules

### 3.5 Suivi financier — « Versements à venir »
21. The Vue générale gets a tile **« Versements à venir »**: the total still to arrive on the bank, the
    number of clients, and the next date (« 1 842,30 € · 6 clients · prochain le 18/11 »). It ignores the
    period selector (like « En attente de règlement »): it is a state, not a window.
22. Clicking it opens the detail **grouped by client**: one block per client — a header (name, stays,
    total still to arrive, « Ouvrir la fiche ») and one line per sum (date + weekday, nature in words with
    its icon and detail, amount, state), sorted by next date. **Colour carries the state only**: neutral
    « Dans 3 jours / Dans 2 mois », red « En retard de 12 j », green « Reçu le … »; a legend says so. The
    nature is never a colour: words (« Retenue Mollie », « Paiement carte · 80 % », « Échéance 2 sur 4 »,
    « Versement plateforme · Booking ») plus a drawn icon (hourglass, card, calendar, house). Clicking
    the header opens the reservation fiche (a client with several stays: the line names its stay and
    opens that stay). A **sale outside a stay** (rule 1) has no fiche: it groups under its client (the stay client
    of the same name, else a group of its own) or, when it names none, under its label; its line carries
    `saleKey`, never a fiche link. A reserve of such a sale that is late raises the item of rule 13 named by
    the sale.
23. The table holds four kinds, each with its own icon and filter chip: **Retenue Mollie** (20 %, J+90),
    **Mollie en transit** (immediate share not reconciled yet), **Échéance** (an unpaid instalment of a
    direct payment plan, due date), **Versement plateforme** (a platform payout expected, its derived due
    date — paymentDeadlines `buildPlatformPayoutRow`). An item past its window is red « en retard » and
    sorts first.
24. A toggle **« Reçus récemment »** (last 30 days) shows the tranches already arrived, with their real
    bank date and Qonto reference, so the operator can see « when was it paid » after the fact.
25. Without the `online-payment` plugin (or without Qonto), the tile lists instalments and platform
    payouts only; the Mollie kinds are absent, not zero.
26. Every amount, date, state and grouping is computed by the server (`GET /api/finance/incoming`); the
    client filters by kind locally only on the rows it received.
27. « Versements à venir » overlaps « En attente de règlement » for instalments on purpose: the latter is
    what guests owe, the former what the bank will receive. The tile's help text says so.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/version.js` | T | New entries (MINOR, SDK 2.29.0): `ledgerBankTranches(provider)` (rule 18), `incomingPayments(provider)` (rule 23), `journalEntries(provider)` (rule 28). |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/pluginLedgerTranches.js`, `server/src/domains/payments/utils/pluginIncomingPayments.js`, `server/src/domains/payments/utils/pluginJournalEntries.js` | C | The three provider registries read from live plugins; `decorateLedger` adds `bankTranches[]` to the rows and `schedule` to the ledger (rules 18-19). |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | Decorates the stored fiche's ledger only (never the quote preview's). |
| | `server/src/domains/payments/utils/incomingPayments.js` | C | Rules 21–27: gather core kinds (instalments, platform payouts) + plugin providers, group by client, sort, totals. Pure. |
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/financeDashboardModel.js` | T | Tile `incoming` (rule 21) and detail `incoming`. |
| `server/src/domains/finance/routes/` + `server/src/domains/finance/controllers/` | `server/src/domains/finance/routes/finance.js`, `server/src/domains/finance/controllers/financeController.js` | T | `GET /api/finance/incoming?recent=1`. |
| `server/src/plugins/accounting-export/` | `server/src/plugins/accounting-export/accountingExport.js`, `server/src/plugins/accounting-export/accountPlan.js`, `server/src/plugins/accounting-export/settings.js`, `server/src/plugins/accounting-export/controller.js` | T | Rules 28–31: Mollie journal lines from `journalEntries` providers; clearing balance; settings. Version → 1.3.0. |
| `server/src/database.js` | — | — | No core schema change. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `client/src/components/` | `client/src/components/ScheduleLines.jsx` | C | Generic dated-amount lines with a state badge — used by `BankTranches` (rule 18); `InstallmentPlanCard` keeps its own read view. |
| | `client/src/components/TransactionRef.jsx` | C | A bank/provider identifier shortened in the middle + copy button (rule 12). Generic: any external id. |
| `client/src/components/reservation/` | `client/src/components/reservation/BankTranches.jsx` (C), `client/src/components/reservation/FinanceSection.jsx` (T) | | Render `bankTranches[]` under a paid row and the summary line (rules 18-19). |
| `client/src/pages/` | `client/src/pages/FinancePage.jsx` | T | Tile « Versements à venir » + its detail. |
| `client/src/components/finance/` | `client/src/components/finance/IncomingPaymentsTable.jsx` | C | Rules 22-24: grouped table (md+), cards (xs), kind filter chips, recent toggle, row → fiche. Feature-specific. |
| `client/src/plugins/accounting-export/` | `client/src/plugins/accounting-export/MollieJournalCard.jsx` (C), `client/src/plugins/accounting-export/MollieClearingCard.jsx` (C) | | Mollie journal settings with their own « Enregistrer »; clearing balance + unattached credits (rules 30-31). |
| `client/src/services/paymentsApi.js` | — | T | `finance.incoming`, Mollie test, reserve attention. |

### 4.3 API contract

| Method | Endpoint | Response | Notes |
|---|---|---|---|
| GET | `/api/finance/incoming[?recent=1]` | `{ totals: { amount, amountCents, clients, nextDate, nextDateLabel }, kinds: [{ key, label, count }], clients: [{ clientId, name, totalCents, nextDate, nextDateLabel, late, stays: [{ reservationId (null for a sale outside a stay), saleKey (null for a stay), label, startDate, endDate, items: [{ key, kind, label, icon, natureLabel, natureDetail, amountCents, expectedDate, receivedDate, dateLabel, state, stateLabel, tone, refs: { qonto, mollieSettlement, molliePayment } }] }] }] }` | Admin + accounting role (`enforceRoleAccess`: accountant `GET /finance/incoming`). |
| GET | `/api/finance/dashboard` | `tiles.incoming: { amount, clients, nextDate, nextDateLabel }` | Added field; `nextDateLabel` « jeu. 11/02 ». Each `clients[]` group of `/api/finance/incoming` also carries a unique `key`. |
| GET | `/api/payments/reconciliation/reserve-attention` | `{ count, items: [{ reservationId, saleKey, clientName, saleLabel, amountCents, amount, amountLabel, expectedDate, expectedDateLabel, line }] }` | One item per fiche (or sale), oldest expected date first (rule 13); same role access as the other reconciliation GETs (admin). |
| GET | `/api/reservations/:id` (ledger) | rows gain `bankTranches[]`, summary gains `schedule` | Additive. |
| GET | reconciliation payload | `mollie: { configured, profileId, lastRead: { at, settlements, unknownPayments, balances }, lastError, balance: { pendingCents, pendingAmount, availableCents, at } or null, settlements }` | `balance` added (rule 14); the plugin setting `mollieBalance` (JSON) carries the same for the settings card. |
| POST | `/api/payments/reconciliation/discards` | 201 / 404 `UNKNOWN_RESERVATION` | `reservationId` 0 accepted for a sale outside a stay (rule 8). |
| PUT | plugin settings | 400 `{ error }` on rule 3 / 15 refusal | |

## 5. Data model (plugin `online-payment`, migration `reconciliation_v3`)

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

See the other half.

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.

## 10. Implementation progress

### Server (2026-11-16)

- [x] Rules 1-7 — `molliePaymentSplits.js` (split, since-date, refunds, validation), `mollie_payment_splits` filled the first time a paid link is seen: by the `reservation.paid` event, the read job, « Actualiser » and the page that lists the reconciliation — never by the fiche, the quote preview, the dashboard or the journal, which read a provisional split in memory until then (review 2026-11-16, final pass).
- [x] Rules 8-13 — `expectedReceipts.js` (`#immediat` / `#retenue`), `matcher.js` (`classify` Mollie by name, `mollieProposals`, `settlementProposal`), `ficheWriter` untouched (the controller skips the write for a tranche), `qontoReference`, late reserve attention (`mollie-reserve-late`).
- [x] Rules 14-17 — `mollieClient.js`, `mollieSettlements.js`, `mollieConnection.js`, `POST /api/plugins/online-payment/mollie/test`.
- [x] Rules 18-20 — `ctx.ledgerBankTranches` → ledger rows `bankTranches[]` and `ledger.schedule` (`utils/pluginLedgerTranches.js`), the fiche's reconciliation card lists the two receipts.
- [x] Rules 21-27 — `utils/incomingPayments.js`, `models/incomingPaymentsModel.js`, `GET /api/finance/incoming`, `tiles.incoming`, detail `incoming`; `ctx.incomingPayments`.
- [x] Rules 28-31 — `ctx.journalEntries`, `mollieJournal.js`, accounting-export settings, entries, clearing balance and unattached credits in `GET /api/accounting/sales`.
- [x] SDK 2.29.0, `online-payment` 1.8.0, `accounting-export` 1.3.0, `reconciliation_v3`.
- [x] Rule 1, second half (2026-11-16) — `mollie_payment_splits` keyed by `sourceType` (`link | invoice | tender`) + `sourceKey`; `mollieCardSources.js`; setting `mollieCardOnSiteSince` (« CB sur place via Mollie depuis »); `invoice` splits made from the Mollie payment paired by its `description` (Gruat, F-2026-013: 14,00 € → 11,20 € + 2,80 €); `tender` splits for an instalment paid by card without a link, the CB line of a split payment (its cheque / transfer lines stay `settlement-<id>`) and a sale outside a stay without invoice; receipts, matching, ledger `bankTranches`, `incomingPayments` (items carry `sale`), journal and late-reserve attention work for every source; a sale that went through Mollie leaves the day's card batch.
- [x] Client — done (2026-11-16): `BankTranches`, `ScheduleLines`, `TransactionRef`, `IncomingPaymentsTable`, the Mollie cards and the reserve alert (see §4.2).

### Readings that settled what the rules left open

- **Windows (rule 4).** « Window [0, +8] / [−3, +10] » is read as the days after the expected date during which the tranche is still on time: past `expected + 8` (immediate) or `expected + 10` (reserve) without a credit it is `en retard`. A credit is a candidate from the day of the payment (never before it); a reserve from `expected − 3`. By amount alone an immediate share is not matched to a credit past `expected + lateAfterDays`, nor a reserve to a credit before `expected − 3`; the exact composition of rule 10 has no date window (review 2026-11-16).
- **Fees (rule 5).** An immediate tranche is reconciled when its credit is short of it by at most the estimated fees of the whole payment (`1,4 % + 0,25 €` setting `reconciliationAcquiringFee`), never above it; a reserve tranche has no tolerance.
- **Settlement costs and reserve lines (rule 16).** Read from `periods.<year>.<month>.revenue|costs[]`: the `rollingreserve` lines are a release when their gross is positive and a hold when negative; every other costs line is a cost. Where Mollie takes its fees is still Q5: a settlement whose credit is short of its tranches by its `costsCents` is explained by them.
- **« Versement plateforme » (rule 23).** Listed once the guest has left (`endDate <= today`): its due date is the end date plus the platform's payout delay, its amount the solde net of the platform's commission and penalties — the same figures as « En retard ».
- **« Reçus récemment » (rule 24)** — instalments paid by transfer or cheque (a card instalment is a Mollie tranche), platform payouts marked received, Mollie tranches reconciled.
- **Roles (§4.3).** The accountant reads `GET /api/finance/incoming`; the dashboard and its detail endpoints stay admin-only.
- **Invoice-number pairing (rule 16, third key).** A Mollie payment paired by a Qonto invoice number is stored as `invoice:<number>` in `mollie_settlement_payments.splitId` and creates (or corrects) the `invoice` split of that sale: its tranches are real receipts.
- **Sales outside a stay (rule 1, second half).** Their receipts carry reservation id `0` in `bank_reconciliation_lines` (the column is NOT NULL) and `reservation: { id: null, saleKey, saleLabel, hasClient, clientName }` in the payload; they are never written to a fiche. The sale's card amount (`cardCents`) is the estimate until the Mollie payment is read.
- **Tender sources.** An instalment paid by card via a payment link is the link's split, never a second one; a settlement's `internal` card line cannot exist (only cash goes to the caisse interne).

- **Sales outside a stay of the pricing refonte (loop t10, 2026-11-17).** A sale's payment link (rule 32) and a document paid by card on several days (rule 33) — both reached only once the core lists its own standalone documents. Two OLD items of the same pass: the accounting synthesis reads the Mollie entries with the export's own plan (rule 29: « Exporter les versements Mollie reçus » off totals like the CSV; B10-3), and an anonymous sale's Mollie `link` entry reads the sale's label, else « VENTE HORS SÉJOUR » (rule 28; B10-4).

### Tests (server)

94 new tests in 10 files (the 10 of `mollie-card-sources` are rule 1 second half, 3, 13, 16, 23, 28): `mollie-payment-split` (10), `mollie-reconciliation-matching` (16), `mollie-settlements` (8), `mollie-settings-validation` (9), `mollie-ledger-tranches` (6), `mollie-incoming-payments` (5), `mollie-journal-entries` (5) under `server/src/plugins/online-payment/tests/`; `accounting-mollie-journal` (11) under `server/src/plugins/accounting-export/tests/`; `incoming-payments` (14) under `server/src/tests/`. Existing suites adjusted: the route census, the env-name list, the VAT golden (`tiles.incoming`), the dashboard payload pin, the accounting settings key lists, the hardening floor. Full server suite: green. The old acquirer test of rule 15 was removed (replaced by rule 9).

### Corrections after reading the live Mollie account (2026-11-16)

- [x] Reference normalised (`REF T…` ↔ Mollie form), rule 16.
- [x] Exact composition from balance transactions (`mollie_balance_transactions`, `compositionOf` in `mollieSettlements.js`, `compositionProposal` in `matcher.js`): rule 10; the settlement's payments list is the fallback, the amount combination (rule 9) stays without a token.
- [x] Settlement periods: reserve lines by description, signed costs (« Fee Discount »), rule 5 → 0 € of fees; real per-payment fees (`realFees`) replace the estimate in the receipts.
- [x] Reserve hold read from `deductions` and corrected on the split (rule 4); the reserve's expected date stays « immediate bank date + hold ».
- [x] `balance.pendingCents` on the Mollie status and card (rule 14).
- [x] Discard of a sale outside a stay (reservation id 0); the client sends 0 for a null `reservation.id`, hides « Ouvrir la fiche » and the fiche links of a sale (`IncomingPaymentsTable`, `MollieReserveAlert`, `ReconciliationAlert`, `ReconciliationLine`, `ReconciliationPage`).
- Migration `reconciliation_v3` was edited in place while unreleased; `reconciliation_v3b` (review 2026-11-16) makes the final schema reachable from any state, including a development or shadow database that ran a draft.
- Tests: `mollie-balance-composition` (9), `mollie-sale-discard` (2) on the server; 4 new files / 7 tests on the client.
- Reading of 2026-11-17 (loop t11 UI11-2): the reconciliation items carry `expectedWording` (« Attendu » for a sale outside a stay, « La fiche attend » for a stay) and `clientHeading` (empty for a sale without a client, so its label is printed once). Tests: `reconciliation-sale-wording` (1) on the server, `ReconciliationLine.sale-wording` (2) on the client.
- Reading of 2026-11-17 (loop t12 UI12-2): every `alsoCovers` entry also carries `clientHeading`, and the home alert, « couvre aussi » (three places) and the shares dialog labels print it (`coveredLabel` / `shareLabels`), so an anonymous sale shows its label once there too. Tests: `reconciliation-covered-heading` (1) on the server, `ReconciliationShared.covered-heading` (3) on the client.

### Review corrections (2026-11-16, server)

- [x] No « sûr » by amount next to a settlement read from Mollie that does not match (rule 10); ambiguous reserve releases « probable »; the exact composition has no date window and the amount path bounds the immediate share (rules 9, 14); reserve tolerance 0 (rule 15); platform patterns before the Mollie name.
- [x] One failing reference never stops the settlements read; re-read of unknown payments; refunds refreshed; costs rounded once; next page on Mollie's origin only; « Tester » never stores a typed token's profile (rules 16-17).
- [x] Splits: complement on `checkoutComplement`, basket links without a ledger row, estimates that follow the data and leave with it (rules 1-2, 8); `reconciliation_v3b` and the exact bare-key rewrite (§5).
- [x] No write on a reading path: the splits sync on the event, the job, « Actualiser » and the reconciliation page; the fiche reads its own tranches; the quote preview is not decorated; one journal pass per request.
- [x] Journal: fee gap of a credit confirmed short, net of refunds, unknown payments' costs apart, Paris days, short libellé (rule 28).
- [x] « En retard » is one definition everywhere; the recap line tells the tranches apart; labels from the real share; the reserve-attention route and `line`; `tiles.incoming.nextDateLabel`; client group `key`.
- [x] Final pass: the settlement read from the payments list only frees a reserve reachable on the credit's day (rule 10); the clearing per client subtracts fees (rule 28); provisional splits on every read and no journal write (rule 1); `mollieLastError` lists every settlement still cooling down and a network failure stops the pass without a cooldown (rule 17); refund refresh rotates by `refundCheckedAt` (column added to `reconciliation_v3b`, idempotent) and the re-read selection is limited to references a credit names (rules 6, 16); a late reserve with a pending proposal is on the home alert, which draws the server's `line` (rule 13); a day moved across « Retenue appliquée depuis » re-decides the reserve of an estimate (rule 2). `counts.waiting` of the reconciliation payload keeps counting the `waiting` state only (qonto-bank-reconciliation contract, older than this branch).
- Tests: 43 new server tests in 8 files (`mollie-review-*` ×7 under `plugins/online-payment/tests/`, `accounting-mollie-libelle` under `plugins/accounting-export/tests/`); existing suites adjusted for the new behaviour (splits are synced by the fixture's `build`, as the `reservation.paid` event would).
