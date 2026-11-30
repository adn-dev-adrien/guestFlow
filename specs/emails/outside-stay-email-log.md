# Out-of-stay e-mails in the e-mail history

| Field | Value |
|---|---|
| **Status** | Approved |
| **Branch** | `feature/outside-stay-email-log` |
| **Created** | 2026-11-30 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Mock-up** | [`outside-stay-email-log-maquette.html`](outside-stay-email-log-maquette.html) |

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
   `{ kind, label, mailKey, saleId?, ficheUrl?, clientLabel? }`. With `record`, the core writes the row
   (then throws as today on failure); without it, nothing changes. A plugin cannot write `email_log` itself.
   - `kind` — stable slug of the mail (`session-booking`, `voucher-use`, `voucher-receipt`, `voucher-link`).
   - `label` — French name shown in the « Modèle » column, stored on the row (it survives the plugin's removal).
   - `mailKey` — the message's identity (`session-booking:<order ref>`, `gift-voucher-use:<use id>`,
     `gift-voucher:<voucher id>`, `gift-voucher-link:<order id>`), the same key the plugins log today.
   - `saleId` — the standalone sale the mail belongs to (A, B; F through its existing `saleRef`) → `saleRef`.
   - `ficheUrl` / `clientLabel` — where the row leads and whose it is, as the server shapes them.
3. **Labels** are the template names (rule 16): A « Confirmation de séance » · B « Confirmation Mon bain » ·
   C and D « Bon cadeau » · E « Lien de paiement du bon » · F « Lien de paiement d'un passage ». Every
   recorded row carries its `templateId`.
4. **No repeated failures.** An automatic retry that fails with the same error as the latest failed row
   of the same `mailKey` writes no new row (same dedup as stay mails, `emailLogModel` failed-row check).
   A success always writes its row.
5. **Fiche history line.** A recorded mail with a `saleRef` adds a line to the passage fiche
   (`standalone_sale_history`): « {label} envoyé à {email} » or « {label} : échec de l'envoi à {email} ».
   F already writes its success line; it gains the failure line. The voucher fiche keeps what it shows
   today (« Mail envoyé » movement, the `mailError` flag): no new movement kind on its append-only table.

### History page

6. Out-of-stay rows are listed **with** stay rows, newest first, same columns. « Modèle » shows the
   `label`; the caption under it shows `clientLabel · {where}`, where is « Passage du 12/12/2026 »,
   « Bon n° 2026-014 » or « Commande de bon » — a link to `ficheUrl` when there is one (E has no fiche
   until the order is paid: plain text).
7. **Filters.** « Statut » applies to every row. « Modèle » lists every template, the five out-of-stay ones
   included — one entry per mail (decision 2026-11-30). « Réservation # » set → only that stay's rows, as today.
8. « Voir l'email » shows the stored subject and body, as for any row.

### Sending again

9. **« Renvoyer » on an out-of-stay row** opens a confirmation « Renvoyer « {label} » à {email} ? » —
   the same address, not editable (decision 2026-11-30) → `POST /api/emails/history/:id/resend`. The core hands the row to the
   **owner of its `kind`**, which re-sends with current data through its own path (so the voucher keeps
   its PDF, the link its current state) and records a new row. Success → toast « Email renvoyé à {email}. »
10. **Owners register themselves:** `ctx.mail.onResend(kind, async ({ mailKey, to }) => …)` (plugins);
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
    - C: when the 3-day retry window closes without a success — not at each attempt.
    - Title « Mail non envoyé »; body « {label} pour {client}, {date} — à renvoyer depuis l'historique des
      emails. »; url `/emails/historique?status=failed`.
