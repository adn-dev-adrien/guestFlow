# Plugins — phase 3a: the payment-provider interface, and online payment (Qonto) moves out of the core

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/plugins-phase-3` (from `inte/plugins` after #650) |
| **Created** | 2026-10-01 |
| **Author** | Adrien |
| **Related PR** | [#651](https://github.com/adn-dev-adrien/guestFlow/pull/651) (target `inte/plugins`) |
| **Parent study** | [`docs/rapports/plugins-inventory.md`](../../docs/rapports/plugins-inventory.md) — §6 extension points, phasing §12 |
| **Previous phase** | [`specs/plugins/plugins-phase-2-hosts.md`](plugins-phase-2-hosts.md) (merged into `inte/plugins`, #650) |
| **Summary for review** | [`docs/specs/2026-10-01-plugins-phase-3a-online-payment.html`](../../docs/specs/2026-10-01-plugins-phase-3a-online-payment.html) |

> **Reviewed 2026-11-26 (spec reorganization).** No rule changed. Still governs: the core money path (`stayPaymentRecorder`, `processPaidLink`), the payment-provider interface (Qonto is the only provider), link abandonment and retire rules, and the `online-payment` plugin boundary (`server/src/plugins/online-payment/`).

---

## 1. Context

After phase 2, three plugins still live inside the core behind their phase 0 switches: hourly resources,
Neat cancellation insurance and online payment (Qonto). All three touch money: the first two write price
lines, the third collects payments. On 2026-10-01 Adrien split phase 3 into **three chained PRs, one spec
and one mock each** (decision P9): **3a** online payment behind a payment-provider interface (this
spec), **3b** Neat behind a quote post-processor, **3c** hourly resources behind price-line
contributors and a commit contract for contributed SAS steps.

The mapping of online payment (2026-10-01) found the flow already mostly provider-neutral in intent but
Qonto-shaped in code, and three defects in the current behaviour:

1. **The dashboard « Envoyer la demande / Relancer » mints a Qonto link while the plugin is off.**
   `dashboardController.remindPaymentDeadline` calls the payment service directly and
   `paymentDeadlines` always sets `remindType`.
2. **An online payment is not recorded like a manual one.** `paymentPollRunner.applyPaidEffect` flips
   `depositPaid` / `balancePaid` with a raw `UPDATE`: no `captureContribsOnFlip` (the per-line split of
   what the bucket paid, which the accounting reads), no `releaseStayBucket`, no `updatedAt`. The
   manual path (`reservationsController.updatePayment`) does all three inside one transaction.
3. **A link GuestFlow abandons stays payable at Qonto.** Cancelling a stay, and replacing a link whose
   amount went stale, only mark the row `cancelled` locally. `qontoClient.deactivatePaymentLink`
   exists (the control plane uses it) but the instance never calls it. A guest who opens an old email
   can still pay, and nothing notices.

Adrien chose to fix all three in this PR (decision P11).

Other facts the design rests on:

- The only record of a stay payment is the bucket flags and dates on `reservations`
  (`depositPaid`/`depositPaidDate`, `balancePaid`/`balancePaidDate`); there is no payments ledger.
  `payment_links` is the trace of what was asked and paid online.
- The webhook (`/api/payments/qonto/webhook`) and the OAuth callback (`/api/payments/qonto/callback`) are
  URLs registered at Qonto: they cannot move.
- The public `/public/v1/booking-requests/:id/pay|status` endpoints are a contract with the WordPress
  plugin and must answer byte-for-byte the same, including the error code `QONTO_API_ERROR`.
- The control plane (`control-plane/`) requires five Qonto server files by path and imports
  `PaymentsSettingsPage` through `@gf/`. It injects its own settings store; the modules load
  GuestFlow's only when none is passed.
- `publicSiteOrigin` is edited on the Qonto card but is not a Qonto setting: the core builds the CGV URL
  of the emails from it.
- Neat (still core until 3b) is kicked directly from three places of the payment flow.

## 2. Goal

- The core owns the money path of an online payment — asking for an amount, recording what was paid,
  confirming the stay — and talks to **a payment provider** through one small interface.
- Qonto becomes the plugin `online-payment`, the first provider: its client, OAuth, webhook, settings,
  health and poll job live in `server/src/plugins/online-payment/` and
  `client/src/plugins/online-payment/`.
- With the plugin off, nothing online-payment shows or runs: no fiche button, no dashboard reminder, no
  `/api/payments/qonto/*`, no poll.
- A payment received online is recorded exactly like the same payment ticked by hand.
- No link GuestFlow abandons stays payable.
- No contract changes: the Qonto URLs, the WordPress endpoints, the email variables, the existing
  payment links and their history.

## 3. Functional rules

### 3.A The core money path

1. **One core function records a stay payment.** `server/src/domains/reservations/utils/stayPaymentRecorder.js`
   `recordStayPayment(deps, { reservationId, bucket, paidDate, keepPaymentOnCaptureFailure })`,
   `bucket` ∈ `deposit | balance | full`:
   - one `database.transaction`;
   - for each bucket that flips 0→1 (`full` = deposit, then balance): `captureContribsOnFlip`, the flag
     and its date, `updatedAt`, `releaseStayBucket`;
   - a bucket already paid is left untouched (idempotent);
   - by hand, a capture failure throws and rolls everything back (the fiche answers 409, as before);
   - online (`keepPaymentOnCaptureFailure`), the money is already received: the flag is ticked anyway,
     as it always was, the capture is skipped and the failure logged — a payment the guest made never
     vanishes from the stay.

   `reservationsController.updatePayment` (manual 0→1 flips) and the online path both call it. The
   1→0 un-flip stays where it is: only a human un-ticks a payment. A manual tick writes no history line,
   and neither does an online payment: its trace is the `payment_links` row.
2. **The paid effect of a link is core and provider-neutral.** `paymentPollRunner.processPaidLink`
   keeps its order:
   - `markPaid` (atomic: only the caller that flips the link continues);
   - devis conversion when a deposit or full link pays a devis;
   - `recordStayPayment`;
   - conflict check;
   - confirmation email and conflict notification.

   A conversion still emits `reservation.created`.
3. **A recorded payment emits `reservation.paid`** `{ reservationId, bucket }`, new on the event bus.
   Until 3b moves Neat, the core recorder also calls `neatController.kickPass('payment')` directly. The
   three direct kicks of today go, because their files move into the plugin.
4. **The payment provider interface.** A plugin declares a provider with
   `ctx.paymentProvider(provider)`:

   | Member | Contract |
   |---|---|
   | `id`, `label` | `'qonto'`, `'Qonto'` |
   | `isReady()` | connected and usable; false = treated as no provider |
   | `createLink({ title, amountCents, items?, expectedTotalCents?, redirectUrl? })` | `{ id, url, status, expiresAt }` |
   | `getPayment(linkId)` | `{ paid, pending, paymentId?, paidAt? }`, the authoritative paid signal. `pending` is a boolean: a payment started and not final yet. It is required for the read after a `dates-taken` deactivation, where an unpaid answer without it counts as in flight |
   | `getLinkStatus(linkId)` | `'open' \| 'expired' \| 'cancelled'` |
   | `cancelLink(linkId)` | resolves once the link can no longer be paid; throws otherwise |
   | `errorCode` | the code a provider error answers with (`'QONTO_API_ERROR'`, kept for WordPress) |

   - At most one provider per instance: a second declaration fails that plugin's registration.
   - `paymentProviders.active()` returns the provider of a live plugin whose `isReady()` is true, or
     `null`.
   - The plugin never writes `reservations` or `payment_links` itself; it hands the core what it
     reads from Qonto.
   - Reading recorded 2026-11-01 (audit R12 plugins L-1): the `pending` field joined the contract with
     [payment-link-lifecycle.md](../payments/payment-link-lifecycle.md) rule 64 (audit R11-E1), and this table had not
     followed. The core reads `pending !== false` on an unpaid answer as a payment in flight: the read after a
     `dates-taken` deactivation stays owed, no « rien prélevé » notice leaves, re-sends answer
     `LINK_PAYMENT_IN_FLIGHT`, and after 24 h the link closes `payment-in-flight` with an operator alert. A
     provider that omits it still loads (`createContext` checks member names only) and still works on every
     other flow. The member set is unchanged, so no SDK bump. `payment-provider-contract-doc.unit.test.js`
     keeps this table and `utils/paymentProviders.js` on the same fields, required and
     optional alike.
5. **Without an active provider, every online-payment entry point refuses and hides.**
   - The core endpoints `POST|GET /api/payments/reservations/:id/payment-links`,
     `POST /api/payments/reservations/:id/payment-emails` and `POST /api/payments/poll` stay at their
     URLs and answer **409 `NO_PAYMENT_PROVIDER`** « Aucun moyen de paiement en ligne n’est
     connecté. »
   - The fiche payload carries `onlinePayment: { provider, label } | null`.
   - The dashboard payment rows carry `remindType: null` (defect 1); `POST
     /api/dashboard/payment-deadlines/:id/remind` answers the same 409.
   - The public `pay` / `status` answer the 404 envelope they answered while the plugin was off
     (`{ error: 'PLUGIN_INACTIVE', plugin: 'online-payment' }`) when no provider plugin is live. A live
     provider that is not connected still answers, and fails like it always did (502
     `QONTO_API_ERROR`).
6. **`payment_links` becomes provider-neutral.**
   - `qontoPaymentLinkId` → `providerLinkId`, `qontoPaymentId` → `providerPaymentId`.
   - A new `provider` column (`'qonto'` for every existing row).
   - A new `remoteCancelPendingAt` column (rule 8).
   - The poll and the webhook find a link by `(provider, providerLinkId)`.
   - The migration lives in `migrations/paymentLinksProviderMigration.js`, called by `database.js`.
   - The rows are core data: they survive uninstall and erase (phase 0 rule 20 already keeps them).

### 3.B No abandoned link stays payable (defect 3)

7. **GuestFlow deactivates every link it abandons.** Two places abandon a link:
   - **cancelling a stay** (`utils/cancelReservation.js`) closes its open links;
   - **`ensurePaymentLink`** retires an open link whose amount no longer matches the record.

   A third place does the same: the public `pay` retires an open link of the other public type when
   the property's payment mode changed between the quote and the payment.

   In all three, after the local write, the core calls `provider.cancelLink(providerLinkId)`
   (`utils/paymentLinkDeactivation.js`).
   - On success the row is `cancelled`.
   - On failure (provider down, plugin off, error) the row is `cancelled` with `remoteCancelPendingAt`
     set, and the action still succeeds.
8. **A pending deactivation is retried, and a payment on it is caught.** Each poll pass (every 8 hours
   by default, rule 14) first reads the payment of each row with `remoteCancelPendingAt`, then retries
   `cancelLink`, before polling open links.
   - Success clears the marker.
   - A failure leaves it for the next pass; a rate limit stops the pass, as for open links.
   - If the provider reports the link **paid** instead, nothing is recorded on the stay. The admin
     gets a push and an email « Paiement reçu sur un lien annulé », with the reservation number and the
     amount, and the row keeps `providerPaymentId` and `paidAt` for the refund. The marker is then
     cleared.
9. **The admin is told when a deactivation failed.**
   - The cancellation answer carries `paymentLinksNotDeactivated: n` and, when `n > 0`,
     `paymentLinksWarning`, worded by the server with the provider's label: « Lien de paiement encore
     actif chez Qonto : à désactiver depuis Qonto. » (shortened 2026-10-04).
   - The fiche closes on a cancellation: the warning follows the « Séjour annulé » message of its
     dialog. The dashboard card shows it in its error toast, after the cancellation's own message (the
     deposit kept, when there is one — it used to be lost).
   - `GET /api/payments/reservations/:id/payment-links` carries `remoteCancelPending` on each row. The
     fiche has no payment-link list today; none is added.

### 3.C The plugin `online-payment`

10. **What moves into `server/src/plugins/online-payment/`.**
    - `qonto/`: `qontoClient`, `qontoConfig`, `qontoService`, `qontoAuth`, `qontoHealth`,
      `qontoWebhookSignature`, `qontoWebhookRegistrar`, `httpRetry`, `paymentProviderValidation`.
    - `qontoSettingsController` and `webhookController` (from `qontoWebhookController`).
    > **Superseded in part** (2026-10-18) — by rule 22: `qonto/` and `qontoSettingsController` moved
    > back to the core, in `server/src/domains/payments/utils/qonto/`; the plugin keeps `webhookController`,
    > `paymentPollSchedule`, `provider` and `settingsStore`.
    - `paymentPollSchedule.js`: the poll cadence, now the plugin job's.
    - `provider.js`: the rule 4 adapter over `qontoClient` (`cancelLink` = `deactivatePaymentLink`).
    - `settingsStore.js`: rule 13.

    The isolation walk of phase 1 rule 3 applies: inside the plugin, files require each other and
    `plugins/sdk`, nothing else.
11. **Routes, at their current URLs.**
    - The plugin mounts `/api/payments/qonto/*` (authorize, callback, status, credentials, test,
      bank-accounts, connect-provider, refresh-connection) and `GET|PUT /api/payments/settings`.
    - The OAuth callback keeps its session-guarded browser flow.
    - The core keeps the provider-neutral `/api/payments/reservations/...` and `/api/payments/poll`
      (rule 5).
12. **Webhooks are an SDK feature.**
    - `ctx.webhook(path, handler)` declares a `POST` under `/api/` that bypasses the session, role and
      read-only guards; the plugin authenticates it itself (Qonto: HMAC over `req.rawBody`, 503 when
      no secret, 401 on a bad signature).
    - The guards in `index.js` and `enforceSubscription.js` ask `loader.isWebhook(method, path)`
      instead of naming `/payments/qonto/webhook`.
    - A webhook of an inactive plugin answers the 404 envelope.
    - The handler re-reads the payment at Qonto, then calls the core `processPaidLink`.
13. **Settings.**
    - The 19 `qonto*` settings live in `plugin_settings`, the secrets as their stored blobs. *(The one-time
      copy from the `app_settings` columns, `settings_from_app_settings_v1`, has run in production and was
      deleted with the columns, 2026-12-18; specs/tech/prune-run-migrations.md.)*
    - The generic `PUT /api/plugins/online-payment/settings` refuses every key: these values come from
      the OAuth flow and the Paiements page only.
    - The five encrypted ones are declared secret: access token, refresh token, client secret,
      staging token, webhook secret.
    - `settingsStore.js` implements, over `ctx.settings`, the method names `qontoService` and the
      registrar use today (`qontoTokens`, `storeQontoTokens`, `qontoCredentials`, …).
    - The store reads `publicUrl` and `publicSiteOrigin` from the core settings of the plugin's own
      database.
    - `qontoService` loads that store when no store is passed. The control plane keeps passing its own
      (`qonto_settings`) and is otherwise unchanged.
    - `settingsModel` drops the Qonto methods and columns. The old columns stay in the table, unread;
      erase resets them to their defaults, as accounting does in phase 2.
14. **The poll job** is the plugin's.
    - `ctx.jobs.every({ name: 'payment-poll', intervalMs: tick, bootDelayMs: 110 s })` keeps today's
      cadence (`PAYMENT_POLL_TICK_MINUTES`) and the fair-use rules.
    - It ensures the webhook subscription, then runs the core `runPaymentPoll({ provider })`.
    - The core `scheduledTasks.js` loses its payment block.
15. **`publicSiteOrigin` stays core.** Its field « Adresse du site public » moves from the Qonto card to
    **Paramètres › Conditions générales**, since the CGV URL of the emails is the core reader.
    - `GET /api/terms` carries `publicSiteOrigin`; `PUT /api/terms/public-site-origin` saves it.
    - The server accepts '' or an http(s) origin without path, query or fragment, and stores it without
      its trailing slash. Anything else: 400 « Adresse invalide : saisis seulement le domaine, par
      exemple https://www.domainesolio.com ».
    - `settingsModel.publicSiteOrigin()` reads it over `PUBLIC_SITE_ORIGIN`; the public payment builds
      its return URL from it, and `qontoConfig` keeps showing it on the Paiements page.
16. **Uninstall.**
    - Deactivating keeps everything.
    - Deactivation is still refused while a link is open (`OPEN_PAYMENT_LINKS`, phase 0).
    - « Effacer aussi ses données » erases the plugin settings.
    - `payment_links`, the bucket flags and the email log stay: they are payments, not plugin data.

### 3.D Client

17. **The settings page moves.** `PaymentsSettingsPage` and `QontoConnectionCard` move to
    `client/src/plugins/online-payment/`. They contribute the route `/parametres/paiements` and the
    menu entry « Paiements en ligne », placed with `before: '/settings/tva-exercice'` (the menu slot
    learns `before`, to open a family). The control plane's `App.jsx` imports the page from its new
    path.
    - The two files import the core through `plugins/sdk/ui.js`, the SDK's generic components without
      the plugin registry, so the console renders the page without loading the instance's plugins.
    - The card loses its « Origine publique du site » field (rule 15).
18. **The fiche buttons are core and follow the server.**
    - « Envoyer la demande de paiement » (devis; *amended 2026-12-18*: replaced by « Envoyer le devis par e-mail », shown with or without a provider, see [devis-send-by-email](../devis/devis-send-by-email.md)) and « Envoyer la demande de solde » (direct
      reservation with a positive unpaid balance) show when `onlinePayment` is non-null. They no longer
      ask `usePlugin(ONLINE_PAYMENT)`. `GET /api/devis/:id` carries `onlinePayment` too.
    - Their messages name the provider label instead of hard-coding Qonto.
   > **Sans test** — proved in `guestflow-e2e`.
19. **The dashboard card** hides « Envoyer la demande / Relancer » on `remindType: null`, as it already
    does for platform bookings.

### 3.E Existing databases, new customers

20. **Upgrade.**
    - The `payment_links` rename runs at boot (`ALTER TABLE … RENAME COLUMN`, idempotent), with
      `provider` defaulting to `'qonto'`.
    - The settings copy runs at the plugin's first boot.
    - A Solio-like database keeps its connection, webhook subscription and open links. The first poll
      after the upgrade finds them by `(provider, providerLinkId)`.
21. **A new customer** starts with the plugin not installed (phase 0). Installing it and connecting Qonto
    is the only way to reach the fiche buttons and the dashboard reminder.
22. **The Qonto library is core code** (added 2026-10-18, code review m2). The client, configuration,
    health, OAuth, webhook signature and registrar and the settings handlers live in
    `server/src/domains/payments/utils/qonto/`. The plugin reaches them through `sdk.coreModule('qonto')` and wires them
    to the instance's settings and routes; the control plane `require`s the same folder for its own
    billing. Neither imports a file of the other, so moving a plugin file never breaks the console.

### Review fixes (2026-10-04)

- Rule 7: before an open link whose amount went stale (or the other public type) is retired, its
  payment is read at the provider. Paid → nothing is retired and no new link is made: `409
  LINK_ALREADY_PAID` « Le lien en cours vient d’être payé : aucun nouveau lien créé. » (the poll
  records the payment). Unreadable → `502 PROVIDER_UNREACHABLE`.
- Rule 8: a deactivation the provider refuses because the link is already dead (expired, or
  deactivated in the provider's app) is checked with `getLinkStatus` and counts as done; such a link
  is no longer retried at every pass.
- Rule 16: deactivating or uninstalling `online-payment` is also refused while a link cancelled here
  is still payable at the provider (`LINKS_PENDING_DEACTIVATION`), since only the plugin's poll
  retries it.
- Rule 3: a payment that lands on a stay already cancelled records nothing on it
  (`reservation-cancelled`) and the admin gets the « Paiement reçu sur un lien annulé » notice. An
  online payment is dated by the provider's `paidAt` as a Paris day (it was the UTC day of the
  detection). A contribs capture that fails is written in the stay's history (« Paiement en ligne
  (acompte) : reçu, répartition comptable non enregistrée »), not only in the server log.
- Rule 5: `GET /api/payments/reservations/:id/payment-links` is stored data and answers without a
  provider (it answered 409).
- The provider form starts from this space's public site (`providerDefaults.websiteUrl`), never a
  fixed address.
- Tests: `payment-link-deactivation.unit.test.js` (+2), `stay-payment-recorder.unit.test.js` (+2, history line), `payment-provider-interface.unit.test.js`, `phase-3a-online-payment.unit.test.js` (+1), `PaymentDeadlinesAlert.payment-provider.test.jsx`.

### Review fixes (2026-10-18, mega review #5)

23. **A link whose bucket the stay settled another way is abandoned too** (transfer, cash, platform,
    another link). Like a stale link (rule 7), it is cancelled locally with the deactivation owed
    (`remoteCancelPendingAt`), then the poll asks the provider once whether it was paid — paid → the
    admin is told and the payment id stays on the row for the refund (rule 8); not paid → it is
    deactivated. It leaves the open links, so the cron stops polling it and the fiche no longer offers
    it. This happens at the start of every poll (`paymentLinksModel.retireSettled`) and at once when a
    payment is ticked by hand (`PATCH /api/reservations/:id/payment`). A link on a devis reads the
    reservation the devis became. *Why:* links 6 and 7 stayed open and payable, polled every day, on
    stays whose solde was paid in July and August.
    > Qonto links carry no expiry (`specs/payments/qonto-payment-link-reference.md`), so nothing else would
    > ever close them.
    > 2026-10-18 (review of PR #702): « paid → the admin is told » was wrong for the common case; a
    > retired link found paid follows rule 24.

### Review of PR #702 (2026-10-18)

24. **A retired link found paid is, by default, the payment that settled the bucket.** A link retired
    by rule 23 carries `cancelReason = 'settled'`. When the poll then finds it paid at the provider, it
    is the very payment the operator saw arrive and ticked by hand before the webhook did: the link
    becomes `paid` with the provider's payment id and date, its deactivation is no longer owed, and the
    bucket goes through the recorder, which ignores an already-paid bucket (its date stays the
    operator's). No refund alert. Only a bucket recorded paid on an **earlier day** than the link
    payment (Paris day of `paidAt`) points to a second payment: the link stays `cancelled`, keeps the
    payment id for a possible refund, and the admin receives « ⚠️ Paiement à vérifier sur un lien
    retiré » — « À vérifier : s'il s'agit d'un double paiement, le rembourser… », never « Action
    requise : rembourser ». A link cancelled for any other reason (stay cancelled, amount replaced)
    keeps rule 8. *Why:* 22290 paid through pl_1, the webhook did not arrive, the operator ticked
    « Solde payé » on seeing the money on Qonto, and the next poll asked to refund the only payment.
**Review of 2026-10-18 (dashboard without a provider)**

25. **Without online payment, a row « à demander » keeps « Envoyer la demande ».** Rule 5 removed the
    button with the payment link, which left a red alert with only « Reporter » (a regression from
    v3.10.0). Without a provider, the server marks the row `remindByEmail` with the template to use and
    the reason « Aucun paiement en ligne : demande par email. »; the button opens that email in the
    send dialog, where the operator reads and can edit it before it leaves. The template must read well
    without a link: the request (`deposit_request` / `balance_request`) while the guest was never asked
    and when it does not print `{{paymentLink}}` outside `{{#if hasPaymentLink}}`, otherwise the
    reminder (`deposit_reminder` / `balance_reminder`, « Contactez-nous pour le règlement. »). A
    reminder sent by hand counts as asked (rule 15 of specs/payments/payment-schedule-and-cancellation.md). With
    a provider nothing changes: the link is minted and sent as before. No enabled template fitting →
    no button, as before.

**Payments ledger (2026-10-19)**

26. **A link whose amount the fiche changed is retired with the reason `'amount-changed'`.** At save,
    an open link whose `amountCents` no longer matches the row it bills is checked at the provider
    (paid meanwhile → the save is refused, 409 `LINK_ALREADY_PAID`), cancelled with
    `cancelReason = 'amount-changed'` and deactivated (provider down → `remoteCancelPendingAt`, rule 8).
    Unlike the other retired links of rule 8, one found paid afterwards IS recorded on the stay at the
    link's amount — the acompte becomes that amount, the solde is recorded at it, a complement is
    recorded and its row warns — unless the bucket was meanwhile perceived another way (double payment,
    admin told, as rule 8). [reservation-payment-ledger.md](../payments/reservation-payment-ledger.md) rules 29-31
    (§9 Q3).
27. **Paid links left without a stay are surfaced, not deleted (2026-10-28, database audit).** `payment_links`
    carries no foreign key, so a stay deleted before the delete guard left its money record behind (5 of 8
    orphan links on the production copy were paid). The boot logs `[integrity] N lien(s) de paiement
    payé(s) sans séjour` (a link retired after the guest paid it, rule 8, counts through its `paidAt`) and
    deletes nothing. The refusal to delete a stay or devis carrying money is the reservations rules
    (`RESERVATION_CARRIES_MONEY`, fix/audit-reservations), not this spec; no foreign key was added (a
    rebuild of a table other code reads).
28. **Abandoning a link never overwrites a payment (2026-10-29, audit R2).** `paymentLinksModel.cancelIfOpen`
    cancels only a link still `open`; `retireOpenLink` (refuse when paid, cancel if open, deactivate) is the
    one way a stale link is replaced by `ensurePaymentLink`, the installment links and the public `pay`. The
    stay's paid flags are read again after the provider call. Cancelling a stay also abandons the open
    links of the devis converted into it; a devis's links are also retired by its stay's `retireForAmountChange`. See
    public-online-payment.md rule 16.
29. **Money write transactions take the write lock up front (2026-10-29, audit R2).** A deferred SQLite
    transaction that reads then writes fails at once with `SQLITE_BUSY_SNAPSHOT` ("database is locked") when
    another connection commits in between, without waiting for the busy timeout (5 s, better-sqlite3's
    default). `recordStayPayment` and the other read-then-write money transactions (installments, refunds,
    cancellation, platform penalties) therefore run `.immediate()`: a concurrent writer makes them wait.
    **Reading of 2026-11-11 (shadow trial of 4.0.0, E2E flake under load):** the rule is now the default of the application's
    connection, not a per-site habit: `utils/immediateTransactions.makeImmediateByDefault(db)` (applied when `database.js`
    opens the connection, and again by `stayWriteTrail.install`) makes every `db.transaction(fn)()` `BEGIN IMMEDIATE`.
    `.deferred()`, `.immediate()` and `.exclusive()` keep their meaning, and a transaction called inside another stays a
    savepoint (better-sqlite3 decides on `db.inTransaction`). Reachable read-then-write transactions that were deferred —
    the timed-options seed of a new property (`ensureDefaultTimedOptionsForProperty`), the property, option, platform and
    email-text models, the draft preview — wait for a concurrent writer instead of answering 500. Test:
    `immediate-transactions.unit.test.js`.
30. **A converted devis's links belong to the stay (2026-10-29, audit R3 P1).** A devis link keeps the devis id
    after the conversion. Every fiche-side lookup reads the links of the stay AND of the devis converted into it
    (`paymentLinksModel.listForStay` / `findOpenForStay`): the fiche's link list, the ledger's links, the reuse of
    an open link and the acompte/full mutual exclusion in `mintPaymentLink`, and the link put into a request
    e-mail. A full request on the stay reuses the site's open link; an acompte request retires it.
31. **A second payment is a double payment whoever owns the link (2026-10-29, audit R3 P1).** `secondPaidLink`
    counts the paid acompte/full links of the stay and of its converted devis, and it also runs for an acompte or
    full link minted on the stay itself: the second money is a `double-payment` (refund row « Remboursement à
    faire » + admin alert), never a silent `balance-marked` or `settled-elsewhere` (a solde link paid after a solde or full link already paid counts too). The installments plan guard (`openLinksOf`) reads the same stay-wide list. Re-pointing the devis links to the stay at conversion was weighed and rejected: the devis token's `/status` and the audit trail rely on the devis id. A full link paid while the
    acompte was collected another way is the same case (`fullAfterDeposit`, now also on the live path). After any
    paid link, `retireSettled()` runs at once, as for a tick by hand and for an installment, so the other open
    link no longer waits for the 8 h poll.
32. **A payment-link type is an own key (2026-10-29, audit R3-2).** `constructor`, `__proto__` and `toString` are
    refused with the ordinary 400 `INVALID_TYPE` (`Object.hasOwn` on the type maps), never a 502.
33. **A payment on a retired link is settled at once (2026-10-29, audit R3 review).** The webhook and the public
    `/status` send a cancelled link that still owes its deactivation through the single-link retry
    (`retryPendingCancellations({ only })`), so a double payment is flagged when it happens, not at the 8 h poll.
34. **The poll skips a link retired during the pass (2026-10-29).** `runPaymentPoll` re-reads each link before
    asking the provider, so a link retired mid-pass keeps its `cancelled` status and its deactivation marker.
35. **The amount-change booking comes before the full-after-acompte check (2026-10-29).** A stale full link
    paid after the acompte books what was received (the shortfall reaches the complement) before being tested
    as a double payment.
36. **`/status` spares the provider (2026-10-29, audit R3 re-review).** The public status settles an owed retired
    link at most once per 5 minutes per link (`lastPolledAt` is stamped before the call; the page polls every few
    seconds and the webhook covers the rest) and stops at a rate limit, so an outage or an abusive client cannot
    spend the fair-use budget the cron needs.
37. **Retries of different scopes never share a result (2026-10-29).** `retryPendingCancellations` shares a run
    only with a call of the same scope (all links, or one `only`); different scopes are chained. A webhook for
    link Y during the retry of X settles Y, and a cron tick during a targeted retry still runs its list.
38. **`/status` answers the stay (`confirmed`, or `conflict` when the dates are taken) when its own retry converted the devis (2026-10-29).** The row is re-read after
    the owed links are settled.
39. **A bucket collected at arrival retires its link at once, and a payment on a settled bucket is never recorded twice (audit R4 Q1, 2026-10-29).**
    The fiche's « Paiement unique » (`settleArrivalBuckets`) and the SAS check-in (`commitArrivalSas`, stay or complement
    collected) run `retireSettled()` after their write, as the PATCH `/payment` already does (rule 23). On the live
    path, a `deposit`, `balance` or `full` link paid while its bucket is already settled (the webhook beat the cron) no
    longer re-marks it: `applyPaidEffect` answers `double-payment` without `duplicateLink`, which `processPaidLink`
    judges by rule 24 (settled on an earlier day: `paid-after-settled` and an admin alert; same day: silent,
    `settled-elsewhere`), and no confirmation e-mail is sent. The retry of a retired link keeps its own rule 24 check.
40. **The reconciliation reads the links of the stay and of its devis (audit R4 Q2, 2026-10-29).** See
    `qonto-bank-reconciliation.md` rule 47.
41. **A full link retired as `settled` is judged against the stay it pays (audit R4 Q3, 2026-10-29).** When a `full`
    link whose acompte was collected another way is paid and its amount no longer equals acompte + solde of the stay
    (the fiche re-priced it, whether the link is retired or, for a devis-owned link, still open), the payment is booked
    through `bookPaidAfterAmountChange` with the `amountMismatch` alert (rule 31): the solde becomes what the link
    brought and a shortfall or an excess reaches the complement or the trop-perçu. A matching link keeps the
    acompte-duplicate refund, now computed as the link amount minus the solde still owed instead of the stored
    acompte. The live path leaves a mismatching devis-owned link to `applyPaidEffect`, which compares it with the
    converted stay.
42. **An acompte ticked the day a full link is paid is the same money (audit R4 Q4, 2026-10-29).** In
    `fullAfterDeposit`, an acompte whose paid date is on or after the day the link was paid, with no paid acompte or
    full link behind it, is the payment the operator saw arrive and ticked before the webhook (rule 24's same-day
    reasoning): the solde is recorded, no « acompte payé deux fois » row and no alert. An acompte paid on an earlier
    day, or by a paid link, is still a second acompte.

43. **A bucket collected at the door is never the link's money (audit R4 R1, 2026-10-29).** Rule 24's same-day
    reading holds for a tick by hand, not for the single arrival payment or the check-in
    (`balancePaidAtArrival`, `depositPaidAtArrival`, `complementPaidAtArrival`; `paymentLinksModel.settledAtArrival`):
    a link paid on such a bucket alerts (`paid-after-settled`) whatever the day, on the retry path and on the live
    path, and an acompte collected at the door is never absorbed by rule 42.
44. **The amount alert reads the solde when the acompte is collected (audit R4 R2, 2026-10-29).** A full link paid on a
    stay whose acompte is collected is booked as the solde, so `amountMismatch.expectedCents` is the solde, on the retry
    path and the live path: re-priced up, the alert says the amount covers the stay (no « à percevoir »); re-priced down,
    it states the true trop-perçu.
45. **The same-day tick holds on a re-priced stay (audit R5 M1, 2026-10-30).** Rule 42's reasoning is applied before
    the amount check (`acompteIsLinkMoney`, `ledgerLinks.js`): a `full` link paid on or before the day the acompte was
    ticked, not at the door, with no other paid acompte or full link, is the link's own money even when
    its amount no longer equals acompte + solde. `bookPaidAfterAmountChange` then books it like an unsettled acompte
    (`fullOverDeposit`): acompte unchanged, solde = link - acompte, a shortfall to the complement, an excess to the
    trop-perçu. The outcome therefore does not depend on whether the tick or the webhook comes first, on the live path,
    the `settled` retry and the `amount-changed` retry alike. Rule 44 is amended for this case only:
    `amountMismatch.expectedCents` is the whole acompte + solde (the link is compared with the whole amount), not the
    solde. E.g. a 455,36 link, acompte 100 ticked the same day: stay re-priced to 555,36 gives acompte 100 + solde
    355,36 + complement 100 owed; re-priced to 355,36 gives a trop-perçu of 100 (an acompte ticked on an *earlier* day
    stays rule 41: the trop-perçu is then 200, the acompte being a second payment).
46. **The mismatch alert does not wait for a difference that is not there (audit R5, 2026-10-30).** When the amount
    received equals what the stay asks, the « autre montant » e-mail ends with « À vérifier : envoyer la confirmation
    au client. », without « une fois la différence réglée ».
47. **A stay-owned open link paid after a re-price raises the alert too (audit R6 N1, D1, 2026-10-30).** An open link
    minted on the stay itself, paid after `performUpdate` re-priced the stay, was booked at what was received
    (ledger rule 47) but went to the normal confirmation with no alert. `bookIfAmountChanged` now returns
    `amountMismatch`, read on the row before the booking rewrites it (rules 44, 45), so `processPaidLink` takes
    the same branch as the devis-owned twin: the « autre montant » alert, no confirmation. Grown, shrunk, with
    or without a same-day acompte tick. Orphan links (no reservation) are out of this rule.
    - **Acompte links (D1).** The booking records the acompte at the link amount and the solde absorbs the gap
      (pre-arrival total unchanged): no complement, no trop-perçu. A `full` link paid below the acompte is booked
      the same way and worded the same way. On the three paths (`bookIfAmountChanged`, `applyPaidEffect` devis
      acompte, `bookClaimedAmountChangedLink`) the mismatch carries `balanceCents` and the alert reads
      « Acompte enregistré à X (Y demandés) ; solde porté à Z. », with no complement or trop-perçu line. Nothing
      beyond the normal solde is outstanding, so the normal confirmation is sent on the live paths.
    - **Above the whole pre-arrival total (E1).** The mismatch carries `excessCents`; the alert adds
      « Trop-perçu de X à rembourser. » and, as for full links, no confirmation is sent.
    - **Confirmation not sent (E2).** The alert options carry `confirmationSent`: `true` from `processPaidLink`,
      `false` from the retired-link retry (it has no confirmation dependency, as for every retired link) and for
      an excess. When `false`, the acompte wording ends with « Aucun e-mail de confirmation n’a été envoyé au
      client. À vérifier : envoyer la confirmation au client. »
    - **Wording.** On a link owned by the stay the alert says « le séjour demande », not « le devis ».
48. **An acompte link paid on a stay switched to « Sans acompte » re-enables the acompte (audit R7 M1, 2026-10-30,
    Adrien's call).** The link was retired as stale when the acompte was turned off (rule 29) but paid anyway: on the
    live path (`bookIfAmountChanged`) and on the `amount-changed` retry (`bookClaimedAmountChangedLink`), the booking
    sets `depositDisabled = 0` and records the acompte at the amount received, the solde dropping by as much
    ([disable-deposit-per-reservation.md](../payments/disable-deposit-per-reservation.md) rule 12). `mismatchOf` carries
    `depositReenabled: true` with `balanceCents`, and the alert reads « Un lien d’acompte a été payé X alors que le
    séjour était passé sans acompte. Acompte réactivé : payé par un lien retiré. Acompte enregistré à X ; solde porté
    à Z. » instead of « (0,00 € demandés) ». Confirmation and excess lines follow rule 47.
49. **An acompte link paid on a stay whose solde is already collected books the acompte on top (review of PR #893,
    RC2, 2026-10-30).** The acompte branch of `bookPaidAfterAmountChange` split the pre-arrival total as acompte =
    received, solde = the rest, even on a paid solde: on a « Sans acompte » stay whose solde was ticked, a retired
    acompte link paid afterwards lowered the PAID solde and the link's money vanished (300 collected instead of
    390, no trop-perçu). Now, when the solde is settled (`balancePaid` or `balancePaidCash`), `balanceAmount` is
    never touched (reservation-refunds rule 36): the acompte is recorded at what was received, the excess over the
    pre-arrival total is the trop-perçu (`storedOverpayment`, reservation-refunds rule 34) — the round-6 E1 model —
    and a shortfall goes to the open arrival complement. `mismatchOf` mirrors it: `balanceSettled: true`,
    `balanceCents` = the paid solde, `excessCents` = the excess. The alert reads « Acompte enregistré à X ; solde
    déjà perçu (Z). Trop-perçu de Y à rembourser. » and, as for every excess (rule 47 E1), no confirmation is sent,
    on the live path and on the retry.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | Status | Responsibility |
|---|---|---|---|
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/stayPaymentRecorder.js` | C | Rules 1, 3: the one transaction that records a paid bucket; `reservation.paid` |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentProviders.js` | C | Rules 4–5: the declared provider, `active()`, `summary()`, `NO_PROVIDER` |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentLinkDeactivation.js` | C | Rule 7: deactivate abandoned links, mark the ones the provider refused |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentPollRunner.js` | T | Provider-neutral; records through the recorder; retries owed deactivations (rule 8); 2026-10-18 `settleRetiredPaidLink`: a retired link found paid (rule 24) |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentRequestService.js` | T | Link from `provider.createLink`; stale link deactivated (rule 7) |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/cancelReservation.js` | T | Returns the links it cancelled |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentEffectDeps.js` | T | + `notifyPaidAfterCancel` |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/notificationService.js` | T | + « Paiement reçu sur un lien annulé » (push + email, rule 8); 2026-10-18 « Paiement à vérifier sur un lien retiré » when `settledOn` is given (rule 24) |
| — | `server/src/scheduledTasks.js` | T | Payment block removed |
| `server/src/domains/payments/models/` | `server/src/domains/payments/models/paymentLinksModel.js` | T | Neutral columns, `findByProviderLinkId`, `cancel`, `listRemoteCancelPending`, `clearRemoteCancelPending`; 2026-10-18 `retireSettled` stamps `cancelReason`, `settledBucketDateOf`, `markRetiredLinkPaid` (rule 24) |
| `server/src/domains/settings/models/` | `server/src/domains/settings/models/settingsModel.js` | T | Qonto methods and columns removed; `publicSiteOrigin()`, `storePublicSiteOrigin()` |
| `server/src/domains/payments/controllers/` | `server/src/domains/payments/controllers/paymentsController.js` | T | Provider from `paymentProviders`; 409 `NO_PAYMENT_PROVIDER` |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | `updatePayment` records 0→1 flips through the recorder; `getById` adds `onlinePayment` |
| `server/src/domains/devis/controllers/` | `server/src/domains/devis/controllers/devisController.js` | T | `getOne` adds `onlinePayment` |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationCancellationController.js` | T | Deactivates after the commit; `paymentLinksNotDeactivated`, `paymentLinksWarning` |
| `server/src/domains/dashboard/controllers/` | `server/src/domains/dashboard/controllers/dashboardController.js` | T | `remindType: null` and 409 without a provider |
| `server/src/domains/settings/controllers/` | `server/src/domains/settings/controllers/termsController.js` | T | `publicSiteOrigin` in the overview; `updatePublicSiteOrigin` (rule 15) |
| `server/src/domains/payments/controllers/public/` | `server/src/domains/payments/controllers/public/publicPaymentController.js` | T | Provider from `paymentProviders`; `requireProvider`; same contract |
| `server/src/domains/payments/routes/` | `server/src/domains/payments/routes/payments.js`, `server/src/domains/settings/routes/terms.js` | T | Provider-neutral payment routes only; `PUT /terms/public-site-origin` |
| `server/src/middleware/` | `server/src/middleware/enforceSubscription.js` | T | Webhook exemption from the loader (injectable) |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/registry.js`, `server/src/plugins/sdk/eventBus.js`, `server/src/plugins/sdk/index.js` | T | `ctx.paymentProvider`, `ctx.webhook`, event `reservation.paid`; `CORE_MODULES` gains the three payment modules the plugin calls |
| `server/src/plugins/` | `server/src/plugins/loader.js`, `server/src/plugins/index.js` | T | Mounts webhooks, `isWebhook()`; registers the module |
| `server/src/plugins/online-payment/` | `server/src/plugins/online-payment/index.js`, `server/src/plugins/online-payment/provider.js`, `server/src/plugins/online-payment/settingsStore.js`, `server/src/plugins/online-payment/webhookController.js`, `server/src/domains/payments/utils/qonto/qontoSettingsController.js`, `server/src/plugins/online-payment/paymentPollSchedule.js`, `qonto/*`, `server/src/tests/` | C (mostly moved) | Rules 10–16 |
| `server/src/domains/payments/utils/qonto/` | `server/src/domains/payments/utils/qonto/index.js`, the Qonto library, `server/src/domains/payments/utils/qonto/qontoSettingsController.js` | C (moved back) | _(added 2026-10-18)_ Rule 22: shared by the plugin (`coreModule('qonto')`) and the control plane |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/routes/bookingRequests.js` | T | Gate on a declared provider |
| — | `server/src/index.js` | T | Guards ask the loader; `/api/payments` mounted without `requirePlugin` |
| — | `server/src/database.js`, `server/src/schema.sql` | T | Rule 20 migration; fresh databases get the neutral table |

### 4.2 Client side (`client/src/`)

| Layer | File | Status | Responsibility |
|---|---|---|---|
| `client/src/plugins/online-payment/` | `client/src/plugins/online-payment/index.js`, `client/src/plugins/online-payment/PaymentsSettingsPage.jsx`, `client/src/plugins/online-payment/QontoConnectionCard.jsx` | C (moved) | Route and menu contribution (rule 17) |
| `client/src/plugins/sdk/` | `client/src/plugins/sdk/ui.js` | C | The generic components without the registry (rule 17) |
| `client/src/plugins/sdk/` | `client/src/plugins/sdk/index.js` | T | Exports `HelpedTextField` |
| `client/src/components/` | `client/src/components/PublicSiteOriginCard.jsx` | C | The address field and its own save (rule 15). Specific: one setting, one page |
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | Buttons from `onlinePayment`; cancellation warning (rules 9, 18) |
| `client/src/pages/settings/` | `client/src/pages/settings/TermsSettingsPage.jsx` | T | Hosts `PublicSiteOriginCard` |
| `client/src/components/` | `client/src/components/PaymentDeadlinesAlert.jsx` | T | Cancellation warning (rule 9); already hides on `remindType: null` |
| `client/src/constants/` | `client/src/constants/plugins.js`, `client/src/constants/settingsMenu.js`, `client/src/constants/roles.js` | T | Route and menu entry leave the core lists; the menu slot learns `before` |
| — | `client/src/services/settingsApi.js` | T | `saveTermsPublicSiteOrigin` |
| — | `client/src/App.jsx` | T | The core route goes |

It reuses `PageActionBar`, `StatusBadge`, `HelpedTextField` and `ErrorAlert`.

`control-plane/`: `control-plane/server/src/utils/gf.js` points at the moved files, and `control-plane/client/src/App.jsx` imports
the moved page. No behaviour change.

### 4.3 API contract

| Endpoint | Change |
|---|---|
| `GET /api/reservations/:id`, `GET /api/devis/:id` | + `onlinePayment: { provider, label } \| null` |
| `POST /api/reservations/:id/cancel` | + `paymentLinksNotDeactivated: n`, `paymentLinksWarning: string \| null` |
| `POST\|GET /api/payments/reservations/:id/payment-links`, `POST …/payment-emails`, `POST /api/payments/poll` | Same URLs; 409 `NO_PAYMENT_PROVIDER` without a provider |
| `GET /api/payments/reservations/:id/payment-links` | Rows carry `provider`, `providerLinkId`, `providerPaymentId`, `remoteCancelPending` |
| `GET /api/dashboard/payment-deadlines` | `remindType: null` without a provider |
| `POST /api/dashboard/payment-deadlines/:id/remind` | 409 `NO_PAYMENT_PROVIDER` without a provider |
| `GET /api/terms` | + `publicSiteOrigin` |
| `PUT /api/terms/public-site-origin` | New: `{ publicSiteOrigin }` → the overview, or 400 |
| `/api/payments/qonto/*`, `/api/payments/settings` | Same URLs, mounted by the plugin |
| `PUT /api/plugins/online-payment/settings` | 400 on every key |
| `/public/v1/booking-requests/:id/pay\|status` | Unchanged |

## 5. Data model

- **`payment_links`** (core):
  - `qontoPaymentLinkId` → `providerLinkId`;
  - `qontoPaymentId` → `providerPaymentId`;
  - `+ provider TEXT NOT NULL DEFAULT 'qonto'`;
  - `+ remoteCancelPendingAt TEXT`;
  - `+ cancelReason TEXT` (2026-10-18, rule 24: `'settled'` when rule 23 retired the link, else NULL;
    added by `migrations/paymentLinksProviderMigration.js` and `schema.sql`);
  - `+ idx_payment_links_provider (provider, providerLinkId)`.
- **`plugin_settings`** (`online-payment`): the 19 Qonto keys, five of them secret.
- **`app_settings`**: the 19 `qonto*` columns are dropped (2026-12-18). `publicSiteOrigin`
  stays core.
- **Migration note** in `changelog.d/migration--plugins-phase-3a-online-payment.md`.

## 6. UI / UX

- **Paramètres › Paiements en ligne:**
  - unchanged, except that « Origine publique du site » leaves it;
  - it disappears with the plugin, menu entry included.
- **Paramètres › Conditions générales:** a card « Adresse du site public » between the published
  versions and the online-booking card. One field, the help text « Sert à construire le lien vers vos
  conditions générales dans les emails, et le retour après un paiement en ligne. », and its own button
  « Enregistrer l’adresse » (the page bar saves the CGV draft). The server's refusal shows under the
  field.
- **Fiche:**
  - the two buttons follow `onlinePayment`;
  - after a cancellation that could not deactivate a link, the « Séjour annulé » message carries the
    warning.
- **Tableau de bord:**
  - with no provider, the payment cards keep their amounts and « Reporter », without « Envoyer la
    demande / Relancer »;
  - a cancellation with a link not deactivated shows the warning in the error toast.
- **Mobile:** the address card stacks the field over a full-width button at 375 px; nothing else moves.

## 7. Test plan

- [x] `money-transactions-immediate.unit.test.js` (rule 29): a second process holds the write lock; `recordStayPayment` waits and succeeds, a deferred read-then-write fails.

### Server — new tests (25)

| File | Tests | Covers |
|---|---|---|
| `stay-payment-recorder.unit.test.js` | 5 | Rules 1–3: same rows by hand and online; full; idempotent; failed capture (rollback by hand, kept online); `reservation.paid` |
| `payment-provider-interface.unit.test.js` | 6 | Rules 4–6, 20: missing member; one provider; `active()`; 409 on the endpoints; dashboard; the upgrade migration |
| `payment-link-deactivation.unit.test.js` | 7 | Rules 7–9: deactivated; refused → marked; stale link; retry; paid after cancel; failing retry; admin email |
| `plugins/online-payment/tests/phase-3a-online-payment.unit.test.js` | 7 | Rules 4, 10–16, 21: provider; routes and webhook at their URLs; settings copy and secrets; poll job; erase keeps payments; open-link blocker; a new customer has no provider |
| `payment-link-same-day-repriced.unit.test.js` (2026-10-30) | 9 | Rules 45, 46: grown / shrunk × live / `settled` retry / `amount-changed` retry give the stay of the webhook-first order, the alert reads the whole amount; earlier tick and paid acompte link unchanged; the e-mail wording |
| `deposit-link-paid-on-disabled-acompte.unit.test.js` (2026-10-30) | 8 | Rule 48: live and `amount-changed` retry re-enable the acompte; the alert wording; ledger and save keep the acompte; journal keeps its entry |
| `deposit-link-paid-on-paid-solde.unit.test.js` (2026-10-30) | 6 | Rule 49: live and `amount-changed` retry × the paid solde kept and the acompte booked on top with the excess as trop-perçu; the alert (« solde déjà perçu », « Trop-perçu de X à rembourser. », no confirmation); a later save keeps both payments |
| `payment-link-retired-then-paid.unit.test.js` (2026-10-18) | 6 | Rule 24: ticked on seeing the money → `paid`, no alert, recorder once; the recorder keeps the operator's date; settled an earlier day → kept for refund, « à vérifier »; other cancellations keep rule 8; the email wording; the `cancelReason` upgrade |
| `payment-provider-contract-doc.unit.test.js` (2026-11-01) | 2 | Rule 4: the table's `getPayment` fields equal those of `utils/paymentProviders.js`, `?` marks included, so `pending` stays required (`pending?` in the table is red); the row says an answer without it counts as in flight |

### Moved and updated tests

- The 15 Qonto suites and `payment-provider-validation`, `payment-poll-tick` moved under
  `plugins/online-payment/tests/`, with `qontoSettingsFixture` rebuilt over the plugin store;
  `settings-qonto` now tests the store.
- The neutral suites stay and use the new names and the provider stubs: `payment-links-model`,
  `payment-poll-runner`, `payment-poll-fair-use`, `payment-request-service`, `payment-request-type`.
- `plugins-phase-0`, `plugins-phase-1-sdk`, `subscription-entitlement`, `dashboard-remind-refuses-platform`
  and website-booking's `phase-2-website-booking` assert the new gates, jobs and events.
- The control plane's suites run unchanged against the moved files (87).
- Server total: 4,765.
- _(2026-10-18, rule 22)_ The Qonto suites stay under `plugins/online-payment/tests/` and import
  `server/src/domains/payments/utils/qonto/`; `control-plane/server/src/tests/console-plugin-boundary.unit.test.js` fails
  when a console file names a plugin folder of the instance.
- 2026-10-18 (rule 24): `payment-link-settled-elsewhere.unit.test.js` « paid meanwhile » now settles the bucket on an earlier day; `payment-links-model.unit.test.js` DDL gains `cancelReason`.

### Client (Vitest) — new tests (7)

- `PaymentDeadlinesAlert.payment-provider.test.jsx` (2): no « Relancer » on `remindType: null`; the
  cancellation warning.
- `PublicSiteOriginCard.test.jsx` (2): saves; shows the refusal.
- `plugins/online-payment/__tests__/module.test.js` (2): menu entry before « TVA & exercice »; route.
- `QontoConnectionCard.test.jsx` (moved, +1): no address field.
- Client total: 1,499.

### E2E (95: 94 passed, 1 skipped as before)

- `e2e/specs/plugins/online-payment.spec.js` (3): no payment request without a connected provider, and
  409; the page and its menu entry go with the plugin and come back; the address saved with the CGV,
  refused with a path.

### Manual verification

- **Shadow on :4101**, a copy of the dev database (v3.8, secrets purged):
  - upgrade: links renamed, `provider='qonto'`, settings copied;
  - plugin off: no button, dashboard without « Relancer », 409 on the endpoints;
  - erase, then reinstall.
- **Qonto sandbox, with Adrien's sandbox credentials** (Q1):
  - create a link, pay it, and check that the stay's contribs equal a manual tick;
  - cancel a stay with an open link, and check that the link is refused at Qonto;
  - cut the network during a cancellation, then check the marker and the retry.
- **375 px:** CGV page and fiche warning.

## 8. Out of scope

- **Neat** (3b) and **hourly resources** (3c). Neat's kick moves to the `reservation.paid` event in 3b.
- **A second provider.** The interface allows one; none is written.
- **A payments ledger.** Payments stay bucket flags plus `payment_links`.
- **Refunding at Qonto** a payment received on a cancelled link: the admin is told (rule 8) and refunds
  by hand.
- **Downloads:** phase 4.

## 9. Open questions

- **Q1 — Sandbox check of `cancelLink`. Resolved 2026-10-01:** Adrien connects his Qonto sandbox on the shadow instance; the manual verification of §7 runs against it.
