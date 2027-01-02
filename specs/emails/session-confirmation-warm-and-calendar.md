# Session confirmation — warm text and calendar invitation

**Status:** Implemented
**Date:** 2026-12-07
**Mock-up:** `docs/specs/2026-12-07-session-confirmation-warm-and-calendar.html`
**Amended by:** [stay-confirmation-calendar-invitation.md](stay-confirmation-calendar-invitation.md) (2026-12-10) — rules 8-12 are now built by the generic `utils/calendarInvitation.js`; `sessionInvitation.js` only says the session's words, its output unchanged.
**Amends:** [outside-stay-email-log.md](outside-stay-email-log.md) rules 18 and 23 · [no-automatic-email-without-approval.md](no-automatic-email-without-approval.md) (nothing: same two named exceptions)

---

## 1. Context

The two mails a bath visitor receives once a session is booked — `session_booking_confirmation` (paid on the
site) and `voucher_use_confirmation` (« Mon bain », booked with a gift voucher) — already leave in the house's
letter (logo, colours, `guestEmailHtml`). Their **text** is what reads cold, Adrien 2026-12-07: « trop
impersonnel ». No first name (« Bonjour, »), « Votre séance est réservée : Bain nordique. », a price per line,
« Vous avez accepté les conditions générales de la réservation. », and « À bientôt chez Domaine Solio. » with no
signature. The stay's confirmation, J-7 and J-2 open on the first name, say one welcoming sentence, give a short
recap, an « arrival » block, « Une question ? » and the sender's name.

A visitor also has to remember the slot and find the place. Nothing in the mail lands in their calendar.

## 2. Goal

- The two session confirmations read like the stay's mails: first name, a welcoming sentence, a short recap,
  « Votre arrivée », what to bring — **adapted to what the visitor took** — the CGV link, « Une question ? », the
  signature.
- Each carries a **meeting invitation**: one click adds the session to the visitor's calendar, at the address
  set in GuestFlow, with a reminder the day before and, on an iPhone, a « time to leave » alert computed from the
  phone's position.

## 3. Functional rules

### Text

1. **Both templates get new default texts**, French and English, built on the stay confirmation and the J-2.
   Subject (both): « Votre bain nordique du {{sessionDayLabel}} » — in the template, the resource is
   `{{resourceNameLower}}`, never « bain » written in the code: « Votre {{resourceNameLower}} du samedi
   12 décembre » (EN « Your {{resourceNameLower}} on Saturday 12 December »).
2. **Body (FR, site):**
   ```
   Bonjour{{#if hasClientFirstName}} {{clientFirstName}}{{/if}},

   Merci pour votre réservation. Votre {{resourceNameLower}} est réservé : nous vous attendons le {{sessionDayLabel}}, de {{sessionStartLabel}} à {{sessionEndLabel}}. Il ne vous restera qu'à vous glisser dans l'eau chaude.

   Votre séance :
   - Date : {{sessionDateLong}}
   - Horaire : de {{sessionStartLabel}} à {{sessionEndLabel}}
   - Personnes : {{sessionPeople}}
   {{#if hasSessionProvided}}- Compris : {{sessionProvided}}
   {{/if}}- Réglé en ligne : {{sessionPaid}}

   Votre arrivée
   - Adresse : {{companyAddress}}
   - Itinéraire : {{routeUrl}}
   - Arrivez une dizaine de minutes avant {{sessionStartLabel}}, le temps de vous installer.
   - Dans votre sac : {{#if bringsTowel}}un maillot de bain et une serviette{{else}}un maillot de bain{{/if}}.{{#if providedBoth}} Peignoirs, serviettes et chaussures vous attendront sur place.{{/if}}{{#if providedRobesOnly}} Peignoirs et chaussures vous attendront sur place.{{/if}}{{#if providedTowelsOnly}} Serviettes et chaussures vous attendront sur place.{{/if}}{{#if providedNone}} Les chaussures vous attendront sur place.{{/if}}

   L'invitation jointe ajoute la séance à votre agenda en un clic.

   {{#if hasCgvUrl}}Vous retrouverez à tout moment les conditions générales de votre réservation ici : {{cgvUrl}}

   {{/if}}Une question ou un imprévu ? Répondez simplement à ce mail{{#if hasCompanyPhone}}, ou appelez-nous au {{companyPhone}}{{/if}}.

   À très bientôt,
   {{senderName}}
   ```
   « Mon bain » differs in two lines: « Votre {{resourceNameLower}} est réservé avec votre bon cadeau : … » and
   « - Réglé par : bon cadeau n° {{voucherNumber}} » in place of « Réglé en ligne ». The English sides are the
   mock-up's (« Hello Camille, », « Thank you for your booking. … All that will be left is to slip into the hot
   water. », « Your session: », « Your arrival », « In your bag: », « See you very soon, »).
   The welcoming sentence is the house's prose; an operator who sells another resource rewrites it in « Modèles ».
   Conditions are single-level (`emailTemplateRenderer`: `{{#if}} … {{else}} … {{/if}}`, never nested).
