# Out-of-stay e-mails in the e-mail history

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/outside-stay-email-log` |
| **Created** | 2026-11-30 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Mock-up** | [`2026-11-30-outside-stay-email-log.html`](../../docs/specs/2026-11-30-outside-stay-email-log.html) |

---

## 1. Context

Every e-mail tied to a stay is recorded in `email_log` and shown on « Historique des emails »
(`/emails/historique`). The e-mails that belong to **no stay** are not:

| # | E-mail | Sent by | Today |
|---|---|---|---|
| A | Session booked and paid on the website | `hourly-resources/publicSessionService.js` `sendConfirmation` (auto) | fire-and-forget, failure swallowed (`.catch(() => {})`), **no trace at all** |
| B | « Mon bain » — a bath booked with a gift voucher | `gift-vouchers/useService.js` `sendConfirmation` (auto) | same: **no trace, failure swallowed** |
| C | Gift voucher receipt (PDF) after an online purchase | `gift-vouchers/receipt.js` `deliver` (auto) | `mailSentAt` / `mailError` on the voucher, 3-day automatic retry, « Mail envoyé » movement — **not in the history** |
| D | Gift voucher « Renvoyer le mail » | `gift-vouchers` admin resend (operator click) | as C |
| E | Gift voucher payment-link e-mail (sale with outcome `link`) | `gift-vouchers/controllers/adminController.js` `sendLink` (operator click) | error shown on the click, **no trace** |
| F | `visit_payment_request` — payment link of a counter visit | core `utils/standaloneSaleLinks.js` `emailLink` (operator click) | recorded in `email_log` with `saleRef`, **but hidden**: `emailLogModel.history()` inner-joins `reservations` |

Plugins send through `ctx.mail.send` (`plugins/sdk/createContext.js`), which writes nothing to
`email_log`. Consequence seen on 2026-11-30: a visitor can book a bath on the website and never receive
the confirmation, and nothing in GuestFlow says so.

## 2. Goal

The operator sees every e-mail sent to a customer — with or without a stay — in « Historique des
emails », knows when one failed, can send it again, is warned when an automatic one fails, and edits the
text of each of these e-mails on « Modèles », like every other e-mail.

## 3. Functional rules

### Recording

1. **Every customer e-mail without a reservation is recorded in `email_log`** at each attempt, sent or
   failed: subject, text body, recipient, time, status, error. Mails A–F are in scope. Staff-account mails
   (`accountMailer`, users) and the operator's own notifications stay out.
2. **The core records, not the plugin.** `ctx.mail.send` gains an optional `record` argument:
   `{ kind, label, mailKey, saleId?, ficheUrl?, clientLabel?, placeLabel? }`. With `record`, the core writes the row
   (then throws as today on failure); without it, nothing changes. A plugin cannot write `email_log` itself.
   The contract is checked before anything leaves: `kind`, `label`, `mailKey` are required, `saleId` must be an integer, a `kind` that belongs to the core (`visit-payment-request`) is refused,
   only the keys of the contract (and `automatic?`, rule 4) travel, and a plugin cannot name the row's `templateId` (`sendTemplate` sets it from the stable key). A recording that throws
   is logged and swallowed: it never turns a sent mail into a failure, nor hides the error of a mail that did not leave.
   - `kind` — stable slug of the mail (`session-booking`, `voucher-use`, `voucher-receipt`, `voucher-link`).
   - `label` — French name shown in the « Modèle » column, stored on the row (it survives the plugin's removal).
   - `mailKey` — the message's identity (`session-booking:<order ref>`, `gift-voucher-use:<use id>`,
     `gift-voucher:<voucher id>`, `gift-voucher-link:<order id>`), the same key the plugins log today.
   - `saleId` — the standalone sale the mail belongs to (A, B; F through its existing `saleRef`) → `saleRef`.
   - `ficheUrl` / `clientLabel` / `placeLabel` — where the row leads, whose it is and the words of « where » (« Séance du 12/12/2026 », « Bon n° 2026-014 », « Commande de bon »), as the plugin shapes them.
     *(`placeLabel` added at implementation, 2026-11-30: the number of a voucher cannot be derived from a sale by the core.)*
3. **Labels** are the template names (rule 16): A « Confirmation de séance » · B « Confirmation Mon bain » ·
   C and D « Bon cadeau » · E « Lien de paiement du bon » · F « Lien de paiement d'un passage ». Every
   recorded row carries its `templateId`.
4. **No repeated failures.** An **automatic** retry (`record.automatic: true`) that fails with the same error as the latest failed row
   of the same `mailKey` writes no new row (same dedup as stay mails, `emailLogModel` failed-row check).
   A success always writes its row, and so does an operator's resend that fails again: a click is never swallowed (row and fiche line).
5. **Fiche history line.** A recorded mail with a `saleRef` adds a line to the passage fiche
   (`standalone_sale_history`): « {label} envoyé à {email} » or « {label} : échec de l'envoi à {email} ».
   F already writes its success line; it gains the failure line. The voucher fiche keeps what it shows
   today (« Mail envoyé » movement, the `mailError` flag): no new movement kind on its append-only table.

### History page

6. Out-of-stay rows are listed **with** stay rows, newest first, same columns. « Modèle » shows the
   `label`; the caption under it shows `clientLabel · {where}`, where is the row's `placeLabel` (« Séance du 12/12/2026 » from the plugin, « Vente du 12/12/2026 » for a counter sale,
   « Bon n° 2026-014 » or « Commande de bon »; for the link of a visit, read from its sale) — a link to `ficheUrl` when there is one (E has no fiche
   until the order is paid: plain text).
7. **Filters.** « Statut » applies to every row. « Modèle » lists every template, the five out-of-stay ones
   included — one entry per mail (decision 2026-11-30); it is the existing picker (`GET /api/email-templates?view=picker`), which already lists them: no `filters.models` was added to the history payload. « Réservation # » set → only that stay's rows, as today.
8. « Voir l'email » shows the stored subject and body, as for any row.

### Sending again

9. **« Renvoyer » on an out-of-stay row** opens a confirmation « Renvoyer « {label} » à {email} ? » —
   the same address, not editable (decision 2026-11-30) → `POST /api/emails/history/:id/resend`. The core hands the row to the
   **owner of its `kind`**, which re-sends with current data through its own path (so the voucher keeps
   its PDF, the link its current state) and records a new row. Success → toast « Email renvoyé à {email}. »
10. **Owners register themselves:** `ctx.mail.onResend(kind, async ({ mailKey, to, row }) => …)` (plugins);
    the core owns `visit_payment_request`. The handler may refuse with a French sentence, shown in a toast:
    the link is no longer open (« Le lien n'est plus ouvert. »), the voucher is used, expired or cancelled
    (existing gift-vouchers rule 48 message), the order no longer exists.
11. « Renvoyer » is **disabled, focusable, with the reason as tooltip** when nobody owns the kind any more
    (plugin deactivated or removed): « Module désactivé — renvoi impossible ».
12. **No automatic retry is added** (decision 2026-11-30). A and B fail once, and stay « Échec » until the
    operator sends them again. C keeps its existing 3-day automatic retry.

### Warning the operator

13. **An automatic mail that fails for good notifies the operator** — push on `online-sales` (« Bons
    cadeaux et séances en ligne ») and e-mail to the notification address, through `notifyOperator`:
    - A, B: at the failure (no retry follows).
    - C: when the 3-day retry window closes without a success — not at each attempt (once per voucher: `gift_vouchers.mailGaveUpAt`, backfilled at the migration for the receipts whose 3-day window is already over, so no old voucher is announced — one still inside its window keeps being retried; a voucher whose last attempt left no failure — template switched off, no address — is closed without a notice).
    - Title « Mail non envoyé »; body « {label} pour {client}, {date} — à renvoyer depuis l'historique des
      emails. »; url `/emails/historique?status=failed`.
14. D, E, F are operator clicks: their error is already shown on the click; no notification. A failed click on a voucher whose receipt had already left
    (D, or « Renvoyer » of the history) records `mailError` only: `mailSentAt` stays, so the retry job and the window notice of rule 13 never wake for it.
    The notification URL `/emails/historique?status=failed` opens the history already filtered on « Échec » (the page reads `?status=`).

### Retention

15. An out-of-stay row is kept **30 days after it was sent**, then purged by the existing rolling purge
    (decision 2026-11-30). This replaces today's rule for `saleRef` rows (sale date + 3 days), which dropped the
    confirmation of a session booked weeks ahead before the session happened. The fiche history line
    (rule 5) and the voucher's own trace are permanent.

### Editable templates (added 2026-11-30, Adrien)

16. **A, B, C/D and E become stored templates**, seeded on startup like the others
    (`defaultEmailTemplatesRegistry.js`), FR and EN, **with today's wording as default text**:
    | stableKey | Name | Owner (`PLUGIN_OF_TEMPLATE`) | Mode shown, locked |
    |---|---|---|---|
    | `session_booking_confirmation` | Confirmation de séance | `hourly-resources` | Automatique |
    | `voucher_use_confirmation` | Confirmation Mon bain | `gift-vouchers` | Automatique |
    | `voucher_receipt` | Bon cadeau | `gift-vouchers` | Automatique |
    | `voucher_payment_link` | Lien de paiement du bon | `gift-vouchers` | Manuel (demande d'argent) — joins `PAYMENT_STABLE_KEYS` |
    *(2026-12-10, loop 2 r3 emails-d2: the badge says the mode only; the « Quand » — « À la réservation en ligne », « À l’achat du bon » — says the moment, see guest-email-texts-made-simple rule 43.)*
    F (`visit_payment_request`) already is a template. A template whose plugin is absent is not listed (existing rule).
17. **The plugin computes, the core renders.** The plugin hands the core the facts of the mail (variables and
    conditions below); the core renders the stored template, dresses the letter, sends, records (rule 2).
    No plugin keeps a hard-coded text: `sessionMail.js`, `useMail.js` and the text part of
    `mailTemplate.js` are removed.
18. **Variables.** Prose is free; what is computed arrives ready, one variable per fact, never a price
    calculated in the template. Each name is scoped to its template (chips), validated by the one token
    validator (unknown name refused on the field, as today). A name belongs to an out-of-stay template only if it really receives it: the house names the renderer always supplies
    (`companyPhone`, `senderName`, `hasCompanyPhone`), what its sender adds (`companyName` for A and B, `clientFirstName` for F) and the entries that list the template; the stay's guest and property names
    (`clientFirstName`/`clientLastName`/`clientFullName`, `propertyName`, `propertyWithArticle`, `companyEmail`, `clientHasEmail`) render empty there and are refused, by the chips and by the validator of these templates alike (stay templates are validated as before):
    - Session (A, B): `{{resourceName}}`, `{{sessionDate}}` (12/12/2026), `{{sessionWhen}}` (« samedi 12 décembre 2026, de 18:00 à 20:00 »),
      `{{sessionPeople}}` (« 2 personnes »), `{{sessionRecap}}` (the paid lines, one per line; for B, the lines that follow « Réglé par le bon cadeau n° … »), `{{companyAddress}}` + `hasCompanyAddress`, `{{companyName}}`.
    - *2026-12-07 (session-confirmation-warm-and-calendar.md):* for A and B the list above is amended — the two mails open on `{{clientFirstName}}` and read `{{sessionDayLabel}}`, `{{sessionStartLabel}}`, `{{sessionProvided}}`, `{{routeUrl}}`, `{{cgvUrl}}`… (rule 5 of that spec); the former variables stay supplied.
    - Mon bain (B) adds `{{voucherTitle}}`, `{{voucherNumber}}`, `{{sessionIncluded}}` (what the session includes, one `- line` each) and `hasSessionPeople` (a use may carry no people: « Le …, pour N personnes » loses its second half).
    - Voucher (C): `{{voucherTitle}}`, `{{voucherParties}}` (« Pour Marie de la part de Paul ») + `hasVoucherParties`,
      `{{voucherMessage}}` + `hasVoucherMessage`, `{{voucherCode}}`, `{{voucherIncluded}}`, `{{voucherValidUntil}}`,
      `{{voucherLink}}` + `hasVoucherLink`, `{{voucherRecap}}` (payment recap with VAT) + `hasVoucherRecap` (not for an offered voucher).
    - Payment link (E): `{{voucherLabel}}`, `{{paymentLink}}`, `{{termsLink}}` + `hasTermsLink`.
19. **Language — every out-of-stay mail goes in the customer's language** (added 2026-11-30, Adrien).
    - A and B: the connector already states the page's language (`lang`) on every public call
      (`publicSessionController.js`, `publicUseController.js`) but the services forget it. `confirm` now
      **stores it on the order** (`resource_session_orders.language`, `gift_voucher_uses.language`, `fr` | `en`,
      default `fr`), and the confirmation leaves in that language — including when the payment arrives later
      (webhook) and on « Renvoyer ».
    - C and E keep following the language the voucher order already carries.
    - F keeps following the client's `emailLanguage`.
    - The facts are built **for the side the core really uses**: `sendTemplate`'s `vars` / `flags` may be a function `(usedLang) => ({ vars, flags })`, called once the core has chosen the side — a template whose English side is empty falls back to French, and its facts with it (never French prose around English facts).
    - The facts are said in the mail's language: dates (« Saturday 5 December 2026, from 18:00 to 20:00 »),
      people (« 2 people »), names of the resource, add-ons and recap lines through the translation
      catalogue (`translationResolver.forLang('en')`, French when no English name exists — same fallback as
      the site), amounts by `emailMoney`. The back-office, the fiche history and the operator's notices stay French.
    - An English template side left empty → the mail leaves in French rather than not at all, for these
      automatic answers (A, B, C); E and F keep refusing `ENGLISH_VERSION_MISSING` on the click, as today.
20. **Disabled template.** The editor's switch applies: a disabled A, B or C is not sent and nothing is
    recorded; the editor says it under the switch: « Désactivé : le client ne reçoit pas ce mail. » A
    disabled E refuses the operator's click « Le modèle de l'e-mail est désactivé. » (as F today). A disabled C is not retried (its voucher is closed at once, « Renvoyer » stays), and nobody is told it failed.
21. **« Modèles » page.** A new group « Bain et bons cadeaux » (« Envoyés à la réservation ou à l'achat,
    hors séjour ») — a *moment* of the page's timeline; « Textes des emails » is untouched — lists the five templates (A, B, C, E, F). The preview uses **sample facts** (« Exemple »:
    a bath on the next Saturday 18:00–20:00 for 2, a 120 € voucher) since there is no stay to read.
    *2026-12-02 ([guest-email-texts-made-simple.md](guest-email-texts-made-simple.md) rule 55):* « Textes des
    emails » is no longer untouched — each of these emails has its own section there (`template-<id>`),
    previewed on the same sample facts; a click on its row in « Modèles » opens it.
22. **Named exceptions.** A, B, C join the named exceptions of
    `no-automatic-email-without-approval.md` rule 11: they answer the customer's own action and ask for nothing.
23. **No text change at the switch.** Rendering each seeded default with the facts of a fixture gives,
    byte for byte, what today's renderer gives (a test per template, against an oracle that is the former renderers copied verbatim, `gift-vouchers/tests/outsideMailLegacy.oracle.js`; it caught « The voucher code **:** » — the English template had lost the space before the colon), so the release changes nothing a
    customer reads.
    *2026-12-07 (session-confirmation-warm-and-calendar.md):* the byte-for-byte oracle no longer applies to A and B — their defaults are warm now (`session-confirmation-warm-text.unit.test.js` pins the new texts); it still holds for C, D and the other templates.

24. **A reservation never receives them** (added 2026-11-30, review). The five templates are written for a sale or a passage: the stay's « Envoyer un email » and « Créer un email » dialogs ask `GET /api/email-templates?view=stay-picker`, which leaves them out
    (the history's « Modèle » filter, `?view=picker`, and the « Modèles » page keep them), and `preview`, `send` and `queue` of a reservation refuse them with 409 `TEMPLATE_NOT_FOR_STAY`,
    « Ce modèle ne s'envoie pas pour un séjour. ». « Renvoyer » of « Mon bain » is refused « La séance est annulée. » once its passage is cancelled, as A is.

26. **A sixth mail of no stay: « Annulation de séance »** (added 2026-12-10, [stay-confirmation-calendar-invitation.md](stay-confirmation-calendar-invitation.md) rules 9-11). `session_cancellation_notice` (kinds `session-cancellation` for a site order, `voucher-use-cancellation` for « Mon bain », mail keys `session-cancellation:<order ref>` and `gift-voucher-use-cancellation:<use id>`) is recorded, listed under « Bain et bons cadeaux » and sent again by « Renvoyer » (the order or the use as recorded, the booking being gone); it is `manual`, owned by both plugins, and leaves only on the operator's tick when a confirmation of the session was sent. Tests: `session-cancellation-template.unit.test.js`, `session-cancellation-invitation.unit.test.js`, plugin tests `session-cancellation-mail`.
25. **A session confirmation is re-sent with the live slot** (added 2026-12-09, December loop). « Renvoyer » of A (« Confirmation de séance ») and B (« Confirmation Mon bain ») says the date, the hours and the party **as the booking stands now** — « Prolonger » in « Mon bain », a move or a party change on the fiche — in the mail and in its calendar invitation, under the same event `uid` (the calendar updates the event instead of moving it back to the slot first booked). The order's or the use's recap lines stay those of the sale. The confirmation the team sends from the fiche (`session-booking:booking-<id>`) is re-sendable from the history too: the owner accepts that key and sends it again through the same path (refused « La séance est annulée. » once the sale is cancelled). Test: `session-resend-live-slot.unit.test.js`, `voucher-use-resend-live-slot.unit.test.js`.

**Edge cases:**
- Operator edits a template and removes `{{sessionRecap}}` → allowed (prose is free); the mail leaves without it.
- SMTP not configured → the row is recorded « Échec » with « Envoi d'email non configuré », the
  notification (rule 13) is sent by push only (`notifyOperator` skips its own e-mail).
- Visitor's address rejected by the server (bounce after acceptance) → not detected; out of scope.
- The session or voucher is cancelled after the mail → the row stays; « Renvoyer » is refused by the owner.
- Two operators click « Renvoyer » at once → two sends, two rows (as for a stay mail today).
- A plugin built for an older SDK calls `ctx.mail.send` without `record` → sends as today, unrecorded.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/database.js` | `server/src/database.js` | T | Idempotent migration `email_log_outside_stay_v1`: adds `kind`, `label`, `mailKey`, `ownerPluginId`, `clientLabel`, `placeLabel`, `ficheUrl` (+ an index on `mailKey`) |
| `server/src/domains/emails/models/` | `server/src/domains/emails/models/emailLogModel.js` | T | `insert` takes the new columns; `history()` LEFT JOINs reservations and returns out-of-stay rows; failed-row dedup by `mailKey`; purge rule 15; `findById` for resend |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/outsideStayMailLog.js` | C | Records one out-of-stay attempt (row + fiche history line, rule 5) and keeps the `kind → resend handler` registry (rules 2, 4, 10) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js` | T | Seeds the four templates FR + EN (rule 16), `PLUGIN_OF_TEMPLATE`, `EVENT_TRIGGERED_STABLE_KEYS`, `PAYMENT_STABLE_KEYS` + `voucher_payment_link` |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/outsideMailTemplates.js` | C | The five keys, the three automatic ones, and `renderOutsideMail` (the core renders a stored template from a plugin's facts; French fallback or refusal on an empty English side) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/templateTokens.js` | T | The variables and conditions of rule 18, scoped to their own template (`templates`) under the chip section `outside` (`SECTIONS`, the « Textes des emails » list, is unchanged) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailTimeline.js`, `server/src/domains/emails/utils/templateWhen.js` | T | The moment « Bain et bons cadeaux » of the « Modèles » timeline, the names and the « Quand » of the five |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/outsideMailSamples.js` | C | Sample facts for the preview of the five templates (rule 21) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailDraftPreview.js` | T | Out-of-stay templates preview on sample facts, not a stay |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailTemplatesController.js` | T | Locked mode labels of rule 16, `disabledHint` (rule 20), the mode of A, B, C refused 409 `SEND_MODE_LOCKED` |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/standaloneSaleLinks.js` | T | `emailLink` records through `outsideStayMailLog`, failure history line, registers the `visit_payment_request` resend |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailsController.js` | T | `history` shapes out-of-stay rows (label, caption, link, `resendable` + reason); `resendOutsideStay` (rules 9–11) |
| `server/src/domains/emails/routes/` | `server/src/domains/emails/routes/emails.js` | T | `POST /history/:id/resend` |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/version.js` | T | `ctx.mail.send({ record })`, `ctx.mail.sendTemplate({ stableKey, to, lang, vars, flags, attachments, record, onEnglishMissing })` → `{ sent, skipped? }` (rule 17), `ctx.mail.onResend(kind, handler)`; SDK **2.51.0** (MINOR, added entry points); `server/src/plugins/sdk/registry.js` keeps `resendHandlers`; the core module `emailMoney` (`server/src/plugins/sdk/coreModules.json`, `server/src/plugins/sdk/coreModuleHistory.json`) lets a plugin write an English amount |
| plugin | `server/src/plugins/hourly-resources/publicSessionService.js`, `server/src/plugins/hourly-resources/index.js` | T | `confirm` stores the page's `lang` on the order (migration `resource_session_orders_language_v17`); A goes through `sendTemplate` (facts of `sessionFacts.js`, in the order's language), `sessionMail.js` removed; failure → `notify` (`mailFailedNotice`, rule 13); registers the `session-booking` resend (`resendConfirmation`); **1.17.0**, `sdk ^2.51.0` |
| plugin | `server/src/plugins/gift-vouchers/useService.js`, `server/src/plugins/gift-vouchers/receipt.js`, `server/src/plugins/gift-vouchers/controllers/adminController.js`, `server/src/plugins/gift-vouchers/index.js` | T | `confirm` stores `lang` on the use (migrations `gift_voucher_uses_language_v6`, `gift_vouchers_mail_gave_up_v7`); B, C, D, E go through `sendTemplate` in the stored language (facts: `server/src/plugins/gift-vouchers/useFacts.js`; `mailTemplate.js` reduced to facts), `useMail.js` removed; B failure and C retry-window end → notify; registers `voucher-use`, `voucher-receipt`, `voucher-link` resends; **1.13.0**, `sdk ^2.51.0` |
| `server/src/scheduledTasks.js` | — | — | (none — the C retry job already exists) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/EmailHistoryPage.jsx` | T | Renders the out-of-stay caption/link and the « Renvoyer » branch (confirm → resend endpoint) from the payload; the « Modèle » filter keeps the picker |
| `client/src/pages/` | `client/src/pages/EmailTemplatesPage.jsx` | T | Shows the moment's « Quand » under its title and the `disabledHint` under the switch; chips, locked mode and preview come from the server |
| `client/src/services/emailsApi.js` | `client/src/services/emailsApi.js` | T | `resendHistoryEmail(id)` |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `PageActionBar`, `TableCard`/`ResponsiveTable`, `StatusBadge`, `ConfirmDialog`, `EmailLogViewDialog`, `useToast` | No new component. |
| **Created (new generic)** | — | |
| **Specific** | — | |

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| GET | `/api/emails/history` | unchanged query | rows gain `outsideStay: { kind, label, caption, ficheUrl, resendable, resendBlockedReason } \| null` | auth as today |
| POST | `/api/emails/history/:id/resend` | `{}` | `{ sent: true, recipientEmail }` | 404 unknown row; 409 `{ code: 'NOT_OUTSIDE_STAY' \| 'NO_OWNER' \| 'REFUSED', error }` (French `error`); 502 `MAIL_FAILED` |
| GET | `/api/email-templates?view=stay-picker` | — | the picker rows without the five templates of no stay | for the dialogs addressed to a reservation (rule 24); `preview`, `send`, `queue` answer 409 `TEMPLATE_NOT_FOR_STAY` for them |

