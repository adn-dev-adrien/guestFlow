# Payment schedule — deposit at booking, balance at J-30, cancellation for non-payment

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/payment-schedule-and-cancellation` _(Claude-managed)_ |
| **Created** | 2026-08-19 |
| **Author** | Adrien |
| **Related PR** | #451 |
| **Amended** | 2026-08-20 — §3.7 rewritten (no automatic payment email); amendment status `Implemented` |

> **Reviewed 2026-11-26 (rule-by-rule money audit).** Rule 15 now names the seventh row state (`installment_overdue`) and rule 44 the
> full `PAYMENT_STABLE_KEYS` list; every other rule matches the code.

---

## 1. Context

GuestFlow already splits a direct booking into an **acompte** and a **solde**, but the two due dates
are both derived from the **arrival date**:

```js
// utils/pricing.js:1966-1970
const depositDueDate = depositDisabled ? null : addDaysToIsoDate(startDate, -property.depositDaysBefore); // 30
const balanceDueDate = addDaysToIsoDate(startDate, -property.balanceDaysBefore);                          // 7
```

Three consequences, all visible in daily operation:

1. **The acompte is not tied to the booking act.** A stay booked 11 months ahead has an acompte due
   10 months later; a stay booked 20 days ahead has an acompte due date *in the past*. The acompte
   is what turns an option into a commitment — it must be due when the guest books, not when the
   stay approaches.
2. **The solde lands too late to react.** `balanceDaysBefore = 7` leaves no room: by the time an
   unpaid solde is noticed, the stay is 6 days away, the dates cannot be resold, and no cancellation
   is realistically possible.
3. **Nothing is ever chased.** `computePaymentStatus`
   ([paymentStatus.js:30-31](../../server/src/domains/payments/utils/paymentStatus.js#L30-L31)) already computes
   `depositOverdue` / `balanceOverdue`, but **no screen consumes them**: rule 3 of
   [dashboard-collection-alert.md](../planning/dashboard-collection-alert.md) deliberately excludes acompte and
   solde from the dashboard's red signal ("chasing a late direct-booking balance belongs to the
   Finances page"), and the Finances page only *lists* a « Reste à payer » — it never says *late*.
   An unpaid direct booking can therefore reach its arrival date without a single alert.

What already exists and is reused rather than rebuilt:

- **Payment links + request emails.** [`paymentRequestService`](../../server/src/domains/payments/utils/paymentRequestService.js)
  mints a Qonto link and sends `deposit_request` / `balance_request`
  ([defaultEmailTemplatesRegistry.js:394-424](../../server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js#L394-L424)).
- **A daily solde pass.** [`balanceRequestRunner`](../server/src/utils/balanceRequestRunner.js) already
  emails the solde request at `balanceDueDate` — but **only** for reservations whose acompte was paid
  online (`payment_links.type = 'deposit' AND status = 'paid'`), i.e. only the public-website funnel.
- **Two scheduling anchors for templates.** `email_templates.anchor` ∈ `start` | `validUntil`
  ([emailLogModel.js:77-134](../../server/src/domains/emails/models/emailLogModel.js#L77-L134)).
- **A cancellation-indemnity register.** [cancellation-compensation.md](cancellation-compensation.md)
  shipped `cancellation_compensations`, the `75880000` / VAT-0 % settings, the dashboard card and the
  accounting entry (`direction: 'compensation'`). It was built for the money a *platform* pays back —
  but a **retained acompte after a désistement has exactly the same legal nature** (indemnity, outside
  the scope of VAT — CJUE *Société thermale d'Eugénie-les-Bains*, C-277/05, already cited in
  [database.js:1142-1148](../../server/src/database.js#L1142-L1148)).
- **An « avoir » register.** [reservation-refunds.md](reservation-refunds.md) books a dated credit
  note that mirrors an encaissement (`direction: 'refund'`) without touching the sale.

**Arbitrages taken with Adrien on 2026-08-19** (questionnaire):

| Subject | Decision |
|---|---|
| Acompte due date | **Booking date + N days**, N configurable per property, default **7**. |
| Cancellation | **Never automatic** — the dashboard proposes it, the operator confirms in one click. |
| Cancelled reservation | **The row survives** (kind flips to `cancelled`); the platform flow's DELETE is not reused. |
| Retained acompte | **Full requalification**: an avoir cancels the séjour encaissement, an indemnity card re-credits it in `75880000` VAT-free, at the cancellation month. |
| Late booking (< 30 days) | Acompte **and** solde immediately due. |
| Emails | Acompte request at booking, acompte reminder at its due date, solde reminder after J-30, cancellation notice — all four wired. ⚠️ **Superseded on 2026-08-20 — see the amendment below.** |

**Amendment taken with Adrien on 2026-08-20 — no money email leaves on its own:**

| Subject | Decision |
|---|---|
| Payment emails | **Never sent automatically.** The four money emails (acompte request, acompte reminder, solde request, solde reminder) are *proposed* by GuestFlow and *sent by the operator*. No cron may put a euro in a guest's inbox. |
| Cancellation | Unchanged and reaffirmed: **never automatic** (rule 12). The dashboard proposes, the operator confirms. |
| Stay emails | Untouched — the arrival reminders, the SAS and the breakfast emails keep their automatic pass. The rule is about **money**, not about email in general. |
| Duration | « Pour le moment » — the automatic pass may come back once the operator trusts the deadline data, and the manual path stays available either way. |

**Why:** a dunning email is a commercial act. The server cannot know that the acompte arrived by
transfer this morning, that the solde was settled by phone, or that a two-week delay was agreed with
the guest. A wrong reminder — or a stay cancelled on stale data — is not recoverable by a later fix,
whereas an alert waiting one day for the operator costs nothing.

## 2. Goal

Every direct booking follows one enforced payment schedule — **acompte due when the guest books,
solde due 30 days before arrival** — the dashboard raises the alert the day a payment must be asked
for and the day either deadline is missed, the operator sends every money email himself in one click,
and 7 days after an unpaid solde he can cancel the stay in one click: the dates go back on sale, the
acompte is kept as an indemnity, and the books say so correctly.

## 3. Functional rules

### 3.0 Scope

1. Everything in this spec applies to **direct-channel reservations only**
   (`isDirectChannel(platform)`, [platformNameFormat.js:62](../../server/src/domains/calendar/utils/platformNameFormat.js#L62))
   with `kind = 'reservation'`. Platform bookings (Airbnb / Booking / Lodgify…) are settled by the
   platform after the stay and carry no acompte
   ([accounting-platform-commission-and-no-deposit.md](../accounting/accounting-platform-commission-and-no-deposit.md));
   they never produce a deadline alert, a dunning email or a cancellation proposal.
2. A reservation with `depositDisabled = 1`
   ([disable-deposit-per-reservation.md](disable-deposit-per-reservation.md)) has no acompte step:
   rules 3-6 are skipped, the whole pre-arrival amount rides the solde and rules 7+ apply unchanged.

### 3.1 Acompte — due at booking

3. **`depositDueDate = bookingDate + property.depositDueDays`**, where `bookingDate` is the date part
   of the reservation's `createdAt` and `depositDueDays` is a new per-property setting, **default 7**.
   It replaces `depositDaysBefore`, which is removed: the acompte is no longer derived from the stay.
4. **The acompte due date is frozen at creation.** Once stored it is never recomputed — moving the
   arrival dates, editing the price or re-running the pricing engine leaves it untouched. It records
   a commitment taken on the booking day, not a position relative to the stay.
5. For a **devis** (`kind = 'devis'`), `depositDueDate = validUntil` — the quote already promises the
   dates until that date. On conversion to a reservation the due date is re-derived by rule 3 from
   the conversion date, unless the acompte was already paid online (then it is left as-is).
   **Amended 2026-11-09 (D23, audit R33-DB-L1).** The conversion re-derived nothing: it copied the devis's
   dates, and that is the right behaviour — the reservation owes what the quote promised. The conversion
   keeps the devis's schedule (its acompte due on `validUntil`, then frozen by rule 4); a devis owing one
   payment under rule 56 hands the reservation that single payment, due on `validUntil` (never before the
   conversion day), and the reservation's later saves keep it while its arrival stays the one quoted.
6. `depositDueDate` is `NULL` when there is no acompte to collect (`depositDisabled`,
   `depositAmount = 0`, or a non-direct platform).
   **Amended 2026-10-28** (specs/settings/settings-input-guards.md rules 9, 11-12, 15): `depositDueDays` is a
   whole number from 0 to 30, refused (400) otherwise; 0 means « due on the booking day » (« à la
   réservation »), with no blocking (A1 = label only).

### 3.2 Solde — due 30 days before arrival

7. **`balanceDueDate = max(startDate − property.balanceDaysBefore, bookingDate)`**, with
   `balanceDaysBefore` set to **30** for both properties (new default; existing rows migrated).
8. Unlike the acompte, the solde due date **follows the stay**: it is recomputed by the pricing engine
   whenever the arrival date changes, and always clamped to never fall before the booking date.
9. **Late booking** (arrival less than `balanceDaysBefore` days away): the clamp of rule 7 makes the
   solde due on the booking day itself — acompte and solde are both immediately payable.
10. `balanceDueDate` is `NULL` when `balanceAmount = 0` (nothing left to collect pre-arrival).
   **Amended 2026-10-28** (specs/settings/settings-input-guards.md rules 10-12): `balanceDaysBefore` is a whole
   number from 0 to 60, refused (400) otherwise — no more silent fallback to 30 on a negative.

### 3.3 Cancellation deadline

11. **`cancelOn = balanceDueDate + property.cancelAfterBalanceDueDays`**, a new per-property setting,
    **default 7**. It is computed on read, never stored.
12. Reaching `cancelOn` with an unpaid solde **never cancels anything by itself**. It moves the
    dashboard row into its « à annuler » state, where the operator confirms or declines.
12bis. **A stay is never proposed for cancellation over money that was never asked for.** `cancel_due`
    additionally requires that a `balance_request` was actually sent to the guest (rule 15). Without
    it the row stays in `balance_to_request`: the to-do is « ask », not « cancel ».
13. The cancellation action is offered **only while `today < startDate`**. From the arrival day on,
    the row stays visible as an unpaid-arrival warning with no cancel button — cancelling a stay whose
    guest is at the door is not a decision the dashboard should suggest.
    **Amended 2026-10-28** (specs/settings/settings-input-guards.md rules 10-12): `cancelAfterBalanceDueDays` is a
    whole number from 0 to 60, refused (400) otherwise. **Amended 2026-11-26** (same rule 10): from **1** to
    60 — the cancellation proposal never falls on the solde's due day itself.

### 3.4 Dashboard alert

> 2026-10-19 (`specs/planning/shell-and-home-day-first.md` rules 3, 6): the card is one of the two subjects
> pinned unfolded above the day; its title, count, « N en retard · M à demander » and severity are
> built by `GET /api/dashboard/attention`, and it is drawn by `AttentionCard`.

14. A new dashboard card, « **Échéances de paiement** », lists every direct reservation with a payment
    to ask for or a missed deadline. Each row is **entirely computed server-side** (state, amounts,
    days late, whether the guest was already asked, available actions); the client only renders it.
    Since the 2026-08-20 amendment it is also the **to-do list** that guarantees no request is
    forgotten — nothing else will send one.
15. Six **guest-money** row states, most severe first (a seventh, `installment_overdue`, belongs to a plan of
    installments, rank between `balance_overdue` and `deposit_to_request`: [direct-installments.md](direct-installments.md)
    rule 22, `paymentDeadlines.js`). (The card also carries the two platform states
    `platform_payout_overdue` and `platform_amount_missing` shipped by
    [platform-payout-due-date.md](../platforms/platform-payout-due-date.md); they describe money owed *by* an OTA,
    rank below every state here, and this amendment does not touch them.) A `*_to_request` state means
    the guest **has never been asked** for that money — `requestSent` is false, i.e. no `email_log` row
    with status `sent` for the matching request template. It always wins over the `*_overdue` twin: one
    cannot be late on a request that was never made.
    | State | Severity | Condition | Copy |
    |---|---|---|---|
    | `cancel_due` | error | solde unpaid, **solde request sent**, `today ≥ cancelOn`, `today < startDate` | « Solde impayé depuis N jours — annulation possible » |
    | `unpaid_at_arrival` | error | pre-arrival amount unpaid and `today ≥ startDate` | « Arrivée non réglée » |
    | `balance_to_request` | warning | solde unpaid, solde request never sent, `today ≥ balanceDueDate` | « Solde à demander — échéance le {date} » |
    | `balance_overdue` | warning | solde unpaid, solde request sent, `balanceDueDate < today < cancelOn` | « Solde en retard de N jours » |
    | `deposit_to_request` | info | direct booking, acompte unpaid, acompte request never sent | « Acompte à demander — échéance le {date} » |
    | `deposit_overdue` | warning | acompte unpaid, acompte request sent, `depositDueDate < today` | « Acompte en retard de N jours » |
15bis. `deposit_to_request` fires **from the creation day** of the reservation, not from its due date:
    the acompte request is what turns a booking into a commitment, and the row is the only thing that
    remembers it must leave. It keeps showing after `depositDueDate` (copy gains « — échéance dépassée
    de N jours »), because the to-do is still « envoyer la demande ».
16. A reservation carrying both a late acompte and a late solde produces **one** row, in its most
    severe state, listing both amounts.
17. Row actions: « **Envoyer la demande** » on a `*_to_request` state and « **Relancer** » on the
    others — both mint a fresh Qonto link and send the matching request email through the same
    endpoint, only the label differs. Plus « **Reporter** » (snooze, rule 18), « **Annuler le
    séjour** » (state `cancel_due` only), and the row itself links to the reservation.
17ter. **The action asks for what the row is about.** `remindType` follows the row's state, not merely
    « is the solde unpaid ». It used to read `balanceUnpaid ? 'balance' : 'deposit'`, so a row titled
    « Acompte en retard » whose solde was simply not due yet sent a **solde** request — a payment link
    for the full amount, weeks early. Rare before this amendment; systematic after it, since every
    fresh booking now raises a `deposit_to_request` row whose solde is always still ahead.
17bis. **The card is the only thing that makes a payment email leave.** Every money email is one
    deliberate operator click — from this card, from the reservation page action, or from the pending
    email queue (rule 37). Nothing in `scheduledTasks.js` may send one.
18. **Snooze.** « Reporter » stores `paymentAlertSnoozedUntil = today + 7 days` on the reservation and
    hides the row until that date. It **does not move any échéance**: the emails, the PDF and
    `cancelOn` keep the contractual dates. Any payment received clears the snooze implicitly (the row
    disappears on its own).
19. The card is **hidden for a reception-only user** and its endpoint refuses that role — it carries
    amounts and client names, like the « Paiements » column
    ([reception-role-checkin-only.md](../sas/reception-role-checkin-only.md) §3.3).
20. The card renders nothing when there is no row (no empty state, same as the iCal alerts).
20bis. **Bounded list.** A stay whose `endDate` is more than 30 days in the past leaves the card. After
    a month of daily alerts the operator has seen it; the card is a to-do list, not an archive. The
    money is still visible on the Finances page and in the reservation itself.

### 3.5 Cancelling a stay

21. Cancellation is available from the dashboard row (rule 17) **and** from the reservation page's
    action bar (« Annuler le séjour »), so a phone-call cancellation follows the same path.
22. The confirmation dialog recaps: client, property, dates, total séjour, **acompte encaissé (kept)**,
    **solde impayé (written off)**, a free-text reason, and a « prévenir le client par email »
    checkbox (ticked by default when the client has an email address).
23. Confirming runs **one transaction**:
    a. a `reservation_history` entry (`eventType = 'cancel'`) carrying the reason and the amounts;
    b. `kind` flips from `reservation` to **`cancelled`**, and `cancelledAt` / `cancellationReason` /
       `cancelledBy` are stamped;
    c. when the acompte was paid, the **requalification pair** of §3.6 is written;
    d. nothing else is mutated — amounts, échéances and paid flags stay exactly as they were, because
       they are now history.
    *Reading of 2026-11-10 (audits R45-RES-L1, R45-DB-L1):* with the « Motif » left empty (it is optional), the entry
    stores the derived key (`unpaid_deposit`, `unpaid_balance`, `manual`), as `cancellationReason` does. The history
    reads it French — « Acompte impayé », « Solde impayé », « Annulation manuelle » — the stored row untouched; only
    the whole value is matched, so a reason the operator typed reads as typed (`utils/reservationAudit`). Test:
    `tests/cancel-history-reason-french.unit.test.js`.
24. **The dates are freed by construction.** Every operational query already filters
    `kind = 'reservation'` — availability check
    ([reservationsModel.js:930](../../server/src/domains/reservations/models/reservationsModel.js#L930)), calendar, planning,
    laundry, linen, breakfast, resources, SAS, iCal export, Google Calendar, email queues. A row that
    leaves `kind = 'reservation'` therefore leaves all of them at once, with no query to hunt down and
    no risk of a forgotten one still blocking the dates. The Google Calendar event is deleted
    explicitly (`googleCalendarSync.scheduleDelete`), exactly as on a real delete.
25. A cancelled reservation is **read-only**: `PUT /api/reservations/:id`, the payment endpoints and
    the SAS endpoints return **409 `RESERVATION_CANCELLED`**.
26. It stays **reachable**: its detail page opens (read-only, red « Annulée le … » banner in the action
    bar), and it is returned by the reservation search with an « Annulée » badge. It is absent from
    every list-shaped view (upcoming, planning, calendar, finance).
27. Cancelling a reservation whose acompte was **never paid** writes no avoir and no indemnity card —
    there is no money to requalify. `cancellationReason` records `unpaid_deposit`.
28. Re-cancelling an already-cancelled reservation returns **409 `ALREADY_CANCELLED`**.
29. **Un-cancelling is out of scope** (§8) — the data model keeps it possible, the UI does not offer it.

    > **Sans test** — énoncé de périmètre : il n'y a rien à prouver qu'une absence. Le modèle de
    > données garde la porte ouverte (le `kind` est une colonne, pas une suppression), et aucune
    > surface ne la propose. *(Déclaré le 2026-09-01 en mesurant la couverture.)*
29bis. Cancelling **from the reservation page** navigates back to the origin list once confirmed: the
    fiche it came from is now read-only and the operator's next move is elsewhere. Cancelling **from
    the dashboard** stays on the dashboard and refreshes the card.

### 3.6 Accounting — requalifying the retained acompte

30. The acompte was booked, on its payment date, as a séjour encaissement with hébergement VAT. That
    entry **must not move**: its month may already be in the accountant's hands. The cancellation books
    the requalification in the **month of the cancellation**, as two mirrored entries:
    a. an **avoir** (`reservation_refunds`) dated the cancellation day, whose lines reproduce the
       acompte's own buckets and VAT rates → credit client, debit revenue + VAT;
    b. a **cancellation compensation** created directly in `received`, `receivedAmount` = the acompte
       TTC, `receivedDate` = the cancellation day → debit client, credit `75880000` at VAT 0 %.
31. Net effect: the client auxiliary account nets to zero, the cash position is unchanged (no money
    moved), and the revenue is reclassified from `706xxxx` + VAT to `75880000` VAT-free — which is
    what a retained acompte legally is.
    > **Reading of 2026-11-02 (audit R14-M1, Adrien's decision « Réduire l'indemnité »).** Giving part of the
    > retained money back later is a reduction of the indemnity, not a refund of the séjour: on the cancelled
    > stay the refund takes, after any collected money the cancellation did not requalify (a paid solde, still
    > booked 706 + VAT), the rest from the indemnity — debit 75880000 at its own rate (0 %), no 706, no VAT
    > (specs/payments/reservation-refunds.md rule 48). Only money collected can go back; the never-collected remainder
    > of the stay is not refundable. Revenue and VAT stay exact, the indemnity reads what was really kept.
32. The avoir uses a **new refund method `retained`** (« Acompte conservé »), which is **book money**
    (unlike `internal`, which is off-books): it must appear in the journal. No bank movement is
    implied, and the method is never selectable in the manual refund dialog — only the cancellation
    flow writes it.
32bis. **A retained acompte is not a refund.** The `retained` avoir reverses revenue in the *journal*,
    but no money went back to the guest. Every reader that answers « how much did we give this guest
    back » — the fiche's « Remboursements » line, the finance aggregates — therefore skips it. Only
    the monthly journal read sees it. (Found in the browser: without this the cancelled fiche showed
    « Remboursements − 274,00 € », the exact opposite of what happened.)
    > **Reading of 2026-11-02 (audit R14-C1).** The fiche's payment ledger is such a reader: the `retained`
    > avoir is the row « Acompte conservé » (« Échéances conservées » for a plan), « Requalifié en indemnité le
    > JJ/MM », not « Remboursement · Rendu le … » (specs/payments/reservation-refunds.md rule 46, reading of 2026-11-02).
33. The indemnity card gets a new `origin` field: `platform` (the existing iCal flow) or
    `retained_deposit` (this flow). The Comptabilité section and the dashboard card label it
    « Acompte conservé — annulation » and link to the cancelled reservation.
34. Because a cancelled reservation still carries booked encaissements, **accounting reads keep seeing
    it**: `accountingModel.encaissementsByMonth` and the refunds-by-month read match
    `kind IN ('reservation', 'cancelled')`. This is the single, deliberate exception to rule 24 — and
    the reason the row is not deleted.
35. The Finances page (operational view) **excludes** cancelled stays. Their money is visible in
    Comptabilité, through the encaissement of the original month plus the requalification pair.

### 3.7 Emails

36. **`deposit_request` — never sent by the server.** Creating a direct reservation with
    `depositAmount > 0` raises a `deposit_to_request` row on the dashboard the same day (rule 15bis);
    the operator sends it with « Envoyer la demande », or from the reservation page's own action. The
    fire-and-forget send on `create` is **removed** together with `depositRequestOnBooking.js`. A
    reservation converted from a devis whose acompte was already paid online raises no row.
37. **`deposit_reminder` — re-anchored, and manual.** `anchor: 'depositDueDate'`, offset **0**,
    `sendMode: '`**`manual`**`'`: on the acompte due date it appears in the pending-email queue
    (`GET /api/emails/pending`), where the operator previews the rendered body and sends it or skips
    it. The auto-send cron never picks it up. Body unchanged (amount, due date, payment link, what
    happens if it stays unpaid).
38. **`balance_request` — the daily pass is removed.** `balanceRequestRunner.js` and its 08:00 cron
    are **deleted**. Its eligibility query — every direct reservation with `balanceAmount > 0`,
    `balancePaid = 0`, `balanceDueDate ≤ today` — becomes the `balance_to_request` state of rule 15,
    so the same reservations are still surfaced at J-30 whatever the booking channel was; they are
    now *shown* instead of *mailed*. One send ever per reservation is still enforced by `email_log`.
39. **`balance_reminder` — manual.** `anchor: 'balanceDueDate'`, offset **+3**,
    `sendMode: '`**`manual`**`'`: same pending queue as rule 37. States the amount, the days late, and
    the exact date on which the stay is cancelled with the acompte kept.
40. **`cancellation_notice` — new template**, event-triggered (never queued), sent when the operator
    confirms a cancellation and leaves the checkbox of rule 22 ticked. States the cancellation, the
    acompte kept as indemnity, and that the dates are back on sale.
40bis. **A reminder is only queued once the matching request was actually sent.** `deposit_reminder`
    and `balance_reminder` carry the payment link minted by their request; queuing one for a guest who
    was never asked would render a `{{paymentLink}}` that does not exist. The pending queue applies
    the same `requestSent` condition as rule 15 — until the request leaves, the dashboard's
    `*_to_request` row is the only to-do, and the reminder appears in the queue the day after.
40ter. **The pending queue must filter the channel, exactly like the cron.** PR #458 restricted the
    two payment anchors of `emailAutoSendRunner` to own channels — an Airbnb guest owes their solde to
    Airbnb, not to us. `emailLogModel.listPending` never needed that filter because both reminders were
    `auto` and never reached it; flipping them to `manual` **would reintroduce the bug through the
    other door**. `paymentAnchorBranch` therefore gains the same
    `LOWER(COALESCE(NULLIF(TRIM(r.platform), ''), 'direct')) IN (DIRECT_CHANNELS)` clause. The `start`
    anchor stays unfiltered: arrival emails are legitimate on every channel.
41. Two new template anchors are therefore supported: **`depositDueDate`** and **`balanceDueDate`**,
    in both the manual pending queue (`emailLogModel.listPending`) and the auto-send cron
    (`emailAutoSendRunner`). A reservation with a NULL anchor date is never scheduled.
42. All four respect the existing guarantees: per-reservation language
    ([email-language-fr-en.md](../emails/email-language-fr-en.md)), `email_log` dedup (one send per
    template × reservation), silent skip when the client has no email, and no send for a cancelled
    reservation.
43. New tokens for the bodies: `cancelOnDate` (the date the stay would be cancelled) and
    `retainedDepositAmount`. `depositDueDate`, `balanceDueDate`, `paymentLink` already
    exist ([emailContextBuilder.js:360-364](../../server/src/domains/emails/utils/emailContextBuilder.js#L360-L364)).

    > **Corrigé le 2026-09-01** (relevé en écrivant `payment-email-contract.unit.test.js`) : la règle
    > annonçait un troisième jeton, `daysLate`, qui n'a jamais été construit — et qu'aucun corps
    > n'emploie. La relance de solde dit la **date** à laquelle le solde était attendu, ce qui est
    > plus clair pour le client qu'un nombre de jours, et ne demande aucun calcul à l'email.
    > `daysLate` existe bien, mais sur la LIGNE du tableau de bord (règle 15), pas dans un email.
44. **No scheduled task may send a money email — enforced, not just intended.** The request /
    reminder stable keys are exported as `PAYMENT_STABLE_KEYS` from
    `defaultEmailTemplatesRegistry.js` (the four of this spec, joined since by `full_request`,
    `installment_request` and `visit_payment_request`), and a unit test asserts that none of them ships with
    `sendMode: 'auto'`; `autoSendPolicy` and the template editor enforce it at run time
    ([direct-installments.md](direct-installments.md) rule 43). A future template that chases money joins that list. `cancellation_notice`
    stays outside the queue and the cron: it is emitted by the cancellation the operator confirmed.
    - *Amended 2026-11-28 (loop R2, RR2-6) — shown, not offered:* the editor lists the seven payment emails with the fixed mode « Manuel (demande d’argent) » (`sendModeLocked`, hint « Part sur ma validation, jamais seul. »)
      and no « Envoi automatique… » entry or select; `cancellation_notice` reads « À l’annulation » (« Part quand l’annulation est confirmée avec « prévenir le client ». »), its `sendMode` being
      read by nothing, and a change of it is refused with 409 `SEND_MODE_LOCKED` and its own message. Neither joins `AUTO_SEND_EXCEPTIONS` (no-automatic-email rule 11 is unchanged). Tests:
      `email-template-fixed-send-mode.unit.test.js`, `EmailTemplatesPage.fixed-mode-hint.test.jsx`.
45. **Migration — the already-seeded rows must be flipped.** Templates are seeded once, so changing
    the registry does not touch a production database: `deposit_reminder` and `balance_reminder`
    already carry `sendMode = 'auto'` there and would keep auto-sending after deploy. A one-shot
    force-sync (`migratePaymentTemplatesToManual.js`, mirroring `migrateDepositReminderAnchor.js`)
    sets them to `manual`, recorded in the `migrations` table so a later deliberate change by the
    operator is never overwritten.
46. **What is still automatic, on purpose:** the arrival reminders (J-7, J-1), the SAS and breakfast
    emails and pushes, the Qonto payment poll (it *reads* payment state, it sends nothing to the
    guest), and the `email_log` purge. This spec narrows the money path only.

**Edge cases:**

- Acompte paid but solde due date already past at creation (booking 3 days before arrival) → the solde
  request leaves the same day; `cancelOn` falls after the arrival date, so rule 13 keeps the cancel
  action hidden and the row shows as `unpaid_at_arrival` on arrival day.
- `balanceAmount = 0` (acompte covers everything, or an offered stay) → no solde échéance, no dunning,
  no cancellation path.
- `depositAmount = 0` on a direct booking (100 % on the solde) → no acompte alert; the solde path
  applies alone and a cancellation keeps nothing (rule 27).
- Client with no email → the alert still fires; the « Relancer » action reports « client sans email »
  instead of pretending to send.
- **A queued reminder left untouched for more than `lookbackDays` (7)** drops out of the pending queue.
  Nothing is lost: the dashboard row is the durable to-do and stays until the money arrives, the stay
  is cancelled, or 30 days after the departure (rule 20bis). The queue is a daily proposal, the card is
  the ledger of what is still owed.
- **`requestSent` reads `email_log`, which is purged 3 days after the arrival**
  ([email-history-rolling-window.md](../emails/email-history-rolling-window.md)). Harmless: every state that
  consumes it (`*_to_request`, `cancel_due`) is pre-arrival by construction, and `unpaid_at_arrival`
  — the only post-arrival state — does not look at it.
- **A platform booking never produces a `*_to_request` row** and never enters the pending queue for a
  payment anchor (rule 40ter): its solde is the platform's business, and its own late-payout row is
  `platform_payout_overdue`.
- Reservation cancelled while a Qonto link is still open → the open `payment_links` rows of that
  reservation are flipped to `cancelled` so a late click cannot pay a dead stay.
- Snoozed row whose solde arrives → the row disappears (the condition no longer holds); the snooze
  column is left as harmless residue.
- Cancelling a stay whose acompte was paid **in the current month** → the avoir + indemnity land in the
  same month as the encaissement; the three entries coexist and net to the correct result.
47. **Fixed at the 2026-10-27 spec review — the acompte is never due after the solde.** Booked 31 to 36
    days out, `booking + depositDueDays` (7) fell after `arrival − balanceDaysBefore` (30): booked on
    27/10 for 28/11, the acompte was due 03/11 and the solde 29/10. A FRESH acompte deadline is now
    capped at the solde deadline (`resolveDepositDueDate({ notAfter })`); a stored one keeps its promise
    (rule 4). A platform solde (payout after departure) never caps anything in practice.

48. **Nothing collected reads `unpaid_deposit`** (fixed at the 2026-10-27 spec review). When the acompte
    is due and unpaid, the derived `cancellationReason` is `unpaid_deposit` even though the solde is unpaid
    too — the first money missing names the cancellation, as rule 27 says. It read `unpaid_balance`.

49. **`DELETE /api/reservations/:id` deletes a live, money-free stay only** _(added 2026-10-28, audit)_.
    The route used to bypass every guard of the fiche: it erased a cancelled stay with its refunds, a
    duplicate set aside, and a devis with its CGV acceptance (the FK cascade), though the fiche save
    refuses all three (rule 25, `specs/reservations/terms-acceptance-record.md` rule 29). It now answers
    `409 RESERVATION_NOT_DELETABLE` for any `kind` other than `reservation` (a devis is deleted from the
    Devis page; a cancelled stay is history), and `409 RESERVATION_CARRIES_MONEY` for a stay with any
    collected bucket (acompte, solde, complement, end-of-stay complement), a paid payment link, a paid
    installment, a refund, a platform penalty or a cancellation compensation — read on the stay **and on
    every devis converted into it** (website and devis payment links keep the devis id after the
    conversion, as `vatRegimeSwitchModel` already reads them). The message points at the way out:
    « Un paiement est enregistré sur ce séjour : l'annuler plutôt que le supprimer. » **This rule set is THE
    delete guard** for stays, devis, clients and properties (`utils/deletionGuard`, rule 52): no other
    path may drop a row carrying money. Cancelling the stay is the way to retire it. The archive rule (a finished stay needs the admin's per-fiche unlock) is unchanged.
    The iCal cancellation approval, which deletes a stay on its own authority, is not this route.
50. **A delete deactivates the row's payment links first** _(added 2026-10-28, audit)_. Neither a
    deleted stay nor a deleted devis may leave an open link payable at the provider: before the delete
    every open link of the row **and of the devis converted into it** is deactivated through the provider abstraction
    (`deactivateOpenLinksBeforeDelete`) and marked `cancelled`. A link paid meanwhile answers
    `409 LINK_ALREADY_PAID`; a provider that cannot deactivate it (down, plugin off) answers
    `502 LINK_NOT_DEACTIVATED` and **nothing is deleted** (the links already deactivated stay cancelled).
    With **no provider at all** (plugin off) nothing can be asked: the links are marked
    `remoteCancelPendingAt` for the poll's retry (`specs/plugins/plugins-phase-3a-online-payment.md` rule 8) and the
    delete goes on. **The guard is judged again after the awaits:** the poll can mark a link paid while the
    provider is being called, so the kind and `carriesMoney` are re-run synchronously, in the same
    transaction as the `DELETE` (`removeGuarded` on the reservations, clients and properties models); a stay
    that became cancelled or carries money by then answers 409 and keeps its rows. `paymentLinksModel.cancel`
    never overwrites a `paid` link, which is what the re-check relies on. When `removeGuarded` refuses
    after links were already deactivated, the stay survives with those links cancelled: the operator
    re-sends a link.
    The devis route runs its own refusals (CGV proof) before touching any link.
51. **Orphan open links are logged at boot** _(added 2026-10-28, audit)_. An open link whose reservation
    row no longer exists (deleted before rule 50) is still payable at the provider and has nothing to
    land on; so is a cancelled link whose remote deactivation is still owed (`remoteCancelPendingAt`) for a
    reservation that is gone, which nobody retries while the payment plugin is off. The server logs one
    warning at startup naming each (`link->reservation`); no data is changed, the operator deactivates them
    by hand.
52. **Every cascade is guarded** _(added 2026-10-28, PR review)_. The rest of the delete paths that could
    drop a stay with its money go through the same check (`carriesMoney`, rule 49):
    - **forced client delete** (`DELETE /api/clients/:id?force=true`, FK cascade) and **property delete**:
      `409 CLIENT_CARRIES_MONEY` / `409 PROPERTY_CARRIES_MONEY` when any stay, cancelled stay or devis of the
      client / property (and the devis converted into them) carries money; otherwise the open links of those
      rows are deactivated first (rule 50) and the cascade runs;
    - a **devis** carrying a paid link, installment or refund is kept (`409 DEVIS_CARRIES_MONEY`,
      « Un paiement est enregistré sur ce devis : le conserver plutôt que le supprimer. »);
    - **iCal cancellation approval**: a stay without money is deleted as before; a stay that carries money
      (refund, penalty, compensation, paid link…) is **never hard-deleted**: it goes through
      `reservationsModel.markCancelled` (reason « Annulation iCal approuvée »), its mappings are dropped so the
      sync cannot resurrect it, the alert closes as `approved` and the endpoint answers outcome
      `approved_kept` (the client reads no outcome). In both branches the open payment links of the stay and of
      its converted devis are abandoned in the transaction (with the retry marker) and returned as
      `cancelledLinks`; the controller deactivates them at the provider after the commit, as
      `utils/cancelReservation` does, so a hard-deleted platform stay leaves no payable link either;
    - the **iCal sync** never deletes a stay (it raises a cancellation alert, then the previous bullet): its
      unused `DELETE FROM reservations` statement was removed.
53. **A forced client or property delete never wipes protected history** _(added 2026-10-29, audit R2)_. The
    per-row routes refuse to delete a cancelled or set-aside stay (rule 25) and a devis that carries the CGV
    acceptance of the stay it became (`specs/reservations/terms-acceptance-record.md` rule 29). The client delete (forced
    or not) and the property delete apply the same refusals to every row they would cascade
    (`deletionGuard.removesProtectedHistory`, judged again inside `removeGuarded`): `409 CLIENT_KEEPS_HISTORY` /
    `409 PROPERTY_KEEPS_HISTORY`, one short message per cause (« Ce client a une réservation annulée. »,
    « Ce client a une réservation écartée. », « Ce client a accepté des CGV. », and the same three for a
    property (« Ce logement a… », « …des CGV acceptées. »)). Money (rule 52) is judged first. The refusal is answered by the first, non-forced client
    delete too, and the delete preview carries it as `blocker` (specs/clients/clients.md rule 16). The client delete preview
    (`GET /api/clients/:id/delete-impact`) lists and counts what would really go, cancelled and set-aside
    stays included (each row carries its `kind`).
54. **The schedule reads the booking day on the operator's calendar** _(added 2026-10-30, review of PR #899)_.
    `paymentSchedule.toIsoDay` keeps a date-only value as it is and reads a datetime through
    `vatRegime.bookingDayOf`: `createdAt` is a UTC timestamp, and its day is the local calendar day it fell
    on (Europe/Paris by default), the day the VAT regime and « today » already read
    (`specs/devis/devis-pdf-and-tourist-tax-fixes.md` rule 23, `specs/accounting/finance-dashboard-redesign.md` rule 37).
    It covers every reader of a booking date in the schedule (acompte deadline, solde clamp, last-minute
    threshold of `specs/payments/deposit-blocks-the-dates.md` rule 4) on the devis and the reservation paths at
    once. *Why:* between 00:00 and 01:00 / 02:00 in Paris the first ten characters of `createdAt` are
    still yesterday. A devis created then (local day) flipped at its first unchanged save (UTC day): a stay
    booked 30 days out was sold as one single payment, then re-saved with a 30 % acompte and a solde due
    before it. A reservation's fiche showed the same acompte the save had not stored.
55. **The cancellation keeps what earlier refunds left** _(added 2026-11-02, review of PR #925, finding 3)_. A
    book refund (virement, espèces) made **before** the cancellation already reversed its revenue + VAT, or its
    tourist tax. `cancelReservation` hands the stay's book refunds per bucket (`givenBack`) to
    `buildCancellationRequalification`, which keeps, bucket by bucket, only what they left: a paid solde absorbs
    them first (`saleCollected` = the bucket billed minus the acompte's share — the order rule 48 of
    specs/payments/reservation-refunds.md gives back a cancelled stay's money), the rest comes off the bucket's requalified
    lines, the largest first (one line per installment and bucket on a plan), and what a bucket cannot hold comes
    off the other lines. The avoir, the indemnity card's `receivedAmount`, the history's « Acompte conservé » and
    `retainedDepositAmount` all carry that net amount; nothing left → no avoir and no card, as in rule 27. A
    netted line keeps the TTC it was booked on as `unitPrice`, `quantity` being the share kept; the export splits
    it as VAT(booked) − the VAT the earlier refunds of that bucket reversed, so 706 and 4457 net to the cent
    (when that line took exactly those refunds; otherwise each line splits on its own). The caisse interne is off
    the books and changes nothing here. A cancellation without an earlier book refund writes the same lines as
    before, and its journal does not move. *Why:* acompte 274 €, 100 € of accommodation given back, then
    cancelled → 274 € requalified though 174 € were held; once the 174 € still offered went back, 70600000
    +90,91, 44571100 +9,09 and 75880000 −100 stayed in the books. A plan kept 2 060 € after a 100 € refund.
    > **Reading of 2026-11-02 (review of PR #926).** This reading supersedes the parts of the rule above it
    > names.
    > - **The buckets of the acompte are those the export booked it on.** When its contribs do not add up to it
    >   (none captured, or a stray one, within 0,02 €), the avoir reverses the stored-money split the export
    >   credited for it (`utils/storedMoneySplit`, one util read by `accountingModel.buildEntry` and by
    >   `cancelReservation`, exposed to the plugin as `coreModule('storedMoneySplit')`, SDK 2.19.0;
    >   `accounting-export` asks for `^2.19.0`), never one accommodation line: stay #14 (807,20 € with 80 € of
    >   options, acompte 242,16 €) reverses 218,16 + 24,00 € and its 706 sub-accounts no longer swap 21,82 €.
    >   Contribs a cent or two off the acompte snap their last bucket onto it.
    > - **What the solde collected is read, not derived.** `saleCollected` is the paid solde's own contribs when
    >   they describe it (`reservationsModel.soldeContribBuckets`), otherwise the same stored-money split for the
    >   solde, its tourist tax first — no longer « the bucket billed minus the acompte's share », which counted
    >   the lines paid at arrival and the complements the solde never collected.
    > - **A paid solde is one sum.** The acompte loses only Σ given − Σ collected by the solde. Per bucket, a
    >   refund beyond the solde's share comes off that bucket's acompte lines, and the solde money of the other
    >   buckets that covered it is requalified in its place, on those buckets (a line grows, or a line opens with
    >   `unitPrice` 0, the tourist tax included): each bucket of the avoir reverses what the books still hold
    >   there. Stay #22226 (legacy, 282,44 €, acompte and solde 126,38 € paid): 50 € of accommodation given back,
    >   then cancelled → 126,38 € kept, and giving back the sale money returns 119,56 € in all, as without the
    >   refund.
    > - **The export mirrors every adjusted line** (`unitPrice` ≠ `amountTtc`): per bucket and rate, the avoir's
    >   VAT is the VAT of the lines at their `unitPrice` + the VAT the paid solde booked there − the VAT the
    >   earlier refunds reversed − the VAT of the sale money left there, given back at its own split. A bucket
    >   kept below its acompte share must have taken exactly its own refunds; otherwise its lines split on their
    >   own, as before. Past avoirs carry `unitPrice` = `amountTtc` (or none): their export does not move (all 36
    >   months of 2025-2027 byte-identical on the shadow data).
    > - **What is kept is the money minus what the refunds took**, per origin: `retainedTtc` never exceeds what was
    >   collected, and an installment split a cent short of its amount keeps the gap off the lines, as before.
    > - **Inherent:** a refund larger than what a bucket can still requalify (with no solde to cover it) spills onto
    >   the other buckets' lines, so their 706 sub-accounts stay swapped by the excess — the refund had already
    >   over-reversed its own sub-account, and an avoir cannot carry a negative line; VAT and totals are exact. A
    >   tourist-tax refund before the cancellation of an acompte that collected no tax is the same case: it
    >   reversed tax that was never collected, and that spill lands on the accommodation.
    > **Reading of 2026-11-02 (second review of PR #926).** This reading supersedes the parts of the rule and of the
    > reading above it names.
    > - **A refund the cancellation deducted is never deleted.** `DELETE /:id/refunds/:refundId` on a cancelled stay
    >   refuses, 409 `REFUND_NETTED_BY_CANCELLATION` « Remboursement déduit de l'acompte conservé. », a book refund
    >   that existed when the `retained` avoir was written (`utils/refunds.nettedByCancellation`: its id is below
    >   the avoir's); the fiche offers no « Supprimer » on it (a cancelled fiche offers it on no refund). The caisse
    >   interne, never deducted, and a refund made after the cancellation are not concerned. *Why:* acompte 274 €,
    >   100 € given back, cancelled → 174 € kept; deleting the refund then offered the 100 € back as sale money and
    >   left 70600000 −90,91 and 44571100 −9,09 as revenue on a cancelled stay.
    > - **The avoir of an acompte mirrors its entry to the cent.** The export reads the acompte entry the way it reads
    >   the paid solde (`bookedSplitsOf(id, 'deposit' | 'balance')`, through `bookedBucketSplit`): an avoir line that is
    >   a bucket's acompte share (within the 0,02 € of residue the entry put on its VAT line) reverses that bucket's HT
    >   as the entry credited it, the rest of the line being VAT; an adjusted line reads its booked VAT the same way. A
    >   plan's money, a cash acompte and any other line split on their own, as before. A legacy acompte cancelled with
    >   no refund now leaves 706 and 4457 at 0 (it left a cent on 41 of 300 random stays at 10 %, 93 at 20 %), and so
    >   does one netted of earlier refunds (A 1 400,73 €, O 209,67 €, acompte 805,20 €, refunds 278,43 + 247,63 € →
    >   279,14 € kept, 706 and 4457 at 0; it left 44571100 +0,01). The shadow data holds no avoir of a legacy acompte:
    >   no exported month moves.
    > - **Contribs a cent or two off the acompte snap their largest bucket onto it**, no longer the last: contribs
    >   274,01 + 0,01 € on a 274 € acompte kept 274,01 € (the options line went to −0,01 and was dropped); they keep
    >   273,99 + 0,01 €.
    > - **Inherent, restated:** in the spill case above, the totals are exact but each line splits on its own, so the
    >   VAT can stay a cent off on top of the 706 swap (a plan with 900,09 € of options given back against 702,76 €
    >   collected: 44571100 +0,01). The avoir no longer holds the buckets the refund emptied, so it cannot carry that
    >   cent back.
    > - **The base text's « a cancellation without an earlier book refund writes the same lines as before »** holds
    >   for contribs that add up to the acompte exactly. A legacy acompte now writes one line per bucket it was booked
    >   on (first reading above), and contribs within 0,02 € snap onto the acompte.
    > **Reading of 2026-11-02 (audit R15-L1 and review of PR #926, residual A).** This reading supersedes the parts
    > of the rule and of the readings above it names.
    > - **Only book money is requalified.** An acompte collected in the caisse interne (`depositPaidCash`) was never
    >   booked (`encaissementsByMonth` skips it): it writes no avoir line, no indemnity, and `retainedDepositAmount`
    >   leaves it out. A solde collected there absorbs no book refund (`saleCollected` is not read). That money is
    >   given back in the caisse interne (specs/payments/reservation-refunds.md rule 48, reading of the same day). *Why (probe
    >   P1):* acompte 274 € in caisse interne, cancelled → 70600000 +249,09 and 44571100 +24,91 debited on a sale
    >   never booked, 75880000 −274 for money off the books, and the register offered nothing.
    > - **The commissions withheld are requalified.** On the acompte and the solde paid to the books, the payment
    >   provider's commissions (`acompteCommissionAmount`, `platformCommissionAmount`: Lodgify / Stripe on a direct
    >   stay) were booked as revenue gross and never reached the bank. The avoir names them on lines keyed
    >   `commission` (« Commission retenue — Hébergement », …), `unitPrice` 0: the acompte's own commission comes out
    >   of its lines (each keeping the TTC it was booked on as `unitPrice`), the solde's is added, spread over the
    >   buckets the solde was booked on by largest remainder. So the avoir — and the indemnity card's `receivedAmount`
    >   — is the acompte kept plus the solde's commission; `retainedDepositAmount` and the history's « Acompte
    >   conservé » stay the acompte kept. With nothing kept, a paid solde's commission alone writes the pair, read
    >   « Commission retenue » on the fiche. The export mirrors these lines as any adjusted line (the reading of PR
    >   #926 above): no plugin code changed. *Why:* stay #22226 (acompte and solde 126,38 € paid, 3,41 € withheld on
    >   each) left 622600 +6,82, 70600010 −6,20 and 44571100 −0,62 once all of it was given back: revenue and VAT on
    >   a cancelled stay. It now leaves 622600 +6,82 and 75880000 −6,82 only; on the shadow data, the 12 direct stays
    >   holding money, cancelled and given back whole, leave 706, 4457, 4671 and the client account at 0 (9 of them
    >   left revenue before). An avoir written before carries no `commission` line: past exports are byte-identical
    >   (all 36 months of 2025-2027, before and after the base code cancelled every paid stay of the shadow).
    > - **The fiche deletes a refund made after the cancellation** (specs/payments/reservation-refunds.md rule 6, reading of
    >   the same day): the second reading above said a cancelled fiche offered « Supprimer » on no refund; it now
    >   offers it on those, and still never on one the cancellation read, nor on the avoir, which the API refuses
    >   too (`REFUND_RETAINED_AVOIR`).
    > **Reading of 2026-11-02 (review of PR #929).** This reading amends the one above where it names it.
    > - **The solde's commission is capped at what the books still hold of the solde (F1).** A book refund made
    >   before the cancellation already reversed its share of the solde's 706 at gross; requalifying the solde's
    >   commission whole then reversed 706 + 4457 no longer there and credited 7588 with money given back. Per revenue
    >   bucket, the books hold of the solde what it was booked on there, plus what the acompte and installments were
    >   booked on, less the earlier refunds there and the avoir's own lines once netted of them
    >   (`netOfEarlierRefunds`), within 0 and the solde's own booking (`soldeHeldOf`). The solde's commission is
    >   spread over that, by largest remainder, and never exceeds it; the avoir, the indemnity card's
    >   `receivedAmount` and `requalifiedTtc` carry what was actually requalified. *Why:* 914 € stay, solde 640 €
    >   with 19,20 € withheld, 640 € refunded before the cancellation then everything given back: 70600000 +14,01,
    >   70600010 +3,43, 44571100 +1,76, 75880000 −46,62. Now 640 / 630 / 620,80 € refunded before requalify 0 / 10 /
    >   19,20 € of the solde's commission, and every case ends with 706, 4457, 4671 and the client at 0, 75880000 at
    >   −27,42 € and 622600 at +27,42 € — 7588 keeps exactly the commissions the books carry. Stay #22226, its
    >   126,38 € solde refunded before: the avoir is the acompte (126,38 €), and the books end at 622600 +6,82 /
    >   75880000 −6,82 €.
    > - **The avoir row names what it kept (F3).** When the avoir adds the solde's commission to the acompte (or
    >   installments) kept, the ledger row reads « Acompte et commission conservés » (« Échéances et commission
    >   conservées »), its amount the avoir's; the acompte's own commission sits inside the acompte and keeps
    >   « Acompte conservé ». The avoir's reason follows what was kept: « Annulation — commission retenue » when only
    >   a commission was.
    > **Reading of 2026-11-02 (audit R16-L1).** This reading narrows « a refund the cancellation deducted is never
    > deleted » of the second review of PR #926.
    > - **A refund is deducted only when it moved the avoir.** A book refund made before the `retained` avoir is
    >   refused, 409 `REFUND_NETTED_BY_CANCELLATION`, only when the requalification rebuilt without it (the same stay,
    >   the same `saleCollected`, the same commissions, the same per-bucket netting, the other earlier refunds kept)
    >   would keep another total, other lines outside the commission or another commission total than the avoir does
    >   (`cancelReservation.cancellationNettedRefundIds`, read by the DELETE route and by the fiche's ledger through
    >   `utils/refunds.refundDeletionRefusal`). A refund the paid solde absorbed whole moved nothing: it is deleted,
    >   by the API and on the fiche, and its money goes back to the solde's sale money; the avoir and the indemnity
    >   do not move. A stay that cannot be read back keeps the refusal by id order. *Why:* 914 € stay, acompte 274 €
    >   and solde 640 € paid, 100 € of accommodation given back, then cancelled → the avoir is the gross acompte
    >   (274 €), yet deleting the mistyped refund was refused with « Remboursement déduit de l'acompte conservé. »,
    >   which it was not; deleted, the register reads 914 € collected, 274 € of it indemnity, as with no refund. A
    >   700 € refund (the acompte kept 214 €) stays refused.
    > - **Review of PR #930, F1 (2026-11-02) — the commission counts by its total.** On a stay whose provider
    >   withheld a solde commission, `withCommissions` spreads it over what the books still hold of the solde
    >   (`soldeHeldOf`), so an absorbed refund moves its per-bucket split by a few cents while the money kept does not
    >   move. The spread is not compared. *Why:* Lodgify stay, acompte 274 € and solde 640 € paid, 8,22 € and
    >   19,20 € withheld, 100 € of accommodation given back then cancelled → the avoir is 293,20 € with or without
    >   the refund (accommodation 194 €, options 71,78 €), only the commission split changes (20,72 / 6,70 € against
    >   21,42 / 6,00 €); the refund was refused although, deleted and everything then given back, the books end as
    >   with no refund (622600 +27,42 €, 75880000 −27,42 €, 706, 4457, 4671 and the client at 0). A refund that
    >   moves the kept total, a kept bucket or the commission total stays refused.
    > - **Verification R35b, finding 1 (2026-11-09) — a split solde absorbs only its book money.** A solde paid with
    >   several methods absorbs the earlier refunds at its book share less its geste (mixed-method-payments rule 57,
    >   `saleBooksOf`), never its caisse-interne money or its geste, which never reached 706. *Why:* acompte by card,
    >   solde with 70,01 € in the caisse and a 13,33 € geste, everything on the books given back live, then cancelled →
    >   the avoir kept 83,34 € as a 7588 indemnity. Now none (`mixed-method-payments-refund-then-cancel`).

56. **A devis never owes its acompte after its solde** _(added 2026-11-09, decision D23, audits R33-M-M1 =
    R33-DB-M1)_. Rule 5 dates a devis's acompte on `validUntil` and rule 7 its solde on `start −
    balanceDaysBefore`, so a devis with an acompte for a stay 31 to `30 + validity` days out (31 to 44 days with
    a 15-day validity) had its solde due first, the PDF asked for it first, and the converted reservation was
    listed « Solde à demander » then « À annuler » before its acompte fell due. Rule 47 capped only a
    reservation's fresh acompte. Such a devis now carries no acompte and owes ONE payment due on `validUntil`
    (specs/payments/deposit-blocks-the-dates.md rule 19); the conversion carries it (rule 5 amendment). Rule 47 for
    reservations is unchanged.
    **Amended 2026-11-09 (audit R33 N1).** The devis's stored columns always say that single payment
    (specs/payments/deposit-blocks-the-dates.md rule 20: re-stored at boot and after a logement save, its stale links
    withdrawn), so a conversion copies what the devis asks. One exception: an acompte link paid on columns that
    still held the acompte (before the re-store) converts at that stored split, the acompte paid.
    **Accepted 2026-11-09 (verification R33b, L3).** That stay keeps its stored split as it was: its acompte, paid,
    can read a due date after its solde's (acompte 60 € due 09/12, paid; solde due 14/11). Nothing depends on the
    date of a paid acompte (no dashboard card, no cancellation), so it is not rewritten.
57. **A reservation keeps the single payment its devis promised** _(added 2026-11-09, audits R34-RES-L1 and
    R34-RES-L2)_. Rule 5's amendment held « later saves keep it » for a rule-56 devis only. A direct devis
    stored with no acompte owes one payment on `validUntil` too (specs/payments/deposit-blocks-the-dates.md rule 7): its
    converted stay now keeps that deadline across its saves while the arrival is the one quoted
    (deposit-blocks-the-dates rule 22), and the devis carrying the promise cannot be deleted while its stay
    exists (rule 21). A devis converted with an acompte outside the window is unchanged: the reservation rules
    apply at its saves. Rows stored before this rule keep their columns; their next save keeps the promise.
    **Decision D27 (Adrien, 2026-11-09): option (a).** The promise is kept, rows stored before this rule included
    (production reservation 22306 stays due 23/10, see specs/payments/deposit-blocks-the-dates.md rule 22). Once the stay
    is cancelled its devis no longer holds a deadline and can be deleted (deposit-blocks-the-dates rule 23).
58. **A settled mid-stay note and a held caution keep the stay** _(added 2026-11-10, audits R36-DB-M2 and
    R36-DB-L1)_. Rule 52's « carries money » also reads a stay whose `midStaySettledNotes` holds a note (a platform
    stay often has no paid flag until its payout is ticked: the note is then its only money, a sale of the journal).
    Such a stay is refused deletion with rule 49's message, its client and its logement with theirs, and an approved
    iCal cancellation keeps it as cancelled; `utils/stayMoney` reads it too, so it holds its nights (payment-link
    lifecycle rule 37) and a duplicate holding one is never set aside silently. A caution received and not returned
    (`cautionReceived = 1`, `cautionReturned = 0`) is the only record of what the guest is owed back: the stay delete
    answers « Une caution est détenue sur ce séjour : la rendre ou annuler le séjour plutôt que le supprimer. », the
    client and logement deletes « Une caution est détenue sur une réservation de ce client / de ce logement : la rendre
    d'abord. », and an approved iCal cancellation keeps the stay as cancelled. A returned caution refuses nothing.
    *Why:* a Gîtes de France stay with no paid flag, a 13 € note settled, then « Supprimer » → 200, and the note's
    sale left the month's journal; a Booking stay holding a 500 € caution was deleted with it.
59. **A caution held on a cancelled stay is still given back** _(added 2026-11-10, audit R37-RES-L1)_. Rule 25 keeps a
    cancelled stay read-only, yet the caution it still holds (rule 58) is owed back to the guest: `PATCH
    /reservations/:id/payment` takes, on a cancelled stay, a body carrying `cautionReturned: true` and its
    `cautionReturnedDate` only, while the caution is received and not returned; the date is judged as on a live stay
    (never before the receipt, today when absent). Any other key, a return taken back, or a caution never received
    stays 409 `RESERVATION_CANCELLED`, nothing written. The ledger offers « Restituer » on the cancelled fiche, drawn
    outside its disabled fieldset beside « + Nouveau remboursement » (confirmed, dated today). Once returned, the
    caution no longer holds the client and the logement: their delete answers rule 53's history refusal (« Ce client
    a une réservation annulée. »), which is true and keeps the cancelled stay, instead of asking for a return no
    screen allowed. *Why:* a caution received, then the stay cancelled (the delete refusal itself suggests it): the
    return could never be recorded, and the client and logement deletes asked « la rendre d'abord ».
60. **The cancel dialog shows what the cancellation will write** _(added 2026-11-10, audit R43-C-M1)_. `GET
    /reservations/:id/cancel-preview` answers `{ cancellationReason, retainedDepositAmount, writtenOffBalance }`, read by
    `utils/cancelReservation.cancellationFiguresOf` — the very function `cancelReservation` writes its history entry,
    avoir and indemnity from — or the refusal the cancel would answer (404, 409 `ALREADY_CANCELLED`, 403
    `PLATFORM_RESERVATION`, the duplicate set aside). It writes nothing. `ReservationCancelDialog` asks it when it opens
    and renders it: « Conservé en indemnité » and « Solde abandonné »; while it loads the two amounts are placeholders and
    the confirm waits; a refusal is shown in place of the figures and the confirm stays off. The dashboard's
    `cancel_due` row says « conservé si annulation » from the same figure, and offers no cancellation the cancel would
    refuse. *Why:* the dialog worked both figures out in React from the live quote (`depositPaid ? depositAmount : 0`,
    `balancePaid ? 0 : balanceAmount`): on a plan with one paid échéance it read 0,00 € kept, 0,00 € written off and
    « Aucun acompte n'a été encaissé », while the cancel kept 125 € as an indemnity and wrote 249,79 € off; it also
    ignored a book refund before the cancellation (rule 55), an acompte in the caisse interne (D8), withheld commissions.
    *Reading of 2026-11-10 (verification R43 N2):* the indemnity the dialog and both toasts state is `indemnityAmount`, the
    requalified total actually booked (money kept plus a withheld solde commission, rule 55), never `retainedDepositAmount`
    alone, which stays the « Acompte conservé » of the history.
    A cancellation cannot be undone: the operator decided on a false figure. Tests:
    `tests/cancellation-preview.unit.test.js` (preview = cancel for a plan paid or not, a transfer acompte, a refund
    before, a caisse-interne acompte, a split acompte, withheld commissions, nothing collected; the refusals; the
    dashboard row), `client/src/components/__tests__/ReservationCancelDialog.server-figures.test.jsx`.
    *Reading of 2026-11-10 (audits R45-C-L1, R45-RES-L2):* the preview also answers `keptFromGuest`, the sum the
    cancellation notice states (rule 61), the very figure the cancel stores. When it is not the indemnity — an acompte
    collected in the caisse interne is off the books (D8) yet the guest is told it is kept — the dialog prints one
    more line, « Somme conservée (indiquée au client) : … », so the operator reads, before confirming, the sum the
    notice will state; the dashboard's `cancel_due` row carries it too (« somme conservée si annulation (indiquée au
    client) : … », when it is not the acompte kept the row already names), and both success messages add « Somme
    conservée : … ». Nothing is computed in the client: both figures are the server's. Tests:
    `tests/cancellation-kept-shown-before-cancel.unit.test.js`,
    `client/src/components/__tests__/ReservationCancelDialog.kept-from-guest.test.jsx`,
    `client/src/components/__tests__/PaymentDeadlinesAlert.kept-from-guest.test.jsx`.
61. **The cancellation notice states the sum the cancellation kept** _(added 2026-11-10, audits R44-DB-M1, R44-M-L1,
    R44-RES-L1)_. `cancellationFiguresOf` also answers `keptFromGuest`: what the guest loses, the indemnity booked
    (`indemnityAmount`: the acompte or the échéances kept net of the earlier book refunds, plus a withheld solde
    commission, rule 55) plus an acompte collected in the caisse interne (off the books, D8, yet handed over), net of
    the caisse-interne refunds made before, a solde paid in the caisse interne absorbing them first. The cancel stores it
    on its history entry (« Somme conservée ») and answers it. Every guest e-mail reads `{{retainedDepositAmount}}` and
    `hasRetainedDeposit` from it through `utils/cancellationKeptForEmail` — never a formula of its own: a cancelled
    stay reads its stored figure (a cancellation stored before this rule: its « Acompte conservé »), a live direct stay
    what cancelling it now would keep (`cancellationPreview`, for a reminder that states it), anything else 0. The
    token names stay. Nothing kept → the sentence is left out, the notice still says the dates are back on sale. The
    seeded `cancellation_notice` names « la somme de {{retainedDepositAmount}} déjà versée reste acquise » (« the amount
    of … already paid is retained »), since the sum may be échéances or a commission; the one-shot
    `cancellation_notice_kept_sum_v1` rewrites that exact seeded sentence in a stored template, French and English, and
    leaves a reworded body as it is. *Why:* the notice computed `depositPaid ? depositAmount : 0`: after a 100 € book
    refund it told the guest 242,16 € were kept while the cancel kept 142,16 €; on a plan it said nothing of the 125 €
    kept. Tests: `tests/cancellation-notice-kept-sum.unit.test.js` (an acompte, a refund before, a plan paid or not, a
    caisse-interne acompte whole or partly given back, a split acompte, commissions, nothing collected, English, the
    confirm's own send, a legacy entry, the template migration).
    *Reading of 2026-11-10 (verification R44 L1):* the caisse-interne refunds made before the cancel are taken from every
    other caisse money first — a solde paid in the caisse, the caisse share of a mixed solde (mixed-method-payments rule
    57), a complement or an end-of-stay complement paid there, a caisse note — and the acompte only gives back what
    they leave over: the caisse acompte kept is `min(acompte, max(0, cashCollected − caisse refunds))`, read by
    `reservationSettlement.cashCollected`, the caisse interne's one reading, on the row `getForCancellation` reads whole.
    Only a solde paid wholly in the caisse absorbed them before: a 180 € caisse acompte, a solde paid 100 € in the caisse
    and the rest by card, then a 50 € caisse refund, told the guest 130 € were kept. The two template tokens read
    « Somme conservée » and « Si somme conservée » in the operator's editor (their names stay), since the sum may be
    échéances, a commission or a caisse acompte. The preview, the manual send (`loadReservationGraph`) and the daily
    auto pass (`emailAutoSendRunner`) read the same figure as the sender. Tests:
    `tests/cancellation-kept-caisse-absorption.unit.test.js` (a solde wholly in the caisse, a mixed solde's caisse share,
    a caisse complement, refunds beyond the other caisse money, none), `tests/cancellation-kept-email-wiring.unit.test.js`
    (the preview, the auto pass, the token labels).
62. **A notice sent after a later refund states what is still kept** _(added 2026-11-10, verification R44 L2)_. A
    cancelled stay's sum kept (rule 61) is the figure its cancel entry stored less what the refunds made since the
    cancel (`refunds.madeAfterCancellation`: after the avoir, else `afterCancellation = 1`) took from it, never below
    0: a book refund the lines it drew from the indemnity (D3), a caisse-interne refund the part of the caisse acompte
    the other caisse money no longer covers (rule 61's order; an entry stored before rule 61 holds no caisse acompte, so
    none is taken from it). A refund of money the cancel did not keep (a paid solde)
    takes nothing from it. *Why:* a cancel without notice, then a 40 € goodwill refund from the indemnity, then
    « Envoyer un email »: the notice read « la somme de 180 € déjà versée reste acquise » while 140 € were. Test:
    `tests/cancellation-notice-after-later-refund.unit.test.js`.
    *Reading of 2026-11-10 (verification R44b N1):* a caisse-interne refund made before the cancel that the sum kept read
    cannot be deleted from the cancelled fiche (409 `REFUND_NETTED_BY_CANCELLATION`, « Remboursement déduit de la somme
    conservée. »): deleting it would raise a sum the notice already stated. Test:
    `tests/cancellation-kept-caisse-refund-delete.unit.test.js`.
63. **The cancellation notice gives no reason** _(added 2026-11-10, audit R45-DB-L2)_. The seeded `cancellation_notice`
    opens « Nous avons le regret de vous informer que votre séjour {{propertyWithArticle}} est annulé. » (« We are sorry
    to inform you that your stay at … has been cancelled. »). The one-shot `cancellation_notice_neutral_opening_v1`
    (`migrations/migrateCancellationNoticeNeutralOpening.js`) rewrites that exact seeded sentence in a stored template,
    French and English, and leaves a reworded body, the send mode and the enabled flag as they are. *Why:* it opened
    « Faute de règlement du solde, … » (« As the balance was not paid, … ») for every cancellation, while rule 21 makes
    the same button the path of a phone-call cancellation and rule 22 ticks « Prévenir le client » by default: a guest
    who had paid in full was told in writing the stay was cancelled for non-payment. Test:
    `tests/cancellation-notice-neutral-opening.unit.test.js`.

> **Amendment 2026-11-12 — PR B of the pricing refonte** ([pricing-components.md](../pricing/pricing-components.md) rule 78, owner
> O-9). The cancellation stores `reservations.cancellationKeptCents` and `cancellationIndemnityCents` and writes the
> `refund_nettings` rows of the requalification avoir once; the notice reads the stored column (`storedKeptOf`)
> instead of re-deriving the figure from the history. Backfilled from the `cancel` history entry (`keptFromGuest`,
> falling back to `retainedDeposit`); no amount column is rewritten. Not renumbered: the rule lives in the spec that
> delivers it.

---

## 4. Architecture

> **Fat backend, thin frontend.** Every date derivation, every alert state, every accounting
> consequence is computed on the server. The client renders rows and opens dialogs.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/dashboard/routes/` | `server/src/domains/dashboard/routes/dashboard.js` | T | `GET /payment-deadlines`, `POST /payment-deadlines/:id/snooze`, `POST /payment-deadlines/:id/remind` |
| `server/src/domains/reservations/routes/` | `server/src/domains/reservations/routes/reservations.js` | T | `POST /:id/cancel` |
| `server/src/domains/reservations/routes/` | `server/src/domains/reservations/routes/reservations.js` | T | Rule 60 — `GET /:id/cancel-preview` (`stayId`, `noWriteOnDuplicate`) |
| `server/src/domains/dashboard/controllers/` | `server/src/domains/dashboard/controllers/dashboardController.js` | T | Thin handlers over `paymentDeadlines` + snooze/remind orchestration |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | `cancel` handler; **the acompte request on `create` is removed**; 409 guard on `update` / `updatePayment` for cancelled rows |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationCancellationController.js` | C | Thin HTTP layer over `cancelReservation`, plus the two post-commit side effects (Google delete, notice email) |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | `cancel()` write, `listPaymentDeadlines()` read — now also reporting, per reservation, whether a `deposit_request` / `balance_request` was ever sent (`email_log` × `email_templates.stableKey`) — `snoozePaymentAlert()`, cancelled-aware `getByIdWithDetails` / `search` |
| `server/src/domains/reservations/models/` | `server/src/plugins/accounting-export/accountingModel.js` | T | `kind IN ('reservation','cancelled')` on the encaissements + refunds month reads |
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/refundsModel.js` | T | Same widening; accepts the `retained` method |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/cancellationCompensationsModel.js` | T | `origin` column, `createReceived()` for a card born already paid |
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/propertiesModel.js` | T | `depositDueDays` / `cancelAfterBalanceDueDays` read+write, `depositDaysBefore` removed |
| `server/src/domains/emails/models/` | `server/src/domains/emails/models/emailLogModel.js` | T | Two new anchors in `listPending`, plus the rule-40bis guard (a reminder is only pending once its request was sent) and the rule-40ter own-channel filter on both payment anchors |
| `server/src/domains/emails/models/` | `server/src/domains/emails/models/emailTemplatesModel.js` | T | Carries `anchor` on every row it returns (the cron picks its query from it) |
| `server/src/domains/payments/models/` | `server/src/domains/payments/models/paymentLinksModel.js` | — | Consumed as-is to retire the open links of a cancelled stay |
| `server/src/domains/payments/controllers/` | `server/src/domains/payments/controllers/paymentsController.js` | T | `sendDepositRequestFor(id)`, the acompte twin of `sendBalanceRequestFor` |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentSchedule.js` | C | **Pure**: `resolveDepositDueDate`, `resolveBalanceDueDate`, `resolveCancelOn` — the single source of truth for the three dates |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentDeadlines.js` | T | **Pure**: reservation rows + today → ready-to-render alert rows (state, amounts, days late, actions). Gains the two `*_to_request` states, the `requestSent` inputs and the `cancel_due` guard of rule 12bis |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/cancellationRequalification.js` | C | **Pure**: paid-acompte row → the avoir lines + the compensation payload of §3.6 |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/cancelReservation.js` | C | The cancellation transaction itself, every dependency injected — history → kind flip → requalification pair → payment-link cleanup |
| `server/src/domains/reservations/utils/`, `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/utils/cancelReservation.js`, `server/src/domains/reservations/controllers/reservationCancellationController.js`, `server/src/domains/dashboard/controllers/dashboardController.js` | T | Rule 60 — `cancellationRefusalOf` + `cancellationFiguresOf`, shared by `cancelReservation` and `cancellationPreview`; `preview` / `previewFor`; the `cancel_due` row's `retainedDepositAmount` comes from `previewFor` (`paymentDeadlines.js` no longer works it out) |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/cancellationRequalification.js`, `server/src/domains/reservations/utils/cancelReservation.js` | T | Rule 55 — `netOfEarlierRefunds`: the avoir keeps what the earlier book refunds left, the paid solde absorbing them as one sum; `givenBackByBucket`, `depositBucketsOf`, `saleCollectedOf`, `bookedStayBuckets` |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/storedMoneySplit.js` | C | Rule 55 reading — the stored-money split of an encaissement (`buildPerLineData`, `splitByDestination`, `storedMoneyCollected`, `storedMoneyBucketTtcs`, `storedMoneyBuckets`), shared by the export and the cancellation |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | Rule 55 reading — `soldeContribBuckets(id)`: what the paid solde collected per bucket, from its contribs |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/index.js`, `server/src/plugins/sdk/coreModules.json`, `server/src/plugins/sdk/coreModuleHistory.json`, `server/src/plugins/sdk/version.js` | T | Rule 55 reading — `coreModule('storedMoneySplit')`, SDK 2.19.0 |
| `server/src/plugins/accounting-export/` | `server/src/plugins/accounting-export/accountingModel.js`, `server/src/plugins/accounting-export/accountingExport.js` | T | Rule 55 — an adjusted `retained` line mirrors the books (`adjustedBucketSplit`, the paid solde read through `bookedBucketSplit`); the stored-money split comes from `storedMoneySplit`. Second reading: `bookedSplitsOf(id, kind)` reads the acompte entry too, and `bookedSplit` mirrors an acompte line's HT |
| `server/src/domains/finance/controllers/` | `server/src/domains/finance/controllers/refundsController.js` | T | Rule 55 second reading — `remove` refuses (409) a refund the cancellation deducted (`utils/refunds.nettedByCancellation`); reading of audit R16-L1: only one `cancelReservation.cancellationNettedRefundIds` names |
| `server/src/domains/reservations/utils/`, `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/utils/cancelReservation.js`, `server/src/domains/reservations/controllers/reservationsController.js` | T | Rule 55 reading (audit R16-L1) — `cancellationNettedRefundIds`: the earlier refunds whose removal would change the avoir, the requalification rebuilt without each (`requalificationOf`, shared with the cancellation); the ledger receives them as `nettedRefundIds` |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/cancellationRequalification.js`, `server/src/domains/reservations/utils/cancelReservation.js` | T | Rule 55 reading (R15-L1, residual A) — a caisse-interne acompte is not requalified, a caisse-interne solde absorbs no refund; `withCommissions` / `withheldCommissionsOf`: the commissions withheld on the paid acompte and solde, lines keyed `commission` |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/reservationLedger.js` | T | Rule 55 reading — an avoir of a commission alone reads « Commission retenue », one adding the solde's commission « Acompte et commission conservés » (`retainedLabel`, review of PR #929); « Supprimer » on the refunds `refundDeletionRefusal` lets through |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/cancellationRequalification.js` | T | Rule 55 reading (review of PR #929, F1) — `soldeHeldOf`: what the books still hold of the solde per bucket; `withCommissions` spreads the solde's commission over it |
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/pricing.js` | T | Delegates the two due dates to `server/src/domains/payments/utils/paymentSchedule.js`; takes `bookingDate` + the stored `depositDueDate` as inputs |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/refunds.js` | T | `retained` added to `REFUND_METHODS` (book money, never off-books) and kept out of `SELECTABLE_REFUND_METHODS`, so the manual refund API refuses it |
| `server/src/domains/reservations/utils/` | ~~`server/src/utils/balanceRequestRunner.js`~~ | **D** | **Deleted** (rule 38) — its eligibility query moves into `paymentDeadlines.js` as the `balance_to_request` state |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailAutoSendRunner.js` | T | Anchor-aware reservation lookup |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js` | T | `deposit_reminder` re-anchored + rewritten; `balance_reminder` and `cancellation_notice` added; the two reminders flipped to `sendMode: 'manual'` and `PAYMENT_STABLE_KEYS` exported (rule 44) |
| `server/src/domains/reservations/utils/` | `server/src/migrations/migrateDepositReminderAnchor.js` | C | One-shot force-sync of the already-seeded `deposit_reminder` row to its new anchor — without it the reminder would silently stop firing |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailContextBuilder.js` | T | `cancelOnDate`, `retainedDepositAmount`, `daysLate` tokens |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/cancellationKeptForEmail.js` | C | Rule 61 — `cancellationKeptForEmail(database, reservation)`: the stored `keptFromGuest` of a cancelled stay less what the refunds made since the cancel took from it (rule 62), the preview's of a live direct stay; handed to `emailContextBuilder` (`cancellationKept`) by `reservationEmailGraph`, `reservationEmailSender`, `emailAutoSendRunner` and `emailsController` |
| `server/src/domains/reservations/utils/`, `server/src/domains/reservations/controllers/`, `server/src/database.js` | `server/src/domains/reservations/utils/cancelReservation.js`, `server/src/domains/reservations/controllers/reservationCancellationController.js`, `server/src/migrations/migrateCancellationNoticeKeptSum.js` | T / C | Rule 61 — `keptFromGuest` in `cancellationFiguresOf` (`cashDepositKeptOf`: the caisse acompte kept after every other caisse money absorbed the caisse refunds, `reservationSettlement.cashCollected`), the cancel entry and answer; the one-shot `cancellation_notice_kept_sum_v1` |
| `server/src/domains/emails/utils/`, `server/src/database.js` | `server/src/migrations/migrateCancellationNoticeNeutralOpening.js`, `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js` | C / T | Rule 63 — the seeded notice opens without a reason; the one-shot rewrites that exact seeded sentence |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/reservationAudit.js` | T | Rule 23 reading (R45) — the cancel entry's derived « Motif » key reads French |
| `server/src/domains/reservations/utils/` | ~~`server/src/utils/depositRequestOnBooking.js`~~ | **D** | **Deleted** (rule 36) — no reservation triggers its own acompte request any more |
| `server/src/domains/reservations/utils/` | `server/src/migrations/migratePaymentTemplatesToManual.js` | C | One-shot force-sync of the seeded `deposit_reminder` / `balance_reminder` rows to `sendMode = 'manual'` (rule 45) |
| `server/src/middleware/` | `server/src/middleware/enforceRoleAccess.js` | — | Nothing to do: the reception allowlist is deny-by-default, so the new endpoints are already refused |
| `server/src/scheduledTasks.js` | `server/src/scheduledTasks.js` | T | `runBalanceRequestJob` + `tickBalanceRequest` **removed**; the remaining 08:00 auto-email pass carries stay emails only (rule 46) |
| `server/src/database.js` | `server/src/database.js` | T | Idempotent migrations of §5 |
| `server/src/schema.sql` | `server/src/schema.sql` | T | Baseline updated with the new columns |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/Dashboard.jsx` | T | Mounts `<PaymentDeadlinesAlert />` above the iCal alerts |
| `client/src/pages/` | `client/src/pages/PropertyDetail.jsx` | T | « Acompte & Solde » card: « Acompte (jours après réservation) », « Solde (jours avant) », « Annulation (jours après échéance) » |
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | « Annuler le séjour » action + read-only cancelled banner |
| `client/src/components/` | `client/src/components/PaymentDeadlinesAlert.jsx` | C | Dashboard card: fetches its rows, renders states, triggers the three actions |
| `client/src/components/` | `client/src/components/ReservationCancelDialog.jsx` | C | Confirmation dialog of rule 22 (recap + reason + notify checkbox) |
| `client/src/components/`, `client/src/pages/`, `client/src/services/reservationsApi.js` | `client/src/components/ReservationCancelDialog.jsx`, `client/src/pages/ReservationPage.jsx`, `client/src/services/reservationsApi.js` | T | Rule 60 — the dialog fetches `getCancellationPreview(reservationId)` on open and renders it (placeholders while loading, the refusal instead); the fiche no longer passes figures from the quote |
| `client/src/components/` | `client/src/components/CancellationCompensationsSection.jsx` | T | Shows `origin`, labels retained-deposit cards, links to the reservation |
| `client/src/components/` | `client/src/components/CancellationCompensationsPendingAlert.jsx` | T | Same labelling (a retained-deposit card is born `received`, so it never appears here — guard only) |
| `services/` | `client/src/services/paymentsApi.js` | T | New endpoints |
| `client/src/constants/` | `client/src/constants/paymentDeadlines.js` | T | State → French copy + severity badge map (presentation only); gains the two `*_to_request` states and the « Envoyer la demande » action label |
| `client/src/components/` | `client/src/components/CancellationCompensationsSection.jsx` | T | « Acompte conservé » badge + link to the cancelled stay on a `retained_deposit` indemnity |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `StatusBadge`, `ConfirmDialog`, `FormDialog`, `PageActionBar`, `EmptyState`, `ErrorAlert` | The alert card is built from `Alert` + `StatusBadge` exactly like `CancellationCompensationsPendingAlert`. |
| **Created (new generic)** | — | None: nothing here is reusable outside the payment-deadline flow. |
| **Specific (kept feature-local)** | `PaymentDeadlinesAlert`, `ReservationCancelDialog` | Both are bound to this feature's payload and business copy; the dialog is a `FormDialog` composition, not a new `<Dialog>`. |

