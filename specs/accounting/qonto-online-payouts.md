# Qonto online payouts — payment links settled by Qonto, not Mollie

**Status:** Implemented (rules 1-16, 4.22.0; rules 17-19, 2026-12-08)
**Date:** 2026-12-08 (rules 8-9 amended 2026-12-24: a grouped credit confirms itself)
**Amends:** `specs/payments/mollie-rolling-reserve-and-incoming-payments.md` (rules 1, 7-8 for links),
`specs/accounting/qonto-bank-reconciliation.md` (credit families), `specs/accounting/online-sale-invoices.md` (rules 12-17, the credit an invoice is joined to;
rule 25, « Ouvrir dans Qonto »), `specs/hosting/security-hardening.md` (the production CSP)

---

## 1. Context

Between 2026-10-26 and 2026-11-30, Qonto stopped routing its payment links through Mollie and started acquiring them itself.
Measured on production on 2026-12-08:

| | Link 19 (paid 2026-10-26) | Links 28 and 30 (paid 2026-11-30, 2026-12-07) |
|---|---|---|
| Who acquires | Mollie | Qonto |
| Bank credit | `income`, « Mollie », 80 % at D+4, then the 20 % reserve 90 days later | `card_acquirer_online_payout`, label « Paiements en ligne », reference `Paiements-En-Ligne-01-12-2026` |
| Amount | net of Mollie's fees, in two tranches | **the whole gross amount** (50,00 € for a 50,00 € link), once |
| Delay | D+4 | the next morning (D+1, ~07:00 Paris) |

GuestFlow still treats every paid link as a Mollie payment:

- `molliePaymentSplits.sync` stored, for links 28 and 30, a split of 40,00 € immediate + 10,00 € reserve at 90 days;
- the matcher classifies the `Paiements-En-Ligne-…` credit as « other »: it knows Mollie credits by name and Qonto's on-site
  terminal batch (`Paiements-En-Personne-…`), nothing else. No proposal is ever made, so nothing is reconciled;
- `saleInvoiceAttachments.creditsOf` only looks for Mollie settlements, so an invoice of a session paid online would never be
  joined to its credit.

Both links are outside-stay bath sessions booked on the website. Their invoices were never issued either: they were paid before
4.20.0 (installed 2026-12-07 20:57 Paris) brought the invoice at payment, and the retry job only retries bookings it tried.
The operator issues those two by hand (decision 2026-12-08); this spec does not catch them up.

Every stay payment link (deposit, balance, complement, installment, basket) paid from now on falls into the same gap.

## 2. Goal

A payment link paid online is expected on the bank as Qonto now pays it, the « Paiements en ligne » credit is proposed against
the links it carries (and confirmed by itself when there is no doubt), and the invoice of a sale paid online is joined to that credit.

## 3. Functional rules

1. **Qonto acquires every link paid on or after 2026-10-27** (Paris day of `paidAt`). The date is a constant of the code
   (`QONTO_ACQUIRING_SINCE`), not a setting: the operator chose « toujours Qonto désormais » on 2026-12-08. A link paid before
   it keeps its Mollie split and its Mollie tranches, unchanged.
2. **No Mollie split for a Qonto-acquired link.** `sync`, `provisionalOfLink` and `hasUnsplitLinks` treat it as a link that
   can have no split. The card payments recorded on site (« CB sur place via Mollie depuis ») are not links: unchanged.
3. **The wrong splits already stored are removed.** At startup, an idempotent migration deletes every `mollie_payment_splits`
   row of `sourceType = 'link'` whose link is Qonto-acquired (rule 1), that carries no `molliePaymentId` and that no
   `bank_reconciliation_lines` row rests on (either tranche key). On production: links 28 and 30. A split with a Mollie payment
   or a bank line is kept and logged once (`[online-payment] split of link <id> kept: …`) — a payment Mollie really carried stays Mollie's.
4. **One expected receipt per Qonto-acquired link: the whole amount, the next day.** The receipt is the existing `channel: 'link'`
   receipt (the shape a link without a split already takes on a fiche), with `expectedDate` = the Paris day after the payment and
   no tranche words. A sale outside a stay (rule 32 of mollie-rolling-reserve) gets the same single receipt, keyed
   `sale:<sale key>:link-<id>` (no `#immediat` / `#retenue` suffix), named « <sale label> (lien <id>) · paiement en ligne ».
   The « Payer l'acompte » link of a devis (`installment-deposit`, no installment id, kept on the devis) is the receipt of
   **installment 1** of the stay it created _(fixed 2026-12-29: it was expected as a transfer, so its credit found no payment)_.