## 5. Data model

`email_log` gains seven nullable `TEXT` columns: `kind`, `label`, `mailKey`, `ownerPluginId`, `clientLabel`,
`placeLabel`, `ficheUrl`. Idempotent `ALTER TABLE … ADD COLUMN` behind marker `email_log_outside_stay_v1`; existing rows
keep `NULL` and behave as today. Existing F rows (`saleRef`, `templateId` set) need no backfill: they show
through their template name. Plugin migrations: `resource_session_orders.language` (hourly-resources) and `gift_voucher_uses.language`
(gift-vouchers), `TEXT NOT NULL DEFAULT 'fr'`, CHECK `IN ('fr','en')`; existing rows → `fr` (their mail is
already sent). `gift_vouchers.mailGaveUpAt` (`TEXT`, NULL) closes the retry of a receipt once its window ended or its template was off; every voucher whose receipt had not left is closed at the migration. **Data impact:** none lost; the purge change (rule 15) keeps F rows longer.

## 6. UI / UX

See the interactive mock-up. « Historique des emails » keeps its `PageActionBar`, columns and filters:
- An out-of-stay row: « Modèle » = label, caption « Marie Dupont · Séance du 12/12/2026 » (link) — no
  new column, no new chip.
- « Renvoyer » → `ConfirmDialog` « Renvoyer « Confirmation de séance » à marie@… ? » [Annuler] [Renvoyer];
  refusal → error toast with the owner's sentence; disabled case → tooltip.
