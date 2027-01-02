# Payment link lifecycle — no link stays payable longer than its purpose

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/payment-link-lifecycle` _(base `inte/plugins`)_ |
| **Created** | 2026-10-30 |
| **Author** | Adrien |
| **Related PR** | PR6: [#912](https://github.com/adn-dev-adrien/guestFlow/pull/912) |
| **Summary to validate** | [docs/specs/2026-10-30-payment-link-lifecycle.html](../../docs/specs/2026-10-30-payment-link-lifecycle.html) |

> **Reviewed 2026-11-26 (rule-by-rule money audit).** Rule 31 (money predicate also counts settled mid-stay notes) and rule 6 (scope: basket links live 30 min) corrected. Rules 38-42, 46-54, 64-66 checked by identifier/route presence only.

---

## 1. Context

### 1.1 The finding that triggered this spec (audit round 6, N2)

A payment link whose stay was deleted (an **orphan**) can still be paid, and nobody is told:

- `paymentPollRunner.applyPaidEffect` returns `{ effect: 'no-reservation' }`;
- `processPaidLink` routes `no-reservation` to no alert branch (only `reservation-cancelled` and the
  `installment-*` effects alert) and answers `status: 'paid'`;
- calling the notifier would not help as it stands: `notificationService.notifyPaidAfterCancel` returns
  `{ skipped: 'not_found' }` when the stay is missing, and the rule-8 retry path
  (`retryPendingCancellationsOnce`, branch `pay.paid` with no reason) hits the same skip.

The 22/10 production copy holds **3 open orphan links**, all `full`, all still payable at Qonto:

| Link | Former stay | Amount |
|---|---|---|
| #13 | 22299 | 762,80 € |
| #14 | 22300 | 214,94 € |
| #16 | 22302 | 672,80 € |

1 650,54 € can be paid into rows that no longer exist. The only signal today is the boot
`console.warn` of [index.js](../../server/src/index.js) (« to deactivate by hand at the provider »).
Whether prod has deactivated them by hand since 22/10 is unverified.

### 1.2 What already exists

Deactivation is no longer missing (the 2026-09 note « `deactivate` never called » is out of date):
[paymentLinkDeactivation.js](../../server/src/domains/payments/utils/paymentLinkDeactivation.js) calls
`provider.cancelLink` (Qonto `PATCH /v2/payment_links/{id}/deactivate`) in these places:

| Where a link is abandoned | Code | Remote deactivation |
|---|---|---|
| Stay cancelled from the fiche / dashboard | `utils/cancelReservation.js` → `reservationCancellationController` → `deactivateAbandonedLinks` | immediate, marker on failure |
| Stay cancelled by an iCal import | `models/icalCancellationModel.js` `abandonOpenLinks` | marker only, poll deactivates |
| Stay / devis / client / property deleted | `deactivateOpenLinksBeforeDelete` (reservations, devis, clients, properties controllers) | immediate; **the delete is refused** when it fails |
| Link replaced (amount drifted, deposit↔full swap, public mode flip) | `paymentRequestService.mintPaymentLink` / `mintInstallmentLink`, `publicPaymentController.pay` → `retireOpenLink` | immediate, marker on failure |
| Amount changed by the fiche, the devis conversion, the VAT regime switch, an installment rebalance | `paymentLinksModel.retireForAmountChange`, `staleLinksOfStay`, `devisModel`, `vatRegimeSwitchModel`, `installmentsController` | marker (`cancelReason = 'amount-changed'`), poll deactivates |
| Bucket settled another way | `paymentLinksModel.retireSettled` (each poll pass and after each paid link) | marker (`cancelReason = 'settled'`) |

The retry loop is `retryPendingCancellations` (plugins-phase-3a rule 8): read the payment, then
`cancelLink`, then clear `remoteCancelPendingAt`; a rate limit stops it.

Every link is **created** in exactly two functions of
[paymentRequestService.js](../../server/src/domains/payments/utils/paymentRequestService.js): `mintPaymentLink`
(`deposit` / `balance` / `full`; reached from the fiche « Demander le paiement » / « Renvoyer la
demande », the dashboard « Envoyer la demande / Relancer », the public `/public/v1/booking-requests/:id/pay`,
`POST /api/payments/reservations/:id/payment-links`) and `mintInstallmentLink` (an échéance, from the
fiche and the « à valider » queue). Both **reuse** an open link of the same type while its amount
matches. The SAS creates no link: it records payments at the door, which `retireSettled` turns into
retired links.

Every link is **settled** (marked paid) in `paymentLinksModel.markPaid` (`open | expired → paid`), by
`processPaidLink` (webhook, poll, public `/status`), or in `markRetiredLinkPaid` /
`clearRemoteCancelPending` for a retired link found paid (`settleRetiredPaidLink`,
`bookAmountChangedPaidLink`, `bookInstallmentPaidAfterAmountChange`). Amount-changed paid links are
booked through `ledgerLinks.bookPaidAfterAmountChange`.

### 1.3 The gaps

1. **Orphans:** links of stays deleted *before* the delete guard existed are still open (N2), and a
   payment on them is silent.
2. **Links never expire.** Qonto has no expiry field and answers `expiration_date:
   0001-01-01T00:00:00Z` (`knownExpiryMs` reads it as « none »). A request sent in May stays payable in
   December, at May's amount, and the poll keeps asking about it once a day forever (fair-use cost).
3. **An unpaid stay keeps a payable link after its dates were taken** by another reservation. A devis
   never blocks its dates (only `kind = 'reservation'` rows do, `reservationsModel.getOccupiedReservations`),
   so a platform booking imported by iCal over a direct devis, or a second devis paid first, leaves the
   first link payable: its payment converts the devis into an over-booking (`bookingConflictAt` +
   alert). An unpaid direct reservation overlapped by an iCal import is in the same position.
4. **A stay that has started keeps its open links** — the acompte link of a guest already on site.
5. **A duplicate set aside (`kind = 'superseded'`)** keeps its open links (no code abandons them).

## 2. Goal

A payment link can be paid only while it serves its purpose: at most 36 hours after it was minted,
never once the stay has begun, never on a stay that is gone, cancelled, or whose dates were taken. A
payment that still lands on an orphan link reaches the operator at once.

## 3. Functional rules

Rules are numbered for identity; new ones are appended at the end, never inserted.

### 3.A Vocabulary

1. **Two ways a link leaves `open`.** GuestFlow distinguishes:
   - **lapsed** (`status = 'expired'`): the link ran out of time — its validity ended (rule 6) or the
     stay began (rule 9). The money of a payment made before the deactivation reached the provider is
     **the stay's money** and is booked like any payment (`markPaid` already accepts `expired`, and the
     webhook already processes an `expired` link).
   - **withdrawn** (`status = 'cancelled'`): the link lost its object — stay deleted (orphan), cancelled,
     set aside, dates taken, amount changed, bucket settled, link replaced. A payment found on it is
     handled by the existing rule 8 / rule 24 / rule 31 paths (alert, refund, or booking at the old
     amount); this spec adds the orphan reason (rule 3) and the dates-taken reason, whose payment is
     recorded on the fiche in date conflict (rule 33).
2. **`cancelReason` gains values** (the column keeps its name; it is the reason of either state):
   `orphan`, `superseded`, `dates-taken`, `operator` (rule 42), `refunded` (rule 56) (withdrawn) and `validity`,
   `stay-started` (lapsed). A stay
   cancellation keeps writing `NULL` (unchanged: the ledger reads it as « Lien retiré »).

### 3.B Orphan links (decision 1, 2026-10-30)

3. **A payment on an orphan link alerts the admin.** When the paid effect finds no stay
   (`no-reservation`, from `applyPaidEffect` or `bookPaidAfterAmountChange`) — on the live path
   (`processPaidLink`) and on the retry path (`retryPendingCancellationsOnce`, every branch) — the link
   keeps the provider's payment id and date (`paid` on the live path; a withdrawn row stays `cancelled`
   with `paidAt`, as rule 8 already does; a money record, never deleted), nothing is booked,
   no confirmation is sent, and `notifyPaidAfterCancel(link, { orphan: true })` is called.
4. **`notifyPaidAfterCancel` handles a missing stay.** With `orphan: true` (or when the stay is not
   found, whatever the options), it no longer skips: it sends a push and an e-mail
   - subject « Paiement reçu sur un lien sans séjour — {montant} »;
   - body: link number (`#id`), type (acompte / solde / séjour / échéance), amount, the day the link was
     created, the day it was paid, the provider's link id and payment id, and the former stay number
     (`reservationId`, « séjour supprimé ») — **no link to a fiche** (there is none);
   - action line: « Action requise : retrouver le client et rembourser ce paiement depuis votre espace
     du prestataire de paiement. »
   The push carries no `url`. Best-effort, like every admin notification. The payment's id and date
   reach the notifier in the options (`{ orphan: true, paidAt, providerPaymentId }`): the link handed to
   it is the row read before the payment was stamped (implementation reading, 2026-10-30).
5. **At the first boot of this version, the open orphans are withdrawn once.** An idempotent migration
   (`migrations.name = 'orphan_payment_links_withdrawn_v1'`) sets every **open** link whose stay row is
   missing to `cancelled`, `cancelReason = 'orphan'`, `remoteCancelPendingAt = now` (when it has a
   `providerLinkId`), and logs one line per link:
   `[migration:orphan-links] link #13 (full, 762,80 €, former stay 22299) withdrawn: deactivation owed at qonto`.
   No network call at boot (database.js is synchronous). The first poll pass (110 s after boot) reads
   each one's payment, then deactivates it (rule 8); its result is logged per link —
   `[payments] orphan link #13 deactivated at qonto` or, if it had been paid meanwhile, the rule-4 alert
   is sent. An open orphan without a `providerLinkId` (never reached the provider) is withdrawn without the
   marker and logged `… withdrawn: no provider link to deactivate` (reading recorded at implementation,
   2026-10-30). The boot `console.warn` of `index.js` stays, for the cancelled-with-marker orphans still
   owed while the plugin is off.

### 3.C Validity — 36 hours (decision 2c)

