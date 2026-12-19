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
7. **Validation per session** (UX hint client-side, authoritative server-side) — *superseded 2026-12-09 by rule 19: a session is never dropped; a NEW one the planning would not offer is refused 400 `SESSION_OUT_OF_HOURS`, a STORED one is kept exactly as stored; the alignment and drop wording below describes the original design only*:
   - `openTime ≤ début < fin ≤ closeTime`.
   - `fin − début ≥ minimumUsageMinutes` (≥ 1 h).
   - both times aligned to `slotDuration` (30 min).
   - A session failing validation is dropped server-side (not billed) and flagged in the fiche.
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
17. **End-time UX.** Picking a **début** auto-sets the **fin** to début + the first session length (rule 20(b):
    the larger of the step and the minimum, 1 h by default, 2 h on a 2 h step). The fin dropdown **greys out**
    every option before début + that length (and starts that can't fit it before the close are greyed too); it
    opens centred on the current value.
18. **Calendrier → Ressources shows reservation sessions.** The `ResourcePlanningPage` week grid now
    renders the reservation-attached sessions of the selected resource (read-only, teal, a « Réservation »
    legend entry) alongside the standalone bookings — reusing the `GET /planning/resource-cards` endpoint
    (filtered to the resource). Clicking a session opens the reservation fiche. The main Planning already
    shows one card per session (teal `OptionDayCard`, hot-tub icon, §3.4).

### 3.7 Follow-up 2026-12-09 — a stay's session is never dropped by the quote (loop Dec r1 hourly-resources-1, bath-slots-9)
19. **Pricing never judges placement.** The stay's price-line contributor (`pricing.js`), the evening supplement of an order (`scheduler.orderSupplement`) and the evening a sold line already bills
    (`schedulingModel`) price a session with `anyStart: true` and no opening hours, step grid from midnight or minimum: a posted or stored session is priced where it is — cut where its price changes
    when it is off the grid (session-start-after-reset rule 6), exactly the walk of an on-grid session otherwise — and is never dropped from the line. A session is unusable only with no valid date or an
    end that does not follow its start. A session the stay already stores is kept as stored by every save, whatever today's hours, step or minimum are (never lengthened, shortened or dropped; only the
    operator removes it). A NEW session posted from the fiche (create, or an update the guest and the SAS do not drive) is judged by the planning's legitimacy — inside the opening hours, a multiple of
    the step and at least the minimum, starting on the grid counted from `openTime` or chained to another use (it starts as that use's reset ends, or its reset ends as that use starts) — and refused
    `400 SESSION_OUT_OF_HOURS` (`utils/sessionPlacement.js`, `conflict: { resourceId, date, start, end }`), nothing written, never answered 200 with the session lost. The guest app, the SAS and the site
    judge their sessions with the scheduler (`validateSessions`) before writing. Test: `stay-session-off-grid-kept.unit.test.js`.
20. **A session length is a whole number of steps, and every refusal says what it is** _(loop Dec r2 hourly-resources-3, -4, « seen outside », 2026-12-09)_. (a) The settings of a resource sold by the hour
    refuse (422, field `minimumUsageMinutes`, « Multiple de la durée minimale d’un créneau ») a minimum that is not a multiple of the step: it would be offered and then refused by `validateBlock` and by rule 19's
    judgement. A pair a resource already stores, sent back unchanged, is not re-judged (options-resources-ux rule 31). (b) The resource payload carries `firstSessionMinutes` = the larger of the step and
    the minimum: the fiche's « Ajouter une séance » proposes exactly that length (no length rule in React), so a 120-minute step never posts a one-hour session. (c) A session SOLD on a stay (guest app, SAS,
    fiche extras — `extraSale`, through the `hourly-slot` adapter) that the planning would never offer (reason `duration` or `closed`: not on the grid nor chained, wrong length, outside the opening hours,
    closed day) is refused `409 SESSION_OUT_OF_HOURS` « Séance hors des créneaux de la ressource. » — in the quote's `refusals` too; a slot a use holds (`taken`, `heating`, `staff`, `past`) stays `SLOT_TAKEN`
    « Ce créneau n’est plus disponible. ». The guest app orders never reach it: its slot picker's own judgement (guest-app rule 80) refuses first. The 422 shows under the « Horaires » section and flags that tab (`ResourceEditorPanel.hourly-errors.test.jsx`). Tests: `hourly-resource-minimum-multiple-of-step.unit.test.js`,
    `stay-session-sale-placement.unit.test.js` (the adapter is registered over a real scheduler by `registerHourlySlotFulfilment`), client `ResourceSessionsPicker.first-session-length.test.jsx`.
