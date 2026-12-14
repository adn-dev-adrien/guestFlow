# Home events — the tile opens the fiche, a button opens the SAS, a departure waits for the arrival

| Field | Value |
|---|---|
| **Status** | Implemented (2026-12-09) |
| **Branch** | `feature/home-events-open-fiche` |
| **Created** | 2026-12-09 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Mockup** | `docs/specs/2026-12-09-dashboard-events-fiche-and-sas.html` |
| **Amends** | `specs/planning/dashboard-upcoming-events.md` rules 9-10 (rule numbers there are kept; this spec numbers its own rules) |

---

## 1. Context

Release 4.23.0 shipped the home's « Événements à venir » list (specs/planning/dashboard-upcoming-events.md, #1263).
After a day of use, three frictions:

1. **The bath tiles are too tall.** `DashboardBookingTile` stacks three lines under the header band (client + payment,
   « 17:00–19:00 · 2 pers. · Hors séjour », then a « Arrivé » / « Parti » badge), where a stay tile lays its body on
   one row from `md`. Next to the stays, a bath reads heavier than a whole stay. The done badge repeats what the greyed
   tile already says.
2. **The tile and the SAS are the same door.** Rule 10 of the upcoming-events spec makes a tap do the role's thing:
   the administrator opens the fiche, a reception account opens the SAS (the bath's dialog over the home, the stay's on
   the Planning through `/planning?sas=…`). There is no SAS button on a home tile. The Planning card has had the
   other model since 2026-06-18 (specs/sas/arrival-departure-sas.md rule 1): **the card opens the fiche, one large
   button opens the SAS** (`ChecklistIcon`, a green ✓ once done, still re-openable). On the home a reception account
   opens a SAS by brushing a tile while scrolling, and the administrator has to go to the Planning to run one.
3. **A departure shows before anyone has arrived.** An outside bath booking gives its « Départ » tile from the start
   (rule 3), so a 17:00–19:00 bath shows two tiles all afternoon, and over 7 days every bath shows twice. A stay
   departure is shown whether or not the stay's arrival was ever recorded.

What « arrival done » means today:
- **Stay** — `reservations.checkInDone` (« Arrivé »), set by the arrival SAS commit (specs/sas/arrival-departure-sas.md
  rule 22, together with `arrivalSasDoneAt`) or ticked by hand on the home / Planning. A platform stay, or any stay
  when the SAS plugin is off, can only be « Arrivé » by the tick.
- **Bath outside a stay** — `resource_bookings.arrivedAt`, set by the booking's arrival SAS
  (specs/sas/outside-booking-sas.md); exposed as `item.arrivalSasDone`. There is no tick.

The administrator fiche of a bath is `/passages/:bookingId` (admin-only route); a reception account has no fiche,
neither for a stay nor for a bath (specs/sas/reception-role-checkin-only.md).

## 2. Goal

On the home, every arrival / departure tile works like the Planning card: touching the tile opens what it is about,
a separate button runs its SAS. A departure appears once its arrival is done. A bath tile is as compact as a stay tile.

## 3. Functional rules

### 3.A Departures wait for the arrival (server)

1. **A departure event is sent only once its arrival is done.** `GET /api/planning/today` leaves a departure out of
   `events` while its arrival is not done. The client never filters.
   - **Stay**: arrival done = `checkInDone = 1` (« Arrivé », by the arrival SAS or by the tick) _(Q1)_. A stay
     departing today whose arrival was never recorded is not shown _(Q2)_.
   - **Bath outside a stay**: arrival done = the booking's `arrivedAt` is set (its arrival SAS). A session running past
     midnight keeps its departure on the next day, shown when the arrival of the day before is done.
   - A **session on a stay** (« Séance ») is a single event: untouched.
2. **The departure appears without a reload by hand.** Finishing a bath's arrival SAS from the home reloads the day
   (as today, `onChanged`), so its departure tile appears right away. Ticking a stay's « Arrivé » by hand on the home
   updates its tile in place without reloading (upcoming-events rule 13): a stay arriving and leaving the same day
   shows its departure at the next load (edge case accepted on review, 2026-12-09).
   The « Prochaine arrivée » block and the
   done-sink order (upcoming-events rules 4-5) are unchanged.

### 3.B The tile opens the fiche, a button opens the SAS (client, payload from the server)

3. **Tile = fiche.** The administrator's tap on a stay tile opens the stay's fiche (`/reservations/:id`, unchanged);
   on a bath arrival / departure tile it opens the booking's fiche (`/passages/:id`, unchanged); on a « Séance » tile
   the stay's fiche (unchanged).