6. **Every link minted from this version on is valid 36 hours from its creation.** `mintPaymentLink` and
   `mintInstallmentLink` store `expiresAt = createdAt + 36 h` (ISO, UTC), whatever the provider
   answers (Qonto's zero-time sentinel is ignored as today). The duration is one constant,
   `PAYMENT_LINK_VALIDITY_HOURS = 36` in `server/src/shared/paymentLinks.js`. *(Scope: the stay's own
   links. A guest-order basket link (`mintBasketLink`, `mintSaleLink` without `validityMinutes`) lives 30
   minutes — guest-app.md rules 35-36; a plugin may pass its own `validityMinutes`, 1 to 1440.)* The 36 h count from the
   creation, never from a send: a send never pushes `expiresAt` back (decided 2026-10-30, §9 Q1); rule 8
   is what keeps a sent link usable. Links already open at the upgrade: rule 34.
7. **A link past its `expiresAt` lapses.** The lifecycle pass (rule 16) moves it `open → expired` with
   `cancelReason = 'validity'` and `remoteCancelPendingAt = now`, then deactivates it at the provider
   (rule 18). A lapsed link leaves the poll worklist (only `open` rows are polled).
8. **A request never carries a link about to lapse.** `mintPaymentLink` / `mintInstallmentLink` reuse an
   open link only while it has at least `PAYMENT_LINK_MIN_REMAINING_HOURS = 24` hours left; otherwise it
   is retired (`retireOpenLink`, reason `validity`, so the existing « paid meanwhile → refused »
   guard applies) and a fresh one is minted. So every e-mail that leaves with a link gives the guest at
   least 24 h, whatever the delay between the mint and the operator's send — nor is a link reused that
   rule 9 lapses at the next pass (rule 51). The retired link **lapses**
   (`expired`, `validity`, rule 1), it is not withdrawn; it is deactivated at once and gets its last look
   (rule 19). An acompte request and a full request started at the same moment for one stay end with a
   single open link: the mints of a stay run one after the other, whatever their type, under one lock
   `reservation:<id>` shared by a devis and the reservation it became (re-review of #897: retiring an older
   link waits on the provider, and a per-type lock let the other mint slip in, leaving two links open, or
   a full request reusing a link being retired; test `payment-link-concurrent-types`). Its `expiresAt` becomes the moment it lapsed, so its ledger row never names a future end
   (review of #894; the same for a stay-started lapse). A link with no known end (Qonto's sentinel) cannot promise 24 h and is never reused; a link
   whose amount drifted is withdrawn as before (`cancelled`, no reason) (readings recorded at
   implementation, 2026-10-30).

### 3.D The stay's own life (decisions 2a, 2b)

9. **A stay that has begun lapses its links.** From 00:00 Europe/Paris on `startDate`, the open links of
   the stay (and of the devis converted into it) of types `deposit`, `balance`, `full`, `installment`
   lapse with `cancelReason = 'stay-started'`. `complement` links are not concerned (they are paid on
   site). A link **minted on or after** the arrival day (the operator sends the solde to a guest who
   arrived without paying) is not lapsed by this rule; only its 36 h apply. « Séjour passé » means
   exactly this: 00:00 Europe/Paris on the arrival day, not the check-in hour, not the departure
   (decided 2026-10-30, §9 Q3). The arrival day is the converted stay's when the devis was converted
   (a re-dated stay counts at its new date), the devis's own otherwise: a devis whose dates have
   arrived lapses its request too (reading recorded at implementation, 2026-10-30).
10. **An unpaid stay whose dates are taken withdraws its links** (decided 2026-10-30, §9 Q4). Every open
    link of an **unpaid** row (rule 31), whether a devis not converted or a reservation, is withdrawn
    (`cancelReason = 'dates-taken'`) as soon as **a stay that holds the dates** (rule 37) overlaps one of
    its nights. Two unpaid rows on the same nights both keep their links: the first paid wins, and its
    payment, which makes it hold the dates, withdraws the other's (decided 2026-10-30, §9 Q11). The
    overlap is the reservation part of what the public `pay` already reads (`getOccupiedReservations` →
    `buildOccupiedDatesFromReservations` + `rangeHasBlockedNight`, neighbours' late check-out / early
    check-in included; establishment closures left out, §9 Q10), computed **without the row itself** and
    without the stay its devis became. Adrien's two cases:
    - a direct devis sent with its link, then a platform booking imported by iCal on overlapping dates:
      the import withdraws the devis's link, and the over-booking cannot happen;
    - two devis on overlapping dates: the first paid is converted into a reservation, which withdraws
      the other's link.
    The check runs synchronously after every write that makes a reservation appear on nights or move
    onto them (rule 32), the deactivation following the commit; and in the lifecycle pass (rule 16) as
    the safety net for any path rule 32 would miss.
    Readings recorded at implementation (2026-10-31, PR5): SQL picks the open links of the devis and
    reservations near the stay's nights (one day wider each side), and the overlap is read in JS with
    `buildOccupiedDatesFromReservations` + `rangeHasBlockedNight` on each holder (`utils/datesTaken.heldOverlaps`),
    so a neighbour leaving on the arrival day frees the night and a late check-out takes it. « Unpaid » is read on
    the stay a devis became when it was converted. Every open link of the row goes, whatever its type; the row's
    history says « retiré : dates prises par la réservation {n°} », and the withdrawn link carries the stay that took
    the nights (`takenByReservationId`, the cause when it is one of the holders). The deactivation marker is set on the
    link (`remoteCancelPendingAt`), so the poll's read-then-deactivate of plugins-phase-3a rule 8 always runs on it.
11. **No link is minted on an unpaid row whose dates are taken.** `mintPaymentLink` and
    `mintInstallmentLink` refuse before any provider call when a stay that holds the dates (rule 37)
    overlaps: 409 `DATES_UNAVAILABLE`, « Dates déjà prises par une autre réservation : aucun lien
    créé. » (the public `pay` keeps its own check and wording). An overlap with another **unpaid** row
    refuses nothing (rule 10, first paid wins).
    Reading recorded 2026-10-31 (review of #907, m1): the nights can be taken or closed while the provider creates
    the link, and no withdrawal can see a link not stored yet. Both mints check rule 55 and this rule again just
    before storing it; on a refusal the fresh link is stored withdrawn (`dates-taken` for taken nights) and
    deactivated at once, the marker kept for the poll when that fails, and the request is refused.
12. **A stay set aside (`superseded`) withdraws its links** (`cancelReason = 'superseded'`), in the
    lifecycle pass and in `supersededDuplicates` when it sets the row aside.
    Reading recorded at implementation (2026-10-31, PR5): the pass reads the set-aside kind on the row and on the
    stay its devis became, like a cancellation (rule 13); both paths set the deactivation marker, and a link that
    never reached the provider is withdrawn without it.
13. **Cancelled and deleted stays keep their current behaviour** (§1.2): immediate deactivation, delete
    refused when it fails. The lifecycle pass also catches any open link whose stay is `cancelled` or
    missing (defence in depth: `cancelReason` `NULL` resp. `orphan`).

### 3.E Payments around the deadline (the 35 h 59 race)

14. **A payment made before the deactivation reached the provider is booked.** Three paths see it:
    - the **webhook** (already processes `open | expired`): `processPaidLink` → `markPaid`
      (`expired → paid`) → the normal effect and confirmation;
    - the **lifecycle pass**, which deactivates **first** and reads the payment **after** (rule 18), so
      no payment can start after the read;
    - one **last look** (rule 19) for a payment the provider completed after that read (a 3-D Secure
      step in flight at the deactivation).
    For a withdrawn link, the existing withdrawn handling applies (alert, nothing booked, refund), plus
    the orphan alert of rule 3; a `dates-taken` link found paid is the exception, recorded on the fiche
    (rule 33).
15. **A new link minted while the old one was paid at the deadline** is the existing double-payment
    case: the first payment settles the bucket, `retireSettled` retires the second link; if both were
    paid, `secondPaidLink` records the refund owed and alerts (rules 23-24, 31 of plugins-phase-3a).
    Nothing new.

### 3.F The lifecycle pass

16. **One pass applies rules 7, 9, 10, 12, 13.** `utils/paymentLinkLifecycle.js` `retireLapsedAndWithdrawn(database, { now })`
    selects, in SQL, every `open` link that crossed a trigger, moves it in one transaction
    (`UPDATE … WHERE id = ? AND status = 'open'`, so a webhook that paid it meanwhile wins), and returns
    the moved rows. Two refinements are read in JS on the rows SQL selected: Qonto's zero-time sentinel
    (no expiry) and the Paris day a link was minted (rule 9), which SQLite cannot compute. Order inside
    the pass: a cancelled or missing stay first (rule 13), then the validity (rule 7), then the arrival
    (rule 9) — a link past several triggers carries the first one's reason. Within « a stay withdrawn », a missing,
    cancelled or set-aside stay (rules 12, 13) goes before dates taken (rule 10) (reading recorded at
    implementation, 2026-10-31, PR5). It runs:
    - at the start of every poll pass (`runPaymentPoll`, before `retryPendingCancellations`);
    - from a dedicated plugin job `payment-link-lifecycle` every **15 minutes**, so a validity ends
      within 15 minutes of its 36 h rather than at the next 8-hour poll tick. The job makes provider
      calls only for the rows it moved (and the owed ones, rule 18), never for open links.
17. **The poll no longer lapses links on the provider's expiry alone.** `retireExpired` becomes the
    validity branch of rule 16 (it already reads `expiresAt`; it now also sets the reason and the
    marker). The « without a provider call » wording of payment-polling-fair-use rules 1-2 is amended:
    the expiry is decided without a call, the deactivation then costs one.
18. **Deactivating a link that left `open`.** `retryPendingCancellations` now lists `cancelled` **and**
    `expired` rows with `remoteCancelPendingAt`. For an **expired** row the order is: `cancelLink`, then
    `getPayment`:
    - paid → `processPaidLink` (booked as a payment, rule 14), marker cleared;
    - not paid → marker cleared, `lastLookAt` set to now + 1 h (rule 19);
    - `cancelLink` fails → `alreadyInactive` check as today (a link already dead at the provider is then
      read as above); otherwise the marker stays for the next pass, a `RATE_LIMITED` stops the pass
      without the status call; a `getPayment` that fails after the deactivation keeps the marker too
      (both calls are made again next pass). A refused deactivation (other than a rate limit) still
      reads the payment: a provider refuses to deactivate a link already paid, whose webhook may be lost;
      paid → rule 14, unpaid → the marker stays (review of #894). On the rule-8 path
      (`deactivateAbandonedLinks`), such a refused link found paid is booked at once through
      `processPaidLink` (this rule's path) and the request is refused: 409 `LINK_ALREADY_PAID`, « Le lien
      en cours vient d’être payé : paiement enregistré, aucun nouveau lien créé. ». The fiche reloads as
      paid (rule 50). A later request on the same bucket (acompte: acompte or full links; solde: solde or full; full:
      all three; an échéance: its own links) first reads its newest lapsed link still owed a deactivation:
      paid → booked and refused the same way, unreadable → 502 `PROVIDER_UNREACHABLE`, unpaid → minted as
      usual (re-review of #894); so does its newest lapsed link still owed its last look (rule 58).
    For a **cancelled** row the existing order (read, then deactivate) and branches are kept, plus the
    orphan branch of rule 3 and the dates-taken branch of rule 33.
19. **One last look.** The first lifecycle pass after `lastLookAt` reads the payment once more
    (`getPayment`, origin `last-look`); paid → rule 14; then `lastLookAt` is cleared for good. Cost: one
    call per lapsed link, once. The pass claims the look (clears `lastLookAt`) before the call, so two
    passes at once read it once; a call that fails puts it back for the next pass.
    Review of #912 (M1): a link withdrawn for taken dates owes the same last look after its deactivation (rule 64),
    including a deactivation found already done without any read; `listLastLookDue` lists both.
20. **When a deactivation keeps failing.** The marker keeps the link on the retry list (unchanged rule
    8); the ledger row reads « Lien expiré · désactivation en attente chez {Prestataire} » (rule 24).
    After **24 h** of failures the admin gets one notification per link, « Lien de paiement encore actif
    chez {Prestataire} : à désactiver depuis {Prestataire}. » (the plugins-phase-3a rule 9 wording),
    stamped in `deactivationAlertedAt` so it is sent once. A lapsed link still payable is not a money
    risk (rule 14 books it); a withdrawn one is caught by rule 8 as today. Reading recorded at
    implementation (2026-10-30): the alert concerns **lapsed** links only; it is sent by a pass whose
    deactivation attempt failed, when the marker (stamped at the lapse) is 24 h old or more; push and
    e-mail (`notifyDeactivationStuck`), with the fiche link when the stay exists.

### 3.G Fair use and idempotency

21. **Provider calls.** Per link, over its whole life after this spec: one `cancelLink` + one
    `getPayment` at the deactivation + one `getPayment` at the last look — 3 calls once, instead of one
    `getPayment` per day for as long as the link stays open (today an open link is polled daily
    forever). At GuestFlow's volume (a few links a day) this is far below Qonto's 1 000 requests / 10 s
    and 10 000 / 10 min. A `RATE_LIMITED` stops the job like the poll; the rest waits for the next run.
22. **Idempotency.** Every transition is a conditional `UPDATE` on the expected status; the boot
    migration is keyed in `migrations`; the job shares the `retryPendingCancellations` chain (no two
    runs of the same scope at once) and skips while a poll pass runs; `cancelLink` on an already
    inactive link is absorbed by `alreadyInactive`; a webhook replay finds the link `paid` and does
    nothing (`markPaid` flips once); a due last look is claimed before it is read (rule 19). Only the
    lifecycle job skips: a poll tick that meets a running lifecycle pass waits for it, then runs.
23. **The plugin off.** Without a provider nothing is deactivated nor read: the lifecycle job is the
    plugin's, so it does not run, and links keep their state. When the plugin comes back the first run
    catches up (rules 16, 18). The existing uninstall guard on `remoteCancelPendingAt` rows
    (`pluginsModel`) now counts `expired` rows with the marker too. It already counted every row with
    the marker, whatever its status; what had to change is `markPaid`, which now clears the marker and
    `lastLookAt` of the link it flips — otherwise a lapsed link paid by the webhook kept its marker and
    blocked the uninstall for good (reading recorded at implementation, 2026-10-30). « Qonto not
    connected » counts as off: neither the poll nor the lifecycle job runs. The refusal reads « 1 lien
    retiré ou expiré encore actif chez le prestataire : désactivation en cours, réessayer plus tard. »
    (plural « N liens retirés ou expirés encore actifs … »; review of #894). A pending last look blocks too
    (rule 52).

### 3.H What the operator sees

24. **The ledger row says when the link stops.** `reservationLedger.linkDetail` (server-worded, the
    client prints it):
    - open: « Lien envoyé le {jour} · {montant} · valable jusqu'au {jour} à {hh:mm} »;
    - expired, `validity`: « Lien expiré le {jour} à {hh:mm} »; `stay-started`: « Lien expiré · séjour
      commencé »; with the marker still set: « · désactivation en attente chez {Prestataire} »;
    - cancelled, `dates-taken`: « Lien retiré · dates prises »; `superseded`: « Lien retiré · doublon
      écarté »; `orphan` never shows (no fiche).
    « Renvoyer la demande » keeps rule 28 of the ledger spec: offered on a due row whose link is no
    longer open — so on an expired link — and **not** on `dates-taken` (rule 11 would refuse it).
25. **The devis action bar** « Demander le paiement » keeps working after an expiry (it mints a fresh
    link, rule 8). On a devis or a reservation whose dates are taken, it and « Renvoyer la demande »
    are refused with rule 11's message, shown in the existing error dialog / toast.

### 3.I E-mails that carry a link

26. **Request e-mails always carry a valid link.** The five request templates (`deposit_request`,
    `balance_request`, `full_request`, `installment_request`, and the dashboard / queue sends that use
    them) are sent manually; their link is resolved **at send time** by `ensurePaymentLink` /
    `ensureInstallmentLink`, so rule 8 guarantees ≥ 24 h left. A preview rendered earlier may show an
    older URL: the preview of a request template prints « (lien de paiement créé à l'envoi) » in place
    of `{{paymentLink}}` when no open link has ≥ 24 h left.
    Readings recorded at implementation (2026-10-30): a request template sent from the e-mail dialog or
    the « à valider » queue (`emailsController.send`) resolves its link the same way, through
    `paymentRequests.ensureLink` (`utils/paymentRequests.js`), before the send — so the placeholder
    always tells the truth, and a mint refusal (bucket already paid, provider error) refuses the send
    with the service's own message, nothing sent. The placeholder appears only while a provider is
    connected (the send can mint); without one the template's no-link branch shows, and a provider
    declared but not connected still re-offers an open link that has 24 h left (no mint, no provider
    call). `{{paymentLinkValidUntil}}` previews as « (36 h après l'envoi) » beside the placeholder. An
    installment request follows the same rule with its own open link.
    Review of #897 (2026-10-30): the e-mail dialog posts the **rendered** preview as `overrides`, so the
    send fills it, not the template: the placeholders, and any URL of the stay's links the preview showed
    (read before the send may retire it), become the resolved link, with its own end in place of the old
    one. A placeholder still present after rendering refuses the send (409 `PAYMENT_LINK_PLACEHOLDER`,
    « Lien de paiement indisponible : l'e-mail n'est pas envoyé. », nothing mailed, nothing logged as
    sent); a text that will be given a minted link but carries none (a preview of the no-link branch, a
    deleted link) is refused before the mint (409 `PAYMENT_LINK_MISSING`, « Le lien de paiement manque
    dans le texte : l'e-mail n'est pas envoyé. », worded for a stale preview and a deliberate removal alike). `deposit_request`, `balance_request` and `full_request`
    print their link outside any condition: with no link resolved (no connected provider, no open link
    with 24 h left) they are refused, 409 `NO_PAYMENT_PROVIDER` with the fiche's wording; the acompte
    reminder keeps its no-link branch. A send that cannot leave — no address, an invalid typed one, SMTP
    not configured (logged as failed) — is refused before any link is minted.
27. **Reminders.** `deposit_reminder` gets its link at send time (rule 35). `balance_reminder` never
    gets a link (unchanged).
28. **A link already in an inbox that lapses.** The guest who opens it after the deactivation sees the
    provider's own « inactive link » page (not ours, not translatable). Before the deactivation reaches
    the provider, the link still works and the payment is booked (rule 14). The e-mail states the end of
    validity (rule 36), so the guest knows to ask for a new link.

### 3.J The WordPress pay page (`/public/v1`)

29. **`pay` is unchanged in contract.** It mints or reuses through `ensurePaymentLink`, so rule 8 applies:
    a guest who comes back after 36 h and clicks « Payer » gets a fresh link at today's amount, after the
    availability and stay-rule checks it already makes. Its refusals stay in the visitor's language (rule 54).
30. **`status` sees a lapsed link.** Besides the open link, `status` reads the devis's latest `expired`
    link once per `OWED_RETRY_MINUTES` (5 min) while its `lastLookAt` is set or it lapsed less than 24 h
    ago, and processes it if paid (`confirmed` / `conflict` as today). When the devis's latest link is
    lapsed and unpaid and none is open, `status` answers **`expired`** (new value, additive). The plugin
    (`blocks/booking/view.js` `renderStatus`) stops polling on `expired` and shows « Ce lien de paiement
    a expiré. Votre demande est toujours là : la renvoyer ou réessayer le paiement. » (FR / EN keys
    `paymentExpired`) with « Reprendre ma réservation » (`specs/site/payment-failure-fallback.md` rule 15).
    An older plugin treats the unknown value as `pending` and ends on « paymentPending » after its 20
    tries: degraded, not broken — a **Y** change, not an X (§5.6 of CLAUDE.md).
    Readings recorded at implementation (2026-10-30): no lapse timestamp is stored; the moment a link
    lapsed is its `expiresAt` (rule 8 writes the lapse moment there), else, for a `stay-started` lapse,
    00:00 Paris on the devis's `startDate`. The read is a `getPayment` only (the deactivation stays the
    lifecycle pass's), counted through `lastPolledAt` like the retired-link read. « Latest » is the
    devis's own newest link: a withdrawn (`cancelled`) newest link answers `pending` as before. « Unpaid »
    is established only once no look is owed: while its `lastLookAt` or `remoteCancelPendingAt` is set (a
    payment in flight at the deadline may still land), `status` answers `pending`, and `expired` once both
    are cleared (review of #897: the guest coming back from the provider is exactly the one who may have
    just paid). Plugin
    1.19.0, English « This payment link has expired. Please book again from the accommodation's page. »
    ([wordpress-plugin.md](https://github.com/adn-dev-adrien/guestflow-wordpress/blob/main/specs/site/wordpress-plugin.md) rule 34).

### 3.K Decisions of 2026-10-30 (appended; rule numbers are identities)

31. **« Unpaid » (rule 10).** A row is unpaid when no money of the stay is recorded on it nor on the devis
    it came from: `depositPaid`, `balancePaid`, `complementPaid`, `endOfStayComplementPaid` and their
    `…PaidCash` twins all 0, no `reservation_installments` row `paid = 1`, no `payment_links` row `paid`
    (or carrying a `paidAt`), and no settled mid-stay note (`midStaySettledNotes` non-empty — audit R36-DB-M2,
    `utils/stayMoney.js`: a platform stay's only money while its payout is not ticked). This is the `CARRIES_MONEY` predicate of `supersededDuplicates.js`, moved
    to `utils/stayMoney.js` and shared. A row with an acompte paid and its solde link still open is
    therefore **not** unpaid: it keeps its solde / installment links, and its dates are held (rule 37);
    an iCal booking that lands on them is an over-booking (rule 39) (decided 2026-10-30, §9 Q9).
    A platform reservation is concerned only if it carries a link (it normally carries none).
    Readings recorded at implementation (2026-10-31, PR5): `utils/stayMoney.js` holds `carriesMoneySql(database,
    alias)` (shared with `supersededDuplicates`, so its one-shot now also counts the cash twins) and `carriesMoney`,
    read on the stay a devis became when it was converted; a devis's own money is its paid links. deletionGuard keeps
    its own reading (plan assumption 4). A minimal schema missing a column or a table simply has no such money.
32. **Every way an overlapping reservation can appear calls rule 10.** One helper,
    `withdrawLinksOverlapping(database, { propertyId, startDate, endDate, causeId })` (in
    `utils/paymentLinkLifecycle.js`), withdraws in the caller's transaction and returns the links for the
    deactivation after the commit (the `icalCancellationModel` pattern). It is called from:
    | Source | Code | Notes |
    |---|---|---|
    | iCal import, new booking or re-dated one | `models/propertyIcalModel.js` (insert / date update of a synced row) | Adrien's case (a) |
    | Manual creation or date / logement change of a reservation | `models/reservationsModel.js` create / update (`performUpdate`) | also covers the SAS and every save-path caller |
    | Platform intakes (Booking, Airbnb, Gîtes de France) | through the fiche save path (`performUpdate`) — they complete an iCal fiche and may correct its dates | no own code |
    | A devis becoming a reservation: paid link (webhook, poll, public `/status`, retry), « Convertir », acceptance | `models/devisModel.js` `convertToReservation` (the single conversion function) | Adrien's case (b) |
    | The website booking engine | creates a devis (`publicBookingRequestController` → `devisModel.create`), which blocks nothing; it reaches rule 10 when its payment converts it (row above) | no own code |
    | A duplicate set aside brought back (« Rétablir ») | `reservationsController` `POST /reservations/:id/restore` | |
    | Boot migrations that create or re-date reservations (`devisFusionMigration`) | — | caught by the lifecycle pass (rule 16) |
    Establishment closures never withdraw links: a closure cannot be saved over an open payment request
    (rule 41, decided 2026-10-30, §9 Q10).
    Readings recorded at implementation (2026-10-31, PR5): one entry point, `utils/datesTaken.withdrawForStay(database,
    stayId)`, called inside the iCal sync's transaction (new stays and stays the feed re-dated), inside
    `convertToReservation`'s, `icalDateDriftModel.approve`'s (rule 32 extends to it, plan assumption 3) and « Rétablir »'s,
    right after the commit of `createStay` and of a `performUpdate` that answered 200 (never on a dry run), and after
    `stayPaymentRecorder` ticked a bucket — the acompte recorded by hand or by a link is what makes an unpaid stay hold
    its nights, « first paid wins ». It does nothing unless the stay holds its dates (rule 37). After the commit, when a
    provider is connected, each withdrawn link goes through the poll's retry of owed deactivations (`only: id`): read,
    then deactivated, or rule 33 when paid; without one the marker waits for the next pass.
    Reading recorded 2026-10-31 (review of #907, M1): the withdrawal is a side concern. It runs in its own savepoint,
    and a throw there is logged (« dates-taken withdrawal for stay … skipped, left to the lifecycle pass ») and never
    rolls back the iCal import, which must keep its over-booking record, nor turns a creation or a save that succeeded
    into a 500; the lifecycle pass (rule 16) withdraws the link at its next run. Re-review of #907 (N1): an error that made
    SQLite abort the caller's whole transaction (disk full, I/O error) is rethrown, never swallowed, so the caller
    fails as a whole instead of running its remaining writes in autocommit (a torn iCal sync).
    Reading recorded 2026-11-01 (audit R11 reservations R11-1): a paid échéance is the stay's money (rule 31) and,
    beside a plan, the only payment that can arrive (rule 63). Its own recorder, `installmentPayment.recordInstallmentPayment`
    (the operator's tick, a paid échéance link, its late booking), calls `withdrawForStay` once it flipped the échéance,
    like `stayPaymentRecorder`: the other requests' links on the nights the stay now holds are withdrawn at once, never
    up to 15 minutes later by the lifecycle pass. A replayed payment flips nothing and withdraws nothing.
33. **A `dates-taken` link found paid is recorded on the fiche, in date conflict** (decided 2026-10-30,
    §9 Q5). When the deactivation lost the race (payment in flight, webhook, retry, last look), the money
    is booked like a live payment of that link: `markRetiredLinkPaid(id, { reason: 'dates-taken' })`
    (`cancelled → paid`), then the effect of `applyPaidEffect` (a devis is converted with
    `allowConflict: true`; a reservation records the bucket), the row is stamped `bookingConflictAt`, no
    confirmation e-mail is sent, and the admin is alerted: push + e-mail « Paiement reçu sur des dates
    déjà prises — {montant} », with the fiche link, the overlapping reservation, and the action line
    « Action requise : déplacer le séjour ou le rembourser. » (`notifyPaidAfterCancel(link, { datesTaken })`
    and `notifyConflict`).
    Readings recorded at implementation (2026-10-31, PR5): the poll's retry (`bookDatesTakenPaid`) books it through
    `processPaidLink({ retiredReason: 'dates-taken', quietOnConflict })` with no confirmation sender; the stay the link
    answers for is stamped `bookingConflictAt` (and `notifyConflict` sent) while another stay still holds its nights,
    by the poll's own availability check — a taker cancelled meanwhile leaves no phantom conflict. The alert always
    leaves: « Paiement reçu sur des dates déjà prises — {réf} · {montant} », the stay that took the dates (« Dates prises
    par : … »), « Aucun e-mail de confirmation » and the action line. A stay cancelled meanwhile is rule 8's alert only.
    Reading recorded 2026-11-01 (review of #916, 2): « always » meant on taken nights. The late booking now also runs on
    free ones — rule 58's read before a mint (reached only once `datesTakenRefusal` is null), and « Enregistrer sur le
    séjour » after an installment plan's deletion (rule 63) — so the alert leaves only when the stay is stamped in
    conflict or another stay still holds its nights; on free nights the money is booked without a confirmation and
    without the « déplacer ou rembourser » alert, which would be false. The ledger's confirmation of « Enregistrer sur le
    séjour » for such a link reads « …, sans confirmation au client (lien retiré : dates prises). », the reason the link
    was withdrawn, not a claim on today's nights (`reservationLedger.stayConfirmMessage`).
34. **Links already open at the upgrade get 36 h of grace from the install** (decided 2026-10-30, §9 Q2).
    An idempotent migration (`migrations.name = 'payment_link_validity_backfill_v1'`) sets, on every
    `open` link, `expiresAt = max(createdAt + 36 h, installedAt + 36 h)`, `installedAt` being the
    migration's own run time, and logs one line per link (`[migration:link-validity] link #… expires …`).
    Every open link was created before the install, so this is `installedAt + 36 h` in practice; it
    covers every type, `complement` links and those still carrying Qonto's `0001-…` sentinel included
    (reading recorded at implementation, 2026-10-30). Every later boot repairs the open links an earlier
    release wrote without a known end (rule 53).
35. **The acompte reminder mints its link at send time, if the dates are still free** (decided
    2026-10-30, §9 Q6). `deposit_reminder` leaves `PAYMENT_LINK_TEMPLATES`'s read-only re-offer: its send
    (`emailsController.send`) resolves the acompte link through `ensurePaymentLink` like the requests
    (reuse with ≥ 24 h left, else a fresh link). When the dates are taken (rule 11) the reminder is
    refused — 409 `DATES_UNAVAILABLE`, « Dates déjà prises par une autre réservation : relance non
    envoyée. » — and rule 43 tells the guest, the operators and the dashboard (decided 2026-10-30,
    §9 Q12). The preview shows « (lien de paiement créé à l'envoi) » as in rule 26.
    Readings recorded at implementation (2026-10-30, PR3, the mint part; the refusal on taken dates comes
    with rule 11): the reminder's link is minted only while a provider is connected; without one the
    reminder leaves on its « Contactez-nous » branch, never with a stored link nobody reconciles. The
    template stays Manual: only its content and the link it carries change.
36. **`{{paymentLinkValidUntil}}`** (decided 2026-10-30, §9 Q7). A new template token (`templateTokens.js`,
    group `payment`), filled with the `expiresAt` of the link the send carries, in the guest's language
    and Paris time (« lundi 2 novembre à 18 h 00 » / « Monday 2 November at 6:00 pm »), empty with no link.
    The default request templates (`deposit_request`, `balance_request`, `full_request`,
    `installment_request`) and `deposit_reminder` gain one sentence after the link, FR « Ce lien est
    valable jusqu'au {{paymentLinkValidUntil}}. » / EN « This link is valid until
    {{paymentLinkValidUntil}}. », inside `{{#if hasPaymentLink}}` where the template has it. Content
    migration on untouched default templates only (the `email-language-fr-en` rule 6 pattern); an
    operator-edited template keeps its text and can use the token.
    Readings recorded at implementation (2026-10-30): the sentence sits on the line right after the link.
    « Untouched » is judged per side: a French `body` or English `bodyEn` equal, to the character, to one
    of the defaults GuestFlow ever shipped for that template (recognised by SHA-256, every version of the
    registry up to this change) gets the sentence inserted after its link, and nothing else changes
    (`payment_link_valid_until_sentence_v1`, `migrations/migrateValidUntilSentence.js`). The defaults evolved
    without rewriting stored rows: on the shadow copy of 22/10 four of the five templates still held an
    older default (never edited), which a comparison with today's default alone would have skipped; all ten
    sides are recognised there. Any other text is the operator's: left as it is and named in the boot log. The formatter is `dateFr.formatMomentLong` (no year: a link lives 36 h; « 1er » on the
    first of the month; English 12-hour clock, « 12:15 am » after midnight). The money and the date travel
    the same way: `sendTemplate` hands the instant (`extraContext.dates`), the sender writes it in the
    guest's language. A template that prints the token outside `{{#if hasPaymentLink}}` is never chosen
    as the no-provider draft (`paymentRequestDraft`, like `{{paymentLink}}`). Rule 59 (2026-10-31) moves the
    sentence into a block of its own, `{{#if hasPaymentLinkValidUntil}}`, so that a rollback drops it whole.

### 3.L Decisions of 2026-10-30, second round (Q9–Q12)

37. **A paid acompte holds the dates; only a cancellation frees them** (decided 2026-10-30, §9 Q9). A stay
    **holds its dates** when it is a `kind = 'reservation'` row and either carries money (rule 31: an
    acompte paid is enough, the solde may be open) or comes from a platform (`!isDirectChannel(platform)`:
    the platform collected it). From then on no new reservation can be taken on its nights, the solde
    being paid or not; the only thing that frees them for sale is cancelling the stay (`kind =
    'cancelled'` is never counted). One predicate, `stayMoney.holdsDates(row)`, says it everywhere. A
    devis never holds dates; an unpaid direct reservation keeps today's behaviour (it blocks the
    calendar, rule 38, but does not withdraw anyone's links, rule 10).
    Reading recorded at implementation (2026-10-31, PR5): `holdsDates(database, row)` in `utils/stayMoney.js`; an own
    channel « Compté comme vente directe » is direct (`isDirectChannel`), so it holds only once paid.
38. **Where the hold is enforced — what the code does today and what changes.** Availability already
    counts every `kind = 'reservation'` row, paid or not (`reservationsModel.validateAvailability`,
    `getOccupiedReservations`), so the hold is already enforced on every path GuestFlow decides:
    | Path | Code today | Change |
    |---|---|---|
    | Website engine: calendar, quote, booking request | `computeBlockedDates` (`publicCatalogController`, `publicBookingRequestController` 409 `DATES_UNAVAILABLE`) | none |
    | Public payment `pay` | `computeBlockedDates` → 409 `DATES_UNAVAILABLE` | none |
    | Operator quote (devis) creation / date or logement change | **no availability check**: a devis may be written on taken nights | refused on held dates (rule 46) |
    | Devis conversion (« Convertir », acceptance) | `devisModel.convertToReservation` → `validateAvailability` → 409 `DATES_UNAVAILABLE` | none |
    | Devis conversion by a paid link | `convertToReservation(…, { allowConflict: true })` + `bookingConflictAt` + `notifyBookingConflict` | the alert says « dates réservées » when the overlapped stay holds them (rule 39); rule 33 for a withdrawn link |
    | Manual creation, date / logement change | `reservationsController` create (l. 1427) / update (l. 2064) → `validateAvailability` | none (a save that keeps a pre-existing conflict stays allowed, l. 2038) |
    | « Rétablir » a duplicate | `reservationsController.restore` → `validateAvailability` | none |
    | Platform intakes | fiche save path | none |
    | **iCal import / re-dated iCal booking** | inserted **without** `validateAvailability` (`propertyIcalModel`), `bookingConflictAt` + `notifyBookingConflict(…, { origin: 'ical' })`; a date drift on a locked iCal fiche waits for approval (`icalDateDriftModel`) | rule 39 |
    Reading recorded 2026-10-31 (review of #907, m3): the « dates réservées » wording of rule 39 is the iCal imports'
    only (`origin: 'ical'`). A devis converted by a paid link onto taken nights keeps the payment-origin conflict
    alert (« Conflit de dates — paiement en ligne »), and a withdrawn link paid in flight has rule 33's own alert; the
    row « Devis conversion by a paid link » above is read that way.
39. **A platform booking on held dates is an over-booking alert.** The platform is the authority on its
    own booking, so the import still records it (unchanged), stamped `bookingConflictAt`. When the stay
    it overlaps holds the dates (rule 37), `notifyBookingConflict` says so: push + e-mail « Surbooking :
    {plateforme} sur des dates réservées » with both stays and the line « Dates réservées par l'acompte
    de {réservation}. Annuler l'une des deux réservations. », and the dashboard's existing conflict
    card shows the same wording. Approving an iCal date drift onto held dates shows the same warning in
    the approval dialog before it applies. Nothing is cancelled automatically.
    Readings recorded at implementation (2026-10-31, PR5): there is no dashboard conflict card to reword — the
    conflict shows on the fiche (« Conflit de dates » badge) and in this alert; the held wording applies to the `ical`
    origin. A stay holding by money reads « Dates réservées par l’acompte de {n° · client · dates} », one holding as a
    platform stay « Dates réservées par la réservation {plateforme} {…} »; the e-mail links both fiches. The pending
    drift row carries `heldDates: { title, message, stays[] }` (`icalDateDriftModel.listPending`): the card says « Sur
    des dates réservées par un autre séjour », and « Approuver » first asks (« Approuver quand même » / « Annuler »)
    with the stays in a `ConflictList`; a drift onto free nights is approved at once, as before.
    Reading recorded 2026-11-01 (audit R11-C2): « Ouvrir » in that dialog opens the stay in place (no new tab), so it
    first closes the dialog as « Annuler » would — the drift is not approved, and « Approuver quand même » is not left
    over the stay's page. `ConflictList` does it for any app dialog through `useDialogDismiss` (`DialogProvider`).
40. **A closure cannot be saved over a reservation** (decided 2026-10-30, §9 Q10). Unchanged in substance
    (`establishmentClosuresController` 409 `RESERVATION_OVERLAP`), reworded short and impersonal:
    « Réservation sur ces dates : fermeture impossible. », and the answer now lists the stays
    (`reservations: [{ id, label, url }]`, `label` like « 22341 · Marie Dupont · 02/11 → 05/11 »,
    `url` = `/reservations/:id`) so the dialog links each one.
    Readings recorded at implementation (2026-10-30, PR4): the number is `reservationNumber` (`#id` without
    one), dates are `DD/MM` (the year when it is not the closure's), each row also carries `detail` (the
    logement), the list is every overlapping stay in start order (`establishmentClosuresModel.findReservationOverlaps`);
    `findReservationOverlap` (first row only) stays for the tariff-recipes plugin.
41. **A closure cannot be saved over an open payment request; it warns first.** An open payment request
    is a devis (or a fiche) with an `open` link on nights the closure covers (one logement, or every
    logement for an establishment-wide closure). Save is refused: 409 `OPEN_PAYMENT_REQUEST`,
    « Demande de paiement en cours sur ces dates : la retirer avant d’enregistrer la fermeture. », with
    `requests: [{ reservationId, kind, label, amountLabel, validUntilLabel, url }]` (`label` like
    « Devis D-2026-118 · Marie Dupont », `amountLabel` « 840,00 € », `validUntilLabel` « lien valable
    jusqu’au 01/11 à 06:00 »). The dialog shows the same list **before** Save, as soon as the logement
    and both dates are set: `GET /api/establishment-closures/conflicts?propertyId&startDate&endDate`
    (`{ reservations: [...], requests: [...] }`, the same server checks, read-only), with the warning
    « Demande de paiement en cours sur ces dates. » and one « Ouvrir » link per row. Save stays enabled
    (the server is the judge) and its refusal shows the same list. **Amended 2026-12-25 (loop dec3, planning-2,
    closures-absences-split rule 15):** while a request is listed Save is disabled, and the list carries the
    refusal wording « … : la retirer avant d’enregistrer la fermeture. » in the error block (the devis line
    stays a separate warning). The operator withdraws each request by
    hand (rule 42), comes back, and saves. Order of the checks: `INVALID_RANGE`, `INVALID_PROPERTY`,
    `RESERVATION_OVERLAP`, `OPEN_PAYMENT_REQUEST`, `CLOSURE_OVERLAP`. A devis **without** an open link on
    those nights gets a warning line too (rule 49) but never blocks the save.
    Readings recorded at implementation (2026-10-30, PR4): a request is one open link (`linkId` in the row),
    on a `devis` or `reservation` row whose nights meet the closure's (`startDate < end` and `endDate > start`,
    no night-block expansion); a converted devis is left out (the reservation it became answers for its
    nights). A stay already listed under `reservations` is not listed again under `requests`: in practice the
    requests are those of devis, since a fiche on those nights is refused by rule 40 first. Each row carries
    `detail` (`amountLabel · validUntilLabel`); `validUntilLabel` is null for a link with no known end. The
    shaping lives in `utils/closureConflicts.js`. A refused save keeps the dialog open and shows the answer's
    list: the red line for `RESERVATION_OVERLAP`; for `OPEN_PAYMENT_REQUEST` the amber line's headline becomes
    the refusal message. The dialog asks `conflicts` again when the operator comes back to its tab (focus or
    visibility), so a request withdrawn on the devis in another tab disappears before Save.
42. **« Retirer le lien », by hand.** The ledger row of an open link (fiche and devis) gains a text button
    « Retirer le lien » → confirmation « Retirer ce lien ? Il ne pourra plus être payé. » (Retirer /
    Annuler) → `POST /api/payments/links/:id/withdraw` → `retireOpenLink` (refused 409
    `LINK_ALREADY_PAID` if the guest has just paid), `cancelReason = 'operator'`, deactivated at the
    provider (marker on failure). Ledger label « Lien retiré le {jour} »; « Renvoyer la demande » is then
    offered as for any retired link. Read-only stays (cancelled, superseded) never show it.
    Readings recorded at implementation (2026-10-30, PR4): the ledger's `detail.link.withdraw` is
    `{ linkId, label, confirmTitle, confirmMessage, confirmLabel }` (the server words the confirmation), on
    the open link of the acompte, solde and complement rows of a stored fiche or devis; an installment's link
    keeps its own card. The withdrawal also ends the link's `expiresAt` at that moment, the day the label
    names (`paymentLinksModel.cancelIfOpen(…, { endsAt })`). The declared provider is asked only while it is
    connected: without one, or disconnected, the link is withdrawn with the deactivation marker (the log names
    the missing provider), and the poll reads its payment before deactivating it (plugins-phase-3a rule 8); a
    payment made before the withdrawal (`paidAt` ≤ its stamped end) is then booked exactly as the connected path
    books it (`processPaidLink` with `retiredReason: 'operator'`: `cancelled → paid`, effect, confirmation), one
    made after it is the alert of rule 8 (review of #902, L1). When that late booking lands on nights that are no
    longer sellable — closed since the withdrawal (rule 55) or in date conflict with another stay — the money is
    still booked but the guest gets no confirmation, and the admin is told « Paiement reçu sur des dates fermées »
    / « … déjà prises » with « Action requise : déplacer le séjour ou le rembourser. » (plus the conflict alert):
    the treatment of rule 33, decided 2026-10-30 (Q5, « Enregistrer + alerte »; re-review of #902, R1). Before a
    new link of the same bucket is minted, such a withdrawn link still owing its deactivation is read through the
    same retry (booked and the request refused 409 `LINK_ALREADY_PAID` when paid before, deactivated when
    unpaid), so a « Renvoyer la demande » after the provider reconnects never mints beside an unread link
    (`paymentRequestService.settleOwedOperatorLinks`, re-review of #902, L6). When the provider reports the link paid, the payment
    of that single read (carried by the refusal of `assertNotPaid`) is booked at once on the poll's path and the
    answer is 409 `LINK_ALREADY_PAID` « Ce lien vient d’être payé : paiement enregistré. », after which the fiche
    re-reads its money (rule 50); an unreadable provider refuses (502) and changes nothing. A solde link and a
    full link can be open together (a full request, then a solde request): the solde row shows the one rule 28
    picks in `detail.link` and every other open link of the row in `detail.otherLinks`, each with its own
    « Retirer le lien » (review of #902, L5). A cancelled or set-aside
    stay (or the stay a converted devis became, when it is one) answers 409 `STAY_READ_ONLY`; a link already
    lapsed or withdrawn is answered as it is (a second click changes nothing). Withdrawing by hand never sends
    the guest anything (rule 43). The service is `utils/paymentLinkWithdrawal.js`.
43. **A stay whose dates were taken tells everyone, once** (decided 2026-10-30, §9 Q12, trigger moved by
    §9 Q14). `utils/datesTakenNotice.js` `notifyDatesTaken(reservationId, { takenByReservationId })` runs
    when a stay's link is **withdrawn because its dates were taken** — rule 10, whatever the cause: an
    overlap, the first of two devis paid, a platform booking arriving by iCal — right after the commit
    that withdrew it. The refused acompte reminder (rule 35, at the operator's send or when the pass that
    fills « Emails à envoyer » finds it due on taken dates, where it is never proposed) is one more path
    into the same call. It never runs for a link that lapsed (36 h, stay started), nor for « Retirer le
    lien » (rule 42), nor for a cancellation or a deletion. It does three things, **once per stay** (key
    `dates-taken:<reservationId>`, held in `dates_taken_notices`; a second call finds the row and does
    nothing, so a refused reminder after the withdrawal never sends a second e-mail):
    - **e-mails the guest at once** with the `dates_unavailable_notice` template (rule 44);
    - **pushes every operator** (the `pushNewReservation` fan-out): « Dates prises — {client} », body
      « {logement}, {dates} : dates prises par {réservation}, client prévenu. » (or « client non prévenu :
      {raison} » when the e-mail could not leave), linking the fiche;
    - **raises a dashboard card** « Dates prises » (one row per stay: client, logement, dates, the stay
      that took them, notice sent or not, « Ouvrir » and « Vu »), fed by `GET
      /api/dashboard/dates-taken` and acknowledged by `POST /api/dashboard/dates-taken/:id/acknowledge`.
    The refused reminder is logged in `email_log` as `acknowledged-skip` with `errorMessage =
    'DATES_UNAVAILABLE'` and leaves the queue.
    Readings recorded at implementation (2026-10-31, PR6): the notice follows the provider's read of the withdrawn
    link (rule 64), so a link paid in flight is rule 33's and never told « dates prises »; it is sent by a core
    scheduled pass (`scheduledTasks.runDatesTakenNoticePass`, every minute), never from a GET. `notifyDatesTaken(stayId)`
    takes the stay alone: the stay holding the nights is read at the send (`datesTaken.takenByOf`). The push body
    names it « la réservation {n°} »; the card is rule 66. The refused reminder asks `notifyDatesTaken` too, which
    only sends for a stay whose link was withdrawn for taken dates (a stay that never held a link is told nothing).
    Review of #912 (2026-10-31), superseding the reading above where they differ: the notice answers one withdrawal,
    not the state of the nights (rule 64, B1). The link keeps the stay that took the nights (`takenByReservationId`);
    the notice is due only while that stay still holds them, and each withdrawal is judged once (`noticeJudgedAt`):
    freed nights booked again by another stay mail nobody. « Once per stay » covers the devis and the reservation it
    became: a devis told, then converted, is never told again. The refused reminder is traced as a `failed` row (rule
    65), no longer `acknowledged-skip`.
44. **The one guest e-mail that leaves without validation.** Adrien's standing rule is that no guest e-mail
    leaves without his validation (every template in « Manuel » `sendMode`, `autoSendPolicy` failing
    closed, specs/emails/no-automatic-email-without-approval.md). **`dates_unavailable_notice` is an explicit
    exception, granted by Adrien on 2026-10-30**, for this single case: a guest holding a payment
    request for dates someone else just took must not be left to find a dead link.
    - It never goes through `autoSendPolicy` nor the manual queue: `notifyDatesTaken` calls
      `sendReservationTemplateEmail` directly, the way an operator click does. `autoSendPolicy` is
      untouched and still fails closed for every other template; the exception is one named constant,
      `AUTO_SEND_EXCEPTIONS = ['dates_unavailable_notice']` in `autoSendPolicy.js`, with this rule's
      reference, read only by `datesTakenNotice.js` and asserted by a test.
    - It stays traceable: one `email_log` row (`status` `sent` or `failed`, rendered subject and body,
      recipient, `occurrenceKey = 'dates-taken:<reservationId>'`), visible in the fiche's e-mail history
      like any other, with the history label « Envoyé automatiquement (dates prises) ».
    - It fails closed on its own conditions: the template disabled by the operator, no e-mail address,
      no English version for an English-speaking guest, SMTP not configured → nothing leaves, the push
      and the card say « client non prévenu » with the reason.
    - It is sent once per stay (rule 43), even if several links are withdrawn or reminders refused.
    - It carries no link and no amount request.
    Readings recorded at implementation (2026-10-31, PR6): `utils/datesTakenNotice.js` is the only module that
    reads `AUTO_SEND_EXCEPTIONS` (besides its definition; a test scans `server/src`); it refuses to send when the key
    is not in it. `templateAutoSends` answers `false` for the key whatever its stored mode, and the template is in
    `EVENT_TRIGGERED_STABLE_KEYS` (never in the queue nor the cron). The history label is a server field of
    `GET /api/emails/history` (`statusLabel`, on a `sent` row whose `occurrenceKey` starts `dates-taken:`). The
    reasons the push and the card write: « modèle désactivé », « pas d’adresse e-mail », « version anglaise
    manquante », « SMTP non configuré », « échec de l’envoi », and « lien retiré à la mise à jour » (rules 61, 64).
    Review of #912 (n3): the check that the key is in `AUTO_SEND_EXCEPTIONS` is a real guard: `buildDatesTakenNotice`
    takes the list (`autoSendExceptions`, the policy's by default), and without the key nothing leaves (« envoi
    automatique non autorisé », tested). The exception is also not due for a platform stay (M2, rule 64).
45. **The `dates_unavailable_notice` template** (`defaultEmailTemplatesRegistry.js`, `sendMode` shown as
    « Automatique (exception) » and not editable, text editable; seeded FR and EN; tone of
    `guest-email-tone`: warm, short, never selling):
    - FR, subject « Vos dates {{propertyWithArticle}} ne sont plus disponibles »; body:
      « Bonjour {{clientFirstName}},
      Les dates que nous vous avions proposées {{propertyWithArticle}}, du {{arrivalDateLabel}} au
      {{departureDateLabel}}, viennent d'être réservées et ne sont plus disponibles. Le lien de paiement
      que vous avez reçu ne fonctionne plus, et rien ne vous a été prélevé.
      Nous sommes désolés de ne pas avoir pu les garder pour vous. Si d'autres dates vous conviennent,
      répondez simplement à ce message.
      À bientôt,
      {{senderName}} »
    - EN, subject « Your dates at {{propertyName}} are no longer available »; body:
      « Hello {{clientFirstName}},
      The dates we offered you at {{propertyName}}, from {{arrivalDateLabel}} to
      {{departureDateLabel}}, have just been booked and are no longer available. The payment link you
      received no longer works, and nothing has been charged.
      We are sorry we could not hold them for you. If other dates suit you, simply reply to this message.
      See you soon,
      {{senderName}} »
    Readings recorded at implementation (2026-10-31, PR6): each paragraph is one line (the mail client wraps it);
    the name everywhere is « Dates plus disponibles », in the moment « À la réservation », its « Quand » « quand les
    dates sont prises »; it is not tied to a plugin (listed with or without online-payment). Its mode shows as a
    badge in Emails › Modèles and as a read-only line in its editor (« Part seul, une fois, quand les dates sont
    prises par une autre réservation. »), the menu has no mode item, and `PUT /api/email-templates/:id` refuses any
    `sendMode` but `manual` on it (409 `SEND_MODE_LOCKED`); its subject and body stay editable.
    Reading of 2026-11-01 (audit R11 console N1, self-update rule 43): the template is seeded on the anchor
    `datesTaken`, never `start` — v3.19.0's manual queue offers every enabled manual `start` template it does not
    know, so after a rollback « Dates plus disponibles » would have been offered for every stay on its arrival day.
    Its sender selects it by `stableKey`, never by anchor; the one-shot migration `dates_unavailable_notice_anchor_v1`
    moves a row already seeded on `start`. Its « Quand » stays fixed.

### 3.M Decisions of 2026-10-30, third round (Q13–Q16)

46. **A devis cannot be saved on held dates** (decided 2026-10-30, §9 Q13). Creating a devis, or changing
    its dates or logement, onto nights a stay holds (rule 37) is refused: 409 `DATES_HELD`, « Dates déjà
    réservées : devis non enregistré. », with `stays: [{ id, label, url }]` (the `ConflictList` shape of
    rule 40; `label` like « 22341 · Marie Dupont · 02/11 → 05/11 »). Enforced in `devisModel.create` and
    `devisModel.update` (operator source) with `stayMoney.holdsDates`. Other edits of a devis already on
    held dates (text, options, price) are not refused, only a move onto them. An unpaid reservation or
    another devis on the nights refuses nothing (first paid wins, rule 10). The website booking request
    keeps its own `DATES_UNAVAILABLE` check (rule 38).
    Readings recorded at implementation (2026-10-31, PR5): `create` refuses whatever its caller (the website request
    is refused earlier by its own, wider check); `update` refuses a move — dates or logement — of the operator's save,
    the devis itself left out; the overlap is rule 10's (`heldOverlaps`). Each stay is `{ id, label, url }`, `label`
    « {n° de réservation} · {client} · {du} → {au} » (the year when it is not the devis's). The fiche shows the message
    and the stays in its information dialog (`alert({ details })`, a `ConflictList`), and the draft stays as typed. The
    dialog's title is « Devis non enregistré », so its first line does not repeat it (review of #907, n2). The
    devis fiche no longer refuses a save by its own occupancy check (which counted every reservation, unpaid ones
    included, and blocked even a notes edit on a devis already overlapped): the server is the judge of a devis's
    nights; the red line under the dates stays as information.
    Reading recorded 2026-11-01 (audit R11-C2): on a phone the dialog's « Ouvrir » opens the stay in place: it closes
    the dialog, then asks the fiche's unsaved-changes guard (`window.__guestflowBeforeNavigate`), so the draft the
    refusal kept is never dropped without « Quitter sans enregistrer ». On a wider screen it opens in a new tab, the
    dialog and the draft untouched.
    Reading of 2026-11-01 (audit R11-2, decided by Adrien: refuse): « Transformer en devis »
    (`devisModel.convertFromReservation`, `POST /api/devis/from-reservation/:id`) copies its source stay's nights, so
    it is a devis creation like any other: refused 409 `DATES_HELD` when the nights are held — by the source itself
    (a platform stay, a direct stay with money) or by another stay — and 409 `CLOSED_DATES` (rule 55) when a closure
    covers them, closures first, the same checks as `create`; no devis row is written. The source is not left out:
    a devis born on held nights would be marked « Dates prises » by its own stay and could never be paid. The fiche
    shows the refusal in the same dialog as a devis save (« Devis non enregistré », the stays or the closure to
    open) and stays on the reservation.
    Reading of 2026-11-01 (review of #915, finding 1: show before refusing): the common refusal is a direct stay
    with money held by itself, and naming it sent the operator to the fiche they were on (a dead link on a phone).
    A source that holds its own nights is answered with its own sentence and is never listed in `stays` (which keeps
    only the other holders, often none): « Séjour déjà payé : devis non créé. » for a direct stay, « Séjour de
    plateforme : devis non créé. » for a platform one (no « Transformer en devis » there, the API only). The other
    sentences of this path say « devis non créé » too: « Dates déjà réservées : devis non créé. » when only another
    stay holds the nights, « Logement fermé sur ces dates : devis non créé. » under a closure, and the dialog's title
    is « Devis non créé » (nothing was being saved). `GET /api/reservations/:id` carries
    `convertToDevisLockedReason` — that sentence when the stay itself blocks its conversion (its nights closed or held
    by itself), else null — computed by `devisModel.convertToDevisLockedReason` from the same decision as the POST;
    the fiche disables « Transformer en devis » with the reason as its tooltip (accessible name « Transformer en
    devis : {reason} ») and re-reads it after every save. On a phone, where the action sits in the « Plus d'actions »
    menu and no tooltip is reachable, the item prints « Transformer en devis » with the reason beneath (the
    `PageActionBar` action's new `label`). Another stay on the nights does not lock the fiche: the
    POST still refuses it, with that stay to open. The POST still refuses every case, whatever the fiche shows.
    Reading of 2026-11-01 (audit R12-C1, show before refusing): the devis is built from the stored stay
    (`convertFromReservation` reads the row), never from the values typed on the fiche, so converting a fiche with
    unsaved changes silently dropped them and carried the old dates or party. While the fiche is dirty « Transformer
    en devis » is disabled with « Enregistrer d'abord les modifications. » — the tooltip and accessible name on a wider
    screen, the reason beneath the item in the phone's « Plus d'actions » menu (the same `label` as above) — and
    nothing is confirmed, sent or navigated. Undoing the change gives the action back. The stay's own
    `convertToDevisLockedReason` outranks it (saving would not lift that one). Saving an existing reservation
    returns to the list, so converting a modified stay is: save, reopen the fiche, then convert. That is on purpose
    (review of #918): a devis is never built from values the operator no longer sees, and an alternative typed on
    the fiche is never saved onto the real booking behind the operator's back. Both reasons (the dirty one and the
    stay's lock) leave the action focusable and inert (`PageActionBar`'s `ariaDisabled`): Tab reaches it, the tooltip
    gives the reason, a click does nothing.
47. **The notice's trigger is the withdrawal for taken dates** (decided 2026-10-30, §9 Q14) — written in
    rule 43, which it amends.
48. **A devis whose dates were taken stays as it is** (decided 2026-10-30, §9 Q15). Nothing changes on it
    automatically: it stays in the devis list and its fiche, with a « Dates prises » chip in the action
    bar and on the list row (server-shaped `datesTaken: { label, takenBy: { id, label, url } }`). The
    operator decides to offer other dates (a date change, which rule 46 checks) or to archive it.
    Readings recorded at implementation (2026-10-31, PR5): the marker is read live — a devis not converted, or an
    unpaid reservation, whose nights a stay holding its dates covers (`datesTaken.datesTakenMarker`, rule 10's test),
    whether or not it ever had a link — on `GET /api/devis/:id`, every row of `GET /api/devis`, and
    `GET /api/reservations/:id`. `DatesTakenBadge` prints it beside the action bar's other chips and opens the stay that
    took the dates; on the list row it is a plain badge (the row opens the devis). Review of #907: only a devis still
    open (draft, sent, accepted) and a stay not over yet are marked (n1); the badge, a link, gets a 44 px hit area on a
    finger-driven screen (m4).
    Readings recorded 2026-11-01 (audit R11-C1, R11-C3): the badge leaves the fiche through its unsaved-changes guard,
    like a sidebar link — a dirty devis or reservation asks first (`/reservations/new` and `/reservations/:id` are the
    same page, so a direct link reloaded the form over the draft); a cmd/ctrl click keeps the browser's new tab. A save
    that leaves the fiche open shows the fresh marker: the devis update answer, and the reservation's post-save
    re-read, carry `datesTaken`, so a devis moved onto free nights loses « Dates prises » at once.
49. **A closure over a devis without an open link warns, and saves** (decided 2026-10-30, §9 Q16). The
    closure dialog shows the same kind of amber warning line, « Devis en cours sur ces dates. », with
    « Ouvrir » per devis (the `conflicts` answer gains `devis: [{ reservationId, label, url }]`). Save stays
    allowed: unlike an open payment request (rule 41) there is nothing to withdraw, since the guest holds
    no link that could be paid on closed nights. This is how Adrien's « same warning » is read: same
    line and link, no refusal.
    Reading recorded at implementation (2026-10-30, PR4): a devis whose links lapsed or were withdrawn is
    « without an open link »; a converted devis gives no line. Each row carries `detail`
    (« {logement} · {du} → {au} · aucun lien en cours »).
    Reading recorded 2026-11-01 (review of #917, rules 40, 41, 49): on a phone the dialog's « Ouvrir » opens the
    record in place (a new tab on desktop), so a closure being typed — any field changed since the dialog opened —
    asks first with the shared « Modifications non enregistrées » prompt (`useDirtyFormGuard` +
    `UnsavedChangesDialog`): « Rester sur la page » keeps the dialog as typed, « Quitter sans enregistrer » opens the
    record, « Enregistrer et quitter » saves then opens it, and a refused save keeps the dialog with its refusal. An
    unchanged dialog leaves at once.

**Edge cases:**
- Link paid at 35 h 59, webhook lost, pass at 36 h 10 → deactivation, then `getPayment` says paid →
  booked and confirmed as a normal payment (rule 18).
- Payment completed by the provider after our read (3-D Secure in flight) → the webhook books it; if
  the webhook is lost too, the last look (rule 19) books it 1 h later; beyond that, the bank
  reconciliation shows an unmatched credit.
- Operator clicks « Renvoyer la demande » at 35 h 59 while the guest is paying the old link →
  `retireOpenLink` reads the old link paid → 409 `LINK_ALREADY_PAID`, no new link (existing guard).
- Orphan link paid between two passes → rule 3 alert, link `paid`, nothing booked.
- Devis link paid between the overlapping write and rule 10's withdrawal, or while the deactivation is
  in flight → rule 33: recorded, converted in conflict, alert « déplacer ou rembourser ».
- Two devis on the same nights, both with links: both stay payable; the first paid converts (rule 32),
  holds the dates (rule 37) and withdraws the other's link; if the second was paid in the same seconds,
  rule 33.
- The second devis's guest is told as soon as its link is withdrawn (rules 43-45); its acompte reminder
  falling due later is refused and sends nothing more; the devis stays, marked « Dates prises » (rule 48).
- A closure typed over a devis whose link is open → warning with « Ouvrir »; « Retirer le lien » on the
  devis; the closure then saves (rules 41-42).
- Direct devis + iCal booking on overlapping nights: the import withdraws the devis's link; « Demander
  le paiement » is then refused (rule 11).
- Reservation with an acompte paid and a solde link open, overlapped by an iCal booking → not unpaid
  (rule 31): links kept, dates held (rule 37), over-booking alert (rule 39).
- Installment due on the arrival day, link minted the day before → rule 9 lapses it at 00:00 on the
  arrival day; the operator collects at the door (SAS) or sends a new one that day (exempt from rule 9).
- A stay re-dated later (start moved forward) after its link lapsed for `stay-started` → the link stays
  lapsed; the operator sends a new one.
- Provider down for days → links lapse locally on time, their deactivation is owed; a payment meanwhile
  is booked (lapsed) or caught by rule 8 (withdrawn); rule 20 alerts after 24 h.

### 3.N Audit round 8 (2026-10-30; appended, rule numbers are identities)

50. **A request refused as already paid re-reads what its sender shows** (audit R8 client N1). The 409
    `LINK_ALREADY_PAID` of rule 18 means the server has just booked the payment. Every sender of the fiche and
    of the devis then re-reads the money it shows, after the refusal is displayed: « Renvoyer la demande »
    (ledger) and « Envoyer la demande de solde » (action bar) re-read the fiche's finance
    (`reloadReservationFinance`), the installment card's « Envoyer la demande » calls `onMoneyChanged`, the
    devis « Envoyer la demande de paiement » re-reads the devis _(removed 2026-12-18, see [devis-send-by-email](../devis/devis-send-by-email.md))_, and a request template sent from the fiche's
    e-mail dialog (`EmailManualSendDialog`, rule 26) keeps the refusal on screen and calls the page's
    `onMoneyChanged` (`reloadReservationFinance`); `onSent` stays for a mail that left. The home
    « Échéances de paiement » card is a sender too (audit R9-C1, 2026-10-31): its « Relancer » / « Envoyer la
    demande » re-reads the card's rows after the refusal is shown (and after a request that left, so « Relancer »
    replaces « Envoyer la demande »), and its e-mail draft dialog gets `onMoneyChanged` = the same re-read;
    `POST /api/dashboard/payment-deadlines/:id/remind` answers a refusal of the request service with its own
    status and code (409 `LINK_ALREADY_PAID`, `ALREADY_PAID`, …), never the 502 `REMINDER_FAILED` kept for an
    unknown failure. Any other refusal re-reads nothing. The payment and e-mail routes answer `{ error: 'LINK_ALREADY_PAID', message }`: the
    client reads the code in `error` (`isLinkAlreadyPaid`, `constants/paymentLinks.js`). The fiche
    therefore drops the request button and shows the payment. The booking moved the stay's `updatedAt`: the
    409 carries it like any `/api/payments` or `/api/emails` write (specs/reservations/reservation-fiche-concurrency.md
    rule 12), so the next save of the fiche is not refused as `STALE_FICHE`.
51. **A request never reuses a link that rule 9 lapses at the next pass** (audit R8-M1). On or after the
    arrival day (00:00 Europe/Paris on the converted stay's `startDate`, else the row's own), an open
    pre-arrival link (`deposit`, `balance`, `full`, `installment`) minted on an earlier Paris day is lapsed by
    rule 9 within 15 minutes, whatever its 36 h. `mintPaymentLink` and `mintInstallmentLink` therefore treat it
    as not reusable: it lapses at once with `cancelReason = 'stay-started'` through the same « paid meanwhile »
    guard as rule 8 (`retireOrBook`: deactivated, last look of rule 19), and a fresh link is minted, which
    rule 9 spares since it is minted on the arrival day. Both cases of the audit are covered: a request just
    after midnight on the arrival day, and a stay re-dated to today whose link was minted for the old dates. A
    link whose amount drifted is still withdrawn without a reason. The e-mail preview (rule 26) applies the same
    test, so it prints the placeholder instead of the URL the send would replace. One helper,
    `paymentLinkLifecycle.lapsesAtArrival(database, link, now)`, shares rule 9's SQL and its Paris minting day.
52. **A pending last look blocks the plugin's deactivation and uninstall** (audit R8 plugins L-1). After an
    unpaid deactivation (rule 18) the marker is cleared and `lastLookAt` set: for that hour only the plugin's
    lifecycle job can book a payment whose webhook was lost. An `expired` row with `lastLookAt` set (and no
    marker, which rule 23 already counts) refuses « Désactiver » and « Désinstaller » with 409 `PLUGIN_BLOCKED`,
    code `LINKS_LAST_LOOK_PENDING`, « 1 lien expiré dont le paiement reste à vérifier : réessayer plus tard. »
    (plural « N liens expirés dont le paiement reste à vérifier : … »), until the look is taken. Like the
    marker, the refusal holds while Qonto is disconnected (the accepted class of rule 23).
    Review of #912: the last look owed by a link withdrawn for taken dates (rule 64) counts too. Re-review of #912
    (R1): the refusal reads « {n} lien(s) retiré(s) ou expiré(s) dont le paiement reste à vérifier : réessayer plus
    tard. », and a `dates-taken` read capped at 24 h (rule 64) no longer counts.
53. **Every boot gives a known end to the open links an earlier release wrote** (audit R8 database N1). The
    release before this one still stores Qonto's sentinel at mint. A link it mints during a rollback window
    (self-update rule 31, or a manual one) is open with no known end, which rule 7 never lapses, and the
    roll-forward finds rule 34's marker already set. So `runPaymentLinkValidityBackfill` runs at every boot:
    the first run is rule 34's pass over every open link, each later one only over the open links whose
    `expiresAt` is unknown (NULL, empty, or at or before the epoch, the sentinel included), with the same
    `max(createdAt + 36 h, boot + 36 h)` and the same log line. A known end is never pushed back. This version
    always writes a real end, so on its own data the repair finds nothing.
54. **The public `pay` answers the visitor in the visitor's language** (audit R8 public L-1). Since rule 8, a
    re-click on a link older than 12 h reads it at the provider before replacing it, and two of GuestFlow's own
    refusals can come back: they are operator sentences, never shown to the site's visitor. `pay` maps them
    with `failT` (the `lang` of the request): `LINK_ALREADY_PAID` → 409 `ALREADY_CONFIRMED`, `alreadyConfirmed`
    (« Cette réservation est déjà confirmée. » / « This booking is already confirmed. »), the answer of a devis
    already converted; `PROVIDER_UNREACHABLE` → 502, same code, `paymentProviderError`. The same mapping covers
    the retirement of a link of the other mode. The provider's own diagnostic strings still pass through
    untranslated. No change to the WordPress plugin: it prints the `message` it receives.
    Reading of 2026-11-01 (audit R11 public L-1): the re-check after the provider answered (rules 11, 55) is a third
    source. Nights taken (`DATES_UNAVAILABLE`) or closed (`CLOSED_DATES`) during the round trip are answered 409
    `DATES_UNAVAILABLE`, `datesUnavailable` (« Ces dates ne sont plus disponibles. » / « These dates are no longer
    available. »), the code and sentence the pre-check gives for both, which the site already knows; never the
    operator text « … aucun lien créé ». The fresh link is still stored withdrawn.

### 3.O Review of PR #902 (2026-10-30; appended, rule numbers are identities)

55. **No payment link on closed nights** (decided by Adrien 2026-10-30, review of #902 finding 1). Rule 49 lets a
    closure save over a devis without a link because the guest holds nothing payable on closed nights; that
    holds only if no link can be created afterwards. So when an establishment closure covers at least one night
    of the stay (its logement, or every logement for an establishment-wide closure: `startDate < stay end` and
    `endDate > stay start`), a payment link is neither minted nor handed out again: `mintPaymentLink` (acompte,
    solde, séjour) and `mintInstallmentLink` refuse 409 `CLOSED_DATES` « Logement fermé sur ces dates : aucun lien
    créé. » before any provider call, an open link included. The e-mail send refuses the same 409 for a request
    template, the acompte reminder and an installment request, before any mint and before the address and SMTP
    checks (`emailsController.send`); a mail that carries no link still leaves. One helper,
    `utils/closedStayDates.closedDatesRefusal(database, stayId)` (on `establishmentClosuresModel.findCoveringClosure`).
    The public `pay` already refuses closed nights (`DATES_UNAVAILABLE`, `computeBlockedDates`). A devis created
    or converted on closed nights is out of this rule: the held-dates rules of PR5 (46) handle `devisModel`.
    Reading recorded 2026-10-31 (audit R10-1, decided by Adrien: refuse) — the sentence above is superseded: rule 46
    covers nights held by stays only, so a devis holding an open link could be moved onto a closure, its link stayed
    payable, and its payment confirmed the guest on closed nights. A devis is therefore never written on nights a
    closure covers: `devisModel.create`, and `devisModel.update` when the dates or the logement change (operator and
    website sources alike), refuse 409 `CLOSED_DATES` « Logement fermé sur ces dates : devis non enregistré. » with
    `closures: [{ id, label, url }]` (« {libellé} · {du} → {au} », `/establishment-closures`), checked before rule 46;
    the devis fiche shows it like `DATES_HELD` (title « Devis non enregistré », a `ConflictList`). A devis already on closed nights
    keeps its other edits (a notes edit saves). Defence in depth: a devis link paid anyway is converted and booked, but
    when the converted stay's nights are closed (`closedStayDates.closedDatesRefusal`) the guest gets no confirmation
    and the admin is told « Paiement reçu sur des dates fermées … Action requise : déplacer le séjour ou le
    rembourser. » (`notifyPaidAfterCancel(link, { nightsUnavailable: 'closed', livePayment: true })`, beside the
    conflict alert); a withdrawn link booked late keeps the alert of its own path (`bookWithdrawnPaid`, rule 33).
56. **A payment received on a link withdrawn by hand, after its withdrawal, is settled before any new request**
    (decided by Adrien 2026-10-31, re-review of #902 L8). Such a payment (the poll's rule-8 alert: the link stays
    `cancelled` / `operator` with the provider's `paidAt` and payment id, nothing booked) is money the stay does not
    count. Until the operator settles it, every new payment request of the stay — a mint of any type, an
    échéance, a request or reminder e-mail — is refused 409 `UNSETTLED_WITHDRAWN_PAYMENT` « Paiement reçu sur un
    lien retiré : à traiter avant toute nouvelle demande. », before any provider call (checked again after the
    owed-link reads of a mint, which may find it). **Settled** means one of two operator actions on that ledger
    row (`POST /api/payments/links/:id/settle`, `outcome`), each behind a confirmation:
    - « Marquer remboursé » (« Paiement remboursé ? » / « À confirmer une fois le remboursement fait chez le
      prestataire. »): the reason becomes `refunded` (rule 2's column, a new value), the money stays off the
      stay, the payment id stays on the row; the ledger reads « Lien retiré · paiement remboursé » and offers
      « Renvoyer la demande » again;
    - « Enregistrer sur le séjour » (« Enregistrer ce paiement sur le séjour ? » / « Le montant est compté comme
      perçu. »): booked as the stay's money through the late booking of rule 42 (`bookWithdrawnPaid`:
      `cancelled → paid`, its effect, the confirmation unless the nights are closed or taken).
    Unsettled, the ledger row reads « {montant} payés le {jour} après retrait : à traiter », offers no resend, and
    carries `settle: { linkId, stay, refunded }` (also among `otherLinks` when another link is shown). Review of
    #902 (O2, O3): both confirmations name the amount (« Enregistrer {montant} sur le séjour ? », « {montant}
    remboursés ? »); the « Enregistrer » message says what it does — on a devis « Le devis devient une réservation ;
    confirmation envoyée au client. », or « …, sans confirmation au client : dates fermées ou prises. » when the
    nights are closed or taken today (`buildLedger({ nightsUnavailable })`, from `closedDatesRefusal` and the
    poll's `checkConflict`, asked only when such a payment exists); on a fiche « Le montant est compté comme
    perçu ; confirmation envoyée au client. » (acompte or séjour link), « Le montant est compté comme perçu. »
    (solde), or the same « sans confirmation » ending. A cancelled or set-aside stay offers « Marquer remboursé »
    only — drawn outside the closed fiche's disabled fieldset — and the server refuses `stay` there with 409
    `STAY_READ_ONLY`. The public `pay` (rule 54) answers the visitor 409 `PAYMENT_UNDER_REVIEW`, « Un paiement
    est en cours de vérification : contacter l’établissement. » / « A payment is being checked: please contact
    the property. », never the operator's sentence (G1). Final check of #902: « closed or taken » is ONE decision,
    `closedStayDates.unavailableNights(database, stayId, { checkConflict })` on the stay the link answers for (the
    reservation a devis became, else the row), read by the ledger's message, « Enregistrer sur le séjour » and the
    poll's late booking alike — so a fiche whose nights another stay took is booked without confirmation and with
    the « déplacer ou rembourser » alert, as the message says (M1); and read-only is the server's own test
    (`withdrawnPayments.stayIsReadOnly`, a devis converted into a cancelled stay included), passed to the ledger as
    `stayReadOnly` (O4). Reading recorded:
    no refund marker existed for money that never reached the stay (`reservation_refunds` refunds the stay's
    own money), so the reason column carries it; a payment of an orphan or of any other withdrawal reason is
    out of this rule (they never come from the operator's « Retirer le lien »). Service:
    `utils/withdrawnPayments.js`.

### 3.P Audit round 9 (2026-10-31; appended, rule numbers are identities)

57. **A platform stay never carries a direct payment** (decided by Adrien, audit R9-M1). The platform collects
    the stay: a link would ask the guest to pay twice, and its payment would tick `balancePaid` on the platform
    stay, corrupting the payout tracking. A stay is a platform stay when `isDirectChannel(platform)` is false
    (own channels, « Compté comme vente directe », stay direct; never `platform === 'direct'`), on the row or on
    the reservation a devis became. `mintPaymentLink` (acompte, solde, séjour) and `mintInstallmentLink` refuse
    409 `PLATFORM_RESERVATION` « Réservation plateforme : aucun lien de paiement. » before any provider call, an
    open link included; every caller is covered (the e-mail dialog, `/payment-emails`, `/payment-links`, the
    home card, the queue). The e-mail send refuses the same 409 for a request template, the acompte reminder
    and an installment request, first among the rule 55-56 refusals, before any mint and before the address
    and SMTP checks, provider or not; a mail that carries no link still leaves. The preview of such a template
    on a platform stay prints no link and no placeholder; the send is refused 409 (and rule 60 says it before). The home
    card keeps its own earlier 400 (specs/platforms/platform-payout-due-date.md rule 20), which this rule makes true for
    the hand-sent e-mail too. Before #897 the dialog never minted for these templates; it was the first ordinary
    UI path to an unguarded mint. One helper, `utils/platformStayRefusal.platformStayRefusal(database, stayId)`.
58. **A request reads the lapsed link still owed its last look** (audit R9 public L-1). After an unpaid
    deactivation, rule 18 clears the marker and sets `lastLookAt` for an hour, for a 3-D Secure payment the
    provider completed after our read with its webhook lost. A new request on the same bucket during that hour
    used to mint a second payable link without reading the first. The re-click guard of rule 18
    (`bookOwedLapsedPayment`) now selects the newest `expired` link of the bucket whose deactivation **or** last
    look is owed: paid → booked through `processPaidLink` and refused 409 `LINK_ALREADY_PAID` (the public `pay`
    answers `ALREADY_CONFIRMED`, rule 54), unreadable → 502 `PROVIDER_UNREACHABLE`, unpaid → minted as usual,
    and the look stays for the lifecycle pass (rule 19). Same for an échéance. A link whose look was taken is
    not read again.
    Reading recorded 2026-11-01 (audit R11 money R11-L1): a link withdrawn for taken dates owes rule 19's last look
    too (rule 64), and the stay may be on free nights again (the taker cancelled, the stay moved). The same guard selects
    it — `cancelled` / `dates-taken`, deactivation done, `lastLookAt` set — before a mint of a bucket it settles: paid →
    booked as rule 33 books it (`bookDatesTakenPaid`: no confirmation; nights free here, so no alert, rule 33) and refused
    409 `LINK_ALREADY_PAID` (beside a plan, held instead and refused 409 `UNSETTLED_WITHDRAWN_PAYMENT`, rule 63); a
    payment still in flight, or an answer that does not say (rule 64, R11-E1) → refused 409 `LINK_PAYMENT_IN_FLIGHT`
    « Paiement en cours sur l’ancien lien : nouveau lien non créé. », the look kept; unreadable → 502; unpaid → minted,
    the look kept for the lifecycle pass.
    Reading recorded 2026-11-01 (review of #916, 1 and 5), widening the one above: « deactivation done » left out the
    link that is still payable at the provider, the `dates-taken` link whose deactivation is still owed (a failed
    `withdrawForStay` deactivation, a rate limit). `settleOwedOperatorLinks` now takes it with the `operator` links:
    the poll's retry reads it, books it as rule 33 does (or holds it beside a plan, rule 63) when paid → 409
    `LINK_ALREADY_PAID` (or `UNSETTLED_WITHDRAWN_PAYMENT`), deactivates it when unpaid, and a failed deactivation
    refuses 502. Deactivated, it owes its look and is read again by the guard above, after the operator links: in flight
    → `LINK_PAYMENT_IN_FLIGHT`, unpaid → minted, the look kept. That guard reads every `dates-taken` link owing its look,
    newest first, apart from the newest lapsed one: a newer lapsed link (rule 58's « unpaid → minted » link lapsed in
    its turn) never hides an older `dates-taken` link still owing its read.
59. **The sentence stating the link's end is rollback-safe** (audit R9 database N1, option b). It sits in a block
    of its own, `{{#if hasPaymentLinkValidUntil}}\n<sentence>{{/if}}`, right after the link, or right after the
    `{{/if}}` of the `{{#if hasPaymentLink}}` block that holds the link (the renderer is single-level: never
    nested). Every sender sets the flag with the date (`emailsController` from the variable it prints,
    placeholder included; `paymentsController.requestServiceDeps` when the link's `expiresAt` reads as a date);
    `emailContextBuilder` defaults it to false. A release that knows neither the token nor the flag reads an
    unknown flag as false and drops the line, instead of mailing « Ce lien est valable jusqu'au . »; with its
    date the guest reads exactly the text of rule 36. Content migration `payment_link_valid_until_sentence_v2`
    (`runValidUntilBlockMigration`, after v1 at the same boot): a side is rewritten only when it is, to the
    character, a default as v1 left it (`MIGRATED_V1`, SHA-256: the rule-36 defaults and every older default with
    v1's sentence inserted, rebuilt from every version of the registry); a side already in the block form, or
    without the sentence, is skipped; any other side carrying the sentence is the operator's, left alone and
    named in the boot log. Idempotent (marker, and the block form is never rewritten). The catalogue gains the
    condition `hasPaymentLinkValidUntil` « Si fin de validité du lien »; `paymentRequestDraft` accepts the token
    inside either block. The rollback reasoning is specs/hosting/self-update-and-releases.md rule 53.
60. **The preview says the refusal before « Envoyer »** (review of #906, 2026-10-31). For a request, the acompte
    reminder or an installment request, `GET /api/emails/preview` answers `refusal: { error, message }` when the
    send is already known to be refused — the same chain and the same answer as the send (rule 57 platform stay,
    rule 55 closed nights, rule 56 payment to settle; `emailsController.linkRefusal`), else `refusal: null`; the
    text then carries no link and no placeholder. `EmailManualSendDialog` shows the message in an info alert above
    the subject and keeps « Envoyer » disabled, so a « Payer le solde en ligne : » with nothing after it is never one
    click from a refusal. The server decides; the dialog only renders it. The send keeps its own refusal.

### 3.Q Upgrade (plan decision (a), Adrien 2026-10-30; appended, rule numbers are identities)

61. **Links already on taken dates at the upgrade are withdrawn once, without telling the guest.** At the first boot
    of this version, `dates_taken_links_withdrawn_v1` (`migrations/datesTakenUpgradeMigration.js`) runs rule 10 over every
    open link (no network call: the deactivation is owed, so the first poll pass reads each payment, then deactivates
    it — rule 33 when it was paid), logs one line per link (`[migration:dates-taken-links] link #… (type, montant, stay
    …) withdrawn: dates taken by stay …; deactivation owed at qonto`) and a total, and seeds one `dates_taken_notices`
    row per stay, `noticeStatus = 'not-sent'`, `noticeReason = 'upgrade'`. Those rows feed the dashboard card « Dates
    prises » only (« client non prévenu »): the guest notice of rule 43 claims a stay's row before it sends and finds
    this one taken, so no e-mail ever leaves for them. A row already there is never replaced. Idempotent via `migrations`.
    Reading recorded 2026-10-31 (review of #907, B1): this one-shot and rule 12's in `supersededDuplicates` run while
    `database.js` is still being evaluated, so their path loads no model (plain `SELECT`s; `rangeHasBlockedNight`
    lives in `occupancy.js`): a model required then would keep the half-built database module for the life of the
    process, and the first boot after the install served 500s.
62. **The closure dialog's lines only describe the dates it shows** (audit R10-C1, 2026-10-31). A conflicts look
    (rules 41, 49) still in flight when the dialog closes, reopens, or its range stops being valid (a date
    missing, reopening ≤ start) is dropped: its answer never paints a red or amber line over a fresh « Ajouter une
    fermeture » or over dates the server was not asked about. Only the answer to the latest look of the open dialog
    is shown; the save stays the judge.

### 3.R Audit round 10 (2026-10-31; appended, rule numbers are identities)

63. **An installment plan never hides a payment to settle — and only an échéance is paid beside it** (audit R10-M1;
    amended in place by Adrien's decision of 2026-10-31 on the review of #911, M1: « si le séjour a un échéancier, le
    seul paiement qui peut arriver c'est une échéance, et elle doit être affectée à l'échéance »). Rule 56 refuses
    every échéance request while a payment received after a withdrawal by hand waits, but the plan replaced the
    acompte and solde rows, the only ones that carried `settle`: the fiche said « à traiter » and offered nothing to
    treat it with, short of deleting the plan. And « Enregistrer sur le séjour » of an acompte / solde / séjour
    payment beside a plan would book it on the buckets while the échéances still asked for the whole stay (the guest
    charged twice). True by construction, on the server:
    - **No plan is made or resized while an acompte / solde / séjour link is not known dead at the provider.**
      `installmentsController.createOrResize` (`PUT …/installments { count }`), after the eligibility and
      `INSTALLMENTS_LOCKED` checks and before any provider read or withdrawal, refuses 409
      `UNSETTLED_WITHDRAWN_PAYMENT` (rule 56's message) when a payment waits to be settled; 409
      `LINK_DEACTIVATION_PENDING` « Ancien lien de paiement pas encore désactivé : échéancier non créé. » (« …
      échéancier inchangé. » on a resize) when such a link (the stay's or its converted devis') still owes its
      deactivation (`remoteCancelPendingAt`); and 409 `LINK_LAST_LOOK_PENDING` « Ancien lien de paiement en dernière
      vérification : échéancier non créé. » (« … inchangé. ») when, lapsed, it still owes its last look (`lastLookAt`,
      re-review of #911): `paymentLinksModel.liveLinkReasonForStay`. The whole creation or resize runs under the
      stay's link lock (`paymentRequestService.withStayLinkLock`, `reservation:<id>`, the acompte / solde / séjour
      mints' own): a stay link being minted makes the plan wait, then the plan retires it; a stay link asked while
      the plan is being made waits, then finds nothing to bill (the buckets are 0 beside a plan). An open one is not a refusal by itself: direct-installments rule 35
      retires and deactivates it, now **before** the plan is written. After the provider round trips the stay is read
      again (review of #911, m1): a bucket collected meanwhile refuses `INSTALLMENTS_LOCKED`; a payment to settle, an
      owed deactivation (the provider was down) or a link still open refuses as above, and no plan is written — the
      withdrawn link keeps its marker for the poll, the operator asks again later. On any 409 from a creation or a
      resize, `InstallmentPlanCard` re-reads the fiche (`onMoneyChanged`): a link withdrawn on the way no longer reads
      « Lien envoyé » with « Retirer le lien ». `eligibilityOf` answers
      `canCreate: false` with the same sentence as `reason` (the check runs once per call, review n1), so the card
      says why. Dates and amounts of an existing plan stay editable (they request nothing).
    - **A payment to settle that no row shows gets a row of its own.** After the buckets (the échéances, or the
      acompte and solde) and before the compléments, `buildLedger` emits `withdrawnPayments` « Paiement après
      retrait » (« Paiements après retrait » for several), the sum of their amounts, tone `warning`, « À traiter »,
      no action, amount not editable; `detail.link` is the newest such link and `detail.otherLinks` the others,
      each with its rule-56 label and `settle`. « Shown » is read from the rows themselves (a `settle.linkId` already
      in a row's `link` or `otherLinks`), so a payment is never listed twice: without a plan the acompte / solde rows
      keep theirs, and the row also catches what no other row lists (an acompte « Sans objet », a complement behind a
      newer link, an échéance link). `FinanceSection` renders it through `LedgerList` and the existing `linkActions`,
      and the closed-fiche portal of rule 56 (O2) picks it up unchanged.
    - **Beside a plan, an échéance takes its own payment; an acompte / solde / séjour payment is refunded.** An
      échéance link keeps « Enregistrer sur le séjour », which books that échéance (`recordInstallmentPayment`
      through the late booking). Defence in depth, should a bucket payment still show beside a plan: its `settle`
      offers « Marquer remboursé » only, the row's `note` reads « Supprimer l’échéancier pour l’enregistrer sur le
      séjour. » (not on a read-only stay, nor once an échéance is paid: the plan can no longer be deleted), and `settleWithdrawnPayment` refuses `stay` 409 `INSTALLMENT_PLAN_IN_PLACE`
      « Échéancier en place : rembourser, ou supprimer l’échéancier d’abord. » for such a link of a stay (or of the
      reservation its devis became) that has a plan. Deleting the plan brings the usual acompte / solde row back,
      with « Enregistrer sur le séjour ».

    Reading recorded 2026-11-01 (audit R11 database N1, money R11-M1, plugins M-1): « not known dead » includes a link
    withdrawn for taken dates whose last look is still owed (rule 64; its look re-arms while a payment is in flight, up
    to 24 h). `liveLinkReasonForStay` reads `'lastLook'` with the model's own `OWES_LAST_LOOK` predicate (`expired`, or
    `cancelled` / `dates-taken`, with `lastLookAt`), the one `listLastLookDue` and the plugin guard use: the plan is
    refused 409 `LINK_LAST_LOOK_PENDING` with the same wording. Defence in depth, should such a payment land beside a
    plan anyway (a plan made before this reading, a race): the late booking of a `dates-taken` acompte / solde / séjour
    link (`bookDatesTakenPaid`, from the last look, the poll's retry or rule 58's read) never books the buckets. The
    payment stays on the link (`holdPaidBesidePlan`: still `cancelled` / `dates-taken`, `paidAt` and the payment id
    written once, no marker and no look left), which makes it a payment to settle of rule 56 (`withdrawnPayments`
    reads `operator` and `dates-taken`): every new request of the stay is refused, the plan's `withdrawnPayments` row
    offers « Marquer remboursé » only, `settleWithdrawnPayment` refuses `stay` 409 `INSTALLMENT_PLAN_IN_PLACE`, and the
    admin is alerted once (« ⚠️ Paiement à rembourser : échéancier en place », « Action requise : rembourser ce
    paiement, ou supprimer l’échéancier pour l’enregistrer sur le séjour. »). Once the plan is deleted, « Enregistrer
    sur le séjour » books it through the late booking of its own reason (`bookLateWithdrawnPaid`: rule 33's for a
    `dates-taken` link, so no confirmation, and the confirmation message says so). Like every payment to settle, it is
    money on the stay (rule 31, `paidAt`): the stay holds its nights, and its guest is never told « rien ne vous a été
    prélevé », refunded or not.
    Reading recorded 2026-11-01 (review of #916, 3): « the stay holds its nights » at once, like every other money path
    (rule 32): `holdPaidBesidePlan` calls `withdrawForStay` on the stay the link answers for once it held the payment,
    so an overlapping request's link is withdrawn then, never up to 15 minutes later by the lifecycle pass.
### 3.S Guest notice (PR6, 2026-10-31; appended, rule numbers are identities)

64. **The notice waits for the provider's read, and never follows an older withdrawal.** A stay is due its notice
    when a link of it (or of the devis it came from) is `cancelled` / `dates-taken`, its deactivation no longer owed,
    with no payment on it (`paidAt`, `providerPaymentId` empty), and no other `dates-taken` link of the stay is still
    unread or paid. Before claiming its `dates_taken_notices` row the notice re-checks that the stay is an open devis
    (draft, sent, accepted, not converted) or a reservation, carries no money, starts after today (Paris), and that a
    stay holding its dates still covers its nights (`takenByOf`); a stay that fails is not claimed and nothing is
    sent. The claim (`INSERT … ON CONFLICT(reservationId) DO NOTHING`) comes before the send; only its inserter sends.
    Without a connected provider the marker waits, and so does the notice. At the first boot of this version,
    `dates_taken_notice_backlog_v1` seeds a `not-sent` / `upgrade` row for every stay already holding a `dates-taken`
    link without a row, so no guest is mailed for a withdrawal made before the notice existed (rule 61's decision (a)).
    Review of #912 (2026-10-31), the readings that now decide (fail closed, the only automatic guest e-mail):
    - **One withdrawal, judged once (B1).** `withdrawLinksOverlapping` stores the stay that took the nights on the
      link (`takenByReservationId`). A ready link (below) is judged once and stamped `noticeJudgedAt`, due or not, so
      it is never a candidate again (m3). Due only when the stay holding the nights now is that stay; freed nights,
      nights booked again by another stay, a devis moved to other dates: closed, nothing sent.
    - **Read after the deactivation (M1).** Clearing the deactivation marker of a `dates-taken` link — deactivated,
      or found already inactive without a payment read — schedules rule 19's last look (`lastLookAt`, one hour). The
      last look reads the payment: paid → rule 33; a payment still in flight (`getPayment` → `pending`: Qonto payment
      neither `paid` nor `failed` / `canceled` / `expired` / `declined` / `refused`, an unknown status included) →
      read again at the next pass; unpaid → `unpaidReadAt`. A link is ready only with `unpaidReadAt` (or no provider
      link at all), no marker, no last look owed, no payment. The notice therefore leaves about an hour after the
      withdrawal.
    - **Who is never told (M2).** A stay whose channel is not direct (`isDirectChannel`), and a stay whose nights
      were taken by a stay of the same client. Also closed: a payment on any `dates-taken` link of the stay, a closed
      or converted devis, a stay begun, money on the stay, a row already claimed for the stay or for the devis
      converted into it. Any link of the stay still unread keeps the whole stay waiting.
    - **The claim (m1).** One transaction inserts the row `sending` and stamps the judged links. SMTP acceptance
      turns it `sent` in the transaction that writes the `sent` history row (`sendReservationTemplateEmail`'s
      `onAccepted`); a refusal before acceptance writes `not-sent` with its reason. A row left `sending` (a crash, or a
      history write that failed after acceptance) reads « envoi incertain » on the card and the push, and is never
      resent.
    Re-review of #912 (2026-11-01), still failing closed:
    - **The in-flight read has a limit (R1).** The withdrawal is dated (`payment_links.withdrawnAt`). A last look that
      still finds a payment in flight 24 h after it (`DATES_TAKEN_READ_LIMIT_HOURS`; a link without that date counts
      from its creation) stops the reads: `lastLookAt` cleared (the plugin's uninstall is no longer blocked by it),
      the link closed for the notice (`noticeClosedReason = 'payment-in-flight'`), and the operator alerted once
      (push and admin e-mail « Paiement en cours depuis 24 h sur un lien retiré : à vérifier chez le prestataire. »,
      claimed through `deactivationAlertedAt`). A stay with such a link is never told, whatever its other links read.
    - **A link that never reached the guest never holds the stay back (R2).** The mint that finds its nights taken
      during the provider call (`paymentRequestService.storeUnlessNightsLost`) closes its own fresh link for the
      notice (`never-sent`): the guest never received it. Its payment is still read once after its deactivation:
      `deactivateAbandonedLinks` schedules the last look of any `dates-taken` link it settles, as the poll does.
    - **Links withdrawn before the taker was recorded are closed once (n5)** (`no-taker`), never due, never re-read
      by the notice pass.
    - **`noticeClosedReason`** records why a link was closed without a notice (`dates-free`, `taken-by-another`,
      `not-direct`, `same-client`, `paid`, `begun`, `devis-closed`, `already`, `no-taker`, `never-sent`,
      `payment-in-flight`, …); the server log line carries the same word.
    - **History write failing after SMTP acceptance (n4).** Only the notice (the caller with `onAccepted`) answers
      `accepted: true` and leaves its row `sending`; every other template keeps the earlier behaviour, a `failed`
      history row with the error.
    Reading recorded 2026-11-01 (audit R11 external R11-E1), failing closed in the core: the provider contract's
    `pending` is a boolean, and the core no longer trusts its absence. After the deactivation of a `dates-taken` link,
    an unpaid answer whose `pending` is not `false` (online-payment 1.5.0 answers without it, and still loads on this
    core; a non-boolean value) counts as a payment in flight: the read stays owed, no `unpaidReadAt`, no notice, and 24
    h after the withdrawal the R1 limit closes it `payment-in-flight` with the operator's alert. Rule 58's read on such
    a link refuses the same way. A lapsed (`expired`) link keeps its one last look whatever the answer: nothing is said
    to a guest on it. Recorded in `utils/paymentProviders.js`.
    Reading recorded 2026-11-01 (audit R12 plugins L-1): the plugin-facing contract,
    [plugins-phase-3a-online-payment.md](../plugins/plugins-phase-3a-online-payment.md) rule 4, now lists `pending` as well.
65. **The acompte reminder on taken dates is never proposed, and refused first.** `emailLogModel.listPending` leaves
    out a `deposit_reminder` whose stay `takenByOf` finds taken; the send and the preview answer rule 35's refusal
    after rules 55-57 (platform stay, closed nights, payment to settle) and before any link is minted, provider or
    not; the preview carries it as `refusal` (rule 60). The send's refusal logs one `acknowledged-skip` row
    (`errorMessage = 'DATES_UNAVAILABLE'`, a second refusal logs nothing more), removes a hand-queued entry, and asks
    for the notice (rule 43), which leaves once at most.
    Review of #912 (m2): the refusal is traced as one `failed` row (`errorMessage = 'DATES_UNAVAILABLE'`, history label
    « Relance refusée : dates prises par une autre réservation. »), not `acknowledged-skip`: a skip row would dedup
    « Emails à envoyer » for good, and the reminder must be proposed again once the nights are free.
66. **The card « Dates prises ».** `GET /api/dashboard/dates-taken` answers `{ alerts: [{ id, reservationId, url,
    title, notice: { sent, label }, detail, takenBy: { id, url } | null }] }`: `title` « {client} · {logement} ·
    {JJ/MM} → {JJ/MM} », `notice.label` « client prévenu » / « client non prévenu », `detail` « Prises par la
    réservation {n°} · {client}. » followed, when not told, by « Client non prévenu : {raison}. ». A row stays until
    « Vu » (`POST …/:id/acknowledge`, 404 once seen or unknown, 400 on a bad id), and leaves on its own when the stay
    is over, cancelled, set aside or deleted. Newest first. The home names the subject « Dates prises », « {n}
    séjour(s) · {m} client(s) non prévenu(s) » (« client(s) prévenu(s) » when all were told), severity « À faire ».
    The card (`DatesTakenAlert`) shows each row's title, a status badge (green told, amber not told), the detail, and
    « Ouvrir » / « Vu » (44 px); it renders nothing on an empty or unreadable list.
    Review of #912 (n1, n2, m1), the shape that now holds: `takenBy: { id, url, label }` always (`label` « Prises par
    la réservation {n°} · {client} », or « Prises par une autre réservation » with `id` and `url` null when that stay
    is unknown); `detail` only the reason — « Raison : {raison}. » when not told, « Envoi interrompu : vérifier
    l’historique des e-mails. » for a row left `sending`, `null` when told — so « non prévenu » is said once, by the
    badge. `notice.label` gains « envoi incertain » (amber). The card prints `takenBy.label` as a link to the stay that
    took the dates when it has a `url` (44 px hit area on a finger-driven screen), then the detail line.

67. **A link still payable at the provider is never lost from sight** (added 2026-11-11, shadow trial of 4.0.0: the 5
    orphan links 13, 14, 16, 18 and 20 of rule 5 stayed payable at Qonto, the boot log told the operator to deactivate
    them « by hand » and nothing reached the home). What was true: with the provider connected, the lifecycle pass
    (every 15 minutes) and the poll already deactivate every link carrying `remoteCancelPendingAt` — an orphan included,
    logged `[payments] orphan link #N deactivated at <provider>` — and only a disconnected provider, a plugin that is off
    or a provider other than the live one leaves them owed. What was wrong: the boot warning's wording, and the absence of
    any listing. Now: (a) the boot warning reads « … can still be paid at the provider (links …): the payment poll
    deactivates them while the provider is connected, and the home's « À traiter » lists them until then »; (b) the home's
    attention subject `payment-deactivations` (rank 35, admin only) reads `GET /api/dashboard/attention`'s source
    `paymentLinksModel.listOwedDeactivations()` — every `cancelled` or `expired` link with a provider id and the marker,
    **whichever path withdrew it** (orphan, dates taken, amount changed, settled, superseded, lapsed, operator), and every
    still-`open` link with a provider id whose stay is missing, cancelled or set aside (its own row or the stay its devis
    became) or whose known validity is over, or whose pre-arrival link lapses at 00:00 Paris on the arrival day (rule 9, read through `lapsesAtArrival`) — read directly, so it holds with the provider disconnected, where the
    lifecycle pass that would set the marker does not run — with
    `stayMissing`, `providerLabel` and `retrying` (the live provider is that link's provider). Title « Liens de paiement
    encore actifs », count = the links; detail « Désactivation en cours chez Qonto » when every one is being retried
    (severity « À faire »), « À désactiver depuis Qonto, ou en rétablissant la connexion » otherwise (severity « Urgent »);
    the card (`PaymentDeactivationsAlert`) offers « Ouvrir les paiements en ligne » (`/parametres/paiements`), a route of
    the `online-payment` plugin: with the plugin off it leads to « Plugin inactif », accepted because uninstalling or
    deactivating the plugin is already refused while links are owed (plugins-phase-3a-online-payment.md rule 8, the
    pending-deactivation guard of `pluginsModel`), so the state needs the plugin forced off outside the app.
    **The card lists the links (2026-11-11, second shadow trial)** — « À désactiver depuis Qonto » gave no way to act by hand.
    `GET /api/dashboard/payment-deactivations` (admin only, the same source as the attention subject) answers one shaped row
    per link: `kindLabel` (Acompte, Solde, Paiement total, Échéance, Complément), `amountLabel`, `reference` (the provider's
    link id, what the operator searches for at Qonto), `stayLabel` / `stayUrl` — what `reservationId` really names and where it opens
    (the client's own convention, `DevisPage.editPathOf`): a live, cancelled or set-aside stay → « Fiche n° {reservation number} » (« Fiche n° {id} »
    before it has a number) → `/reservations/{id}`; a row that is gone (stay or devis: nothing left tells which) → « Fiche n° {id} », no link; a devis not converted →
    « Fiche n° {devis number} » → `/reservations/new?mode=devis&devisId={id}`; a converted devis → « Fiche n° {number of the stay it became} · devis {devis number} »
    → the stay it became, `/reservations/{id of the stay}` (a devis row id never answers on `/reservations/:id`: it is a 404);
    a converted devis whose stay is gone → « Fiche n° {devis number} », no link. The card draws the fiche label as a primary-coloured underlined link (2026-11-12, manual trial of 4.0.0). The model supplies `stayKind`, `devisNumber`,
    `convertedStayId` and `convertedNumber`; the controller words them. The fallback reason of a withdrawn link without one reads
    the stay a devis became (a devis converted into a set-aside stay → « Doublon écarté »), as the open-link reason already does. Test: `payment-deactivations-owed.unit.test.js` (one row per
    source), `reasonLabel` (Fiche supprimée, Séjour annulé, Doublon écarté, Dates prises, Retiré à
    la main, Perçu autrement, Montant modifié, Validité dépassée, Séjour commencé, Remboursé) and `sinceLabel` (« lien retiré
    le jj/mm/aaaa », or « fin de validité le jj/mm/aaaa » for a lapsed link or an open one past its validity: never the date the
    stay went away). `PaymentDeactivationsAlert` draws
    them under the summary (no guest name, wraps on a phone). **No manual acknowledgement** (« Marquer désactivé chez
    Qonto »): nothing in this spec lets an operator clear the marker by hand — it is cleared by the provider's answer
    alone (rule 18) — so the list is read-only. Tests: `payment-deactivations-owed.unit.test.js`,
    `PaymentDeactivationsAlert.list.test.jsx`.
    **Known gap, accepted:** an `open` link withdrawn only because another stay holds its nights (rule 10, `withdrawLinksOverlapping`)
    is detected by the lifecycle pass alone, which runs while the provider is connected; with the provider disconnected the
    operator sees it in « À traiter » at most about 36 hours late (when its validity ends). Test:
    `payment-deactivations-owed.unit.test.js` (the converted-devis branch, the arrival-day lapse). A link leaves
    the list when the provider has deactivated it (marker cleared) or found it paid (booked as before). Tests:
    `payment-deactivations-owed.unit.test.js` (mocked provider only), `dashboard-attention-routes.unit.test.js`.
68. **A link may bill an outside sale's document** (added 2026-11-13, pricing-components PR C; `outside-booking-sas.md` rules 39-42). A link row with a `saleRef` (`standalone:<id>`) and no
    `reservationId` is the link of a document, not of a stay: it is a `complement` link with the explicit basket `{ source: 'standalone-sale', ref: <saleRef> }`, valid 36 hours (rule 6, from the row's
    creation), reused only when it bills the document's current reste and has 24 hours left (rule 8, reason `amount-changed` or `validity` when replaced), withdrawn by hand (rule 42) or with the
    cancelled document. Its empty stay is no orphan: the lifecycle pass (rules 12, 13) and the home's list (rule 67) leave it alone while it is valid, and list it as « Vente hors séjour » once
    withdrawn and owed a deactivation. A paid link settles the document through the poll's paid effect, **in full**, whatever the document became (lapsed, withdrawn then paid, a line offered
    meanwhile): what no line asks any more is a refund owed (REFUNDS) and the admin is told. Test: `standalone-sale-payment-link.unit.test.js`.
69. **The link of an outside visit is asked from its mini SAS** (added 2026-11-13, pricing-components PR C, C37; `outside-booking-sas.md` rules 20, 39).
    `POST /api/resource-bookings/:id/visit/payment-link` mints rule 68's link on the visit's document, born at that moment when the visit has
    none; a refusal it can know beforehand (no ready provider, nothing due, no e-mail) answers 409 before anything is written, and a typed
    e-mail of the wrong shape 400 `EMAIL_INVALID`. Minting e-mails nothing; « Retirer le lien » (`DELETE …/payment-link/:linkId`) and « Envoyer
    par e-mail » (`POST …/payment-link/:linkId/email`) are the visit's routes onto rules 42 and 68. Test: `visit-remaining-and-payment.unit.test.js` (plugin).

70. **The siblings of a link that settled their bucket are deactivated at once** (decision 2026-11-26, money audit).
    When a payment settles a bucket, the other open links of that stay are retired (rule 23 of the online-payment spec,
    `cancelReason='settled'`) **and deactivated at the provider right away**, through the owed-deactivation path
    (`retryPendingCancellations({ only })`: it reads each sibling first, so one paid meanwhile meets the existing
    double-payment handling). Only the paid link's own stay is concerned. The call is **not awaited** by the payment's
    response (webhook, public status), is skipped while a pass is already running, and stops at a provider rate limit.
    Best effort: whatever is not done stays owed and the next pass retries it, as before.
    Test: `payment-link-siblings-deactivated-at-once.unit.test.js`.
71. **The conflict check after a payment honours the stay's own night blocks** (audit 2026-12). `conflictCheckerFor` passes `getNightBlocksFromTimes(checkInTime, checkOutTime)` to `validateAvailability`
    like every other caller, so a stay leaving at 18:00 (or arriving before the early check-in hour) is judged on the extra night it blocks (a closure or another stay starting the next day is a conflict).
    Test: `payment-conflict-night-blocks.unit.test.js`.
72. **The `paid` flip and the booking it triggers are one transaction** (audit 2026-12). In `processPaidLink`, `markPaid` / `markRetiredLinkPaid`, the amount-change / double-payment bookings and `applyPaidEffect`
    run inside one `database.transaction`: an exception while booking rolls the link back to `open`, so the next poll or webhook retries it (before, the link stayed `paid`, the stay unbooked, and no pass looked at it again).
    Nothing external (provider deactivation, e-mails) runs inside it. The `reservation.paid` plugin event the booking emits is dispatched after the call returns (the bus defers it),
    so it follows the commit; a booking rolled back may still have announced its event once, and the retry announces it again — a listener reads the stay, not the event, to act.
    Test: `payment-link-paid-atomic.unit.test.js`.

---

## 4. Architecture

> **Fat backend, thin frontend.** Every deadline, label and refusal is computed by the server. The
> client prints `link.label` and offers the `resend` action it already receives; it does no date math
> (no countdown).

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/shared/` | `server/src/shared/paymentLinks.js` | C | `PAYMENT_LINK_VALIDITY_HOURS = 36`, `PAYMENT_LINK_MIN_REMAINING_HOURS = 24`, `LAST_LOOK_DELAY_MINUTES = 60`, `DEACTIVATION_ALERT_AFTER_HOURS = 24`, reason names |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentLinkLifecycle.js` | C | `retireLapsedAndWithdrawn(database, { now })` (rule 16: SQL selection + transitions), `withdrawLinksOverlapping` (rules 10, 32), `validityOf(link, now)` (rule 8), `listLastLookDue` (rule 19), `lapsesAtArrival` (rule 51); pure, injected `now` |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentRequestService.js` | T | `expiresAt` at mint (rule 6); reuse only with ≥ 24 h left (rule 8) and never a link rule 9 lapses (rule 51); `DATES_UNAVAILABLE` on an unpaid row whose nights are taken (rule 11) |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/stayMoney.js` | C | `carriesMoneySql(database, alias)` / `carriesMoney(database, rowId)` (rule 31, moved out of `server/src/domains/reservations/utils/supersededDuplicates.js`) and `holdsDates(database, row)` (rule 37) |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/datesTaken.js` | C | `heldOverlaps` (the stays holding a night of a range), `takenByOf`, `datesTakenRefusal` (rule 11), `datesTakenMarker` (rule 48), `stayRefs` (ConflictList rows, rule 46), `withdrawForStay` (rule 32's entry point, deactivation after the commit) |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/stayPaymentRecorder.js` | T | A ticked bucket calls `withdrawForStay` (rule 32: first paid wins) |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/datesTakenNotice.js` | C | `buildDatesTakenNotice` → `runDueNotices` (the scheduled pass) and `notifyDatesTaken(stayId)`: guest notice, operator push, dashboard row, once per withdrawal and per stay, after the last look read the withdrawn link unpaid; only for the stay that took the nights, a direct stay, another client (rules 43, 44, 64); `datesTakenCard` / `acknowledgeDatesTaken` (rule 66) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/autoSendPolicy.js` | T | `AUTO_SEND_EXCEPTIONS = ['dates_unavailable_notice']`, documented; the policy itself unchanged (rule 44) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js`, `server/src/domains/emails/models/defaultEmailTemplatesSeed.js` | T | Template `dates_unavailable_notice` FR / EN (rule 45) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/notificationService.js` (conflict) | T | `notifyBookingConflict` wording when the overlapped stay holds the dates (rule 39) |
| `server/src/domains/emails/models/` | `server/src/domains/emails/models/emailLogModel.js` | T | `listPending` never proposes a `deposit_reminder` on taken dates (rule 65); `history` returns `occurrenceKey`; `hasFailure` (the refusal's trace, rule 65) |
| `server/src/domains/payments/models/` | `server/src/domains/payments/models/paymentLinksModel.js` (PR6) | T | `setLastLook` also on a `dates-taken` link, `markUnpaidRead`, `markRetiredLinkPaid` clears the last look (rule 64) |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentLinkLifecycle.js` (PR6) | T | The withdrawal stores `takenByReservationId`; `listLastLookDue` lists `dates-taken` links (rule 64) |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/reservationEmailSender.js` (PR6) | T | `onAccepted(logRow)` in the transaction of the `sent` history row; `accepted: true` on a failure after SMTP acceptance (rule 64) |
| `server/src/plugins/online-payment/` | `server/src/plugins/online-payment/provider.js` (PR6) | T | `getPayment` → `pending` for a payment in flight (`hasPaymentInFlight`, rule 64); contract in `server/src/domains/payments/utils/paymentProviders.js` |
| `server/src/domains/settings/models/` | `server/src/domains/settings/models/pluginsModel.js` (PR6) | T | A `dates-taken` last look owed blocks the plugin's deactivation (rule 52) |
| `server/src/scheduledTasks.js` | `server/src/scheduledTasks.js` | T | `runDatesTakenNoticePass` every minute, first run 115 s after boot (rules 43, 64) |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailTemplatesController.js` | T | `sendModeLocked` / `sendModeLabel` on the exception, 409 `SEND_MODE_LOCKED` (rule 45) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailTimeline.js`, `server/src/domains/emails/utils/templateWhen.js` | T | The notice's name, moment and « Quand » (rule 45) |
| `server/src/domains/dashboard/utils/` | `server/src/domains/dashboard/utils/dashboardAttention.js`; `server/src/domains/dashboard/routes/dashboard.js` | T | The `dates-taken` subject and its summary (rule 66) |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentPollRunner.js` | T | `runLinkLifecycle` (rule 16), run at the start of `runPaymentPoll` and by the plugin job; `no-reservation` → orphan alert (rule 3); expired rows in the retry loop, deactivate-then-read (rule 18); last look (rule 19); stuck-deactivation alert (rule 20); `dates-taken` paid → booked in conflict (rule 33); a `dates-taken` link owes the last look after its deactivation, in flight → read again, unpaid → `markUnpaidRead` (rule 64) |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentLinkDeactivation.js` | T | `deactivateAbandonedLinks` keeps the row's status (`expired` stays `expired`) and stamps the outcome |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/notificationService.js` | T | `notifyPaidAfterCancel` orphan branch (rule 4), no fiche URL; `datesTaken` wording « déplacer ou rembourser » (rule 33); `notifyDeactivationStuck` (rule 20) |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/reservationLedger.js` | T | Labels of rule 24; no `resend` on `dates-taken` |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/supersededDuplicates.js` | T | Withdraws the links of a row it sets aside (rule 12); reads `stayMoney.carriesMoney` |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/templateTokens.js`, `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js` | T | Token `paymentLinkValidUntil` and the default FR / EN sentence (rule 36) |
| `server/src/domains/payments/utils/` | `server/src/shared/localDate.js` | T | `localHourMinute` for the ledger's « à {hh:mm} » (rule 24) |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentEffectDeps.js` | T | Carries `notifyDeactivationStuck` (rule 20) |
| `server/src/domains/payments/models/` | `server/src/domains/payments/models/paymentLinksModel.js` | T | `create` takes `createdAt`; `retireExpired` → reason + marker (rule 17) through `lapseIfOpen`; `cancelIfOpen` takes a reason; `listRemoteCancelPending` / `restoreRemoteCancelPending` include `expired`; `setLastLook` / `claimLastLook` (rule 19); `claimDeactivationAlert` (rule 20); `markPaid` (`open | expired`) clears the marker and `lastLookAt` (rule 23) |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js`, `server/src/domains/devis/models/devisModel.js`, `server/src/domains/devis/models/devisConversionModel.js`, `server/src/domains/calendar/models/propertyIcalModel.js` | T | Call `withdrawLinksOverlapping` in the write's transaction: create / `performUpdate` (manual, SAS, intakes), `convertToReservation`, iCal insert / re-date (rule 32) |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | « Rétablir » (`restore`) calls `withdrawLinksOverlapping`; every caller of rule 32 deactivates the returned links after the commit |
| `server/src/domains/settings/models/` | `server/src/domains/settings/models/pluginsModel.js` | T | Uninstall guard counts `expired` rows with the marker (rule 23); `countPendingLastLooks` (rule 52) |
| `server/src/domains/settings/controllers/` | `server/src/plugins/hostSupport/pluginsController.js` | T | `LINKS_LAST_LOOK_PENDING` refusal (rule 52) |
| `server/src/domains/payments/controllers/` | `server/src/domains/payments/controllers/public/publicPaymentController.js` | T | `status`: lapsed-link read and `expired` answer (rule 30); `pay` maps `LINK_ALREADY_PAID` / `PROVIDER_UNREACHABLE` to visitor keys (rule 54) |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailsController.js` (PR6) | T | `deposit_reminder` refused on taken dates in send and preview, `acknowledged-skip`, asks the notice (rules 35, 65); history `statusLabel` (rule 44) |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailsController.js` | T | Preview placeholder « (lien de paiement créé à l'envoi) » (rule 26), also for a link rule 9 lapses (rule 51); `deposit_reminder` and the request templates resolve their link at send (`SEND_TIME_LINKS`, rules 26, 35), refused on taken dates (rule 35); fills `paymentLinkValidUntil` (rule 36) |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentRequests.js` | C | `createPaymentRequests()`: `available()`, `ensureLink(reservationId, type)` for the emails controller (rules 26, 35), the counterpart of `server/src/domains/payments/utils/installmentRequests.js` |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/installmentRequests.js` | T | `resolve` returns `openLink { url, expiresAt }`; the controller decides whether the send would reuse it (rule 26) |
| `server/src/domains/payments/controllers/` | `server/src/domains/payments/controllers/paymentsController.js` | T | `ensurePaymentLinkFor(id, type)` beside `ensureInstallmentLinkFor`; `sendTemplate` hands `expiresAt` as `extraContext.dates.paymentLinkValidUntil` (rule 36) |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/reservationEmailSender.js`, `server/src/shared/dateFr.js` | T | `extraContext.dates` written in the guest's language by `formatMomentLong` (rule 36) |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentRequestDraft.js`, `server/src/domains/emails/utils/emailContextBuilder.js` | T | The no-link draft refuses a template printing the validity outside its condition; the token's default `''` (rule 36) |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/platformStayRefusal.js` | C | `platformStayRefusal(database, stayId)`: 409 `PLATFORM_RESERVATION` on a platform stay (`isDirectChannel`, the converted reservation included); read by both mints and by `emailsController.send` / preview (rule 57) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/templateTokens.js`, `server/src/domains/payments/utils/paymentRequestDraft.js`, `server/src/domains/emails/utils/emailContextBuilder.js` | T | Condition `hasPaymentLinkValidUntil`; `namesUsedOutside` takes several flags; default false (rule 59) |
| `server/src/domains/calendar/controllers/` | `server/src/domains/calendar/controllers/establishmentClosuresController.js` | T | `RESERVATION_OVERLAP` reworded + `reservations[]`; new `OPEN_PAYMENT_REQUEST` + `requests[]`; `conflicts` handler (rules 40-41); built by `buildController({ database, model })` so a test drives it on the baseline schema |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/closureConflicts.js` | C | `closureConflicts(model, range)` shapes the three lists (labels, `detail`, `url`) and holds the two refusal messages (rules 40, 41, 49) |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/withdrawnPayments.js` | C | `unsettledWithdrawnRefusal(database, stayId)` and `settleWithdrawnPayment(linkId, deps)` (rule 56); read by both mints and `emailsController.send` |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/closedStayDates.js` | C | `closedDatesRefusal(database, stayId)`: 409 `CLOSED_DATES` when a closure covers a night of the stay; read by both mints of `paymentRequestService` and by `emailsController.send` (rule 55) |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentLinkWithdrawal.js` | C | `withdrawPaymentLink(linkId, deps)`: the refusals of rule 42, `retireOpenLink(…, { reason: 'operator' })`, a payment found on the way booked at once |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentLinkDeactivation.js`, `server/src/domains/payments/models/paymentLinksModel.js` | T | `retireOpenLink` with `operator` ends the link now (`cancelIfOpen(…, { endsAt })`) (rule 42) |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/reservationLedger.js` | T | `detail.link.withdraw` on an open link of a stay that is not read-only; « Lien retiré le {jour} » (rule 42) |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/reservationLedger.js` | T | Row `withdrawnPayments` for the payments to settle no other row shows; beside a plan a bucket payment is refunded only, with its `note` (rule 63) |
| `server/src/domains/payments/controllers/` | `server/src/domains/payments/controllers/installmentsController.js` | T | `planBlocker`: `createOrResize` and `eligibilityOf` refuse a plan while a bucket link is not known dead or a payment waits; bucket links retired before the plan, stay read again after the provider (rule 63) |
| `server/src/domains/payments/models/` | `server/src/domains/payments/models/paymentLinksModel.js` | T | `liveLinkReasonForStay(id, types, { openToo })` (rule 63) |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentRequestService.js` | T | `withStayLinkLock(database, id, work)`: the stay's mint lock, taken by a plan's creation or resize (rule 63) |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/withdrawnPayments.js` | T | `stay` refused 409 `INSTALLMENT_PLAN_IN_PLACE` for a bucket link beside a plan (rule 63) |
| `server/src/domains/calendar/models/` | `server/src/domains/calendar/models/establishmentClosuresModel.js` | T | `findReservationOverlaps` (all, not the first), `findOpenPaymentRequests(propertyId, start, end)`, `findDevisWithoutLink` (rule 49) |
| `server/src/domains/devis/models/` | `server/src/domains/devis/models/devisModel.js` (create / update) | T | 409 `DATES_HELD` on held dates (rule 46); `datesTaken` marker in the devis payloads (rule 48) |
| `server/src/domains/devis/controllers/` | `server/src/domains/devis/controllers/devisController.js` | T | Relays `DATES_HELD` with `stays[]` |
| `server/src/domains/calendar/routes/` | `server/src/domains/calendar/routes/establishmentClosures.js`, `server/src/domains/payments/routes/payments.js`, `server/src/domains/dashboard/routes/dashboard.js` | T | `GET /establishment-closures/conflicts`, `POST /payments/links/:id/withdraw`, `GET/POST /dashboard/dates-taken` |
| `server/src/domains/payments/controllers/` | `server/src/domains/payments/controllers/paymentsController.js` | T | `withdrawLink` (rule 42) |
| `server/src/domains/dashboard/controllers/` | `server/src/domains/dashboard/controllers/dashboardController.js` | T | Dates-taken card list / acknowledge (rule 43); `remindPaymentDeadline` passes a service refusal through with its status and code (rule 50) |
| `server/src/domains/calendar/models/` | `server/src/domains/calendar/models/icalDateDriftModel.js` | T | `listPending` rows carry `heldDates` (rule 39); `approve` calls `withdrawForStay` (rule 32) |
| `server/src/plugins/online-payment/` | `server/src/plugins/online-payment/index.js`, `server/src/plugins/online-payment/paymentJobs.js` (C) | T | Job `payment-link-lifecycle` every 15 min (first run 15 min after boot), `inProgress` shared with `payment-poll` (rules 16, 22); `paymentJobs.createPaymentJobs` builds both jobs; plugin 1.5.0, `sdk ^2.18.0` |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/version.js`, `server/src/plugins/sdk/coreModules.json`, `server/src/plugins/sdk/coreModuleHistory.json` | T | SDK 2.18.0: `paymentPollRunner.runLinkLifecycle` (specs/plugins/plugins-phase-1-sdk.md rule 35) |
| `server/src/middleware/` | — | — | (none) |
| `server/src/database.js` | `server/src/database.js` | T | Table `dates_taken_notices` (rule 43); migrations `orphan_payment_links_withdrawn_v1` (rule 5), `payment_link_validity_backfill_v1` (rule 34), the default-template sentence on untouched templates (rule 36) |
| `server/src/tests/` | see §7 | C | One file per subject |

No new dependency.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/components/` | `client/src/components/reservation/FinanceSection.jsx` | T | Prints `d.link.label`, `d.link.resend` and the new server-shaped `d.link.withdraw` action « Retirer le lien » with its confirmation (rule 42) |
| `client/src/pages/` | `client/src/pages/EstablishmentClosuresPage.jsx` | T | Live `conflicts` check when logement + dates are set; warning list with « Ouvrir » links in the `FormDialog`; renders the 409 lists (rules 40-41) |
| `client/src/components/` | `client/src/components/DatesTakenAlert.jsx`, `client/src/components/attentionSubjects.js` | C / T | « Dates prises » card (rules 43, 66), built like `RepairedReservationNumbersAlert` on `AttentionCard`; `client/src/pages/Dashboard.jsx` unchanged (the home draws its subjects) |
| `client/src/pages/` | `client/src/pages/EmailTemplatesPage.jsx` | T | The exception's mode as a badge and a read-only line, no mode menu item (rule 45) |
| `client/src/pages/` | `client/src/pages/EmailHistoryPage.jsx` | T | Prints the server's `statusLabel` (rule 44) |
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx`, `client/src/pages/DevisPage.jsx` | T | « Dates prises » chip (rule 48); `DATES_HELD` refusal with its `ConflictList` (rule 46) |
| `client/src/components/` | `client/src/components/DatesTakenBadge.jsx` | C | Generic « Dates prises » badge from the server's marker, linking the stay that took the dates (rule 48) |
| `client/src/components/` | `client/src/components/DialogProvider.jsx`, `client/src/components/ConfirmDialog.jsx` | T | Optional `details` node under the message (a `ConflictList`) for `alert` and `confirm` (rules 39, 46) |
| `client/src/components/` | `client/src/components/IcalDateDriftAlert.jsx` | T | « Sur des dates réservées par un autre séjour » and the confirmation before approving onto held nights (rule 39) |
| `client/src/components/` | `client/src/components/ConflictList.jsx` | C | Generic « label · detail · Ouvrir » list for a refusal or warning that names records; used by the closure dialog now, reusable by any 409 that names stays |
| `services/` / `client/src/services/calendarApi.js`, `client/src/services/dashboardApi.js`, `client/src/services/paymentsApi.js` | `client/src/services/calendarApi.js`, `client/src/services/dashboardApi.js`, `client/src/services/paymentsApi.js` | T | `getClosureConflicts`, `withdrawPaymentLink`, `getDatesTakenAlerts`, `acknowledgeDatesTaken` |
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | The 409 `DATES_UNAVAILABLE` message reaches the existing error dialog; on 409 `LINK_ALREADY_PAID` the resend, solde and devis senders re-read the fiche / the devis (rule 50) |
| `client/src/components/` | `client/src/components/reservation/InstallmentPlanCard.jsx` | T | « Envoyer la demande » refused `LINK_ALREADY_PAID` → `onMoneyChanged` (rule 50) |
| `client/src/components/` | `client/src/components/EmailManualSendDialog.jsx` | T | The preview's `refusal`: info alert, « Envoyer » disabled (rule 60) |
| `client/src/components/` | `client/src/components/PaymentDeadlinesAlert.jsx` | T | « Relancer » re-reads the rows after a sent request or a `LINK_ALREADY_PAID` refusal; the draft dialog gets `onMoneyChanged` (rule 50, audit R9-C1) |
| `client/src/constants/` | `client/src/constants/paymentLinks.js` | C | `LINK_ALREADY_PAID`, `isLinkAlreadyPaid` (rule 50) |
| `client/src/components/` | `client/src/components/EmailManualSendDialog.jsx` | T | Optional `onMoneyChanged`, called on `LINK_ALREADY_PAID` (rule 50); the fiche passes `reloadReservationFinance` |
| `services/` | `client/src/services/paymentsApi.js` | T | A refused write that moved a stay dispatches its versions (rule 50, reservation-fiche-concurrency rule 12) |
| others | — | — | (none) |

**WordPress plugin** (`integrations/wordpress/guestflow-booking`): `integrations/wordpress/guestflow-booking/blocks/booking/view.js` handles
`status: 'expired'`; i18n keys `paymentExpired` (FR / EN, `.po` and `.mo`); plugin 1.19.0 (header,
`GF_BOOKING_VERSION`, readme stable tag and changelog).

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `FinanceSection` ledger rows, `FormDialog`, `ConfirmDialog` / `useAppDialogs`, `ErrorAlert`, `PageActionBar`, the dashboard alert-card pattern | |
| **Created (new generic)** | `ConflictList`, `DatesTakenBadge` | A refusal that names records with a link to each is not closure-specific (reservation delete refusals, iCal conflicts could use it) |
| **Specific (kept feature-local)** | — | |

### 4.3 API contract

| Method | Endpoint | Change |
|---|---|---|
| GET | `/api/payments/reservations/:id/payment-links` | Rows carry `expiresAt` (already a column), the new `cancelReason` values, `remoteCancelPending` now also on `expired` rows. Additive. |
| POST | `/api/payments/reservations/:id/payment-links`, `/payment-emails` | New refusal 409 `{ error: 'DATES_UNAVAILABLE', message }` on an unpaid devis or reservation whose nights are taken; a reused link always has ≥ 24 h left. |
| GET | ledger payload (fiche) | `link.label` wording (rule 24). |
| POST | `/api/emails/send` (`deposit_reminder`, `deposit_request`, `balance_request`, `full_request`, `installment_request`) | Resolves the link at send (reuse with ≥ 24 h, else mint) and fills the posted preview with it; a mint refusal answers the service's `{ error, message }` and nothing is sent; 409 `PAYMENT_LINK_MISSING`, `PAYMENT_LINK_PLACEHOLDER`, `NO_PAYMENT_PROVIDER` (requests only) (rule 26); new refusal 409 `DATES_UNAVAILABLE` (rule 35). |
| GET | `/api/emails/preview` | Gains `refusal: { error, message } \| null`: the answer the send would give on a platform stay, closed nights or a payment to settle (rules 55-57, 60). |
| GET | `/api/emails/preview` | `paymentLink` / `paymentLinkValidUntil` print « (lien de paiement créé à l'envoi) » / « (36 h après l'envoi) » when only the send will create the link (rule 26). |
| GET | `/public/v1/booking-requests/:id/status` | New `status: 'expired'` (additive). |
| POST | `/public/v1/booking-requests/:id/pay` | Unchanged contract; `LINK_ALREADY_PAID` answers 409 `ALREADY_CONFIRMED` and `PROVIDER_UNREACHABLE` 502, both worded in the visitor's language (rule 54). |
| POST | `/api/plugins/online-payment/deactivate`, `/uninstall` | New 409 `PLUGIN_BLOCKED` code `LINKS_LAST_LOOK_PENDING` (rule 52). |
| POST / PUT | `/api/establishment-closures` | 409 `RESERVATION_OVERLAP` `{ error, code, reservations[] }` (reworded); new 409 `OPEN_PAYMENT_REQUEST` `{ error, code, requests[] }`. |
| GET | `/api/establishment-closures/conflicts?propertyId&startDate&endDate` | `{ reservations[], requests[], devis[] }`, read-only; `devis[]` only warns (rule 49); every row carries `label`, `detail`, `url`; 400 `INVALID_RANGE` / `INVALID_PROPERTY`. |
| POST | `/api/payments/links/:id/settle` | `{ outcome: 'stay' \| 'refunded' }` → `{ link }`; 409 `NOTHING_TO_SETTLE`, 400 `INVALID_OUTCOME`, 404 (rule 56). Mints and request sends answer 409 `UNSETTLED_WITHDRAWN_PAYMENT` while such a payment waits. |
| POST | `/api/payments/links/:id/withdraw` | `{ link }`; 409 `LINK_ALREADY_PAID` (the payment is booked), 409 `STAY_READ_ONLY`; 404 `LINK_NOT_FOUND`; 502 when the provider cannot be read. |
| POST / PUT | `/api/devis` (operator create / update) | New 409 `DATES_HELD` `{ error, code, stays[] }` (rule 46); devis payloads gain `datesTaken` (rule 48). |
| GET / POST | `/api/dashboard/dates-taken`, `/api/dashboard/dates-taken/:id/acknowledge` | Card rows / « Vu » (rule 66). |
| PUT | `/api/email-templates/:id` | 409 `SEND_MODE_LOCKED` on the exception (rule 45); list rows gain `sendModeLocked`, `sendModeLabel` there. |
| GET | `/api/emails/history` | Rows gain `occurrenceKey` and, for the notice, `statusLabel` (rule 44). |
| POST / GET | `/api/emails/send`, `/api/emails/preview` (`deposit_reminder`) | 409 / `refusal` `DATES_UNAVAILABLE` « … relance non envoyée. » on taken dates (rules 35, 65). |

---

## 5. Data model

- `payment_links.expiresAt` (exists): written by GuestFlow at mint, `createdAt + 36 h`.
- `payment_links.cancelReason` (exists, free text): new values `orphan`, `superseded`, `dates-taken`,
  `validity`, `stay-started`.
- `payment_links.lastLookAt TEXT` (new, nullable): when the last look is due (rule 19).
- `payment_links.deactivationAlertedAt TEXT` (new, nullable): rule 20's one-shot alert.
- Migration `orphan_payment_links_withdrawn_v1` (rule 5).
- Migration `payment_link_validity_backfill_v1`: `expiresAt` of links already open at the upgrade = install + 36 h at the earliest (rule 34); every later boot gives the same to an open link with no known end (rule 53).
- Content migration of the untouched default templates (rule 36), then `payment_link_valid_until_sentence_v2`: the sentence in its rollback-safe block (rule 59).
- `cancelReason = 'dates-taken'` rows may later become `paid` (rule 33, via `markRetiredLinkPaid`).
- New table `dates_taken_notices` (`id`, `reservationId` UNIQUE, `takenByReservationId`, `emailLogId`, `noticeStatus` `sending | sent | not-sent`, `noticeReason`, `createdAt`, `acknowledgedAt`) (rule 43; `sending` added by the review of #912, a table created without it rebuilt once, rows and ids kept).
- `payment_links.withdrawnAt TEXT`, `noticeClosedReason TEXT` (new, nullable, re-review of #912): when a `dates-taken` link was withdrawn (the 24 h read limit) and why the notice never answers it (rule 64).
- `payment_links.takenByReservationId INTEGER`, `unpaidReadAt TEXT`, `noticeJudgedAt TEXT` (new, nullable, review of #912): the stay that took the nights at a `dates-taken` withdrawal, when the read after its deactivation found it unpaid, when the notice judged it (rule 64). Links withdrawn before keep them null and are never due.
- New default template `dates_unavailable_notice` FR / EN, seeded (rule 45).
- `dates_taken_notices` is created by PR5 (`database.js`, `schema.sql`) for rule 61's seed; PR6 sends from it.
- Migration `dates_taken_links_withdrawn_v1` (rule 61).
- Migration `dates_taken_notice_backlog_v1` (rule 64): `not-sent` / `upgrade` rows for the stays already withdrawn
  before this version; no other column, no table.

**Data impact:** no row is deleted; no paid row is touched (every `UPDATE` filters `status = 'open'`).
The 3 prod orphans move to `cancelled` / `orphan`. Every link open at upgrade lapses 36 h after the
install (rule 34) — operators re-send requests still wanted. A rollback to the previous
version reads the new reasons as « Lien retiré » / « Lien expiré » (unknown values fall to the
generic label) and the new columns are ignored (additive schema, self-update rule 31). The links that release
mints meanwhile carry Qonto's sentinel; the roll-forward's boot gives them their 36 h (rule 53). The template
text stays in the database too: since rule 59 its validity sentence is in a block that release drops whole
(self-update rule 53).

## 6. UI / UX

The interactive visual in the HTML summary shows the fiche's ledger row over time (created → valid →
expired → « Renvoyer la demande » → new link) and the devis conflict case (link withdrawn, new request
refused).

- **Fiche, ledger row (acompte / solde / échéance):** only the grey detail line under the row changes
  (rule 24). « Renvoyer la demande » appears on an expired link, as it already does on « Lien expiré ».
- **Devis and unpaid reservation:** « Demander le paiement » / « Renvoyer la demande » unchanged;
  refused with « Dates déjà prises par une autre réservation : aucun lien créé. » when rule 11 applies;
  the ledger row reads « Lien retiré · dates prises ».
- **E-mails:** request templates and the acompte reminder state « Ce lien est valable jusqu'au … »
  (rule 36); the acompte reminder on taken dates is refused « … relance non envoyée. » (rule 35).
- **Closures page (`EstablishmentClosuresPage`):** in the closure `FormDialog`, once logement and both
  dates are set, the server's `conflicts` answer shows under the dates: a red line « Réservation sur ces
  dates : fermeture impossible. » or an amber line « Demande de paiement en cours sur ces dates. », each
  followed by the `ConflictList` rows with « Ouvrir » (new tab on desktop, same tab on `xs`). Save
  answers with the same lists. Full-screen dialog on `xs`, rows stacked, « Ouvrir » ≥ 44 px.
- **Ledger « Retirer le lien »** next to the open link's detail (rule 42).
- **Closure dialog, devis without a link:** amber line « Devis en cours sur ces dates. » + « Ouvrir »; Save allowed (rule 49).
- **Devis on held dates:** save refused « Dates déjà réservées : devis non enregistré. » with the blocking stays (rule 46); a devis whose dates were taken shows a « Dates prises » chip (rule 48).
- **Dashboard « Dates prises » card** (rules 43, 66): the stay that took the dates is a link; the reason line only when not told; « envoi incertain » for an interrupted send.
- **Guest e-mail** `dates_unavailable_notice` (rule 45), « Envoyé automatiquement (dates prises) » in the
  e-mail history.
- **Admin e-mail / push:** rule 4 (orphan), rule 39 (over-booking on held dates), rule 43 (dates prises), rule 33 (paid on taken dates: déplacer ou rembourser), rule 20 (stuck deactivation).
- **WordPress return page:** rule 30.
- **Responsive:** the detail line wraps on `xs` (existing behaviour of the ledger row); the resend
  button keeps its 44 px target; the error dialog is the existing one (full-screen on `xs`). No layout
  change at `md` / `lg`.
- **PageActionBar:** unchanged.

## 7. Test plan

### Server unit tests (one file per subject)
- [x] `tests/payment-conflict-night-blocks.unit.test.js` (2) — rule 71: a stay leaving at 18:00 conflicts with a closure starting its departure day; at 10:00 it does not.
- [x] `tests/payment-link-paid-atomic.unit.test.js` (1) — rule 72: a booking that throws leaves the link `open`; the next call books it.
- [x] `tests/payment-link-orphan-alert.unit.test.js` — rules 3-4: live path (link `paid`) and retry path (link stays `cancelled` with its payment), `no-reservation`, nothing booked, no confirmation, alert with link id + amount and no URL.
- [x] `tests/payment-link-orphan-migration.unit.test.js` — rule 5: open orphans withdrawn once, paid / cancelled ones untouched, log lines, second boot does nothing.
- [x] `tests/payment-link-validity.unit.test.js` — rules 6-8, 17: `expiresAt` at mint, lapse at 36 h, reuse below 24 h left mints a new link, reuse above keeps it, a reused link paid meanwhile refuses.
- [x] `tests/payment-link-stay-started.unit.test.js` — rule 9: lapse at 00:00 Paris (DST days included), `complement` untouched, link minted on the arrival day exempt, converted-devis links included; rule 51: no reuse at 00:05 on the arrival day nor after a re-date to today, a same-day link still reused, the installment variant (13).
- [x] `tests/payment-link-dates-taken.unit.test.js` (18) — rules 10-11, 16 (the pass's order, m2), 25, 31-32: overlap by iCal import (Adrien's case a), by the conversion of another devis (case b), by manual creation, re-date, logement change, « Rétablir »; the row itself and its own converted stay never count; a row with an acompte paid keeps its links; two unpaid reservations both withdrawn; mint refused 409.
- [x] `tests/payment-link-dates-taken-paid.unit.test.js` (4) — rule 33: paid in flight on a devis (converted with `bookingConflictAt`, no confirmation, alert) and on a reservation (bucket recorded, conflict, alert).
- [x] `tests/payment-link-validity-backfill.unit.test.js` — rule 34: grace from the install, idempotent, logged; rule 53: an open link with no known end written after the marker gets 36 h at the next boot, a known end never moves (7).
- [x] `tests/deposit-reminder-mints-link.unit.test.js` — rules 27, 35: fresh link at send, reuse with ≥ 24 h, a fresh one below, English wording, mint refusal sends nothing, no provider → no link, declared-unready re-offers only, the solde reminder never gets a link, still Manual (9). The refusal on taken dates joins it with rule 11 (PR5/PR6).
- [x] `tests/payment-link-valid-until-token.unit.test.js` — rule 36: FR / EN wording in Paris time (DST), empty without a link, catalogue entry, sentence in every default, both request paths hand `expiresAt`, content migration on every shipped version (an older default keeps the rest of its text), never on an edited side, idempotent, no-link draft (15).
- [x] The moved `carriesMoney` is asserted in `payment-link-superseded` (a copy paid in cash is flagged, never set aside) rather than appended to `calendar-parity-superseded` (CLAUDE.md §9, one file per subject); that suite passes unchanged.
- [x] `tests/stay-holds-dates.unit.test.js` (6) — rule 37: acompte paid holds, solde open still holds, platform holds, unpaid direct and devis do not, cancelled frees; two unpaid devis both keep their links, first paid withdraws the other's (Q11).
- [x] `tests/ical-overbooking-held-dates.unit.test.js` (4) — rules 38-39: import on held dates recorded + conflict + held-dates wording; drift approval warning.
- [x] `tests/closure-open-payment-request.unit.test.js` (11) — rules 40-41: refusal order, codes, `reservations[]` / `requests[]` shapes, establishment-wide closure, `conflicts` endpoint, a blocking stay listed once, `findReservationOverlap` kept.
- [x] `tests/payment-link-withdraw.unit.test.js` (21) — rule 42: withdrawn + deactivated, refused when paid (payment booked), marker on provider failure, without a provider or with a disconnected one, read-only stays refused, the ledger's action and label.
- [x] `tests/devis-held-dates.unit.test.js` (8) — rule 46 (n1: no marker on a devis no longer open or a stay over): create / re-date onto held dates refused with `stays[]`; onto an unpaid row allowed; other edits of a devis already on held dates allowed; `datesTaken` marker (rule 48).
- [x] `tests/closure-devis-without-link.unit.test.js` (4) — rule 49: warning listed, save accepted.
- [x] `tests/devis-from-reservation-held-dates.unit.test.js` (9) — rule 46 (R11-2, review of #915), rule 55: « Transformer en devis » refused on a source holding its own nights (direct with money, platform) with its own sentence and `stays: []`, beside another holder (listed alone), by another stay alone, under a closure (first); an unpaid stay on free nights converts; the controller passes the refusal through; `convertToDevisLockedReason` (paid, closed, free, another holder) and on `GET /api/reservations/:id`.
- [x] `tests/public-payment-pay-nights-lost-visitor.unit.test.js` (4) — rule 54 (R11 L-1): nights lost during the provider round trip answer 409 `DATES_UNAVAILABLE` in the visitor's language, the link stored withdrawn.
- [x] `tests/dates-unavailable-notice-rollback.unit.test.js` (7) — rule 45 (R11 N1): seeded on `datesTaken`, the migration moves a row on `start` once, the rollback floor's queue never offers it, its « Quand ».
- [x] `tests/event-templates-rollback-anchor.unit.test.js` (4) — rule 45 (R11 N1, generic guard; self-update rule 43): every template new to the rollback floor is driven through the floor's queue (`tests/rollbackFloorQueue.js`), none anchored on a column a retained release would read for every stay.
- [x] `tests/payment-link-operator-owed-read.unit.test.js` (4) — rule 42 (L6): an operator-withdrawn link owing its read is read before a new mint: paid before → booked, request refused; unpaid → minted; (R2) a concurrent pass that booked it, or paid the échéance, while the mint waited → 409, nothing created.
- [x] `tests/payment-link-unsettled-withdrawn.unit.test.js` (17) — rule 56: requests of every bucket, the échéance and the e-mail refused before any mint; « remboursé » and « enregistrer sur le séjour » settle it (stubbed and real booking); only such a payment settles, once; the ledger label and actions; (O1) an open link not reused; (O2) read-only stays refund only; (O3) amounts and the devis / unavailable-nights messages; (M1) the shared decision, and a fiche on taken nights through the settle and the poll paths; (O4) a devis converted into a cancelled stay refunds only. `public-payment-pay-visitor-refusals` (+2): the visitor's FR / EN sentence (G1).
- [x] `tests/installments-unsettled-withdrawn-payment.unit.test.js` (26) — rule 63: creation and resize refused 409 with the card's reason (a payment to settle; a deactivation owed; a last look owed, its own code and wording; an open link whose deactivation fails, no plan written), made once settled or deactivated; the refusal before any provider read or withdrawal; a payment found during the read refuses (m1); dates and amounts still editable; the row of its own (with a plan, an acompte « Sans objet », a complement behind a newer link, an échéance link), refund only and the note for bucket payments beside a plan, none on a read-only stay; « stay » of an acompte / solde / séjour payment beside a plan refused through the real late booking (nothing booked, the refund works); an échéance paid after its withdrawal recorded on that échéance; no note once an échéance is paid; the real `deactivateAbandonedLinks` (provider works → plan made; no provider → 409, links withdrawn with their marker); the stay's link lock both ways (a link being minted is retired by the plan; a link asked meanwhile finds nothing to bill).
- [x] `tests/payment-link-closed-dates.unit.test.js` (9) — rule 55: mint and installment refused before any provider call, an open link not handed out, one night or an establishment-wide closure enough, another logement or the departure day free, request and reminder e-mails refused before any mint, a mail without a link still leaves.
- [x] `tests/dates-taken-notice-withdrawal.unit.test.js` (16) — rules 43, 44, 64 (review of #912): the taker recorded; freed then re-taken by an unrelated stay, before or after the first judgement; a later link lapsed by validity; a re-dated devis; « Convertir » after the notice; no notice before the read after the deactivation, nor with a payment in flight; paid at the last look; a deactivation found done without a read; a platform stay; the same client; `sending` → `sent` with its history row, an unrecorded acceptance « envoi incertain » never resent; without the exception key nothing leaves; a judged withdrawal no candidate; the iCal happy path once; the Qonto in-flight statuses.
- [x] `tests/dates-taken-read-limits.unit.test.js` (7) — rules 52, 64 (re-review of #912): a payment in flight 24 h after the withdrawal stops the reads, closes the link, alerts once and frees the uninstall; a stay with such a link never told; the guard's wording; Kilo (a link withdrawn during its mint never holds the real notice, its payment still read); the mint closes its own link; a link without a recorded taker closed once; a history write failing after acceptance keeps the `failed` trace for other templates.
- [x] `tests/plugins-phase-0.unit.test.js` (+1) — rule 52: a `dates-taken` last look blocks the uninstall, an `operator` one does not count (n6); the wording « retiré ou expiré ».
- [x] `tests/dates-taken-notice.unit.test.js` (10) — rules 43, 44, 47, 64: sent after the withdrawal once the provider read the link unpaid after its deactivation (iCal over a devis), nothing before; two links, one notice after both reads; a link paid (rule 33) or a payment kept on the cancelled row → no notice; not for a lapse, a started stay or « Retirer le lien »; the upgrade rows never mailed; re-checks (begun, paid, freed); every fail-closed case with the push's reason, told once; English; racing passes send once.
- [x] `tests/dates-taken-notice-reminder.unit.test.js` (5) — rules 35, 43, 65: the reminder never proposed on taken dates (still on free ones), refused before any mint, one `failed` trace, the notice once; the preview's refusal; a stay without a link claims nothing; once the nights are free the reminder is proposed again (m2).
- [x] `tests/dates-taken-notice-template.unit.test.js` (6) — rules 44, 45: `AUTO_SEND_EXCEPTIONS` one key, read by its sender alone (source scan); the policy refuses it and every manual template; seeded FR / EN, Manual, event-triggered, no link nor amount; the spec's texts; editor lock (409 `SEND_MODE_LOCKED`, text editable); the history label.
- [x] `tests/dates-taken-dashboard.unit.test.js` (5) — rules 43, 61, 66: the card's rows and words (`takenBy.label`, the reason alone), the upgrade reason, « envoi incertain », an unknown taker, « Vu », over / cancelled stays left out, 404 / 400; the home's summary.
- [x] `tests/dates-taken-notice-backlog.unit.test.js` (2) — rule 64: a withdrawal before this version seeded once, never mailed, an existing row kept; the table rebuilt once with `sending`.
- [x] `tests/payment-link-superseded.unit.test.js` (4) — rule 12; rule 31 in `supersededDuplicates`.
- [x] `tests/devis-closed-dates.unit.test.js` (9) — rule 55 (audit R10-1): create and move onto closed nights refused with the closure, an establishment-wide closure, the departure day free, the website source, a notes edit on closed nights saved, the controller's body, a paid devis link on closed nights converted without confirmation and alerted, open nights still confirmed, the alert wording.
- [x] `tests/dates-taken-boot-models.unit.test.js` (1) — rules 12, 61 (review of #907, B1): booted in a child process on a file holding links on taken nights and a set-aside copy, every model still works, no circular-dependency warning.
- [x] `tests/dates-taken-withdrawal-never-breaks.unit.test.js` (4) — rules 32, 16 (M1): a failing withdrawal keeps the iCal booking and its mapping, a creation still answers, the pass withdraws later; (N1) an error that aborted the caller's transaction propagates and nothing of the caller is written.
- [x] `tests/payment-link-mint-nights-taken-meanwhile.unit.test.js` (4) — rules 11, 55 (m1): nights taken or closed during the provider call refuse the mint, the fresh link withdrawn and deactivated (marker on failure), the échéance too, nothing changed → stored open.
- [x] `tests/dates-taken-upgrade-migration.unit.test.js` (2) — rule 61: withdrawn once, one `not-sent` / `upgrade` row per stay, money and free nights untouched, no guest name in the log, a second boot does nothing, an existing row never replaced.
- [x] `tests/payment-link-deadline-race.unit.test.js` — rules 14, 15, 18, 19, 21, 22: paid before deactivation (webhook), paid found after deactivation, paid found at the last look, webhook replay, two concurrent runs.
- [x] `tests/payment-link-deactivation-stuck.unit.test.js` — rules 18, 20, 21: marker kept, one alert after 24 h, rate limit stops the job.
- [x] `tests/payment-link-lifecycle-ledger.unit.test.js` — rule 24 labels and `resend`.
- [x] `tests/payment-link-lifecycle-pass.unit.test.js` — rules 1, 2, 13, 16, 22: withdrawn first, one transaction, only `open` rows move, the poll opens with the pass.
- [x] `plugins/online-payment/tests/payment-link-lifecycle-job.unit.test.js` — rules 16, 22, 23: 15-min job, shared in-progress flag, nothing while Qonto is not connected; SDK 2.18 contract.
- [x] `tests/public-payment-status-expired.unit.test.js` — rule 30: `expired` answer, paid lapsed link booked → `confirmed`, once per 5 min, no read past 24 h unless a last look is pending, stay-started lapse, an open link or a withdrawn latest link stays `pending`, a pending last look or owed deactivation answers `pending` (11). Rule 28 is cited by the token suite (the e-mail states the end).
- [x] `tests/payment-link-request-preview.unit.test.js` — rule 26: reusable link shown with its end, placeholder below 24 h / no known end / no link, the reminder's link branch, installment requests, no provider → no placeholder, a request sent from the dialog mints; rule 51: the placeholder on the arrival day (9).
- [x] `tests/public-payment-pay-after-expiry.unit.test.js` — rule 29: « Payer » after the lapse mints a fresh 36 h link, the lapsed one stays lapsed, a second click reuses the fresh one (2).
- [x] `tests/payment-link-dialog-send.unit.test.js` — rule 26 (review of #897): preview → send with the preview as `overrides` for the five link templates, FR and EN, carries the minted link and its end; a stale preview's lapsed URL and end never leave; a text without a link refused before the mint; a placeholder left refuses the send; an operator edit survives (14).
- [x] `tests/payment-link-send-refusals.unit.test.js` — rule 26: the three requests refused without a link, a declared-unready provider's reusable link still sent, the reminder not refused, no address / invalid address / no SMTP refused before any mint (8).
- [x] `tests/payment-link-concurrent-types.unit.test.js` — rule 8: an acompte and a full request at the same moment end with one open link, with or without an older full link to retire (20 h and 30 h left), across 60 interleavings each (4).
- [x] `tests/wordpress-payment-expired.unit.test.js` — rule 30: the key, the `.po` / `.mo` English string, plugin 1.19.0 everywhere (3).
- [x] Amended `direct-installments-emails` (the preview's placeholder before the mint), `emails-controller` and `plugin-removal-fixes` (a re-offered link has 24 h left).
- [x] Amend `payment-poll-fair-use.unit.test.js` (retireExpired now sets the marker) and `plugins-phase-0` uninstall guard (rule 23); `plugins-phase-0` pending last look (rule 52).
- [x] `tests/public-payment-pay-visitor-refusals.unit.test.js` — rule 54: provider unreachable and a link paid meanwhile, in English and French (4).
- [x] `tests/payment-link-platform-stay.unit.test.js` (15) — rule 57: no acompte, solde or séjour link on a Booking, Gîtes de France or Airbnb stay, an open link not handed out, a devis converted into a platform stay, the échéance, a direct / empty / own-channel platform still minted, `/payment-emails` refused, the four link templates of the dialog refused before any mint (provider or not), the preview without placeholder or stored link, the arrival reminder still sent.
- [x] `tests/payment-link-preview-refusal.unit.test.js` (4) — rule 60: the preview carries the platform, closed-nights and unsettled-payment refusals with no placeholder; none on a payable stay or a template without a link.
- [x] `tests/dashboard-remind-refusal-passthrough.unit.test.js` (3) — rule 50 (R9-C1): `LINK_ALREADY_PAID` and `ALREADY_PAID` keep their 409, an unknown failure stays 502.
- [x] `tests/payment-link-last-look-reclick.unit.test.js` (6) — rule 58: paid → booked and refused (acompte and full), unpaid → minted with the look kept, unreadable → 502, a taken look not read again, the échéance.
- [x] `tests/payment-link-valid-until-rollback.unit.test.js` (10) — rule 59: a rollback render drops the sentence whole, the current render equals rule 36's text, v2 on v1 forms, older defaults, an edited side kept and logged, a side without the sentence or in the block form untouched, once and idempotent, v1 + v2 at one boot and a fresh install, the boot order, the no-provider draft. `payment-link-valid-until-token` amended (block form; +1: no known end, no sentence).

- [x] `tests/plan-beside-dates-taken-last-look.unit.test.js` (8) — rule 63, reading of 2026-11-01 (R11 N1 / M1): a `dates-taken` acompte / solde / séjour link owing its last look refuses the plan and its resize (also while the look re-arms on a payment in flight), the plan made once read unpaid; its payment found beside a plan by the last look or the retry is held, never booked (no bucket, no échéance, no confirmation, one alert, rule 56's refusal) and withdraws the overlapping devis link at once (review of #916, 3), a second read holds nothing twice; the ledger row refunds only, `stay` refused, the refund settles it; the plan deleted through the real `remove`, « Enregistrer » (confirm « lien retiré : dates prises ») books it as rule 33 does, with no alert on free nights (rule 33, review of #916, 2).
- [x] `tests/payment-link-mint-reads-dates-taken-look.unit.test.js` (14) — rule 58, readings of 2026-11-01 (R11-L1; review of #916, 1 and 5): an acompte, solde or séjour request reads the `dates-taken` link (of its own type, or a séjour link for an acompte) still owed its look — paid → booked without confirmation nor alert on free nights, and refused; in flight, or an answer without `pending` (rule 64) → `LINK_PAYMENT_IN_FLIGHT`; unpaid → minted, the look kept; unreadable → 502; a taken look not read again; its deactivation still owed → paid booked, unpaid deactivated then read again and minted, in flight refused, failed deactivation 502; a newer lapsed link never hides it.
- [x] `tests/dates-taken-read-fails-closed.unit.test.js` (7) — rule 64, reading of 2026-11-01 (R11-E1): no `pending` key or a non-boolean one → read again, no notice; still so 24 h after → closed `payment-in-flight`, one alert; `pending: false` still told; a lapsed link keeps one look; rule 63: a taken-dates payment held beside a real plan by the retry, then refunded, keeps the stay untold (red on the code before rule 63's hold); the beside-plan alert wording.
- [x] `tests/installment-paid-holds-nights.unit.test.js` (4) — rule 32, reading of 2026-11-01 (R11-1): an échéance ticked by transfer or paid by link withdraws the devis link on the stay's nights at once (taker recorded, deactivation owed); a replay withdraws nothing more; a plan with nothing paid holds nothing.
- [x] `paymentLinkLifecycleFixture.fakeProvider` answers `pending` as a boolean, as the contract now requires (rule 64).

### Client
- [x] `client/src/__tests__/wordpress-connector/wordpress-booking-view.payment-expired.test.js` — rule 30: the return page stops on `expired` with its message, after a `pending` too; `confirmed` still wins (3).
- [x] `client/src/pages/__tests__/ReservationPage.link-already-paid.test.jsx` — rule 50: resend, solde, devis and e-mail-dialog senders re-read on `LINK_ALREADY_PAID`, another refusal re-reads nothing (5).
- [x] `client/src/components/__tests__/EmailManualSendDialog.link-already-paid.test.jsx` — rule 50: the refusal stays on screen, `onMoneyChanged` once, not `onSent`; another refusal re-reads nothing (2).
- [x] `client/src/components/reservation/__tests__/InstallmentPlanCard.link-already-paid.test.jsx` — rule 50 (2).
- [x] `client/src/components/__tests__/EmailManualSendDialog.payment-refusal.test.jsx` — rule 60: the info alert and « Envoyer » disabled; nothing without a refusal (2).
- [x] `client/src/components/__tests__/PaymentDeadlinesAlert.link-already-paid.test.jsx` — rule 50 (R9-C1): « Relancer » refused as paid re-reads the rows, a sent request too, another refusal does not, the draft dialog's refusal re-reads (4).
- [x] `client/src/components/reservation/__tests__/FinanceSection.link-lifecycle.test.jsx` (11) — prints the new labels, offers « Renvoyer la demande » on expired, not on dates-taken; « Retirer le lien » asks for confirmation.
- [x] `client/src/components/reservation/__tests__/InstallmentPlanCard.plan-refused.test.jsx` (3) — rule 63: a creation or resize refused 409 shows the reason and re-reads the fiche; another failure re-reads nothing.
- [x] `client/src/components/reservation/__tests__/FinanceSection.withdrawn-payments-plan.test.jsx` (4) — rule 63: the row beside the échéances with both payments, « Enregistrer » on the échéance one only, the note; each action settles its own link; on a closed fiche the refunds are drawn outside the fieldset.
- [x] `client/src/pages/__tests__/EstablishmentClosuresPage.conflicts.test.jsx` (6) — warning list with links, 409 lists rendered, asked again on focus, same tab on a phone.
- [x] `client/src/components/__tests__/ConflictList.test.jsx` (5).
- [x] `client/src/components/__tests__/ConflictList.in-dialog.test.jsx` (3) — rules 39, 46 (R11-C2): « Ouvrir » in place closes a confirm with « no » or an alert and goes through the guard; a new tab leaves the dialog open.
- [x] `client/src/components/__tests__/DatesTakenBadge.guard.test.jsx` (3) — rule 48 (R11-C1): a blocking guard keeps the page, a free guard navigates, a modified click keeps the browser's handling.
- [x] `client/src/pages/__tests__/ReservationPage.dates-taken-guard.test.jsx` (2) — rule 48 (R11-C1): a dirty devis asks before the chip leaves; a clean one leaves.
- [x] `client/src/pages/__tests__/ReservationPage.dates-taken-refresh.test.jsx` (2) — rule 48 (R11-C3): a devis update and a reservation save that keep the fiche open show the fresh marker.
- [x] `client/src/pages/__tests__/EstablishmentClosuresPage.dirty-leave.test.jsx` (5) — rules 40, 41, 49 (review of #917): on a phone « Ouvrir » on a typed closure asks; stay, discard, save and leave, a refused save kept; an unchanged closure leaves at once.
- [x] `client/src/components/__tests__/DatesTakenBadge.test.jsx` (4) — rule 48; the 44 px hit area (m4).
- [x] `client/src/components/__tests__/IcalDateDriftAlert.held-dates.test.jsx` (3) — rule 39: the card line, the dialog's stays, « Annuler » and « Approuver quand même », a free drift at once.
- [x] `client/src/components/__tests__/DialogProvider.details.test.jsx` (1) — rule 46.
- [x] `client/src/pages/__tests__/ReservationPage.dates-held.test.jsx` (4) — rules 46, 48, 55; a devis on an unpaid reservation's nights reaches the server; `CLOSED_DATES` shows the closure.
- [x] `client/src/pages/__tests__/DevisPage.dates-taken.test.jsx` (2) — rule 48.
- [x] `client/src/components/__tests__/PageActionBar.overflow-reason.test.jsx` (2) — rule 46 (review of #915): the phone menu prints a disabled action's `label` with its reason beneath, once when they match.
- [x] `client/src/pages/__tests__/ReservationPage.convert-to-devis-refused.test.jsx` (6) — rules 46, 55 (R11-2, review of #915): « Devis non créé » with the other stays or the closure to open, the source's own reason with no link, the action disabled (focusable and inert since the review of #918) with `convertToDevisLockedReason` as tooltip before any confirm, other errors, the happy path.
- [x] `client/src/pages/__tests__/ReservationPage.convert-to-devis-dirty.test.jsx` (4) — rule 46 (R12-C1): a dirty fiche disables « Transformer en devis » with « Enregistrer d'abord les modifications. » (tooltip, focusable and inert, no confirm, no API call, the URL and the draft kept), undoing the change gives it back, the stay's own lock outranks it, and the phone menu prints the reason beneath the disabled item.
- [x] `client/src/pages/__tests__/EstablishmentClosuresPage.stale-conflicts.test.jsx` (2) — rule 62: a late answer after close/reopen, or after the range turned invalid, is dropped.
- [x] `client/src/components/__tests__/DatesTakenAlert.test.jsx` (5) — rules 43, 66: rows told / not told, « non prévenu » once, the taking stay as a link (plain text when unknown), « Ouvrir », « Vu », a refused « Vu » re-reads, nothing when empty or unreadable.
- [x] `client/src/pages/__tests__/EmailTemplatesPage.locked-mode.test.jsx` (2) — rule 45.
- [x] `client/src/pages/__tests__/EmailHistoryPage.dates-taken-label.test.jsx` (1) — rule 44.

### Manual verification (fake provider in dev, never the production Qonto)
- [ ] Mint a link, move the clock 36 h (injected `now` / env), run the job: row « Lien expiré le … », « Renvoyer la demande » mints a new link.
- [ ] Devis with a link, then an iCal import on its dates (fake feed): « Lien retiré · dates prises », « Demander le paiement » refused.
- [ ] Two devis on the same nights, pay the first (fake provider): the second's link is withdrawn.
- [ ] Send an acompte reminder 2 days after the request: the e-mail carries a new link and its end of validity.
- [x] A stay created on the nights of two devis holding links (shadow, PR6): guest notice in the outbox and the e-mail history, dashboard card (told / not told), « Vu ». The reminder falling due on taken dates is covered by `dates-taken-notice-reminder` (no unpaid reservation with a due reminder on the shadow copy).
- [ ] Closure over a devis with an open link: warning with « Ouvrir », « Retirer le lien », closure saved; mobile 390 px.
- [x] Copy of prod: boot logs the 3 orphans; fake provider records 3 `cancelLink`. _(review of #890, 2026-10-30: #13, #14, #16 withdrawn; nothing else changed by this migration)_
- [ ] Mobile (390 px): ledger row wraps, button ≥ 44 px.
- [ ] WordPress return page with `status: 'expired'`.
- [ ] Sandbox only, by Adrien: what Qonto shows on a deactivated link, and whether a payment in flight completes after `deactivate` (§9 Q8).
- [ ] `npm run test:e2e` (payment flows).

## 8. Out of scope

- Audit finding N1 (stay-owned link paid after a `performUpdate` re-price gets no alert): its own fix.
- A configurable validity per property or per type (one constant).
- Re-sending automatically a lapsed link (no e-mail leaves without the operator, `no-automatic-dunning`).
- Deleting orphan rows or adding a foreign key (plugins-phase-3a rule 27 stands).
- The 5 orphan links already **paid** (counted by the boot `[integrity]` line): unchanged.
- Translating or styling the provider's own inactive-link page.
- Reconciliation page changes (an unmatched credit already shows there).
- Cancelling a stay automatically on an over-booking (rule 39 alerts only).
- Any other automatic guest e-mail: rule 44's exception covers `dates_unavailable_notice` only.

## 9. Open questions

### Resolved

- **Q1 — 36 h from creation or from the last send?**
  - A (2026-10-30, Adrien): from the creation. When an e-mail is sent, the current link is reused only if
    at least 24 h remain; otherwise a new one is minted. → rules 6, 8.
- **Q2 — Links already open at the upgrade.**
  - A (2026-10-30): 36 h of grace from the install. → rule 34.
- **Q3 — « Séjour passé ».**
  - A (2026-10-30): 00:00 Paris on the arrival day; a link created that same day keeps its 36 h. → rule 9.
- **Q4 — Dates taken: devis only, or reservations too?**
  - A (2026-10-30, against the devis-only recommendation): every **unpaid** reservation or devis with an
    open link loses it as soon as another reservation overlaps its dates — iCal import over a direct
    devis, the first of two overlapping devis paid. → rules 10, 11, 31, 32.
- **Q5 — A `dates-taken` link found paid (payment in flight during the deactivation).**
  - A (2026-10-30): recorded on the fiche, which goes into date conflict; an alert asks the operator to
    move the stay or refund. → rule 33.
- **Q6 — The acompte reminder.**
  - A (2026-10-30): it mints a new link when it is sent, if the dates are still free. → rule 35.
- **Q7 — The end of validity in the e-mail.**
  - A (2026-10-30): yes, a `{{paymentLinkValidUntil}}` variable in the payment-request templates. → rule 36.

- **Q9 — « Unpaid » with only an acompte paid.**
  - A (2026-10-30): not unpaid; it keeps its solde link. Further: once an acompte is paid the dates are
    held, no new reservation can be taken on them even with the solde unpaid, and only cancelling the
    stay frees them; a platform booking arriving by iCal on them is an over-booking alert. → rules 31,
    37-39.
- **Q10 — Establishment closures.**
  - A (2026-10-30): a closure cannot be saved over a reservation; over an open payment request (devis or
    fiche with an open link) it warns with a link to each, and the request must be withdrawn by hand
    before the closure saves. → rules 40-42.
- **Q11 — Two unpaid rows on the same nights.**
  - A (2026-10-30): the first paid wins; both keep their links until then, and the first payment
    withdraws the other's. → rules 10, 11.
- **Q12 — Acompte reminder on taken dates.**
  - A (2026-10-30): refused; GuestFlow then e-mails the guest that the dates were booked, pushes the
    operators and raises a dashboard alert — an explicit exception to the no-unvalidated-guest-e-mail
    rule. → rules 35, 43-45.

- **Q13 — A devis written on held dates.**
  - A (2026-10-30): refused — creating a devis or moving it onto held dates. → rules 38, 46.
- **Q14 — When the guest is told.**
  - A (2026-10-30): as soon as the link is withdrawn because the dates were taken, once per stay; the
    refused reminder joins the same trigger. Not for expiry, a started stay or « Retirer le lien ». → rules 43, 47.
- **Q15 — The devis after the notice.**
  - A (2026-10-30): kept as it is, marked « Dates prises »; the operator decides. → rule 48.
- **Q16 — A closure over a devis without a link.**
  - A (2026-10-30): same warning line with « Ouvrir », save allowed (nothing to withdraw). → rule 49.

### Open

- **Q8 — Qonto behaviour to confirm in sandbox** (a check, not a decision; still open 2026-10-30): the
  page a guest sees on a deactivated link, and whether a 3-D Secure payment in flight completes after
  `deactivate`. Rules 14, 19 and 33 hold either way.

## 10. Implementation progress

Six sequential PRs into `inte/plugins` (plan validated 2026-10-30).

- [x] **PR1 — orphan links** (rules 3, 4, 5; rule 2 for the `orphan` reason).
  `constants/paymentLinks.js` (new: durations of rules 6, 8, 19, 20 and the reason names);
  `paymentPollRunner` — `no-reservation` on the live path and an up-front « stay row missing » check
  before every branch of `retryPendingCancellationsOnce` (settled, amount-changed, installment, plain
  cancelled, orphan), plus the stay vanishing during an amount-changed claim, all ending on
  `notifyPaidAfterCancel(link, { orphan: true, … })`; `notificationService` orphan e-mail / push with no
  URL; `migrations/orphanPaymentLinksMigration.js` called from `database.js`
  (`orphan_payment_links_withdrawn_v1`). Tests: `payment-link-orphan-alert` (14), `payment-link-orphan-migration` (4).
- [x] **PR2 — 36 h validity, lifecycle pass, deactivate-then-read** (rules 1, 6-9, 13, 14, 16-24, 34).
  `utils/paymentLinkLifecycle.js` (new: `validityEnd`, `validityOf`, `retireLapsedAndWithdrawn` — cancelled
  or missing stay, validity, arrival —, `listLastLookDue`); `paymentRequestService` stores
  `createdAt` / `expiresAt = createdAt + 36 h` and reuses only with ≥ 24 h left (the old link lapses for
  `validity`); `paymentPollRunner.runLinkLifecycle` (lifecycle pass, deactivate-then-read of expired
  rows, last look, stuck alert) at the start of `runPaymentPoll`; `paymentLinkDeactivation` keeps an
  expired row expired; `markPaid` clears the marker and `lastLookAt`; ledger labels of rule 24 (the
  `dates-taken`, `superseded` labels and the « no resend on dates taken » ready for PR5);
  `notifyDeactivationStuck`; columns `lastLookAt`, `deactivationAlertedAt`; migration
  `payment_link_validity_backfill_v1`; plugin job `payment-link-lifecycle` (online-payment 1.5.0, SDK
  2.18.0). The poll's open orphans are now withdrawn by the pass (rule 13) before they are read: the
  PR1 « poll » test reads its payment on the retry path. Tests: `payment-link-validity` (10),
  `payment-link-stay-started` (9), `payment-link-lifecycle-pass` (10), `payment-link-deadline-race` (10),
  `payment-link-deactivation-stuck` (6), `payment-link-validity-backfill` (6), `payment-link-lifecycle-ledger`
  (8), `payment-link-lifecycle-job` (6); review of #894: a refused deactivation still reads the payment,
  a lapse ends `expiresAt` now, the poll waits for a running lifecycle pass, uninstall refusal reworded
  (+5 tests: `payment-link-deadline-race` 13, `payment-link-validity` 11, `payment-link-lifecycle-job` 7);
  re-review: a lapsed link found paid on the mint path is booked at once, and a re-click reads the owed
  lapsed link first (`payment-link-validity` 14); amended `payment-poll-fair-use`, `plugins-phase-0`,
  `plugins-phase-1-sdk`, `payment-link-orphan-alert`, `payment-request-service`,
  `payment-links-converted-devis-double-payment`, `payment-links-model`.
- [x] **PR3 — validity in request e-mails, acompte reminder mints at send, public `expired` status**
  (rules 26-30, 35 mint part, 36). `emailsController` resolves the link of `deposit_reminder` and of the
  request templates at send (`SEND_TIME_LINKS`, `utils/paymentRequests.js` →
  `paymentsController.ensurePaymentLinkFor`) and previews « (lien de paiement créé à l'envoi) » when no
  open link has 24 h left; token `paymentLinkValidUntil` (`templateTokens`, `emailContextBuilder`,
  `dateFr.formatMomentLong`, `extraContext.dates` in `reservationEmailSender`, `expiresAt` through both
  request paths); the sentence in the five default templates FR / EN and migration
  `payment_link_valid_until_sentence_v1` on untouched sides (any shipped version, by SHA-256); `paymentRequestDraft` treats the token like
  the link; public `status` reads the latest lapsed link and answers `expired`; WordPress plugin 1.19.0
  (`paymentExpired`). Tests: `payment-link-valid-until-token` (15), `deposit-reminder-mints-link` (9),
  `payment-link-request-preview` (8), `public-payment-status-expired` (11), `public-payment-pay-after-expiry`
  (2), `wordpress-payment-expired` (3), `payment-link-dialog-send` (14), `payment-link-send-refusals` (8),
  `payment-link-concurrent-types` (4) — review of #897 (and one per-stay mint lock at the re-review): the dialog's rendered preview is filled at the
  send, placeholder guard, requests refused without a link, refusals before the mint, `pending` while a
  look is owed; client `wordpress-booking-view.payment-expired` (3); amended `direct-installments-emails`,
  `emails-controller`, `plugin-removal-fixes`, `emails-controller-sequence-ledger` (its payment e-mail is now
  the reminder: a request without a provider is refused).
- [x] **Audit round 8 fixes** (rules 50-54, `fix/audit-r8-links`). `ReservationPage` and `InstallmentPlanCard`
  re-read after `LINK_ALREADY_PAID` (50); `lapsesAtArrival` in the two mints and the preview (51);
  `LINKS_LAST_LOOK_PENDING` (52); the backfill repairs unknown ends at every boot (53); public `pay` maps our
  refusals to visitor keys (54). Tests: `payment-link-stay-started` (13), `payment-link-request-preview` (9),
  `plugins-phase-0` (+1), `payment-link-validity-backfill` (7), `public-payment-pay-visitor-refusals` (4); client
  `ReservationPage.link-already-paid` (5), `InstallmentPlanCard.link-already-paid` (2),
  `EmailManualSendDialog.link-already-paid` (2),
  `FinanceSection.deposit-held-by-link` (+1, specs/payments/disable-deposit-per-reservation.md rule 14),
  `api.refused-write-version` (2) and server `fiche-stay-versions-trail` (+2) for
  specs/reservations/reservation-fiche-concurrency.md rule 12. Shadow N=6 at 1280 / 390: the resend re-reads, the button
  goes, the next save answers 200; « Sans acompte » ticked under the lock unticks, then locks.
- [x] **PR4 — closures refused over open payment requests, « Retirer le lien »** (rules 40-42, 49).
  `establishmentClosuresModel` `findReservationOverlaps`, `findOpenPaymentRequests`, `findDevisWithoutLink`
  (`findReservationOverlap` kept for tariff-recipes; recipe closures out of scope, decision (b));
  `utils/closureConflicts.js` (new); `establishmentClosuresController` built by `buildController`, check order of
  rule 41, `GET /conflicts`; `utils/paymentLinkWithdrawal.js` (new) behind `POST /payments/links/:id/withdraw`
  (`paymentsController.withdrawLink`); `retireOpenLink` / `cancelIfOpen` end an `operator` link now; ledger
  `detail.link.withdraw` and « Lien retiré le {jour} ». Client: `ConflictList` (new, generic),
  `EstablishmentClosuresPage` (live lines, 409 lists, re-asked on focus), `FinanceSection` « Retirer le lien »
  through `ConfirmDialog`, `ReservationPage.withdrawPaymentLink`, `api.getClosureConflicts` /
  `api.withdrawPaymentLink`. Tests: server `closure-open-payment-request` (11), `closure-devis-without-link` (4),
  `payment-link-withdraw` (12); client `ConflictList` (5), `EstablishmentClosuresPage.conflicts` (6),
  `FinanceSection.link-lifecycle` (5). Review of #902: rule 55 (`utils/closedStayDates.js`, the two mints,
  `emailsController.send`; `payment-link-closed-dates` 9); L1 the poll books an `operator` link paid before its
  withdrawal (`processPaidLink({ retiredReason })`); L2 one provider read on withdrawal; L3 no provider → a clear
  log line in `deactivateAbandonedLinks`; L4 typographic apostrophes; L5 `detail.otherLinks`
  (`payment-link-withdraw` 17, `FinanceSection.link-lifecycle` 6). Re-review: R1 a late booking on closed or
  taken nights sends no confirmation and alerts « déplacer ou rembourser » (`processPaidLink({ quietOnConflict })`,
  `notifyPaidAfterCancel(link, { nightsUnavailable })`); L6 `settleOwedOperatorLinks` before a mint
  (`payment-link-withdraw` 21, `payment-link-operator-owed-read` 2). Second re-review: R2 a mint judges by the row
  and re-checks the bucket (and the échéance) after its owed-link reads (`payment-link-operator-owed-read` 4);
  rule 56 (decided 2026-10-31) `utils/withdrawnPayments.js`, `POST /payments/links/:id/settle`, ledger `settle`,
  `FinanceSection` « Enregistrer sur le séjour » / « Marquer remboursé », `ReservationPage.settlePaymentLink`
  (`payment-link-unsettled-withdrawn` 8, `FinanceSection.link-lifecycle` 9). Final review: G1 public
  `PAYMENT_UNDER_REVIEW` (`publicLabels.paymentUnderReview`), O1 test, O2 refund-only on read-only stays
  (`closedActionsHost` portal, `STAY_READ_ONLY` on `stay`), O3 amounts and confirmation messages
  (`payment-link-unsettled-withdrawn` 13, `public-payment-pay-visitor-refusals` +2, `FinanceSection.link-lifecycle` 11).
  Final check: M1 `unavailableNights` shared by the ledger, `bookWithdrawnPaid` and the poll (`paymentEffectDeps.conflictCheckerFor`);
  O4 `stayIsReadOnly` → `buildLedger({ stayReadOnly })` (`payment-link-unsettled-withdrawn` 17).
  Audit round 9 (2026-10-31): rule 57 `utils/platformStayRefusal.js` in both mints and the e-mail send / preview
  (`payment-link-platform-stay` 15); rule 50 extended to the home card (`dashboardController` pass-through,
  `PaymentDeadlinesAlert` re-read; `dashboard-remind-refusal-passthrough` 3, client
  `PaymentDeadlinesAlert.link-already-paid` 4); rule 58 `bookOwedLapsedPayment` also reads a pending last look
  (`payment-link-last-look-reclick` 6); rule 59 the rollback-safe block, migration v2, flag in both senders
  (`payment-link-valid-until-rollback` 10, `payment-link-valid-until-token` +1). Review of #906: rule 57's preview
  sentence corrected (R1); rule 60 the preview's `refusal` and the dialog's alert (`payment-link-preview-refusal` 4,
  `EmailManualSendDialog.payment-refusal` 2).
  Audit round 10 (2026-10-31): rule 62 the closure dialog drops a stale conflicts answer
  (`EstablishmentClosuresPage`'s conflicts effect bumps its look sequence in its cleanup; client
  `EstablishmentClosuresPage.stale-conflicts` 2).
  Rule 63 (audit R10-M1, amended by Adrien's decision of 2026-10-31) `installmentsController.planBlocker` refuses a
  plan while a bucket link is not known dead at the provider or a payment waits (`paymentLinksModel.liveLinkReasonForStay`),
  bucket links retired before the plan and the stay read again after the provider; `buildLedger` row
  `withdrawnPayments` (refund only and a note for a bucket payment beside a plan); `settleWithdrawnPayment` refuses
  `stay` there (`INSTALLMENT_PLAN_IN_PLACE`). Re-review: the stay's link lock around the plan, `LINK_LAST_LOOK_PENDING`,
  the note only while the plan can be deleted, the card re-reads the fiche on a 409 (`installments-unsettled-withdrawn-payment` 26,
  client `FinanceSection.withdrawn-payments-plan` 4, `InstallmentPlanCard.plan-refused` 3).
- [x] **PR5 — held dates and dates-taken withdrawal** (rules 10-12, 16, 24, 25, 31-33, 37-39, 46, 48, 61).
  `utils/stayMoney.js` (`carriesMoneySql`, `carriesMoney`, `holdsDates`; `supersededDuplicates` reads it and withdraws
  the links of a copy it sets aside); `utils/datesTaken.js` (`heldOverlaps`, `datesTakenRefusal`, `datesTakenMarker`,
  `stayRefs`, `withdrawForStay`); `paymentLinkLifecycle.withdrawLinksOverlapping` / `withdrawSupersededLinks`, the pass
  withdrawing set-aside and taken stays; callers of rule 32 (`propertyIcalModel` sync, `reservationsController`
  create / `performUpdate` / « Rétablir », `devisModel.convertToReservation`, `icalDateDriftModel.approve`,
  `stayPaymentRecorder`); both mints refuse 409 `DATES_UNAVAILABLE`; the poll's retry books a paid `dates-taken` link
  in conflict (`bookDatesTakenPaid`); `notificationService` « Surbooking … sur des dates réservées » and the rule-33
  wording; `devisModel` 409 `DATES_HELD` with `stays[]` and the `datesTaken` marker (devis payloads, list rows, the
  reservation payload); table `dates_taken_notices` and rule 61's migration. Client: `DatesTakenBadge` (new, generic),
  `DialogProvider` / `ConfirmDialog` `details`, `ReservationPage` (badge, `DATES_HELD` dialog), `DevisPage` (badge),
  `IcalDateDriftAlert` (line + confirmation). Rule 24's labels and rule 25's refusal path were already in place (PR2,
  and the existing error toast of the devis action bar). Tests: server `payment-link-dates-taken` (18),
  `payment-link-dates-taken-paid` (4), `payment-link-superseded` (4), `stay-holds-dates` (6),
  `ical-overbooking-held-dates` (4), `devis-held-dates` (8), `dates-taken-upgrade-migration` (2); client
  `DatesTakenBadge` (4), `IcalDateDriftAlert.held-dates` (3), `DialogProvider.details` (1),
  `ReservationPage.dates-held` (4), `DevisPage.dates-taken` (2). Audit R10-1 (rule 55 reading): `devisModel` 409
  `CLOSED_DATES` with `closures[]`, `applyPaidEffect` flags `closed` and `processPaidLink` skips the confirmation and
  alerts (`devis-closed-dates` 9). Review of #907: B1 the boot one-shots load no model (`dates-taken-boot-models` 1),
  M1 a failing withdrawal is logged and left to the pass, an aborted outer transaction rethrown (N1) (`dates-taken-withdrawal-never-breaks` 4), m1 the mints
  re-check the nights before storing (`payment-link-mint-nights-taken-meanwhile` 4), m2 the pass's order
  (`payment-link-dates-taken` 18), m3 rule 38 read as iCal-only, m4 the badge's hit area (`DatesTakenBadge` 4), n1
  (`devis-held-dates` 8), n2 « Devis non enregistré ». No guest e-mail is sent by this PR (PR6).
- [x] **PR6 — dates-taken guest notice, the single auto-send exception** (rules 35 refusal, 43-45, 47; new 64-66).
  Decisions recorded 2026-10-31 (Adrien, Q12, Q14, Q15, decision (a)): the notice is the explicit exception to « no
  guest e-mail without validation »; it follows a withdrawal for taken dates only, once per stay, never for a lapse,
  a started stay or a manual withdrawal; the devis stays as it is, marked « Dates prises »; the upgrade rows feed the
  card only. `utils/datesTakenNotice.js` (new: `buildDatesTakenNotice` → `runDueNotices` / `notifyDatesTaken`,
  `datesTakenCard`, `acknowledgeDatesTaken`), run by `scheduledTasks.runDatesTakenNoticePass` every minute, after the
  provider read the link unpaid (rule 64); `autoSendPolicy.AUTO_SEND_EXCEPTIONS` + `sendModeLocked`; template
  `dates_unavailable_notice` FR / EN (registry, `EVENT_TRIGGERED_STABLE_KEYS`, name, moment, « Quand », the client
  mirror `constants/emailNames.js`); `emailTemplatesController` 409 `SEND_MODE_LOCKED` and the locked mode fields;
  `emailsController` reminder refusal on taken dates (send and preview, `acknowledged-skip`, the notice asked) and the
  history `statusLabel`; `emailLogModel.listPending` filter (rule 65); `dashboardController.datesTaken` /
  `acknowledgeDatesTaken`, routes, attention subject `dates-taken` (rule 66); migration `dates_taken_notice_backlog_v1`
  (rule 64). Client: `DatesTakenAlert` (new), `attentionSubjects`, `api.getDatesTakenAlerts` / `acknowledgeDatesTaken`,
  `EmailTemplatesPage` (badge, read-only mode, no mode item), `EmailHistoryPage` (`statusLabel`). Tests: server
  `dates-taken-notice` (10), `dates-taken-notice-reminder` (4), `dates-taken-notice-template` (6),
  `dates-taken-dashboard` (4), `dates-taken-notice-backlog` (1); amended `payment-dunning-emails` (a paid stay of the
  fixture moved to another logement: on the same nights it now holds them, rule 65); client `DatesTakenAlert` (4),
  `EmailTemplatesPage.locked-mode` (2), `EmailHistoryPage.dates-taken-label` (1). Shadow N=6 (copy of 22/10, mails to
  the outbox, Qonto dead) at 1280 / 900 / 390: a Booking stay created on two made-up devis withdrew both links; the
  pass mailed the guest with an address (FR, outbox) and recorded « client non prévenu : pas d’adresse e-mail » for
  the other; an English guest got the English text; the card, « Vu », the locked mode (409 on `auto`) and the history
  label shown, no horizontal scroll. Status → Implemented.
  Review of #912 (2026-10-31): B1 the notice answers one withdrawal — the taker stored on the link, each ready link
  judged once (`noticeJudgedAt`), due only while the taker still holds the nights, once across a devis and the
  reservation it became; M1 a `dates-taken` link owes rule 19's last look after its deactivation (also when found
  already inactive without a read), a Qonto payment in flight (`getPayment` → `pending`) keeps it owed, unpaid →
  `unpaidReadAt`; M2 never for a non-direct stay nor a taker of the same client; m1 `sending` → `sent` in the
  transaction of the history row, « envoi incertain » never resent (table rebuilt once); m2 the refused reminder
  traced as `failed`, proposed again once the nights are free; n1 « non prévenu » once; n2 the taker is a link on
  the card; n3 the exception list injected and its guard tested. Rules renumbered 63-65 → 64-66 (§3.S; #911 takes 63).
  Tests: server `dates-taken-notice-withdrawal` (16, new), `dates-taken-notice` (10), `-reminder` (5), `-dashboard`
  (5), `-backlog` (2); client `DatesTakenAlert` (5). Shadow N=6 (copy of 22/10, Qonto scrubbed, SMTP `smtp.invalid`
  into the outbox, fictional clients at `@example.invalid`): the reviewer's B1 (freed then booked by an unrelated
  stay; taker gone and another stay before the read) and M2 (a direct stay turned Airbnb; a taker of the same client)
  sent nothing and were closed (`dates-free`, `taken-by-another`, `not-direct`, `same-client`); a marker cleared
  without a read sent nothing; the happy path sent once FR and once EN, card at 1280 / 390 with the taker link, no
  horizontal scroll.
  Re-review of #912 (2026-11-01, verdict ready to merge): R1 the in-flight read capped at 24 h after the withdrawal
  (`withdrawnAt`), closed `payment-in-flight`, one operator alert (`notifyPaymentInFlight`), the uninstall freed, the
  guard worded « retiré ou expiré »; R2 the mint that loses its nights closes its own link `never-sent`, and
  `deactivateAbandonedLinks` schedules the last look of a `dates-taken` link; n4 the `failed` trace kept for every
  template but the notice; n5 links without a recorded taker closed once (`no-taker`); n6 the guard's dates-taken
  case tested. Tests: `dates-taken-read-limits` (7, red first), `plugins-phase-0` (+1).
  Audit R11 (2026-11-01, branch `fix/audit-r11-client`): C1 the « Dates prises » chip leaves through the fiche's
  unsaved-changes guard (`utils/guardedNavigation.js`); C2 an in-place « Ouvrir » inside an app dialog closes it as
  « Annuler » would (`dialogDismissContext`), then asks the guard; C3 a save that keeps the fiche open shows the fresh
  marker. Review of #917: on a phone the closure dialog asks before « Ouvrir » drops a typed closure. Tests: client
  `ConflictList.in-dialog` (3), `DatesTakenBadge.guard` (3), `ReservationPage.dates-taken-guard` (2),
  `ReservationPage.dates-taken-refresh` (2), `EstablishmentClosuresPage.dirty-leave` (5), each positive case red first.
  Audit R11 (2026-11-01, branch `fix/audit-r11-links`): rule 63 counts a `dates-taken` link owing its last look as not
  known dead, and holds its payment found beside a plan as a payment to settle (refund only); rule 58 reads that link
  before a new mint; rule 64 fails closed on an answer without a boolean `pending`; rule 32 adds the échéance recorder.
  Tests: `plan-beside-dates-taken-last-look` (8), `payment-link-mint-reads-dates-taken-look` (8),
  `dates-taken-read-fails-closed` (7), `installment-paid-holds-nights` (4), each red before its fix.
  Review of #916 (2026-11-01): rule 58 also reads a `dates-taken` link whose deactivation is owed, and every one owing
  its look; rule 33's alert only on taken nights, the confirm « lien retiré : dates prises »; rule 63's hold withdraws
  the overlapping links at once. Tests: `payment-link-mint-reads-dates-taken-look` 8 → 14, the other suites amended
  (the plan deleted through `remove`, the refunded case on a real plan), each new case red before its fix.
  Audit R11 (2026-11-01, branch `fix/audit-r11-devis`): R11-2 rule 46 « Transformer en devis » refused 409
  `DATES_HELD` / `CLOSED_DATES` on held or closed nights like any devis creation (`devisModel.convertRefusalOf`), the
  source answered with its own sentence and never listed in `stays`; review of #915, shown before refusing:
  `convertToDevisLockedReason` on `GET /api/reservations/:id`, the action disabled with it as tooltip, and on a phone
  the « Plus d'actions » item prints it beneath (`PageActionBar` action `label`). Public L-1, rule 54: nights lost
  during the provider round trip answer the visitor 409 `DATES_UNAVAILABLE` in their language, the link withdrawn.
  Console N1, rule 45: `dates_unavailable_notice` seeded on `datesTaken`, the one-shot migration
  `dates_unavailable_notice_anchor_v1` moves an existing row, and a generic guard drives every template new to the
  rollback floor through its queue. Tests: `devis-from-reservation-held-dates` (9),
  `public-payment-pay-nights-lost-visitor` (4), `dates-unavailable-notice-rollback` (7),
  `event-templates-rollback-anchor` (4); client `ReservationPage.convert-to-devis-refused` (6),
  `PageActionBar.overflow-reason` (2), each red before its fix.
  Audit R12 (2026-11-01, branch `fix/audit-r12-client`): C1 rule 46 « Transformer en devis » disabled on a dirty
  fiche with « Enregistrer d'abord les modifications. » (tooltip on a wider screen, the reason in the phone menu);
  review of #918: both reasons keep the action focusable and inert (`ariaDisabled`), no refusal in the handler. Tests: client `ReservationPage.convert-to-devis-dirty` (4), 3 red
  before the fix (the lock-precedence case guards the ordering).
