# One row per payment, its colour is its status

| Field | Value |
|---|---|
| **Status** | Approved |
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
   bucket's row carries it (the common case: « Encaisser » is pressed on a bucket row).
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
   `reconciliationStartDate`), nothing can be waited for: a collected payment is green, as today.
10. A row collected in several tenders takes the **least advanced** state of its tenders (one card share not yet seen →
    the row stays « attendu en banque »); the detail lists each tender with its own state.
11. A bank gap the reconciliation reports on a due (`amount_gap`, `recorded_not_received`, `late`, `date_gap`) colours
    that due's row (error, or warning for `date_gap`) with the reconciliation's own words.
12. The closing line is unchanged in its maths (« Reste à percevoir » / « Tout est perçu »). When everything is collected
    but some of it is still awaited by the bank, it reads « Tout est perçu · 50,00 € attendu en banque » (info).

### The reconciliation card of a stay

13. Under a stay's ledger, the « Rapprochement bancaire » card no longer repeats the échéances: it shows **only what asks
    for an action** — a proposal to confirm or set aside, a gap to resolve, a credit to link, a penalty to declare — with
    the same buttons as today. When nothing asks for an action, the card is not drawn. _(Q2, resolved.)_
14. The home's « Échéances » and the « Rapprochement bancaire » page are unchanged.

### The source is always named

15. Every collected row names **where the money came from**, in the badge and in the detail, never « Perçu » alone: each
    tender by its own label — « CB », « Espèces », « Virement », « Chèque n° 1234 », « Chèques-vacances », « Autre », a
    prepaid instrument by its label and reference (« Bon cadeau BC-2412 », as `paymentTenders.lineLabel` gives it), « lien de
    paiement », the platform's name for a payout. A payment in several tenders joins them in the badge (« CB + Bon cadeau
    BC-2412 ») and lists each with its amount in the detail. A row merged over several buckets (rule 3) names the same sources.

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
- `server/src/domains/reservations/utils/reservationLedger.js` — a paid row carries `bank: { state: 'none' | 'awaited' | 'done' | 'gap', label }`
  and its tone from the ladder (rule 6); default `none` (green), so a stay with no reconciliation is unchanged.
- `server/src/plugins/sdk/createContext.js` — a `ctx.ledgerBankStates(provider)` contribution, declared like
  `ctx.ledgerBankTranches`: `provider({ reservationId }) → { rows: { [ledgerKey]: { state: 'awaited' | 'done' | 'gap', label } } }`.
- `server/src/domains/payments/utils/pluginLedgerTranches.js` — `decorateLedger` also asks the live plugins' `ledgerBankStates`
  and sets each paid row's `bank`, `tone` and `stateLabel` (rules 6–12); a provider that throws leaves the row as it was.
- `server/src/plugins/online-payment/reconciliation/controller.js` — `ledgerBankStates(reservationId)`: the bank state of each
  `ledgerKey` from the reservation's receipts (their `state`, already computed by `compute()`);
  `buildFicheBlock` keeps only the lines that ask for an action (rule 13).
- `server/src/plugins/online-payment/reconciliation/index.js` — declares `ctx.ledgerBankStates`.
- `server/src/domains/payments/utils/salePaymentReconciliation.js` — unchanged (its `À rapprocher` / `Rapproché` feed rule 7 on a session).

### Client

- `client/src/components/LedgerList.jsx` — tone `pending` → `StatusBadge` status `info` (`TONE_TO_STATUS`).
- `client/src/components/fiche/PaymentLedger.jsx` — the payment's tenders and « Modifier » under a due row (it already
  draws `row.split.settlements`); the separate reconciliation badge in the detail goes (the status is the row's).
- `client/src/plugins/hourly-resources/ResourceBookingMoney.jsx` — draws `ledger.rows` only (no `paymentRows` concat).
- `client/src/plugins/online-payment/ReservationReconciliationCard.jsx` — draws only the action lines; nothing otherwise.

### API

- `GET` of a session fiche: `ledger.payments` removed, `ledger.rows[i]` gains `split.settlements` (as a stay row) and `bank`.
- `GET` of a reservation's finance: `ledger.rows[i].bank` added; `pluginBlocks['online-payment'].lines` reduced to action lines.

## 5. Data model

No change: every state is read from the existing payment, tender and reconciliation tables.

## 6. UI / UX

Interactive summary: `docs/specs/payment-row-status.html` (desktop and mobile; status ladder, single payment, payment in
three installments, session with a complement, payment over two buckets, reconciliation off).

- Same `LedgerList` row (label · amount · badge · one action); only the badge tone and words change. No new component.
- Mobile (< 600 px container): unchanged two-line row; the tenders and « Modifier » fold under « Détail » as today.

## 7. Test plan

- Server unit — `server/src/tests/visitLedger.paymentOnRow.unit.test.js`: one payment = one row; payment over two buckets
  merged; bucket in two payments + reste; partial payment; cancelled sale.
- Server unit — `server/src/tests/reservationLedger.bankState.unit.test.js`: default `none`; the decorator's `awaited`,
  `done`, `gap` per tender; cash green; mixed tenders take the least advanced state; closing line words.
- Server unit — online-payment `ledgerBankStates` + `buildFicheBlock` keeps only action lines.
- Server unit — sources (rule 15): gift voucher with its reference, chèques-vacances, cheque number, payment link, mixed tenders.
- Accounting (rules 16–18): `buildReservationLedger` output and the session's stored payments are byte-identical before and after;
  the existing finance export, sales journal, receipts and sales connector, reconciliation and stay-invoices suites pass unchanged.
- Client — `__tests__/LedgerList.pendingTone.test.jsx`, `ResourceBookingMoney` draws no payment row.
- E2E — the session fiche shows one line for a card payment; manual: a stay paid by transfer turns from blue to green once
  reconciled; mobile check at 390 px.

## 8. Out of scope

- The « Rapprochement bancaire » page and the home's « Échéances ».
- Gift voucher and shop sale screens (they have no due/payment double list).
- Any change to how a payment is recorded, allocated or reconciled.

## 9. Open questions

None.

### Resolved (2026-12-28, Adrien)

- Q1 — payment over several buckets → one merged row (rule 3).
- Q2 — stay reconciliation card → only what asks for an action (rule 13).
- Q3 — cash, chèques-vacances, gift vouchers → green as soon as collected (rule 8), the source always named (rule 15).
- Q4 — awaited state words → « attendu en banque ».
