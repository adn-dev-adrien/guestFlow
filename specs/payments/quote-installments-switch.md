# Quote: installments switched on per devis, 2 to 6 installments

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/quote-installments-switch` |
| **Created** | 2026-12-17 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary** | [docs/specs/2026-12-17-quote-installments-switch.html](../../docs/specs/2026-12-17-quote-installments-switch.html) |

Amends: `quote-full-or-installments` (rules 1, 5, 6, 7, 10, 12, 16), `direct-installments` (rule 3: count 2–6 instead of 2–12).

---

## 1. Context

- Whether a devis offers installments is decided by one general switch (`app_settings.quoteInstallmentsEnabled`) and the
  3-month rule (`quote-full-or-installments` rule 5). The devis fiche has no control and shows no schedule: the operator
  sees the plan only on the PDF and in the mail.
- The devis offer is always three installments; a plan created from the fiche may have 2 to 12.
- What already works and does not change: the guest's payment of the Acompte (transfer with the devis number and the
  exact amount, or the paid « Payer l'acompte » link) converts the devis, creates the plan, marks the Acompte paid, and
  so blocks the dates (`quote-full-or-installments` rules 16–20).

## 2. Goal

On the devis itself, the operator switches the payment in installments on or off, chooses how many (2 to 6, 3 by
default) and sees the schedule the guest will receive before sending it.

## 3. Functional rules

### 3.1 The devis

1. The devis fiche's Finance section carries a **« Règlement »** block with the switch **« Proposer le paiement en
   plusieurs fois »** and, when on, the field **« Nombre d'échéances »** (2 to 6, default 3): the shared `QuantityField` stepper, the one of the fiche's guest
   counts — `−` on the left, the number in the middle, `+` on the right, tooltips « Une échéance de moins » / « Une échéance
   de plus », `−` disabled at 2 and `+` at 6.
2. The switch's state is stored on the devis (`reservations.quoteInstallmentsOffered`): `NULL` = follows the general
   setting (on if `quoteInstallmentsEnabled`, off otherwise), `1` / `0` = the operator's choice. With the general setting
   off the switch is still available, off by default.
3. The count is stored on the devis (`reservations.quoteInstallmentsCount`, `NULL` = 3). A typed value outside 2–6 is
   brought back to the nearest bound on blur with the helper text « Entre 2 et 6 échéances : ramené à N. »; a non-number
   reverts to the last value (`QuantityField` behaviour). The server refuses a count outside 2–6 (`400`, French message).
4. The 3-month rule (`quote-full-or-installments` rule 5) holds whatever the switch: an arrival less than 3 calendar
   months after the anchor greys the switch (focusable, `ariaDisabled`) with the note « Arrivée à moins de 3 mois de la
   validité du devis : paiement intégral seulement. » and the devis offers the paiement intégral only.
5. Switch on and eligible: the block shows the schedule computed **by the server from the draft** (the live quote's
   `paymentOffer.installments`, the saved devis's until the first quote answers — it follows the switch and the stepper
   without a save; one helper, `devisPaymentOffer`, serves both): per row its name, due date, amount and transfer reference, then the dates sentence of
   [deposit-blocks-the-dates.md](deposit-blocks-the-dates.md) rule 28 (« Tant que l'acompte n'est pas réglé, vos dates ne sont pas bloquées… »). Switch off: one line « Paiement
   intégral : X € jusqu'au <date> » with its reference (rule 29).
6. A note under the switch says why it is in that state: « Suit le réglage général. », « Réglage général coupé : à
   activer ici pour ce devis. », or, on a devis already sent whose switch or count was changed since (the saved offer
   differs from `quoteOfferSnapshot`), « Le client a la version envoyée : renvoyer le devis. » Changing them after the
   send is allowed: the printed offer stays the one recognised at payment (`quote-full-or-installments` rule 16).
7. Converted devis: the block is read-only (the plan lives on the reservation's installment card).

### 3.2 The schedule for N installments (replaces `quote-full-or-installments` rules 6–7 for N)

8. Dates: installment k (1…N) on `A + round((k−1)·T/N)`, A the anchor, T the days from A to the arrival (rule 6 with N
   instead of 3). Amounts: the pre-arrival amount in N equal whole-euro parts, the last absorbing the rest.
9. Names and references follow `quote-full-or-installments` rules 8 and 14: 1 = « Acompte » / `ACOMPTE`, N = « Solde » /
   `SOLDE`, the others « ke échéance » / `ECHk`.
10. PDF « MODALITÉS DE RÈGLEMENT » (rule 10): « Option 2 — En N fois » with N rows. The quote mails (rule 12) carry the
    schedule as one pre-rendered multi-line token **`quoteInstallmentsSchedule`** (one line per installment: name,
    amount, date, libellé) — the template engine has no loop. The existing tokens `quoteInstallment2…`/`quoteInstallment3…`
    stay filled for installments 2 and 3 (existing templates keep working). The default `site_quote` and devis mail
    bodies use the new token; a boot step replaces, in stored templates whose body still holds the default 3-row block
    verbatim, that block by the token; an edited body is left alone.
11. Conversion on payment (rule 16) creates the plan with the printed rows, whatever N; when the printed Acompte date is
    past, the dates are drawn again from the conversion day keeping at most as many installments as days left
    (`direct-installments` rule 3), the dropped ones' amounts going to the last.

### 3.3 Everywhere else: 2 to 6

12. The general setting is renamed **« Proposer le paiement en plusieurs fois sur les devis »** (same column); a devis
    following it offers 3 installments.
13. A plan created from the fiche (`direct-installments` rule 3) takes 2 to 6 installments (was 12), default 3. An
    existing plan with more than 6 is kept as is and stays editable; its count can only be lowered to 6 or less.

**Edge cases:**
- Count changed on a sent devis, guest pays the printed Acompte **by transfer** → converted with the printed plan (rule 16), not the new count.
  Its open « Payer l'acompte » link is retired on the save, like on a re-price (`quote-full-or-installments` rule 17): resending the
  devis (the note of rule 6) gives the guest a new one.
- Count 2 → Acompte + Solde, no middle row.
- Arrival moved under 3 months after the switch was turned on → greyed, paiement intégral only; the stored `1` stays and
  applies again if the arrival moves back.
- Plan born from the fiche with 4 installments → Acompte, 2e, 3e échéance, Solde.

---

## 4. Architecture

> Fat backend: eligibility, the schedule, names, references and the « renvoyer » state are computed on the server and
> delivered in the devis payload; the client renders the block and holds the draft switch/count.

### 4.1 Server side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| database | `server/src/schema.sql` | T | Two nullable columns on `reservations`: `quoteInstallmentsOffered`, `quoteInstallmentsCount` |
| migrations | ~~`server/src/migrations/quoteInstallmentsSwitchMigration.js`~~, called from ~~`server/src/migrations/steps/sinceV4300.js`~~ (the repo's step for what follows the last release production has installed) | C | Adds the columns on existing rows (NULL); replaces the default 3-row block of stored quote templates by `{{quoteInstallmentsSchedule}}` when verbatim (rule 10) |
| utils | `server/src/domains/pricing/utils/quoteInstallmentOffer.js` | T | `offerInstallments` takes `count` (2–6) and the per-devis choice; N-row dates and amounts (rule 8); `countAtConversion` generalised to N |
| utils | `server/src/domains/pricing/utils/installmentPlan.js` | T | `MAX_COUNT` 6, default 3 (rule 13) |
| models | `server/src/domains/devis/models/devisScheduleModel.js` | T | `paymentOfferOf` reads the devis's `quoteInstallmentsOffered` / `quoteInstallmentsCount` against the general setting; exposes `paymentOffer.control` (`{ on, followsGeneral, eligible, count, changedSinceSent, note }`) |
| models | `server/src/domains/devis/models/devisModel.js` | T | `create` / `update` save both fields on a devis (an absent field keeps the stored one); a count outside 2–6 is refused (`400`, French message, `INVALID_QUOTE_INSTALLMENTS`) |
| models | `server/src/domains/reservations/models/readViews.js` | T | `read_reservations` exposes the two columns |
| controllers | `server/src/domains/reservations/controllers/reservationsQuoteController.js` | T | The live quote of a devis carries `quoteInstallmentsGeneral` (the general setting) so a devis not saved yet shows its switch right |
| utils | `server/src/domains/devis/utils/devisPaymentConfirmation.js` | T | Accepts an N-row printed offer (2 or more) at conversion |
| utils | `server/src/domains/devis/utils/devisPdf.js`, `server/src/domains/devis/utils/devisPdfLabels.js` | T | N rows in Option 2 (rule 10) |
| utils | `server/src/domains/emails/utils/emailContextBuilder.js`, `server/src/domains/emails/utils/templateTokens.js`, `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js` | T | `quoteInstallmentsSchedule` token; default bodies use it |
| settings | `server/src/domains/settings/utils/directPaymentPolicy.js` | T | Label of the renamed general setting if it holds it |

### 4.2 Client side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| components | `client/src/components/reservation/QuoteSettlementBlock.jsx` | C | The « Règlement » block: switch, `QuantityField` 2–6 (right-aligned from `sm`), the schedule of the live quote (it follows the draft before the save), `FieldNote`; a typed count is rounded, a blur without typing changes nothing |
| components | `client/src/components/reservation/FinanceSection.jsx` | T | Mounts the block in devis mode |
| components | `client/src/components/SettingsDirectPaymentSection.jsx` | T | Renamed switch label (rule 12) |
| components | `client/src/components/reservation/InstallmentPlanCard.jsx` | — | Unchanged: it already reads `maxCount` from the server, now 6 |
| pages | `client/src/pages/reservation/useFicheSave.js`, `client/src/pages/reservation/useFicheLoad.js`, `client/src/pages/reservation/useFicheState.js`, `client/src/pages/reservation/buildFicheSections.jsx` | T | Carry `quoteInstallmentsOffered` / `quoteInstallmentsCount` in the draft and the save payload, and the saved `paymentOffer` to the block |


### 4.3 API

- `GET /api/devis/:id` (and the fiche load of a devis): `paymentOffer.installments` holds N rows; new `paymentOffer.control`.
- `POST /api/reservations/calculate-price` for a devis: the body carries `quoteInstallmentsOffered` / `quoteInstallmentsCount`; the answer carries `paymentOffer` (same shape) and `quoteInstallmentsGeneral`.
- The devis save payload accepts `quoteInstallmentsOffered` (`null | 0 | 1`) and `quoteInstallmentsCount` (`null | 2…6`).

## 5. Data model

`reservations.quoteInstallmentsOffered INTEGER NULL`, `reservations.quoteInstallmentsCount INTEGER NULL` — meaningful on
`kind = 'devis'` only; NULL on every existing row (= today's behaviour: follows the general setting, 3 installments).
No data rewritten.

## 6. UI / UX

Interactive mock-up: [docs/specs/2026-12-17-quote-installments-switch.html](../../docs/specs/2026-12-17-quote-installments-switch.html).
Desktop (≥ sm): the count stepper sits on the switch's line, aligned to the right of the block; the note and the schedule follow below.
Mobile: the block stacks (switch, count stepper 180 px wide with 44 px `−`/`+` under it, note, schedule rows name / date / amount with the
reference on its own line); no horizontal scroll.

## 7. Test plan

- Unit (`server/src/tests/quote-installments-switch.unit.test.js`): offer for N = 2, 3, 6 (dates, amounts, names,
  references); NULL follows the general setting on/off; `1` with the general setting off; 3-month rule greys it; count 7
  refused on save; `changedSinceSent`; `countAtConversion` for N = 5 with past dates; fiche plan max 6;
  `quoteInstallmentsSchedule` rendering; the template boot step (verbatim block replaced, edited body untouched).
- Client (`client/src/components/reservation/__tests__/FinanceSection.quote-installments.test.jsx`): switch, count field
  clamping (typed 9 → 6, − disabled at 2), schedule rendering from the payload, greyed state with its note.
- E2E: one devis with the switch on, count 4, saved, PDF shows 4 rows.
- Manual: devis fiche at ≤600, ~900, ≥1200.

## 8. Out of scope

- Editing dates or amounts on the devis (done on the reservation's card after conversion).
- A general default count other than 3.
- Plans of more than 6 installments already stored (kept).

## 9. Open questions

**Resolved (2026-12-17, Adrien, summary page):**
1. General setting off → the devis switch stays available, off by default.
2. Changing the switch or the count on a sent devis → allowed, with the note « Le client a la version envoyée : renvoyer le devis ».
3. 3-month rule kept even when switched on by hand.
4. 2 to 6 installments everywhere (devis and fiche), 3 by default.
5. The count is the shared `QuantityField` stepper (`−` / `+`), on the switch's line and right-aligned on desktop, under it on mobile.