3. **What the visitor took decides « Dans votre sac » and « Compris »**, computed by the server, never by the template:
   - **Bathrobes provided** = the resource has a per-person equipment (`equipmentArticleRef`,
     [per-person-equipment.md](https://github.com/adn-dev-adrien/guestflow-plugin-hourly-resources/blob/main/specs/resources/per-person-equipment.md)): an outside customer always gets one per
     person (included up to `equipmentIncludedExternal`, billed beyond). Its quantity is `people`, its label the
     article's name in the mail's language, plural from the catalogue (« 4 peignoirs »).
   - **Towels provided** = a line of the order (bought add-on, or included in the voucher) whose article is a towel
     article — an option counted as bathroom linen (`countsAsBathroomLinen = 1`) with a `towel*PerPerson` count
     above 0. Never a search on the word « serviette ». *(Review 2026-12-07: every option carries the schema's
     default towel counts 1/0/1, so the counts alone would make a bottle of champagne a towel.)*
   - `bringsTowel` = no towel provided. The swimsuit is always asked.
   - `sessionProvided` lists what is provided, quantities first, joined by « , » (« 4 peignoirs, 4 serviettes »);
     other add-ons (drinks…) join it too, as the catalogue names them, « 2 × Champagne - bouteille 75cl »
     (no made-up plural, no lowercasing). `hasSessionProvided` is false when empty.
   - **Shoes are always provided** — house prose in the template, added 2026-12-07 (Adrien): no variable, no catalogue lookup. The one « provided on site » sentence of « Dans votre sac » names them
     in each of the four cases (EN: « Bathrobes, towels and shoes will be waiting for you. » · « Bathrobes and shoes… » · « Towels and shoes… » · « Shoes will be waiting for you. »), never in « Compris ».
   - Nothing is ever offered for sale in the mail (guest-email tone rule).
4. **The recap carries no price per line.** `sessionPaid` is the amount paid (`emailMoney`, « 80,00 € » /
   « €80.00 »). The detail stays on the invoice and the passage's fiche.
5. **Facts, one variable each, ready to print** (outside-stay-email-log rule 18 — this rule amends its list for
   A and B):
   `clientFirstName` + `hasClientFirstName` (site: the order's first name; Mon bain: the use's first name, the
   beneficiary's), `resourceName`, `resourceNameLower`, `sessionDayLabel` (« samedi 12 décembre » / « Saturday
   12 December »), `sessionDateLong` (« samedi 12 décembre 2026 »), `sessionStartLabel` / `sessionEndLabel`
   (« 18 h », « 18 h 30 » / « 6 pm », « 6:30 pm »), `sessionPeople`, `sessionProvided` + `hasSessionProvided`,
   `sessionPaid` (A), `voucherNumber` (B), `bringsTowel`, `providedBoth`, `providedRobesOnly`,
   `providedTowelsOnly`, `providedNone` (nothing provided, so every case is one single-level `{{#if}}`), `hasRouteUrl`, `companyAddress`, `routeUrl`, `cgvUrl` + `hasCgvUrl` (same builder as the stay:
   `buildCgvUrl`), plus the house names the renderer always supplies (`companyPhone`, `senderName`,
   `hasCompanyPhone`). The former variables (`sessionDate`, `sessionWhen`, `sessionRecap`, `sessionIncluded`,
   `hasSessionPeople`, `hasCompanyAddress`) stay supplied, so a template the operator reworded keeps rendering.
6. **`routeUrl`** = Google Maps directions to the house's GPS position when set (rule 13), else to the address
   (`mapLinkOf` of the J-2). No address set → the « Adresse » and « Itinéraire » lines are left out
   (`hasCompanyAddress`).
7. **Existing templates move only if untouched.** A one-shot migration replaces subject and body, FR and EN, of each
   template only where the stored text is still, byte for byte, the previous default (outside-stay-email-log
   rule 23 texts). A text the operator reworded is left as is, and the invitation still leaves with it.

### Calendar invitation

8. **Every confirmation carries a meeting invitation** — on the first send and on « Renvoyer », for both templates,
   in the mail's language. A disabled template sends nothing, invitation included. The invitation is an iCalendar
   `METHOD:REQUEST` part (`text/calendar; method=REQUEST`, so Gmail, Outlook and Apple Mail show their invitation
   card with « Oui / Peut-être / Non ») plus the same file as attachment `bain-nordique-2026-12-12.ics` (name from
   the resource and the date, slugified).
9. **Event:**
   - `SUMMARY` « {{resourceName}} · {{companyName}} » (« Bain nordique · Domaine Solio »).
   - `DTSTART` / `DTEND` at the session's times, `TZID=Europe/Paris` with its `VTIMEZONE`.
   - `LOCATION` = **exactly the address set in GuestFlow** (Réglages → Maison, `companyAddress`, line breaks
     turned into « , » by `oneLineAddress`: a comma already typed at the end of a line is not doubled), read at send time — the address the Google listing shows. No address → no `LOCATION`.
   - `DESCRIPTION`: the session's hours and people, « Arrivez une dizaine de minutes avant… », the same « Dans
     votre sac » sentence as the mail, shoes included, the directions link, « Une question ou un imprévu : {{companyPhone}} ».
   - `URL` = `routeUrl`. `STATUS:CONFIRMED`.
   - `UID` stable per booking (`session-<order ref>@guestflow`, `voucher-use-<id>@guestflow` — a fixed domain, so a
     changed house e-mail never duplicates the event): « Renvoyer » updates the event in the calendar, never duplicates it. `SEQUENCE` = `max(number of earlier **sent** rows of the same message (`mailKey`), seconds since 2026-01-01T00:00:00Z)`, computed in `createContext.sendTemplate` (SDK 2.73.0), no stored field (RFC 5546 §2.1.4: a re-send after a move reschedules the event, so the sequence must rise on every send; a failed attempt does not count; loop 2 r2, emails-c2, 2026-12-09). *Amended 2026-12-10 (loop 2 r3, emails-d1):* the row count alone fell back to 0 once the 30-day purge of the e-mail log removed the message's earlier rows (a later move would then be LOWER than what the guest's calendar holds, and ignored); the clock survives the purge, a restore and a restart — the first send is therefore no longer `SEQUENCE:0` (the builder alone still defaults to 0). Two sends within the same second tie, which the `DTSTAMP` tie-break applies. — `DTSTAMP` now.
10. **Reminder the day before at 18 h** (Paris): one `VALARM` `ACTION:DISPLAY`, its trigger said relative
    to the start (`TRIGGER;RELATED=START:-PT1440M`, 1380/1500 across a DST change, 1470 for an 18:30 start): the same
    instant, and Outlook honours only relative triggers. Already past at
    send time (session booked for the next morning, at 20 h) → no `VALARM`. Apple Calendar and Outlook honour it;
    Google Calendar ignores alarms of an invitation and applies the user's own (stated, accepted 2026-12-07).
11. **Time to leave (iPhone).** When the house's GPS position is set (rule 13), the event also carries `GEO`,
    `X-APPLE-STRUCTURED-LOCATION` (title = the address, `geo:` = the position) and
    `X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC`: Apple Calendar computes the travel time from the phone's
    position and traffic, and alerts when it is time to leave. The visible location stays the address. Without a
    position, the event carries the address only and the calendar geolocates it itself.
12. **No reply asked.** `ORGANIZER;CN=<companyName>:mailto:<companyEmail>` (else the SMTP sender address);
    `ATTENDEE;CN=<customer>;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:<customer>`. Apple and
    Outlook send no reply; Gmail does. Adrien files those replies with a rule in the house mailbox (decided
    2026-12-07, outside the code: « Après installation »). GuestFlow never reads them.

### House GPS position

13. **New setting « Position GPS »** in Réglages → Maison, under « Adresse »: « latitude, longitude » or a Google
    Maps link that contains them; stored normalised as `45.1615892, 4.6299588` in `app_settings.companyPosition`.
    Helper: « Sert à l'épingle et au temps de trajet des invitations d'agenda. » Empty is allowed. Refused:
    « Position invalide : saisir « latitude, longitude » ou un lien Google Maps. » (out-of-range or unreadable
    value). Not a secret.

**Edge cases:**
- No first name (Mon bain use with a beneficiary name missing) → « Bonjour, ».
- One person → « 1 personne », « 1 peignoir ».
- Resource with no equipment and no towel taken → « Dans votre sac : un maillot de bain et une serviette. », no « Compris » line unless another add-on.
- Session starting at 18:30 → « 18 h 30 », the day-before alarm at 18 h unchanged.
- Customer address with `;` `,` or accents → escaped in the ICS, lines folded at 75 octets, CRLF.
- Session cancelled → « Renvoyer » refused as today. The cancel is sent only when the operator ticks « Prévenir le client par email » on the deletion (amended 2026-12-10, [stay-confirmation-calendar-invitation.md](stay-confirmation-calendar-invitation.md) rules 9-11).

14. **No sentence about a bath in the shipped default** (loop dec3, genericity-4, 2026-12-25). Amends rules 2 and 3 for the shipped text only: « Il ne vous restera qu'à vous glisser dans
    l'eau chaude » and the « Dans votre sac : un maillot de bain… » line are the resource's own words, `{{sessionResourceText}}` / `{{#if hasSessionResourceText}}`, taken from its
    « Phrase une fois réservée » (`{{slots}}` = the session's day and hours); a resource with no such text gets none. « Votre séance est réservée (<nom de l'activité>) » replaces
    « Votre <nom> est réservé », whose masculine agreed with no other name. The facts of rule 3 (« Compris », the towel flags) stay supplied. A stored template and an existing resource's
    texts are never rewritten. Test: `server/src/tests/emails-neutral-defaults-genericity.unit.test.js`.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | Responsibility |
|---|---|---|
| utils | `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js` (edit) | New FR/EN subject and bodies of `session_booking_confirmation` and `voucher_use_confirmation`. |
| utils | `server/src/migrations/migrateSessionConfirmationWarmText.js` (new) | Rule 7: replace the two templates' texts only where still the former default. Called from `database.js`. |
| utils | `server/src/domains/reservations/utils/sessionInvitation.js` (new) | Pure: facts → the ICS text (rules 8–12): timezone block, escaping, folding, alarm, Apple location, organizer/attendee. |
| utils | `server/src/domains/settings/utils/geoPosition.js` (new) | Pure: parse « lat, lng » or a Google Maps link → `{ lat, lng }` or null; normalise; message. |
| utils | `server/src/domains/settings/utils/emailService.js` (edit) | `send` accepts `icalEvent` (nodemailer's `{ method, filename, content }`); `mailOutbox` writes it too. |
| utils | `server/src/domains/emails/utils/outsideMailTemplates.js` (edit) | Supplies `routeUrl`, `cgvUrl`/`hasCgvUrl` beside the house names. |
| utils | `server/src/domains/emails/utils/templateTokens.js`, `server/src/domains/emails/utils/outsideMailSamples.js` (edit) | Chips and sample facts of the new variables (« Modèles » preview). |
| models | `server/src/domains/settings/models/settingsModel.js` (edit) | `companyPosition` column: read, write, validation through `geoPosition`. |
| database | `database.js` (edit) | `ALTER TABLE app_settings ADD COLUMN companyPosition TEXT NOT NULL DEFAULT ''`; call the migration. |
| plugins/sdk | `server/src/plugins/sdk/createContext.js` (edit) | `sendTemplate({ …, invitation })`: the core builds the ICS with `sessionInvitation` from the plugin's facts + house settings, passes `icalEvent`. SDK MINOR bump. |
| plugins | `server/src/plugins/hourly-resources/sessionFacts.js` (edit) | New facts of rule 5, provided-items rule 3 (equipment, towels). |
| plugins | `server/src/plugins/hourly-resources/publicSessionService.js` (edit) | Passes first name, provided lines and `invitation` facts (uid ref, date, start, end, people, customer). |
| plugins | `server/src/plugins/gift-vouchers/useFacts.js`, `server/src/plugins/gift-vouchers/useService.js` (edit) | Same for « Mon bain ». |

### 4.2 Client side (`client/src/`)

| Layer | File | Responsibility |
|---|---|---|
| components | `client/src/components/SettingsCompanySection.jsx` (edit) | « Position GPS » field under « Adresse » (existing `HelpedTextField`), server refusal shown under the field. |
| hooks | `client/src/hooks/useSettingsForm.js` (edit) | `companyPosition` in the form's fields. |

No new component: one more field of an existing section.

### 4.3 API contract

- `GET/PUT /api/settings` gains `companyPosition` (string). PUT refuses 400 `{ field: 'companyPosition', message }`.
- SDK `ctx.mail.sendTemplate({ …, invitation: { uid, date: 'YYYY-MM-DD', start: 'HH:MM', end: 'HH:MM', people, attendee: { name, email }, summaryName } })` — optional; absent → no invitation (other plugins unchanged).

## 5. Data model

- `app_settings.companyPosition TEXT NOT NULL DEFAULT ''` — empty for every existing install.
- `email_templates`: rows `session_booking_confirmation`, `voucher_use_confirmation` rewritten by rule 7 only when untouched. **Migration** note in the changelog.

## 6. UI / UX

- The customer's mail: mock-up (above), « Proposée » version. The letter itself is unchanged.
- Réglages → Maison: one text field « Position GPS » under « Adresse », full width on mobile like its neighbours.
- « Modèles » preview of both templates shows the new texts on the sample facts.

## 7. Test plan

### Server unit tests
- `session-confirmation-warm-text.unit.test.js` — render both templates FR/EN on fixtures: bathrobes only, towels taken, no equipment, one person, no first name, no CGV, no phone, no address, voucher; the subject.
- `session-invitation-sequence.unit.test.js` (4, loop 2 r2 + r3) — rule 9: `SEQUENCE` rising over re-sends of one message (mocked clock), a failed attempt not counted, the builder's default 0, and rising across the 30-day purge of the log; `address-one-line.unit.test.js` — the `LOCATION` fold.
- `session-invitation.unit.test.js` — ICS: CRLF, folding ≤ 75 octets (accents), escaping, VTIMEZONE, METHOD:REQUEST, RSVP=FALSE, LOCATION = settings address, GEO/Apple props only with a position, alarm day-before 18 h and absent when past, stable UID across resends.
- `session-confirmation-migration.unit.test.js` — untouched default rewritten; reworded text left; run twice idempotent.
- `house-gps-position.unit.test.js` — parse/normalise/refuse (pair, Google link `@lat,lng`, out of range, garbage).
- Existing outside-stay-email-log template tests updated for the new defaults (rule 23 now holds for the stored-template switch only).

### Manual UI verification
- Réglages → Maison: enter a Google Maps link → saved as « lat, lng »; garbage → refusal under the field; mobile 390 px.
- Book a session on the dev site in the outbox: mail text, `.ics` opens in Calendar (Mac) with the address, pin, alert the day before.

## 8. Out of scope

- A reminder mail before the session.
- Sending updates to the calendar when a session is moved (the stable UID allows it later). The `CANCEL` of a deleted session is sent since 2026-12-10, behind the operator's tick ([stay-confirmation-calendar-invitation.md](stay-confirmation-calendar-invitation.md) rules 9-11).
- Reading the invitation replies in GuestFlow.
- The stay app's own arrival point (Studio → Lieux) stays where it is.

## 9. Open questions

_Resolved 2026-12-07 (Adrien, mock-up):_ subject « Votre bain nordique du samedi 12 décembre » · welcoming sentence
without « au calme du domaine » · bring: swimsuit + towel, adapted to what is provided · arrive « une dizaine de
minutes avant » · CGV link as the stay · meeting invitation · alarm the day before 18 h · location = the address set
in GuestFlow · GPS position in GuestFlow for the travel time · replies filtered in the mailbox · no reminder mail ·
title « Bain nordique · Domaine Solio ».

No open question left.

## 10. Implementation progress

Implemented 2026-12-07 on `feature/session-confirmation-mail`.

- Tests: `session-confirmation-warm-text` 22, `session-invitation` 22, `session-confirmation-migration` 6, `house-gps-position` 9 (server); `SettingsCompanySection.gps-position` 3 (client). The rule-23 oracle tests of the two session mails were retired (`outside-stay-email-log.md` rules 18 and 23 amended); `outside-stay-email-templates`, `sdk-mail-record` updated for the new defaults.
- Plugins: hourly-resources 1.26.0, gift-vouchers 1.20.0, both asking SDK 2.62.0 (bumped again after #1240, #1241 and #1242 took 1.23–1.25, 1.17–1.19 and SDK 2.60–2.61) (`ctx.mail.sendTemplate({ invitation })`, new core module `sessionMailFacts`).

Deviations from the text above, and why:
- **Shoes** (Adrien, 2026-12-07): added to the « provided on site » sentence, with the flag `providedNone` (rules 2, 3, 5, 9).
- **CGV link** targets the `resource` terms the customer accepted: `buildCgvUrl(settings, version, activity)` gained an `activity` argument and writes `/cgv/?activity=resource&v=N` (the lodging's `/cgv/?v=N` would show the wrong terms). Plugins pass `cgvVersion`; the core builds `cgvUrl`/`hasCgvUrl` (and `routeUrl`/`hasRouteUrl`) in `outsideMailTemplates`.
- **Plural** of the bathrobes and towels (« 4 peignoirs ») is made from the catalogue name (the catalogue has no plural field): « s » (« x » after -eau/-eu/-au) on the words before the first « de/à/en » in French, on the last word in English. Other add-ons keep their catalogue name, « 2 × Libellé ».
- **First name** (review 2026-12-07): the site order's first name is printed whole (« Marie Claire »); a « Mon bain » use stores one name, so the voucher's beneficiary first name is used when the use's name starts with it, else its first word.
- **Towels**: a linen item of category `towel` cannot be a line of an online order (those lines are options), so only an option counted as bathroom linen with a `towel*PerPerson` count decides.
- **Offered drink** of a voucher joins « Compris » (« une boisson offerte »), as the former mail stated it.
- **Refusal body** of `PUT /api/settings` follows the settings convention `{ code: 'SETTINGS_INVALID', errors: { companyPosition }, field, message }`.
- The new flag `hasRouteUrl` guards the « Itinéraire » line (position set without an address still gives a route).