5. **Late after 5 days.** A Qonto-acquired receipt with no bank line 5 days after its expected date is « en retard », like any receipt.
   Once received, its credit landing in the month after the payment (paid on the 30th, credited on the 1st) is no « date à
   corriger »: the payment day is the true one, as for a Mollie tranche.
6. **The « Paiements en ligne » credit.** A credit whose `operationType` is `card_acquirer_online_payout`, or whose reference
   matches `Paiements-En-Ligne-JJ-MM-AAAA`, is Qonto's online batch of that day (the day in the reference, else the Paris day
   of `settledAt`). It is never a platform, never Mollie, never the on-site terminal batch.
7. **What the batch can carry.** The open Qonto-acquired link receipts (stay or sale) paid from 4 days before the batch day to
   the day before it, both included, Paris days.
8. **Proposal.** Among those receipts, to the cent (no fee tolerance: both measured credits are the gross):
   - exactly one receipt equal to the credit → **sûr**;
   - several of that amount → the oldest paid, **probable**;
   - else the smallest combination (at most 6) that makes the credit (the smallest wins; among combinations of the
     same size, the most recently paid receipts are tried first): **sûr** when it is the **only** combination, of any size, of those
     receipts that makes the credit; **probable** when another one exists _(amended 2026-12-24, operator's decision: a 142,00 €
     credit carrying a voucher of 87,00 € and a bath of 55,00 €, the only two payments of the day before, waited for a click)_;
   - nothing makes it → no proposal (the credit stays to attach by hand, as today).
   The reason reads « Paiements en ligne du JJ/MM : <label> » (one) or « Paiements en ligne du JJ/MM : N paiements » (several).
9. **Automatic confirmation** applies unchanged (reconciliation-assisted-matching rules 20-21): a **sûr** proposal of one credit onto
   one receipt of the same amount is confirmed by the server, marked « auto », undoable. **A « sûr » combination (rule 8) is too**
   _(2026-12-24)_: all its payments in one write (all or none), each covered whole and the credit entirely consumed; « Défaire »
   takes the whole group back and it is never confirmed again. It waits for the operator when the proposal of another credit
   carries one of its payments — that other credit, even « sûr » alone, then waits too: the two readings contradict each other.
   No other family confirms a group by itself.
10. **Confirming writes what it writes today**: on a fiche, the échéance is ticked with the credit's date
    (qonto-bank-reconciliation rules 34-39); for a sale outside a stay, the reconciliation line and — for a Qonto link payment (`sale:…:link-<id>`) —
    its second trace in `bank_reconciliation_sale_payments`, written in the same transaction (amended 2026-12-09), so the fiche reads « Rapproché »;
    « Défaire » removes both. One line is enough, whatever its amount — as for a Mollie split link's `#immediat` line.
    A gift voucher order writes no sale payment, so it has no trace and no badge. Migration `reconciliation_v9`
    backfills the lines written before.
11. **The invoice of a sale paid online is joined to its « Paiements en ligne » credit.** For a Qonto-acquired link,
    `creditsOf(paymentLinkId)` is the credit a reconciliation line ties to the link's receipt key (rule 4) — one part, `immediate`.
    The hourly pass (`joinPending`) then joins the PDF exactly as it does for a Mollie credit. A link whose split rule 3 kept
    because Mollie really carried it (`molliePaymentId`) stays on the Mollie path and label. Until the line exists the attachment
    stays `pending`, and it turns `failed` 10 days after payment (online-sale-invoices rule 16, unchanged).
    A link paid **on a quote** keeps the quote's id while the line names the stay the quote became: the credit is looked for on both.
    An **installment's** link is looked for under the installment's number _(2026-12-30: F-2026-031 was never joined)_. Test:
    `server/src/plugins/online-payment/tests/sale-invoice-attachments.stay-keys.unit.test.js`.
