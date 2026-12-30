# Home — « Événements à venir » replaces the departures and arrivals lists

> **Amended 2026-12-19:** the home's tiles are `PlanningLine`s (`DayEventTile` / `StayEventBody`, `planning-two-views.md` rule 15): the detail (beds, options, payment) opens with the line and the fiche opens from its « Ouvrir la fiche » button.

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/dashboard-upcoming-events` |
| **Created** | 2026-12-08 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Mockup** | `docs/specs/2026-12-08-dashboard-upcoming-events.html` |

---

## 1. Context

The home (`client/src/pages/Dashboard.jsx`) shows two lists, « Départs » then « Arrivées »
(specs/planning/dashboard-planning-scroll.md rules 1–5, specs/sas/reception-role-checkin-only.md §6). The nordic bath
booked **outside a stay** (hourly-resources plugin, `resource_bookings`) is absent from the home: the
operator has to open the Planning to know that a guest comes for a bath at 17:00. Since « Bain = logement »
(specs/resources/outside-booking-fiche-page.md), a bath guest has an arrival like a stay guest.

Two lists also force the operator to merge the day in their head: a 10:00 departure, a 14:00 bath, a 16:00
arrival read as three separate places.

## 2. Goal

One list, « Événements à venir », holding what happens to a guest — today's stay departures and arrivals,
and the nordic bath over the next 7 days (outside-stay bookings and stay sessions) — in chronological order.
Each tile says what it is in a header. The moment a stay departure or arrival is shown does **not** change.
A bath outside a stay works like a stay: an arrival and a departure.

## 3. Functional rules

### 3.A Content and order (server)

1. **One list.** `GET /api/planning/today` returns `events`, the home's single list, in place of
   `arrivals` and `departures`. `nextArrival` and `today` are unchanged.
2. _(Amended by `dashboard-events-fiche-and-sas.md` rule 1: a stay's departure is sent once « Arrivé » is ticked.)_ **Stays: same moment as today.** The departures and arrivals in `events` are exactly the ones the two
   lists showed (stays ending / starting on the server's day, specs/planning/dashboard-planning-scroll.md rule 1),
   with the same reservation payload (reception projection included). No stay event from another day.
3. **Baths: 7 days, two kinds.** _(Amended: the « Départ » of an outside booking is sent once its arrival SAS is done.)_ The horizon for baths is today and the 6 following days (Q1).
   - An **outside-stay booking** (`resource_bookings`) gives **two** events, like a stay (Q5): « Arrivée »
     at `startTime` on the booking's date and « Départ » at `endTime` — on the next day when the session runs past
     midnight (`endTime <= startTime`).
   - A **session placed on a stay** (`reservation_resources.sessions`) gives **one** event « Séance » at its
     start (Q2), labelled with the stay's property; it is part of the stay, not a separate guest arrival.
4. **Chronological order.** Events are sorted by date, then hour: a stay departure at `checkOutTime`
   (default 10:00), a stay arrival at `checkInTime` (default 15:00), a bath arrival at `startTime`, a bath
   departure at `endTime`, a stay session at its start. Equal hours: departures, then arrivals, then
   sessions; then property / resource name; then id. The client renders the order it receives and draws a
   day heading (« Demain — mercredi 9 décembre ») when the list spans more than today.
5. **Done events sink to the end of their day** (Q3). A stay departure ticked « Parti », a stay arrival
   ticked « Arrivé », a bath whose arrival / departure SAS is done, a session ticked done: greyed, placed
   after that day's pending events (still above the next day). Order among done events follows rule 4.
6. **A plugin brings its events.** The core never reads `resource_bookings`. A new SDK contributor
   `ctx.dayEvents(source)` lets a live plugin return `[{ key, time, date, kind, item }]` for a date
   window; a failing source contributes nothing and the home still loads (as `resourceHolds`). The
   hourly-resources plugin registers its external bookings there. Plugin off → no bath event.
7. **Reception.** A reception-only user receives the bath event through the reception whitelist
   (`toReceptionPlanningEventList`): no price, no paid status, no phone.

### 3.B The tile list (client)

8. **One section.** « Départs » and « Arrivées » leave the home; « Événements à venir » takes their place
   (same position; « À traiter » sits above it since 2026-12-30).
9. **A header per tile.** Each tile opens with a header band: « Départ » / « Arrivée » / « Séance », the
   place (property, or the resource name « Bain nordique » for an outside booking), and the hour. Below it, the stay tile's body is the current card unchanged
   (ticks Prêt / Arrivé / Parti, client, beds, options, note, payments, caution, lock rules of
   specs/sas/reception-role-checkin-only.md).
10. _(Amended by `dashboard-events-fiche-and-sas.md`: the tile opens the fiche for the administrator, is inert for reception, a SAS button opens the SAS; the body is compact and carries no done badge nor « Hors séjour ».)_ **The bath tiles work like the stay tiles** (Q5). Body: hour range, client, SAS state, and (admin
    only) « Payé » / « À encaisser » with the amount. A tap opens, like a stay tile: admin → the booking's
    fiche (`/passages/:id`); reception → the bath's arrival SAS (arrival tile) or departure SAS (departure
    tile), with the SAS locks of the Planning card (`arrivalSasLock`, `departureSasLock`). A stay session
    tile opens the stay like the stay's tiles (admin → fiche, reception → nothing, as on the Planning).
    _(2026-12-25)_ A booking paid with a gift voucher carries the Planning card's « Bon cadeau » badge, for both roles.
11. **Tiles on every width** (Q4). The day tables go away: a mixed list cannot share columns. From `md` the
    tile is one wide row (identity · details · payments · ticks in columns); below, the client and the ticks share the first line and the rest stacks under them.
12. **Empty day.** No event → one folded line « Événements à venir · Aucun événement aujourd'hui »
    (`FoldedDayList`). The « Prochaine arrivée » block keeps its rule (shown when no arrival today) and
    sits under the list.
13. **Ticks keep working in place.** Ticking a box updates the tile without reloading or reordering the list.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | Responsibility |
|---|---|---|
| controllers | `server/src/domains/calendar/controllers/planningController.js` (`today`) | Build `events` from the stays of the day + the plugin day events, sort them (rule 4). |
| utils | `server/src/domains/reservations/utils/dayEvents.js` (new) | Pure: merge + sort the events (rule 4), unit-tested. |
| plugins/sdk | `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/coreServices.js` | New `ctx.dayEvents(source)` contributor and its safe collector. SDK minor bump. |
| plugins | `server/src/plugins/hourly-resources/dayEvents.js` (new), `server/src/plugins/hourly-resources/index.js` | Declares `ctx.dayEvents`: two events per outside booking (`bookingsModel.listPlanningEvents`) and one per stay session (`planningCardsModel.cardsInRange`) of the window; reception gets the `toReceptionPlanningEvent` whitelist minus `cardState`; plugin 1.30.0 + changelog. The old `ctx.dayArrivals` declaration, ~~`server/src/utils/dayArrivals.js`~~ and ~~`server/src/plugins/hourly-resources/dayArrivals.js`~~ are gone (the SDK entry stays declared, unread). |

### 4.2 Client side (`client/src/`)

| Layer | File | Responsibility |
|---|---|---|
| pages | `client/src/pages/Dashboard.jsx` | Render `events` through `UpcomingEventsList`; tables and the two `FoldedDayList` go; a tick updates its tile in place. |
| components | `client/src/components/DayEventTile.jsx` (new, generic, exported to plugins as `DayEventTile`, SDK 2.65.0) | A tile with a header band (label, place, hour, tone per kind) and a body slot; greyed when done. |
| components | `client/src/components/StayEventBody.jsx` (new) | The body of a stay's departure / arrival tile (the former card body: ticks, client, beds, options, note, payments, caution). Exports `bedsLabel`. |
| components | `client/src/components/UpcomingEventsList.jsx` (new) | The section: title, folded empty line, day headings, list of tiles, `after` slot (under the list, folded or not). |
| plugins | `client/src/plugins/hourly-resources/index.js` + `client/src/plugins/hourly-resources/DashboardBookingTile.jsx` (new) | Slot `dashboard.events` (`{ key: 'bath', Tile }`): the booking's arrival / departure tile and the session tile, with their click per role and the arrival / departure SAS dialogs. ~~`client/src/plugins/hourly-resources/DashboardVisitRow.jsx`~~ and the slot `dashboard.arrivals` are gone. |
| constants | `client/src/constants/planningCopy.js` | « Événements à venir », « Aucun événement aujourd'hui », header labels; the « Départs / Arrivées du jour » strings go. |

### 4.3 API contract

`GET /api/planning/today` →
`{ today, events: [{ key, kind: 'departure'|'arrival'|'session', date, time, done, place, dayLabel?, reservation?, pluginId?, slotKey?, item? }], nextArrival }`.
A stay's event carries its `reservation` (the stay card); a plugin's carries `pluginId`, `slotKey` and its `item`. `kind` is the same for both (it labels the header band and orders the tile),
so the client tells a plugin event by `pluginId`. `dayLabel` (« Aujourd'hui — mardi 8 décembre », « Demain — mercredi 9 décembre », then « jeudi 10 décembre ») is sent on every event as soon as one event is not today (a list of Thursday alone still says Thursday).
`arrivals` / `departures` are removed (single consumer: the home, updated in the same PR).

SDK 2.65.0 — `ctx.dayEvents(({ from, to, reception }) => [{ key, date, time, kind, done, place, slotKey?, item }])`; the plugin's source also receives `reception` (rule 7), and the core collector drops an entry with no `key`, a `kind` outside departure / arrival / session or a `date` that is not `YYYY-MM-DD`.

## 5. Data model

None.

## 6. UI / UX

See the mockup. Mobile: one column of tiles, header band on top, ticks ≥44 px. Desktop: per Q4.

## 7. Test plan

### Server unit tests
- [x] `server/src/tests/dashboard-upcoming-events.unit.test.js` (14): ordering by date / hour (rule 4), ties (kind, place, key), done sinks within its day (rule 5), day labels as soon as one event is not today,
  the collector (live plugins, invalid entries, failing source, plugin off, one source per plugin — rule 6), the controller (one list, stays of today only, done stays, window = today + 6 days — rules 1-3).
- [x] `server/src/plugins/hourly-resources/tests/dashboard-upcoming-events.day-events.unit.test.js` (9): two events per booking (rule 3; the departure only once the arrival SAS is done since `dashboard-events-fiche-and-sas.md`), a past-midnight departure on the next day, the window bound, arrival / departure done (rule 5), absent excluded,
  one « Séance » per stay session, reception projection and lock clock (rule 7), plugin off.
- [x] `tests/planning-today.unit.test.js` (8, updated) — the `events` payload; `tests/plugin-core-hardening-floor` and `plugin-client-sdk-floor` list `ctx.dayEvents` / `DayEventTile` at SDK 2.65.0.

### Client tests
- [x] `pages/__tests__/Dashboard.upcoming-events.test.jsx` (14): one section, header band, no table, server order, day headings, done greyed, empty line, next arrival under the list, ticks in place, taps per role, locked tick.
- [x] `pages/__tests__/Dashboard.upcoming-events.bath.test.jsx` (9): the bath tiles through the slot (arrival, departure, session), admin / reception taps and locks, plugin off.
- [x] `plugins/hourly-resources/__tests__/DashboardBookingTile.close-sas.test.jsx` (2): closing a SAS from a tile leaves it closed.
- [x] The other `Dashboard.*.test.jsx` suites read the `events` payload through `dashboardFixtures.js`; `Dashboard.day-lists-width` and `Dashboard.visit-arrivals` are gone with the tables and the `dashboard.arrivals` slot.
- [x] E2E: `dashboard/next-arrival.spec.js`, `mobile/xs-viewport.spec.js`, `removal/coreContract.js` follow the new payload.

### Manual UI verification
- 390 / 900 / 1280 px, admin and reception, a day with departure + bath + arrival, an empty day.

### Interpretations made at implementation

- A reception account's **departure** tile of an outside booking opens its departure SAS only once the booking is arrived (as the Planning card's launcher does); before that it is inert.
- A stay's departure with no `checkOutTime` sits at the default 10:00 and an arrival with none at 15:00 (rule 4), where the former lists put the unset ones last.
- `dayArrivals` (SDK 2.53.0) stays declared in the SDK so older packages load, but nothing reads it any more.

## 8. Out of scope

- Other plugins' events (laundry, breakfast) — the contributor allows them later.
- The Planning page.

## 9. Open questions

None open. Resolved 2026-12-08 (Adrien, mockup + chat):
- **Q1** Bath horizon → the next 7 days (stays keep today).
- **Q2** Stay sessions → yes, one tile per session.
- **Q3** Done events → greyed, sunk to the end of **their day** (not the end of the 7 days).
- **Q4** Desktop → one column of wide tiles.
- **Q5** Bath tile → same behaviour as a stay: an arrival tile and a departure tile; tap = fiche (admin) / SAS (reception). _(Superseded by `dashboard-events-fiche-and-sas.md` Q4: reception's tile is inert, a button opens the SAS.)_