14. D, E, F are operator clicks: their error is already shown on the click; no notification.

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
    | `session_booking_confirmation` | Confirmation de séance | `hourly-resources` | Automatique — réponse à la réservation en ligne |
    | `voucher_use_confirmation` | Confirmation Mon bain | `gift-vouchers` | Automatique — réponse à la réservation en ligne |
    | `voucher_receipt` | Bon cadeau | `gift-vouchers` | Automatique — réponse à l'achat |
    | `voucher_payment_link` | Lien de paiement du bon | `gift-vouchers` | Manuel (demande d'argent) — joins `PAYMENT_STABLE_KEYS` |
    F (`visit_payment_request`) already is a template. A template whose plugin is absent is not listed (existing rule).
17. **The plugin computes, the core renders.** The plugin hands the core the facts of the mail (variables and
    conditions below); the core renders the stored template, dresses the letter, sends, records (rule 2).
    No plugin keeps a hard-coded text: `sessionMail.js`, `useMail.js` and the text part of
    `mailTemplate.js` are removed.
18. **Variables.** Prose is free; what is computed arrives ready, one variable per fact, never a price
    calculated in the template. Each name is scoped to its template (chips), validated by the one token
    validator (unknown name refused on the field, as today):
    - Session (A, B): `{{resourceName}}`, `{{sessionDate}}` (12/12/2026), `{{sessionWhen}}` (« samedi 12 décembre 2026, de 18:00 à 20:00 »),
      `{{sessionPeople}}` (« 2 personnes »), `{{sessionRecap}}` (the paid lines, one per line), `{{companyAddress}}` + `hasCompanyAddress`, `{{companyName}}`.
    - Mon bain (B) adds `{{voucherTitle}}`, `{{voucherNumber}}`, `{{sessionIncluded}}` (what the session includes, one per line).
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
    - The facts are said in the mail's language: dates (« Saturday 5 December 2026, from 18:00 to 20:00 »),
      people (« 2 people »), names of the resource, add-ons and recap lines through the translation
      catalogue (`translationResolver.forLang('en')`, French when no English name exists — same fallback as
      the site), amounts by `emailMoney`. The back-office, the fiche history and the operator's notices stay French.
    - An English template side left empty → the mail leaves in French rather than not at all, for these
      automatic answers (A, B, C); E and F keep refusing `ENGLISH_VERSION_MISSING` on the click, as today.
20. **Disabled template.** The editor's switch applies: a disabled A, B or C is not sent and nothing is
    recorded; the editor says it under the switch: « Désactivé : le client ne reçoit pas ce mail. » A
    disabled E refuses the operator's click « Le modèle de l'e-mail est désactivé. » (as F today).
21. **« Modèles » page.** A new section « Bain et bons cadeaux » (« Envoyés à la réservation ou à l'achat,
    hors séjour ») lists the five templates (A, B, C, E, F). The preview uses **sample facts** (« Exemple »:
    a bath on the next Saturday 18:00–20:00 for 2, a 120 € voucher) since there is no stay to read.
22. **Named exceptions.** A, B, C join the named exceptions of
    `no-automatic-email-without-approval.md` rule 11: they answer the customer's own action and ask for nothing.
23. **No text change at the switch.** Rendering each seeded default with the facts of a fixture gives,
    byte for byte, what today's renderer gives (a test per template), so the release changes nothing a
    customer reads.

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
| `database.js` | `database.js` | T | Idempotent migration `email_log_outside_stay_v1`: adds `kind`, `label`, `mailKey`, `ownerPluginId`, `clientLabel`, `ficheUrl` |
| `models/` | `emailLogModel.js` | T | `insert` takes the new columns; `history()` LEFT JOINs reservations and returns out-of-stay rows; failed-row dedup by `mailKey`; purge rule 15; `findById` for resend |
| `utils/` | `outsideStayMailLog.js` | C | Records one out-of-stay attempt (row + fiche history line, rule 5) and keeps the `kind → resend handler` registry (rules 2, 4, 10) |
| `utils/` | `defaultEmailTemplatesRegistry.js` | T | Seeds the four templates FR + EN (rule 16), `PLUGIN_OF_TEMPLATE`, `PAYMENT_STABLE_KEYS` + `voucher_payment_link` |
| `utils/` | `templateTokens.js` | T | Section « Bain et bons cadeaux »; the variables and conditions of rule 18, scoped |
| `utils/` | `outsideMailSamples.js` | C | Sample facts for the preview of the five templates (rule 21) |
| `utils/` | `emailDraftPreview.js` | T | Out-of-stay templates preview on sample facts, not a stay |
| `controllers/` | `emailTemplatesController.js` | T | Locked mode labels of rule 16, disabled hint (rule 20) |
| `utils/` | `standaloneSaleLinks.js` | T | `emailLink` records through `outsideStayMailLog`, failure history line, registers the `visit_payment_request` resend |
| `controllers/` | `emailsController.js` | T | `history` shapes out-of-stay rows (label, caption, link, `resendable` + reason); `resendOutsideStay` (rules 9–11) |
| `routes/` | `emails.js` | T | `POST /history/:id/resend` |
| `plugins/sdk/` | `createContext.js`, `version.js` | T | `ctx.mail.send({ record })`, `ctx.mail.sendTemplate({ stableKey, to, lang, vars, flags, attachments, record })` → `{ sent, skipped? }` (rule 17), `ctx.mail.onResend(kind, handler)`; SDK **2.51.0** (MINOR, added entry points) |
| plugin | `hourly-resources/publicSessionService.js`, `index.js` | T | `confirm` stores the page's `lang` on the order (migration); A goes through `sendTemplate` (facts of rule 18, in the order's language), `sessionMail.js` removed; failure → `notify` (rule 13); registers the `session-booking` resend; **1.16.0**, `sdk ^2.51.0` |
| plugin | `gift-vouchers/useService.js`, `receipt.js`, `controllers/adminController.js`, `index.js` | T | `confirm` stores `lang` on the use (migration); B, C, D, E go through `sendTemplate` in the stored language, `useMail.js` and the text of `mailTemplate.js` removed; B failure and C retry-window end → notify; registers `voucher-use`, `voucher-receipt`, `voucher-link` resends; **1.13.0**, `sdk ^2.51.0` |
| `scheduledTasks.js` | — | — | (none — the C retry job already exists) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `pages/` | `EmailHistoryPage.jsx` | T | Renders the out-of-stay caption/link and the « Renvoyer » branch (confirm → resend endpoint) from the payload; « Modèle » filter options from the server |
| `pages/` | `EmailTemplatesPage.jsx` | — | No change expected: sections, chips, locked mode and preview come from the server |
| `api.js` | `api.js` | T | `resendHistoryEmail(id)` |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `PageActionBar`, `TableCard`/`ResponsiveTable`, `StatusBadge`, `ConfirmDialog`, `EmailLogViewDialog`, `useToast` | No new component. |
| **Created (new generic)** | — | |
| **Specific** | — | |

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| GET | `/api/emails/history` | unchanged query | rows gain `outsideStay: { kind, label, caption, ficheUrl, resendable, resendBlockedReason } \| null`; `filters.models: [{ value, label }]` | auth as today |
| POST | `/api/emails/history/:id/resend` | `{}` | `{ sent: true, recipientEmail }` | 404 unknown row; 409 `{ code: 'NOT_OUTSIDE_STAY' \| 'NO_OWNER' \| 'REFUSED', error }` (French `error`); 502 `MAIL_FAILED` |