12. **Credit label.** The invoice's attachment view names the credit « Paiements en ligne » for a Qonto-acquired link, « Mollie » otherwise.
13. **Waiting is not a warning.** While an online invoice waits for its credit (`pending`, within the 10 days), the line is an
    *info* alert « Facture F-… créée dans Qonto. Elle sera jointe au virement « Paiements en ligne » dès son arrivée. » (« Mollie »
    for a Mollie link). Orange stays for a desk sale waiting for its card batch past its day, red for `failed`, unchanged.

**The invoice actions (reported on production, 2026-12-08)**

14. **« Voir la facture » shows the PDF in production.** The PDF is drawn in an `<iframe>` from an object URL (`blob:`); the
    production CSP had no `frame-src`, so it fell back to `default-src 'self'` and the browser drew an empty frame (development runs
    without CSP, hence never seen). The CSP declares `frame-src 'self' blob:` — nothing wider: no remote origin may be framed.
15. **« Ouvrir dans Qonto » opens the invoice itself.** Measured on F-2026-019: the Qonto web app's address of a client invoice
    is `https://app.qonto.com/organizations/<organization slug>/receivable-invoices/<Qonto invoice id>`. The invoice id is the one
    GuestFlow stores (`qontoInvoiceId`). The organization slug (`solio-6791` on production) is read from Qonto
    (`GET /v2/organization` → `organization.slug`, scope `organization.read` already granted) the first time it is needed,
    then kept in the plugin's settings; reconnecting Qonto to another organization clears it.
16. **No dead link.** When the slug cannot be read (Qonto unreachable, not connected), « Ouvrir dans Qonto » shows
    « Qonto n’a pas pu être ouvert. Réessayez dans un instant. » and opens nothing; it never falls back to a guessed address.

**Joining a file to a Qonto transaction (measured on production, 2026-12-08, after 4.22.0)**

17. **Qonto's transaction UUID is the one an attachment is sent to.** A Qonto transaction has two identifiers: `id`, a UUID,
    and `transaction_id`, the readable `solio-6791-1-transaction-…` that Qonto's search shows. GuestFlow stored only the readable
    one (`bank_transactions.id`) and sent it to `POST /v2/transactions/{id}/attachments`, which answers **404**: the first
    attachment ever tried on production (F-2026-019 onto the « Paiements en ligne » credit of 08/12) failed so. Every credit read
    now also keeps Qonto's `id` (`bank_transactions.qontoId`), and every upload — sale invoices, the day's card batch of a desk sale,
    Mollie statements — is sent to that UUID. `bank_transactions.id` stays the readable id: reconciliation lines rest on it.
18. **A credit read before the UUID was kept** gets it the first time a file must be joined to it: the issuer reads the account's
    credits of that credit's settlement day, finds the one whose `transaction_id` is the stored id, keeps its UUID, then uploads.
    The listing is bounded to that day (`settled_at_from` / `settled_at_to`) and made on the credit's own bank account (the main
    account when none is stored). Not found → the attachment stays `pending` with « Transaction pas encore trouvée chez Qonto :
    réessayez un peu plus tard. » (a credit of a link is tried again by the hourly pass; a chosen transaction by « Réessayer »).