- Passage fiche « Historique »: the two new lines (rule 5).
- « Modèles »: section « Bain et bons cadeaux » with the five templates, the same editor (subject, body,
  chips, FR/EN, preview « Exemple »), locked mode label, the disabled hint of rule 20.
- **Mobile (xs):** the existing cards gain the same caption line; the confirm dialog is full-screen
  (built into `ConfirmDialog`). No change at md/lg beyond the rows.

## 7. Test plan

### Server unit tests
- [x] `tests/outside-stay-email-log.unit.test.js` (13) — record sent/failed (1, 2), dedup of automatic retries only (4), the stay guard and the stay picker (24), fiche line (5), history includes out-of-stay rows + caption + filters (6, 7), resend dispatch, refusal, no owner (9–11), the resend endpoint, purge at 30 days (15)
  - 2026-12-17: the purge test (15) passes its own « today », taken from the same UTC clock that writes `sentAt`; left to the server's local day it failed between midnight and 01:00 in Paris.
- [x] `tests/email-log-purge-sale-rows.unit.test.js` (1, amended) — a sale's row is kept 30 days after its send (15)
- [x] `tests/sdk-mail-record.unit.test.js` (11) — facts built for the used side (19), a recording that throws, a plugin's `record` constrained (2), `ctx.mail.send` with/without `record`, `sendTemplate` (renders, disabled → skipped, foreign key refused, French fallback or refusal), `onResend` registry
- [x] `tests/outside-stay-email-templates.unit.test.js` (12) — seeds (16), modes and the cron never armed (16, 22), the « Modèles » group (21), scoped chips + unknown refused, names a template does not receive refused (18), preview on sample facts and on a draft (21), locked modes, hint and switch (16, 20)
- [x] `plugins/gift-vouchers/tests/outside-stay-template-parity.unit.test.js` (6) — byte-for-byte parity of A, B, C (both languages) and E with the former renderers (23); English facts (19); French fallback
- [x] `plugins/hourly-resources/tests/public-session-confirmation-mail.unit.test.js` (7) — French fallback with French facts (19); `lang=en` → order `en` → English mail, also paid late and on resend; recorded with sale, fiche, client; failure notified once (A, 13); template off silent (20); resend and its refusals
- [x] `plugins/gift-vouchers/tests/gift-voucher-outside-stay-mails.unit.test.js` (16) — French fallback with French facts, a failed click keeps `mailSentAt` (14), `automatic` only on the automatic receipt (4), « Renvoyer » refused on a cancelled passage, the migration closes only expired windows (12); B: language, record, French fallback, failure notified, resend; C: record, window end notified once, template off never retried, resend refusals (rule 48); E: record, English refused without an English side, template off refuses, resend; D
- [x] The suites that read the former texts now render the shipped templates (`tests/outsideMailFixtures.js`), and pin the new registry facts (`event-templates-rollback-anchor`, `default-email-templates-registry`, `route-census`, `payment-link-valid-until-token`)

