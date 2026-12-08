# Home — « Événements à venir » replaces the departures and arrivals lists

| Field | Value |
|---|---|
| **Status** | Approved |
| **Branch** | `feature/dashboard-upcoming-events` |
| **Created** | 2026-12-08 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Mockup** | `specs/planning/dashboard-upcoming-events-maquette.html` |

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
2. **Stays: same moment as today.** The departures and arrivals in `events` are exactly the ones the two
   lists showed (stays ending / starting on the server's day, specs/planning/dashboard-planning-scroll.md rule 1),
   with the same reservation payload (reception projection included). No stay event from another day.
3. **Baths: 7 days, two kinds.** The horizon for baths is today and the 6 following days (Q1).
   - An **outside-stay booking** (`resource_bookings`) gives **two** events, like a stay (Q5): « Arrivée »
     at `startTime` and « Départ » at `endTime`, both on the booking's date.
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
   (same position, above « À traiter »).
9. **A header per tile.** Each tile opens with a header band: « Départ » / « Arrivée » / « Séance », the
   place (property, or the resource name « Bain nordique » for an outside booking), and the hour. Below it, the stay tile's body is the current card unchanged
   (ticks Prêt / Arrivé / Parti, client, beds, options, note, payments, caution, lock rules of
   specs/sas/reception-role-checkin-only.md).
10. **The bath tiles work like the stay tiles** (Q5). Body: hour range, client, SAS state, and (admin
    only) « Payé » / « À encaisser » with the amount. A tap opens, like a stay tile: admin → the booking's
    fiche (`/passages/:id`); reception → the bath's arrival SAS (arrival tile) or departure SAS (departure
    tile), with the SAS locks of the Planning card (`arrivalSasLock`, `departureSasLock`). A stay session
    tile opens the stay like the stay's tiles (admin → fiche, reception → nothing, as on the Planning).
11. **Tiles on every width** (Q4). The day tables go away: a mixed list cannot share columns. From `md` the
    tile is one wide row (identity · details · payments · ticks in columns); below, the body stacks.
12. **Empty day.** No event → one folded line « Événements à venir · Aucun événement aujourd'hui »
    (`FoldedDayList`). The « Prochaine arrivée » block keeps its rule (shown when no arrival today) and
    sits under the list.
13. **Ticks keep working in place.** Ticking a box updates the tile without reloading or reordering the list.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | Responsibility |
|---|---|---|
| controllers | `planningController.js` (`today`) | Build `events` from the stays of the day + the plugin day events, sort them (rule 4). |
| utils | `utils/dayEvents.js` (new) | Pure: merge + sort the events (rule 4), unit-tested. |
| plugins/sdk | `createContext.js`, `coreServices.js` | New `ctx.dayEvents(source)` contributor and its safe collector. SDK minor bump. |
| plugins | `hourly-resources/index.js`, `bookingsModel.js`, `planningCardsModel.js` | Register the outside bookings (arrival + departure) and the stay sessions of the window as day events; bump plugin version + changelog. |

### 4.2 Client side (`client/src/`)

| Layer | File | Responsibility |
|---|---|---|
| pages | `Dashboard.jsx` | Render `events` through `UpcomingEventsList`; tables and the two `FoldedDayList` go. |
| components | `DayEventTile.jsx` (new, generic) | A tile with a header band (label, hour, tone) and a body slot. |
| components | `UpcomingEventsList.jsx` (new) | The section: title, folded empty line, list of tiles, `after` slot. |
| plugins | `hourly-resources/index.js` + `DashboardBookingTile.jsx` (new) | Slot `dashboard.events`: the bath tile body. |
| constants | `planningCopy.js` | « Événements à venir », « Aucun événement aujourd'hui », header labels. |

### 4.3 API contract

`GET /api/planning/today` →
`{ today, events: [{ key, kind: 'departure'|'arrival'|'plugin', time, pluginId?, slotKey?, reservation?, item? }], nextArrival }`.
`arrivals` / `departures` are removed (single consumer: the home, updated in the same PR).

## 5. Data model

None.

## 6. UI / UX

See the mockup. Mobile: one column of tiles, header band on top, ticks ≥44 px. Desktop: per Q4.

## 7. Test plan

### Server unit tests
- `server/src/tests/dashboard-upcoming-events.unit.test.js`: ordering (rule 4, ties), stay moment
  unchanged (rule 2), plugin source failing (rule 6), reception projection (rule 7).

### Client tests
- `Dashboard.upcoming-events.test.jsx`: one section, headers, empty line, next arrival block.

### Manual UI verification
- 390 / 900 / 1280 px, admin and reception, a day with departure + bath + arrival, an empty day.

## 8. Out of scope

- Other plugins' events (laundry, breakfast) — the contributor allows them later.
- The Planning page.

## 9. Open questions

None open. Resolved 2026-12-08 (Adrien, mockup + chat):
- **Q1** Bath horizon → the next 7 days (stays keep today).
- **Q2** Stay sessions → yes, one tile per session.
- **Q3** Done events → greyed, sunk to the end of **their day** (not the end of the 7 days).
- **Q4** Desktop → one column of wide tiles.
- **Q5** Bath tile → same behaviour as a stay: an arrival tile and a departure tile; tap = fiche (admin) / SAS (reception).