### 4.3 API contract

| Method | Endpoint | Request body | Response | Notes |
|---|---|---|---|---|
| GET | `/api/dashboard/payment-deadlines` | — | `{ rows: [{ reservationId, reservationNumber, state, severity, clientName, propertyName, startDate, endDate, depositDue, balanceDue, dueDate, daysLate, cancelOn, canCancel, retainedDepositAmount, keptFromGuest, canRemind, remindType, requestSent }] }` | Admin only (403 for reception). Snoozed rows excluded. `retainedDepositAmount` / `keptFromGuest`: the cancel preview's (rule 60), 0 when no cancellation is offered. `state` gains `deposit_to_request` / `balance_to_request`; `requestSent` tells the client whether to label the action « Envoyer la demande » or « Relancer ». |
| POST | `/api/dashboard/payment-deadlines/:id/snooze` | `{ days?: 7 }` | `{ ok: true, snoozedUntil }` | Idempotent. |
| POST | `/api/dashboard/payment-deadlines/:id/remind` | `{ type: 'deposit' \| 'balance' }` | `{ sent: true, url, recipientEmail }` | Unchanged — it now serves **both** the first request and the reminders, and is the only way a money email leaves. Relays `paymentRequestService` errors verbatim (400 `EMAIL_NOT_SENT`, 502…). |
| POST | `/api/reservations/:id/cancel` | `{ reason?: string, notifyClient?: boolean }` | `{ ok, cancellationReason, retainedDepositAmount, indemnityAmount, keptFromGuest, writtenOffBalance, refundId, compensationId, emailSent }` | 409 `ALREADY_CANCELLED`; 403 `PLATFORM_RESERVATION`; 404 unknown. `keptFromGuest`: rule 61. |
| GET | `/api/reservations/:id/cancel-preview` | — | `{ cancellationReason, retainedDepositAmount, indemnityAmount, keptFromGuest, writtenOffBalance }` | Rule 60 — the cancel's own figures, nothing written; the cancel's refusals (409 / 403 / 404). `keptFromGuest`: rule 60 reading of 2026-11-10 (R45-C-L1). |
| GET | `/api/accounting/cancellation-compensations` | — | unchanged + `origin` on each row | Additive. |

