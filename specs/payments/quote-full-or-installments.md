# Quote: full payment or three installments, chosen by the guest's payment

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/quote-full-or-installments` |
| **Created** | 2026-12-13 |
| **Author** | Adrien |
| **Related PR** | Lots 1-2 on `feature/quote-full-or-installments` |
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
   its stored due date (rule 3) — unless its arrival moved since that date was stored (`existingStartDate`
   from the stored row differs from the new `startDate`): the stored date was the promise of the old arrival,
   so the rule above gives the date again.

### 3.2 The three-installment schedule

5. A devis **offers** three installments when: the setting is on, the channel is direct, the devis is not
   converted, and the room rule holds: the arrival is **at least 3 calendar months after** the anchor
   `A = max(validUntil, today)` (`addMonths(A, 3) ≤ startDate`, month-end clamped: 30/11 + 3 months = 28 or 29/02;
   a devis dated 14/12 offers them for an arrival from 14/03). *(Amended 2026-12-14, Adrien: it was `T ≥ 30` days.)*
   The threshold lives once on the server, `installmentPlan.MIN_MONTHS_TO_ARRIVAL` / `installmentsAllowedFor`, shared with the fiche
   (`direct-installments` rule 3a). A devis already printed with installments keeps them at conversion whatever the time left (rule 16, items 25–28). Otherwise the devis shows the paiement intégral only, with no mention of
   installments. *(Amended 2026-12-13, lot 2: an **expired**, non-converted devis still offers them, anchored on
   today — what lot 1 built and what rule 19 needs: the guest who pays a devis shown with them is served.)*
6. Dates: installment 1 « **Acompte** » on `A`; installment 2 on `A + round(T/3)`; installment 3 on
   `A + round(2T/3)`.
7. Amounts: the pre-arrival amount (`direct-installments` rule 4) split in three equal parts, whole euros,
   the last one absorbing the rest (`direct-installments` rules 6 and 32). This is the devis's first
   intention only: once the plan exists on the reservation, the operator adjusts amounts and dates with the
   existing installment card (`direct-installments` rules 11 and 53), and the notices of §3.7 follow the
   stored plan.
8. The first installment is called **« Acompte »** and the **last** one **« Solde »** everywhere (PDF, mails and
   their token labels, fiche card, expected receipts, home page, ledger, links), even with the general acompte off; the
   ones between are « 2e échéance » … (EN: « Deposit », « Balance », « 2nd instalment » …). This holds for every plan,
   2 to 12 installments, born from a devis or from the fiche. The name is derived from the installment's number and the
   plan's count by one server helper, never stored. *(Amended 2026-12-17, Adrien: the last one was « 3e échéance ».)* **Exception — the installment mails** (installment request, upcoming notice, overdue reminder: `installmentLabel` and `installmentSchedule`) name the first one « échéance 1 » (EN « instalment 1 »), never « acompte »; the last stays « solde ». *(Amended 2026-12-18, Adrien.)* It is what holds the dates: the PDF and mails say it once, in the one sentence of
   [deposit-blocks-the-dates.md](deposit-blocks-the-dates.md) rule 28 (« Tant que l'acompte n'est pas réglé, vos dates ne sont pas bloquées… »).
9. The same date rule replaces `direct-installments` rule 10 for a plan created from the fiche: anchor `A`
   = the creation day, the N−1 other installments at `A + round(k·T/N)`. Count still editable 2–12.

### 3.3 The devis PDF and the quote mail

10. The « MODALITÉS DE RÈGLEMENT » block shows, when installments are offered, **two numbered choices**:
    - « **Option 1 — Paiement intégral** : X € jusqu'au <A> (rule 29 of deposit-blocks-the-dates). Libellé du virement : `<n°> INTEGRAL` »;
    - « **Option 2 — En 3 fois** » with three rows (Acompte / 2e échéance / Solde: amount, date,
      libellé `<n°> ACOMPTE`, `<n°> ECH2`, `<n°> SOLDE`), the rows' dates read « jusqu'au <date> »; the dates sentence of rule 8 is said once for the whole block (not under each choice), then: « Pour choisir le
      paiement en 3 fois, réglez simplement l'acompte avec son libellé, ou dites-le-nous. »
    Without installments, the block shows Option 1 alone (no « Option 1 » heading). The bank block keeps
    IBAN/BIC. `<n°>` is the devis number (`2026-12-004`).
11. FR and EN labels (`devisPdfLabels.js`), same layout rules as `devis-pdf-row-layout`.
12. The quote mails (`site_quote`, and the operator's devis mail) carry the same two choices, each with a
    Qonto link (« Payer la totalité », « Payer l'acompte ») and a **bank-transfer block** (IBAN, BIC, the
    libellé to write). `site-quote-email` rule 14e's « Contactez-nous » line is replaced by this block.
    *(Amended 2026-12-18: each link now sits under the option it pays, rule 6a — see [devis-send-by-email](../devis/devis-send-by-email.md).)*
13. **Every mail that asks for money** (`deposit_request`, `full_request`, `balance_request`,
    `installment_request`, the reminders, the two new mails of §3.6) offers both ways: the Qonto link
    when the plugin is connected, and the bank-transfer block with the libellé of that very payment
    (`{{#if bankTransfer}}`, variables `bankIban`, `bankBic`, `bankAccountName`, `transferReference`).

### 3.4 Transfer references

14. A reference is `<number> <SUFFIX>`, number = the devis number for a stay born from a devis (kept after
    conversion: the guest already has it), otherwise the reservation number. Suffixes: `INTEGRAL`,
    `ACOMPTE`, `ECH2` … `ECHn`, `SOLDE`. In a plan, installment 1 is `ACOMPTE`, the last one `SOLDE`, the
    others `ECHn` *(amended 2026-12-17: the last one was `ECHn`)*.
15. The matcher reads a reference **tolerantly**: case and accents ignored, the blocks of a **devis number**
    split by one or more separators (hyphen, space, dot, slash, underscore: `2026 12 004 ech 2` matches),
    anywhere in counterparty, label, reference or note. A devis number `AAAA-MM-###` restarts every month
    like the reservation number `AAAAMM###`, so the **compact digit form never matches a devis number**
    (`202612004 ECH2` is a reservation number, not the devis). The text is read tokenised: the number and the
    suffix are each bounded, a neighbouring digit block (`VIR 12 2026-12-004 ACOMPTE`, `2026-12-004 450,00`,
    `2026-12-004 ECH2 1500EUR`) never glues onto either, and `ECHn` takes one or two digits. A reservation
    number keeps its compact match.

### 3.5 Recognising the guest's choice

16. A Qonto credit whose text carries the number of an **open devis** and whose amount equals, to the
    cent, either the devis total or its Acompte, is **certain**:
    - total → convert the devis (`devisModel.convertToReservation`), record the paiement intégral; when the
      converted stay keeps an acompte, the credit is linked to two rows, deposit then balance, split on the
      stored amounts (like the paid « full » link), both marked paid;
    - acompte → convert, create the three-installment plan of rule 6 (dates and amounts **as printed**),
      record installment 1 paid. The printed offer (`quoteOfferSnapshot`) is recorded when the devis is
      **sent**: the status set to « sent », or a quote mail the SMTP **accepted** (never before: a failed send
      leaves the offer the guest holds untouched); a PDF download only records a first
      snapshot when none exists, never rewrites the one the guest holds. When the printed Acompte date is
      before the conversion day, the amounts stay as printed and the dates are drawn again from the
      conversion day with the same rule (anchor today, A + round(k·T/N)), so no
      installment is born overdue and none shares a day with another (`direct-installments` rule 3: N
      installments need N days before the arrival). Three days or more: three installments; two days: two
      (the last takes the amounts of the dropped ones); closer than that, no plan can be built and the devis
      answers `no-offer` (rule 19's home row).
    The credit is reconciled on that row (`auto = 1`). **« Défaire »** takes the credit link and the paid mark
    back (installment 1 or the solde returns to unpaid, the line is discarded so it is never confirmed again);
    the reservation and its plan stay — a conversion is a real stay, the operator cancels or deletes it from its
    fiche if the credit was a mistake. The home row « Devis confirmés » stays its 7 days.
17. A paid Qonto link on a devis does the same: the « Payer la totalité » link → full; the « Payer
    l'acompte » link (`payment_links.type = 'installment-deposit'`) → convert + plan + installment 1 paid.
    That link charges installment 1 of the offer as it stands: a re-price of the devis (or an offer that no
    longer exists) **retires** the open link like the others (`amount-changed`), and converting the devis by
    hand withdraws it too (`settled`, deactivated at the provider): paid later it would land on a stay with
    no Acompte to mark. A link paid anyway whose amount is no longer installment 1 of the current offer, or
    on a devis re-priced since its printed offer, is **not** converted: the money goes to the home row of
    rule 19 (reason « Le devis a changé depuis son envoi », not confirmable) and the operator is told.
18. The amount decides the choice; the suffix only confirms it. A credit with the devis number but another amount, or with the right amount and the guest's name but no
    number → **not** converted; a home row « Virement à rattacher à un devis » proposes it (one click
    « Confirmer », which runs rule 16). The guest's name is matched as **whole words** (« Martin » never matches « MARTINEZ »).
19. A certain match is not converted, and goes to the same home row with its reason, when: the dates are
    no longer free, the devis was refused or deleted. A credit whose reference carries a devis number that no
    row holds any more (deleted) becomes a home row « Le devis n'existe plus » (never confirmable; it leaves
    when its credit is reconciled). An **expired** devis whose dates are still free
    **is** converted (the guest paid what they were shown).
20. Every automatic conversion adds a home row **« Devis confirmés »** (info, one per devis, 7 days):
    « Devis 2026-12-004 — Martin — confirmé par l'acompte (paiement en plusieurs fois) » / « … paiement intégral », opening
    the new reservation, plus a push and an operator e-mail on `stay-payments`. The confirmation mail to
    the guest follows `reservation_confirmation`'s send mode (unchanged).
21. On a reservation with a plan, a credit carrying `ECHn` (or the amount of the next unpaid installment
    and the guest's name) is matched to installment n; `SOLDE` is matched to the plan's **last** installment;
    `ECHn` or `SOLDE` + exact amount is certain and auto-confirmed. `ECHn` naming the last installment still
    matches it (a devis printed before 2026-12-17 says `ECH3`).
    The stay keeps the number of its devis (rule 14): the matcher reads the reference of a converted stay with
    that number, tolerantly (rule 15).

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
27. Each is sent **once per installment** (occurrence key `installment:<id>`), by the 08:00 pass, which runs
    **after** the morning bank sync and auto-reconciliation. Not sent if the installment is paid, the stay
    is cancelled, the guest has arrived, the plan was removed, or the due date moved past today+7 (upcoming)
    / is no longer 3 days past (overdue). `installment_upcoming` is sent at most once per installment
    whatever its date; `installment_overdue` re-arms on a new due date, in the automatic ledger and in the
    « Manuel » queue alike. A mail the operator sent by hand (« Manuel ») counts as sent.
28. Each mail creates (or reuses) the installment's Qonto link at send time (`ensureInstallmentLink`).
29. No automatic cancellation for non-payment (unchanged).

### 3.8 Production setup (done by Claude after the release, with Adrien's go)

30. Set general « Acompte » off and « Proposer le paiement en 3 fois » on through the API. The per-logement
    `depositEnabled` stays as is. The three upcoming direct stays keep their sold J-30 due dates (rule 3).

    > **Sans test** — production setup done through the settings API after the release, with Adrien's go: no code.

**Edge cases:**
- Arrival less than 3 calendar months after the anchor → only paiement intégral (rule 5).
- Two devis for the same guest and amount, no number in the transfer → never certain (rule 18).
- A credit equal to Acompte + ECH2 with the `ACOMPTE` reference → amount decides: not certain, home row.
- Guest pays the full amount after the acompte → plan stays; extra money follows `direct-installments`
  rule 33 (plan covered).
- Devis re-priced after sending (rule 7 of `direct-installments`): the plan created at conversion uses the
  amounts **printed on the offer last sent** (dates drawn again if already past, rule 16); if the devis total changed since, the match is not certain.
- English devis: references are language-neutral; labels in English.
- A voucher held on the quote is released at conversion by the Acompte (the plan ignores prepaid money; `unpaid-quote-releases-voucher-and-code` rule 8).

31. **One word, one amount in a devis's « Paiements » block (2026-12-26, loop dec3 money-9, owner decision).** While the devis offers its installments (`paymentOffer.installments` set), the single-payment line of the fiche's ledger and of the summary reads « Paiement en une fois » (never a second « Solde » beside the plan's last installment), the summary drops an « Acompte 0,00 € » line, and the sentence « Tant que l'acompte n'est pas réglé… » in the « Règlement » block is captioned « Mention imprimée sur le devis ». The PDF is unchanged. Tests `devis-ledger-single-payment-label.unit.test.js`, `PricingSummary.single-payment.test.jsx`, `QuoteSettlementBlock.caption.test.jsx`.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/database.js` / ~~`server/src/migrations/directPaymentMigration.js`~~ | | T / C | `app_settings.directDepositEnabled`, `quoteInstallmentsEnabled`, `reservations.quoteOfferSnapshot`; the general switch starts ON where a logement already asks an acompte (lot 1). `payment_links` type `installment-deposit` and the `devis_payment_events` table (lot 2). |
| `utils/` | `server/src/domains/pricing/utils/quoteInstallmentOffer.js` | C | Pure: anchor, room rule, the three dates and amounts, the whole offer `{ full, installments }` (rules 5–9; lot 1) |
| `utils/` | `server/src/domains/pricing/utils/transferReference.js`, `server/src/domains/reservations/utils/stayTransferReference.js` | C | Build and tolerantly parse references (rules 14–15); the number of a stay (devis number when born from a devis) (lot 1) |
| `utils/` | `server/src/domains/settings/utils/directPaymentPolicy.js` | C | `isGeneralDepositOff(db)`, `areQuoteInstallmentsEnabled(db)`: the one reader of the two settings (lot 1) |
| `server/src/domains/pricing/utils/pricing/` | `server/src/domains/pricing/utils/pricing/schedule.js`, `server/src/domains/pricing/utils/pricing/steps/clock.js`, `server/src/domains/pricing/utils/pricing/steps/schedule.js`; `server/src/domains/reservations/ports/settingsProvider.js` | T | General acompte step (below sold schedule and paid acompte), paiement intégral due on `validUntil` (never before today) / booking day, stored date kept; the setting read as the schedule component's global key `directDepositEnabled` (rules 3–4; lot 1) |
| `utils/` | `server/src/domains/payments/utils/publicPaymentMode.js`, `server/src/domains/devis/models/devisModel.js`, `server/src/domains/devis/models/devisScheduleModel.js`, `server/src/domains/devis/models/devisConversionModel.js` (`resolvePaymentSchedule`, `convertedSchedule`, `paymentOfferOf`, `recordOfferSnapshot`) | T | The website, the devis read and the conversion agree with the engine; `paymentOffer` on `GET /api/devis/:id`; the snapshot of the offer printed (lot 1) |
| `utils/` | `server/src/domains/pricing/utils/installmentPlan.js`, `server/src/domains/payments/controllers/installmentsController.js` | T | Default dates from the anchor rule, `maxCountFor` = days to arrival (rule 9); `settlement`, `label`, `reference` on the card payload (rules 8, 22–23) |
| `utils/` | `server/src/domains/devis/utils/devisPdf.js`, `server/src/domains/devis/utils/devisPdfLabels.js` | T | Two-choice payment block, references (rules 10–11) |
| `utils/` | `server/src/domains/emails/utils/emailContextBuilder.js`, `server/src/domains/emails/utils/templateTokens.js` | T | `bankTransfer` block, references, quote offer variables, two link slots (rules 12–13) |
| `utils/` | `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js`, ~~`server/src/migrations/migrateTransferBlocks.js`~~ | T / C | Transfer block added to the six money templates; `site_quote` copy (two choices); boot migration rewrites only a template still equal to the previous default. The two installment templates (lot 2) are `installment_upcoming` and `installment_overdue`. |
| `utils/` | `server/src/domains/emails/utils/autoSendPolicy.js`, `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js` | T | Two named exceptions (rule 26): `installment_upcoming` / `installment_overdue` shipped `auto`, event-triggered for the date-driven pass, arming the 08:00 pass; `installmentLabel` chip |
| `utils/` | `server/src/domains/payments/utils/installmentNoticeRunner.js`, `server/src/domains/emails/utils/emailAutoSendScheduler.js`; `server/src/domains/emails/controllers/emailsController.js` | C / T | 08:00 pass for upcoming / overdue (rules 24–28): plan of the day, ledger key `installment-<id>:<template>:<due date>` (a moved date re-arms), `auto` sends with the link made at the send, `manual` fills the « à valider » queue (also on every read of the pending list); the controller treats the two like `installment_request` (installment, link, reference) |
| `utils/` | `server/src/domains/devis/utils/devisPaymentConfirmation.js` | C | One entry point: judge (amount decides, refused, repriced), convert, full or plan as printed, mark paid (or leave it to the reconciliation's writer), `devis-confirmed` event, operator notice and guest confirmation (rules 16–20) |
| `utils/` | `server/src/domains/devis/utils/quoteTransferMatching.js` (SDK core module) | C | What a credit says about the open devis: `decide` → certain / proposals with reasons (rules 16, 18–19); the plugin's door to the entry point |
| `utils/`, `models/` | `server/src/domains/pricing/utils/quoteInstallmentDeposit.js`, `server/src/domains/payments/utils/paymentRequestService.js` (`ensureInstallmentDepositLink`), `server/src/domains/payments/utils/publicDevisPaymentLink.js`, `server/src/domains/emails/utils/siteQuoteMail.js`, `server/src/domains/emails/controllers/emailsController.js` | T / C | The `installment-deposit` link of a devis (installment 1 of the offer, VAT basket of its share), minted with the quote mail beside the full link; `fullPaymentLink` / `depositInstallmentLink` slots and their flags; own placeholder in the operator's preview |
| `utils/`, `models/` | `server/src/domains/payments/utils/paymentPollRunner.js`, `server/src/domains/payments/models/paymentLinksModel.js`, `server/src/domains/payments/utils/paymentNotices.js`, `server/src/domains/payments/utils/paymentsReceived.js` | T | A paid `installment-deposit` link goes through the entry point; deposit / full conversions record their home row; `retireSettled` withdraws the links a plan or a paid choice makes unpayable |
| `server/src/plugins/online-payment/reconciliation/` | `server/src/plugins/online-payment/reconciliation/expectedReceipts.js`, `server/src/plugins/online-payment/reconciliation/matcher.js`, `server/src/plugins/online-payment/reconciliation/controller.js`, `server/src/plugins/online-payment/reconciliation/routes.js` | T | Stays carry the devis number in their brief; `ECHn` points at the n-th row; after each read the devis pass confirms certain credits and stores the proposals; `POST /devis-match/:creditId/confirm`; `morning.before-notices` answered by the morning read |
| `utils/`, `models/`, `controllers/`, `routes/` | `server/src/domains/devis/utils/devisPaymentsHome.js`, `server/src/domains/devis/models/devisPaymentEventsModel.js`, `server/src/domains/dashboard/utils/dashboardAttention.js`, `server/src/domains/dashboard/controllers/dashboardController.js`, `server/src/domains/dashboard/routes/dashboard.js` | C / T | Home subjects `devis-confirmed`, `devis-transfer-to-link` (every word server-side) |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/index.js`, `server/src/plugins/sdk/coreModules.json`, `server/src/plugins/sdk/coreModuleHistory.json`, `server/src/plugins/sdk/eventBus.js`, `server/src/plugins/sdk/version.js` | T | SDK 2.80.0: core module `quoteTransferMatching`, event `morning.before-notices`; online-payment 1.17.0 |
| `utils/`, `controllers/` | ~~`server/src/migrations/devisPaymentsMigration.js`~~; `server/src/domains/catalogue/controllers/propertiesController.js` | C / T | Boot: `payment_links.type` CHECK widened from its own definition, `devis_payment_events`; `GET /api/properties/limits` carries `generalDepositOff` for the new-logement form |
| `controllers/` | `server/src/domains/settings/controllers/settingsController.js`, `server/src/domains/settings/utils/settingsResponse.js`, `server/src/domains/settings/models/settingsModel.js`; `server/src/domains/catalogue/controllers/propertiesController.js`, `server/src/domains/reservations/controllers/reservationsController.js` | T | The `directPayment` settings group (two switches); `generalDepositOff` on the property and reservation payloads and on the live quote (lot 1) |
| `server/src/domains/emails/utils/emailAutoSendScheduler.js` | | T | Order of the 08:00 pass: `morning.before-notices` (the plugin's bank read and automatic reconciliation, awaited) → installment notices |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/settings/` | `client/src/pages/settings/EstablishmentSettingsPage.jsx` | T | Section « Règlement des séjours directs » (two switches) |
| `client/src/components/property/` | `client/src/components/property/PropertyPaymentTab.jsx` | T | Hide acompte block when general acompte off |
| `client/src/components/reservation/` | `client/src/components/reservation/FinanceSection.jsx` | T | Hide « Sans acompte » when general acompte off |
| `client/src/components/reservation/` | `client/src/components/reservation/InstallmentPlanCard.jsx` | T | « Règlement : Paiement intégral / En 3 fois » header; « Acompte » label; references |
| `components/` | `client/src/components/attentionSubjects.js`, `client/src/components/DevisConfirmedAlert.jsx`, `client/src/components/DevisTransferToLinkAlert.jsx` | T / C | Two home subjects: lines as the server writes them, « Confirmer » / « Ouvrir le devis » (44 px targets, stacked on mobile) |
| `client/src/components/property/` | `client/src/components/property/PropertyPaymentTab.jsx` | T | The new-logement form reads `limits.generalDepositOff` (follow-up of lot 1) |

Consumes `ToggleRow`-style settings rows, `StatusBadge`, existing card components. No computation on the client.

### 4.3 API

- `GET/PUT /api/settings`: `directDepositEnabled`, `quoteInstallmentsEnabled` (booleans).
- `GET /api/devis/:id`: `paymentOffer { full: {amount, dueDate, reference}, installments: null | [{label, amount, dueDate, reference}] }`.
- `GET /api/dashboard/attention`: subjects `devis-confirmed`, `devis-transfer-to-link`.
- `GET /api/dashboard/devis-confirmed`, `GET /api/dashboard/devis-transfer-to-link`: `{ alerts: [...] }`, every word written by the server.
- `POST /api/payments/reconciliation/devis-match/:creditId/confirm` `{ devisId, choice: 'full'|'installments' }` (the plugin's own mount; the spec first wrote
  `/api/reconciliation/…`): 200 `{ ok, reservationId, choice }`; 422 `DEVIS_NOT_CONFIRMED` with `reason` when the amount is not the one of that choice, the dates
  are taken, the devis is refused or gone; 409 when the credit is already reconciled.
- `GET /api/properties/limits` also carries `generalDepositOff`.

## 5. Data model

- `app_settings.directDepositEnabled INTEGER NOT NULL DEFAULT 0`, `quoteInstallmentsEnabled INTEGER NOT NULL DEFAULT 0`.
  Migration: `directDepositEnabled = 1` if any property has `depositEnabled = 1`, else 0 (no behaviour change on install).
- `reservations.quoteOfferSnapshot TEXT` (JSON of the offer last printed/sent, rule « devis re-priced »).
- `payment_links.type` accepts `'installment-deposit'` (CHECK rebuilt from the stored definition at boot; indexes and triggers kept; a superset: the previous release still runs).
- `devis_payment_events (id, devisId, kind 'confirmed'|'transfer-to-link', reservationId, creditId, choice, amountCents, reason, detail JSON, createdAt, resolvedAt, UNIQUE(kind, devisId, creditId))`
  — the smallest persistence of the two home subjects. `confirmed`: one per devis, shown 7 days. `transfer-to-link`: one per (credit, devis), open until the credit is reconciled
  or set aside, or the devis is converted or gone. No FK: a deleted devis keeps its row (reason `deleted`), without buttons.
- Ledger of the notices: `guest_email_sends.dedupKey = installment-<id>:<template>:<due date>`; `email_manual_queue` rows keyed `installment:<id>` (the key of `installment_request`).
- No new installment table; `reservation_installments` unchanged.

## 6. UI / UX

See the summary page. Settings: two switches with a one-line consequence each. Fiche: « Règlement » chip
in the installment card header. Mobile: the card stacks; switches full width; PDF unchanged by device.

## 7. Test plan

- Server unit, **lot 1 (done, 63 tests)**: `quoteInstallmentOffer.unit.test.js` (10: anchor, room rule, rounding, dates), `installments-three-months.unit.test.js` (7, 2026-12-14: 3-month rule, month-end clamp, fiche refusal, existing plan, conversion), `transferReference.unit.test.js` (6: tolerant parse),
  `generalDeposit.unit.test.js` (11: precedence, sold schedule kept, paid acompte kept, due dates), `quote-payment-offer.unit.test.js` (7: stored devis, offer, conversion, snapshot),
  `settings-direct-payment.unit.test.js` (5: group, response, migration), `email-context-bank-transfer.unit.test.js` (7: transfer block, offer variables, link slots),
  `transfer-blocks-migration.unit.test.js` (4), `installment-plan-references.unit.test.js` (5: settlement, Acompte, references), `devis-pdf-payment-block.unit.test.js` (8: block shapes FR/EN, render).
  Existing suites amended: `direct-installments*.unit.test.js` (rule 9 dates), `pricing-schedule`, `pricing-input-loader`, `payment-link-valid-until-*`, `site-quote-email` (rule 14e), the VAT golden.
- Server unit, **lot 2 (done)**: `devis-payment-confirmation.unit.test.js` (9: full, Acompte as printed, wrong amount, dates taken, link over a clash, expired, refused / deleted / converted, repriced, markPaid false),
  `quote-installment-deposit-link.unit.test.js` (6: mint with VAT basket, reuse / no offer, paid by the poll, paid twice, quote slots, CHECK migration),
  `reconciliation-devis-matching.unit.test.js` (13: certain full / Acompte, tolerant read, amount decides, suffix mismatch, name-only + « Confirmer », wrong choice, dates taken, refused / expired, « Défaire », `ECHn` certain, next unpaid probable, two devis),
  `installment-notice-runner.unit.test.js` (8: policy, plan of the day, once, exclusions, re-arm, manual queue, content FR / EN with link and transfer block, no provider),
  `devis-payment-home-subjects.unit.test.js` (5), `property-limits-general-deposit.unit.test.js` (1), `quote-installment-plan-dates.unit.test.js` (rule 9).
- Server unit, **accounting end to end**: `online-payment/tests/quote-payment-accounting.e2e.unit.test.js` (7: full transfer = one balanced sale on the credit day with the VAT split and tax of the stay marked paid by hand; full credit on a stay keeping an acompte = deposit + balance once each; Acompte then `ECH2` / `ECH3` in later months = each installment on its credit day, Σ = the stay; the plan's tax declared at the stay month with 2 and 3 unpaid (`direct-installments` rule 51); « Défaire » on a full and on an Acompte credit; the `installment-deposit` link paid = installment 1 dated the next day like the Acompte credit, `journal-on-bank-credit-day` rule 12).
- Server unit, **review fixes 2026-12-14**: `quote-installment-deposit-reprice.unit.test.js` (4: re-price retires the Acompte link, manual conversion withdraws it, a stale paid link goes to the home row, a holding link converts),
  `quote-installment-conversion-room.unit.test.js` (3: no two installments on one day, amounts folded, 2 days → two installments / 1 day → `no-offer`),
  `site-quote-snapshot-after-send.unit.test.js` (2: failed send keeps the snapshot, accepted send records it), `installment-notice-once.unit.test.js` (4: notice once, reminder re-arms, hand-sent counts, « Manuel » re-arm),
  `reconciliation-devis-deleted.unit.test.js` (3: `deleted` proposal, existing devis never deleted, home row kept); `installment-notice-runner.unit.test.js` (the moved-date test now says once).
- Server unit, **review fixes**: `transferReference.tokens.unit.test.js` (4: compact devis number never matches, reservation number compact, separators, neighbouring digits),
  `reconciliation-devis-compact-number.unit.test.js` (2: `202612004 ECH2` neither proposes nor converts; separated and printed forms still do),
  `reconciliation-devis-full-with-deposit.unit.test.js` (1: a full credit on a stay keeping an acompte links deposit + balance), `quote-transfer-name-match.unit.test.js` (2: whole-word name), `general-deposit-moved-arrival.unit.test.js` (2: stored date kept, arrival moved),
  `devis-offer-snapshot-lifecycle.unit.test.js` (4: first snapshot kept on download, recorded on « sent », stale dates redrawn, dates kept when still future).
- Client lot 2: `DevisConfirmedAlert.card.test.jsx` (2), `DevisTransferToLinkAlert.card.test.jsx` (4), `PropertyPaymentTab.general-deposit.test.jsx` (+1, new-logement form).
- Client, **lot 1 (done, 18 tests)**: `SettingsDirectPaymentSection.test.jsx` (7), `PropertyPaymentTab.general-deposit.test.jsx` (3), `FinanceSection.general-deposit.test.jsx` (3), `InstallmentPlanCard.settlement.test.jsx` (5).
- E2E: not added — the reconciliation, the entry point and the runner are covered end to end by the server suites above on the real schema; the cards by the client suites (a simulated bank credit needs the Qonto connection, absent from the E2E server).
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

**Resolved while implementing lot 2 (2026-12-13, Claude, within the approved rules):**
16. « Refused » is any `devisStatus` in `refused | declined | rejected | cancelled` (the codebase has none yet, the guard is ready); a devis deleted between the match and the conversion answers `deleted`.
17. A devis with no printed snapshot is judged on its live offer; one whose total moved since the snapshot answers `repriced` (never certain, goes to the home).
18. A credit that names several devis by number is never certain (`ambiguous`); a suffix that contradicts the amount (`INTEGRAL` on the Acompte, `ACOMPTE` on the total, `SOLDE`, `ECHn`) is a proposal (`suffix`).
19. « Confirmer » is offered only when the amount makes a choice and nothing blocks (not for `amount`, `dates-taken`, `refused`, `deleted`); the operator's confirmation refuses a choice the amount does not make.
20. The paid-link road keeps its own confirmation and notice (the poll's); the full / deposit links keep their existing effect (conversion allowed over a clash, the clash flagged) and only record the home row — the entry point is the one door for `installment-deposit` links and for transfers.
21. The reminder is sent for the 3 days that follow the 3rd day (catch-up) — never for an older plan; the notice from 7 days before the due date up to the day before. Ledger key = installment + template + due date.
22. The 08:00 pass awaits the plugin event `morning.before-notices` (the plugin reads the account and confirms its certain matches) before the installment runner; without the plugin the runner just runs.
23. The two templates are `EVENT_TRIGGERED` for the date-driven pass and queue; a « Manuel » one is queued explicitly (`email_manual_queue`, key `installment:<id>`) by the pass and on every read of the pending list.
24. The route is the plugin's own: `POST /api/payments/reconciliation/devis-match/:creditId/confirm`.

**Resolved after review (2026-12-14, Claude, within the approved rules):**
25. Installments redrawn at conversion (rule 16) follow `direct-installments` rule 3: 3 installments from three days before the arrival, 2 with two days (amounts 2 and 3 folded into the last), and none closer: the entry point answers `no-offer` (the paid link or the credit goes to the home row, nothing converted). Chosen over bumping dates past the arrival, which would print a plan no fiche could hold.
26. A paid « Payer l'acompte » link the current offer no longer matches is judged like a transfer `repriced` (rule 17); its home row is keyed `link:<id>` and leaves when its devis is converted.
27. A deleted devis has no row: the home row carries `devisId` 0 and the number in its detail (rule 19).
28. « Manuel » overdue re-arm is read from `email_log.sentAt` against the reminder's day (due + 3), so the queue key stays `installment:<id>` (read by the installment request resolver).

**Resolved (2026-12-14, Adrien):**
29. Paiement échelonné only when the arrival is **more than 3 calendar months away** (`addMonths(anchor, 3) ≤ startDate`), otherwise paiement intégral only: the devis offer (rule 5, replacing the 30-day room) and the fiche's plan creation (`direct-installments` rule 3a). An existing plan stays and stays editable; a printed devis keeps its installments at conversion (rule 16).

**Resolved (2026-12-17, Adrien):**
30. The last installment of every plan is named « Solde » and its transfer reference ends in `SOLDE` (rules 8, 10, 14, 21);
    `ECHn` on the last one keeps matching for the devis already sent. Token names (`quoteInstallment3…`) are kept, only their labels change.

**Resolved (2026-12-13, Adrien, summary page):**
1. General acompte: one switch; off hides the logement's acompte block and the fiche's « Sans acompte » (rules 1–2).
2. Paiement intégral due on the devis's `validUntil` (booking day outside a devis) (rule 4).
3. Three equal thirds, whole euros, on the devis; adjustable afterwards on the fiche (rule 7).
4. Installments offered when the arrival is ≥ 30 days after the anchor (rule 5) — *replaced 2026-12-14, see below.*
5. References `<n°> ACOMPTE · ECH2 · ECH3 · INTEGRAL` (rule 14).
6. Notice 7 days before each installment (rule 24).
7. Notice and reminder ship `auto`, switchable to Manuel (rule 26).
8. Right amount without the devis number → home row, one-click confirm (rule 18).
9. Expired devis paid with dates still free → converted (rule 19).
10. The three upcoming direct stays keep their sold J-30 dates (rule 30).
