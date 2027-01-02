# The stay app from the booking — a confirmation for every channel, with the app's link

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-guest-app`: rules 1-3, 3bis, 3ter, 3quater, 3e, 8-10 |
| **Branch** | `feature/stay-app-from-booking` |
| **Created** | 2026-12-23 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

- The guest app (`specs/guest-app/guest-app.md` rule 2) opens a stay's **pre-arrival** session from J-7 00:00 only. Before
  J-7, the stay link (`/s/<token>`, and Airbnb's `/a/<code>`) opens the lodging's visitor mode: the booklet without the
  stay, no shop, no bath, no order. Yet the pre-arrival session already lets the guest order (rule 65: shop, bath,
  orders open in `preArrival`), book a baby cot (`guest-app-baby-bed-offer`) and, soon, the early arrival / late
  departure options (their own spec, not yet merged). A guest who books three months ahead waits
  until J-7 to prepare anything.
- The first mail that carries the app's link is the J-7 (`{{stayAppUrl}}` is offered in the J-7 and J-2 templates only,
  `server/src/plugins/guest-app/emailContext.js` `SCOPE`).
- The confirmation mail (`reservation_confirmation`) goes to **direct channels only**
  (`specs/emails/guest-email-sequence.md` §3.1 row 1, rule 2): a Booking or Gîtes de France guest hears nothing from the
  house between the booking and the J-7.
- Airbnb gives no e-mail address: its guests get the house's texts through Airbnb's scheduled messages
  (`specs/platforms/airbnb-scheduled-messages.md`), whose « Confirmation » card is rendered from the confirmation
  template and already receives the `/a/<code>` link as `{{stayAppUrl}}`.

Adrien, 2026-12-23: « dès la réservation, donner le lien de l'application séjour et expliquer qu'elle permet de parfaire
son séjour mais aussi d'en savoir plus sur le domaine ; il faut un mail dès la réservation pour les autres réservations
aussi », and the J-7 is to be revised so that it does not repeat the confirmation (« tu peux reprendre des textes du J-7 »).

## 2. Goal

From the moment a stay is booked, whatever the channel, the guest receives the stay app's link and can use it at once
to prepare the stay (orders, bath, options, baby cot) and discover the estate.

## 3. Functional rules

### 3.B A confirmation for every channel

4. **Who.** `reservation_confirmation` is due for every live reservation **that has a client e-mail address**, whatever
   its channel (`guest-email-sequence.md` §3.1 row 1 and rule 2 amended: « every channel », no longer « direct channels
   only »). Airbnb stays receive none because they have no address (`noEmail`, as today for any stay without one);
   no platform name is tested (`guest-email-sequence.md` rule 35). A Booking guest receives it at Booking's relay
   address, like the J-7.
5. **When.** Unchanged: due on `date(createdAt)` and sent by the 08:00 pass (2 days of catch-up), or immediately on an
   online payment — **direct stays only** (the immediate path keeps its channel guard: a payment link on a platform
   stay never sends a late confirmation). A platform stay whose e-mail address arrives within those 2 days (intake of
   the platform's mail) is caught by the pass; one whose address arrives later gets no confirmation (no retroactive
   send, rule 6), the J-7 then carries the link.
5bis. **No confirmation for a stay entered after its arrival.** A reservation whose `startDate` is before
   `date(createdAt)` (a stay entered a posteriori, `admin-unlock-past-reservations`) receives no confirmation, whatever
   its channel (new refusal reason « Séjour saisi après l'arrivée »).
6. **No retroactive send.** Stays booked before this release on a non-direct channel do not receive a confirmation,
   except those created in the 2 days before the install, which the pass's catch-up sends at its first run.
   The release report lists them (fiche, number, lodging, dates) for the operator to decide by hand (« Créer un
   email »).
7. **The amount is a direct stay's only.** A new core flag `isDirectStay` (true when `isDirectChannel(platform)`) is
   offered in the stay templates; Solio's confirmation writes « Montant total du séjour (taxe de séjour incluse) » under `{{#if isDirectStay}}`: a
   platform guest paid the platform, whose price is not GuestFlow's. The CGV link stays for every channel (house
   rules of the estate).

### 3.C The app's link in the confirmation, the J-7 revised
11. **Airbnb's « Confirmation » card** follows rule 9 by itself (rendered from the confirmation template, `stayAppUrl`
    = `https://<guest host>/a/[Code de confirmation]`, `isDirectStay` false so the amount line is dropped). Its four
    messages are pasted into Airbnb by Claude after the release is installed, the operator logged in a Playwright
    browser (§7, after install).
12. **Where the texts change.** The stored templates are operator wording and are never overwritten by a seed
    (`guest-email-sequence.md` rules 38-39): Solio's confirmation and J-7 are edited in production through the
    templates API after the release is installed (§7). The core seeds stay neutral: the seeded confirmation gains the
    `{{#if isDirectStay}}` around the amount (a change to a seed reaches only new installations).
   > **Sans test** — a statement about stored templates and seeds (insert-only); the seeded amount line is tested by rule 7.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | Change |
|---|---|---|
| domain (reservations) | `server/src/domains/reservations/utils/guestEmailSequence.js` | The confirmation's `notDirect` refusal removed: every channel, `noEmail` still applies; new refusal `enteredAfterArrival` « Séjour saisi après l'arrivée » when `startDate < date(createdAt)` (rule 5bis). |
| domain (reservations) | `server/src/domains/reservations/utils/reservationEmailSender.js` | `buildConfirmationSender` (the immediate send on an online payment) refuses a non-direct stay (`not-direct`, rule 5); the 08:00 pass serves the platforms. |
| domain (emails) | `server/src/domains/emails/utils/templateTokens.js` | New flag `isDirectStay` « Si vente directe », offered in the stay templates. |
| domain (emails) | `server/src/domains/emails/utils/stayContentContext.js` | `isDirectStay` from `isDirectChannel(reservation.platform)` (where the stay's flags are built). |
| plugin (Airbnb intake) | `server/src/plugins/airbnb-intake/scheduledMessages.js` | The card passes `isDirectStay: false` so the amount line goes and is not listed as left out. |
| domain (emails) | `server/src/domains/emails/utils/guestEmailSequenceTemplates.js` | Seeded confirmation: amount line under `{{#if isDirectStay}}`. |
| domain (emails) | `server/src/domains/emails/utils/platformMessageRender.js` | Nothing to change if `isDirectStay` renders false for a listing (checked by a test). |

### 4.2 Client side

| Layer | File | Change |
|---|---|---|
| admin | `client/src` | Nothing: the variable picker lists the server's tokens. |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

### Server unit tests (one file per subject)
- [x] `server/src/tests/guest-email-confirmation-every-channel.unit.test.js` — rules 4-7: a Booking stay with an
  address is due on its creation day; an Airbnb stay without address is `noEmail`; `isDirectStay` true for direct and
  « vente directe » platforms, false otherwise; the seeded confirmation hides the amount for a platform stay.
- [x] `server/src/plugins/airbnb-intake/tests/scheduled-messages.unit.test.js` — the confirmation card carries the
  `/a/[Code de confirmation]` link when the template writes the paragraph (rule 11).

- [x] `server/src/tests/guest-email-confirmation-guards.unit.test.js` (3) — rule 5: no immediate confirmation for a platform stay, a direct one reaches the plan; rule 5bis: a stay entered after its arrival is refused with its reason, a same-day booking is not.
- [x] `server/src/tests/guest-email-sequence-runner.unit.test.js` — the platform confirmation now comes from the 08:00 pass only (rules 4-5).

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.
