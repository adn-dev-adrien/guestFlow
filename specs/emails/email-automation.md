# Client emails — templates, scheduled send + manual review

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/email-automation` _(Claude-managed)_ |
| **Created** | 2026-06-07 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

> **Reviewed 2026-11-26 (spec reorganization).** Rule 2 now states that `auto` is a per-template operator choice (policy in `specs/emails/no-automatic-email-without-approval.md` rule 11); rule 6 no longer claims a single default template. Client file names in §4.2 are the `.jsx` ones (`client/src/pages/EmailTemplatesPage.jsx`).

---

## 1. Context

GuestFlow already ships full SMTP infrastructure (settings UI in `/settings`,
[`settingsModel.decryptedSmtpSettings()`](../../server/src/domains/settings/models/settingsModel.js),
[`utils/emailService.js`](../../server/src/domains/settings/utils/emailService.js) wrapping `nodemailer`,
plain-text body helpers in [`utils/emailTemplates.js`](../../server/src/domains/settings/utils/emailTemplates.js)).
The only thing it sends today is the admin "welcome / password-reset" email — there is **no
mechanism to communicate with future guests** at scheduled times (arrival reminders,
deposit reminders, post-stay messages…).

Operators currently send those emails by hand from their own mailbox, copy-pasting the
reservation details. The risk: forgotten reminders, inconsistent tone, missed customer
questions on arrival logistics.

**This PR reuses the existing SMTP path.** Every email — manual, scheduled, or default-
seeded — goes through the same `emailService.send({ to, subject, text })` call site that
the admin account flow already uses. Same `From:` (the configured `smtpFromName` + `smtpFromEmail`),
same encrypted password, same `EMAIL_NOT_CONFIGURED` handling. No new SMTP plumbing.

## 2. Goal

The operator can:
- Compose & manage a library of plain-text email templates with variables drawn from the
  reservation / client / property / financial data + conditional blocks (bed-linen
  configuration, caution check reminder…).
- Pick a **send mode** per template: `auto` (a scheduled task ships it on the matching day)
  or `manual` (the dashboard flags it as pending and the operator reviews + sends each
  one before it goes out).
- See pending manual emails as a dashboard notification (count + link to a review page) and
  acknowledge / send them.
- Trigger an email from a reservation page on demand (preview, optionally tweak the body,
  send).
- Browse the history of every email sent / acknowledged / failed.
- Find at least one useful template pre-seeded out of the box: a J-7 arrival reminder.

## 3. Functional rules

1. **Templates table.** Each template has: `id`, `name` (operator-facing label), `subject`,
   `body` (plain text with variables + conditional blocks), `dayOffset` (signed integer:
   `-7` = 7 days before `startDate`, `+1` = 1 day after, `0` = day of arrival),
   `sendMode` (`'auto'` | `'manual'`), `enabled` (boolean), `createdAt`, `updatedAt`.
2. **Send mode semantics.**
   - `auto` → the daily scheduled task sends the email automatically when a reservation
     matches the offset day. The send is then logged. Every template ships `manual`; `auto` is the
     operator's explicit choice per template, and the only way a guest e-mail leaves without a click
     (`specs/emails/no-automatic-email-without-approval.md` rule 11, `utils/autoSendPolicy.js`; payment-request
     templates can never be `auto`).
   - `manual` → the daily task does NOT send. Instead, the template + reservation pair is
     listed on the **dashboard pending email widget** with a count badge; the operator
     reviews + sends (or dismisses) each one explicitly.
3. **Variables.** The renderer substitutes `{{token}}` references inside subject + body.
   Supported tokens (see §4.4 for the exhaustive list):
   - Client: `clientFirstName`, `clientLastName`, `clientFullName`, `clientEmail`,
     `clientPhone`, `clientAddress`.
   - Reservation: `startDate`, `endDate`, `checkInTime`, `checkOutTime`, `nights`,
     `adultsCount`, `childrenCount`, `teensCount`, `babiesCount`, `totalGuests`.
   - Property: `propertyName`, `propertyWithArticle` (name with its French article — see
     rule 13), `propertyAddress`.
   - Financial: `finalPrice`, `depositAmount`, `depositDueDate`, `balanceAmount`,
     `balanceDueDate`, `cautionAmount`.
   - Lists: `optionsList` (comma-separated titles of selected options), `bedConfig`
     (e.g. `"1 lit double, 2 lits simples, 1 lit bébé"`, omitting zero counts).
   - Company: `companyName`, `senderName` (email sender display name — see rule 14),
     `companyPhone`, `companyEmail`.

   A missing / empty variable renders as the empty string (fail-safe — never leaks a
   `{{varName}}` token to the recipient).
4. **Conditional blocks.** Supported syntax:
   - `{{#if hasBedLinenOption}}…{{/if}}` — present when the reservation has the bed-linen
     option ticked (any `reservation_options` row whose option `autoOptionType =
     'bed_linen'`).
   - `{{#if cautionNotBanked}}…{{/if}}` — present when no bank deposit was made (the
     existing `depositPaid = 0` reservation flag covers this; see §4.4 for the mapping).
   - `{{#if hasOptions}}…{{/if}}` — present when the reservation has at least one option.
   - `{{else}}` is supported inside any `{{#if}}…{{/if}}` block.
   - Nested conditions are **out of scope**: the parser only handles one level. Keeps the
     renderer ~30 lines instead of a half-handlebars engine.
5. **Date formatting in variables.** Dates render in French locale (`dd MMMM yyyy`, e.g.
   `15 juin 2026`) via a small helper. Times render `HH:mm`. Money renders `123,45 €`
   (reuses `formatCurrency` from `utils/devisHelpers.js`).
6. **Default templates via a file-based registry.** A single source file
   `utils/defaultEmailTemplatesRegistry.js` exports an array of default-template
   definitions. Each entry is a self-contained object:
   ```js
   {
     stableKey: 'arrival_reminder_7d',   // unique, stable across boots — the seed key
     name:      'Rappel arrivée — J-7',
     subject:   'Préparation de votre séjour {{propertyWithArticle}}',
     body:      `... warm + professional plain text with {{tokens}} and {{#if}} blocks ...`,
     dayOffset: -7,
     sendMode:  'manual',                 // 'auto' or 'manual'
     enabled:   true,
   }
   ```
   On boot, `utils/defaultEmailTemplatesSeed.js` iterates the registry; for each entry, it
   INSERTs iff no row with that `stableKey` already exists. The seed never overwrites
   operator edits — once a row is inserted, its body / subject / enabled flag stay under
   operator control.

   **Adding a new default template = one file change.** A future ask like "add a J-1
   email that reminds the access codes" means: append one object to the registry +
   one test case asserting the seed inserts it. No DB migration, no controller change.
   This is the explicit design goal so AI-assisted additions stay trivial.

   **The first PR shipped exactly one default template** (the J-7 arrival reminder); the registry now
   holds the whole guest sequence and the payment templates (`specs/emails/guest-email-sequence.md`).
7. **Scheduled cron task.** Runs every day at **08:00 server-local time**. For each
   enabled `auto` template + every reservation whose effective offset day matches today
   (`reservation.startDate + template.dayOffset === today`), the task:
   1. Looks up `email_log` for that `(templateId, reservationId)` pair.
   2. Skips if a row already exists with `status='sent'`.
   3. Renders + sends; logs success with the rendered subject/body for audit.
   4. On SMTP failure, logs `status='failed'` with the error message. The cron retries on
      the next day (the same reservation may still match if the offset day is in the
      future; otherwise the row is left as a failed audit trail and surfaces in the
      history).
8. **Dashboard pending list.** Single query: `enabled` manual templates × reservations
   whose `startDate + dayOffset` is **today or earlier in the past 7 days** (so a
   forgotten send from 3 days ago still surfaces), minus any pair already in `email_log`
   with `status IN ('sent', 'acknowledged-skip')`. Sorted by `startDate ASC` so the most
   imminent stay floats to the top.
   - **Past-arrival guard.** A before-or-on-arrival reminder (`dayOffset <= 0`, e.g. J-7 / J-2)
     is dropped as soon as the reservation's `startDate` is in the **past** (`date(startDate) <
     today`). Without this, the 7-day lookback re-proposes a reminder for up to 5 days *after*
     the guest arrived (a J-2's send date stays inside the window until `startDate + 5 days`),
     which is pointless — the stay has already begun. Post-stay emails (`dayOffset > 0`, e.g. a
     J+1 review request) are meant to fire after arrival and are **kept** regardless of how far
     `startDate` is in the past (still bounded by the lookback window). The auto-send cron is
     inherently immune: its exact-match `date(startDate, dayOffset) = today` makes `startDate`
     necessarily *future* for any `dayOffset < 0`.
9. **Acknowledge.** A pending entry can be:
   - **Sent** → POST `/api/emails/send` → logs `status='sent'`. Drops out of the pending
     list.
   - **Dismissed** → POST `/api/emails/pending/:templateId/:reservationId/acknowledge` →
     logs `status='acknowledged-skip'`. Also drops out. Useful when the operator already
     contacted the guest by other means.
10. **Manual send dialog.** Opened from the `ReservationPage` action bar (NOT visible in
    devis mode) or from a queue row on the Emails page. It:
    - Lists every enabled template (sorted by `dayOffset` ASC), with the `name` + the
      computed target date for the current reservation (e.g. `"J-7 — envoi prévu le 8 juin
      2026"`).
    - On select → preview rendered subject + body + recipient.
    - Editable subject + body (the operator can tweak before sending; edits NOT saved to
      the template).
    - A **banner** at the top holding the recipient (read-only, or an editable field when
      the client has none). The footer holds `Annuler` then `Envoyer`.
    - **Recipient resolution + email backfill.** The recipient is the client's email on
      file. **When the client has none, the banner shows an editable email field** so the
      operator can type one (the dialog still opens for email-less clients — the queue row
      is always clickable). `Envoyer` is disabled until a syntactically valid address is
      present. On send, the server resolves the recipient as: client email if set, else the
      typed `overrides.to`. **If the client had no email and the send succeeds, the typed
      address is persisted onto the client record** (`clients.email`, never overwriting an
      existing one). A client that already has an email ignores any typed override. Server
      errors: `404 CLIENT_NO_EMAIL` (none on file and none typed), `400 INVALID_EMAIL`
      (typed address malformed).
11. **History page.** A new sidebar entry `Emails → Historique` lists every row of
    `email_log` (most recent first), with: sent date/time, template name, reservation
    (clickable → reservation page), status badge, subject. Per-row "view" opens a dialog
    with the full rendered body.
12. **EMAIL_NOT_CONFIGURED handling.** When SMTP isn't configured, all SEND endpoints
    return `409 EMAIL_NOT_CONFIGURED` and the dashboard widget shows a banner pointing
    to `/settings/smtp`. Pending list still works (operator can see the queue building
    up). The scheduled task does nothing if SMTP is not configured — every `auto` send
    that would have fired logs `status='failed'` with `errorMessage='EMAIL_NOT_CONFIGURED'`
    so the operator sees a visible trace.
13. **Property name with French article** (added 2026-06-08). Emails read "votre séjour
    **au** Gite / **à la** Tente / **à l'**Aventura Lodge". The correct article cannot be
    inferred from an arbitrary accommodation / brand name (gender isn't derivable from
    spelling; brand names aren't in any lexicon), so it is an **operator-chosen attribute
    on the property**: `properties.nameArticle ∈ { 'au', 'à la', "à l'", 'aux', 'à' }` (« à » added
    2026-09-18 for names carrying their own article — « à La Granja », specs/emails/guest-email-sequence.md §5), default
    `'au'`. The context builder exposes a `{{propertyWithArticle}}` token = article + name,
    where the apostrophe form **elides** (glued, no space) and the others get a space.
    `{{propertyName}}` (plain name) stays available for lines like "- Logement : …". The
    seeded J-7 reminder uses `{{propertyWithArticle}}` in its subject + opening line.

    **Content migration for existing installs.** The seed is insert-only, so installs seeded
    before this change still carried `séjour à {{propertyName}}` in the shipped J-7 row. An
    idempotent boot migration (`database.js`) rewrites that exact phrase to `séjour
    {{propertyWithArticle}}` on the `arrival_reminder_7d` row only, leaving the
    "- Logement : {{propertyName}}" line and any operator-rewritten body untouched.
14. **Signature uses the email sender name** (added 2026-06-08). The signature reads the
    SMTP display name (Settings → Envoi d'emails → "Nom expéditeur", `settings.smtpFromName`,
    the same name recipients see in the `From:`) rather than the legal company name. The
    context builder exposes `{{senderName}}` = `smtpFromName` (falls back to `companyName`
    when blank). `{{companyName}}` stays available for templates that want the legal name.
    The seeded J-7 reminder signs with `{{senderName}}`; an idempotent boot migration
    rewrites the old `{{companyName}}` signature to `{{senderName}}` on the
    `arrival_reminder_7d` row only (operator templates keep `{{companyName}}`).

**Edge cases:**
- **Reservation cancelled before send day.** Cancelled reservations are out of scope —
  GuestFlow doesn't carry a `cancelled` flag on the `reservations` row today. We send
  to every non-devis reservation; if Adrien later adds a cancellation column, the cron
  query filter is a one-line change.
- **Devis (`kind='devis'`) are excluded.** The whole feature operates on
  `reservations` rows where `kind = 'reservation'`. A devis hasn't been confirmed yet —
  no email is owed.
- **Client without an email.** Cron + manual send both surface a clear "no email on file"
  error (404 on send, badge `"Adresse manquante"` in the pending list). The badge is
  **clickable**: it opens the client's fiche (same `ClientFormFields` dialog) with the cursor
  on the email field; saving updates the client (`PUT /api/clients/:id`) and refreshes the queue
  so the row gains its address. `listPending` exposes `clientId` for this.
- **Template body using an unknown variable.** Replaced with empty string. Documented in
  the rule above; the help text under the body field warns about it.
- **Template containing a malformed `{{#if … }}` block.** Renderer logs a warning,
  passes the malformed block through verbatim (so the operator sees what's broken in
  the preview before sending).

**Review of 2026-10-18**

15. **A failed send is told in French.** The send dialog and the history never show a code
    (`EMAIL_SEND_FAILED`) nor the transport's own text (« Missing credentials for "PLAIN" »). The server
    words the reason (`utils/sendFailure.js`): « Envoi non configuré : Paramètres › Emails. », « Serveur
    d'envoi refusé : vérifier Paramètres › Emails. », « Serveur d'envoi injoignable : vérifier
    Paramètres › Emails. », « Adresse du destinataire refusée. », the platform's own quota sentence,
    else « Envoi impossible : réessayer plus tard. ». The send answer carries it as `message`, a history
    row as `errorLabel`. In the dialog the error sits next to the buttons, impersonal (« Adresse
    destinataire manquante. »), and the dialog is full screen on a phone.
16. **« Quand » follows what the template is tied to.** The server labels each template (`whenLabel`):
    « À la réservation » (confirmation), « 15 nov. », « 6 janv. » (season emails), « À l'annulation »,
    « À la demande » (payment requests), « Échéance de l'acompte », the day offset for the arrival
    emails (« J-7 », « Jour J »), « Lendemain du départ » / « N j après le départ » for a template tied to
    the departure. The list, the mobile cards and the send dialog's template list read it.
    *2026-10-19 (UI/UX review 2026-10-18, decision 11):* the label is the « Quand » sentence of
    specs/emails/guest-email-texts-made-simple.md rule 43 without its « Envoyé »: « 2 jours avant l'arrivée »,
    « Le jour de l'arrivée », « Le 15 novembre », « Le lendemain du départ », « 3 jours après l'échéance
    du solde ». The dialog edits it as that sentence, no longer as a signed « Décalage en jours ».
17. **The full template editor shows labels, like « Textes des emails ».** Subject and body (FR/EN) are
    edited through the same token field: each variable and condition by its French label (« ⟦Prénom du
    voyageur⟧ », « ⟦Si parking⟧ … ⟦fin si⟧ »), chips under the field, the raw `{{token}}` saved; never
    a raw `{{#if}}` on screen. A refusal lands under its field, in labels (specs/emails/guest-email-texts-made-simple.md
    rule 27).
    *2026-10-19 (UI/UX review 2026-10-18, decisions 5 and 12):* the chips leave the field: « + Variable »
    or a typed `[` opens the list (specs/emails/guest-email-texts-made-simple.md rule 41); FR | EN shows one
    language at a time (specs/emails/guest-email-texts-made-simple.md rule 42); the list of templates is the
    timeline of specs/emails/guest-email-texts-made-simple.md rule 44.
18. **A pending email has its own « Envoyer » button.** The row still opens the send dialog; the button
    says so next to « Marquer comme envoyé » and « Ignorer ».
19. **An iCal placeholder is greeted neutrally (2026-10-18).** When the reservation's client is an iCal
    placeholder (`utils/placeholderClient.js`: first name « Ical », or a name made only of platform
    words such as « Reserved » or « Closed Not available », the iCal import's own test), the context
    carries `clientFirstName`, `clientLastName` and `clientFullName` empty, and the renderer drops the
    spaces before an empty name token followed by punctuation: « Bonjour {{clientFirstName}}, » reads
    « Bonjour, », « Hello {{clientFirstName}}, » reads « Hello, ». Any other empty token renders as
    before. *Why: the final review of 2026-10-18 (N5) saw « Bonjour Ical, » / « Hello Ical, » in 24
    previews of 22281, whose placeholder the boot pass had renamed « Ical Airbnb ».*

20. **Rendering is linear, and a text has a length cap** (audit r4, R4-1, 2026-10-29). The renderer no longer matches the leading spaces of a name token with a `[ \t]*` prefix in the pattern (quadratic on a long run of spaces: 250 000 spaces took 32 s); it walks back from the match, with the same output (rule 19). A template's subject (and `subjectEn`) is capped at 300 characters and its body (and `bodyEn`) at 20 000: the editor answers 422 `{ field, message: « 300 caractères au plus » }`, and the texts screen, its save and its CSV import apply the same caps (a refused row names the limit). The other writers of an email sentence apply the 20 000 cap too, with the same 422 `{ field, message: « 20000 caractères au plus » }` (checked after the variables, as on the texts screen): `/api/stay-texts` save (`fr`, `en`), the mentions on create and update (`offerFr`, `offerEn`, `bookedFr`, `bookedEn`) and the resource sentence (`emailBookedText`, `emailBookedTextEn`); the longest real texts are 349, 141 and 315 characters (review of #869, 2026-10-29). Test: `email-template-redos.unit.test.js`, `email-text-length-caps.unit.test.js`.
21. **The send dialog starts clean on every opening** (audit r6, 2026-10-30). One `EmailManualSendDialog` serves every row of the pending queue and of the history (« Renvoyer »): each opening remounts its form (an opening counter in the dialog wrapper; no page-level key, which would cut the close animation), so the template, the typed address, the language choice and the preview of the previous row never leave in the next email. Reported: two plain clicks sent a row's email under the template of the row before. Tests: `EmailManualSendDialog.row-switch.test.jsx`, `EmailTemplatesPage.pending-row-switch.test.jsx`, `EmailHistoryPage.resend-row-switch.test.jsx`.
22. **A preview belongs to the template it was rendered for** (audit r6, 2026-10-30). The dialog's preview request is latest-wins (`useLatestRequest`): the late answer of a template just left is dropped, and « Envoyer » stays disabled from the moment another template is picked until the preview of that very template is in, and a failed preview offers « Réessayer », so the `overrides` (subject, body) sent always belong to the `templateId` sent. Test: `EmailManualSendDialog.row-switch.test.jsx`.
23. **The send dialog opens on the e-mail that matches the fiche's state** (loop dec3 R3, eui-1, 2026-12-26). `GET /api/email-templates?view=stay-picker&reservationId=<id>` marks one enabled row `isDefault: true`, chosen by the server from the fiche: a devis in progress → `site_quote`; a cancelled stay → `cancellation_notice`; any other fiche, a platform booking included → `reservation_confirmation`. The dialog selects the row the server names (a resend still keeps its own template); « Devis » is never the default of a fiche that is not a devis. When the wanted e-mail is switched off, the first other enabled one is named, the devis excepted; none left → no default. No platform name is read. Test: `email-template-default-for-fiche.unit.test.js`.

---

## 4. Architecture

> **Fat backend, thin frontend.** All template rendering, context computation,
> scheduling, conditional evaluation and SMTP dispatch live on the server. The frontend
> shows ready-to-render previews + lists.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/emails/routes/` | `server/src/domains/emails/routes/emailTemplates.js` | C | NEW. Thin: CRUD endpoints on `/api/email-templates`. |
| `server/src/domains/emails/routes/` | `server/src/domains/emails/routes/emails.js` | C | NEW. Thin: `/api/emails/{preview,send,pending,acknowledge,history}`. |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailTemplatesController.js` | C | NEW. Validates payload (sendMode enum, dayOffset range -90..+90, subject/body required, name unique). Surfaces `400` / `404`. |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailsController.js` | C | NEW. Orchestrates: preview (renderer), send (recipient resolution + render → emailService.send → emailLogModel.insert → backfill client email when typed), pending (model), acknowledge, history. Surfaces `409 EMAIL_NOT_CONFIGURED`, `404 RESERVATION_NOT_FOUND`, `404 CLIENT_NO_EMAIL`, `400 INVALID_EMAIL`. |
| `server/src/domains/emails/models/` | `server/src/domains/emails/models/emailTemplatesModel.js` | C | NEW. CRUD on `email_templates` + a `listEnabled()` helper for the cron. |
| `server/src/domains/emails/models/` | `server/src/domains/emails/models/emailLogModel.js` | C | NEW. Insert (sent/failed/acknowledged), `existsFor(templateId, reservationId, statuses[])`, pagination, joins for the history view (template + reservation summary). |
| `server/src/domains/emails/utils/` | `server/src/shared/emailTemplateRenderer.js` | C | NEW. Pure functions: `renderTemplate(template, context)` (variables + conditionals → `{ subject, body }`). Fail-safe on missing variables; warn on malformed blocks. |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailContextBuilder.js` | C | NEW. Pure functions: `buildContext({ reservation, client, property, options, settings })` → a flat context object the renderer consumes. Computes derived fields (`nights`, `bedConfig`, `optionsList`, `propertyWithArticle`, `hasBedLinenOption`, `cautionNotBanked`, …). |
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/propertiesModel.js` | T | _(rule 13)_ `create`/`update` persist `nameArticle` via `normalizeNameArticle` (off-list → `'au'`). |
| `server/src/database.js` | `server/src/database.js` | T | _(rule 13)_ adds the idempotent `ALTER TABLE properties ADD COLUMN nameArticle` migration + the CREATE TABLE column. |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js` | C | NEW. Exports a `DEFAULT_TEMPLATES` array — each entry is the full self-contained shape (`stableKey`, `name`, `subject`, `body`, `dayOffset`, `sendMode`, `enabled`). Adding a default = appending one object here (loop dec3, 2026-12-26: the body strings live in one data file per family under `server/src/domains/emails/utils/defaultTemplates/` — `common`, `paymentRequests`, `stayNotices`, `invoices`, `sessions`, `quotes` — the registry keeps the index and the seeded defaults are byte-identical). |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/models/defaultEmailTemplatesSeed.js` | C | NEW. Iterates the registry; for each entry, INSERTs into `email_templates` iff no row with that `stableKey` exists. Idempotent + non-destructive (operator edits survive). |
| `server/src/domains/emails/utils/` | `server/src/shared/dateFr.js` | C | NEW. `formatDateLong(iso)` → `15 juin 2026`; `formatTimeShort(time)` → `HH:mm`. Tiny pure helpers, reused by the context builder. |
| `server/src/scheduledTasks.js` | `server/src/scheduledTasks.js` | T | Adds a daily-08:00 cron that runs the auto-send pass. Lives next to the existing iCal sync cron. |
| `server/src/database.js` | `server/src/database.js` | T | Idempotent CREATE TABLE for `email_templates` + `email_log`. Calls `defaultEmailTemplatesSeed` at boot. |

**Notes:**
- Routes stay thin. The controller does no SQL.
- Renderer + context builder are pure → 100% unit-testable without a DB.
- **Single SMTP path** (rule 0 of this PR): the new controllers funnel through the existing
  `emailService.send({ to, subject, text })` — no new nodemailer call sites, no new SMTP
  settings, no duplicate `From:` config. The admin "first connection" email and a J-7
  guest reminder ride the same transport.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/EmailTemplatesPage.jsx` | C | NEW (the **Emails page**). Two cards: « Emails à envoyer » (`EmailPendingList`) + « Modèles d'emails » (template library). Template row click → edit dialog; queue row click → send dialog; client name → resa; `Adresse manquante` → **client-fiche edit dialog** (focus email) → `updateClient` + reload. Owns the pending fetch, `EmailManualSendDialog`, acknowledge confirm + reservation navigation. |
| `client/src/pages/` | `client/src/pages/EmailHistoryPage.jsx` | C | NEW. Paginated list of `email_log` rows with filters (status, template, reservation search). |
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | New `"Envoyer un email"` action in `actionBarBefore` (only when `!isDevisMode` AND client has email). Opens `EmailManualSendDialog`. |
| `client/src/components/` | `client/src/components/EmailPendingAlert.jsx` | C | NEW. Dashboard widget — count of pending manual emails; click **navigates** to `/emails`. Hidden when count = 0 or still loading. |
| `client/src/components/` | `client/src/components/EmailManualSendDialog.jsx` | C | NEW. Template picker → preview (editable text area) → send. Also used when an operator clicks a queue row on the Emails page. |
| `client/src/components/` | `client/src/components/EmailPendingList.jsx` | C | NEW. Presentational table of pending manual emails: row click → send, client-name click → resa, `Ignorer` → acknowledge, **`Adresse manquante` chip click → `onFixEmail`** (edit the client fiche). Parent owns data + dialogs. Replaces the removed `EmailPendingDialog` popup. |
| `client/src/components/` | `client/src/components/EmailLogViewDialog.jsx` | C | NEW. Read-only modal that shows the rendered subject + body for a historical row. |
| `client/src/pages/` | `client/src/pages/PropertyDetail.jsx` | T | _(rule 13)_ adds the « Article du nom (emails clients) » select (`au` / `à la` / `à l'` / `aux`) with a live "votre séjour …" preview in the inline property form, and threads `nameArticle` through the form defaults + load. |
| `client/src/pages/` | `client/src/pages/EmailTemplatesPage.jsx` | T | _(rule 13)_ adds the `{{propertyWithArticle}}` chip to the variable picker. |
| `client/src/components/` | ~~`Sidebar.js`~~ (or equivalent) | T | Adds an `Emails` group with two sub-items: `Modèles`, `Historique`. |
| `client/src/services/emailsApi.js` | `client/src/services/emailsApi.js` | T | Adds helpers: `getEmailTemplates`, `createEmailTemplate`, `updateEmailTemplate`, `deleteEmailTemplate`, `previewEmail({reservationId, templateId})`, `sendEmail({reservationId, templateId, overrides?})`, `getPendingEmails`, `acknowledgePendingEmail`, `getEmailHistory`. |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `PageHeader`, `TableCard`, `FormDialog`, `ConfirmDialog`, `DataPageScaffold` | The Emails page uses `PageHeader` + two `TableCard` sections (one table-as-card per encadré); history page keeps `DataPageScaffold`. |
| **Created (new generic)** | (none planned) | The new dialogs + `EmailPendingList` are tightly coupled to the email domain; if a similar "render preview + send" pattern appears later (e.g. SMS), extract then. |

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| GET | `/api/email-templates` | — | `[{ id, stableKey, name, subject, body, dayOffset, sendMode, enabled, createdAt, updatedAt }]` | Sorted by `dayOffset ASC, name ASC`. `stableKey` is non-null only for templates that came from the registry. |
| GET | `/api/email-templates/:id` | — | template row | `404` if missing. |
| POST | `/api/email-templates` | `{ name, subject, body, dayOffset, sendMode, enabled }` | created row | `400` on invalid payload (sendMode not in enum, dayOffset out of range, missing fields). The `stableKey` is **NOT writable via HTTP** — it's controlled by the registry seed alone. |
| PUT | `/api/email-templates/:id` | same shape (NO `stableKey`) | updated row | `400` / `404`. A `stableKey` in the payload is silently ignored — only the registry seed can set it. |
| DELETE | `/api/email-templates/:id` | — | `{ ok }` | `404` if missing. The `email_log` rows survive (FK is nullable on delete; we keep history intact). |
| GET | `/api/emails/preview?reservationId=N&templateId=M` | — | `{ to, subject, body, missingVariables: [] }` | Renders against the live reservation context. `404` if reservation/template missing. |
| POST | `/api/emails/send` | `{ reservationId, templateId, overrides?: { subject?, body?, to? } }` | `{ ok, emailLogId, sentAt }` | `overrides.to` is the operator-typed recipient, used + persisted to the client only when the client has no email on file (§3 rule 10). `409 EMAIL_NOT_CONFIGURED`, `404 RESERVATION_NOT_FOUND`, `404 CLIENT_NO_EMAIL`, `400 INVALID_EMAIL`. |
| GET | `/api/emails/pending` | — | `[{ templateId, reservationId, templateName, clientFullName, clientEmail, propertyName, startDate, sendDate, hasClientEmail }]` | Sorted `startDate ASC`. See §3 rule 8 for the join. |
| POST | `/api/emails/pending/:templateId/:reservationId/acknowledge` | — | `{ ok }` | Logs an `acknowledged-skip` row. |
| GET | `/api/emails/history?limit=&offset=&reservationId=&templateId=&status=` | — | `{ rows: […], total }` | Paginated. |

Auth: all under the existing global `requireAuth` (same as every other private endpoint).

### 4.4 Full context tokens

The context builder produces the following flat object — the renderer accepts only these
keys; everything else passes through as empty string.

| Token | Source | Format |
|---|---|---|
| `clientFirstName` | `clients.firstName` | string |
| `clientLastName` | `clients.lastName` | string |
| `clientFullName` | `${firstName} ${lastName}` trimmed | string |
| `clientEmail` | `clients.email` | string |
| `clientPhone` | `clients.phone` | string |
| `clientAddress` | concat of `streetNumber` + `street` + `postalCode` + `city` | string |
| `reservationNumber` | `reservations.reservationNumber` (gated by `{{#if hasReservationNumber}}`) | `AAAA-MM-###` — see `specs/reservations/reservation-number-and-search.md` |
| `startDate` | `reservations.startDate` | `dd MMMM yyyy` (FR locale) |
| `endDate` | `reservations.endDate` | same |
| `checkInTime` | `reservations.checkInTime` ⇢ fallback `property.defaultCheckIn` | `HH:mm` |
| `checkOutTime` | `reservations.checkOutTime` ⇢ fallback `property.defaultCheckOut` | `HH:mm` |
| `nights` | `diffDays(start, end)` | integer |
| `adultsCount` / `teensCount` / `childrenCount` / `babiesCount` | reservation columns | integers |
| `totalGuests` | sum of adults+teens+children+babies | integer |
| `propertyName` | `properties.name` | string |
| `propertyWithArticle` | `properties.nameArticle` + `properties.name` | `au Gite` / `à la Tente` / `à l'Aventura Lodge` / `aux Gîtes` (apostrophe form elides) |
| `propertyAddress` | TBD (property addresses aren't stored today) | empty string for now, populated when the column lands |
| `finalPrice` | `reservations.finalPrice` | `123,45 €` |
| `depositAmount` | `reservations.depositAmount` | same |
| `depositDueDate` | `reservations.depositDueDate` | FR date |
| `balanceAmount` | `reservations.balanceAmount` | same |
| `balanceDueDate` | `reservations.balanceDueDate` | FR date |
| `cautionAmount` | `reservations.cautionAmount` | same |
| `optionsList` | sorted by option title, comma-separated; empty string when no options | string |
| `bedConfig` | aggregates `singleBeds`, `doubleBeds`, `babyBeds`; e.g. `"1 lit double, 2 lits simples"`; omits zero counts; empty when all zero | string |
| `companyName` / `companyPhone` / `companyEmail` | `app_settings` | strings |
| `senderName` | `app_settings.smtpFromName` (fallback `companyName`) | string — email sender display name, used in the signature |

Booleans for conditional blocks:

| Boolean | Truthy when |
|---|---|
| `hasBedLinenOption` | At least one `reservation_options` row whose linked option has `autoOptionType = 'bed_linen'`. |
| `cautionNotBanked` | `reservation.cautionAmount > 0` AND `reservation.depositPaid != 1`. (Naming proxies the user request: "no bank deposit made yet"; revisit when a dedicated `cautionMethod` column lands.) |
| `hasOptions` | Any `reservation_options` row exists. |

---

## 5. Data model

Two new tables (below) + one new column on `properties`, all idempotent at boot.

**`properties.nameArticle`** (added 2026-06-08, rule 13) — the operator-chosen French
article for the property name, used by `{{propertyWithArticle}}` in client emails:

```sql
ALTER TABLE properties ADD COLUMN nameArticle TEXT DEFAULT 'au';
-- effective values, enforced in propertiesModel (off-list → 'au'): 'au' | 'à la' | "à l'" | 'aux'
```

Existing rows backfill to `'au'`; the operator adjusts it per property from the property
detail form. No data loss.

```sql
CREATE TABLE IF NOT EXISTS email_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- Stable key used by the file-based default-template seed to know "did I already insert
  -- this one?" across boots. NULL for operator-created templates (they have no seed key).
  -- UNIQUE so re-running the seed never creates a duplicate.
  stableKey TEXT UNIQUE,
  name TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  dayOffset INTEGER NOT NULL,
  sendMode TEXT NOT NULL DEFAULT 'manual', -- 'auto' | 'manual'
  enabled INTEGER NOT NULL DEFAULT 1,
  createdAt TEXT DEFAULT (datetime('now')),
  updatedAt TEXT DEFAULT (datetime('now')),
  CHECK (sendMode IN ('auto', 'manual'))
);
CREATE INDEX IF NOT EXISTS idx_email_templates_enabled_offset
  ON email_templates(enabled, dayOffset);

CREATE TABLE IF NOT EXISTS email_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  templateId INTEGER, -- nullable: a manually-edited one-off send has no template
  reservationId INTEGER NOT NULL,
  sentAt TEXT NOT NULL DEFAULT (datetime('now')),
  status TEXT NOT NULL, -- 'sent' | 'failed' | 'acknowledged-skip'
  errorMessage TEXT DEFAULT '',
  renderedSubject TEXT NOT NULL,
  renderedBody TEXT NOT NULL,
  recipientEmail TEXT NOT NULL DEFAULT '',
  CHECK (status IN ('sent', 'failed', 'acknowledged-skip'))
);
CREATE INDEX IF NOT EXISTS idx_email_log_reservation ON email_log(reservationId);
CREATE INDEX IF NOT EXISTS idx_email_log_status_sent ON email_log(status, sentAt DESC);
CREATE INDEX IF NOT EXISTS idx_email_log_template_res ON email_log(templateId, reservationId);
```

**Why no UNIQUE constraint** on `(templateId, reservationId, status)`: the cron + manual
send + acknowledge flows all rely on the "any row with status='sent' wins" semantic, which
a simple `existsFor(templateId, reservationId, ['sent','acknowledged-skip'])` covers. A
failed send is allowed to coexist with a future successful retry — the history then carries
both rows, which is the audit trail the operator wants.

**Default-template seed (registry-driven):** `defaultEmailTemplatesSeed.js` iterates
`DEFAULT_TEMPLATES` from `defaultEmailTemplatesRegistry.js`. For each entry:

1. `SELECT id FROM email_templates WHERE stableKey = ?` — if a row already exists, skip
   (the operator may have edited the body / name / enabled flag — never overwrite).
2. Otherwise `INSERT INTO email_templates (stableKey, name, subject, body, dayOffset,
   sendMode, enabled) VALUES (...)`.

Re-runs on every boot are no-ops in steady state. Re-seeds a default if the operator
deleted it (the row with that stableKey is back).

**UI badges** mark the origin: rows with a non-null `stableKey` carry a small
`Modèle livré` chip in the list (so the operator knows they came with the app); deletable
like any other row, but re-seed on the next boot.

**Data impact:** Two new tables; nothing else touched. Idempotent at boot, additive only.
Documented as a `Migration` note in `CHANGELOG.md`.

## 6. UI / UX

### 6.1 `EmailTemplatesPage` (`/emails`) — the **Emails page**

**Reworked 2026-06-08 (see §6.10).** The page is no longer a single table; it hosts a
`PageHeader` titled **« Emails »** followed by **two encadrés (cards)**, stacked:

```
Emails                                                  [⟲ Voir l'historique]

┌─ Emails à envoyer ──────────────────────────────────────────────────────┐
│ Client          Logement   Séjour       Modèle           Actions          │
├──────────────────────────────────────────────────────────────────────────┤
│ Jean Dupont     Villa A    14 juin      Rappel arrivée   [Ignorer]        │  ← row click → preview/send
│ jean@dupont.fr                                                            │     name click → resa sheet
│ Sophie Martin   Le Gîte    15 juin      Rappel arrivée   [Ignorer]        │     row → send dialog
│ ⚠ Adresse manquante                                                       │     (type email in dialog)
└──────────────────────────────────────────────────────────────────────────┘

┌─ Modèles d'emails ───────────────────────────────  [+ Nouveau modèle] ───┐
│ Nom                            Quand        Mode      Activé              │
├──────────────────────────────────────────────────────────────────────────┤
│ Rappel arrivée — J-7  [Livré]  J-7          [Manuel]  [✓]          [🗑]  │  ← row click → edit dialog
│ Bienvenue le jour J            J            [Auto]    [✓]          [🗑]  │
└──────────────────────────────────────────────────────────────────────────┘
```

**Card 1 — « Emails à envoyer »** (`EmailPendingList`): the manual-email queue that used
to live only behind the dashboard popup, now rendered inline.
- **Hidden entirely when the queue is empty** (no empty-state card — only Card 2 shows).
- **Every row is clickable → `EmailManualSendDialog`** (preview, edit subject/body, send),
  including rows whose client has no email address (they keep the `⚠ Adresse manquante`
  chip; the operator types the address in the dialog — see §3 rule 10).
- **Click on the client name → the reservation sheet** (`/reservations/:reservationId`);
  the click is isolated (`stopPropagation`) so it never triggers the row's send dialog.
- **`Ignorer`** action → confirm → acknowledge (unchanged behaviour, `stopPropagation`).

**Card 2 — « Modèles d'emails »** (`TableCard`): the template library.
- **Row click → the edit dialog** for that template (the dedicated `✎` edit icon is
  removed; the row itself is now the edit affordance).
- The **enabled `Switch`** and the **`🗑` delete** icon stay in the row and isolate their
  clicks (`stopPropagation`) so toggling / deleting never opens the edit dialog.
- `[+ Nouveau modèle]` sits on the card header.
- **Any template change (create / edit / delete / enable toggle) refreshes Card 1.** The
  pending queue is never a stored snapshot: `listPending` recomputes the
  `(template × reservation)` pairs live, and each preview/send re-renders the template
  against the live context — so editing a template's content, `dayOffset`, `sendMode` or
  `enabled` flag immediately reshapes the queue and its rendered emails. The page re-fetches
  the queue after every template mutation so the operator sees the regenerated list at once.

A `[Livré]` chip (`Modèle livré`) is rendered when `template.stableKey != null` so the
operator can tell registry-seeded templates from their own creations. Both kinds are fully
editable + deletable (a deleted registry template re-seeds on next boot).

Edit dialog:

```
Nom            [ Rappel arrivée — J-7                                  ]
Quand envoyer  [ -7 ] jours par rapport au début de séjour
                  ↳ Négatif = avant; positif = après; 0 = jour J.
Mode d'envoi   ( • Manuel  ○ Automatique )
Activé         [✓]

Sujet          [ Préparation de votre séjour à {{propertyName}}         ]

Corps          ┌──────────────────────────────────────────────────────┐
               │ Bonjour {{clientFirstName}},                          │
               │                                                       │
               │ Nous préparons votre séjour à {{propertyName}}.       │
               │ […]                                                   │
               └──────────────────────────────────────────────────────┘

       Variables : [Nom] [Prénom] [Logement] [Arrivée] [Départ] …
       Conditions : [Si linge de lit] [Si caution non encaissée] [Sinon] [Fin si]
```

Buttons under the body insert the token at the current cursor position. A short helper
text reminds the operator that an unknown variable renders empty.

### 6.2 Dashboard pending email widget (`DashboardPage`)

```
┌─────────────────────────────────────────────┐
│ ✉  Emails à vérifier — 3                    │
│    3 messages à envoyer pour ces 7 derniers │
│    jours.                                    │
│    [Voir et envoyer]                         │
└─────────────────────────────────────────────┘
```

Hidden entirely when the count is 0. **Clicking the widget navigates to the Emails page
(`/emails`)** — specifically its « Emails à envoyer » card (§6.1, Card 1). The
old `EmailPendingDialog` popup is **removed**: the queue is reviewed inline on the page,
not in a modal.

### 6.3 `EmailPendingList` (inline card on the Emails page)

A presentational component rendering the manual-email queue as rows. It replaces the
removed `EmailPendingDialog`; the parent (`EmailTemplatesPage`) owns the data fetch, the
`EmailManualSendDialog`, the acknowledge confirm, and the reservation navigation.

```
┌─ Emails à envoyer ──────────────────────────────────────────────────────┐
│ Client          Logement       Séjour          Modèle            Actions │
├──────────────────────────────────────────────────────────────────────────┤
│ Jean Dupont     Villa A        14-17 juin      Rappel arrivée    [Ignorer]│  row → send dialog
│ jean@dupont.fr                                                            │  name → resa
│ Sophie Martin   Le Gîte        15-19 juin      Rappel arrivée    [Ignorer]│
│ ⚠ Adresse manquante                                                      │  not row-clickable
└──────────────────────────────────────────────────────────────────────────┘
```

- **Row click → `EmailManualSendDialog`** (every row, even without a client email — the
  dialog then offers an editable recipient field, §3 rule 10).
- **Client name click → `/reservations/:reservationId`** (`stopPropagation`).
- **`Ignorer`** → confirm dialog → POST acknowledge → reload (`stopPropagation`).

### 6.4 `EmailManualSendDialog`

When opened from a reservation page (action bar) or from a queue row on the Emails page:

```
Aperçu de l'email

┌─ banner ──────────────────────────────────────────────────────────────┐
│ ✉  Destinataire                                                         │
│    jean@dupont.fr                                                       │
└────────────────────────────────────────────────────────────────────────┘

Modèle    [ Rappel arrivée — J-7              ▾ ]
Sujet     [ Préparation de votre séjour à Villa A          ]

Corps     ┌──────────────────────────────────────────────┐
          │ Bonjour Jean,                                 │
          │                                               │
          │ Nous préparons votre séjour à Villa A …      │
          │ […]                                           │
          └──────────────────────────────────────────────┘

Variables manquantes : aucune
                                                    [Annuler] [Envoyer]
```

- **Banner (bandeau)** at the top of the dialog body: shows the recipient only. When the
  client **has** an email it is shown read-only; when the client **has none** the banner
  shows an **editable email field** (the address is saved to the client on a successful
  send — §3 rule 10).
- **Footer actions:** `Annuler` then `Envoyer` (Annuler on the left of Envoyer). `Envoyer`
  is disabled while loading / sending or until a syntactically valid recipient is present.
- Subject + body are editable before send (free-form tweak; not persisted to the template).
- On `xs`, the banner stacks: email above a full-width `Envoyer` button.

### 6.5 `EmailHistoryPage` (`/emails/historique`)

`DataPageScaffold`, paginated list:

```
Historique des emails

Filtres : [Modèle ▾] [Statut ▾] [Réservation 🔍]

┌────────────────────────────────────────────────────────────────────────┐
│ Date / heure       Modèle             Destinataire    Statut    Sujet │
├────────────────────────────────────────────────────────────────────────┤
│ 07/06/2026 08:00   Rappel arrivée    jean@…           ✓ Envoyé  Préparation…│
│ 06/06/2026 08:00   Bienvenue         marc@…           ✗ Échec   …            │
└────────────────────────────────────────────────────────────────────────┘
                                                  Prev / Next
```

Each row exposes two icon actions (Actions column, right-aligned):

- **👁 Voir l'email** → `EmailLogViewDialog` (read-only preview with rendered subject +
  body + the error message if status=`failed`). The body opens **as the guest read it**
  (« Mis en forme », 2026-12-07): `GET /api/emails/history/:id/html` rebuilds the HTML part from
  the stored text with the send's own derivation (`utils/guestEmailHtml.js`), with today's logo
  and colours, shown in `SandboxedHtmlFrame`. The logo is decoded on the spot when no send or
  other preview has read it yet, so the first view after a restart carries it too (fixed
  2026-12-08, it showed without it in production on v4.21.0). « Texte brut » shows the stored
  text; it is also what shows when the HTML cannot be had.
- **↻ Renvoyer cet email** (all statuses — `sent`, `failed`, `acknowledged-skip`) → opens
  the existing `EmailManualSendDialog` pre-filled with the row's `reservationId`,
  `reservationStartDate` and `defaultTemplateId` (the row's `templateId`). The content is
  **re-generated from the template with the current reservation/client data** and stays
  fully editable (recipient, subject, body) before sending. Sending goes through the
  standard `POST /emails/send` path, which logs a **new** `email_log` row (`status: 'sent'`,
  `channel: 'smtp'`) — the original row is never mutated. On success the history reloads so
  the fresh send appears at the top. The action is **disabled when the template was deleted**
  (`templateId` null → nothing to re-render); tooltip explains why. If the original template
  is merely *disabled*, `EmailManualSendDialog` keeps it selectable so the resend uses the
  exact template it was sent with, never a silent fallback to the first enabled one.

### 6.6 `ReservationPage` action bar (reservation mode only)

A new icon button "Envoyer un email" (`MailOutline`) between the existing actions.
Hidden when the client has no email address; disabled with a tooltip when SMTP isn't
configured.

### 6.7 Sidebar

```
[…]
✉  Emails
   ├ Modèles
   └ Historique
```

### 6.8 Responsive

- **Emails page** (`EmailTemplatesPage`): the two cards stack vertically on every
  breakpoint. Each card's table scrolls horizontally inside its `TableCard` container on
  `xs` (no page-level horizontal scroll). The « Voir l'historique » action moves under the
  title on `xs`.
- `EmailHistoryPage`: existing `DataPageScaffold` already responsive. On `xs`, table →
  stacked cards via the scaffold default behaviour.
- All dialogs use `FormDialog` with `fullScreen={isMobile}`.
- Body text area: `minRows={8}` on `md+`, `minRows={12}` on `xs` (more vertical real
  estate when the keyboard is up).
- Variable / condition picker chips wrap to multiple rows on narrow screens.

### 6.9 Sticky action bar

- **Emails page** (`EmailTemplatesPage`): a `PageHeader` titled « Emails » with a
  « Voir l'historique » link action; the `+ Nouveau modèle` action lives on the « Modèles
  d'emails » card header (not the page header), since it is scoped to that card.
- `EmailHistoryPage`: `<PageActionBar title="Historique des emails" />`, no save action
  (read-only).

### 6.10 Emails page rework (2026-06-08)

Follow-up to the initial email-automation PR. The standalone "Modèles d'emails" table
becomes a unified **Emails page** with two cards, and the manual-email queue moves out of
the dashboard popup onto the page:

1. **Two encadrés on `/emails`** — « Emails à envoyer » (top, hidden when empty) +
   « Modèles d'emails » (always shown).
2. **Template row click → edit dialog** (the per-row `✎` edit icon is dropped; delete +
   enabled switch stay and `stopPropagation`).
3. **Queue row click → `EmailManualSendDialog`** (preview + edit + send); **every row is
   clickable, even without a client email** — the dialog then offers an editable recipient
   field (§3 rule 10).
4. **Queue client-name click → reservation sheet** (`/reservations/:reservationId`).
5. **Dashboard widget** (`EmailPendingAlert`) now **navigates** to the Emails page instead
   of opening a popup; the `EmailPendingDialog` popup is **removed**.

New component: `EmailPendingList` (presentational queue table). Removed: `EmailPendingDialog`.

6. **Route renamed** `/emails/modeles` → **`/emails`** (the page is no longer just the
   templates library). The old `/emails/modeles` path stays as a `<Navigate replace>`
   redirect so bookmarks don't break; the sidebar entry + `roles.js` route map use `/emails`.

### 6.11 Property name article (2026-06-08)

The property detail form gains an « Article du nom (emails clients) » select — `au` /
`à la` / `à l'` / `aux` — with a live preview ("votre séjour au Gite"), placed in the
inline property form just above the capacity fields. The value is stored on
`properties.nameArticle` and consumed by `{{propertyWithArticle}}` in templates (§3 rule
13). The variable picker in the template editor exposes the new token as
« Logement + article ».

---

## 7. Test plan

### Server unit tests (target ~25 new cases)

- [x] `tests/email-template-renderer.unit.test.js` — variable substitution (multi-token,
      missing, repeated); conditional `{{#if}}…{{/if}}`; `{{else}}` branch; nested blocks
      pass-through warning; malformed `{{#if}}` left verbatim; subject + body both
      rendered.
- [x] `tests/properties-model.unit.test.js` — _(rule 13)_ `normalizeNameArticle` keeps the
      four canonical articles, trims, and falls back to `'au'` on blank / off-list / undefined.
- [x] `tests/email-template-article-migration.unit.test.js` — _(rules 13 + 14)_ the boot
      content migrations: `séjour à {{propertyName}}` → `séjour {{propertyWithArticle}}` and
      signature `{{companyName}}` → `{{senderName}}`, both idempotent, scoped to the shipped
      `arrival_reminder_7d` template, leaving operator templates + the plain Logement line alone.
- [x] `tests/email-greeting-placeholder-client.unit.test.js` — _(rule 19)_ « Ical Airbnb »,
      « Ical Lodgify », « Reserved », « Closed Not available » greeted « Bonjour, » / « Hello, »; a
      guest keeps their name; a non-name empty token keeps its spaces (4 tests).
- [x] `tests/email-context-builder.unit.test.js` — _(rules 13 + 14 added)_ `propertyWithArticle`
      joins article + name (`au Gite`, `à la Tente`, `aux Gîtes`), elides the apostrophe
      form (`à l'Aventura Lodge`), defaults to `au`, empty when no name; `senderName` uses
      `smtpFromName` and falls back to `companyName`. Plus existing:
      `nights`, `totalGuests`, `bedConfig`
      formatting (omits zero counts), `optionsList` sort, `hasBedLinenOption` truthy/falsy,
      `cautionNotBanked` truthy/falsy, missing client email → empty string + flag.
- [x] `tests/date-fr.unit.test.js` — `formatDateLong('2026-06-15')` → `'15 juin 2026'`;
      empty → `''`; malformed → `''`.
- [x] `tests/default-email-templates-seed.unit.test.js` — fresh DB seeds every registry
      entry (currently one); pre-existing rows with matching `stableKey` are skipped;
      operator edits to a registry row are NEVER overwritten by re-seeding; a deleted
      registry row gets re-inserted on next boot; idempotent on consecutive runs.
- [x] `tests/default-email-templates-registry.unit.test.js` — every registry entry has
      a non-empty `stableKey` + unique across the array; each entry's `subject` + `body`
      reference at least one supported variable (lint-ish check to catch typos).
- [x] `tests/email-templates-model.unit.test.js` — CRUD; `listEnabled()` returns
      `enabled=1` only.
- [x] `tests/email-templates-controller.unit.test.js` — `400` on bad sendMode / out-of-range
      dayOffset / missing subject / missing body; `404` on missing id; happy paths.
- [x] `tests/email-log-model.unit.test.js` — insert; `existsFor` matches by status set;
      pagination; history filters; **past-arrival guard (§3 rule 8):** a before-arrival J-2
      reminder is dropped once `startDate` is past while an upcoming one is kept; a post-stay
      (`dayOffset > 0`) email survives a past `startDate`.
- [x] `tests/emails-controller.unit.test.js` — preview shapes; send happy path (mocked
      `emailService.send`); send returns `409 EMAIL_NOT_CONFIGURED`; send returns `404
      CLIENT_NO_EMAIL`; acknowledge logs an `acknowledged-skip` row; pending join
      filters out already-sent + already-acknowledged pairs. **Recipient backfill (§3 rule
      10):** typed `overrides.to` on an email-less client sends to it + persists it on the
      client; `404 CLIENT_NO_EMAIL` when none typed; `400 INVALID_EMAIL` on a malformed
      address; a client that already has an email ignores the override.
- [ ] `tests/email-scheduled-task.unit.test.js` — cron pass: sends every `auto` matched
      reservation; skips already-sent pairs; logs failures; ignores `manual` templates;
      ignores devis (`kind='devis'`).
- [ ] Full server suite stays green.

### Client tests (Vitest — 38 cases across 7 files)

- [x] `client/src/pages/__tests__/EmailTemplatesPage.test.js` — **Emails page** (§6.10):
      two cards render; the « Emails à envoyer » card is hidden when the queue is empty and
      shows rows when not; a template **row click** opens the edit dialog; the delete icon /
      enabled switch do NOT open the edit dialog; a queue **row click** opens
      `EmailManualSendDialog`; a queue **client-name click** navigates to
      `/reservations/:id`; create-dialog validation; variable picker inserts at cursor.
- [x] `client/src/components/__tests__/EmailManualSendDialog.test.js` (11) — preview reflects
      template; editable subject + body bound to local state; send calls `api.sendEmail`
      with overrides; missing variables shown; banner surfaces the recipient; footer shows
      `Annuler` left of `Envoyer`; `Annuler` closes; **email-less client → editable address
      field, send disabled until valid, malformed address stays disabled, typed address
      passed as `overrides.to`**; a client that already has an email is read-only and sends
      no `overrides.to` (§3 rule 10); `EMAIL_NOT_CONFIGURED` error surfaced.
- [x] `client/src/components/__tests__/EmailPendingList.test.js` — empty list renders
      nothing; rows render; missing-address row shows the chip but is **still clickable**
      (fires `onPreview`); row click fires `onPreview`; client-name click fires
      `onOpenReservation` (and not `onPreview`); `Ignorer` fires `onAcknowledge`.
      _(Replaces the removed `EmailPendingDialog.test.js`.)_
- [x] `client/src/components/__tests__/EmailPendingAlert.test.js` — dashboard widget:
      hidden while loading and when count = 0; shows count + clients-without-email; click
      **navigates to `/emails`** (no longer opens a popup).
- [x] `client/src/components/__tests__/EmailLogViewDialog.test.js` (4) — read-only log
      preview: subject/body/recipient; failure error message.
- [x] `client/src/pages/__tests__/EmailHistoryPage.test.js` (9) — history loads with status
      badge + subject; empty state; status + reservation filters re-query; pagination
      boundaries + next-page offset; view icon opens the detail dialog; resend icon opens the
      send dialog prefilled with the row template; resend disabled when the template is deleted.
- [x] `client/src/components/__tests__/SettingsSmtpSection.test.js` (11) — fields render;
      onChange forwarding; server validation errors; test button enable/disable rules
      (host + fromEmail + saved-or-drafted password); spinner while testing; result alert;
      disabled state.

### End-to-end tests (Playwright)

- [x] `e2e/specs/emails/emails-page.spec.js` (3) — the Emails page renders the two cards +
      the seeded « Rappel arrivée — J-7 » template with zero console errors; a template row
      click opens the « Modifier le modèle » dialog; « Voir l'historique » navigates to
      `/emails/historique`.

### Manual UI verification (after Commit 2)

- [ ] Configure SMTP in `/settings`. Send a test email. Confirm reception.
- [ ] Create a reservation with a client email + the bed-linen option ticked + caution
      unpaid. Set its start date to today+7. Open the new "Envoyer un email" action →
      preview shows `bedConfig` block + caution reminder. Send → email arrives.
- [ ] Same reservation without bed-linen option → preview omits the bed-config block.
- [ ] Same reservation with `depositPaid = 1` → preview omits the caution reminder.
- [ ] Default template seed: drop the table and reboot — exactly one template seeded.
- [ ] Pending list flow: set a reservation's start date so today is J-7. Restart cron
      manually (or wait for 8 AM). Confirm the manual template flagged it. Acknowledge
      one → drops out. Send another → drops out.
- [ ] Mobile breakpoint: every dialog stacks readably.

## 8. Out of scope

- **Bilingual emails** (FR only). The body is plain text; the operator can hand-translate
  if needed.
- **Inline images / PDF attachments.** ~~HTML bodies — plain text only.~~ Lifted 2026-10-19 (UI/UX
  review, decision 15): guest emails also carry an HTML part derived from the same text
  (specs/emails/guest-email-texts-made-simple.md rules 37–39).
- **Cancellation handling.** GuestFlow doesn't carry a cancelled flag today; the cron
  doesn't skip cancelled stays.
- **Email open / click tracking.** No tracking pixels, no link rewriting.
- **Per-property templates.** One global library; the operator can encode property
  specifics in the body via `{{propertyName}}` etc.
- **Retry on transient SMTP failure.** A `failed` row stays as an audit trail; the
  operator re-sends manually if needed.
- **Recurring / event-based triggers other than `startDate ± N days`.** No "send when
  status changes", no "send when deposit paid", etc.
- **In-app AI prompt to draft a template.** No live LLM call from inside GuestFlow for
  this PR — that would mean an API key in `app_settings`, encryption, rate limiting, a
  prompt UI, and graceful error handling, all of which is a feature of its own. The
  AI-friendly entry point is instead the **registry file** (§3 rule 6): when Adrien asks
  Claude in chat to "add a J-1 access-codes reminder", Claude appends one object to
  `defaultEmailTemplatesRegistry.js` + one unit case. Single source file, no DB
  migration, no controller change.

## 9. Open questions

(Resolved during scope discussion 2026-06-07.)

- Q: Multi-template or single template?
  - A: Multi. CRUD on `/emails`.
- Q: FR or bilingual?
  - A: FR only for this PR. Bilingual is a future PR if foreign-client volume grows.
- Q: Auto, manual, or both?
  - A: Both. Per-template `sendMode` flag. Manual templates surface as a dashboard
    notification with an acknowledge mechanism. Adrien explicitly wanted this hybrid.
- Q: SMTP — new transport for guest emails, or reuse the existing admin one?
  - A: **Reuse** (decided 2026-06-07). Single `emailService.send()` + single SMTP
    config from `app_settings`. Same `From:` as the admin "first connection" email.
- Q: How does Adrien add automated emails "via an AI prompt"?
  - A: Registry-based (decided 2026-06-07). A file
    `utils/defaultEmailTemplatesRegistry.js` holds every shipped default template as
    a self-contained object. Adding a new one = appending an object + a one-line test
    case. This keeps AI-assisted additions to one source file change. An in-app LLM
    integration is explicitly out of scope (see §8).

Remaining unresolved:
- Q: Should the "Envoyer un email" action on the reservation page also let the operator
  pick a recipient other than the client email (e.g. an internal owner address)?
  - A: Deferred. Today the recipient is always the client email. If a co-host scenario
    appears, add a small recipient override field in the manual send dialog.

---

## Implementation progress

- **2026-10-28 — Implemented** (status was left on Approved after the merge). Templates, send modes, the
  daily pass, the manual queue and dialog, the history page and the `EMAIL_NOT_CONFIGURED` handling are in
  the code; later specs (guest-email-sequence, no-automatic-email-without-approval, email-texts) amend them.
  Left unticked in §7: the pure-UI manual walkthroughs.