19. **What « Choisir la transaction » accepts.** The operator pastes either identifier: a UUID is sent as is; a readable id is
    resolved by rules 17-18; one GuestFlow has not read yet is looked for among the main account's credits of the last 14 days.
    The invoice block finds the credit (its date) by either identifier, the day's card batch included, which comes back as the UUID.
    **Amended 2026-12-09:** when a stored credit matches, the attachment row and its idempotency key are kept under GuestFlow's
    id of the credit, whichever identifier was pasted — so a pasted UUID, once the credit is reconciled, is never joined a second time
    (test `sale-invoice-attachments.pick-uuid`).
    **Rows written before (loop 2 b3, 2026-12-09):** the one-shot migration `reconciliation_v10` re-keys an attachment row stored under a
    pasted UUID (or Qonto's own reference) to the credit's id (`bank_transactions.id` whose `qontoId` / `qontoReference` is that value), so the
    reconciliation does not join the PDF a second time. Nothing is deleted: a row already under a credit's id, an unknown or ambiguous
    value, or a (invoice, credit) pair that already has its row is left as it was; the counts are logged (test
    `sale-invoice-attachments.legacy-uuid`).
    **Read side (loop 2 round 2, reconciliation-c3, 2026-12-09):** a credit picked by its UUID or reference BEFORE GuestFlow had read it
    is stored under that text and the one-shot migration cannot reach it; every pass (`attachToCredits`, `joinPending`, `attachOne`)
    now looks a credit's row up under its id OR its `qontoId` / `qontoReference` and re-keys it to the id, so the invoice is joined once
    (test `sale-invoice-attachments.legacy-uuid`). The reconnection hints say « Paramètres › Paiements en ligne » (test `qonto-reauth-wording`).

## 4. Architecture

> **Reminder — Fat backend, thin frontend.** Everything below is server-side; the client renders the labels it already receives.

### 4.1 Server side (`server/src/`)

**Created**
- `server/src/plugins/online-payment/reconciliation/qontoAcquiring.js` — `QONTO_ACQUIRING_SINCE`, `isQontoAcquired(link)` (rule 1),
  `onlineBatchDayOf(tx)` (rule 6). Pure, the one place every other module asks.

**Touched**
- `server/src/plugins/online-payment/reconciliation/molliePaymentSplits.js` — `linkSource` returns null for a Qonto-acquired link (rule 2).
- `server/src/plugins/online-payment/reconciliation/schema.js` — the rule-3 cleanup, idempotent, run once per boot.
- `server/src/plugins/online-payment/reconciliation/expectedReceipts.js` — `saleReceipts`: a paid sale link without split yields the single
  `channel: 'link'` receipt (rule 4); `expectedDate` = D+1 for every Qonto-acquired link receipt (stay ones included).
- `server/src/plugins/online-payment/reconciliation/matcher.js` — `classify` returns `{ kind: 'onlineBatch', date }` (rule 6) before the
  « other » fallback; `onlineBatchProposals` (rules 7-8) wired in `buildProposals`.
- `server/src/plugins/online-payment/reconciliation/receiptStates.js` — the 5-day lateness of rule 5, if it differs from the `link` default.
- `server/src/plugins/online-payment/reconciliation/saleInvoiceAttachments.js` — `creditsOf` reads the reconciliation line for a
  Qonto-acquired link (rule 11); `CREDIT_LABEL` per link (rule 12).
- `server/src/plugins/online-payment/invoiceIssuer.js` — `invoiceAppUrl(invoiceId)` builds the rule-15 address, async, the slug read once
  and cached (rule 16 on failure); `QONTO_APP_INVOICES_URL` removed.
- `server/src/plugins/online-payment/settingsStore.js` — the cached organization slug (`qontoOrganizationSlug`), cleared when the Qonto connection changes or ends.
- `server/src/domains/payments/utils/qonto/qontoClient.js` — `getOrganization(accessToken)` (`GET /v2/organization`).
- `server/src/plugins/hourly-resources/controller.js`, `server/src/plugins/hourly-resources/invoicing.js`, `server/src/plugins/gift-vouchers/invoicing.js`,
  `server/src/plugins/gift-vouchers/controllers/adminController.js` — await the now async `invoiceAppUrl` (same route, same payload).
- `server/src/domains/settings/utils/securityConfig.js` — `frameSrc: ["'self'", 'blob:']` (rule 14).
- `server/src/domains/payments/utils/qonto/qontoClient.js` — `listTransactions` also returns `qontoId` (Qonto's `id`, rule 17); `id` stays the readable `transaction_id`.
- `plugins/online-payment/reconciliation/reconciliationModel.js` — `addLine` writes the link trace, `removeLinesOfTransaction` removes it (rule 10); `server/src/plugins/online-payment/reconciliation/schema.js`, `index.js` — migration `reconciliation_v9` (`upV9`) backfills it. `server/src/domains/payments/utils/salePaymentReconciliation.js` is unchanged: it already reads that table (`badgesOf`, `isCovered`).
- `server/src/plugins/online-payment/reconciliation/schema.js`, `server/src/plugins/online-payment/reconciliation/index.js` — migration `reconciliation_v8` (`upV8`): `bank_transactions.qontoId`.
- `server/src/plugins/online-payment/reconciliation/bankTransactionsModel.js` — `upsertMany` writes `qontoId` (never erased by a read without it); `qontoRowOf(id)`, `qontoIdOf(id)`, `setQontoId(id, uuid)`.
- `server/src/plugins/online-payment/invoiceIssuer.js` — `resolveTransactionUuid` (rules 17-19) in `attach` and `attachPdf`; `findCardBatch` returns the UUID; error code `ISSUER_TRANSACTION_UNKNOWN`. The stored credits are injected from `plugins/online-payment/index.js` (`bankTransactions`), so the issuer stays testable with a fake.
- `server/src/plugins/online-payment/reconciliation/saleInvoiceAttachments.js`, `server/src/plugins/online-payment/reconciliation/mollieStatements.js` — `ISSUER_TRANSACTION_UNKNOWN` leaves the row `pending`, the attempt not counted (rule 18). Hourly-resources and gift-vouchers already record any other error as `pending`.
- `server/src/domains/finance/utils/invoiceIssuers.js` — JSDoc: `attach` accepts either identifier.
- `server/src/plugins/online-payment/manifest.json`, `server/src/plugins/hourly-resources/manifest.json`, `server/src/plugins/gift-vouchers/manifest.json` — version bumps (rules 1-16, 4.22.0); rules 17-19 change `online-payment` only (1.14.2); the rule-10 amendment bumps it to 1.14.3.

**Not touched:** the Mollie settlement sync; the sales plugins still never name the provider (they ask `creditsOf` / `attachmentView`).

### 4.2 Client side (`client/src/`)

- `client/src/components/InvoiceAttachmentBlock.jsx` — the rule-13 info line (consumes the existing `creditLabel`). No new component.
Everything else (receipt labels, reasons, credit label, the Qonto address) comes from the server.

### 4.3 API contract

No route added or changed. Payload changes, additive in meaning only:
- a Qonto-acquired link shows one receipt instead of two tranches (`channel: 'link'`, no `mollie` block);
- a transaction slot may carry `kind: 'onlineBatch'`;
- `attachmentView(...).creditLabel` may read « Paiements en ligne »;
- `GET …/invoice/app-url` returns the invoice's own address (rule 15), or a 502 `{ error }` with the rule-16 sentence.

## 5. Data model

Rules 17-19 add one nullable column, `bank_transactions.qontoId TEXT` (migration `reconciliation_v8`, idempotent); no row is changed
or lost, and a credit read before gets its UUID on first use (rule 18). Rule 3 deletes rows of `mollie_payment_splits` (two on production: links 28, 30); nothing else is lost: the split
is derived data, recomputable, and no bank line rests on the rows deleted. CHANGELOG gets a `Migration` fragment.

## 6. UI / UX

No layout change. On a fiche and on the Rapprochement bancaire page, a link paid since 2026-10-27 reads as one line
« Paiement en ligne · attendu le JJ/MM » instead of « versement immédiat » + « retenue Mollie », and the « Paiements en ligne »
credit shows its proposal with the reason of rule 8. Mobile: unchanged (the same rows).

## 7. Test plan

### Server unit tests
`server/src/plugins/online-payment/tests/qonto-online-payouts.unit.test.js`, dates derived from `FAR_YEAR` (no hard-coded dates
except the constant under test), each rule cited:
- rule 1: a link paid the day before the constant keeps its split; one paid on it gets none;
- rule 3: cleanup drops the Qonto split without Mollie payment or bank line, keeps the one with either; idempotent;
- rule 4: a sale link and a stay balance link each yield one full receipt expected D+1;
- rules 4 and 9, the Acompte link of a devis: `server/src/plugins/online-payment/tests/reconciliation-installment-deposit-link.unit.test.js` (3 tests:
  credit confirmed alone onto installment 1, provider payment id in the exports, « Lien de paiement » in the synthesis);
- rule 6: classify on `card_acquirer_online_payout`, on the reference alone, and not on `Paiements-En-Personne-…`;
- rules 7-8: one exact → sûr; two of the same amount → oldest, probable; the only sum → sûr, two possible sums → probable; out of window → none;
- rule 9: a sûr one-to-one proposal is auto-confirmed;
- rules 8-9, grouped credits: `server/src/plugins/online-payment/tests/online-payout-group-auto-confirm.unit.test.js` (6 tests);
- rule 11: after the line exists, `creditsOf` returns the credit and `joinPending` joins the PDF (issuer faked);
- rule 14: the production helmet options carry `frame-src 'self' blob:` and still `object-src 'none'`;
- rules 15-16: the address from a faked `/v2/organization`, the slug fetched once then cached, cleared on reconnection, the refusal when unreachable.
Rules 17-19: `server/src/plugins/online-payment/tests/qonto-attachment-uuid.unit.test.js` (10 tests) — `listTransactions` keeps both ids; `upsertMany`
stores the UUID and never erases it; `attach` uses the stored UUID (by readable id or Qonto reference); backfill through the day's credits then stored; not found →
`ISSUER_TRANSACTION_UNKNOWN`, sale attachment stays `pending` without a counted attempt; a pasted UUID passes through; `attachPdf` resolves; `findCardBatch` returns the UUID; `reconciliation_v8` idempotent.
Client: `InvoiceAttachmentBlock.qonto-online.test.jsx` — the rule-13 info line for « Paiements en ligne ».
Existing suites (`mollie-rolling-reserve`, `online-sale-invoices`, reconciliation) stay green: their fixtures pay links before
the constant or are adjusted to it.

### Manual verification
On a fresh copy of production: links 28 and 30 lose their 40 € + 10 € split; the 01/12 and 08/12 credits are confirmed
automatically onto the two sessions; once the operator has issued the two invoices, the hourly pass joins each PDF to its credit.
Rapprochement page checked at 390 px and desktop. After installation, on Laura Romero's session (F-2026-019): « Voir la facture »
draws the PDF, « Ouvrir dans Qonto » opens the invoice itself.

## 8. Out of scope

- Issuing the invoices of the two sessions paid before 4.20.0 (the operator does it, 2026-12-08).
- Qonto's fees on online payments: both credits are the gross; how Qonto bills its fees is not measured (Q1).
- The on-site card payments through Mollie (Tap to Pay) and the on-site Qonto terminal batch: unchanged. Per the operator,
  Mollie keeps running Tap to Pay until 2026-12-31; what replaces it after that is Q2.
- A setting to switch back to Mollie: none (rule 1).

## 9. Open questions

- **Q1** — Does Qonto ever net its fees out of a « Paiements en ligne » credit? Measured: no (2 credits). If a future credit is short,
  rule 8 makes no proposal and the operator attaches it by hand; a tolerance would come with a measured case.
- **Q2** — Tap to Pay after 2026-12-31 (operator, 2026-12-08: Mollie handles it until then). To measure on the first on-site
  card payment of January: which credit carries it, whole or split.
- **Resolved 2026-12-08** — the Qonto web address of an invoice: measured on F-2026-019 (rule 15).
- **Resolved 2026-12-08** — how GuestFlow knows Qonto acquires a link: always from 2026-10-27, no setting (operator's choice).
- **Resolved 2026-12-08** — the two invoices already owed: issued by the operator, no catch-up in code.

## 10. Implementation progress

Implemented 2026-12-08, plugins online-payment 1.14.1, hourly-resources 1.29.1, gift-vouchers 1.21.1.

- Rule 3 is the plugin migration `reconciliation_v7` (`upV7`), run once by the migration ledger; the cleanup is idempotent and logs the splits it keeps.
- The receipt of a Qonto-acquired link carries `acquirer: 'qonto'`: the matcher, the state of a receipt and the fiche writer read it to expect the gross amount (the acquirer's fee net never applies) and to apply rules 5 and 7.
- Rule 13 : the waiting line is an info line with no « Réessayer »; a problem reported while waiting (a Qonto connection to renew) stays a warning.
- Test seam: `setAcquiringSinceForTests` (in `qontoAcquiring.js`) lets the Mollie-era suites, which pay their links on the real day, keep `QONTO_ACQUIRING_SINCE` out of reach; `reconciliationFixture.js` calls it, the qonto-online-payouts suite puts the constant back.
- Tests: server `qonto-online-payouts.unit.test.js` (11), `qonto-invoice-address.unit.test.js` (4), +1 in `session-invoice-at-payment.unit.test.js` (rule 16, the 502); client `InvoiceAttachmentBlock.qonto-online.test.jsx` (3). Existing tests adjusted: the migration list of `mollie-settings-validation`, the async `invoiceAppUrl` of `session-invoice-at-payment`, the rule-18 waiting line of `InvoiceAttachmentBlock.states`.

Rules 17-19 implemented 2026-12-08 (status: Implemented), online-payment 1.14.2: `reconciliation_v8`, `qontoId` kept on every read, `attach` / `attachPdf` / `findCardBatch` on the UUID.