---

## 5. Data model

```sql
-- properties: the acompte is now anchored on the booking, and the cancellation delay is per property
ALTER TABLE properties ADD COLUMN depositDueDays INTEGER NOT NULL DEFAULT 7;
ALTER TABLE properties ADD COLUMN cancelAfterBalanceDueDays INTEGER NOT NULL DEFAULT 7;
UPDATE properties SET balanceDaysBefore = 30 WHERE balanceDaysBefore < 30;   -- one-shot, guarded by the `migrations` table
ALTER TABLE properties DROP COLUMN depositDaysBefore;                        -- guarded try/catch, no reader left

-- reservations: cancellation state + alert snooze. `kind` gains the value 'cancelled'.
ALTER TABLE reservations ADD COLUMN cancelledAt TEXT;
ALTER TABLE reservations ADD COLUMN cancellationReason TEXT;
ALTER TABLE reservations ADD COLUMN cancelledBy INTEGER;
ALTER TABLE reservations ADD COLUMN paymentAlertSnoozedUntil TEXT;
CREATE INDEX IF NOT EXISTS idx_reservations_cancelled ON reservations(cancelledAt);

-- indemnities: where the money comes from
ALTER TABLE cancellation_compensations ADD COLUMN origin TEXT NOT NULL DEFAULT 'platform';
```

