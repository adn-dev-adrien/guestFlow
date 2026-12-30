# Booking mails are read when the calendar brings a booking

| Field | Value |
|---|---|
| **Status** | Draft |
| **Branch** | `feature/mail-intake-on-ical-arrival` |
| **Created** | 2026-12-30 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

The Airbnb, Gîtes de France and Abritel intakes read the mailbox on a timer (`pollEveryHours`, 3 hours by default, 1 at best), whether
or not a booking came in. A new fiche therefore stays empty for up to that long, and most readings find nothing.

GuestFlow already knows when a booking arrives: the iCal import runs every 5 minutes, creates the fiche, and announces `ical.imported`
to the plugins, without saying which platform it comes from.

Owner's request (2026-12-30): no reading on a timer; the arrival of an iCal booking of a platform starts the reading of that platform's mails.

## 2. Goal

A booking that arrives by iCal gets its mail read at once, by the plugin of its platform only, and the mailbox is left alone otherwise.

## 3. Functional rules

1. When an iCal import creates one or more fiches (or takes one over) for a platform, the live intake plugin of that platform reads its mails at once.
   The other intake plugins do nothing.
2. An import that creates nothing starts no reading: unchanged fiches, removed ones, closures.
3. The fiches just created are **awaited** until a mail is tied to them (applied, proposed or in error), or they are cancelled, deleted or
   filled by hand.
4. The mail may come after the calendar: while at least one fiche is awaited, the mailbox is read again every 5 minutes, for 24 hours at
   most after the fiche was created. No awaited fiche → no connection to the mailbox.
5. The awaited fiches survive a restart of GuestFlow.
6. After 24 hours without a mail the wait ends, and the home line of the plugin says that the fiche has no booking mail.
7. The setting « Relève toutes les (heures) » (`pollEveryHours`) is removed from the three plugins, with its stored value.
8. « Relever maintenant » stays, as a manual help.
9. Matching, automatic filling, sender check and payment block are unchanged. A reading still looks at the last 30 days, so a mail that
   arrived before its calendar entry is found.

**Edge cases:**
- Two imports close together → the readings join (the existing single flight); a fiche created during a reading is read for again.
- A mailbox that does not answer → the fiche stays awaited, the next try is 5 minutes later.
- A plugin installed or activated after the fiche was created → « Relever maintenant » once.
- A booking whose calendar entry never arrives is no longer noticed through its mail: the calendar's own error status is the signal.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| model | `server/src/domains/calendar/models/propertyIcalModel.js` | T | `ical.imported` also carries `platformKey` and `reservationIds` (created or taken over) |
| SDK | `server/src/plugins/sdk/mailIntake.js` | T | Replaces the timer: listens to the event, keeps the awaited fiches, reads again while one is awaited |
| plugins | repositories `airbnb-intake`, `gites-de-france-intake`, `abritel-intake` | T | Hand their platform to the mount, drop `pollEveryHours` |

The event gains fields only: its other listeners (Google Agenda) are unchanged. Core first, then the three plugins (`CLAUDE.md` §5.7).

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| SDK | `client/src/plugins/sdk/MailIntakeSettings.jsx` | T | The field « Relève toutes les (heures) » is removed |

**Component reuse:** consumed `MailIntakeSettings`. No new component.

### 4.3 API contract

No route changes. `pollEveryHours` leaves `GET`/`PUT /api/plugins/:id/settings` of the three plugins.

## 5. Data model

No table. The awaited fiches are an internal setting of each plugin (`awaited`, JSON `{ reservationId: since }`). `pollEveryHours` is deleted from
`plugin_settings`.

## 6. UI / UX

The settings card of the three plugins loses one field; « Expéditeur des e-mails » takes the full width, on desktop as on mobile. Nothing else moves.

## 7. Test plan

### Server unit tests

- The import announces the platform and the created fiches; an import that creates nothing carries none.
- An Abritel booking starts the Abritel reading and no other.
- Mail present → one reading; mail late → read again, then stops once tied.
- Nothing awaited → the mailbox is never opened.
- 24 hours without a mail → the wait ends and the home line shows it. Restart → the wait goes on. Mailbox error → tried again.

### Manual UI verification

- Settings of the three plugins on desktop and mobile: the field is gone, « Relever maintenant » works.

## 8. Out of scope

- Booking.com: filled from its extranet page, it reads no mail.
- Completing a fiche already edited, and same-day arrivals (declined 2026-12-30).

## 9. Open questions

None.
