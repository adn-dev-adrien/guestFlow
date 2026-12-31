# Guest app — the stay's hours: arrival and departure in one card

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/guest-app-early-late-booking` |
| **Created** | 2026-12-23 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary for decision** | [`docs/specs/2026-12-23-guest-app-early-late-booking.html`](../../docs/specs/2026-12-23-guest-app-early-late-booking.html) — interactive mock-up |
| **Amends** | `specs/guest-app/guest-app-arrival-time.md` (rules 1-3, 5, 8, 16; §8 « the departure time »), `specs/emails/guest-email-sequence.md` (confirmation mail) |
| **Depends on** | The stay link opening the stay before J-7 is handled by another session (`specs/guest-app/guest-app.md` rule 2); this spec shows its card whenever the app shows a `preArrival` or `stay` session. |

---

## 1. Context

- The app lets the guest give the arrival hour from J-2 (`guest-app-arrival-time.md`): a home card, a sheet of half-hours, the engine's
  `early_check_in` surcharge paid by card or on the note, judged against the previous stay + cleaning, a bath moved with it.
- The **departure hour** is out of that spec: `late_check_out` is priced by the engine (`timedOptions.js`, threshold
  `autoFullNightThreshold`, the next night from it), only the operator sets it.
- `reservationsModel.validateAvailability` judges both ends against the stays **already booked**. Airbnb and Booking only see nights
  (iCal): a departure at 15 h with the next night still free lets a platform sell, later, an arrival at 16 h that day — a conflict
  GuestFlow cannot refuse. The same holds for an early arrival with the previous night free.
- Service hours (`serviceHours.js`, Réglages of the guest app: weekly ranges, exceptions) say when someone is on site.

## 2. Goal

From the opening of the app, one home card « Vos horaires » opens one page where the guest chooses the arrival and the departure hour from
two lists, free and paying hours together, each paying hour with its price; the total shows at once and books both in one payment. What is
booked is written on the fiche, blocks the other bookings, and shows in the app's note like a shop purchase.

## 3. Functional rules

### 3.A The home card « Vos horaires »

1. **One card** replaces the arrival card (`guest-app-arrival-time.md` rules 1-3), for a `preArrival` or `stay` session of a live stay of a
   lodging with the guest app, under the stay card, until the departure closes (rule 12) or the departure day ends.
2. Its states:
   - **to choose** (no answer): « Arriver plus tôt ou partir plus tard ? », « Arrivée dès 16 h · départ avant 10 h », « Choisir mes horaires » ;
     from J-2 with no answer, the title is « À quelle heure pensez-vous arriver ? » (the planning needs the hour);
   - **chosen**: « Arrivée à 13 h · départ à 12 h », « Modifier » (the fiche's hours: an operator change shows at once);
   - **departure only** (rule 4): « Départ à 10 h », « Partir plus tard ? » ;
   - **payment awaited**: as today (« … en attente de paiement », « Reprendre le paiement »).
   EN: « Arrive earlier or leave later? », « What time do you expect to arrive? », « Arrival 1 pm · departure 12 pm », « Choose my times », « Change ».
3. **Closable before J-2**: a cross hides it on that device until J-2 00:00 (local storage, nothing on the server); from J-2 no cross.
4. **The arrival part goes** once the arrival SAS is done (`isArrivalValidated`), and on the eve of the departure for a stay of **2 nights or more**: card
   and page then speak of the departure only. Once the SAS is done the card waits for the eve of the departure, except while a card payment is
   awaited (`specs/guest-app/guest-app-ev-charge-request.md` rule 22). On a one-night stay the eve of the departure is the arrival day, so the arrival part stays until the SAS.
5. The demo plays it, writes nothing.

### 3.B The page « Vos horaires »

6. Two **hour pickers**, « Arrivée · sam. 5 déc. » and « Départ · mar. 8 déc. » (rule 4 may drop the first). A picker is a field showing the
   chosen hour and its price; a tap unfolds the list under it, one row per hour: the hour on the left, on the right « Incluse » or
   « + 145,00 € », a check on the current one; choosing folds it back. The page never shows two lists open.
7. **Arrival hours** (`guest-app-arrival-time.md` rules 5-8 amended): every 30 minutes from the earliest to the lodging's latest arrival
   (`latestCheckIn`), the usual one « Incluse ». The earliest is:
   - the previous night **already booked**: as today, the previous departure + `cleaningHours` (`validateAvailability`);
   - the previous night **free**: the lodging's new « Arrivée anticipée au plus tôt » (`properties.earliestCheckIn`, 13:00 by default), plus
     the full-night threshold hour alone (`autoFullNightThreshold`, « + 290,00 € · nuit précédente ») which books the previous night: no
     platform can sell a stay that would need the house between them. **One rule for the list, the billing label, the blocking and the lock:** that hour is offered only
     when it blocks the previous night (≤ `EARLY_CHECKIN_BLOCK_HOUR`, 10:00; `getNightBlocksFromTimes`), and the full-night lock (rule 16) holds exactly what blocks. A
     threshold above 10:00 offers no full night. The departure side is symmetric: the list stops before an hour from which the engine bills the full next night when that
     hour is under `LATE_CHECKOUT_BLOCK_HOUR` (17:00).
   - The settings keep that true: `earliestCheckIn` is after 10:00 and not after the default arrival, `latestCheckOut` is not before the default departure and before 17:00
     (`propertyValidation.js`, French refusals; the admin selects only offer valid values).
   - Each hour's price is the engine's for that hour on the stay **as if its early / late line were not stored** (a stored line is a frozen snapshot), counted against what is
     billed: an hour costing more than what is billed shows « + difference »; the booked hour (checked) « Déjà réservée »; a cheaper paying hour « − what goes back » while the lowering is refundable (rule 16), no price after; a free one « Incluse ».
   Changeable until the arrival (SAS), the J-2 limit lifted; a time already past on the arrival day is not listed.
8. **Departure hours**: every 30 minutes from the **opening of the service hours on the departure day** (first range's `from`; none stored →
   `defaultCheckOut`) to the latest departure, the hours up to `defaultCheckOut` « Incluse ». The latest is the lodging's new « Départ tardif
   au plus tard » (`properties.latestCheckOut`, **13:00** by default, Adrien 2026-12-23: 3 h of cleaning still fit before a 16 h arrival),
   and lower when the next stay already booked needs it (`validateAvailability`: its arrival − `cleaningHours`). The full next night is not
   offered in the app.
9. An hour the planning forbids is **not listed**; one sentence under the picker names the bound and no one: « Arrivée possible à partir de
   14 h ce jour-là », « Départ possible jusqu'à 12 h ce jour-là ». Composed stays and privatizations: free on every property, one composed
   surcharge (`guest-app-arrival-time.md` rule 9, the same for the departure).
10. Under the pickers, **at once** on each change, the server's quote: one line per paying hour, the total. The client adds nothing. The
    button reads « Réserver · 227,86 € », or « Enregistrer » when nothing is owed.
11. The next steps are the arrival sheet's: the bath placed before the new arrival (rules 32-40), then `PaymentChoice` (card first, « sur la
    note »), with the cancellation sentence of rule 16.
12. **A later departure closes the evening before the departure, 20:00** (Paris): afterwards the departure picker shows the fiche's hour
    alone and « Pour partir plus tard, voyez-le avec l'équipe. ». An earlier departure (free) stays possible until the departure day.
13. **Footnote**, small, at the bottom: FR « Pour être sûr d'arriver plus tôt ou de partir plus tard, réservez-le ici. Sinon, c'est parfois
    possible gratuitement selon les séjours avant et après le vôtre : voyez-le avec l'équipe quelques jours avant votre arrivée. » EN « To be
    sure to arrive earlier or leave later, book it here. Otherwise it is sometimes possible free of charge, depending on the stays before and
    after yours: check with the team a few days before your arrival. » In the translation catalogue.

### 3.C Price, payment, cancellation

14. Arrival and departure are **one quote, one save, one payment, one transaction**: both or neither. The surcharge is the engine's on the
    stored stay, only the difference counted (`guest-app-arrival-time.md` rule 11), for both options.
15. **Like a shop purchase on the app's note**: a booked early arrival or late departure is an order of the guest like a shop item — listed in
    « Mes commandes » and on « Ma note » with its label (« Arrivée anticipée · 13 h », « Départ tardif · 12 h »), amount and state (« Payé »,
    « Sur la note »), paid by card or put on the note through the shop's own paths. The order is the existing `arrivalTime` order kind, now
    on the note as on the card: **one hours order per stay on the note**, created or updated in the transaction of each save so that its lines and amount follow the hours still
    booked there (the stay's stored lines sold by the shop and not settled by card), and removed when nothing is booked any more; card orders stay one per payment and carry
    **only the hour the guest changed** (the other end is null and stays the fiche's own at payment, so an operator change during the 30-minute hold is never reverted); read by the guest's note and orders (no longer only the card path); the staff's orders list, the
    planning cards and the stock still ignore it (`ordersModel.NOT_ARRIVAL`). The fiche carries the option line itself (rule 18).
16. **Cancelling or lowering** _(Adrien, 2026-12-23; replaces `guest-app-arrival-time.md` rule 16)_:
    - the permission the guest's lowering gets (`arrivalTimeChange.refund`) covers the early / late lines only (`paidLineJudgment`, `hoursOnly`): a paid bath, evening or shop line
      removed or lowered in the same save keeps the usual refusal;
    - **until J-2 before the arrival** (00:00 Paris): a later arrival or earlier departure lowers or removes the surcharge. On the note: the
      line is lowered. Paid (card or collected): the difference is credited to what the stay still owes, and what no bucket absorbs becomes a **refund obligation**
      on the fiche (the existing origin `lineLowered`), the operator refunds it by hand (GuestFlow calls no refund API, `reservation-refunds.md` rule 4);
    - **from J-2 before the arrival**, for both the arrival and the departure: the hour may still change, the surcharge stays due and is never
      refunded;
    - **a full night booked** (arrival at the threshold, previous night) **is never cancelled**: it blocks other bookings. The arrival picker
      then shows « Arrivée dès 10 h · nuit précédente réservée » alone; only the operator can undo it on the fiche.
    The sheet says whether money comes back, the server deciding: « À rembourser : 125 € » only when a lowered line was paid (card or collected), « Retiré de la note : 125 € » (EN
    « Taken off your bill: €125 ») when the lowered lines are still on the note.
    Said before paying: « Annulable et remboursable jusqu'au 2 décembre ; ensuite, plus de remboursement. » (5 December arrival: refunds stop from J-2 00:00, so the last
    refundable day is J-3) (or, from J-2 or for a full night,
    « Non remboursable »).
17. Offered by the operator stays offered; `COMPLEMENT_OVERRIDDEN` refuses a paid change with the contacts; `PRICE_CHANGED` asks again.

### 3.D Effects on the fiche and the planning

18. The hours are `reservations.checkInTime` / `checkOutTime`, written by the fiche's own save in one transaction with the option lines
    (`early_check_in`, `late_check_out`): history (« Heure arrivée », « Heure départ », author « Client — Mon séjour »), finances, planning,
    alerts, Google Calendar and iCal at once.
19. **Other bookings are blocked accordingly**: every booking path judges the new hours (`validateAvailability`: operator fiche, website
    booking, devis, platform intake warnings); a full previous night is exported in iCal, so the platforms stop selling it. The hours of
    rules 7-8 keep the default arrival/departure of the neighbour night possible, so a platform sale on it never conflicts.
    > **Sans test** — the judge is the shared `reservationsModel.validateAvailability` (night blocks of `occupancy.js`), covered by its own suites; the hours written by rule 18 are what it reads.
20. The gate key and the app's window follow an earlier arrival / later departure. A bath session is never moved by the departure.
    > **Sans test** — the gate key and the app's window read `checkInTime` / `checkOutTime` of the fiche, which rule 18 writes; no code of its own.
21. **Staff push**, channel « Arrivées et séances » renamed « Heures d'arrivée, de départ et séances » (key `guest-arrival-time` kept; it also carries the bath sessions a guest moves): one push per
    save, one line per hour changed: « sam. 5 déc. · arrivée 16 h → 13 h · Supplément 145,00 € · payé », « mar. 8 déc. · départ 10 h → 12 h
    · Supplément 82,86 € · sur la note ».
22. The answer is recorded (`guest_arrival_times` gains the departure), so « chosen » survives an operator change.

### 3.E The confirmation mail

23. The confirmation mail says, after the « Départ » line: FR « Vos horaires d'arrivée et de départ pourront être modifiés dans l'application
    séjour. » EN « Your arrival and departure times can be changed in the stay app. » — no link (the J-7 mail gives it). Shown when the
    lodging has the guest app. Editable paragraph `stayHoursParagraph` on « Textes des emails ». Migration: a stored confirmation template still
    holding the default « - Départ : le {{departureDateLabel}} avant {{checkOutLabel}} » line gets the conditional paragraph after it, once,
    FR and EN (`confirmation_stay_hours_line_v1`); a line rewritten by hand is left alone. The mail still leaves only as today.

**Edge cases**
- The operator or a new booking changes the planning while the page is open → `CURRENT_CHANGED` / `TIME_UNAVAILABLE` with fresh lists.
- Dates moved → the answer no longer counts (it stores its dates).
- Platform stay (Airbnb, Booking): same, the lines in the complement.
- A stay booked less than 2 days ahead: the card shows in its J-2 form, nothing refundable.
- Offline → the button says the connection is needed.

## 4. Architecture

### 4.1 Server side

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| plugins/guest-app | `server/src/plugins/guest-app/arrivalTime.js` | T | Card states and words (rules 1-4), arrival and departure lists and bounds (7-9, 12), refundability (16), footnote, push lines (21) |
| plugins/guest-app | `server/src/plugins/guest-app/index.js` | T | The push channel label (21) |
| plugins/guest-app | `server/src/plugins/guest-app/serviceHours.js` | T | The departure day's opening (rule 8) |
| plugins/guest-app | `server/src/plugins/guest-app/controllers/arrivalTimeController.js` | T | `read`/`quote`/`save` carry the departure; the note path creates the order too (rule 15); refund obligation (16) |
| plugins/guest-app | `server/src/plugins/guest-app/models/arrivalTimesModel.js`, `server/src/plugins/guest-app/models/ordersModel.js`, `server/src/plugins/guest-app/orderLabels.js` | T | The departure answer (22); the one hours order of the note (find / update / remove, 15); the order's hours worded when only one end changed |
| domains/reservations | `server/src/domains/reservations/utils/arrivalTimeChange.js`, `server/src/domains/reservations/models/arrivalTimeChangeModel.js`, `server/src/domains/reservations/controllers/reservationsUpdateController.js`, `server/src/domains/reservations/utils/storedReservationQuote.js`, `server/src/domains/reservations/models/arrivalTimeChangeModel.js`, `server/src/domains/payments/utils/paidLineJudgment.js`, `server/src/domains/payments/models/paidLineJudgmentModel.js` | T | The core hours service books both hours through the fiche save (`checkOutTime`, `lateDepartureDueTime`), prices each hour without the stored line (`storedReservationQuote` accepts a function override), says what stays on the note (`noteHours`) and whether a lowering touches paid money (`refundPaid`); a guest lowering inside the refund window rides the existing `lineLowered` refund obligation (no new origin, no new port) |
| domains/pricing | `server/src/domains/pricing/utils/pricing/steps/loadStay.js`, `server/src/domains/pricing/utils/pricing/steps/extras.js`, `server/src/domains/pricing/utils/pricing/timedOptions.js` | T | `late_check_out` billed on the later of the fiche's hour and `lateDepartureDueTime` |
| domains/catalogue | properties model/controller, `server/src/domains/catalogue/utils/propertyValidation.js`, `server/src/schema.sql` | T | `properties.earliestCheckIn`, `properties.latestCheckOut` (rules 7-8), beside `latestCheckIn`; their bounds |
| domains/emails | `server/src/domains/emails/utils/guestEmailSequenceTemplates.js`, `server/src/domains/emails/utils/stayContentContext.js`, `server/src/domains/reservations/utils/stayTextCatalogue.js` | T | Rule 23 |
| migrations | `server/src/migrations/guestEarlyLateBookingMigration.js`, `server/src/migrations/stayHoursConfirmationMigration.js`, `server/src/migrations/steps/sinceInstalledRelease.js`, `server/src/plugins/guest-app/migrations.js` | C | The two property columns and `reservations.lateDepartureDueTime`, the `guest_arrival_times` departure columns, the confirmation line |

### 4.2 Client side

| File | T/C | Responsibility |
|---|---|---|
| `server/src/plugins/guest-app/apps/guest/src/components/HourPicker.jsx` | C, generic | The unfolding hour picker (rule 6): field + list of `{ time, label, priceLabel, included }`, listbox semantics, keyboard |
| `server/src/plugins/guest-app/apps/guest/src/components/ArrivalTimeCard.jsx` | T | Becomes « Vos horaires » (rules 1-4) |
| `server/src/plugins/guest-app/apps/guest/src/components/ArrivalTimeSheet.jsx` | T | Hours step = two `HourPicker` + quote + footnote; bath and payment steps kept |
| `client/src/components/property/PropertyGeneralTab.jsx` | T | « Arrivée anticipée au plus tôt », « Départ tardif au plus tard » beside « Arrivée au plus tard », offering valid hours only |

### 4.3 API (amends `specs/guest-app/guest-app-arrival-time.md` §4.3)

```
GET  /me              → { …, arrivalTime?: { state: 'choose'|'say'|'said'|'departure'|'pending', title, detail, closable, … } }
GET  /arrival-time    → { arrival: null | { current, times: [{ time, label, included, fullNight?, surcharge, surchargeLabel }], bound?, locked? },
                          departure: null | { current, times: [...], bound?, closedNotice? }, refundNotice, footnote }