- `reservation_refunds.method` needs **no** schema change (`TEXT`, no CHECK constraint) — `retained`
  is a code-level addition.
- The `UPDATE properties SET balanceDaysBefore = 30` runs **once**, recorded in the existing
  `migrations` idempotency table, so an operator who later chooses 21 days is not overwritten at
  the next boot.
- `depositDaysBefore` is dropped only after every reader is gone; the `ALTER … DROP COLUMN` is wrapped
  in a try/catch so an older SQLite simply leaves the dead column in place.
- **2026-08-20 amendment — no schema change**, one data force-sync (rule 45):

  ```sql
  -- one-shot, recorded in `migrations`: the seeded dunning templates stop auto-sending
  UPDATE email_templates SET sendMode = 'manual' WHERE stableKey IN ('deposit_reminder', 'balance_reminder');
  ```

  Nothing else is touched: `email_log` history stays, so a reminder already sent is still deduped, and
  a reservation whose request left last week keeps its `*_overdue` state instead of falling back to
  `*_to_request`.

**Data impact:** existing reservations keep their stored `depositDueDate` / `balanceDueDate` — no
backfill, no recomputation, so no in-flight stay changes its promised dates. The only visible change
for existing rows is that a *late* one may now appear in the new dashboard card; nothing is written by
that. Cancellation is purely additive (no row is ever deleted by this feature).

