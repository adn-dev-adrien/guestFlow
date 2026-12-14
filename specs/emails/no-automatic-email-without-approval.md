# No automatic email without the operator's approval

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/no-automatic-email-without-approval` |
| **Created** | 2026-08-20 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Amended** | 2026-08-22 — `feature/email-auto-send-scheduler`: rule 2b, no timer at all while the switch is off |
| **Superseded** | 2026-09-21 — by [settings-rationalization rule 17b](../settings/settings-rationalization.md) (noted at the 2026-10-27 spec review) |

> **Superseded in part by settings-rationalization rule 17b (2026-09-21).** The master switch this spec
> introduced — `emailAutoSendEnabled`, the Réglages card « Envoi automatique des emails », the banner
> and the chips of the Emails page — no longer exists. Each template's own `sendMode` (`auto` |
> `manual`, every template `manual` by default) is the only thing that lets a guest e-mail leave by
> itself; `utils/autoSendPolicy` answers per template and fails closed. The goal stands and is met:
> nothing leaves without an `auto` template. Rules 1, 2, 2b, 3, 4, 7, 8 and 9 and §4–§6 describe the
> switch and are kept as history only; rules 5, 6 and 10 still hold.

> **Reviewed 2026-11-26 (spec reorganization).** Added rule 11 (the current policy and its two named exceptions, which were only in other specs); rules 1-4, 7-9 and §4-§6 stay as history of the removed master switch.

> **Amended 2026-11-30 (`outside-stay-email-log`).** The receipt of a voucher and the two bath confirmations become stored templates, named exceptions A, B and C of rule 11 (still the same three mails: only their wording moves to « Modèles »).

> **Amended 2026-11-28 (`site-quote-email`).** A fourth named exception in rule 11: the quote e-mail of a website request (`site_quote`), the only automatic e-mail that carries a payment link.

---

## 1. Context

GuestFlow can currently mail a guest with nobody in the loop. Two code paths do it:

1. **The 08:00 cron.** The per-minute tick in `scheduledTasks` (since the 2026-08-22 amendment:
   `utils/emailAutoSendScheduler`) → `utils/emailAutoSendRunner.performAutoEmailPass`
   iterates every **enabled** template whose `sendMode = 'auto'`, matches it against the day's
   reservations (anchors `start`, `depositDueDate`, `balanceDueDate`), renders it and ships it over SMTP.
   There is **no global gate**: the pass runs on every install, every day.
2. **The online-payment confirmation.** `utils/paymentEffectDeps.buildPaymentEffectDeps` wires
   `sendConfirmation` = `reservationEmailSender.buildConfirmationSender(...)`, called by the Qonto
   webhook, the 15-minute poll cron and the on-demand status poll. The moment a payment confirms a
   stay, the « Confirmation de réservation » email leaves — no review, no queue.

The operator believed a settings flag already guarded this. It does not exist. The only email switch
in Réglages is *« Notifications de réservation »* (`SettingsNotificationsSection`), which governs the
mails GuestFlow sends **to the operator** (new website devis, new iCal reservation) — not guest mail.

Today the risk is latent rather than active: every template in `defaultEmailTemplatesRegistry` ships
as `manual`, and `migrations/migratePaymentTemplatesToManual` forced the two dunning templates back to
`manual` after they shipped as `auto` by mistake. But nothing stops a template from being flipped to
« Automatique (envoi à 08:00) » in the Emails page — and the confirmation-on-payment path is
automatic *right now*, on every paid link.

This spec closes the gap for good: a guest email leaves GuestFlow only when the operator says so, or
when a settings flag explicitly authorises the automation.

## 2. Goal

No email addressed to a guest ever leaves GuestFlow without the operator's approval, unless an
explicit « autoriser l'envoi automatique » setting — off by default — has been turned on. Anything the
automation wanted to send lands in the existing « à valider » queue instead, ready to review and send
in one click.

## 3. Functional rules

1. *(Retired 2026-11-26 — the master switch was removed; see rule 11.)*
   > **Sans test** — retired rule
2. *(Retired 2026-11-26 — the master switch was removed; see rule 11.)*
   > **Sans test** — retired rule
2b. *(Retired 2026-11-26 — the master switch was removed; see rule 11.)*
   > **Sans test** — retired rule
3. *(Retired 2026-11-26 — the master switch was removed; see rule 11.)*
   > **Sans test** — retired rule
4. *(Retired 2026-11-26 — the master switch was removed; see rule 11.)*
   > **Sans test** — retired rule
5. Emails that are **not** guest mail are out of this flag's reach and keep their current behaviour:
   - operator notifications (`utils/notificationService`) — already governed by
     `notificationsEnabled` in the same Réglages page;
   - account emails (`controllers/usersController`): invitation, password reset, email verification.
     Gating those would break « mot de passe oublié ».
6. Emails sent by an **explicit operator action** are never blocked, flag or no flag: the « Envoyer »
   button on the pending list / reservation (`emailsController.send`), the acompte/solde payment
   requests (`paymentRequestService.sendPaymentRequest`, host-triggered), the cancellation notice
   (`reservationCancellationController`), and the SMTP test email (`settingsController`).
7. *(Retired 2026-11-26 — the master switch was removed; see rule 11.)*
   > **Sans test** — retired rule
8. *(Retired 2026-11-26 — the master switch was removed; see rule 11.)*
   > **Sans test** — retired rule
9. *(Retired 2026-11-26 — the master switch was removed; see rule 11.)*
   > **Sans test** — retired rule
10. A blocked email produces **no** `email_log` row. `email_log` is the record of send *attempts*;
   nothing was attempted. The queue is the record of what is waiting.

11. **Current policy (added 2026-11-26, restates what survives rule 17b).** A guest e-mail leaves by itself
   only from an enabled template whose own `sendMode` is `auto` (every default template ships `manual`, except `balance_received` and `site_quote`, the third and fourth exceptions below;
   `utils/autoSendPolicy` fails closed), and never from the payment-request templates
   (`PAYMENT_STABLE_KEYS`: a request for money is never sent by a cron). Everything else is proposed in
   « Emails à envoyer » or sent on the operator's click. Exactly four named exceptions exist, all granted
   by Adrien: the gift-voucher receipt (`specs/gift-vouchers/gift-vouchers.md` rule 23, 2026-11-15),
   `dates_unavailable_notice` (`specs/payments/payment-link-lifecycle.md` rule 44, 2026-10-30, the single entry of
   `AUTO_SEND_EXCEPTIONS`) and `balance_received` (`specs/payments/online-payment-notices.md` rule 7, 2026-11-26:
   a receipt asks the guest for nothing). Unlike the second, the third is a real mode: it ships `auto`, the
   operator can switch it to `manual` on the Emails page, and it is event-triggered (never listed by a cron).
   The fourth is `site_quote` (`specs/emails/site-quote-email.md` rules 9 and 14f, 2026-11-28): the devis of a website request, sent
   as a PDF 15 minutes after the visitor's request. It is a real mode too (`auto` by default, `manual` queues it in
   « Emails à envoyer »), and the only automatic e-mail that carries a payment link: the visitor asked for this stay and was
   offered the same link on the site a quarter of an hour earlier. In `manual` mode the link is minted only by the operator's send.
   *Amended 2026-12-13 (`specs/payments/quote-full-or-installments.md` rules 24-27):* two more named exceptions, granted by Adrien on the approved summary page: `installment_upcoming`
   (« Votre prochaine échéance », 7 days before each unpaid installment but the Acompte) and `installment_overdue` (« Rappel d'échéance », 3 days after one still unpaid). Real modes: they ship `auto`,
   the operator can set either to `manual` (they then wait in « Emails à envoyer »), they are event-triggered for the date-driven pass and sent by the 08:00 pass's own runner
   (`utils/installmentNoticeRunner`, once per installment and due date, after the morning bank read), never listed by the date-driven queue, and NOT in `PAYMENT_STABLE_KEYS`: the guest agreed to
   these dates and amounts, and the pass runs after the reconciliation so a transfer that arrived is never chased. « Exactly four » above is now six grants.
   A new exception needs Adrien's explicit grant and its own spec rule.
   *Reading, 2026-11-28 (loop R17):* the gift-voucher exception covers its whole family, so two more plugin mails also leave by themselves, each granted in its own spec: the « Mon bain »
   booking mail (`specs/gift-vouchers/gift-voucher-campaigns.md` rule 31) and the confirmation of a bath session booked from the site
   (`specs/site/site-outside-resource-booking.md` rule 17). They are mails of a purchase or booking the guest has just made themselves. « Exactly three » was the count before `site_quote`: four grants (the fourth being the quote mail above), and six mails leave
   without validation today. *Amended 2026-11-30 (`specs/emails/outside-stay-email-log.md` rules 16, 22):* those three mails — the voucher receipt (C), the « Mon bain » confirmation (B) and the session confirmation (A) —
   are now stored templates, named exceptions A, B and C: each answers the customer's own action and asks for nothing. They ship `auto` on the anchor `outsideStay`, are event-triggered (never listed by a cron, never arm the
   08:00 pass), their mode is shown and locked, and the editor's switch is the only way to stop one (a disabled template sends nothing and records nothing). The payment link of a voucher (E) asks for money: it ships
   `manual`, in `PAYMENT_STABLE_KEYS`. Rule 11 wins over any shorter formula elsewhere (« the single auto-send exception » in older notes is superseded).
   > **Sans test** — policy statement; pinned by the tests citing rules 1 and 4 and by the test that scans `AUTO_SEND_EXCEPTIONS`.

**Edge cases:**
- Flag OFF, payment confirms, client has no email on file → the pair is queued anyway; the row shows
  an empty address and the send dialog lets the operator type one (existing behaviour, rule 9 of
  `specs/emails/email-automation.md`).
- Same payment polled twice (webhook + cron) → `email_manual_queue.add` is `INSERT OR IGNORE` on the
  `(templateId, reservationId)` primary key: one row, no duplicate proposal.
- Confirmation template disabled or missing → nothing is queued (mirrors the current `no-template`
  early return of `sendReservationTemplateEmail`).
- Flag turned ON later → the cron resumes; pairs already queued stay in the queue until sent or
  acknowledged. No double send: `reservation_confirmation` is in `EVENT_TRIGGERED_STABLE_KEYS`, so
  the cron never picks it up, and the date-driven candidates are deduped against `email_log`.
- A pair the operator queued by hand (`email_manual_queue`) is shown whatever the template's send
  mode — that is the existing « deliberate resend » path, and this flag does not change it.
- Flag OFF and an `auto` template uses the `validUntil` anchor → it appears in the pending list. The
  cron never handled that anchor anyway (`skipped-unsupported-anchor`), so this is a strict gain.
- Flag OFF, SMTP not configured → nothing changes: the pass returns before touching SMTP.

---

## 4. Architecture

> _Superseded by settings-rationalization rule 17b: the switch, its column and its UI were removed on 2026-09-21._

> **Fat backend, thin frontend.** The decision « may this email leave? » is a single server-side
> predicate (`server/src/domains/emails/utils/autoSendPolicy.js`). The client only renders the flag's consequences: a switch, a
> banner, a chip. The `autoSendBlocked` badge shipped to the Emails page is computed on the server,
> not recombined in React from two payloads.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/emails/routes/` | `server/src/domains/emails/routes/emails.js` | — | (none — controller wiring already passes `settingsModel`) |
| `server/src/domains/settings/controllers/` | `server/src/domains/settings/controllers/settingsController.js` | T | New `emails` group (`autoSendEnabled` → `emailAutoSendEnabled`); adds the column to `BOOLEAN_INT_COLUMNS`; re-syncs the scheduler whenever that column is written, so the switch needs no restart (rule 2b) |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailsController.js` | T | `pending()` passes `includeAutoTemplates: !autoSendAllowed()` to the model and returns `autoSendEnabled` in the payload |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailTemplatesController.js` | T | `list()` decorates each row with `autoSendBlocked` (enabled + `sendMode = 'auto'` + flag OFF) |
| `server/src/domains/settings/models/` | `server/src/domains/settings/models/settingsModel.js` | T | New non-secret column + default `0` + `emailAutoSendEnabled()` accessor + `autoSendEnabled` in the `emails` group of `read()` |
| `server/src/domains/emails/models/` | `server/src/domains/emails/models/emailLogModel.js` | T | `listPending({ includeAutoTemplates })` — the four UNION branches switch `t.sendMode = 'manual'` to `t.sendMode IN ('manual', 'auto')` |
| `server/src/middleware/` | — | — | (none) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/autoSendPolicy.js` | C | Single source of truth: `autoSendAllowed(settingsModel)`. Pure, injectable, unit-tested |
| `server/src/domains/settings/utils/` | `server/src/domains/settings/utils/settingsResponse.js` | T | New `emails: { autoSendEnabled }` block in the settings payload |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailAutoSendRunner.js` | T | Guard at the top of `performAutoEmailPass` → `{ blocked: true, … }` when the flag is OFF |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailAutoSendScheduler.js` | C | Owns the 08:00 timer and its whole lifecycle (`syncWithSettings` / `start` / `stop` / `tick` / `runPass`). The timer exists only while the flag is ON (rule 2b) |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/reservationEmailSender.js` | T | New `buildGatedConfirmationSender` — sends or queues depending on the flag. Lives here, next to `buildConfirmationSender`, because this module injects every dependency and is therefore unit-testable |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/paymentEffectDeps.js` | T | Wires the real models into the gated sender (no logic of its own) |
| `server/src/scheduledTasks.js` | `server/src/scheduledTasks.js` | T | Hands the 08:00 pass to `emailAutoSendScheduler`: a single `syncWithSettings({ boot: true })` replaces the unconditional `setInterval`, and the pass, its day-guard and its in-progress lock move out with it |
| `server/src/database.js` | `server/src/database.js` | T | Idempotent `tryAddAppSettingsCol('emailAutoSendEnabled', … NOT NULL DEFAULT 0)` |

**Notes:**
- `autoSendPolicy` is deliberately one small module rather than an inline `settings.emailAutoSendEnabled`
  check at four call sites: the rule « what counts as an automatic send » must have exactly one home.
- `emailAutoSendScheduler` is a module and not a flag inside `scheduledTasks` because a timer that
  starts and stops needs an owner: something has to hold the handle, and `settingsController` has to
  reach it without reaching into the whole scheduled-tasks bundle. Injectable (`settingsModel`, `now`,
  `run`) so its lifecycle is unit-testable without registering a real interval.
- No new dependency.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | ~~`client/src/pages/SettingsPage.jsx`~~ | T | New `emails` group in the draft/dirty/save plumbing; renders the new section |
| `client/src/pages/` | `client/src/pages/EmailTemplatesPage.jsx` | T | Warning banner while automatic sending is off; warning chip on each `autoSendBlocked` row; helper text on the mode selector |
| `client/src/components/` | ~~`client/src/components/SettingsEmailAutomationSection.jsx`~~ | C | « Envoi automatique des emails » card: master switch + explanation of what OFF means |
| `client/src/hooks/` | — | — | (none) |
| `services/` | — | — | (none) |
| `client/src/utils/` | — | — | (none) |
| `client/src/constants/` | — | — | (none) |
| `styles/` | — | — | (none) |
| `client/src/services/emailsApi.js` | — | — | (none — existing `/settings` and `/email-templates` calls) |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `PageActionBar`, `ResponsiveTable`, `FormDialog`, `EmailPendingList`, MUI `Card`/`Switch`/`Alert`/`Chip` | All pre-existing. |
| **Created (new generic)** | — | None. |
| **Specific (kept feature-local)** | `SettingsEmailAutomationSection` | Follows the established one-card-per-settings-group pattern (`SettingsNotificationsSection`, `SettingsReservationLockSection`, `SettingsVatSection`…). Generifying « a settings card with a switch » across those seven near-identical sections is a worthwhile sweep, but it belongs to the design-system spec, not here. |

### 4.3 API contract

| Method | Endpoint | Request body | Response | Notes |
|---|---|---|---|---|
| GET | `/api/settings` | — | `{ …, emails: { autoSendEnabled: boolean } }` | New group; auth required |
| PUT | `/api/settings` | `{ emails: { autoSendEnabled: boolean } }` | Updated settings | Partial-group semantics, like every other group |
| GET | `/api/emails/pending` | — | `[{ … }]` (unchanged array) | Now includes due `auto` templates while the flag is OFF. The array shape is deliberately kept: the dashboard widget and `EmailPendingList` consume it directly, and no client needs the flag here — the templates list already carries `autoSendBlocked` |
| GET | `/api/email-templates` | — | `[{ …, autoSendBlocked: boolean }]` | Server-computed badge |

Auth: all three sit behind the existing session middleware. No new error shape.

---

## 5. Data model

> _Superseded by settings-rationalization rule 17b: the switch, its column and its UI were removed on 2026-09-21._

One new column on `app_settings`:

```sql
ALTER TABLE app_settings ADD COLUMN emailAutoSendEnabled INTEGER NOT NULL DEFAULT 0;
```

Added through the existing idempotent `tryAddAppSettingsCol` helper in `server/src/database.js`.

- **Default for existing rows:** `0` (OFF). Deliberate: the safe default is « ask me », and the
  operator has asked for exactly that. This *is* a behaviour change on upgrade — templates currently
  in « Automatique » stop sending on their own and start appearing in the validation queue.
- **Backfill:** none.
- **Data impact:** no existing record is modified, no email history is touched. Nothing can be lost —
  the worst case is an email waiting in the queue instead of having left.
- **CHANGELOG:** ships a `Migration` note stating the new column, the OFF default and its consequence.

## 6. UI / UX

> _Superseded by settings-rationalization rule 17b: the switch, its column and its UI were removed on 2026-09-21._

### Réglages — new card « Envoi automatique des emails »

Placed directly after « Notifications de réservation », so the two email switches read as a pair
(one for *my* mail, one for *guest* mail).

```
┌──────────────────────────────────────────────────────────────┐
│ Envoi automatique des emails                                 │
│ Par défaut, GuestFlow ne fait que PROPOSER les emails :       │
│ ils attendent votre validation dans « Emails à envoyer ».    │
│                                                              │
│ [ ○——] Autoriser GuestFlow à envoyer les emails sans          │
│        validation                                            │
│                                                              │
│ ⚠ Activé, les modèles en mode « Automatique » partent seuls  │
│   à 08:00, et la confirmation de réservation part dès qu'un  │
│   paiement en ligne est confirmé.                            │
└──────────────────────────────────────────────────────────────┘
```

The warning line renders only when the switch is ON — off, the card is calm and states the default.

### Page Emails — banner + chip

While the flag is OFF **and** at least one enabled template is in « Automatique » mode, a
`<Alert severity="warning">` sits under the `PageActionBar`:

> **L'envoi automatique est désactivé.** Les modèles en mode « Automatique » ne partent pas seuls :
> ils vous sont proposés dans « Emails à envoyer ». *[Modifier ce réglage]*

The link navigates to `/settings`. The « Mode » chip is **repainted rather than doubled**: an
affected row shows « Auto désactivé » (`warning`) instead of « Auto » (`success`) — one chip that
tells the truth beats two that disagree. One `sendModeChip(row)` helper renders it for both the
desktop table and the mobile card, so the two cannot drift. The mode selector in the edit dialog adds
« L'envoi automatique est désactivé dans les Réglages — cet email sera proposé, pas envoyé. »

The « Emails à envoyer » caption also changes while the flag is OFF, since « Modèles en mode manuel »
would then be false: it says the automatic ones are being proposed there too.

### Pending list

No visual change. An `auto` template proposed because the flag is OFF is indistinguishable from a
`manual` one — that is the point: one list, one habit, one click.

### Responsive behaviour

- **`xs` (≤600px):** the settings card keeps the shared `p: { xs: 2, sm: 3 }` rhythm; the switch label
  wraps onto two lines under the control (MUI `FormControlLabel` default) and stays a ≥44×44px target.
  The Emails-page banner is full-width with its action link stacked below the text.
- **`md` (~900px):** banner text and link sit on one line.
- **`lg` (≥1200px):** unchanged from `md`.
- No horizontal scroll is introduced at any breakpoint.

### Sticky action bar

Both pages already render `PageActionBar` (Réglages: title + Save/Cancel; Emails: title + « Nouveau
modèle » + « Historique »). No change to either bar.

## 7. Test plan

### Server unit tests (39 added, suite at 3497 — +5 net by the 2026-08-22 amendment, suite at 3528)

- [x] `tests/auto-send-policy.unit.test.js` (C) — accessor ON/OFF, raw-column fallback, missing
      column, a settings model that throws: everything short of an explicit yes reads as no.
- [x] `tests/email-auto-send-runner.unit.test.js` (T) — flag OFF → `{ blocked: true }`, zero sends,
      zero `email_log` rows, SMTP transport never even built; same fixture sends once allowed; a
      settings model that never heard of the switch sends nothing.
- [x] `tests/email-auto-send-scheduler.unit.test.js` (C) — rule 2b's lifecycle: nothing is scheduled
      while the flag is OFF; booting with it ON registers the timer but staggers the first pass;
      authorising mid-day starts it and runs today's pass at once; a second sync neither duplicates
      the timer nor re-runs the pass; revoking clears it; the pass runs once per local day and never
      before 08:00; a blocked pass gives the day back and shuts the scheduler down.
      *(Replaces `email-auto-send-blocked-log.unit.test.js`, which tested the retry cadence rule 9 no
      longer has.)*
- [x] `tests/email-log-model.unit.test.js` (T) — `includeAutoTemplates` surfaces due `auto`
      templates across all four anchors (`start`, `validUntil`, `depositDueDate`, `balanceDueDate`),
      keeps the sent/acknowledged dedup, and never resurrects a disabled template.
- [x] `tests/confirmation-email-gate.unit.test.js` (C) — payment confirmation: sent when authorised;
      queued and never sent when not; queued once when the webhook and the poll race; not queued at
      all when the template is missing or disabled; a queue failure never breaks the payment flow.
- [x] `tests/emails-controller.unit.test.js` (T) — `pending()` merges the auto candidates only while
      the flag is OFF; `send()` still ships an `auto` template on the operator's click.
- [x] `tests/email-templates-controller.unit.test.js` (T) — `autoSendBlocked` is true only for
      enabled + `auto` + flag OFF, and a missing settings model reads as blocked.
- [x] `tests/settings-email-auto-send.unit.test.js` (C) — default OFF on a fresh DB *and* on one that
      predates the column; upsert round-trip; other settings untouched.
- [x] `tests/settings-controller-email-auto-send.unit.test.js` (C) — the `emails` group coerces to
      0/1 at the HTTP boundary; partial saves never rewrite the column; writing the switch re-syncs
      the scheduler, and saving any other section leaves it alone.
- [x] `tests/payment-dunning-emails.unit.test.js` (T) — its fake settings now authorise the cron
      explicitly, since that suite describes what the pass does once allowed.

### Client tests (16 added, suite at 1082)

- [x] `components/__tests__/SettingsEmailAutomationSection.test.jsx` (C) — default OFF, the
      consequences warning appears only when ON, toggling both ways, disabled while saving.
- [x] `pages/__tests__/SettingsPage.emailAutomation.test.jsx` (C) — hydration from the server, a
      payload without the `emails` group falling back to OFF, and a save that sends **only**
      `{ emails: { autoSendEnabled } }`.
- [x] `pages/__tests__/EmailTemplatesPage.test.jsx` (T) — « Auto désactivé » replaces « Auto », the
      banner appears only when a template is actually blocked, its button navigates to `/settings`,
      the queue caption explains itself, and the edit dialog carries the helper text.

### E2E

- [x] `npm run test:e2e` — 65 passed, 1 skipped (no change needed; the suite covers the settings
      round-trip generally).

### Manual UI verification (2026-08-20, dev server + Playwright-driven browser)

- [x] Réglages: the switch is OFF on load; the consequences warning appears only when it is ON.
- [x] Emails page with a template flipped to « Automatique »: warning banner, « Auto désactivé »
      chip, self-explaining queue caption, helper text in the edit dialog.
- [x] The queue actually changes hands — for a date-driven pair: manual/OFF → proposed;
      auto/OFF → still proposed; auto/ON → gone (the cron owns it); back to OFF → proposed again.
- [x] The **real** 08:00 pass against the **real** dev database (with a spy transport, so nothing
      could leave): `{ blocked: true }`, zero send attempts, `email_log` untouched.
- [x] Mobile (390 px): no horizontal scroll on either page; the card and banner stack cleanly.
- [ ] **Not verified end to end:** the confirmation email on a genuinely confirmed Qonto payment —
      that path needs a real payment. It is covered by `confirmation-email-gate.unit.test.js`.

## 8. Out of scope

- Gating operator notifications or account emails (rule 5) — they have their own switch, or must
  never be gated at all.
- A per-template override of the global flag. One switch, one rule.
- Removing the « Automatique » mode or the 08:00 cron entirely.
- Logging blocked emails as a new `email_log` status — the queue is the record (rule 9).
- Push notifications, which are not email and are governed by their own per-user preferences.

## 9. Open questions

- Q: Should the confirmation-on-payment email be exempt, since the guest has just paid and expects a
  receipt?
  - A (2026-08-20): **No.** It is blocked like any other guest email and lands in the validation
    queue. The operator explicitly chose « tous les mails clients ».
- Q: What happens to an email the automation wanted to send?
  - A (2026-08-20): It goes to the « à valider » queue — one click to send, nothing lost.
- Q: Keep the « Automatique (envoi à 08:00) » mode in the templates UI?
  - A (2026-08-20): Yes, kept and selectable, but flagged with a visible warning while the global
    flag is OFF.
- Q: While automatic sending is off, should the 08:00 pass still be scheduled and simply do nothing?
  - A (2026-08-22): **No** — rule 2b. OFF means nothing is scheduled at all. That decision covers the
    cron and only the cron: the « à valider » queue keeps proposing due `auto` templates (rule 3), a
    confirmed payment keeps queueing its confirmation (rule 4) and the Emails page keeps its banner
    (rule 8). Those propose — they never send, and they only ever run on a request the operator made.
- Q: Is any guest e-mail exempt from the gate?
  - A (2026-11-15, Adrien): **One, and only one:** the gift-voucher receipt (`specs/gift-vouchers/gift-vouchers.md` rule 23).
    It is sent automatically when a voucher sold on the website is issued, because it is the receipt of a
    payment the buyer has just made — it carries the amount, the expiry and the link to the voucher, never the
    code, and it leaves through `ctx.mail.send`, outside the stay-bound queue. A failed send is retried by a job
    and flagged « Mail non parti ». The booking confirmation stays gated (answer of 2026-08-20 above).
