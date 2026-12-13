# Quote: full payment or three installments, chosen by the guest's payment

| Field | Value |
|---|---|
| **Status** | Approved |
| **Branch** | `feature/quote-full-or-installments` |
| **Created** | 2026-12-13 |
| **Author** | Adrien |
| **Related PR** | — |
| **Summary** | [docs/specs/2026-12-13-quote-full-or-installments.html](../../docs/specs/2026-12-13-quote-full-or-installments.html) |

Amends: `property-deposit-switch`, `disable-deposit-per-reservation`, `deposit-blocks-the-dates`,
`direct-installments` (rules 10, 22), `site-quote-email` (rule 14e), `no-automatic-email-without-approval`
(two new named exceptions), `reconciliation-assisted-matching` (devis become candidates).

---

## 1. Context

- The acompte is set **per logement** (`properties.depositEnabled`, `depositPercent`), and again **per
  reservation** (« Sans acompte », `reservations.depositDisabled`). In production every logement has the
  acompte off (`depositEnabled = 0`, `depositPercent` left at 30), so the fiche's « Sans acompte » is a
  dead duplicate.
- With the acompte off, a direct stay's whole amount is a **solde due at J-30** (`balanceDaysBefore`):
  production's three upcoming direct stays all show `balanceDueDate = startDate − 30`. Solio's practice is
  **full payment at booking** (the payment is what confirms the stay).
- An installment plan exists (`direct-installments`) but only from the fiche, after conversion, with the
  first installment on the creation day and the last at J-30. The devis PDF never mentions it; the site
  quote mail only says « Vous préférez régler en trois fois ? Contactez-nous », and only when an acompte
  is configured — so never in production.
- The devis PDF prints IBAN/BIC but **no transfer reference**. No e-mail carries bank details.
  Reconciliation auto-confirms a transfer only when it carries the **reservation number** — which a devis
  does not have yet — and devis are never reconciliation candidates. A guest who pays a devis by
  transfer is therefore invisible until the operator converts by hand.
- No reminder exists for installments (`direct-installments` rule 22).

## 2. Goal

The guest reads on the devis two clear ways to pay — in full, or in three installments whose first one is
the acompte that holds the dates — each with its transfer reference and its online link. Their payment
itself is their choice: GuestFlow recognises it on the bank account (or the link), turns the devis into a
reservation with the right schedule, tells the operator on the home page, and then announces and, if
needed, chases each remaining installment by itself.

## 3. Functional rules

### 3.1 Settings — one place for the direct-stay payment policy

1. A new section **« Règlement des séjours directs »** in Paramètres › Établissement carries two switches:
   - **« Acompte »** (`app_settings.directDepositEnabled`, default `0`). Off: no stay, devis or website
     booking ever carries an acompte; the whole amount is one **paiement intégral**.
     On: the per-logement « Demander un acompte » switch and percentage apply as today.
   - **« Proposer le paiement en 3 fois sur les devis »** (`app_settings.quoteInstallmentsEnabled`,
     default `0`).
2. While the general « Acompte » is off, the logement's « Demander un acompte » block and the fiche's
   « Sans acompte » switch are **not shown** (one switch, one place). A fiche whose `depositDisabled = 1`
   keeps it (no data rewritten); its acompte is 0 either way.
3. The pricing engine's deposit precedence (`property-deposit-switch` rule 5) gains a first step
   « general acompte off → 0 » placed **after** « stored schedule already sold » and « paid acompte » —
   a sold schedule or collected money never moves.
4. **Paiement intégral is due when the dates are taken:** with no acompte, the single payment is due
   on the devis's `validUntil` (never before today) for a devis, and on the booking day for a stay
   created directly or on the website. It is no longer pushed to J-30. A direct stay already sold keeps
   its stored due date (rule 3).

### 3.2 The three-installment schedule

5. A devis **offers** three installments when: the setting is on, the channel is direct, the devis is not
   converted/refused/expired, and the room rule holds: `T = startDate − A ≥ 30` days, where the anchor
   `A = max(validUntil, today)`. Otherwise the devis shows the paiement intégral only, with no mention of
   installments.
6. Dates: installment 1 « **Acompte** » on `A`; installment 2 on `A + round(T/3)`; installment 3 on
   `A + round(2T/3)`.
