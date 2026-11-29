# Resource hourly scheduling + time-banded pricing (bain nordique)

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/resource-hourly-scheduling` |
| **Created** | 2026-06-17 |
| **Author** | Adrien |
| **Related** | `specs/options/option-planning-card.md` (the option mechanism this mirrors), resources system |

---

## 1. Context

Options can be scheduled per-day from the reservation fiche and shown as Planning cards
(`specs/options/option-planning-card.md`). **Resources** (e.g. « Bain nordique ») cannot: a resource on a
reservation is just a quantity (hours), with a flat per-hour price and an optional per-property free
first hour (`property_resource_prices.freeMinutes`, rendered « 1ère heure offerte pour {logement} »).

Adrien wants, for the bain nordique:
1. **Schedule the sessions directly from the fiche** (start/end times), like options define their hours.
2. **Time-banded pricing**: 30 €/h between 12 h–20 h, +20 €/h between 20 h–22 h (i.e. 50 €/h in the
   evening). The operator enters a **start and end time**; the price is derived from the grid.
3. **30-min booking granularity, but the first hour is always whole** (min 1 h, then 30-min steps).
4. **First hour offered for the gîte** — reuse the existing per-property `freeMinutes` (= 60).

## 2. Goal

A resource can be flagged as **hourly-scheduled**. On such a resource, the fiche lets the operator add
**several free sessions** (date + start + end) within the stay; the server prices each session from a
**configurable time-banded grid** (day rate + evening rate after a switch time), applies the per-property
free first hour **once**, and the sessions appear as **Planning cards** (one per session), exactly like
option cards. The same grid (with a separate, configurable **external** rate pair) prices the existing
**standalone bookings** for people **without a logement reservation** (« extérieurs »). Every value —
guest + external rates, evening switch, opening hours, slot, min duration — is editable on the resource.

## 3. Functional rules

### 3.1 Resource configuration (catalog)
1. A resource gains an **« Horaires & tarif horaire »** mode (`showsPlanningCard = 1`, only meaningful
   with `priceType = 'per_hour'` / `isComplex`). It reuses the existing `openTime`/`closeTime` (booking
   window, e.g. 12:00–22:00), `slotDuration` (30 min), and `minimumUsageMinutes` (60 = the mandatory
   first whole hour).
2. **Time-banded grid — every value editable on the resource (Réglages).** Two bands, all parameters
   configurable in the resource editor:
   - **Tarif horaire jour (invité)** = the existing `resources.price` (e.g. `30`).
   - **Heure de bascule soir** = `hourlyEveningStart` (HH:MM, e.g. `20:00`) — **shared** by the guest and
     external grids.
   - **Tarif horaire soir (invité)** = `hourlyEveningRate` (absolute €/h, e.g. `50`).
   Before `hourlyEveningStart`: day rate; from `hourlyEveningStart` to `closeTime`: evening rate. An empty
   `hourlyEveningStart` (or `hourlyEveningRate ≤ 0`) = the day rate applies all day (flat). Nothing is
   hard-coded — the bain nordique values are just the operator's configuration.
3. **External tariff (no logement reservation).** Two more fields — `hourlyExternalDayRate` and
   `hourlyExternalEveningRate` (absolute €/h) — give a **separate price grid for « extérieurs »**: people
   who book the resource **without** an accommodation reservation. The **same `hourlyEveningStart`**
   switch applies. When an external rate is empty/`0`, it **falls back** to the matching guest rate (so a
   resource with no external grid behaves as today). This grid is used by the standalone booking flow
   (§3.5).
4. **Opening hours — already exist, reused.** The resource's `openTime`/`closeTime` (booking window, e.g.
   12:00–22:00) and `openDays` (days of week) are already editable in the complex-resource block and are
   already enforced by the standalone planning. They are the single source of the booking window; no new
   field is needed.
5. **First hour offered** — unchanged mechanism: `property_resource_prices.freeMinutes` (per logement).
   `60` ⇒ the first 60 min of the booking are free.

### 3.2 Sessions on the fiche (guest, with logement reservation)
6. When an hourly-scheduled resource is enabled on a reservation, the fiche shows a **session list**
   (instead of a plain quantity field): each row = **date** (a day within the stay), **heure de début**,
   **heure de fin**, plus **« + Ajouter une séance »** / remove. Several sessions are allowed.
7. **Validation per session** (UX hint client-side, authoritative server-side):
   - `openTime ≤ début < fin ≤ closeTime`.
   - `fin − début ≥ minimumUsageMinutes` (≥ 1 h).
   - both times aligned to `slotDuration` (30 min).
   - A session failing validation is dropped server-side (not billed) and flagged in the fiche — except a session the stay already holds, which is kept (rule 19), and a NEW one, which is refused (rule 19).
8. **Billed quantity** is the sum of the sessions' durations in hours, minus the free first hour; it
   updates live as the operator edits sessions (re-priced on every change, like options).

### 3.3 Pricing (server-authoritative — money lives on the server)
9. **Per-session price** = sum over each 30-min slice `[t, t+30)` of: `dayRate/2` if `t <
   hourlyEveningStart`, else `eveningRate/2`, using the **guest** grid (e.g. day 30 / evening 50,
   19:00–21:00 = 2×15 + 2×25 = 80 €).
10. **Free first hour** applies **once per reservation-resource**, to the **earliest** session
    (by date then start time): the first `freeMinutes` of that session are deducted at their own slice
    rates (e.g. earliest session starting 19:00, freeMinutes 60 ⇒ 19:00–20:00 = 30 € deducted).
11. **Total** = `Σ session prices − free value`, rounded to 2 decimals, never < 0.
12. The stored `reservation_resources` line stays consistent with the existing model:
    `billedUnits` = billed hours (total minutes − free minutes, in hours), `unitPrice` = effective
    average (`round2(total / billedUnits)`, `0` when no billed time), `totalPrice` = the grid total.
    `offered = 1` zeroes the line (whole booking offered) as today; `inComplement` unchanged.

### 3.4 Planning cards
13. Each guest session produces **one Planning card** on its `date`, mirroring option cards
    (`OptionDayCard`): the card shows the resource name, the **time range** (`20:00–21:30`), the property,
    the client, and a **« fait » toggle** persisted on the session (orthogonal to billing, like options).

### 3.5 Standalone bookings (externals — no logement reservation)
14. The existing standalone booking flow (`resource_bookings` via `ResourceBookingDialog` /
    `ResourcePlanningPage`) is **re-priced through the same time-banded grid** for hourly-scheduled
    resources, instead of the current flat `unitPrice × hours`.
15. **Rate selection:** a standalone booking with **no `reservationId`** (a `clientName`/`clientId`
    external) is priced with the **external** grid (`hourlyExternalDayRate` / `hourlyExternalEveningRate`,
    falling back to the guest rate when empty); a booking **tied to a reservation** keeps the **guest**
    grid. The per-property `freeMinutes` deduction (first hour) and the window/granularity rules are
    unchanged. A non-hourly-scheduled resource keeps its current flat pricing (regression-safe).

### 3.6 Follow-up 2026-06-18 — end-to-end polish
16. **Uniform fiche card.** The resource card lays out exactly like the option card: the
    `[Qté | spacer] + [« Compl. » + Total]` row first, then (for an hourly resource) the session editor
    below — so the « Compl. » toggle (force-to-complement) and the amount sit in the same place as for
    options. The toggle already routes the line to the complément (incl. the hourly line).
17. **End-time UX.** Picking a **début** auto-sets the **fin** to début + the first whole hour (1 h). The
    fin dropdown **greys out** every option before début + 1 h (and starts that can't fit 1 h before the
    close are greyed too); it opens centred on the current value.
18. **Calendrier → Ressources shows reservation sessions.** The `ResourcePlanningPage` week grid now
    renders the reservation-attached sessions of the selected resource (read-only, teal, a « Réservation »
    legend entry) alongside the standalone bookings — reusing the `GET /planning/resource-cards` endpoint
    (filtered to the resource). Clicking a session opens the reservation fiche. The main Planning already
    shows one card per session (teal `OptionDayCard`, hot-tub icon, §3.4).
19. **A stored session survives the resource's reconfiguration (loop r5 bath-slots-9, 2026-11-29).** The opening hours, grid and minimum of rule 7 judge what is *placed*, not what was booked.
    - A session the stay already holds (same `date|start|end` as a stored one of that resource) is kept by every fiche save, whatever today's settings say, ticks («préparé», «Démarrer») included. Its hours stay billed as held (see « Kept hours are billed hours » below) and it still holds its slot, its planning card and its ignition task. The engine is handed the stored sessions (`storedSessions` on the posted line) and the contributor keeps them in the line's `sessions`.
    - A NEW session the quote does not keep (outside the hours, off the grid, under the minimum) is refused `400 SESSION_OUT_OF_HOURS` « Séance hors des horaires du bain. » on create and update, never dropped with a 200. A resource without a live pricing plugin carries its sessions as they are and refuses nothing.
    - The replay of the stored stay (`reservationEngineInput`, used by the keep-pricing check, the instalment sync, the trop-perçu check, the data checks) hands the engine the same `storedSessions` as the save, so both quotes agree: a save that changes nothing (notes only) is recognised as such and rewrites no line and no money, and removing the only stored session today's settings reject really removes it (200, session gone).
    - Kept hours are billed hours (loop r5 round 5, 2026-11-29): the hours a kept session holds count in the line's quantity — a floor on a sold line (`max(declared, placed + kept)`), priced on an unsold line together with the placed ones (ranks and free minutes taken once, first-hour rate on the first paid hour, band and week/weekend grid as for a valid session; only the opening, grid and minimum checks are lifted for the kept session) (and a floor on the quantity of the no-valid-session fallback) — so adding a valid session next to a stored one the hours reject always adds its hours (stored 10:00 + new 17:00 on a 11:00–22:00 bath at 40 EUR/h = 2 h / 80 EUR). 
    - The fiche preview (`/quote`) hands the engine the stored sessions too, so the total it announces is the total the save bills. It still does not refuse a new session outside the hours (the operator sees that 400 at save time).
    - Lengthening a stored session on the same start (10:00–11:00 → 10:00–12:00 on a bath opening at 11:00) is allowed, like resource-ignition-task rule 9: only the added part must lie in today's hours and on the grid; a lengthening whose added part is out of hours is refused `400 SESSION_OUT_OF_HOURS` (it would put the session further out of hours). Shortening a stored session on the same start (10:00–12:00 → 10:00–11:00) adds no out-of-hours part and is kept as asked. An off-grid stored session (10:15–11:15) may be lengthened by whole grid steps (→ 10:15–12:15): only the added part is judged on the grid. Ticks stay with the session.
    - The fiche shows a stored session outside today's hours with its stored start (and end) and the hint, when its start OR its end is outside today's hours, « hors des horaires actuels », never a blank « Début » (rule 7's « flagged in the fiche »).
    - Moving or removing a stored session stays the operator's gesture, judged by resource-ignition-task rule 9. Tests: `hourly-kept-session-billed.unit.test.js` (kept hours billed, preview = save, lengthening, shortening), `ResourceSessionsPicker.out-of-hours.test.jsx`, and `hourly-kept-session-rates.unit.test.js` (kept hours at first-hour vs following-hours rates, shortening, off-grid lengthening), and `hourly-stored-session-survives-reconfig.unit.test.js` (contributor, helpers, and the real save: notes-only keeps pricing, sole-session removal, re-pricing and party-change keep ticks, new 23:00 refused).

## 4. Architecture

> **Fat backend, thin frontend.** The grid, the free-hour deduction, the validation, and the billed
> total are computed and persisted on the server. The fiche only renders the session editor and the live
> preview; the Planning only renders the cards from the server payload.

### 4.1 Server (`server/src/`)
| Layer | File | Responsibility |
|---|---|---|
| `database.js` | `database.js` | Idempotent migrations: `resources.showsPlanningCard INTEGER DEFAULT 0`, `resources.hourlyEveningStart TEXT`, `resources.hourlyEveningRate REAL DEFAULT 0`, `resources.hourlyExternalDayRate REAL DEFAULT 0`, `resources.hourlyExternalEveningRate REAL DEFAULT 0`; `reservation_resources.sessions TEXT` (JSON `[{date,start,end,done}]`). |
| `schema.sql` | `schema.sql` | Same columns in the baseline. |
| `utils/` | `resourceHourlyPricing.js` (new) | Pure functions: `priceRange(start, end, {dayRate, eveningRate, eveningStart, slotMinutes})`, `priceSessions(sessions, cfg, freeMinutes)` → `{ totalPrice, billedHours, unitPrice }`. Rate pair passed in, so the same code prices guest **and** external bookings. Unit-tested. |
| `utils/` | `pricing.js` | Resource line computation branches to `resourceHourlyPricing` (guest grid) when the resource is hourly-scheduled + has sessions; else unchanged. |
| `models/` | `resourcesModel.js` | Persist/read the 5 new resource columns; `findById`/`list` expose them. |
| `models/` | `reservationsModel.js` (resource save) | Persist `reservation_resources.sessions` (validate + drop invalid); read it back on the fiche payload. |
| `models/` | `resourceBookingsModel.js` | `computeBookingTotalPrice` uses `resourceHourlyPricing` for hourly-scheduled resources, picking the **external** grid when the booking has no `reservationId`, else the guest grid (§3.5). Non-hourly resources unchanged. |
| `models/` | `planningResourceCardsModel.js` (new) | `cardsInRange({from,to})` from `reservation_resources.sessions` + `setSessionDone(...)` — mirror of `planningOptionCardsModel.js`. |
| `controllers/`+`routes/` | `planning.js` | `GET /api/planning/resource-cards`, `POST /api/planning/resource-cards/done`. |
| `controllers/` | `resourcesController.js` | Accept + validate the 5 new fields. |

### 4.2 Client (`client/src/`)
| Layer | File | Responsibility |
|---|---|---|
| `utils/` | `resourceSessions.js` (new) | Session list helpers: add/remove/edit, slot-aligned time options, client-side validation + live total preview (calls a shared pure pricer mirroring the server, for preview only — server stays authoritative). |
| `components/reservation/` | `ExtrasSection.js` | For an hourly-scheduled resource: render the session editor (date + début + fin + add/remove) + the billed-quantity caption, replacing the plain qty field. |
| `pages/` | `ReservationPage.js` | Hold `selectedResources[].sessions`; send them on save; re-price on change. |
| `pages/` | `ResourcesPage.js` | Add the « Horaires & tarif horaire » fields to the complex-resource editor: guest day/evening rate, evening switch time, **external** day/evening rate. |
| `components/` | `ResourceBookingDialog.js` | Live price preview uses the banded external (or guest) pricer for hourly-scheduled resources, matching the server. |
| `components/` | `OptionDayCard.js` | Reuse for resource cards (`theme='resource'`); accept a time **range** label. |
| `pages/` | `PlanningPage.js` | Fetch + render resource cards alongside option cards. |
| `api.js` | `api.js` | `getPlanningResourceCards`, `setResourceCardDone`. |

### 4.3 API contract
| Method | Endpoint | Notes |
|---|---|---|
| GET | `/api/planning/resource-cards?from&to` | `{ 'YYYY-MM-DD': { items: [{ reservationId, resourceId, name, clientName, propertyName, date, start, end, done }] } }`. |
| POST | `/api/planning/resource-cards/done` | `{ reservationId, resourceId, lineId?, date, start, done }` → toggles one session's done flag. `lineId` (pricing-components rule 85) names the stored line when the stay holds several lines of one resource; without it, the first line that holds the session. |
| PUT | `/api/resources/:id` | gains `showsPlanningCard`, `hourlyEveningStart`, `hourlyEveningRate`. |
| (reservation save) | existing reservation endpoint | `selectedResources[]` gains `sessions: [{date,start,end}]`. |

## 5. Data model
**`resources`** (new, idempotent): `showsPlanningCard INTEGER DEFAULT 0`, `hourlyEveningStart TEXT`,
`hourlyEveningRate REAL DEFAULT 0`, `hourlyExternalDayRate REAL DEFAULT 0`,
`hourlyExternalEveningRate REAL DEFAULT 0`. Reuses `price` (guest day rate), `openTime`/`closeTime`,
`openDays`, `slotDuration`, `minimumUsageMinutes` — all editable in the resource editor. External rates
`≤ 0` fall back to the guest rates.

**`reservation_resources`** (new): `sessions TEXT` — JSON `[{ date:'YYYY-MM-DD', start:'HH:MM',
end:'HH:MM', done:bool }]`. Existing `billedUnits`/`unitPrice`/`totalPrice` reused (see §3.3 rule 12).

**`property_resource_prices.freeMinutes`** — unchanged (the free first hour).

**Data impact:** additive only. Existing resources default to `showsPlanningCard = 0` (behaviour
unchanged). Existing `reservation_resources` rows have `sessions = NULL` (priced as today).

## 6. UI / UX
- **Fiche** (`ExtrasSection`): an hourly-scheduled resource, when enabled, shows the session editor:
  one row per session (date select limited to stay days, début/fin time pickers stepped at 30 min),
  « + Ajouter une séance », a per-row remove, the live billed total + a hint « 1ère heure offerte ».
  Invalid rows show an inline error and don't count. Responsive: rows stack on `xs` (date full-width,
  then début/fin side by side), ≥ 44 px touch targets.
- **Catalog** (`ResourcesPage`): in the complex-resource block, **everything is editable** — « Tarif
  horaire jour invité (€) » (the existing price field), « Heure de bascule soir » (time), « Tarif horaire
  soir invité (€) », and an **« Extérieurs »** sub-block « Tarif horaire jour (€) » + « Tarif horaire soir
  (€) », plus the already-present opening hours (open/close + jours), pas (slotDuration) and durée min
  (minimumUsageMinutes). No value is hard-coded.
- **Standalone booking** (`ResourceBookingDialog`): for an hourly-scheduled resource, the live total
  preview reflects the banded grid (external rates when no reservation is linked). No new field — the
  existing date + start/end + external-name fields drive it.
- **Planning**: a resource card per session (reuse `OptionDayCard`, distinct accent), with the time
  range + a « fait » toggle. Mobile = same card layout as option cards.

> **Amended 2026-10-28 — [options-resources-ux.md](../options/options-resources-ux.md) (Implemented).** The catalog block is rendered as the « Horaires » section of the resource editor panel (its paired fields already sit side by side from `sm`); the resource card shows the evening and external rates and the opening hours through the hourly plugin's catalogue lines. Fields and rules unchanged.

## 7. Test plan
### Server unit tests (required — money logic)
- [ ] `resource-hourly-pricing.unit.test.js` — `priceSession`: day-only, evening-only, crossing 20 h,
  30-min slices; min-1 h enforcement; `priceSessions`: multi-session sum; free first hour applied once to
  the earliest session; rounding; offered ⇒ 0; window/granularity validation drops bad sessions.
- [ ] `pricing.js` resource branch — an hourly-scheduled resource with sessions produces the grid total,
  effective `unitPrice`, billed hours; a non-scheduled resource is unchanged (regression).
- [ ] `resourceBookingsModel` — a standalone booking with no `reservationId` is priced with the external
  grid; tied to a reservation → guest grid; external rate empty → falls back to guest; non-hourly resource
  keeps flat pricing (regression).
- [ ] `planningResourceCardsModel` — `cardsInRange` window filtering; `setSessionDone` toggles one.
### Rule 19 — stored session survives reconfiguration
- [x] `hourly-stored-session-survives-reconfig.unit.test.js` (12) — contributor keeps a stored session the hours reject; through `performUpdate`: notes-only save rewrites nothing, sole-session removal gives 200 and removes it, a valid new session or a party change keeps the stored session with its tick, a new 23:00 session is refused 400 `SESSION_OUT_OF_HOURS`.
### Hotfix 2026-06-18 — catalog save was dropping the hourly fields
- [x] `ResourcesPage` `toPayload` omitted the 5 new fields, so enabling « Planification par séances » +
  the rates was never persisted (the fiche kept showing the plain quantity). Extracted as
  `toResourcePayload(form)` (exported) and now includes `showsPlanningCard`, `hourlyEveningStart`,
  `hourlyEveningRate`, `hourlyExternalDayRate`, `hourlyExternalEveningRate` (cleared when not
  per_hour / planification off). +3 unit tests (`resourceToPayload.test.js`); round-trip dev-verified.

### Client unit tests
- [ ] `resourceSessions` helpers — add/remove/edit, slot alignment, validation, preview total matches the
  server pricer for a representative case.
- [ ] `ExtrasSection` — enabling an hourly resource renders the session editor; editing re-prices.
### Manual UI (dev)
- [ ] Configure bain nordique (jour 30 €/h, soir 20:00 → 50 €/h, extérieurs jour 40 / soir 60,
  12:00–22:00, 30 min, min 60, gîte freeMinutes 60). On a gîte reservation: add a 19:00–21:00 session →
  total = 80 − 30 (free first hour) = 50 €; add a second session; check the Planning cards + « fait »
  toggle.
- [ ] Standalone booking (`ResourcePlanningPage`) for an **external** (clientName, no reservation),
  19:00–21:00 → external grid 2×20 + 2×30 = 100 € (minus freeMinutes if the property grid sets it);
  a booking tied to a reservation uses the guest grid. Mobile check of the fiche editor + the booking dialog.

## 8. Out of scope
- Availability/clash detection between guest fiche sessions and standalone bookings (the standalone
  flow already does its own slot-conflict check; cross-checking fiche sessions against it is a later
  iteration).
- New standalone-booking UI — only its **pricing** changes (banded + external grid); the dialog/planning
  layout is otherwise untouched.
- Per-session free hours (the free allowance is once per reservation-resource, §3.3 rule 10).
- More than one banded tier (only one evening switch + surcharge; no multi-step grid).

## 9. Open questions
- **Free-hour application with several sessions** — **Resolved 2026-06-17:** applied **once per
  reservation-resource, on the earliest session's first hour** (§3.3 rule 10).
- **Session crossing the evening switch** — Resolved: each 30-min slice is billed at its own band
  (§3.3 rule 9).