### Client
- [x] `pages/__tests__/EmailHistoryPage.outside-stay.test.jsx` (9) — `?status=failed` read from the URL (13), the dialogs ask the stay picker (24); caption/link, resend confirm, success and refusal toast, disabled-but-focusable tooltip, a stay's row untouched, mobile card with full-screen dialog

### Manual UI verification
Not done by the implementing session (no browser run; E2E left to the lead). To do before release:
- [ ] Book a session on the website (dev) with SMTP OK → row « Confirmation de séance » + fiche line
- [ ] Same with SMTP broken → « Échec », push received, « Renvoyer » after fixing SMTP → new « Envoyé » row
- [ ] Book a session from the English site page → English confirmation
- [ ] « Modèles »: edit « Confirmation de séance », preview, book again → the new text is received
- [ ] Deactivate gift-vouchers → its rows' « Renvoyer » disabled with tooltip
- [ ] ≤600 px: cards, full-screen dialog; ~900 and ≥1200

## 8. Out of scope

- Bounce detection after the server accepted the mail.
- Staff-account and operator-notification mails.
- An automatic retry for A and B (decision 2026-11-30).
- Editing the computed blocks (recap, voucher contents) line by line.
- A new movement kind on the voucher fiche.

## 9. Open questions

_Resolved 2026-11-30 (Adrien):_ every out-of-stay mail (not only the bath) · history page **and** fiche ·
no new automatic retry, a « Renvoyer » button · notify when an automatic mail fails for good.