4. **Button = SAS.** Every arrival and departure tile — stay and bath — carries one SAS button, the Planning card's:
   `ChecklistIcon`, a green `CheckCircleIcon` once that SAS is done (still clickable to review it), tooltip and
   `aria-label` « Accueil » / « Revoir l'accueil » (arrival) and « Départ » / « Revoir le départ » (departure), 44 × 44
   minimum. A click on it never reaches the tile. A « Séance » tile has no button.
5. **The server says whether there is a button.** Each arrival / departure event carries
   `sas: { side: 'arrival'|'departure', done: boolean, lock: string|null }`, or no `sas` when no SAS applies (SAS
   plugin off for a stay, a session). `lock` is the reception lock the Planning already computes (`arrivalSasLock` /
   `departureSasLock`, specs/sas/reception-sas-today-only.md); `null` for an administrator. A locked button is
   disabled and keeps its reason as tooltip (`sasLockTooltip`).
6. **The SAS opens over the home** _(Q5)_. A stay's SAS opens through the existing `sas.dialog` slot (as
   `ReservationsUpcomingPage` does), a bath's through `ResourceArrivalDialog` / `ResourceDepartureDialog` (as today).
   Closing it leaves the home where it was; finishing it reloads the day (rule 2).
7. **Reception: the tile itself is inert** _(Q4)_. A reception account has no fiche: its only door is the SAS button.
   The tile gets no `role="button"`, no pointer cursor. Ticks keep working as today (specs/sas/reception-role-checkin-only.md
   locks). This replaces the « tap = SAS » of upcoming-events rule 10 and of `Dashboard.jsx` `openStay`.

### 3.C A compact bath tile (client)

8. **Same rhythm as a stay tile.** The bath tile's body follows `StayEventBody`'s layout: from `md`, one row —
   client · « 17:00–19:00 · 2 pers. » · payment badge (administrator) · SAS button; below `md`, client and SAS button
   on the first line, the detail line under it. Body padding is the stay tile's.
9. **Nothing said twice.** The « Arrivé » / « Parti » / « Fait » badge goes (the greyed tile and the green ✓ say it);
   « Hors séjour » goes from the detail line (the header band already names « Bain nordique », a stay session says
   « Séance » and its property). The hour range stays: the band gives one hour, the range gives the duration.

**Edge cases:**
- Stay departing today, arrival never recorded (platform stay never ticked, SAS skipped) → no departure tile (Q2).
  It still shows on the Planning.
- Unticking « Arrivé » on a stay later on → its departure disappears at the next load of the home.
- A bath marked absent (`noShowAt`) → no tile at all, as today.
- Departure SAS of a bath for a reception account: the former « inert before arrival » interpretation of the
  upcoming-events spec becomes moot (no departure tile before the arrival).
- SAS plugin off → no button on stay tiles; tiles still open the fiche (administrator) or stay inert (reception).
- Hourly-resources plugin off → no bath tile, as today.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | Responsibility |
|---|---|---|
| controllers | `server/src/domains/calendar/controllers/planningController.js` (`today`) | Drop stay departures whose `checkInDone` is not set (rule 1); add `sas` to each stay event when the SAS plugin is live, from `arrivalSasDoneAt` / `departureSasDoneAt` and the reception lock already in the reception projection (rule 5). |
| utils | `server/src/domains/reservations/utils/dayEvents.js` | Pure helpers extended: `staySasOf(reservation, side, { sasLive })` (the reception lock comes from the reception view already computed) → the `sas` field, and the departure filter, unit-tested. |
| plugins | `server/src/plugins/hourly-resources/dayEvents.js` | Emit a booking's departure only when `arrivedAt` is set (rule 1); add `sas` from `arrivalSasDone` / `departureSasDone` and the locks (rule 5). Plugin minor bump + changelog. |
| plugins/sdk | `server/src/plugins/sdk/coreServices.js` (`dayEvents` collector) | Accept and pass through an optional `sas` object on a plugin day event (validated shape: `side` ∈ arrival / departure, `done` boolean, `lock` string or null). SDK 2.68.0 (the collector lives in `server/src/plugins/sdk/coreServices.js`, not `server/src/plugins/sdk/createContext.js`; the shape check is `validSas` in `server/src/domains/reservations/utils/dayEvents.js`). Plugin `hourly-resources` 1.32.0. |

No new route, no model change.

### 4.2 Client side (`client/src/`)