## 6. UI / UX

**Dashboard — « Échéances de paiement » card** (above the iCal alerts, below the linen shortage):
`severity="error"` when any row is `cancel_due` or `unpaid_at_arrival`, else `severity="warning"`.
One line per reservation:

```
⚠  Échéances de paiement (2)
────────────────────────────────────────────────────────────
 [Solde impayé]  DUPONT Marie · Le Lodge · 12→19 sept.
 Solde 640,00 € — échéance 13 août, 8 jours de retard
 Annulation possible depuis hier · acompte conservé 274,00 €
                      [Relancer] [Reporter] [Annuler le séjour]
────────────────────────────────────────────────────────────
 [Acompte en retard]  MARTIN Luc · La Grange · 4→11 oct.
 Acompte 240,00 € — échéance 15 août, 4 jours de retard
                                  [Relancer] [Reporter]
```

- **Copy:** « Acompte à demander — échéance le {date} », « Solde à demander — échéance le {date} »,
  « Acompte en retard de {n} jours », « Solde en retard de {n} jours »,
  « Solde impayé depuis {n} jours — annulation possible », « Arrivée non réglée ». A `*_to_request`
  row past its due date appends « — échéance dépassée de {n} jours ».
- **Action label:** « Envoyer la demande » on a `*_to_request` row, « Relancer » everywhere else.
  Same button, same endpoint; the label is the only thing that changes, so the operator always knows
  whether the guest has been asked once or twice.