21. **The fiche shows a stored session as stored** _(loop Dec2 hourly-resources-b2, 2026-12-09)_. The « Début » and « Fin » lists of a session on the fiche are the grid plus the session's own stored start and end: a
    chained start (session-start-after-reset), a session left off the grid by a later change of hours or step, an end past a lowered closing time reads its real hours, never blank, and an untouched save posts the
    stored pair to the minute. The server flags it: each resource line of the fiche payload carries `sessionPlacements` = `{ 'date|start|end': 'chained' | 'offGrid' }` for the stored sessions the planning would not
    put on its grid (`utils/sessionPlacement.js` `placementOf`, the same judgement as rule 19); the picker adds « enchaîne » / « hors grille » to the start. No rule is computed in React.
    Tests: `stay-session-placement-flags.unit.test.js`, client `ResourceSessionsPicker.stored-off-grid.test.jsx`.
    **Reading 2026-12-09 (loop Dec2 round 2, hourly-resources-c3, c4, c1):** (c3) « chained » is judged against EVERY use of the day, the stay's own other lines of the resource and its linked outside bookings included —
    the same uses the save counts (`firstMisplacedSession`, `postedOn`) — so the label never disagrees with the save (`reservationsModel.sessionPlacementsOf`; test `stay-session-placement-flags.unit.test.js`, two-line and
    linked-booking cases). (c4) The « Fin » list of a session is its start + whole steps within its day's window (a chained 17:15 offers 18:15, 19:15, 20:15), plus its own stored end; the grid ends that are not a
    whole number of steps from the start stay greyed, so a chained session can be lengthened from the fiche. (c1) A stored session (the sessions the fiche was loaded with, `storedSessions`) below a minimum raised since is not painted
    invalid in the picker; only a moved one is. Test: client `ResourceSessionsPicker.stored-ends-minimum.test.jsx`.
    **Amended 2026-12-19** (specs/settings/settings-fewer-fields.md rule 23): `minimumUsageMinutes` is gone — « Durée minimale » (`slotDuration`) is both the shortest session and the step of the start times, so a minimum off the step cannot exist and this refusal is removed; the boot migration set `slotDuration` to the larger of the two, then dropped the column (a resource with a step of 30 and a minimum of 60 now offers a start every 60 minutes).

## 4. Architecture

> **Fat backend, thin frontend.** The grid, the free-hour deduction, the validation, and the billed
> total are computed and persisted on the server. The fiche only renders the session editor and the live
> preview; the Planning only renders the cards from the server payload.

### 4.1 Server (`server/src/`)
| Layer | File | Responsibility |
|---|---|---|
| `server/src/database.js` | `server/src/database.js` | Idempotent migrations: `resources.showsPlanningCard INTEGER DEFAULT 0`, `resources.hourlyEveningStart TEXT`, `resources.hourlyEveningRate REAL DEFAULT 0`, `resources.hourlyExternalDayRate REAL DEFAULT 0`, `resources.hourlyExternalEveningRate REAL DEFAULT 0`; `reservation_resources.sessions TEXT` (JSON `[{date,start,end,done}]`). |
| `server/src/schema.sql` | `server/src/schema.sql` | Same columns in the baseline. |
| `server/src/domains/pricing/utils/` | `server/src/plugins/hourly-resources/hourlyPricing.js` (new) | Pure functions: `priceRange(start, end, {dayRate, eveningRate, eveningStart, slotMinutes})`, `priceSessions(sessions, cfg, freeMinutes)` → `{ totalPrice, billedHours, unitPrice }`. Rate pair passed in, so the same code prices guest **and** external bookings. Unit-tested. |
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/pricing.js` | Resource line computation branches to `resourceHourlyPricing` (guest grid) when the resource is hourly-scheduled + has sessions; else unchanged. |
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/resourcesModel.js` | Persist/read the 5 new resource columns; `findById`/`list` expose them. |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` (resource save) | Persist `reservation_resources.sessions` (validate + drop invalid); read it back on the fiche payload. |
| `server/src/domains/catalogue/models/` | `server/src/plugins/hourly-resources/bookingsModel.js` | `computeBookingTotalPrice` uses `resourceHourlyPricing` for hourly-scheduled resources, picking the **external** grid when the booking has no `reservationId`, else the guest grid (§3.5). Non-hourly resources unchanged. |
| `server/src/domains/catalogue/models/` | `server/src/plugins/hourly-resources/planningCardsModel.js` (new) | `cardsInRange({from,to})` from `reservation_resources.sessions` + `setSessionDone(...)` — mirror of `server/src/domains/reservations/models/planningOptionCardsModel.js`. |
| `server/src/domains/catalogue/controllers/`+`server/src/domains/calendar/routes/` | `server/src/domains/calendar/routes/planning.js` | `GET /api/planning/resource-cards`, `POST /api/planning/resource-cards/done`. |
| `server/src/domains/catalogue/controllers/` | `server/src/domains/catalogue/controllers/resourcesController.js` | Accept + validate the 5 new fields. |

### 4.2 Client (`client/src/`)
| Layer | File | Responsibility |
|---|---|---|
| `client/src/utils/` | `client/src/plugins/hourly-resources/resourceSessions.js` (new) | Session list helpers: add/remove/edit, slot-aligned time options, client-side validation + live total preview (calls a shared pure pricer mirroring the server, for preview only — server stays authoritative). |
| `client/src/components/reservation/` | `client/src/components/reservation/ExtrasSection.jsx` | For an hourly-scheduled resource: render the session editor (date + début + fin + add/remove) + the billed-quantity caption, replacing the plain qty field. |
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | Hold `selectedResources[].sessions`; send them on save; re-price on change. |
| `client/src/pages/` | `client/src/pages/ResourcesPage.jsx` | Add the « Horaires & tarif horaire » fields to the complex-resource editor: guest day/evening rate, evening switch time, **external** day/evening rate. |
| `client/src/components/` | ~~`client/src/plugins/hourly-resources/ResourceBookingDialog.jsx`~~ | Live price preview uses the banded external (or guest) pricer for hourly-scheduled resources, matching the server. |
| `client/src/components/` | `client/src/components/OptionDayCard.jsx` | Reuse for resource cards (`theme='resource'`); accept a time **range** label. |
| `client/src/pages/` | `client/src/pages/PlanningPage.jsx` | Fetch + render resource cards alongside option cards. |
| `client/src/services/calendarApi.js` | `client/src/services/calendarApi.js` | `getPlanningResourceCards`, `setResourceCardDone`. |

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
