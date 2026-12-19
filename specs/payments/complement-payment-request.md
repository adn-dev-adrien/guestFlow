# Complement payment request

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/payment-followups` |
| **Created** | 2026-12-19 |
| **Author** | Adrien |
| **Related PR** | — |

---

## 1. Context

A guest pays the deposit, then schedules a bank transfer for the balance and never touches it again. When
options are added to the stay afterwards, the balance grows (`server/src/domains/pricing/utils/pricing/schedule.js`)
but the scheduled transfer keeps the old amount. The fiche can request the deposit, the balance, the whole
stay or an instalment (`server/src/domains/payments/utils/paymentRequestService.js`, `LINK_TYPES`); it cannot
request the extra amount on its own. The arrival complement row of the ledger exists, has its paid flag
(`complementPaid`), its bank reconciliation key (`complement`) and its link type (`complement`, used today
only for a guest-app basket), but `canRequest` is `false` on it
(`server/src/domains/reservations/utils/reservationLedger.js`).

The per-option switch « Forcer en complément » already moves an option out of the deposit and the balance
(`specs/sas/force-item-to-complement.md`).

## 2. Goal

From the fiche, the operator asks the guest to pay the complement before arrival, by mail with a payment
link and the bank details, and follows that request like any other due.

## 3. Functional rules

1. **The complement row can be requested.** When the arrival complement is unpaid and above zero, on a
   stay that is not cancelled and whose guest has an e-mail, the ledger row offers « Envoyer la demande de
   complément ». The request is refused, with the reason on the row, when the fiche has unsaved changes.
2. **What is asked is the complement the ledger shows**, to the cent, tourist tax included when the stay
   keeps it in the complement. The amount is computed by the server from the saved stay; the client sends
   no amount.
3. **One link per complement.** The request creates a payment link of type `complement` for the stay (no
   basket), or reuses the open one of the same amount. A link whose amount no longer matches is retired
   with the reason `amount-changed`, like the other types (`specs/payments/payment-link-lifecycle.md` rule 29).
   A guest-app basket link is a different object and is left alone: a change of the complement retires the request link only, and the basket link stays open (the paid effect and the reuse tell them apart by their basket).
4. **The mail.** A new manual template `complement_request` (« Demande de complément »), French and
   English, with the amount, the link, the bank-transfer block and the list of the lines the complement
   holds. It is never sent automatically. The sending is written in the e-mail log of the stay.
5. **Paid by link** → the complement is marked paid at the link's amount, method « lien de paiement », at
   the paid date (the effect a paid basket link has today on its `complement` part). **Paid by transfer**
   → the bank reconciliation already expects a receipt on the key `complement`; nothing changes there.
6. **The row tells the story**: « Demandé le 19/12 », then the link state (open, expired, paid), then
   « Renvoyer la demande » once the link is gone, exactly as the balance row does.
7. **Moving the added options to the complement, at the save.** When a save raises a balance that was
   already requested (an open or sent balance request, or a balance paid) because options were added, and
   the stay has no instalment plan, the fiche asks once, before saving: « Le solde de 1 200,00 € est déjà
   demandé. Ces options ajoutent 180,00 €. » with two choices, in this order — « Ajouter au complément » (first, default) and
   « Ajouter au solde ». The first one sets « Forcer en complément » on the options added by this save and
   saves; the balance and its open link are then untouched. The second one saves as today.
8. **With an instalment plan**, nothing changes: a rise spreads over the unpaid instalments
   (`specs/payments/direct-installments.md` rule 8) and rule 7's question is not asked. The complement row
   stays requestable under rule 1.
9. **Accounting and invoices are untouched**: a complement paid before arrival is the same receipt as a
   complement paid at check-in, on another date and by another method.
   > **Sans test** — no accounting or invoice code is touched; the receipt is written by the paid effect of rule 5, which has its test.

**Edge cases:**
- Complement adjusted by hand (`complementAmountOverride`) → the adjusted amount is asked.
- Complement deferred to check-out → no request button on the arrival row (nothing is due at arrival).
- The complement drops to zero after a request → the open link is retired; the row shows nothing to request.
- A retired link paid anyway at its old amount → ledger rule 31 already shows the gap on the row.
- Platform stay → the row is requestable only when the complement is ours to collect (same condition as
  the row's « Encaisser »).

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `utils/` | `server/src/domains/payments/utils/paymentRequestService.js` | T | Mints / reuses the stay's `complement` link without a basket; adds `complement_request` to `REQUEST_TEMPLATES` |
| `controllers/` | `server/src/domains/payments/controllers/paymentsController.js` | T | Accepts `type: 'complement'` on the two existing routes |
| `utils/` | `server/src/domains/payments/utils/paymentPollRunner.js` | T | Paid effect of a basket-less `complement` link |
| `utils/` | `server/src/domains/reservations/utils/reservationLedger.js` | T | `canRequest` and the request state on the complement row |
| `controllers/` | `server/src/domains/reservations/controllers/reservationsUpdateController.js` | T | Save preview: says when rule 7's question applies, with both amounts; applies the choice |
| `utils/` | `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js` | T | The `complement_request` template, French and English |
| `models/` | `server/src/domains/emails/models/defaultEmailTemplatesSeed.js` | T | Seeds the new template on the existing instance at boot (no separate migration: the seed inserts every missing default) |
| `utils/` | `server/src/domains/reservations/utils/balanceRaiseChoice.js` | C | Rule 7: when a save raises a requested balance, and routing of the lines it adds to the complement |

No new route, no schema change: `POST /api/reservations/:id/payment-links` and
`POST /api/reservations/:id/payment-emails` take the new type.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `components/` | `client/src/components/reservation/FinanceSection.jsx` | T | Renders the row's request action and state from the ledger payload |
| `pages/` | `client/src/pages/reservation/useFicheSave.js` | T | Shows rule 7's question when the server says so, sends the choice |
| `constants/` | `client/src/constants/emailNames.js` | T | Name of the new mail |

**Implementation readings (2026-12-19).**
- Rule 1: the row offers the request through `detail.request` (the guest's e-mail is not checked in the ledger: the send answers « Le client n'a pas d'adresse email »); platform stays stay refused (payment-link-lifecycle rule 57), and so do a complement collected at check-out, a zero or paid complement and a devis.
- Rule 6: the state line is the link's own (« Lien envoyé le … », lapsed, paid); « Demandé le » is not a separate wording.
- Rule 7: the question concerns the operator's fiche save over HTTP only (`askBalanceRaise` of `performUpdate`, passed by the `update` handler and its preview); a plugin, the SAS, the shop or a guest-app sale saves as before, the rise going to the balance. The save answers `409 BALANCE_RAISE_CHOICE` (amounts in cents); the fiche saves again with `balanceRaiseChoice: 'complement' | 'balance'`. Asked only while an open balance or full link exists on an unpaid balance (an e-mail sent without a link does not count). « Ajouter au complément » routes the lines with no stored counterpart; a quantity raised on an existing line stays on the balance.

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed** | `ConfirmDialog`, the ledger row of `FinanceSection` | Rule 7 is a two-choice `ConfirmDialog`. |
| **Created** | — | |
| **Specific** | — | |

## 5. Data model

None. `payment_links.type = 'complement'` and `reservations.complementPaid*` exist.

## 6. UI / UX

Mock-up: `docs/specs/2026-12-19-payment-followups.html`. The request action sits on the complement row,
where the balance row has its own, in the same text-link style (44 px high), under the amount on a phone.
Rule 7's dialog is full screen on a phone.

## 7. Test plan

- Server unit, own files: link minting and reuse for a basket-less complement (amount, retire on change,
  refusals of rule 1); paid effect; ledger row states; save preview of rule 7 (asked / not asked with a
  plan / not asked when the balance was never requested).
- Client: the row action per state; the dialog and the choice sent.
- E2E, in a real browser at 1280 and 390 px, with screenshots: `e2e/specs/reservations/balance-raise-choice.spec.js` (rule 7: open balance link, option added, the question, balance untouched, option in the complement) and `e2e/specs/reservations/complement-request.spec.js` (rule 1: the row offers the request with a provider connected; the provider's address is dead in this suite, so the link, the mail and the paid effect cannot be exercised there — the click is answered by the provider's refusal and nothing is recorded; own project `complement-request`).
- Manual: desktop and phone — add an option after a requested balance, choose « à part », send the
  request, read the mail in the outbox, pay by transfer through the reconciliation.

## 8. Out of scope

- A free amount with a free label unrelated to the stay's lines.
- Automatic sending or reminders of the complement request.
- Any change to instalment plans.

## 9. Open questions

None.

**Resolved**
- 2026-12-19 — Rule 7: the question is asked at the save, « Ajouter au complément » first.