- **`info` rows** (`deposit_to_request`) render with the same layout in the `info` palette; the card's
  own severity is the worst of its rows (`error` > `warning` > `info`).
- **Cancel dialog** (`ReservationCancelDialog`): title « Annuler le séjour », recap block
  (client / logement / dates / n°), then two money lines — « Acompte conservé : 274,00 € » and
  « Solde abandonné : 640,00 € » — a « Motif » text field, a « Prévenir le client par email »
  checkbox (unavailable when the client has no address), and the destructive confirm. A warning
  states plainly: « Les dates seront remises à la vente. L'acompte encaissé est requalifié en
  indemnité (hors TVA) dans la comptabilité du mois en cours. » When nothing was collected it reads
  « Aucun acompte n'a été encaissé : rien n'est conservé. » instead.
  *Since rule 60 (2026-11-10):* the two lines read « Conservé en indemnité : … » and « Solde abandonné : … »,
  the server's figures (`cancel-preview`); the warning reads « … Le montant conservé est requalifié en indemnité
  (hors TVA) dans la comptabilité du mois en cours. », or « … Rien n'est requalifié en indemnité. » when nothing
  is kept. While the figures load the amounts are placeholders and the confirm is off; a refusal replaces them.
  The fiche's success message reads « {montant} conservés à titre d'indemnité (hors TVA). » or « Rien n'est
  conservé en indemnité. ».
  *Since 2026-11-10 (audits R45-C-L1, R45-RES-L2, rule 60 reading):* when the sum the notice states is not the
  indemnity, a third line reads « Somme conservée (indiquée au client) : … », in the same body style as the two
  others (same on phone, where the dialog is full screen); both success messages add « Somme conservée : … ».
  *Since 2026-11-10 (audit R44-C-L1):* the « Motif » and the « Prévenir le client par email » choice are reset only
  when the dialog opens (or opens on another stay): a failed confirm keeps both, so a retry never mails a guest the
  operator chose not to notify.
