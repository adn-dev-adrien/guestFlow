# Calendar invitations — stay confirmation, and cancellation for stays and sessions

**Status:** Implemented
**Date:** 2026-12-10
**Mock-up:** `docs/specs/2026-12-10-stay-confirmation-calendar-invitation.html`
**Amends:** [session-confirmation-warm-and-calendar.md](session-confirmation-warm-and-calendar.md) rules 8–12 (the ICS builder becomes a shared core; the session's invitation is unchanged) and §8 (cancellation now sent) · [outside-stay-email-log.md](outside-stay-email-log.md) (one more outside-stay mail kind)

---

## 1. Context

Since 2026-12-07 the bath confirmations carry a calendar invitation (`utils/sessionInvitation.js`): one click
adds the session to the guest's calendar with the address, the pin and the travel time. The stay confirmation
(`reservation_confirmation`, mail 1 of the guest sequence) carries nothing of the kind, although a stay is the
larger commitment and the one guests most often have to find again.

Neither kind of event ever leaves the guest's calendar: a cancelled stay or session stays there. For a stay,
the « Annulation » mail already exists and can carry the removal. For a session there is no cancellation mail at
all: a session is cancelled by deleting it from its fiche (after its payment is taken back), silently.

`sessionInvitation.js` mixes the iCalendar mechanics (timezone block, escaping, folding, Paris clock, Apple
location, alarm, organizer/attendee) with the session's own words. Copying it for the stay would duplicate the
mechanics and the review fixes of #1243.

## 2. Goal

- The stay confirmation carries an invitation: one block from arrival to departure, at the arrival address.
- A cancellation removes the event from the guest's calendar, for a stay and for a session.
- One generic builder of calendar invitations in the core; sessions and stays only describe their event.

## 3. Functional rules

### Generic invitation

1. **`utils/calendarInvitation.js` owns every iCalendar mechanic**: `VCALENDAR` with `METHOD:REQUEST` or
   `METHOD:CANCEL`, the `Europe/Paris` `VTIMEZONE`, RFC 5545 escaping and 75-octet folding, `DTSTART`/`DTEND`
   at Paris wall clocks (start and end may fall on **different days**), `LOCATION`, `GEO` +
   `X-APPLE-STRUCTURED-LOCATION` + `X-APPLE-TRAVEL-ADVISORY-BEHAVIOR` when a position is given, `DESCRIPTION`,
   `URL`, `ORGANIZER`/`ATTENDEE` with `RSVP=FALSE`, `UID` `<uid>@guestflow`, `SEQUENCE`, and an **optional**
   reminder « the day before the start at 18 h » said relative to the start, absent when already past (session
   rule 10). It takes the event already described and knows nothing of sessions or stays. Pure.
2. **Request and cancel.** A request carries `STATUS:CONFIRMED`; a cancel carries `METHOD:CANCEL`,
   `STATUS:CANCELLED`, the **same `UID`** as the request and a `SEQUENCE` above every request sent (= the number
   of confirmations sent for it), and no reminder. Mail clients then remove the event (Apple Calendar, Outlook) or
   show it cancelled (Gmail).
3. **The session's invitation keeps its exact output.** `sessionInvitation.js` keeps its signature and only
   describes the session (title, « Dans votre sac », times, reminder the day before at 18 h) to the generic
   builder: the existing `session-invitation` suite passes unchanged.

### Stay invitation

4. **The stay confirmation carries an invitation** — `reservation_confirmation` only, on every path that sends
   it: the automatic send after an online payment, the guest-sequence pass, « Emails à envoyer » and the manual
   send / « Renvoyer » of the fiche. Same form as the bath (`text/calendar; method=REQUEST` part + `.ics`
   attachment), in the mail's language. A template switched off, or a mail not sent (platform stay, no e-mail),
   sends no invitation.
5. **Event** (decided 2026-12-10: one block):
   - `SUMMARY` « Séjour {{propertyWithArticle}} · {{companyName}} » — « Séjour à la Granja · Domaine Solio »,
     EN « Stay at {{propertyWithArticle}} · {{companyName}} ». A composed stay uses its composed name, as the mail.
   - `DTSTART` = arrival date at `checkInTime` (fiche, else the property default), `DTEND` = departure date at
     `checkOutTime`. No time on either side → no invitation (the mail leaves without it).
   - `LOCATION` = the stay's arrival address as the mail prints it (`propertyAddress`), on one line.
   - Position (`GEO`, Apple pin, time to leave) = the house's « Position GPS » **only when the stay's address is
     the house's** (no property arrival address, or the same one line). A property elsewhere carries its address only.
   - `DESCRIPTION`: « Arrivée le {{date}} à partir de {{heure}}. », « Départ le {{date}} avant {{heure}}. » (the hours as the mail prints them, `checkInLabel`/`checkOutLabel`: « 16 h »), the
     address, « Itinéraire : » + directions link, « Votre appli séjour : » + its link when the stay has one,
     « Une question ou un imprévu : {{companyPhone}} ». No price, no guest count.
   - `URL` = the directions link. `UID` `stay-<reservationId>@guestflow`: « Renvoyer » updates the event, never
     duplicates it. `SEQUENCE` = the number of earlier **sent** confirmations of this stay (0 on the first send). _Amended 2026-12-10 (loop 2 r3, emails-d1, merged with #1293), for the SESSION path only: the figure is the LARGER of that count and the seconds since 2026-01-01T00:00:00Z, a clock that survives the 30-day purge of the stay-less e-mail log (session-confirmation-warm-and-calendar rule 9). A STAY keeps the plain count (0 on the first send): its rows live until arrival + 3 days (`STAY_RETENTION_DAYS`), so the count never falls before a cancel that matters (corrected 2026-12-10, loop 2 r4, emails-e3: the stay path was never changed)._
   - File name `sejour-<property slug>-<arrival date>.ics` (`stay-…` in English).
6. **No reminder** on the stay's event (decided 2026-12-10): the J-1 mail already reminds the guest.
7. **The mail text does not move** (decided 2026-12-10, firmly): no template, FR or EN, is rewritten or migrated.

### Stay cancellation

8. **The « Annulation » mail (`cancellation_notice`) carries the cancel** (rule 2) of the stay's event, from the
   cancellation dialog (« Prévenir le client par email ») and from a manual send in Mails, **only when at least
   one confirmation of the stay was sent** (a `sent` row of `reservation_confirmation` for the reservation, sent by GuestFlow: a row marked sent by hand left elsewhere, without invitation, and does not count — review 2026-12-10).
   No confirmation sent → the notice leaves as today, with nothing for the calendar. Its text does not move.

### Session cancellation

9. **New outside-stay mail « Annulation de séance »** (`session_cancellation_notice`), FR/EN, editable in Mails,
   recorded in the « Historique des emails » with « Renvoyer », carrying the cancel of the session's event
   (same `UID` as its confirmation: `session-<order ref>` for a site order, `voucher-use-<id>` for « Mon bain »).
   Default text, FR:
   ```
   Objet : Votre {{resourceNameLower}} du {{sessionDayLabel}} est annulé
   Bonjour {{clientFirstName}},

   Votre {{resourceNameLower}} du {{sessionDayLabel}}, de {{sessionStartLabel}} à {{sessionEndLabel}}, est annulé.

   Une question ? Répondez simplement à ce mail, ou appelez-nous au {{companyPhone}}.

   À très bientôt,
   {{senderName}}
   ```
   EN in the same shape. No sentence about the calendar (decided 2026-12-10: Gmail shows the event cancelled rather than removing it).
10. **Sent only by the operator's choice** (no-automatic-email-without-approval): the delete confirmation of a
    session fiche shows « Prévenir le client par email » **unticked**, only when the session is a booked website order or a booked « Mon bain » use (or, with no order and no live voucher owner, as rule 13 says) and the client has an address.
    _Amended 2026-12-10 (loop 2 r4, emails-e1): the offer no longer reads the mail history — its stay-less rows are purged 30 days after they were sent (outside-stay-email-log rule 15), which hid the box
    for a session booked more than 30 days ahead; the confirmations of those two are the automatic ones (outside-stay-email-log rule 22), and a notice for a confirmation never sent still tells the guest the truth
    (the cancel of an unknown UID is ignored by calendars)._ Test: `session-cancellation-mail.unit.test.js`. _Same date (emails-e2):_ the mode of `session_cancellation_notice` is shown, not offered
    (« Sur ma confirmation »; `PUT` answers 409 `SEND_MODE_LOCKED`), as for `cancellation_notice`. Ticked → the
    session is deleted, then the mail leaves; a failed send never undoes the deletion and is reported to the
    operator (« Séance supprimée, mais le mail n'est pas parti. »), recorded `failed` in the history.
11. A session deleted with the box unticked, or one never confirmed by mail, sends nothing, as today.
12. **« Renvoyer » says the hours the notice cancelled** _(2026-12-10, loop 2 r4, hourly-resources-e3)_. When the notice leaves, the live slot (day, start, end, people) it states is first written on the order, so the resend, read from the order once the booking is gone, repeats the same hours in the text and the calendar file, even for a session moved after it was booked.
13. **A team-made session offers the notice too** _(2026-12-10, loop 2 r4, hourly-resources-e6)_. When a session with neither order nor voucher use is deleted, `cancellationOf` offers the notice if the client has an e-mail address and the old « Envoyer la confirmation » invitation is recorded on the booking (`resource_bookings.invitationSentAt`, copied once by the plugin's migration `resource_bookings_invitation_sent_v23` from the `session-booking:booking-<id>` rows of `email_log` with status `sent`, so it survives the log's 30-day purge); it cancels the event with the same uid `session-booking-<id>` (mail key `session-cancellation:booking-<id>`). « Renvoyer » of that row is refused: the session is gone and no order keeps its hours. The same fact answers for a session WITH a voucher use whose resend owner is not live, or that has no address on the use: the plugin's old confirmation may be in the guest's calendar whatever the use _(2026-12-10, round 4 pass 4)_.

**Edge cases:**
- Stay crossing the October DST change → each end at its own Paris offset (VTIMEZONE).
- Names or addresses with `;` `,` or accents → escaped and folded.
- Dates changed after the confirmation → the guest's event is stale until the confirmation is re-sent (same UID,
  higher SEQUENCE, the event moves).
- Confirmation re-sent twice, then cancelled → the cancel's `SEQUENCE` is above both requests (the plain count: 0, 1, then 2 for the cancel; a stay's e-mail rows are kept until arrival + 3 days, so the count never falls
  before a cancel that matters — _corrected 2026-12-10, loop 2 r4, emails-e3: the clock floor is the session path's, purged at 30 days_). A confirmation re-sent after the cancel (crafted API call on a cancelled stay) ties with the cancel's figure.
- Stay cancelled before any confirmation (devis, platform stay) → no cancel part.
- « Renvoyer » of a session cancellation → the same mail and cancel again.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | Responsibility |
|---|---|---|
| utils | `server/src/domains/calendar/utils/calendarInvitation.js` (new) | Rules 1–2: pure generic builder (request or cancel) — described event → `{ method, filename, content }`. Takes over `foldLine`, `escapeText`, `parisToUtc`, `VTIMEZONE`. |
| utils | `server/src/domains/reservations/utils/sessionInvitation.js` (edit) | Rule 3: session words only, delegates; same exports; `cancel` mode for rule 9. |
| utils | `server/src/domains/reservations/utils/stayInvitation.js` (new) | Rules 4–8: pure stay event from the rendered facts; `stayCalendarPartFor({ database, stableKey, reservationId, lang, vars, settings })` → request for the confirmation, cancel for the notice (rule 8), null otherwise. |
| utils | `server/src/domains/emails/utils/guestEmailHtml.js` (edit) | `guestEmailMessage` passes `icalEvent` through to `emailService.send`. |
| utils | `server/src/domains/emails/utils/guestEmailSequenceRunner.js`, `server/src/domains/reservations/utils/reservationEmailSender.js` (edit) | Ask `stayCalendarPartFor` and send its part. |
| controllers | `server/src/domains/emails/controllers/emailsController.js` (edit) | Manual send / « Emails à envoyer » / « Renvoyer »: same. |
| models | `server/src/domains/emails/models/emailLogModel.js` (edit) | `sentCountFor(templateId, reservationId)` → SEQUENCE and « was a confirmation sent ». |
| utils | `server/src/domains/emails/utils/defaultEmailTemplatesRegistry.js`, `server/src/domains/emails/utils/templateTokens.js`, `server/src/domains/emails/utils/templateWhen.js`, `server/src/domains/emails/utils/outsideMailSamples.js` (edit) | Rule 9: the new template, its plugin owner (`hourly-resources`, `gift-vouchers`), chips, « À la suppression de la séance », sample. Seeded by the existing registry seed. |
| plugins/sdk | `server/src/plugins/sdk/createContext.js` (edit) | `sendTemplate({ invitation: { …, cancel: true } })` builds the cancel; SDK MINOR bump. |
| plugins | `server/src/plugins/hourly-resources/bookingsModel.js`, `controller.js` (edit) | `DELETE /:id` body `{ notifyClient }`; the booking payload gains `cancellationMail: { offered, to }` (rule 10). Facts captured before the delete, mail sent after. |
| plugins | `server/src/plugins/hourly-resources/publicSessionService.js` (edit) | `sendCancellation(order)` and its « Renvoyer » handler (site orders). |
| plugins | `server/src/plugins/gift-vouchers/useService.js`, `index.js` (edit) | Same for « Mon bain » uses, reached through the existing `voucherOwner` hand-off. |
| plugins | both `manifest.json` (edit) | Version bump, SDK range, FR changelog. |

No schema change, no setting.

### 4.2 Client side (`client/src/`)

| Layer | File | Responsibility |
|---|---|---|
| plugins | `client/src/plugins/hourly-resources/OutsideBookingPage.jsx` (edit) | Delete confirmation: the « Prévenir le client par email » box in the existing `ConfirmDialog` `details` slot, shown per `booking.cancellationMail.offered`; sends `notifyClient`; reports a failed mail. |
| — | `api.js` (edit) | `deleteResourceBooking(id, { notifyClient })`. |

No new component: the box is the same `FormControlLabel` + `Checkbox` as the stay's cancel dialog.

### 4.3 API contract

- `DELETE /api/resource-bookings/:id` accepts `{ notifyClient: boolean }` (absent = false); answers
  `{ ok: true, mail: { sent: boolean, warning?: string } }`.
- `GET /api/resource-bookings/:id` gains `cancellationMail: { offered: boolean, to: string }`.
- SDK `ctx.mail.sendTemplate({ invitation: { …, cancel: true } })` — optional, absent → request as today.

## 5. Data model

None. `email_templates` gains the `session_cancellation_notice` row through the registry seed (**Migration** note).

## 6. UI / UX

- Guest's mail: invitation card at the top of the stay confirmation, `.ics` attached; letter unchanged.
- Guest's calendar: one block from arrival to departure, pin and travel time on iPhone, no alert.
- Session fiche → Supprimer: the dialog gains the unticked box under its sentence when the client had a
  confirmation; full-screen on mobile like every `ConfirmDialog`, 44 px target.
- Mock-up: `docs/specs/2026-12-10-stay-confirmation-calendar-invitation.html`.

## 7. Test plan

### Server unit tests
- `calendar-invitation.unit.test.js` — multi-day event, request vs cancel, CRLF, folding, escaping, DST, GEO/Apple
  only with a position, optional reminder, UID/SEQUENCE, RSVP=FALSE.
- `session-invitation.unit.test.js` — unchanged, green (rule 3).
- `stay-invitation.unit.test.js` — title FR/EN and composed name, times fiche then property, no time → null,
  location/position rule, description with/without stay app and phone, no VALARM, file name.
- `stay-invitation-send-paths.unit.test.js` — confirmation carries a request on the sequence, direct and manual
  paths, SEQUENCE 0 then 1, failed not counted; the notice carries a cancel only after a sent confirmation; other
  templates nothing.
- `session-cancellation-mail.unit.test.js` (plugin) — offered only after a sent confirmation and with an address;
  unticked sends nothing; ticked sends FR/EN with the cancel and the confirmation's UID; failure keeps the deletion
  and records `failed`; « Renvoyer »; « Mon bain » use.

### Client tests
- `OutsideBookingPage.cancellation-mail.test.jsx` — box shown/hidden, unticked by default, `notifyClient` sent, warning shown.

### Manual verification
- Dev outbox: confirm a stay → `.ics` opens in Calendar (Mac, iPhone); cancel it with the box → the event goes.
- Book a session on the dev site, delete it with the box (desktop and 390 px) → the event goes.

## 8. Out of scope

- Moving the event automatically when dates change (the operator re-sends the confirmation).
- An invitation in the J-7 / J-2 / J-1 or any other mail.
- A position per property. Reading the guests' replies.
- Restoring a « Mon bain » voucher's credit on deletion (unchanged behaviour).

## 9. Open questions

_Resolved 2026-12-10 (Adrien, mock-up):_ one block arrival → departure · no reminder for the stay · the
cancellation removes the event, for the stay and for the bath · the confirmation text does not move · the stay
notice cancels only after a sent confirmation · the session cancellation is a new mail behind an unticked box · its text says nothing about the calendar.

No open question left.

## 10. Implementation progress

Implemented 2026-12-10 on `feature/stay-confirmation-calendar-invitation`. SDK **2.73.0** (`ctx.mail.sentCount`, `invitation.cancel` / `confirmationMailKey` on `sendTemplate`); plugins **hourly-resources 1.36.0**, **gift-vouchers 1.22.0** (`sdk ^2.73.0`).

| Layer | Done |
|---|---|
| utils | `calendarInvitation.js` (generic builder), `sessionInvitation.js` (delegates, `cancel` mode), `stayInvitation.js` (`buildStayInvitation`, `stayCalendarPartFor`), `guestEmailHtml.js` (`icalEvent`), `guestEmailSequenceRunner.js`, `reservationEmailSender.js`, `emailsController.js` (the part rides on every confirmation / notice send) |
| models | `emailLogModel.sentCountFor(templateId, reservationId)` (sent by GuestFlow only) |
| templates | `session_cancellation_notice` (registry, `PLUGIN_OF_TEMPLATE` both plugins, `OUTSIDE_STAY_TEMPLATE_KEYS`, chips, « À la suppression de la séance », sample) |
| SDK | `createContext.js`: `sendTemplate` cancel, `mail.sentCount` |
| plugins | hourly-resources: `publicSessionService.cancellationOf` / `resendCancellation`, `controller.remove` (`notifyClient`) and `cancellationMail` on the booking payload, `session-cancellation` resend; gift-vouchers: `useService.sendCancellation`, `voucher-use-cancellation` resend |
| client | `OutsideBookingPage.jsx` (box in the `ConfirmDialog` details, warning toast), `api.deleteResourceBooking(id, { notifyClient })` |

**Tests:** server `calendar-invitation` 11, `stay-invitation` 16, `stay-invitation-send-paths` 13, `session-cancellation-invitation` 5, `session-cancellation-template` 5; plugins `hourly-resources/tests/session-cancellation-mail` 11, `gift-vouchers/tests/gift-voucher-session-cancellation-mail` 4; client `OutsideBookingPage.cancellation-mail` 6. `session-invitation.unit.test.js` (22) passes unchanged.

**Deviations from the plan above:**
- Review 2026-12-10: `sentCountFor` counts `channel = 'smtp'` rows only (rule 8); the description prints the mail's hour labels (« 16 h »), the raw clock only when no label was rendered (rule 5).
- `stayCalendarPartFor` also takes `logModel` (and optional `to`, `fromAddress`, `now`): the history count is read through the model the caller already holds. It never throws: a calendar that cannot be built is logged and the mail leaves without it.
- `cancellationMail` rides on `withReady` (every booking payload, hence the fiche the page reads), not on `GET /:id` alone.
- A « Mon bain » use is handed to its plugin through a second resend kind (`voucher-use-cancellation`) called in-process with `{ mailKey, to, slot }` (the slot read before the deletion), instead of a new hook.
- « Renvoyer » of a cancellation rebuilds from the order (or use) as recorded: a session moved before it was deleted is re-sent at its original hours, the live slot being gone with the booking. A booking confirmed by the team alone (`booking-<id>`) is not offered the notice (no order nor use to rebuild it from).