## 5. Data model

`email_log` gains six nullable `TEXT` columns: `kind`, `label`, `mailKey`, `ownerPluginId`, `clientLabel`,
`ficheUrl`. Idempotent `ALTER TABLE … ADD COLUMN` behind marker `email_log_outside_stay_v1`; existing rows
keep `NULL` and behave as today. Existing F rows (`saleRef`, `templateId` set) need no backfill: they show
through their template name. Plugin migrations: `resource_session_orders.language` (hourly-resources) and `gift_voucher_uses.language`
(gift-vouchers), `TEXT NOT NULL DEFAULT 'fr'`, CHECK `IN ('fr','en')`; existing rows → `fr` (their mail is
already sent). **Data impact:** none lost; the purge change (rule 15) keeps F rows longer.

## 6. UI / UX

See the interactive mock-up. « Historique des emails » keeps its `PageActionBar`, columns and filters:
- An out-of-stay row: « Modèle » = label, caption « Marie Dupont · Passage du 12/12/2026 » (link) — no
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
- [ ] `tests/outside-stay-email-log.unit.test.js` — record sent/failed (1, 2), dedup (4), fiche line (5),
  history includes out-of-stay rows + caption + filters (6, 7), resend dispatch, refusal, no owner (9–11),
  purge at 30 days and F rows kept (15)
- [ ] `tests/sdk-mail-record.unit.test.js` — `ctx.mail.send` with/without `record`, `sendTemplate` (renders, disabled → skipped, unknown key refused), `onResend` registry
- [ ] `tests/outside-stay-email-templates.unit.test.js` — seeds (16), byte-for-byte parity with today's texts (23), scoped tokens + unknown refused (18), section + sample preview (21), locked modes (16, 22), disabled (20)
- [ ] `hourly-resources` — `lang=en` on confirm → order `en` → English mail at payment and on resend; English facts with French fallback (19); session mail recorded, failure recorded + notified (A, 13), resend
- [ ] `gift-vouchers` — `lang=en` → use `en` → English Mon bain; empty EN side → French (19); Mon bain recorded + notified (B), receipt retry: one failed row, notify at window
  end only (C, 4, 13), resend refusals (rule 48), link mail recorded (E)

### Client
- [ ] `pages/__tests__/EmailHistoryPage.outside-stay.test.jsx` — caption/link, resend confirm, refusal
  toast, disabled tooltip, mobile card

### Manual UI verification
- [ ] Book a session on the website (dev) with SMTP OK → row « Confirmation de séance » + fiche line
- [ ] Same with SMTP broken → « Échec », push received, « Renvoyer » after fixing SMTP → new « Envoyé » row
- [ ] Book a session from the English site page → English confirmation
- [ ] « Modèles »: edit « Confirmation de séance », preview, book again → the new text is received
- [ ] Deactivate gift-vouchers → its rows' « Renvoyer » disabled with tooltip
- [ ] ≤600 px: cards, full-screen dialog; ~900 and ≥1200

## 8. Out of scope

- Language of these mails (still French only).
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
