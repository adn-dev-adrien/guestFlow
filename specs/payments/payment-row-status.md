# One row per payment, its colour is its status

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/payment-row-status` |
| **Created** | 2026-12-28 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

Amends: `specs/payments/reservation-payment-ledger.md` (row states), `specs/resources/outside-booking-fiche-page.md` rules 30 and 36,
`specs/accounting/qonto-bank-reconciliation.md` rules 25–27 and 33. Summary for decision: `docs/specs/payment-row-status.html`.

---

## 1. Context

The « Paiements » block of a fiche tells the same money twice, and in green both times.

- **Session fiche (nordic bath, any hourly resource).** `buildVisitLedger` returns `rows` (one per bucket: « Séance »,
  « Complément d'arrivée », « Complément de fin de séance ») **and** `payments` (one « Paiement du 26/12 » per money
  movement, with « Modifier » and the « À rapprocher / Rapproché » badge). `ResourceBookingMoney` draws them one under the
  other. A 50 € session paid by card reads « Séance 50 € Perçu » then « Paiement du 26/12 50 € Perçu le 26/12 · CB » —
  two green lines for one payment, and the bank state sits in a small badge under the second one.
- **Stay fiche.** `reservationLedger` already gives one row per due (acompte, solde, échéance n/N, complément, caution),
  but a row turns green « Perçu » the moment it is marked, whether the money reached the account or not. Whether it did
  is told again, line by line, by the « Rapprochement bancaire » card under the ledger (online-payment plugin,
  `ReservationReconciliationCard`) — a second list of the same échéances.

The operator who opens a fiche to check « is this paid? » has to read two lists and match them by amount.

## 2. Goal

One line per payment. Its colour says where the money is: still to collect, late, collected but not yet seen on the
bank account, or done.

## 3. Functional rules

### One line per payment

1. A fiche's « Paiements » block lists each due once (stay: acompte, solde, échéance n/N, compléments, notes en séjour,
   caution, remboursements; session: « Séance » and its compléments). The money received for a due is told **on that
   due's row** — its date, its tenders, its bank state, « Modifier » — never as a row of its own.
2. Session fiche: the separate payment rows (`ledger.payments`) disappear. Each payment is drawn on the bucket row it
   settled, in the order SETTLEMENT already files it (sale order). One payment that settles a bucket exactly → that
   bucket's row carries it (the common case: « Encaisser » is pressed on a bucket row). What a payment received beyond the
   shares it filed on the buckets (a bucket lowered after it was paid) is a « Trop-perçu » row (warning, « À rembourser »,
   the payment's source and day in its detail): the rows always add up to what was received.
3. A payment that settles **several buckets at once** (« Encaisser » on a complement while the Séance was still owed)
   → the buckets it fully settled merge into **one row**, labelled with the buckets joined by « + »
   (« Séance + complément d'arrivée », amount = the payment). _(Q1, resolved.)_
4. A bucket paid **in several payments**, or **in part** → one row per payment received for it (label = the bucket,
   amount = the share that payment brought), then one row « <bucket> — reste » with the amount still owed and
   « Encaisser ». A due is never shown twice at the same amount.
5. The « Montant ajusté » pencil stays on the bucket's row (rule 37 of the outside-booking spec) while the bucket is one
   row; on a split or merged row the amount is frozen (« Montant figé : réparti sur plusieurs paiements »), the pencil
   coming back once a single row holds the bucket again.

### The colour is the status

6. Each row has one status, from this ladder, decided on the server; the badge colour follows it, the badge words say it:

   | Status | Tone | Badge words (examples) |
   |---|---|---|
   | nothing to collect | neutral | « Rien à percevoir », « Après réception » |
   | to collect | warning | « À percevoir jusqu'au 03/01 », « À payer à l'arrivée » |
   | late | error | « En retard depuis le 20/12 » |
   | collected, money not yet on the account | info | « Perçu le 26/12 · CB — attendu en banque » |
   | done | success | « Rapproché le 27/12 · CB », « Perçu le 26/12 · espèces » |
   | bank gap | error | « Perçu le 20/12 · rien sur le compte », « Écart de montant : 2,40 € » |

7. **« Attendu en banque »** applies to a payment whose money must reach the account: card, transfer, payment link,
   platform payout, a cheque with a planned bank date (from that date). It turns **green** when the bank reconciliation
   covers it (confirmed card batch, matched transfer or credit, matched cheque line — the same proofs as
   `salePaymentReconciliation` and the reconciliation's `reconciled` state).
8. A payment that never reaches the bank (cash, chèque-vacances, gift voucher, prepaid instrument, a cheque without a
   planned date) is **green as soon as it is collected**: there is nothing to wait for. _(Q3, resolved.)_
9. When the bank reconciliation is off (Qonto not connected, plugin removed, reservation before
   `reconciliationStartDate`), nothing can be waited for: a collected payment is green, as today. On a session the plugin
   answers through `ledgerBankStates`' `watches(dayIso)` (live, connected, day from the start date); a payment of a day it
   does not watch has no badge.
10. A row collected in several tenders takes the **least advanced** state of its tenders (one card share not yet seen →
    the row stays « attendu en banque »); the detail lists each tender with its own state.
11. A bank gap the reconciliation reports on a due (`amount_gap`, `recorded_not_received`, `late`, `date_gap`) colours
    that due's row (error, or warning for `date_gap`) with the reconciliation's own words.
12. The closing line is unchanged in its maths (« Reste à percevoir » / « Tout est perçu »). When everything is collected
    but some of it is still awaited by the bank, it reads « Tout est perçu · 50,00 € attendu en banque » (info).

### The reconciliation card of a stay

13. Under a stay's ledger, the « Rapprochement bancaire » card no longer repeats the échéances: it shows **only what asks
    for an action** — a proposal to confirm or set aside, a gap to resolve, a credit to link, a penalty to declare — with
    the same buttons as today. When nothing asks for an action, the card is not drawn — except while a collected due is
    still awaited by the bank, or the last read failed: the card then holds only its footer (« Un virement manque… » /
    « Rattacher des virements ») and the read error. « Défaire » of a reconciled line is not on the fiche (it stays on the
    « Rapprochement bancaire » page). _(Q2, resolved.)_
14. The home's « Échéances » and the « Rapprochement bancaire » page are unchanged.

### The source is always named

15. Every collected row names **where the money came from**, in the badge and in the detail, never « Perçu » alone: each
    tender by its own label — « CB », « Espèces », « Virement », « Chèque n° 1234 », « Chèques-vacances », « Autre », a
    prepaid instrument by its label and reference (« Bon cadeau BC-2412 », as `paymentTenders.lineLabel` gives it), « lien de
    paiement », the platform's name for a payout. A payment in several tenders joins them in the badge (« CB + Bon cadeau
    BC-2412 ») and lists each with its amount in the detail. A row merged over several buckets (rule 3) names the same sources.
    A stay's paid row with no tender recorded says « · moyen non saisi », as a session does.

### Accounting is untouched

16. This is a display change only. No table, no stored figure, no allocation, no tender, no reconciliation link changes.
    On a ledger row only `tone`, `stateLabel`, the new `bank` and (session) the grouping of rows change; `key`, `state`,
    `amount`, `amountCents`, `paidCents`, `remainingCents` and the tenders keep their values.
17. The stay's bank states are added by `decorateLedger` (`server/src/domains/payments/utils/pluginLedgerTranches.js`), which
    runs only on the stored fiche's read (`reservationsSupport`), like the bank tranches and the invoices. `buildReservationLedger`
    itself is unchanged, so every reader of it — finance and its CSV/FEC exports, the sales journal, the receipts and sales
    connectors, the reconciliation's expected receipts (`expectedReceipts.js`), refunds, devis, platform statements — sees the
    same rows as before.
18. No server reader depends on `tone` or `stateLabel` (checked 2026-12-28: none in `domains/finance`, `domains/payments`,
    `plugins/online-payment/reconciliation`, `plugins/stay-invoices`). The session's `ledger.payments` is read by the client
    only (`ResourceBookingMoney.jsx`); the session's invoicing (`plugins/hourly-resources/invoicing.js`) reads the sale's
    payments, not the ledger.

## 4. Architecture

### Server

- `server/src/plugins/hourly-resources/visitLedger.js` — `buildVisitLedger` returns `rows` only: the bucket rows carry
  their payments (rules 2–5), each payment's tenders, « Modifier » (`action.kind: 'modify'`, settlement id) and bank state;
  `payments` is removed from the shape. Needs, per payment, how much it brought to each bucket.
- `server/src/plugins/hourly-resources/visitBuckets.js` — exposes the per-payment allocation SETTLEMENT already computes
  for `bucket.paidCents` (`payments: [{ paymentId, cents }]` on each bucket).
- `server/src/plugins/hourly-resources/ficheModel.js` — passes the badges of `salePaymentReconciliation` as today; no new read.
- `server/src/domains/reservations/utils/reservationLedger.js` — **unchanged** (rule 17).
- `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/registry.js` — a `ctx.ledgerBankStates(provider, { watches })` contribution, declared like
  `ctx.ledgerBankTranches`: `provider({ reservationId }) → { rows: { [ledgerKey]: { state: 'awaited' | 'done' | 'gap', label, tone? } } }`.
- `server/src/domains/payments/utils/pluginLedgerTranches.js` — `decorateLedger` also asks the live plugins' `ledgerBankStates`
  and sets each paid row's `bank`, `tone` and `stateLabel` (rules 6–12), turns « plusieurs moyens » into the tenders' names (rule 15) and rewrites the closing line (rule 12); a provider that throws leaves the row as it was.
- `server/src/plugins/online-payment/reconciliation/controller.js`, `server/src/plugins/online-payment/reconciliation/receiptStates.js` — `ledgerBankStates(reservationId)`: the bank state of each
  collected `ledgerKey` from the reservation's receipts (their `state`, already computed by `compute()`, mapped by `bankStateOf`);
  `buildFicheBlock` keeps only the lines that ask for an action — a proposal, a gap, a penalty to declare — and no block otherwise (rule 13); `allReconciled` is gone.
- `server/src/plugins/online-payment/reconciliation/ledgerBankStates.js` — maps each receipt back to the ledger row it paid (a Mollie link by its immediate tranche, a settlement by `settlementLedgerRow`), keeps the least advanced state per row (gap, awaited, done), and memoizes one `compute()` for the two readers of a fiche (this tick, while the fiche's own data has not moved).
- `server/src/plugins/online-payment/reconciliation/index.js` — declares `ctx.ledgerBankStates` with `{ watches }` (`controller.watchesDay`).
- `server/src/domains/payments/utils/salePaymentReconciliation.js` — its `À rapprocher` / `Rapproché` feed rule 7 on a session; with no bank reconciliation table, or for a day no live plugin watches (`bankWatchesDay`, in `server/src/domains/payments/utils/pluginLedgerTranches.js`), nothing is awaited (rule 9): `badgesOf` answers `null`.
- `server/src/plugins/hourly-resources/ficheModel.js` — also hands `buildVisitLedger` the sale's allocations (`standaloneSale.paidByOf`) to compute each payment's share per bucket.

### Client

- `client/src/components/LedgerList.jsx` — tones `pending` → `StatusBadge` status `info` and `gap` → `error` (`TONE_TO_STATUS`); a `pending` closing line in the info colour.
- `client/src/components/fiche/PaymentLedger.jsx` — the payment's tenders and « Modifier » under a due row (it already
  draws `row.split.settlements`); a row's `modify` action opens the form of its settlement; the detail's `reconciliation` badge stays only for a platform payout's statement gap (`reservationLedger`), a session or a stay no longer sends one (the status is the row's).
- `client/src/plugins/hourly-resources/ResourceBookingMoney.jsx` — draws `ledger.rows` only (no `paymentRows` concat).
- `client/src/plugins/online-payment/ReservationReconciliationCard.jsx` — draws only the action lines; nothing otherwise (the « Tout est rapproché » fold is gone).

### API

- `GET` of a session fiche: `ledger.payments` removed, `ledger.rows[i]` gains `paymentId`, `paidDate`, `split.settlements` (as a stay row) and `bank`; a merged row's key is its buckets' keys joined by `+`, a part row's `<bucket>:payment-<id>`, the reste row keeps the bucket's key. The closing `remaining` may carry the tone `pending`.
- `GET` of a reservation's finance: a paid row named by a plugin gains `bank`, its `tone` may be `pending` / `gap`; `closing` may read « Tout est perçu · … attendu en banque »; `pluginBlocks['online-payment']` is `null` unless a line asks for an action, a collected due is awaited or the read failed; it holds the action lines only (`lines` may be empty, `canLink: true`, `reservationId`), no `allReconciled`.

## 5. Data model

No change: every state is read from the existing payment, tender and reconciliation tables.

## 6. UI / UX

Interactive summary: `docs/specs/payment-row-status.html` (desktop and mobile; status ladder, single payment, payment in
three installments, session with a complement, payment over two buckets, reconciliation off).

- Same `LedgerList` row (label · amount · badge · one action); only the badge tone and words change. No new component.
- Mobile (< 600 px container): unchanged two-line row; the tenders and « Modifier » fold under « Détail » as today.

## 7. Test plan

- Server unit (7) — `server/src/plugins/hourly-resources/tests/visitLedger.paymentOnRow.unit.test.js`: one payment = one row; payment over two buckets
  merged; bucket in two payments + reste; partial payment; awaited / done / cash tones; closing line words; sources named (rule 15); cancelled sale.
  The existing `outside-booking-fiche-page.*` and `cheque-planned-bank-date.visit` suites read `ledger.rows` instead of `ledger.payments`.
- Server unit (6) — `server/src/tests/reservationLedger.bankState.unit.test.js`: no provider = same rows (only « plusieurs moyens » named); the decorator's `awaited`,
  `done`, `gap` and `warning`; a row not named stays green; closing line; only `tone` / `stateLabel` / `bank` move; a throwing provider.
- Server unit (5 + 6 + 4) — `server/src/plugins/online-payment/tests/ledger-bank-states.unit.test.js`: `ledgerBankStates` (awaited, then done with the credit's day; off = null), `bankStateOf` gaps, `buildFicheBlock` keeps only action lines;
  `ledger-bank-states.settlements.unit.test.js`: card + gift voucher, dated cheque, transfer + cash, Mollie link (immediate tranche, reserve ignored), footer-only block, memo; `sale-payment-badge.watches.unit.test.js`: live, plugin off or removed, Qonto disconnected, before the start date.
  `visitLedger.paymentOnRow` also covers « Trop-perçu » (rule 2); `reservationLedger.bankState` « moyen non saisi » (rule 15).
- Accounting (rules 16–18): the decorator test proves the rows' figures are the ledger's own; `buildReservationLedger` is not edited, and the finance, journal, receipts, sales-connector, reconciliation and stay-invoices suites pass unchanged.
- Client (2 + 2) — `client/src/components/__tests__/LedgerList.pendingTone.test.jsx`; `OutsideBookingPage.buckets-ledger` (a paid bucket is one row, no « Paiement du … » row); `ReservationReconciliationCard` (no fold, no block, a footer-only block with the read error).
- E2E — `reconciliation-link-any-fiche.spec.js` expects no block once the immediate share is reconciled, and the tranches on the ledger; manual: the session fiche shows one line for a card payment; a stay paid by transfer turns from blue to green once
  reconciled; mobile check at 390 px.

## 8. Out of scope

- The « Rapprochement bancaire » page and the home's « Échéances ».
- Gift voucher and shop sale screens (they have no due/payment double list).
- Any change to how a payment is recorded, allocated or reconciled.

## 9. Open questions

None.

### Decided at implementation (2026-12-28)

- A done row's words are « Rapproché · <source> » on a session (the bank day is not on the sale's payment); a stay's reads « Rapproché le 27/12 · <source> » (the credit's day).
- The row's `modify` action (a dead button until now) opens the form of the settlement it carries.
- A payment no bucket claims (a cancelled sale's, or filed on no line) keeps a « Paiement du … » row of its own so no money disappears from the ledger.
- The bank reconciliation off means no `bank_reconciliation_lines` table (rule 9); a plugin installed but not connected is read by the stay's provider (`null` while there is no start date).
- « Défaire » of a reconciled line is not kept on the fiche (card = actions only); it stays on the « Rapprochement bancaire » page.
- The reserve (`#retenue`) of a Mollie payment never keeps its row blue, nor triggers the card's footer; it keeps its own `bankTranches` lines.
- A cheque with no planned bank date and a number: the stay's row still says « Chèque » (its ledger words are not edited, rule 17).

### Resolved (2026-12-28, Adrien)

- Q1 — payment over several buckets → one merged row (rule 3).
- Q2 — stay reconciliation card → only what asks for an action (rule 13).
- Q3 — cash, chèques-vacances, gift vouchers → green as soon as collected (rule 8), the source always named (rule 15).
- Q4 — awaited state words → « attendu en banque ».
