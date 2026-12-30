# Booking mails are read when the calendar brings a booking

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/mail-intake-on-ical-arrival` |
| **Created** | 2026-12-30 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

The Airbnb, Gîtes de France and Abritel intakes read the mailbox on a timer (`pollEveryHours`, 3 hours by default, 1 at best), whether
or not a booking came in. A new fiche stays empty for up to that long, and most readings find nothing.

GuestFlow already knows when a booking arrives: the iCal import runs every 5 minutes, creates the fiche and announces `ical.imported`
to the plugins.

Owner's requests (2026-12-30): no reading on a timer, the arrival of an iCal booking starts the reading of its platform's mails; a booking
whose mail is not found after one hour shows on the dashboard; both for every platform. Seven platforms have a live calendar: three
have a mail intake, Booking.com is filled from its extranet page, and GreenGo, Abracadaroom and Campspace have no intake at all.

## 2. Goal

A booking that arrives by iCal gets its mail read at once, the mailbox is left alone otherwise, and no booking of any platform stays
empty for more than an hour without the home saying so.

## 3. Functional rules

### 3.A Reading the mails

1. A fiche **awaits its mail** when it is an iCal stay of the plugin's platform, created less than 24 hours ago, not cancelled, with no mail
   of the plugin tied to it, whatever that mail's status (a mail whose sender is not verified does not end the wait). This is computed from the fiches, never stored: it survives a restart, and it
   covers a plugin activated after the booking came in.
2. When an iCal import announces a change, each mail plugin that has an awaiting fiche reads the mailbox at once. The others do not
   open it.
2b. One reading is also made when the plugin starts, and when a property is tied to a listing: a mail kept waiting for its listing
   number, or left in error by an older parser, is taken up without the operator.
3. The mail may come after the calendar (2026-12-22: 38 minutes): while a fiche awaits its mail, the mailbox is read again every 5 minutes. After
   24 hours the wait ends. No awaiting fiche → no connection to the mailbox, rule 2b aside.
4. The setting « Relève toutes les (heures) » (`pollEveryHours`) leaves the three plugins. « Relever maintenant » stays.
5. Matching, automatic filling, sender check and payment block are unchanged. A reading still looks at the last 30 days, so a mail that
   came before its calendar entry is found.
   > **Sans test** — nothing of the reading changes here: the plugins' own suites and `sdk-mail-intake-base` hold it.
6. A plugin version that does not name its platform to the base keeps its timer and its setting: a GuestFlow update never leaves an
   installed plugin without any reading.

### 3.B The dashboard line

7. « Réservations à compléter » (« À traiter », severity `todo`) lists, for **every platform**, the iCal stays created more than one hour ago
   that nobody filled: not cancelled, not over, never saved by the operator (`icalSyncLocked`), no platform amount.
8. A fiche a live plugin already speaks of is left out, so nothing shows twice: a mail tied to the fiche (its banner or its own home line
   says what to do), or a Booking stay listed in « Réservations Booking à compléter », which shows at once, without the hour.
   A stay the operator declared « Pas une réservation Booking » stays out too.
9. Each line opens the fiche and reads « <plateforme> · <logement> · <dates> — aucun mail trouvé ». The line leaves by itself once the
   fiche is filled, saved or cancelled.
10. **After 24 hours** the search is over: the same line reads « … — aucun mail reçu en 24 h » and carries a « Vu » button. Acknowledged, it
   leaves the home for good, for every user; the fiche itself is not changed. Before 24 hours there is no button and the server refuses
   the acknowledgement (409): the mail may still come. (Owner, 2026-12-30.)

**Edge cases:**
- Two imports close together → the readings join (existing single flight). A fiche created during a reading is read for 5 minutes later.
- A mailbox that does not answer → tried again 5 minutes later; after an hour the fiche shows on the home.
- A mail found but not tied (listing number unknown) → the fiche still awaits, and shows on the home after an hour.
- A mail whose calendar entry never arrives is no longer noticed: the calendar's own error status is the signal.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| model | `server/src/domains/reservations/models/unfilledIcalStaysModel.js` | C | The iCal stays nobody filled, older than an hour (rule 7) |
| controller | `server/src/domains/dashboard/controllers/unfilledStaysController.js` | C | Lists them minus those a live plugin speaks of (rule 8), ready to display |
| route | `server/src/domains/dashboard/routes/dashboard.js` | T | `GET /unfilled-stays`, `POST /unfilled-stays/:reservationId/acknowledge`, and the attention source |
| schema | `server/src/schema.sql` | T | Table `unfilled_stay_acknowledgements` (rule 10) |
| util | `server/src/domains/dashboard/utils/dashboardAttention.js` | T | Words of the home line |
| SDK | `server/src/plugins/sdk/mailIntake.js` | T | `mount({ isPlatform })`: event + 5-minute tick while a fiche awaits (rules 1-3, 6) |
| SDK | `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/registry.js` | T | `ctx.staySpokenFor(fn)`: `(reservationId) → boolean` (rule 8) |
| plugins | repositories `airbnb-intake`, `gites-de-france-intake`, `abritel-intake` | T | Hand `isPlatform`, drop `pollEveryHours` |
| plugin | repository `booking-intake` | T | Declares the stays of its own home lines (rule 8) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| component | `client/src/components/UnfilledStaysAlert.jsx` | C | The lines of « Réservations à compléter » |
| component | `client/src/components/attentionSubjects.js` | T | Registers the subject |
| SDK | `client/src/plugins/sdk/MailIntakeSettings.jsx` | T | Shows and sends the hours field only when the plugin still declares it |

**Component reuse:** consumed `AttentionCard`, `ReservationLinkLine`, `MailIntakeSettings`.

### 4.3 API contract

`GET /api/dashboard/unfilled-stays` → `{ items: [{ reservationId, platform, propertyName, startDate, endDate, canAcknowledge }] }`, admin only.

`POST /api/dashboard/unfilled-stays/:reservationId/acknowledge` → `{ ok: true }`; 404 unknown stay, 409 before 24 hours. Admin only.

## 5. Data model

New table `unfilled_stay_acknowledgements (reservationId PRIMARY KEY, acknowledgedAt)`, deleted with its reservation. Created by the schema
replay (`CREATE TABLE IF NOT EXISTS`); no existing row changes. A stored `pollEveryHours` is no longer read.

## 6. UI / UX

Home: one more subject in « À traiter », drawn like its neighbours, same on mobile (lines wrap, touch target ≥ 44 px). Settings of the three plugins:
the hours field is gone and « Expéditeur des e-mails » takes the full width.

## 7. Test plan

### Server unit tests

- An awaiting fiche of the platform → the event reads the mailbox; a fiche of another platform, cancelled, older than 24 hours or with a
  mail tied → the mailbox is never opened.
- Mail late → read again on the next tick, then no more once tied. Mailbox error → tried again.
- No `isPlatform` → the timer works as before.
- Home: an unfilled stay shows after one hour and not before; filled, saved, cancelled, over or manual → absent; spoken for by a live
  plugin → absent, by an inactive one → present.

- Acknowledgement: refused before 24 hours, then the stay leaves the list and the home count; deleting the stay deletes it.

### Client tests

- The lines and their link; « Vu » only when `canAcknowledge`; nothing when the list is empty. The hours field shown only when declared.

### Manual UI verification

- Home with a GreenGo fiche unfilled for over an hour, on desktop and mobile; settings card of a mail plugin.

## 8. Out of scope

- Reading the mails of GreenGo, Abracadaroom and Campspace: no parser exists, their fiches show on the home instead.
- Completing a fiche already edited, and same-day arrivals (declined 2026-12-30).

## 9. Open questions

**Resolved (2026-12-30):** no timer; dashboard line after one hour, that can be acknowledged after 24 hours; all for every platform.