_Resolved 2026-11-30 (Adrien, mock-up):_ Q1 « Renvoyer » → same address, simple confirmation ·
Q2 « Modèle » filter → one entry per mail · Q3 retention → 30 days after sending for every out-of-stay row ·
added: the out-of-stay mails become editable templates (rules 16–23).

No open question left.

## 10. Implementation progress

Implemented 2026-11-30 on `feature/outside-stay-email-log`: SDK **2.51.0**, hourly-resources **1.17.0**, gift-vouchers **1.13.0**.

**Amendments made at implementation (2026-11-30)** — each the option closest to the spec's intent:
- A seventh `email_log` column, `placeLabel` (the words of « where »), because the number of a voucher cannot be read back from a sale by the core (rules 2, 6; §5).
- No `filters.models` in the history payload: the existing template picker already lists one entry per template (rule 7; API table).
- The group « Bain et bons cadeaux » is a *moment* of the « Modèles » timeline, not a section of « Textes des emails » (rule 21): that page and its readiness checks do not list these mails.
- `hasSessionPeople` for B (a use may carry no people), and `sessionIncluded` / `voucherIncluded` arrive as `- line` lists (rule 18).
- C's notification needs a marker: `gift_vouchers.mailGaveUpAt` (rule 13); a disabled C closes its retry (rule 20).
- Review fixes (2026-11-30): rules 4, 14, 18, 19, 24 and the `record` contract of rule 2 above; the migration of rule 13 closes only the receipts whose window is over (a voucher still inside it is retried and, if the window ends in failure, told once).
- The core module `emailMoney` joins the SDK contract so a plugin can write an English amount (rule 19); C's English keeps the voucher's own format to stay byte for byte identical (rule 23).
- A repeated failure of a link e-mail's English refusal (`ENGLISH_VERSION_MISSING`) keeps its row but adds no fiche line: it is a refusal, not a send.