POST /arrival-time/quote { time?, checkOutTime?, bathShifts? } → as today, `lines` per hour, `refundNotice`
POST /arrival-time    { time?, checkOutTime?, … as today, expectedCurrent: { time, checkOutTime } }
errors: as today; ARRIVAL_CLOSED only once the SAS is done; DEPARTURE_CLOSED (later departure after the eve 20:00); FULL_NIGHT_LOCKED
```

## 5. Data model

`properties.earliestCheckIn TEXT` (13:00), `properties.latestCheckOut TEXT` (13:00); `guest_arrival_times` gains `checkOutTime`, `endDate`;
the `arrivalTime` order's `linesJson` gains `checkOutTime`/`previousCheckOutTime`. Boot migrations add them with those defaults and the
confirmation line (rule 23). No existing row changes otherwise.

## 6. UI / UX

The mock-up is the reference. Card in the arrival card's form, a discreet cross before J-2. Page: two unfolding pickers (field 56 px, rows
48 px, hour in tabular figures, price right-aligned, « Incluse » in green, paying in ochre, check on the current), the quote under them,
the button, the footnote 13 px. Mobile: bottom sheet; ≥ 900 px: centred dialog (`BottomSheet`). Unfold animated in height ≤ 200 ms,
none under reduced motion. Day/night registers, FR/EN.

## 7. Test plan

- Server (new files): `server/src/plugins/guest-app/tests/guest-stay-hours-card.unit.test.js` (6: card shows, arrival part, states, English, picker hour, push),
  `server/src/plugins/guest-app/tests/guest-stay-hours-routes.unit.test.js` (2: both hours through the real routes, the order on « Mes commandes »),
  `server/src/tests/guest-stay-hours-departure-bounds.unit.test.js` (6: opening, 13 h, next stay, eve 20:00, arrival of the eve),
  `server/src/tests/guest-stay-hours-quote-save-refund.unit.test.js` (6: both hours in one save, departure alone, price moved, refund before J-2 through the existing
  `lineLowered` obligation, nothing from J-2, full night locked), `server/src/tests/confirmation-stay-hours-line.unit.test.js` (2),
  `server/src/tests/property-early-late-hours.unit.test.js` (3). The `guest-arrival-time-*` suites, the guest-app plugin suites, the payload snapshots, the VAT golden,
  the price-gate hashes and the boot/schema-fold tests were updated for the J-2 lift and the new columns.
- Review fixes (new files): `server/src/tests/guest-stay-hours-booked-prices.unit.test.js` (1: prices survive booked hours), `server/src/tests/guest-stay-hours-full-night-threshold.unit.test.js` (3),
  `server/src/tests/guest-stay-hours-lowering-notes.unit.test.js` (2: note vs paid lowering), `server/src/tests/guest-stay-hours-lowering-other-lines.unit.test.js` (2: the permission covers hours only),
  `server/src/plugins/guest-app/tests/guest-stay-hours-review-fixes.unit.test.js` (4: J-3 notice, one note order, card order keeps one end, one-night stay), `server/src/tests/property-early-late-hours.unit.test.js` (+1: bounds),
  client `ArrivalTimeSheet.lowering-notice.test.jsx` (2).
- Client: `HourPicker.unfold-and-pick.test.jsx` (4), `ArrivalTimeSheet.pickers-and-quote.test.jsx` (8), `ArrivalTimeCard.states.test.jsx` (7, one added),
  `PropertyGeneralTab.early-late-hours.test.jsx` (2); the sheet's bath, surcharge, refusals suites follow the new shapes.
- E2E: not written (the stay app has no E2E harness for a guest session yet); covered by the plugin route tests and the client tests above.
- Manual: mobile and desktop; next stay arriving the departure day (list cut); Airbnb stay; confirmation mail preview.

## 8. Out of scope

- Opening the stay link before J-7 (another session).
- Refunds paid from the app; moving the dates; the full next night offered in the app.

## 9. Open questions

None.

### Resolved while implementing (2026-12-23)

- The refund of a lowered paid hour reuses the existing `lineLowered` refund obligation (ledger-consistent, one refund path): no `guestHoursChange` origin, no new port. A stay whose balance is still unpaid
  credits the card money to it instead (the existing rule 104 of the pricing components).
- The two property selects sit in `client/src/components/property/PropertyGeneralTab.jsx` (where « Arrivée au plus tard » is), not in a `PropertyStayTab`.

### Resolved (2026-12-23, Adrien)

- One card and one page for arrival and departure; prettier lists, free hours included.
- Card closable with a cross until J-2.
- Departure listed from the service opening; later departure up to 13 h, bookable until the eve 20:00.
- Arrival changeable until the SAS; arrival part hidden after the SAS and on the eve of the departure.
- Lowered or cancelled hours refunded until J-2 before the arrival, for both ends; a full night never cancelled.
- Booked hours appear on the app's note like a shop purchase, are set on the fiche and block the other bookings.
- Confirmation mail: one sentence, no link.