- **Comptabilité → Indemnités d'annulation:** the section subtitle now covers both origins, and a
  retained-acompte row carries an « Acompte conservé » badge plus a « voir le séjour » link.
- **Reservation page:** when cancelled, `PageActionBar` shows a red chip « Annulée le 19/08/2026 »
  (the day only — `displayDate` now trims the time part of a datetime column), the Save action is
  hidden, and « Annuler le séjour » no longer appears. The pricing summary shows the stay as it was,
  with no « Remboursements » line (rule 32bis).
- **Property detail:** the « Acompte & Solde » card keeps three number fields on one row —
  « % acompte », « Acompte (jours après réservation) », « Solde (jours avant) » — plus
  « Annulation (jours après échéance du solde) » below, with the helper text
  « Délai avant de pouvoir annuler un séjour dont le solde n'est pas réglé ».

**Responsive:**
- `xs` — one row per card block, buttons full-width and stacked (`flexDirection: { xs: 'column', sm: 'row' }`);
  the cancel dialog is `fullScreen`; the property card's number fields stack one per line.
- `md` — two number fields per line on the property card; alert rows keep their inline buttons.
- `lg` — the layout above; the alert never scrolls horizontally.

**Sticky action bar:** unchanged on the Dashboard (`PageActionBar title="Tableau de bord"`).
`ReservationPage` gains one `actionsAfter` entry — icon `EventBusyIcon`, tooltip
« Annuler le séjour », color `error`, hidden for reception and for non-direct platforms.
*Since 2026-11-10 (audit R44-C-L2):* while the fiche holds unsaved changes, « Annuler le séjour » and « Supprimer » are
held like « Transformer en devis » (#918): tooltip « Enregistrer d'abord les modifications. », `aria-disabled`, still
focusable, nothing opened or sent; in the phone's « Plus d'actions » menu the reason prints beneath the item. Saving or
undoing the change gives them back. *Why:* a cancel on a dirty fiche replaced it and lost the typed edits, or the
leave guard then offered « Enregistrer et quitter » on a stay already cancelled (409) or deleted.

## 7. Test plan

### Server unit tests — **55 new, suite at 9347 green (2026-11-02)**
- [x] 2026-11-10 (audit R45): `tests/cancellation-kept-shown-before-cancel.unit.test.js` (3, rule 60 reading) — the
      preview answers the sum the notice states and the cancel keeps it, net of a caisse refund; the dashboard row
      carries it. `tests/cancel-history-reason-french.unit.test.js` (3, rule 23 reading) — the derived « Motif » keys read
      French, a typed reason as typed, the stored row untouched. `tests/cancellation-notice-neutral-opening.unit.test.js`
      (3, rule 63) — the seed, a fresh install, the one-shot on the exact sentence only. `cancellation-preview` compares
      `keptFromGuest` too.
- [x] `tests/cancellation-notice-kept-sum.unit.test.js` (14, 2026-11-10, rule 61) — the notice states `keptFromGuest`,
      equal to the preview, the cancel answer and the stored entry, for every way the money stands; the template migration.
- [x] `tests/cancellation-kept-caisse-absorption.unit.test.js` (5, 2026-11-10, rule 61 reading R44 L1) — every other
      caisse money absorbs the caisse refunds before the caisse acompte.
- [x] `tests/cancellation-kept-email-wiring.unit.test.js` (3, 2026-11-10, rule 61, R44 L3/L5) — the preview and the auto
      pass state the same figure; the token labels.
- [x] `tests/cancellation-notice-after-later-refund.unit.test.js` (6, 2026-11-10, rule 62) — the refunds made since the
      cancel come off the sum the notice states, never below 0.
- [x] `tests/devis-single-payment-by-validity.unit.test.js` (27, 2026-11-09, D23) — rules 5 amendment and 56: a
      devis 30 to 61 days out never owes its acompte after its solde, one payment due on `validUntil` inside the
      window, on the devis, its PDF, its link quote, its conversion and the converted stay's later saves; rule 47 for
      a reservation unchanged (specs/payments/deposit-blocks-the-dates.md rule 19).
- [x] `tests/devis-single-payment-restore.unit.test.js` (6, 2026-11-09, audit R33 N1) — rule 56 amendment: the
      stored columns re-stored as the single payment, an acompte link paid before the re-store converts at the
      stored split (specs/payments/deposit-blocks-the-dates.md rule 20).
- [x] `tests/devis-converted-promise.unit.test.js` (6, 2026-11-09, audits R34-RES-L1, L2) — rule 57: the stay of
      a no-acompte devis keeps its single payment across saves, the devis carrying the promise is not deletable
      while its stay exists (specs/payments/deposit-blocks-the-dates.md rules 21, 22).
- [x] `tests/stay-delete-settled-note.unit.test.js` (5, 2026-11-10, audit R36-DB-M2) — rule 58: a stay whose only
      money is a settled note is refused deletion, its client and logement too, an approved iCal cancellation keeps it
      cancelled, `stayMoney` reads it as money and nights held; no note, `[]` or blanks delete as before.
- [x] `tests/stay-delete-caution-held.unit.test.js` (4, 2026-11-10, audit R36-DB-L1) — rule 58: a held caution refuses
      the stay, client and logement deletes, keeps the iCal-approved stay as cancelled; a returned one refuses nothing.
- [x] `tests/refund-before-cancellation.unit.test.js` (16 of 22, 2026-11-02) — rule 55: acompte 274 €, 100 €
      given back, then cancelled → 174 € kept (avoir, card, register); every 706 / 4457 / 4671 account, 75880000
      and the client account at 0 once the rest goes back; a paid solde absorbs the refund (274 € kept); a plan
      keeps 1 960 € after 100 €; awkward refunds on every bucket of a plan (100,05 + 0,07 €, 33,37 €, 6 €) net
      to the cent; a refund of the whole acompte leaves nothing to requalify; the caisse interne changes nothing.
      Reading of 2026-11-02 (review of PR #926): the #22226 shape keeps 126,38 € after 50 € and gives back what it
      would without the refund; the #14 shape reverses 218,16 + 24 € and every account nets to 0; the solde
      absorbs what it collected (256 € kept, a 12 € tax line); options refunds of 126,01 to 199,99 € with a paid
      solde net every account to the cent at 5,5, 10 and 20 %; contribs a cent off, and an installment split a
      cent short, keep exactly what was collected. Second review of PR #926: deleting a refund the cancellation
      deducted is refused (409) and the fiche offers no « Supprimer », the books and the register unchanged, while a
      later refund and the caisse interne stay deletable; contribs 274,01 + 0,01 € snap onto the largest bucket and
      keep 274 €; 180 random legacy acomptes cancelled at 5,5, 10 and 20 % leave 706 and 4457 at 0; a legacy acompte
      netted of two refunds (case 16) leaves them at 0.
- [x] `tests/cancelled-stay-absorbed-refund-deletion.unit.test.js` (9, 2026-11-02, audit R16-L1 and review of PR
      #930) — rule 55 reading: a 100 € refund the paid solde absorbed is deleted by the API and offered on the fiche,
      the register back at 914 € (274 € indemnity) and the avoir unchanged; a 700 € refund (214 € kept) and a refund
      with no solde paid stay refused, on the fiche too; two refunds the solde held together are deleted one after
      the other; 400 + 400 € (114 € kept) and 300 + 300 + 100 € (214 € kept) are all refused. Review F1: on a stay
      with a withheld solde commission (contribs, and legacy stay #22226) the absorbed refund is deleted, the avoir
      at 293,20 € / 129,79 €, and everything given back afterwards nets every account as with no refund; a refund
      that moves the kept total (700 €), a kept bucket (600 €) or the legacy acompte (72,76 € kept) stays refused.
- [x] `tests/cancelled-stay-absorbed-refund-fiche.unit.test.js` (2, 2026-11-02, audit R17-L1) — rule 55 reading,
      on the fiche itself: through `reservationsController.getById` on the real database, a 100 € refund the paid
      solde absorbed carries `deleteRefund` and the DELETE route deletes it; a 700 € refund (214 € kept) carries no
      action and the DELETE route refuses it (409). A failure reading the netted refunds is logged, not swallowed,
      and turns both cases red.
- [x] `tests/cancelled-stay-withheld-commission.unit.test.js` (8, 2026-11-02) — rule 55 reading (residual A): the
      acompte's and the solde's commissions are named on the avoir (293,20 € = 274 € kept + 19,20 €, card the
      same, history 274 €); everything given back leaves 706, 4457, 4671 and the client account at 0, 75880000 at
      −27,42 € and 622600 at +27,42 €; the #22226 shape (no contribs) at −6,82 / +6,82 €; an acompte alone and a
      solde alone; no commission → the same avoir as before; « Commission retenue » on the fiche; « Acompte et
      commission conservés » when the solde's commission is added (9 since the review of PR #929).
      `tests/cancelled-stay-refunded-solde-commission.unit.test.js` (6, 2026-11-02, review of PR #929) — rule 55
      reading (F1): 640 / 630 / 620,80 / 300 € of the solde refunded before the cancellation requalify 0 / 10 /
      19,20 / 19,20 € of its commission, and give 706, 4457, 4671 and the client 0, 75880000 −27,42 €, 622600
      +27,42 € once everything is given back; the commission lands on the buckets still holding solde money; the
      #22226 shape, its solde refunded before, at −6,82 / +6,82 €.
      `tests/cancelled-stay-caisse-interne.unit.test.js` (1 of 5) — an acompte paid in caisse interne writes no
      avoir and no indemnity, the books untouched (P1).
- [x] `tests/payment-schedule-local-booking-day.unit.test.js` (7, 2026-10-30) — rule 54: `toIsoDay` on a date-only value, a UTC datetime and garbage; the last-minute threshold and the acompte deadline from a 00:30 timestamp; clock frozen at 31/10 00:30 Paris, a devis and a reservation (real controller, fiche preview included) keep their schedule across an unchanged save
- [x] `tests/reservation-cancellation.unit.test.js` — rule 48: the « acompte never collected » case now expects `unpaid_deposit` (spec review 2026-10-27)
- [x] `tests/payment-schedule.unit.test.js` (9) — deposit due = booking + N and frozen across
      recomputes; devis → `validUntil`; balance = `max(start − 30, booking)`; late booking clamps to
      the booking day; nothing-to-collect → NULL; `cancelOn = balance + 7`; an absent setting falls
      back to the policy default instead of collapsing to "due the same day".
- [x] `tests/payment-deadlines.unit.test.js` (10) — the four states and their precedence; both-late
      collapses into one row; platform rows excluded (Lodgify is direct); snooze hides then re-shows
      without moving the deadline; no cancel action from the arrival day on; ordering.
- [x] `tests/reservation-cancellation.unit.test.js` (11) — against the real `schema.sql`: kind flip +
      stamps, **`validateAvailability` accepts the dates again**, amounts left untouched, avoir +
      indemnity written, nothing written when the acompte was never paid, history entry, open payment
      links retired, 409 on the second call, 403 on a platform booking, 404 unknown.
- [x] `tests/cancellation-requalification.unit.test.js` (5) — avoir lines mirror the acompte's buckets
      at the sale VAT rate; contribs that disagree with the stored acompte fall back to a single line
      so the total stays exact; the indemnity is born `received` with `origin='retained_deposit'`.
- [x] `tests/cancellation-accounting.unit.test.js` (4) — the acompte's month is byte-identical before
      and after the cancellation; the cancellation month carries the avoir + the indemnity and no
      séjour money; the pair nets to zero with the VAT reversed on one side and absent on the other;
      the month's journal balances debit = credit.
- [x] `tests/payment-dunning-emails.unit.test.js` (8) — both anchors in the cron and in the manual
      queue; money that arrived is never chased; devis excluded; one send ever; an anchor the cron
      cannot query is skipped rather than mailed to everyone.
- [x] `tests/deposit-request-on-booking.unit.test.js` (6) — sent for a direct booking with an email;
      the six skip reasons; a throwing sender never escapes (the booking stands).
- [x] Updated: `pricing-deposit-disabled`, `balance-request-runner` (rewritten for the widened rule),
      `reservations-search` (+ a cancelled-stay case), `email-log-model`, `email-auto-send-runner`,
      `email-manual-queue`, `emails-controller`, `cancellation-compensations-model`,
      `ical-cancellation-approve-compensation`.
- [x] Rule 60 (2026-11-10): `tests/cancellation-preview.unit.test.js` (10) — the preview equals the cancel's answer,
      history entry and indemnity on every money shape, writes nothing, answers the cancel's refusals; the dashboard
      `cancel_due` row takes the preview's figure. `payment-deadlines.unit.test.js`: the pure row no longer carries one.

### Client tests — **8 new, suite at 1006 green**
- [x] `components/__tests__/PaymentDeadlinesAlert.test.jsx` (7) — renders nothing when empty; the
      cancel-due and deposit-overdue renderings; « Relancer » calls the endpoint with the server's own
      `remindType`; a client without an email cannot be reminded; « Reporter » snoozes and reloads;
      the cancel dialog's recap and payload.
- [x] `CancellationCompensationsSection.test.jsx` — a `retained_deposit` indemnity is labelled
      « Acompte conservé » and links to its stay.
- [x] `PropertyDetail.test.jsx` — the three delay fields render with the new labels and defaults, and
      the old « Acompte (jours avant) » is gone.
- [x] `npx vitest run` green (127 files); `npm run test:e2e` green (Playwright).
- [x] Rule 60 (2026-11-10): `ReservationCancelDialog.server-figures.test.jsx` (3) — the server's figures rendered,
      placeholders and no confirm while loading, a refusal shown with the confirm off; `ReservationCancelDialog.test.jsx`
      and the three `PaymentDeadlinesAlert` cancel tests read the preview.
- [x] 2026-11-10 (audits R45-C-L1, R45-RES-L2): `ReservationCancelDialog.kept-from-guest.test.jsx` (3) — 0,00 € in
      indemnity and the 180,00 € the notice states, the net sum after a caisse refund, one line when they agree;
      `PaymentDeadlinesAlert.kept-from-guest.test.jsx` (3) — the row names the sum, once when it is the acompte kept, and
      the success message names it.
- [x] 2026-11-10 (audits R44-C-L1, R44-C-L2): `ReservationCancelDialog.failed-confirm.test.jsx` (2) — a rejected
      confirm keeps the reason and the unticked « Prévenir le client », the retry sends the same choice; reopening starts
      over. `pages/__tests__/ReservationPage.cancel-delete-dirty.test.jsx` (4) — a dirty fiche holds « Annuler le séjour »
      and « Supprimer » with the reason, focusable and inert; undoing the change gives them back; the phone menu prints
      the reason.

### Manual UI verification
- [x] Dashboard: the card renders the two states with their actions, and disappears when nothing is
      late (verified in the browser against seeded data).
- [x] Cancellation from the card: dialog recap → confirm → the stay leaves the calendar, the fiche
      shows « Annulée le … » read-only, and Comptabilité shows the « Acompte conservé » indemnity.
- [x] Property detail: the three delays save and reload.
- [x] Mobile (`xs`): the alert stacks, buttons are full-width, the cancel dialog is fullscreen.

### Amendment 2026-08-20 — tests to add/update

**Server — 17 new, suite at 3314 green.**
- [x] `tests/payment-deadlines.unit.test.js` (+7) — the two `*_to_request` states; a never-asked solde
      never reaches `cancel_due` (rule 12bis); `deposit_to_request` appears on the creation day and
      survives its due date with the « échéance dépassée » copy; a sent request flips the row to its
      `*_overdue` twin; the solde becomes « à demander » ON its due date and not the day before;
      ranking; a platform booking never produces one. The « chase the bigger one » assertion is
      **reversed**: it pinned the rule-17ter bug.
- [x] `tests/default-email-templates-seed.unit.test.js` (+2) — no `PAYMENT_STABLE_KEYS` template ships
      `sendMode: 'auto'` (rule 44), and no key in that list is stale.
- [x] `tests/migrate-payment-templates-to-manual.unit.test.js` (+6, new) — the two `auto` rows flip; a
      stay email is left alone; a disabled reminder stays disabled; a second boot is a no-op; the
      one-shot guarantee is documented as living in the `migrations` table, not in the function.
- [x] `tests/payment-dunning-emails.unit.test.js` (+2) — a reminder is not queued until its own request
      has left (rule 40bis); **an Airbnb booking never enters the queue on a payment anchor**
      (rule 40ter — the regression PR #458 fixed on the cron side), while a Lodgify one does.
- [x] Deleted with their subjects: `tests/balance-request-runner.unit.test.js`,
      `tests/deposit-request-on-booking.unit.test.js`.
- [x] Fixtures gaining `platform` / `depositRequestSent` / `balanceRequestSent`: `email-log-model`,
      `email-manual-queue`, `emails-controller`, `payment-deadlines`.
- [ ] **Not covered by a test:** « creating a direct reservation sends no email ». The guarantee is the
      deletion of `depositRequestOnBooking.js` — there is no longer a module to call — and the repo has
      no precedent for source-scanning tests, which is what asserting an absent call would take.

**Client — 4 new, suite at 1042 green.**
- [x] `PaymentDeadlinesAlert.test.jsx` (+4) — the to-do state renders with « Envoyer la demande » and
      no cancel button; the click posts the server's own `remindType`; the « échéance dépassée » copy;
      the title counts late rows and to-dos separately.
- [x] `npx vitest run` green (131 files). `npm run test:e2e` — see below.
- Spec review 2026-10-27 (rule 47): `server/src/tests/deposit-not-due-after-solde.unit.test.js` (3 tests — cap, stored date untouched, stay booked 32 days out).

## 8. Out of scope

- **Un-cancelling.** No restore action; a mistake is fixed by re-creating the reservation and by
  reopening/deleting the indemnity card (both already possible).
- **Automatic cancellation.** Explicitly refused (§1 arbitrages) — the cron never cancels.
- **Automatic dunning.** Explicitly refused (§1 amendment, 2026-08-20) — the cron never sends a money
  email either. Re-enabling it later means one flag per template, not a rewrite.
- **A « tout envoyer » bulk action** on the dashboard card. Each send is one deliberate click on one
  reservation; a bulk button would rebuild the automatic behaviour by hand.
- **Partial retention.** The whole acompte is kept, never a percentage or a scale.
- **Cancellation conditions on the client side** (public site, devis PDF wording) — the schedule is
  enforced internally first; the guest-facing contractual copy is a separate pass.
- **Push notifications** for the new deadlines; the dashboard card is the only surface.
- **Platform reservations' own cancellation policies** — untouched, they keep the iCal flow.

## 9. Open questions

- Q: Should the « Annulées » stays get their own filter on `ReservationsUpcomingPage`?
  - A: Not in this spec — search + the indemnity card's link cover retrieval (rule 26). Revisit if
    Adrien misses them in a list.
- Q: Should `cancelAfterBalanceDueDays` be global rather than per property?
  - A: Per property, to sit beside `balanceDaysBefore` in the same card; both properties are set to
    the same values today.
- Q: **Resolved 2026-08-20** — should GuestFlow chase the acompte and the solde by itself?
  - A: **No, not for now.** Every money email is validated and sent by Adrien; the dashboard card is
    the to-do list that guarantees none is forgotten. Reopen only if the daily click becomes a chore
    *and* the deadline data has proven trustworthy for a full season.
- Q: Should a `*_to_request` row raise a push notification, since nothing else will chase it?
  - A: Not in this amendment — the dashboard card is still the only surface (§8). Revisit if a request
    is actually forgotten in practice.