7. Amounts: the pre-arrival amount (`direct-installments` rule 4) split in three equal parts, whole euros,
   the last one absorbing the rest (`direct-installments` rules 6 and 32). This is the devis's first
   intention only: once the plan exists on the reservation, the operator adjusts amounts and dates with the
   existing installment card (`direct-installments` rules 11 and 53), and the notices of §3.7 follow the
   stored plan.
8. The first installment is called **« Acompte »** everywhere (PDF, mails, fiche card, links), even with
   the general acompte off. It is what holds the dates: the PDF and mails say « Le règlement de l'acompte
   bloque vos dates ; sans lui, elles restent ouvertes à la réservation. »
9. The same date rule replaces `direct-installments` rule 10 for a plan created from the fiche: anchor `A`
   = the creation day, the N−1 other installments at `A + round(k·T/N)`. Count still editable 2–12.

### 3.3 The devis PDF and the quote mail

10. The « MODALITÉS DE RÈGLEMENT » block shows, when installments are offered, **two numbered choices**:
    - « **Option 1 — Paiement intégral** : X € avant le <A>. Libellé du virement : `<n°> INTEGRAL` »;
    - « **Option 2 — En 3 fois** » with three rows (Acompte / 2e échéance / 3e échéance: amount, date,
      libellé `<n°> ACOMPTE`, `<n°> ECH2`, `<n°> ECH3`), the rule-8 sentence, then: « Pour choisir le
      paiement en 3 fois, réglez simplement l'acompte avec son libellé, ou dites-le-nous. »
    Without installments, the block shows Option 1 alone (no « Option 1 » heading). The bank block keeps
    IBAN/BIC. `<n°>` is the devis number (`2026-12-004`).