| Layer | File | Responsibility |
|---|---|---|
| components | `client/src/components/DayEventTile.jsx` | New optional prop `action` (ReactNode), drawn at the end of the body row, outside the tile's click (`data-no-open`). Generic: any tile may carry one action. |
| components | `client/src/components/SasLaunchButton.jsx` (new, generic) | The Planning card's SAS button extracted: icon per `done`, French tooltip per side, disabled with the lock reason; `compact` = 44 px for a tile body. Reused by `ReservationCard`, `DepartureMiniRow`, the home tiles (exported to plugins through the SDK, 2.68.0). `PlanningResourceCard` keeps its own button (it draws an exit icon for a bath departure and keeps a guarded click), left untouched. |
| pages | `client/src/pages/Dashboard.jsx` | Render the SAS button from `event.sas` (rule 4); open a stay's SAS through `<Slot name="sas.dialog">` over the home (rule 6); reception: no `onClick` on the tile (rule 7). `openStay` goes. |
| plugins | `client/src/plugins/hourly-resources/DashboardBookingTile.jsx` | Tile tap = `/passages/:id` for the administrator, inert for reception; SAS button from `event.sas` opens the arrival / departure dialog; compact body (rules 8-9). |
| constants | — | `client/src/constants/planningCopy.js` unchanged: the labels live in `SasLaunchButton` and the lock wording stays in `client/src/constants/receptionSasLock.js`. |

### 4.3 API contract

`GET /api/planning/today` → unchanged shape, with:
- departures present only once their arrival is done (rule 1);
- each `arrival` / `departure` event may carry `sas: { side, done, lock }` (rule 5); absent on sessions and when no
  SAS applies.

SDK — `ctx.dayEvents` entries may carry the same optional `sas` object; an invalid `sas` is dropped (the event stays).

## 5. Data model

None. Reads `reservations.checkInDone`, `arrivalSasDoneAt`, `departureSasDoneAt` and `resource_bookings.arrivedAt`,
which already exist.

## 6. UI / UX

See the mockup. Phone (≤ 600): one column; a tile is header band + one body line (client, ticks or nothing, SAS button)
+ an optional detail line; the SAS button is the last thing on the first body line, 44 × 44. From `md`: the body is one
row, SAS button at the far right after the ticks. Tile hover / focus only when it opens something (administrator).

## 7. Test plan

### Server unit tests
- [x] `server/src/tests/dashboard-events-fiche-and-sas.unit.test.js` (8) — stay departure hidden without `checkInDone`,
  shown with it (by SAS or tick); `sas` per side, done, reception lock, absent when the SAS plugin is off; plugin
  `sas` passes the collector, an invalid one is dropped.
- [x] `server/src/plugins/hourly-resources/tests/dashboard-events-fiche-and-sas.day-events.unit.test.js` (5) — booking
  departure only once arrived, past-midnight departure of yesterday's arrived booking, `sas` field per role.

### Client tests
- [x] `client/src/pages/__tests__/Dashboard.fiche-and-sas.test.jsx` (8) — tile → fiche (admin), SAS button → dialog
  over the home (no navigation), button click does not open the fiche, reception tile inert, locked button disabled
  with its reason, no button without `sas`.
- [x] `client/src/plugins/hourly-resources/__tests__/DashboardBookingTile.fiche-and-sas.test.jsx` (7) — rule 2 (finishing the SAS reads the day again), compact body
  (no done badge, no « Hors séjour »), tap → `/passages/:id`, button → arrival / departure dialog.
- [x] `client/src/components/__tests__/SasLaunchButton.test.jsx` (9) — icon / tooltip per side and done, lock.
- [x] Existing `Dashboard.test.jsx`, `Dashboard.upcoming-events*.test.jsx`, `DashboardBookingTile.close-sas.test.jsx`, `planning-today`, `dashboard-upcoming-events` and the bath day-events suites updated where they asserted « tap = SAS » for reception.

### E2E
- [x] `e2e/specs/dashboard/events-fiche-and-sas.spec.js` (2): administrator (departure hidden until « Arrivé », tile → fiche, button → dialog over the home) and reception (tile inert, button → dialog).

### Manual UI verification
- 390 / 900 / 1280 px, administrator and reception: a day with a stay departure (arrival ticked and not ticked),
  a stay arrival, a bath before and after its arrival SAS.

## 8. Out of scope

- A fiche for the reception role.
- The Planning page and its cards (only the SAS button is extracted, same look).
- Stay sessions (« Séance »): unchanged, no SAS.
- Other plugins' events.

## 9. Open questions

None. Resolved on 2026-12-09 by the operator, every one on the recommended option:
- **Q1** « Arrival done » for a stay = « Arrivé » ticked, by the SAS or by hand.
- **Q2** A stay departing today whose arrival was never recorded: hidden.
- **Q3** SAS button on stay tiles too: yes, every arrival and departure tile.
- **Q4** Reception touches a tile: nothing; only the button opens the SAS.
- **Q5** A stay's SAS opens over the home (`sas.dialog` slot).

