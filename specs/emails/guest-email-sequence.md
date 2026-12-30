# Guest email sequence — from confirmation to the new-year greetings

| Field | Value |
|---|---|
| **Status** | Implemented (2026-09-18) |
| **Branch** | `feature/guest-email-sequence` _(Claude-managed)_ |
| **Created** | 2026-09-18 |
| **Author** | Adrien |
| **Related PR** | #561 |
| **Decision record** | `docs/specs/2026-09-18-guest-email-sequence.html` — the interactive review (rendered mails on real cases, the decisions below) |
| **Related** | `specs/emails/email-automation.md`, `specs/emails/no-automatic-email-without-approval.md`, `specs/emails/email-history-rolling-window.md`, `guest-gate-access` (PR #547, closed unmerged; the shipped gate is `specs/guest-app/gate-access-sowel-connector.md`) (PR #547, see rule 34) |

> **Reviewed 2026-11-26 (spec reorganization).** Rules 15, 16, 18, 19 and the Goal described the removed `emailAutoSendEnabled` master switch; they now state the per-template mode (`specs/settings/settings-rationalization.md` rule 17b; `server/src/domains/emails/utils/autoSendPolicy.js`, `emailTemplatesController.js:113`).

---

## 1. Context

GuestFlow mails guests through templates stored in `email_templates`, seeded once from
`utils/defaultEmailTemplatesRegistry.js`, rendered by the in-house engine of
`utils/emailTemplateRenderer.js` (`{{var}}` + single-level `{{#if}}…{{else}}…{{/if}}` — **not**
Handlebars: no nesting, no loops, plain-text output) against the context built by
`utils/emailContextBuilder.js`.

Nine guest templates exist today. Six ask for money (deposit/balance requests and reminders,
full-payment request, unpaid-balance cancellation notice) and are **no longer used in practice**:
every property is now paid in full at booking. The three others are the confirmation (sent when an
online payment confirms a stay), the J-7 and the J-2 reminders. Nothing is sent after the stay.

Since August 2026 (`specs/emails/no-automatic-email-without-approval.md`) a master switch
`emailAutoSendEnabled` was OFF in production (replaced on 2026-09-21 by each template's own mode,
`specs/settings/settings-rationalization.md` rule 17b): the 08:00 pass was not even scheduled, and every due
email waited in « Emails à envoyer » for a click. That switch was the answer to a version that mailed
duplicate dunning emails to guests who had already paid.

Two properties of the current email log make it unfit to guard a post-stay sequence:

1. **`email_log` is purged 3 days after arrival** (`emailLogModel.purgeRealizedStays`,
   `specs/emails/email-history-rolling-window.md`). A J+1 logged there would be deleted a few days later,
   and the queue's 7-day lookback would propose it again — the very mechanism of the August
   duplicates.
2. **Nothing makes a (template, reservation) pair unique.** Every path checks the log, sends, then
   writes: two concurrent paths (Qonto webhook + poll, two clicks) can both send. The « Envoyer »
   button checks nothing at all.

The copy of the sequence was written by Adrien (document of 17/09/2026) and reworked with him on
18/09/2026 in the decision record. It depends on what each property includes: **La Granja** (GuestFlow
« Gite ») includes the bed linen only; **L'Estiva** (« Aventura lodge ») includes bed linen, bath
linen and end-of-stay cleaning. Today only the bed linen is resolved from the property defaults, so a
platform booking imported from iCal at L'Estiva (no option lines) is told « le ménage n'a pas été
réservé, il reste à votre charge » — false.

## 2. Goal

Every guest receives, exactly once (automatically only for the templates the operator switched to « Automatique »; otherwise proposed for approval), a warm sequence of six emails — confirmation,
J-7, J-2, J+1, the November gift-voucher email and the January greetings — whose content matches
what their property includes and what they booked, and the operator can see in advance, without
sending anything, what will leave, to whom and when.

## 3. Functional rules

### 3.1 The sequence

| # | Key (`stableKey`) | When | Who |
|---|---|---|---|
| 1 | `reservation_confirmation` (existing, rewritten) | The day the reservation is created (payment is taken at booking) | **Every channel with a client address** (was: direct channels only) (Amended 2026-12-23 by specs/emails/stay-app-from-booking.md); one conditional sentence after the « Départ » line points to the stay app for the arrival and departure hours when the stay has an app link, without a link (Amended 2026-12-23 by specs/guest-app/guest-app-early-late-booking.md rule 23) |
| 2 | `arrival_reminder_7d` (existing, rewritten) | `startDate − 7 days` | Every channel |
| 3 | `arrival_reminder_1d` (existing, rewritten — still J-2) | `startDate − 2 days` | Every channel |
| 4 | `guest_thanks_j1` (new) | `endDate + 1 day` | Every channel |
| 5 | `season_gift_vouchers` (new) | 15 November | Past guests, except Airbnb / Booking |
| 6 | `season_new_year` (new) | 6 January | Past guests, except Airbnb / Booking |

The former J+7 satisfaction survey and the « season reminder, 8 weeks before the anniversary » are
**dropped** (decision 2026-09-18).

### 3.2 Eligibility

1. Only `kind = 'reservation'` rows are considered. A cancelled stay (`kind = 'cancelled'`) or a
   deleted one (iCal cancellation) receives nothing more from the moment it is cancelled.
2. **Confirmation** — every channel with a client address, no platform name tested (Amended 2026-12-23 by specs/emails/stay-app-from-booking.md); due on `date(createdAt)`. An online payment confirming
   a **direct** stay sends it immediately through the same ledger (rule 13), so the daily pass finds it
   already claimed; a platform stay waits for the pass (stay-app-from-booking rule 5). A stay whose `startDate` is before
   `date(createdAt)` (entered a posteriori) receives none (« Séjour saisi après l'arrivée », rule 5bis).
3. **J-7** — not sent when `startDate − 7 ≤ date(createdAt)` (booked less than 7 days before arrival).
4. **J-2** — not sent when `startDate − 2 ≤ date(createdAt)`. The confirmation of a stay booked two
   days or less before arrival then carries the arrival essentials (rule 20).
5. **J+1** — due on `endDate + 1`, read at send time: a shortened stay (edited `endDate`) moves it.
6. **November** — one per **client** per year (`seasonKey = 'YYYY-11'`), sent on 15 November to clients
   having at least one past stay, excluding: a stay that ended less than 30 days before; a
   reservation in progress or upcoming; an unsubscribed client; a client flagged « pas de mails
   après séjour »; a client whose only stays are Airbnb or Booking (relay address).
7. **January** — one per client per year (`seasonKey = 'YYYY-01'`), sent on 6 January to the same
   population minus the 30-day rule: past stay, no reservation in progress or upcoming, not
   unsubscribed, not flagged, not Airbnb/Booking-only.
8. **Three post-stay contacts per client at most over any rolling 365 days**, new bookings excluded.
   Counted: J+1, November, January actually sent. Checked at send time, chronologically: a mail that
   would be the 4th is not sent (possible only with two stays in the same year). Verifiable in code
   through the ledger (rule 11).
9. **Unsubscribe** blocks mails 5 and 6 only. It never blocks mails 1 to 4, which serve the stay.
10. **Client flag « Ne pas envoyer les mails après séjour »** (set by the operator on the client
    form) blocks mails 4, 5 and 6 for that client. Mails 1–3 still leave.

### 3.3 Idempotence — one send per key, ever

11. A new ledger table `guest_email_sends` holds one row per **dedup key**:
    - mails 1–4 → `"<stableKey>:r<reservationId>"`;
    - mails 5–6 → `"<stableKey>:c<clientId>:<seasonKey>"`.
    `dedupKey` is `UNIQUE`. The ledger is **never purged** (it is not `email_log`, whose rolling window
    stays as is for the history page).
12. **Claim before send.** Every path inserts the row with `status = 'claimed'` **before** opening
    SMTP (`INSERT … ON CONFLICT(dedupKey) DO NOTHING`); if no row was inserted, nothing is sent and
    the path reports `already-sent`. After the send the row becomes `sent` (with `sentAt`,
    `recipientEmail`, `emailLogId`) or `failed` (with the error). A `failed` row may be re-claimed by a
    later attempt; a `claimed`, `sent` or `skipped` row never.
12bis. **Operator closes a key.** « Ignorer » in the pending queue records the key as `skipped`, and
    « Marquer comme envoyé » records it as `sent`: in both cases the sequence never sends that email
    afterwards. A `skipped` row does not count toward the yearly cap.
13. The claim applies to **every** path that can send a sequence mail: the daily pass, the online
    payment confirmation (`reservationEmailSender`), the queue « Envoyer » button and the manual
    compose dialog. There is no path around it.
13bis. **Deliberate resend.** The history « Renvoyer » action on a sequence mail already `sent` is
    the one exception, and it is explicit: the server refuses it (409 `ALREADY_SENT`) unless the
    request carries `confirmResend: true`, which the client only sends after a confirmation dialog
    (« Ce mail a déjà été envoyé le … Le renvoyer ? »). A resend never touches the original ledger
    row; it adds one with `dedupKey = "<original>:resend:<n>"` and `status` as usual, so the ledger
    keeps every copy that left. No automatic path can set `confirmResend`.
14. A `claimed` row older than 1 hour (process crashed between claim and send) is reported by the
    simulation as « à vérifier » and is **never** re-sent automatically — a possible duplicate is worse
    than a missing email.

### 3.4 Automatic sending — upcoming stays only

15. A sequence template sends automatically only once the operator has switched **that template** to
    « Automatique » (after validating the simulation); every sequence template ships `manual`. There is no
    master switch (removed by `specs/settings/settings-rationalization.md` rule 17b): `utils/autoSendPolicy`
    (`templateAutoSends`, fails closed) is the single answer to « may GuestFlow mail a guest with nobody
    in the loop ».
16. The first time a sequence template is switched to « Automatique », `guestSequenceStartDate` is set to
    that day and shown in Réglages. **No mail whose send date is before `guestSequenceStartDate` is ever sent**, and a
    reservation whose stay ended before that date is out of the sequence entirely (no J+1, no
    November, no January). Past stays are never mailed retroactively.
17. The daily 08:00 pass sends the mails due **today**, plus those due in the last 2 days that are
    still unclaimed (server down at 08:00) — never earlier than `guestSequenceStartDate`.
18. A sequence template left in « Manuel »: J-7 and J-2 are proposed in « Emails à envoyer », the
    confirmation is queued on payment, and mails 4–6 are neither sent nor proposed.
19. The legacy pass (`emailAutoSendRunner`) and the pending queue ignore the sequence keys of the
    templates that are « Automatique », so a sequence mail has exactly one scheduler.

### 3.5 Content rules

20. Content is resolved **per reservation, on the server**, from the property configuration — never
    hard-coded per property:
    - *included* = the property's default options with `offered = 1`, applied **even when the
      reservation carries no option line** (iCal imports) — same rule the laundry and breakfast
      models already use;
    - *booked* = the reservation's paid option lines;
    - *proposable* = options available for the property (`property_options`), client-visible, minus
      included, minus booked; priced at the property's unit price (`property_option_prices`).
21. An option already booked or included is **never** proposed again, in any mail.
22. Prices are always **unit prices** (« 8 € par personne », « à partir de 17 € »). The stay amount appears in the confirmation only, as the
    total tourist tax included (`stayTotalWithTax`, `specs/emails/site-quote-email.md` rule 14h).
23. The nordic bath is mentioned without heating, slot or price: included duration in the
    confirmation (« 1 h de bain nordique privatif », the same in both properties — from the
    property's `freeMinutes` on the bath resource), and « maillots de bain et serviettes » in the J-7.
    Settled on 2026-09-23: the site announces one hour per stay in both properties, and the mails
    must say the same thing. An earlier draft of this spec read 1 h 30 at La Granja; it never matched
    the site and was never the offer.
24. Options are proposed only in the J-7, and worded as a way to travel lighter, never as a sale.
    None in the confirmation (the guest has just paid), none after the stay.
    _Superseded for Solio's stored J-7 on 2026-11-27 (rule 39): the « Pour alléger les courses » paragraph is no longer in
    its wording; options are reached through the stay app's shop._
25. Review solicitation happens **once per stay**, in the J+1, never against any consideration:
    direct → Google only; Gîtes de France / Airbnb / Booking → the platform « si ce n'est pas déjà
    fait », then Google as an optional extra.
26. The unsubscribe link is present on mails 5 and 6 only.
27. The November mail quotes « à partir de » prices per property = the lowest `pricePerNight` of the
    property's `pricing_rules`, read at send time (today 319 € at La Granja, 179 € at L'Estiva).
28. **Seasonal gifts** (decision 2026-09-18), stated in the mail with a deadline:
    - November: for any gift voucher ordered before **15 December**, a *planche du terroir* offered to
      the beneficiary for their first apéritif at the domain;
    - January: for any stay booked before **the last day of February**, the *petit-déjeuner du premier
      matin* offered to the whole family.
    GuestFlow does not apply them automatically: the operator adds the option as offered on the
    reservation (Out of scope).
    _Superseded for the shipped copy (noted at the 2026-10-27 spec review): since phase P (#672,
    specs/plugins/plugins-phase-p-productisation.md) the shipped season templates are neutral and announce no
    gift; Solio's gifts, if any, are the operator's own wording in « Textes des emails »._
29. The complement to collect on site, when any, is one sentence with the amount (« Un complément
    de 45 € reste à régler sur place à votre arrivée ») — no itemised list, no total line.
30. The emails are rendered in the client's language (FR/EN), as today. The EN copy is a translation
    of the FR copy of §6, reviewed by Adrien in the PR.

40. **No wifi in the e-mails** (owner's request, 2026-12-17). The estate's wifi is now one open network (« DomaineSolio »,
    no password) and the stay app shows it; the e-mails say nothing about wifi. The J-7 « pas de wifi » paragraph
    (`wifiParagraph` / `hasWifiParagraph`, stay text `noWifi`) is removed from the shipped templates, the variable list and
    the stay-text catalogue. A boot migration (`server/src/migrations/steps/sinceV4300.js`) strips its block from every stored template and
    deletes the stored `noWifi` texts. The property switch « Wifi » (`properties.hasWifi`) stayed, unused by the e-mails
    (*amended 2026-12-19: removed, a property has Wi-Fi when its network name is filled, settings-fewer-fields rule 16*). Same removal for the J-2 Wi-Fi line: `specs/emails/guest-email-texts-made-simple.md` rule 59.

### 3.6 Operator tools

31. **Simulation** — a page tab and a CLI show, for a date range, every sequence mail that *would*
    leave: date, mail, client, reservation, status (`part` / `ne part pas` / `déjà envoyé` / `à
    vérifier`) and the reason. Same eligibility code as the real pass, no SMTP, no ledger write.
    *Reading of 2026-11-02 — the date window.* The simulation's `from` and `to` are real days (`02-30` used to pass)
    inside [today − 5 years, today + 5 years]: 400 `INVALID_RANGE` with the French `message`, shown by the tab;
    the pending list's simulated `today` is held to the same window (`specs/tech/reservations-backend-mvc.md` rule 13, second reading).
    *Reading of 2026-11-03 (audit R20-C4) — the operator's day.* « Du » opens on the browser's own day and
    « Au » 60 days later (`utils/isoDay.localIsoToday` / `addIsoDays`), never the UTC day: between midnight and
    01:00 / 02:00 in Paris it used to open on yesterday. Test: `components/__tests__/EmailSequenceSimulation.local-day.test.jsx`.
32. The CLI (`scripts/simulate-guest-email-sequence.mjs`) runs against any database given in
    `SIMULATION_DB_PATH`, opened **read-only**, so it can be pointed at a copy of production before
    the switch is turned on. It forces GuestFlow's own `DB_PATH` to an in-memory database first, so no
    module can open the target read-write or run migrations on it (verified by checksum).
33. **Removed (2026-09-28)** — ~~Lost items: a free-text field « Objets oubliés » on the reservation,
    quoted by the J+1.~~ Adrien found it useless: the field stayed empty on every production
    reservation, and a guest who forgot something writes anyway. The field, its endpoint, its column
    and the J+1 sentence (both the filled variant and the « Un objet oublié ? » fallback) are gone;
    the stored templates lose their `{{lostItemsParagraph}}` line at boot (§5).
34. **Gate access** — when PR #547 (`guest-gate-access` (PR #547, closed unmerged; the shipped gate is `specs/guest-app/gate-access-sowel-connector.md`) rule 23) lands, the J-2 « Pour
    venir » block carries the gate code and link. Whichever branch merges second wires it.
    > **Sans test** — nothing to test here yet: the rule commits the branch that merges second to
    > wire the two together, and the test lands with that wiring, in the J-2 render suite.
35. **Fixed at the 2026-10-27 audit — no platform name in the sequence.** « Relay address » (rule 7) is
    the platform's « Adresse e-mail relais » switch, and the platform of the J+1 review sentence is its
    « Où laisser un avis » wording, both set in Paramètres › Plateformes; a migration wrote Solio's
    Airbnb / Booking / Gîtes de France knowledge onto its database, so its e-mails are byte-identical
    (specs/platforms/platform-settings-relay-and-review.md rules 1–7).
36. **« Déjà envoyé le … » is the operator's day** (2026-10-30, audit R9). The simulation dates an
    already-sent mail with the local day of the ledger's `sentAt` (a UTC `datetime('now')`), through
    `vatRegime.bookingDayOf` (`specs/accounting/finance-dashboard-redesign.md` rule 50). *Why:* a mail sent between
    00:00 and 01:00 / 02:00 in Paris read as sent the day before.
37. **The unsubscribe page declares the language it speaks** (audit R42-PUB-L1, 2026-11-10). The page of rule 9, its
    confirmation and its « déjà fait » state carry `<html lang="en">` around the English copy, `lang="fr"` around the
    French one; the neutral unknown-token page stays `fr`. *Why:* it always declared `fr`, so a screen reader or a
    browser's translation offer read the English text as French, while the guest e-mails and the guest app declare
    their language. Test: `tests/email-preferences-lang.unit.test.js`.
38. **The J-7 may say the guests can already order** (2026-11-10, `specs/guest-app/guest-app.md` rules 70, 89, 90; reworded by Adrien's third
    message the same day). The core seed of the J-7 is unchanged and neutral; the guest-app plugin's operator script inserts a
    short paragraph into the *stored* `arrival_reminder_7d` (FR `body`, EN `bodyEn`), just before « Une question » / « Any
    question »: no word about paying, no app name, no tour of features — « Vous pouvez déjà commander ce que vous aimeriez trouver à
    votre arrivée » and, only when the stay holds the nordic bath or has a session offered, « …, et programmer votre séance de bain
    nordique », then the link. Two flat blocks (the renderer's conditionals do not nest) under the plugin's flags `hasStayAppBath`
    and `hasStayAppShopOnly`, with `hasStayAppShop` as their parent condition; all three are server-computed from the same judge
    as the shop (an order can be taken now), so the sentence never promises what the link does not give. The send mode, the subject
    and the eligibility (§3.2; not sent to a stay booked within the week) do not move; a template stays manual unless the operator
    chose otherwise. Plugin inactive → the paragraph renders nothing.
    - *Amended 2026-11-28 (loop R2, RR2-18):* the bath is never « offerte » / « complimentary » in the J-7 (the shipped default and the script already say « votre séance de bain nordique, »). A startup migration
      (`migrations/migrateJ7BathLine.js`, idempotent, those two exact phrases only, in `arrival_reminder_7d` alone) brings a stored template that still carries the old phrase to the same wording. Test: `j7-bath-line-migration.unit.test.js`.
39. **Solio's J-7 presents the stay app instead of three paragraphs** (2026-11-27, Adrien). The stored `arrival_reminder_7d`
    (FR `body`, EN `bodyEn`; subject, send mode and eligibility untouched) loses « Pour alléger les courses » (`localProductsParagraph`),
    « Vous fêtez un événement… » and « Pour commencer à rêver votre séjour… » with its map link. In their place, under `hasStayApp`, one
    paragraph gives the stay app's link (`{{stayAppUrl}}`, « rien à installer ») and a list of what the guest finds there: the
    nordic bath session to book now because the bath needs preparation time (line under `hasStayAppBath`), the events around the
    domain, the shop to order ahead or on site (line under `hasStayAppShop`), the gate opener « active seulement pendant votre
    séjour », the welcome booklet, and « quelques autres surprises ». It replaces rule 38's short paragraph, which
    `tools/livret/import.mjs` (repository `guestflow-plugin-guest-app`) does not re-insert since the body already holds `{{stayAppUrl}}`.
    *Why the gate is a list line and not its link:* the house is told about a stay only 7 days ahead and creates its key at its next
    read (`specs/guest-app/gate-access-sowel-connector.md` rule 2), so at J-7 `{{gateAccessUrl}}` is most often still empty; the
    link itself stays in the J-2 (rule 34). Every block is flat (rule 38: the renderer's conditionals do not nest); the bath and
    shop flags imply `hasStayApp`. This is operator wording in the database, not the core seed, which stays neutral.
    > **Sans test** — operator wording stored in production, not code; verified on the preview of a real stay at J-7 (FR and EN).
    *Reading, 2026-11-28 (loop R33, Adrien):* the bath line never says « offerte » (nor « complimentary » in English): `hasStayAppBath` is also true for paid, unplaced bath hours, so the
    line promises a session to schedule, not a free one. The stored FR and EN lines are corrected in production by a data script, run on a copy first and applied once the operator has seen the dry run.

**Edge cases:**
- One-night stay booked the day before → confirmation carries the arrival block; J-7 and J-2 not
  sent (rules 3–4); J+1 on departure + 1.
- Booked exactly 7 days before → J-7 not sent (same day as the confirmation); J-2 sent.
- Booked exactly 2 days before → J-2 not sent; the confirmation carries the arrival block.
- Stay shortened after the J-7 → J+1 follows the new `endDate`; nothing already sent is re-sent.
- Stay cancelled between J-7 and J-2 → J-2, J+1 and the season mails for that stay are not sent.
- Two stays in the same year → one J+1 each; November and January once per client; a 4th post-stay
  contact within 365 days is not sent (rule 8).
- Client with no email → nothing is claimed; the simulation says « pas d'adresse ».
- Two concurrent paths on the same key → one claim wins, the other sends nothing (rule 12).
- The `email_log` purge runs → no effect on the ledger, nothing is proposed again.
- Switch turned ON on 1 October → a stay that ended on 28 September gets no J+1, no November, no
  January (rule 16).

---

## 4. Architecture

> Fat backend, thin frontend: eligibility, dates, option classification, composed paragraphs and
> the simulation are all computed on the server. The client renders the simulation rows and edits
> three new fields.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/database.js` | `server/src/database.js` | T | Applies the sequence schema; one-shot `guest_email_sequence_v1` |
| `server/src/domains/emails/models/` | `server/src/domains/emails/models/guestEmailSendsModel.js` | C | Ledger: `claim`, `markSent`, `markFailed`, `recordOutsideSend`, `findByKey(s)`, `nextResendKey`, `countPostStayContacts`, `listStaleClaims` |
| `server/src/domains/emails/models/` | `server/src/domains/emails/models/emailPreferencesModel.js` | C | Unsubscribe token (minted lazily), `findByToken`, `unsubscribe`, `unsubscribeUrl` |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/stayFactsModel.js` | C | Read-only property facts: default options, available options at the property price, bath `freeMinutes`, lowest nightly price per property |
| `server/src/domains/clients/models/` | `server/src/domains/clients/models/clientsModel.js` | T | Writes `postStayEmailsDisabled` when the payload carries it |
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/propertiesModel.js` | T | Email facts (`emailHook(En)`, `parkingDistanceMeters`; `hasWifi` and `hasFilterCoffeeMaker` removed 2026-12-19); names kept as typed (no sentence-casing); article « à » |
| `server/src/domains/emails/utils/` | `server/src/domains/reservations/utils/guestEmailSequence.js` | C | **Pure** calendar: every date and exclusion of §3.2/§3.4, dedup keys, gift deadlines, French reasons |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/guestEmailSequenceRunner.js` | C | `planWindow` (single eligibility path + ledger + cap), `sendSequenceMail` (claim → render → send → mark), `runSequencePass`, `simulate` |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/stayContentContext.js` | C | **Pure**: included / booked / proposable per reservation (rule 20) and every composed FR/EN paragraph |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/sequenceRenderContext.js` | C | Last-minute flag, season send date, gift deadline, unsubscribe link |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/reservationEmailGraph.js` | C | The reservation graph every guest email renders from (moved out of `emailsController`, + stay facts) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/guestEmailSequenceTemplates.js` | C | The six templates, FR + EN |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js` | T | Mails 1–3 rewired on the new copy, mails 4–6 added, anchors `created` / `start` / `end` / `season` |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailContextBuilder.js` | T | Merges the stay content into `{ vars, flags }` |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/reservationEmailSender.js` | T | The payment confirmation goes through the sequence plan and the ledger |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailAutoSendScheduler.js` / `server/src/domains/emails/utils/emailAutoSendRunner.js` | T | The 08:00 pass also runs the sequence; the legacy pass skips the sequence keys (rule 19) |
| `server/src/domains/settings/utils/` | `server/src/domains/settings/utils/settingsValidation.js` | T | `validateMonthDay` (pool season) |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailsController.js` | T | Preview renders the stay content; « Envoyer » / « Ignorer » / « Marquer envoyé » go through the ledger; `confirmResend` |
| `server/src/domains/emails/controllers/` | `server/src/domains/emails/controllers/emailSequenceController.js` | C | `GET /api/email-sequence/simulation` |
| `server/src/domains/emails/controllers/public/` | `server/src/domains/emails/controllers/public/emailPreferencesController.js` | C | The unsubscribe page (GET shows, POST confirms) |
| `server/src/domains/settings/controllers/` | `server/src/domains/settings/controllers/settingsController.js` | T | New email fields; sets `guestSequenceStartDate` on the first activation |
| `server/src/domains/emails/routes/` | `server/src/domains/emails/routes/emailSequence.js`, `server/src/domains/emails/routes/emailPreferences.js`, `server/src/domains/emails/routes/emails.js`, `server/src/index.js` | C/T | Mounting; `/preferences` lives outside `/api` and `/public/v1`, with its own rate limiter |
| scripts | `scripts/simulate-guest-email-sequence.mjs` | C | Read-only CLI simulation |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/EmailHistoryPage.jsx` | T | « Historique / Simulation » tabs |
| `client/src/pages/` | `client/src/pages/PropertyDetail.jsx` | T | « Dans les mails clients » card; article « à » |
| `client/src/pages/` | ~~`client/src/pages/SettingsPage.jsx`~~ | T | Emails group: new fields + error mapping |
| `client/src/pages/` | `client/src/pages/ClientsPage.jsx` | T | Empty form carries `postStayEmailsDisabled` |
| `client/src/components/` | `client/src/components/EmailSequenceSimulation.jsx` | C | The simulation view (table on `md+`, cards on `xs`) |
| `client/src/components/` | `client/src/components/ClientFormFields.jsx` | T | « Ne pas envoyer les mails après séjour » switch; « Désinscrit des nouvelles le … » badge |
| `client/src/components/` | ~~`client/src/components/SettingsEmailAutomationSection.jsx`~~ | T | Start date, Google review URL, Instagram URL, pool season |
| `client/src/components/` | `client/src/components/EmailManualSendDialog.jsx` | T | 409 `ALREADY_SENT` → confirmation → resend with `confirmResend` |
| `client/src/services/emailsApi.js` | `client/src/services/emailsApi.js` | T | `getEmailSequenceSimulation`, `sendEmail({ confirmResend })` |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| Consumed | `DataPageScaffold` (mobile-cards mode), `PageActionBar`, `StatusBadge`, `HelpedTextField`, `ConfirmDialog`, `EmptyState`, `LoadingState`, `ErrorAlert` | Existing. |
| Created (generic) | — | None. |
| Specific | `EmailSequenceSimulation` | Tied to the sequence's statuses; a composition of the generics above. |

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| GET | `/api/email-sequence/simulation?from=YYYY-MM-DD&to=YYYY-MM-DD` | — | `{ rows: [{ date, mailKey, mailLabel, reservationId, reservationNumber, clientId, clientName, propertyName, status, reason }], counts: { send, blocked, alreadySent, toCheck }, startDate, assumedStartDate, autoSendEnabled }` | Auth; range ≤ 400 days; 400 `INVALID_RANGE`; `status` ∈ `send`, `blocked`, `already-sent`, `to-check` |
| GET | `/preferences/emails?t=<token>` | — | HTML page with a confirm button | No session, no API key (outside `/public/v1`, which requires the plugin key); own rate limiter; unknown token → neutral page. Past 60 hits in 15 min from one address the limiter answers its own English 429, « Too many requests, please try again later. »: accepted 2026-11-05 (audit R24 public finding 3), no guest reaches it by normal use |
| POST | `/preferences/emails` | form `t=<token>` | HTML confirmation | Sets `marketingUnsubscribedAt` once; idempotent |
| POST | `/api/emails/send` | + optional `confirmResend: boolean` | + 409 `ALREADY_SENT` (with `sentAt`) for a sequence key already sent and no `confirmResend` | Rule 13bis |
| PUT | `/api/clients/:id`, `/api/reservations/:id`, `/api/properties/:id`, `/api/settings` | + new fields | unchanged | Validated at the boundary |

---

## 5. Data model

```sql
CREATE TABLE IF NOT EXISTS guest_email_sends (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  dedupKey      TEXT    NOT NULL UNIQUE,
  stableKey     TEXT    NOT NULL,
  reservationId INTEGER,
  clientId      INTEGER,
  seasonKey     TEXT,
  status        TEXT    NOT NULL CHECK (status IN ('claimed','sent','failed','skipped')),
  claimedAt     TEXT    NOT NULL DEFAULT (datetime('now')),
  sentAt        TEXT,
  recipientEmail TEXT   NOT NULL DEFAULT '',
  errorMessage  TEXT    NOT NULL DEFAULT '',
  emailLogId    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_guest_email_sends_client ON guest_email_sends(clientId, sentAt);
```

New columns, all with safe defaults: `clients.postStayEmailsDisabled INTEGER NOT NULL DEFAULT 0`,
`clients.marketingUnsubscribedAt TEXT`, `clients.emailPreferencesToken TEXT` (minted lazily),
`properties.emailHook TEXT DEFAULT ''`,
`properties.emailHookEn TEXT DEFAULT ''`, `properties.parkingDistanceMeters INTEGER`,
`properties.hasWifi INTEGER NOT NULL DEFAULT 1` (dropped 2026-12-19), `properties.hasFilterCoffeeMaker INTEGER NOT NULL
DEFAULT 0`, `app_settings.guestSequenceStartDate TEXT`, `app_settings.googleReviewUrl TEXT DEFAULT ''`,
`app_settings.instagramUrl TEXT DEFAULT ''`, `app_settings.poolSeasonStart TEXT DEFAULT '06-15'`,
`app_settings.poolSeasonEnd TEXT DEFAULT '08-31'`.

**Removed 2026-09-28 (rule 33).** `reservations.lostItems` (shipped in v3.x, empty on 100 % of
production rows when checked) is dropped at boot with `ALTER TABLE reservations DROP COLUMN`, guarded by
`PRAGMA table_info` so it runs once. The one-shot `remove_lost_items_token_v1` strips the
`{{lostItemsParagraph}}` line (and the blank line it leaves) from every stored `email_templates.body` /
`bodyEn`, keeping any operator edit around it. Left in place, the token would have rendered as an
empty string — the renderer never leaks an unknown token — but left a double blank line in the J+1 and
a « variable manquante » chip in its preview.

**Backfill of the ledger.** The migration seeds `guest_email_sends` with a `sent` row for every
`email_log` row still present with `status = 'sent'` on mails 1–3, so a confirmation or reminder sent
before the deploy is never sent again.

**Templates.** One-shot `guest_email_sequence_v1`: force-syncs name/subject/body (FR + EN) and
`sendMode = 'auto'` of mails 1–3 — **overwriting any in-app edit of those three templates**, as
`migrateArrivalReminderJ2` did — and inserts mails 4–6. The six money templates are left untouched.

The same one-shot sets `guestSequenceStartDate` to the day of the upgrade when automatic sending is
already on (never earlier), so an installation that had it on never mails past stays.

**Data impact.** No existing row is modified except the three templates above. The property renames
(« Gite » → « La Granja », « Aventura lodge » → « L'Estiva », article « à ») are a data change the
operator makes in Logements after deploy; no server code keys on property names (verified: the
WordPress plugin uses its own keys). Property names are no longer sentence-cased on save (they are
proper names: « La Granja » stayed « La granja » before), and « à » joins the allowed articles
(decision 2026-09-18). Existing names are untouched.

## 6. UI / UX

### 6.1 The emails (FR copy — history)

> _Noted at the 2026-10-27 spec review:_ this copy is no longer the source of truth. Since phase P
> (#672) the registry ships neutral templates (`utils/defaultEmailTemplatesRegistry.js`) whose sentences
> come from « Textes des emails » (specs/emails/guest-email-texts-made-simple.md); the Solio wording below —
> the planche du terroir, the first-morning breakfast, the Solio-specific lines — is what Solio typed,
> not what GuestFlow ships. The registry and the shipped texts win over this section.

Rendered examples; `[…]` marks a server-composed, conditional paragraph. The exact rendering on real
cases is in the decision record.

**1. Confirmation** — Objet : « Votre séjour à La Granja est confirmé »
```
Bonjour Camille,

Merci pour votre confiance. Votre séjour à La Granja est confirmé : nous vous attendons le samedi 10 juillet 2027, et nous nous réjouissons déjà de vous accueillir au domaine.

[Réservé 2 jours ou moins avant l'arrivée : Vous arrivez très bientôt, alors voici dès maintenant l'essentiel : GPS + plan d'accès https://domainesolio.com/contact/, accueil au bâtiment d'accueil à partir de 16 h, maillots et serviettes pour le bain nordique.]

Votre séjour :
- N° de réservation : …
- Logement : La Granja
- Voyageurs : 2 adultes et 2 enfants
- Arrivée : le samedi 10 juillet 2027 à partir de 16 h
- Départ : le samedi 17 juillet 2027 avant 10 h
[- Option(s) réservée(s) : Petit-déjeuner]
- Montant total du séjour (taxe de séjour incluse) : 1 240,00 €

Ce qui vous attend sur place :
- Les lits faits à votre arrivée
[- Le linge de toilette]                       ← L'Estiva
- 1 h de bain nordique privatif                ← identique dans les deux hébergements
- Les 13 hectares du domaine, le sentier de balade et les animaux, en toute liberté
[- La piscine, partagée avec l'autre hébergement du domaine]   ← stay overlaps the pool season

Une question d'ici là ? Répondez simplement à ce mail, ou appelez-nous au {{companyPhone}}.

À très bientôt,
Adrien et Sophie
```

**2. J-7** — Objet : « Plus qu'une semaine avant La Granja »
```
Bonjour Camille,

Plus qu'une semaine, et vous serez à La Granja. [property hook: Chaque matin, le soleil s'y lève sur la vallée : c'est sans doute le plus beau moment de la journée. / L'Estiva : Le soir, les journées s'y terminent face au soleil couchant, quand la prairie devient dorée.]

Voici quelques mots pour vous aider à préparer vos valises tranquillement.

Nous préparerons les lits ainsi : 1 lit double et 2 lits simples. Si une autre installation vous convient mieux, dites-le nous simplement : l'essentiel est que chacun dorme bien.
[Bébé + lit bébé réservé : Le lit bébé sera installé avant votre arrivée, avec son linge : vous n'aurez rien à apporter pour lui.]
[Bébé sans lit bébé : Pour le plus petit, nous pouvons installer un lit bébé avec son linge (5 € pour le séjour) : de quoi laisser le lit parapluie à la maison et gagner un peu de place dans le coffre.]

Dans vos bagages :
- Maillots de bain et serviettes pour le bain nordique[, et pour la piscine]
- Des chaussures fermées pour les sentiers du domaine
[- Vos serviettes de toilette. Si vous préférez voyager plus léger, et ne pas rentrer avec une machine à lancer, nous pouvons aussi les préparer pour vous (8 € par personne).]   ← towels neither included nor booked

[Parking > 0 : Un conseil pour les valises : voyagez léger. Le parking se trouve à 300 mètres de L'Estiva, et le dernier bout se fait à pied, à travers la prairie. Un sac souple se porte bien mieux qu'une grosse valise à roulettes.]
[Pas de wifi : À L'Estiva, pas de wifi : c'est un choix, pour mieux profiter du reste. Le réseau mobile est en revanche disponible sur l'ensemble du domaine.]

[hasStayApp : Votre séjour, déjà dans votre poche : nous avons préparé pour vous une petite application de séjour. Rien à installer, elle s'ouvre depuis ce lien :
https://sejour.domainesolio.com/…

Vous y trouverez :
[hasStayAppBath : - votre séance de bain nordique, à réserver dès maintenant : le bain demande un temps de préparation, mieux vaut choisir votre créneau à l'avance ;]
- les événements organisés autour du domaine, pour trouver des idées de sorties ;
[hasStayAppShop : - notre boutique, pour commander à l'avance ce que vous aimeriez trouver à votre arrivée, ou sur place pendant le séjour ;]
- l'ouverture du portail, qui ne sera active que pendant votre séjour ;
- le livret d'accueil, avec tout ce qu'il faut savoir sur le domaine ;
- et quelques autres surprises, que nous vous laissons découvrir.]   ← rule 39 (2026-11-27)

[Enfants : Et si vos enfants aiment les animaux, il y a aussi quelques beaux moments à partager avec ceux du domaine : nous vous en parlerons sur place.]

Nous préparons tout pour vous accueillir. Une question ? Répondez simplement à ce mail, ou appelez-nous au {{companyPhone}}.

À la semaine prochaine,
Adrien et Sophie
```

**3. J-2** — Objet : « À samedi, à La Granja »
```
Bonjour Camille,

Dans deux jours, vous poserez vos valises à La Granja. De notre côté, nous finissons de tout préparer pour vous accueillir. Voici simplement l'essentiel pour venir jusqu'à nous, le reste se découvrira sur place.

Pour venir
- Tapez « Domaine Solio » dans votre GPS (215 côte de Japperenard, 07290 Satillieu), ou retrouvez le plan d'accès sur notre site : https://domainesolio.com/contact/
- Les 400 derniers mètres suivent le chemin du domaine : roulez doucement, il arrive qu'un animal traverse.
[- Garez-vous au parking, à 300 mètres de L'Estiva : le reste du chemin se fait à pied.]
[- Accès portail : code + lien — once PR #547 lands (rule 34)]

Votre arrivée
- Le samedi 10 juillet 2027, à partir de 16 h. Nous vous accueillons au bâtiment d'accueil, près de la piscine.
- Pouvez-vous nous dire vers quelle heure vous pensez arriver ? Un simple mot en réponse à ce mail, et nous serons là pour vous recevoir.
  _(amended 2026-12-03, `specs/guest-app/guest-app-arrival-time.md` rules 27-29: when the stay has a link of the guest app this line reads « - Indiquez-nous votre heure d'arrivée dans l'application : {{stayAppUrl}} » — « - Please tell us your arrival time in the app: … » — and the former sentence stays otherwise. Both are the editable paragraphs `arrivalTimeAppParagraph` / `arrivalTimeParagraph` of the J-2 texts; the stored template is migrated once by `j2_arrival_time_line_v1`.)_
  _(amended 2026-12-03, `specs/guest-app/guest-app-come-to-estate.md` rules 14-17: under the address, a line « - Pour venir, l'itinéraire GPS s'ouvre aussi depuis l'application de votre séjour : {{stayAppRouteUrl}} » (English « - To find your way, the GPS route also opens from your stay's app: … ») opens the app on its « Venir au domaine » card, only with the app's own link and a destination set; the editable paragraph `routeAppParagraph`; the stored template is migrated once by `j2_route_line_v1`.)_
[- Pensez à prendre le chèque de caution de 500 €, que nous vous demanderons à l'arrivée.]
[- Un complément de 45 € reste à régler sur place à votre arrivée.]

[One warm sentence per booked option, e.g. « Le petit-déjeuner vous attendra chaque matin au bâtiment d'accueil. » / « Le lit bébé sera installé avant votre arrivée, avec son linge. » / « Les bières de la Brasserie du Pilat vous attendront au frais. »]

[Filter coffee maker : Dans la maison, vous trouverez une machine Nespresso à capsules, et aussi une grande cafetière familiale pour le café moulu. / else : Dans le logement, une machine Nespresso à capsules vous attend pour le café du matin.]
[La piscine vous attend aussi pour les après-midi ensoleillés.]

Le jour du départ, le samedi 17 juillet 2027, nous vous retrouverons à l'accueil avant 10 h pour récupérer les clés et vous dire au revoir.
[Ménage compris : Le ménage de fin de séjour est pour nous : profitez de votre dernière matinée sans y penser.]
[Ménage réservé : Vous avez choisi l'option ménage : profitez de votre dernière matinée, nous nous occupons du reste.]
[Ni l'un ni l'autre : Pour rappel, vous n'avez pas choisi l'option ménage : nous vous demanderons donc de rendre le logement comme vous l'avez trouvé. Rien de compliqué, un petit panneau dans le logement vous indique ce qui est attendu. Et si, une fois sur place, vous préférez garder votre dernière matinée pour vous, l'option reste possible : il suffit de nous le dire.]

Un imprévu ou un retard sur la route ? Appelez-nous au {{companyPhone}}.

Bonne route, nous avons hâte de vous accueillir,
Adrien et Sophie
```

**4. J+1** — Objet : « Merci pour ces jours au Domaine Solio »
```
Bonjour Camille,

Merci d'avoir choisi le Domaine Solio pour ces quelques jours. À La Granja, tout semble bien silencieux depuis votre départ, et les animaux ont l'air de se demander où sont passés leurs visiteurs.
                                                    ← built on the article: « Au Gite, … » reads right too

Nous espérons que vous êtes bien rentrés, avec un peu du calme d'ici dans vos bagages.

[Direct : Si vous en avez envie, quelques mots sur notre page Google nous aideraient beaucoup : {{googleReviewUrl}}. C'est souvent grâce à ces avis que d'autres familles osent venir jusqu'ici.]
[Plateforme : Si ce n'est pas déjà fait, quelques mots sur Airbnb / Booking / votre espace Gîtes de France nous aideraient beaucoup : c'est souvent grâce à ces avis que d'autres familles osent venir jusqu'ici. Et si vous avez envie d'en dire un peu plus, votre message est aussi le bienvenu sur notre page Google : {{googleReviewUrl}}]

Et si quelque chose a manqué à votre séjour, même un détail, nous aimerions vraiment le savoir : il suffit de répondre à ce mail. C'est ainsi que le domaine s'améliore, un séjour après l'autre.

Si vous êtes nostalgiques de votre séjour, n'hésitez pas à nous suivre sur les réseaux sociaux : https://www.instagram.com/domainesolio

Le domaine change de visage à chaque saison : les agneaux au printemps, les longues soirées d'été, les couleurs de l'automne, le bain nordique qui fume dans l'air froid de l'hiver. Si l'envie vous prend d'en découvrir une autre, vous serez toujours les bienvenus.

Avec toute notre amitié,
Adrien et Sophie
```

**5. Bons cadeau (15 novembre)** — Objet : « Offrir un peu du Domaine Solio »
```
Bonjour Camille,

Ici, l'automne a pris ses quartiers. Les arbres ont changé de couleur, les premiers feux crépitent à La Granja, et les animaux ont sorti leur manteau d'hiver.

C'est aussi le moment où l'on commence à chercher ce qui fera plaisir à ceux qu'on aime. Alors, une fois par an et sans insister, voici notre idée : offrir quelques jours de calme, ici.

Nos bons cadeau sont valables un an : une ou plusieurs nuits à La Granja, à partir de 319 € la nuit, ou à L'Estiva, à partir de 179 € la nuit, ou simplement un montant, que la personne utilise comme elle le souhaite. Nous les préparons par mail ou imprimés, prêts à glisser sous le sapin.

Et pour tout bon cadeau commandé avant le mercredi 15 décembre 2027, nous offrirons à la personne qui le reçoit une planche du terroir pour son premier apéritif au domaine.

Belle fin d'automne,
Adrien et Sophie

Ne plus recevoir nos nouvelles : {{unsubscribeUrl}}
```

**6. Vœux (6 janvier)** — Objet : « Belle année 2028, depuis le Domaine Solio »
```
Bonjour Camille,

Nous vous souhaitons une très belle année 2028, douce, lumineuse, et pleine de moments partagés.

Ici, l'hiver a posé son silence sur les 13 hectares : le feu crépite à La Granja, le bain nordique fume dans l'air froid, et chaque matin les animaux attendent leur foin.

Le calendrier 2028 est ouvert, ponts de printemps compris. Vous étiez venus à La Granja en juillet 2027 : si une période vous fait envie, écrivez-nous simplement. Les week-ends prolongés partent vite, et nous serions tellement heureux de vous retrouver.

Et pour vous remercier de votre fidélité : si vous réservez avant le mardi 29 février 2028, le petit-déjeuner du premier matin vous sera offert, pour toute la famille.

À très bientôt, peut-être,
Adrien et Sophie

Ne plus recevoir nos nouvelles : {{unsubscribeUrl}}
```

### 6.2 Screens

- **Emails › Historique › Simulation** — tabs « Historique / Simulation » at the top of the filter card
  (visible on `xs` too). `PageActionBar` title « Historique des emails », no Save/Cancel. Two date
  fields (default: today → today + 60 days) and « Actualiser »; the result through `DataPageScaffold`
  in mobile-cards mode: table on `md+` (Date · Mail · Client · Logement · Statut · Raison), cards on
  `xs`. Badges: « Part » (success), « Ne part pas » (neutral), « Déjà envoyé » (info), « À vérifier »
  (warning). Banner: « Envoi automatique désactivé : rien ne part tant qu'il n'est pas activé dans
  Réglages. La simulation suppose une activation aujourd'hui. » or « Envoi automatique actif depuis
  le … ». Summary line from the server's counts. Empty state « Aucun mail prévu sur cette période ».
- **Client form** — switch « Ne pas envoyer les mails après séjour » with helper text « Remerciement, bons cadeau et vœux ne lui seront pas envoyés ». When unsubscribed: `StatusBadge` « Désinscrit des nouvelles le … » (read-only).
- **Property detail** — card « Dans les mails clients »: accroche FR / EN (`HelpedTextField`, multiline), distance du parking (m), switches « Wifi » and « Cafetière filtre familiale ».
- **Réglages › Emails automatiques** — line « Séquence active depuis le … » (or « pas encore activée »), URL avis Google, URL Instagram, saison piscine (début / fin, JJ/MM).
  **Amended 2026-10-28** (specs/settings/settings-input-guards.md rules 35-44): « URL Instagram » became an
  ordered list « Réseaux sociaux » (network + URL, up to 8, validated server-side); one link renders the
  J+1 e-mail exactly as before.
- **Public page** — « Vos préférences Domaine Solio »: one sentence and a button « Ne plus recevoir les nouvelles du domaine »; after POST, « C'est noté. Vous continuerez à recevoir les informations liées à vos séjours. » Mobile-first, no external asset.

Responsive: every new field stacks full width on `xs`; the simulation swaps table → cards under `md`.

## 7. Test plan

### Server unit tests (one file per subject — 75 new tests)
- [x] `tests/guest-email-sequence-dates.unit.test.js` (9) — send dates; booked the day before / exactly 7 / exactly 2 / 3 days before; one-night stay; shortened stay (same key, new date); dedup keys; season dates; 29 February deadline.
- [x] `tests/guest-email-sequence-exclusions.unit.test.js` (13) — cancelled; channel rules; no email; before activation / stay ended before activation; client flag; unsubscribe (season only); non-candidates; relay addresses; upcoming stay; 30-day rule; latest stay; cap.
- [x] `tests/guest-email-ledger.unit.test.js` (8) — claim once; failed re-claimable, sent/skipped never; resend keys; cap count; stale claims; `email_log` purge without effect; upgrade backfill + force-sync; start date on upgrade.
- [x] `tests/guest-email-sequence-runner.unit.test.js` (11) — switch OFF; never activated; once per day; catch-up window; no retroactive send; SMTP failure then retry; two racing paths → one email; webhook + poll + pass → one confirmation; no confirmation for a platform; cap; simulation writes nothing.
- [x] `tests/stay-content-context.unit.test.js` (15) — roles; included on an iCal booking; never re-propose; unit prices; per-property offers; baby cot; beds + bath duration; pool season; parking / wifi / coffee; cleaning; booked options; review by channel; Instagram; season prices + deadline; English.
- [x] `tests/guest-email-templates-render.unit.test.js` (6) — the six templates FR + EN, no token left, no stray blank line, unsubscribe on 5–6 only, content rules.
- [x] `tests/email-preferences-public.unit.test.js` (6) — token; GET changes nothing; POST idempotent; unknown token neutral; language; link.
- [x] `tests/emails-controller-sequence-ledger.unit.test.js` (5) — 409 `ALREADY_SENT`; confirmed resend; skip / mark-sent close the key; payment emails untouched; preview.
- [x] `tests/guest-email-sequence-cli.unit.test.js` (2) — the simulation CLI run for real on a database
- [x] `tests/emails-without-wifi.unit.test.js` (2) — rule 40: the J-7 and J-2 carry no Wi-Fi text; the migration strips the stored blocks, deletes the two stay texts, once.
  file: the target is byte-identical afterwards and leaves no `-wal` / `-journal` behind, even when
  `DB_PATH` names it; no `SIMULATION_DB_PATH`, no run.
- [x] `tests/remove-lost-items.unit.test.js` (5, added 2026-09-28) — rule 33 removal: shipped J+1 bodies; token line stripped with its blank line; operator-edited template (CRLF, inline token, last line); template migration on body + bodyEn then no-op; column drop keeps the rows then no-op.
- [x] `tests/utc-timestamp-paris-day-labels.unit.test.js` (1 of 4, 2026-10-30) — rule 36: a mail sent at 23:30 UTC reads « Déjà envoyé le » on its Paris day.
- [x] Touched: `email-template-renderer` (J-7/J-2 body section rewritten for the new copy), `default-email-templates-registry`, `default-email-templates-seed`, `confirmation-email-gate`, `reservation-email-sender`.

Full server suite: 4 191 tests, all green (4 553 on 2026-09-28, after the rule 33 removal: +5 in `remove-lost-items`).

### Client
- [x] Vitest `EmailSequenceSimulation.local-day.test.jsx` (1, 2026-11-03, audit R20-C4) — rule 31: the default range starts on the local day.
- [x] Vitest (11 new): `EmailSequenceSimulation.render.test.jsx` (5), `EmailManualSendDialog.already-sent.test.jsx` (2), `ClientFormFields.post-stay-emails.test.jsx` (3), ~~`ReservationLostItemsCard.test.jsx` (1)~~ (deleted with rule 33, 2026-09-28). Full suite green.
- [x] Playwright: `emails-page.spec.js` and `email-language-fr-en.spec.js` updated for the new names and copy; full suite 68 passed, 1 skipped (unchanged).

### Before production
- [ ] `SIMULATION_DB_PATH=<copy> node scripts/simulate-guest-email-sequence.mjs --from … --to … --start …`
  against a copy of production, output reviewed with Adrien — only then the switch is turned on.

### Manual UI verification (done on the dev database, 2026-09-18)
- [x] Simulation tab at 1280 px and 390 px (no horizontal scroll); settings card; property card.
- [x] Previews of the confirmation, J-7, J-2 and J+1 on a Gite and an Aventura lodge stay: no missing variable; the iCal booking at the lodge gets « Le ménage de fin de séjour est pour nous ».
- [x] Public unsubscribe page on a phone.

## 7bis. Operator setup after deploy

Nothing leaves before a sequence template is switched to « Automatique ». Before doing so:

1. **Logements** — rename « Gite » → « La Granja » and « Aventura lodge » → « L'Estiva », article « à ».
2. **Logements › Dans les mails clients** — accroche FR/EN of each property; L'Estiva: parking
   300 m, wifi off; La Granja: family coffee maker on.
3. **Ressources › Bain nordique** — included minutes per property: **60 in both** (the confirmation
   reads them; on the dev copy they are 60 and none). The site says « 1 créneau d'1 h offert à chaque
   séjour » on both lodging pages, so anything other than 60 makes the mail contradict the site.
4. **Réglages › Emails automatiques** — Google review link, Instagram link
   (`https://www.instagram.com/domainesolio`), pool season; « Nom expéditeur » = « Adrien et Sophie »
   if the signature should read so (today « Domaine Solio »).
5. Run the simulation on a copy of production, review it, then turn automatic sending on — that day
   becomes the start date.

## 8. Out of scope

- Automatically adding the seasonal gifts (planche, petit-déjeuner) to a reservation — the operator
  adds them as offered options.
- A gift-voucher product in GuestFlow (vouchers stay handled by hand).
- Click tracking, HTML emails, a satisfaction survey (J+7 dropped).
- The six money templates (unused, left as is).
- The gate access block of the J-2 until PR #547 lands (rule 34).

## 9. Open questions

- Q1: Does the client switch block the J+1 only, or the season mails too?
  - A (2026-09-18): J+1, November and January (rule 10).
- Q2: Keep the pool mention?
  - A (2026-09-18): yes, without opening hours, only when the stay overlaps the season set in
    Réglages (`poolSeasonStart` / `poolSeasonEnd`, default 06-15 → 08-31).
- Q3: History « Renvoyer » on a sequence mail already sent?
  - A (2026-09-18): allowed after an explicit confirmation, recorded as a resend (rule 13bis).

- Q4 (raised during implementation): property names were sentence-cased on save (« La Granja » →
  « La granja ») and the article « à » did not exist.
  - A (2026-09-18): names are kept as typed; « à » joins the articles (§5).

- Q5 (2026-09-28): keep « Objets oubliés »?
  - A (2026-09-28): no — Adrien finds it useless. Removed entirely, J+1 sentence included (rule 33).

**Resolved on 2026-09-18** (decision record): confirmation to direct channels only; no season mails
to Airbnb/Booking; complement as one sentence; J+7 dropped (and with it the cap arbitration); fully
automatic once the simulation is validated, upcoming stays only (rules 15–17); properties renamed La
Granja / L'Estiva; J-7 hooks kept; local product prices confirmed (shop prices); November gift =
planche du terroir; January gift = first-morning breakfast; « à partir de » prices confirmed; lost
items kept for v1 — then removed on 2026-09-28, rule 33 (gate code awaits PR #547; EV charging, weather, yearly news dropped).

> _Amended 2026-12-04 (arrival SAS rework):_ Rules 38-39 amended (rule 18 of `specs/sas/arrival-sas-rework.md`): the J-7 presents the stay app in three short lines under `hasStayApp` — « Petit déjeuner, repas, bain nordique, portail et domotique : tout se règle depuis votre téléphone. », the link, « Partagez-la avec tout votre groupe. ». The stored long paragraph is rewritten once (`migrations/migrateJ7StayAppLine.js`, migration `j7_stay_app_line_v1`) only when it still carries the seeded markers; an operator's own wording is never touched.