11. FR and EN labels (`devisPdfLabels.js`), same layout rules as `devis-pdf-row-layout`.
12. The quote mails (`site_quote`, and the operator's devis mail) carry the same two choices, each with a
    Qonto link (« Payer la totalité », « Payer l'acompte ») and a **bank-transfer block** (IBAN, BIC, the
    libellé to write). `site-quote-email` rule 14e's « Contactez-nous » line is replaced by this block.
13. **Every mail that asks for money** (`deposit_request`, `full_request`, `balance_request`,
    `installment_request`, the reminders, the two new mails of §3.6) offers both ways: the Qonto link
    when the plugin is connected, and the bank-transfer block with the libellé of that very payment
    (`{{#if bankTransfer}}`, variables `bankIban`, `bankBic`, `bankAccountName`, `transferReference`).

### 3.4 Transfer references

14. A reference is `<number> <SUFFIX>`, number = the devis number for a stay born from a devis (kept after
    conversion: the guest already has it), otherwise the reservation number. Suffixes: `INTEGRAL`,
    `ACOMPTE`, `ECH2` … `ECHn`, `SOLDE`.
15. The matcher reads a reference **tolerantly**: case, spaces, hyphens and accents ignored
    (`2026 12 004 ech 2` matches), anywhere in counterparty, label, reference or note.

### 3.5 Recognising the guest's choice

16. A Qonto credit whose text carries the number of an **open devis** and whose amount equals, to the
    cent, either the devis total or its Acompte, is **certain**:
    - total → convert the devis (`devisModel.convertToReservation`), record the paiement intégral;
    - acompte → convert, create the three-installment plan of rule 6 (dates and amounts **as printed**),
      record installment 1 paid.
    The credit is reconciled on that row (`auto = 1`, « Défaire » available).
17. A paid Qonto link on a devis does the same: the « Payer la totalité » link → full; the « Payer
    l'acompte » link (`payment_links.type = 'installment-deposit'`) → convert + plan + installment 1 paid.
18. The amount decides the choice; the suffix only confirms it. A credit with the devis number but another amount, or with the right amount and the guest's name but no
    number → **not** converted; a home row « Virement à rattacher à un devis » proposes it (one click
    « Confirmer », which runs rule 16).
19. A certain match is not converted, and goes to the same home row with its reason, when: the dates are
    no longer free, the devis was refused or deleted. An **expired** devis whose dates are still free
    **is** converted (the guest paid what they were shown).
20. Every automatic conversion adds a home row **« Devis confirmés »** (info, one per devis, 7 days):
    « Devis 2026-12-004 — Martin — confirmé par l'acompte (3 fois) » / « … paiement intégral », opening
    the new reservation, plus a push and an operator e-mail on `stay-payments`. The confirmation mail to
    the guest follows `reservation_confirmation`'s send mode (unchanged).
21. On a reservation with a plan, a credit carrying `ECHn` (or the amount of the next unpaid installment
    and the guest's name) is matched to installment n; `ECHn` + exact amount is certain and auto-confirmed.

### 3.6 The fiche

22. The fiche of a direct stay shows a **« Règlement »** line: « Paiement intégral » or « En 3 fois »
    (chip). The operator switches it: « En 3 fois » creates the plan (rule 9), « Paiement intégral »
    removes an unpaid plan (`direct-installments` rule 2 guards both). This is the existing installment
    card, given a clear header; no new storage.
23. The fiche's expected receipts (rapprochement card) show each installment's reference.

### 3.7 Announcing and chasing installments

24. New template **`installment_upcoming`** « Votre prochaine échéance » (FR + EN): **7 days before** the
    due date of every unpaid installment except the Acompte. Tone of the J-7 sequence mail (warm, « vous »,
    signed by the sender). Says amount, date, both ways to pay (rule 13).
25. New template **`installment_overdue`** « Rappel d'échéance »: **3 days after** the due date of an
    unpaid installment (Acompte excluded once converted: it was paid). Opens with « Sauf erreur de notre
    part, nous n'avons pas encore reçu… », restates the installment's date and amount, both ways to pay,
    and « Si votre virement est parti entre-temps, ne tenez pas compte de ce message. »
26. Both templates ship **`auto`** and become the third and fourth named exceptions of
    `no-automatic-email-without-approval` (with `site_quote` and `balance_received`). The operator can set
    either to « Manuel » in Paramètres › E-mails; they then go to the « à valider » queue.
27. Each is sent **once per installment** (occurrence key `installment-<id>`), by the 08:00 pass, which runs
    **after** the morning bank sync and auto-reconciliation. Not sent if the installment is paid, the stay
    is cancelled, the guest has arrived, the plan was removed, or the due date moved past today+7 (upcoming)
    / is no longer 3 days past (overdue: it re-arms on the new date).
28. Each mail creates (or reuses) the installment's Qonto link at send time (`ensureInstallmentLink`).
29. No automatic cancellation for non-payment (unchanged).

### 3.8 Production setup (done by Claude after the release, with Adrien's go)

30. Set general « Acompte » off and « Proposer le paiement en 3 fois » on through the API. The per-logement
    `depositEnabled` stays as is. The three upcoming direct stays keep their sold J-30 due dates (rule 3).

**Edge cases:**
- Stay < 30 days after the anchor → only paiement intégral (rule 5).
- Two devis for the same guest and amount, no number in the transfer → never certain (rule 18).
- A credit equal to Acompte + ECH2 with the `ACOMPTE` reference → amount decides: not certain, home row.
- Guest pays the full amount after the acompte → plan stays; extra money follows `direct-installments`
  rule 33 (plan covered).
- Devis re-priced after sending (rule 7 of `direct-installments`): the plan created at conversion uses the
  amounts **printed on the PDF last sent**; if the devis total changed since, the match is not certain.
- English devis: references are language-neutral; labels in English.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `database.js` / `utils/directPaymentMigration.js` | | T / C | `app_settings.directDepositEnabled`, `quoteInstallmentsEnabled`, `reservations.quoteOfferSnapshot`; the general switch starts ON where a logement already asks an acompte (lot 1). `payment_links` type `installment-deposit` is lot 2. |
| `utils/` | `quoteInstallmentOffer.js` | C | Pure: anchor, room rule, the three dates and amounts, the whole offer `{ full, installments }` (rules 5–9; lot 1) |
| `utils/` | `transferReference.js`, `stayTransferReference.js` | C | Build and tolerantly parse references (rules 14–15); the number of a stay (devis number when born from a devis) (lot 1) |
| `utils/` | `directPaymentPolicy.js` | C | `isGeneralDepositOff(db)`, `areQuoteInstallmentsEnabled(db)`: the one reader of the two settings (lot 1) |
| `utils/pricing/` | `schedule.js`, `steps/clock.js`, `steps/schedule.js`; `models/ports/settingsProvider.js` | T | General acompte step (below sold schedule and paid acompte), paiement intégral due on `validUntil` (never before today) / booking day, stored date kept; the setting read as the schedule component's global key `directDepositEnabled` (rules 3–4; lot 1) |
| `utils/` | `publicPaymentMode.js`, `models/devisModel.js` (`resolvePaymentSchedule`, `convertedSchedule`, `paymentOfferOf`, `recordOfferSnapshot`) | T | The website, the devis read and the conversion agree with the engine; `paymentOffer` on `GET /api/devis/:id`; the snapshot of the offer printed (lot 1) |
| `utils/` | `installmentPlan.js`, `controllers/installmentsController.js` | T | Default dates from the anchor rule, `maxCountFor` = days to arrival (rule 9); `settlement`, `label`, `reference` on the card payload (rules 8, 22–23) |
| `utils/` | `devisPdf.js`, `devisPdfLabels.js` | T | Two-choice payment block, references (rules 10–11) |
| `utils/` | `emailContextBuilder.js`, `templateTokens.js` | T | `bankTransfer` block, references, quote offer variables, two link slots (rules 12–13) |
| `utils/` | `defaultEmailTemplatesRegistry.js`, `migrateTransferBlocks.js` | T / C | Transfer block added to the six money templates; `site_quote` copy (two choices); boot migration rewrites only a template still equal to the previous default. Two new templates are lot 2. |
| `utils/` | `autoSendPolicy.js` | T | Two named exceptions (rule 26) |
| `utils/` | `installmentNoticeRunner.js` | C | 08:00 pass for upcoming / overdue (rules 24–28) |
| `utils/` | `devisPaymentConfirmation.js` | C | One entry point: convert + full or plan + mark paid + notify (rules 16–20), used by link poll and reconciliation |
| `utils/` | `paymentPollRunner.js`, `paymentRequestService.js` | T | `installment-deposit` link on a devis; route paid devis links to the entry point |
| `plugins/online-payment/reconciliation/` | `expectedReceipts.js`, `matcher.js`, `autoConfirm.js` | T | Open devis as candidates; reference matching; certain devis match → entry point |
| `utils/` | `dashboardAttention.js` + `routes/dashboard.js` | T | Home subjects « Devis confirmés », « Virement à rattacher à un devis » |
| `controllers/` | `settingsController.js`, `utils/settingsResponse.js`, `models/settingsModel.js`; `propertiesController.js`, `reservationsController.js` | T | The `directPayment` settings group (two switches); `generalDepositOff` on the property and reservation payloads and on the live quote (lot 1) |
| `scheduledTasks.js` | | T | Order: bank sync → auto-reconcile → installment notices |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `pages/settings/` | `EstablishmentSettingsPage.jsx` | T | Section « Règlement des séjours directs » (two switches) |
| `components/property/` | `PropertyPaymentTab.jsx` | T | Hide acompte block when general acompte off |
| `components/reservation/` | `FinanceSection.jsx` | T | Hide « Sans acompte » when general acompte off |
| `components/reservation/` | `InstallmentPlanCard.jsx` | T | « Règlement : Paiement intégral / En 3 fois » header; « Acompte » label; references |
| `components/` | `attentionSubjects.js` | T | Two home subjects |

Consumes `ToggleRow`-style settings rows, `StatusBadge`, existing card components. No computation on the client.

### 4.3 API

- `GET/PUT /api/settings`: `directDepositEnabled`, `quoteInstallmentsEnabled` (booleans).
- `GET /api/devis/:id`: `paymentOffer { full: {amount, dueDate, reference}, installments: null | [{label, amount, dueDate, reference}] }`.
- `GET /api/dashboard/attention`: subjects `devis-confirmed`, `devis-transfer-to-link`.
- `POST /api/reconciliation/devis-match/:creditId/confirm` `{ devisId, choice: 'full'|'installments' }`.

## 5. Data model

- `app_settings.directDepositEnabled INTEGER NOT NULL DEFAULT 0`, `quoteInstallmentsEnabled INTEGER NOT NULL DEFAULT 0`.
  Migration: `directDepositEnabled = 1` if any property has `depositEnabled = 1`, else 0 (no behaviour change on install).
- `reservations.quoteOfferSnapshot TEXT` (JSON of the offer last printed/sent, rule « devis re-priced »).
- No new installment table; `reservation_installments` unchanged.

## 6. UI / UX

See the summary page. Settings: two switches with a one-line consequence each. Fiche: « Règlement » chip
in the installment card header. Mobile: the card stacks; switches full width; PDF unchanged by device.

## 7. Test plan

- Server unit, **lot 1 (done, 63 tests)**: `quoteInstallmentOffer.unit.test.js` (10: anchor, room rule, rounding, dates), `transferReference.unit.test.js` (6: tolerant parse),
  `generalDeposit.unit.test.js` (11: precedence, sold schedule kept, paid acompte kept, due dates), `quote-payment-offer.unit.test.js` (7: stored devis, offer, conversion, snapshot),
  `settings-direct-payment.unit.test.js` (5: group, response, migration), `email-context-bank-transfer.unit.test.js` (7: transfer block, offer variables, link slots),
  `transfer-blocks-migration.unit.test.js` (4), `installment-plan-references.unit.test.js` (5: settlement, Acompte, references), `devis-pdf-payment-block.unit.test.js` (8: block shapes FR/EN, render).
  Existing suites amended: `direct-installments*.unit.test.js` (rule 9 dates), `pricing-schedule`, `pricing-input-loader`, `payment-link-valid-until-*`, `site-quote-email` (rule 14e), the VAT golden.
- Server unit, **lot 2 (to do)**: `devisPaymentConfirmation.unit.test.js` (full / acompte / wrong amount / dates taken / expired), `installmentNoticeRunner.unit.test.js` (once, skipped when paid, re-arm).
- Client, **lot 1 (done, 18 tests)**: `SettingsDirectPaymentSection.test.jsx` (7), `PropertyPaymentTab.general-deposit.test.jsx` (3), `FinanceSection.general-deposit.test.jsx` (3), `InstallmentPlanCard.settlement.test.jsx` (5).
- E2E: devis PDF with two options; simulated credit → devis converted + home row (lot 2).
- Manual: mobile fiche card; real Qonto link of type `installment-deposit` after release.

---

## 8. Out of scope

Automatic cancellation for non-payment; installments on platform stays; more than 3 installments from a
devis; a guest-facing page to pick the option; card payment split by Qonto.

## 9. Open questions

None open.

**Resolved while implementing lot 1 (2026-12-13, Claude, within the approved rules):**
11. « Open » devis (rule 5) means not converted: an expired devis still offers the installments, anchored on today (as the approved summary page does); the guest who pays a devis shown with them is served by rule 19.
12. A real acompte collected before a plan keeps the name « Acompte »: that plan's first row reads « Échéance 1 » (rule 8 would otherwise name two rows « Acompte »).
13. With the general acompte **on** and a logement acompte, the devis keeps acompte + solde and the installments appear as a plain « Option — En 3 fois » under them (the summary page's behaviour).
14. A reservation already stored keeps its stored `balanceDueDate` (rule 4); the price-gate copy captured before the switch is replayed with the general switch ON (its figures are the baseline).
15. Existing stored templates move to the new copy only when equal to the previous default (migration `quote_transfer_blocks_v1`); an edited template keeps its text.

**Resolved (2026-12-13, Adrien, summary page):**
1. General acompte: one switch; off hides the logement's acompte block and the fiche's « Sans acompte » (rules 1–2).
2. Paiement intégral due on the devis's `validUntil` (booking day outside a devis) (rule 4).
3. Three equal thirds, whole euros, on the devis; adjustable afterwards on the fiche (rule 7).
4. Installments offered when the arrival is ≥ 30 days after the anchor (rule 5).
5. References `<n°> ACOMPTE · ECH2 · ECH3 · INTEGRAL` (rule 14).
6. Notice 7 days before each installment (rule 24).
7. Notice and reminder ship `auto`, switchable to Manuel (rule 26).
8. Right amount without the devis number → home row, one-click confirm (rule 18).
9. Expired devis paid with dates still free → converted (rule 19).
10. The three upcoming direct stays keep their sold J-30 dates (rule 30).
