# Hourly-resource sessions in the all-logements calendar

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/calendar-bath-sessions` |
| **Created** | 2026-11-30 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Mock-up** | [`2026-11-30-calendar-bath-sessions.html`](../../docs/specs/2026-11-30-calendar-bath-sessions.html) |

---

## 1. Context

The all-logements calendar (`CumulativeMonthCalendar`, shown on the Dashboard and on `/calendar` with no
logement selected — `cumulative-month-calendar.md`, `calendar-property-parity.md`) draws stays and closures
only. A nordic-bath session is visible in Calendrier › Ressources (one week, one resource at a time) and on
the day planning, never over a month: the operator cannot see at a glance which evenings are already taken.

Sessions exist in two forms, both owned by the `hourly-resources` plugin:
- **outside bookings** — rows of `resource_bookings` with no stay (site, gift voucher, counter), each with
  its own fiche at `/passages/:id`;
- **stay sessions** — the `sessions` JSON of a `reservation_resources` line of an hourly resource
  (`showsPlanningCard = 1`), opened from the stay's fiche.
- (`resource_bookings` rows linked to a stay through `reservationId` count as stay sessions.)

Decisions (AskUserQuestion + mock-up, 2026-11-30): both forms; all-logements view only; one pill per
session; same style for stay and outside sessions; the client's name on every pill; on the phone the
sessions are mixed with the stays by date, each row laid out exactly like a stay row (« Bain nordique »
first, client below); past sessions faded.

## 2. Goal

The operator sees every hourly-resource session of the month in the all-logements calendar, on the
laptop and on the phone, and opens its fiche in one tap.

## 3. Functional rules

1. **Scope.** Every session of an hourly resource whose date falls in the requested window: outside
   bookings and stay sessions (`kind = 'reservation'` stays only). Slots held for an order awaiting its
   card payment (`resourceHolds`) are **not** shown: they expire on their own. Only the all-logements
   calendar shows them — the one-logement view (`CalendarMonthGrid`, `CalendarDayAgenda`) is unchanged.
2. **Server-shaped items.** The plugin serves each session as a ready-to-render item:
   `{ key, date, startTime, endTime, title, label, sublabel, past, path }` —
   `title` the resource name (« Bain nordique »), `label` the client (`firstName lastName`, else the
   booking's `clientName`, else « Client externe » / « Client »), `sublabel` « Hors séjour » for an outside
   booking or the stay's logement name, `past` per rule 6, `path` per rule 5. Sorted by date then start
   time. The client computes none of it.
3. **Laptop (≥ sm) — one pill per session.** In each week row, under the stay lanes and a thin separator,
   each day lists its sessions as stacked pills, one per session, in time order: the contribution's icon
   (the hot tub for `hourly-resources`, decorative) + `HH:MM` (tabular) + `label`, truncated with an
   ellipsis. *(Icon added 2026-11-30 at Adrien's request, laptop only — the phone row keeps the stay row's
   layout.)* The week grows by the height of its busiest day only; a week with
   no session keeps today's height. Stay and outside sessions share **one style** (the info soft tint).
   Tooltip and `aria-label`: `title · day date startTime–endTime · label — sublabel`.
4. **Phone (< sm) — mixed by date.** The month list becomes **one chronological list**: stays at their
   arrival date, sessions at their date + start time (a stay and a session on the same day: the stay
   first). A session row has exactly the stay row's layout and order: bold first line `title`
   (« Bain nordique »), muted second line `label`; on the right, first line the date and hours
   (`sam. 5 déc. · 15:00–17:00`), second line a chip with `sublabel`. Its left stripe and chip use the
   session colour of rule 3. *This replaces the « grouped by logement » order of the phone list
   (`cumulative-month-calendar.md` rule 3, phone part) — also for stays.*
5. **Click.** An outside booking opens `/passages/:id`; a stay session opens `/reservations/:reservationId`
   (both with the calendar page as `from`). A click on a pill never creates a reservation (the empty-day
   click keeps doing that). For the reception role, outside bookings come with `path: null` and are not
   clickable (`/passages` is admin-only); stay sessions open the fiche as stay bars do.
6. **Past.** A session is past when its date is before the server's today, or is today and its end time
   is at or before the server's current time (`utils/localDate`). A past session is drawn faded, like a
   past stay; it stays visible.
7. **Legend.** « Bain nordique » — or each hourly resource's name with sessions in view — joins the folded
   « Légende » with the session colour.
8. **Plugin off.** With `hourly-resources` inactive no session, separator or legend entry is drawn; the
   phone list is still chronological (rule 4 is one rule, plugin on or off).
9. **Load failure.** A failed session load never blocks the stays: the month draws its stays and shows
   under its title « Les séances n'ont pas pu être chargées. » with a « Réessayer » text button.
10. **Reception.** The reception role reads the sessions (names, hours, logement), no price, payment or
    note — the item shape of rule 2 carries none.

**Edge cases:**
- Six sessions on one day → that week is six pills taller; other weeks unchanged.
- Long client name → ellipsis in the pill and on the phone; full name in the tooltip.
- A session of a stay that was cancelled (`kind ≠ 'reservation'`) → not shown.
- Two hourly resources (bath + sauna) → each pill's tooltip and phone title carry its own resource name.
- A month with sessions but no stay → the phone list shows the sessions (no « Aucune réservation. »).

---

## 4. Architecture

Pattern: the same client slot mechanism as `planning.days` (a plugin contributes a loader + the core
draws), with a plugin endpoint that returns server-shaped items.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/calendarItemsModel.js` | C | Reads outside bookings + stay sessions of a window and shapes rule-2 items (label, sublabel, past, path); reuses `bookingsModel` queries / `occupancyModel.parseSessions`. |
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/controller.js` | T | `calendarItems(req, res)`: validates `from`/`to` with `checkPlanningRange`, nulls `path` of outside bookings for reception. |
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/routes.js` | T | `GET /api/resource-bookings/calendar-items` (before `/:id`). |
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/index.js` | T | Adds the endpoint to the reception whitelist. |
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/manifest.json` | T | Version bump (Y), French changelog lines + « Demande le SDK … » line, « Le calendrier de tous les logements » surface. |
| `server/src/tests/` | `server/src/tests/calendar-bath-sessions.unit.test.js` | C | Rules 1, 2, 5, 6, 10. |

No core server change: the calendar's `GET /api/calendar` is untouched.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/components/` | `client/src/components/CumulativeMonthCalendar.jsx` | T | Reads slot `calendar.items`; loads each contribution beside `api.getCalendar` per month; draws pills (laptop), mixed rows (phone), legend entry, failure line. |
| `client/src/utils/` | `client/src/utils/calendarLayout.js` | T | Per-week session columns + week height; chronological phone list (stays + items). Pure layout, no business rule. |
| `client/src/plugins/hourly-resources/` | `client/src/plugins/hourly-resources/index.js` | T | Contributes `calendar.items: [{ key: 'resources', Icon: HotTubIcon, load(range) }]`. |
| `client/src/plugins/hourly-resources/` | `client/src/plugins/hourly-resources/calendarItems.js` | C | `load({ from, to })` → `GET /api/resource-bookings/calendar-items`. |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `CumulativeMonthCalendar`, `InfiniteMonthScroller`, `useMonthDataCache`, MUI `Tooltip`/`Chip` | |
| **Created (new generic)** | none — the pill is drawn inside `CumulativeMonthCalendar` like its bars | The slot `calendar.items` is generic: any plugin with dated, timed items can contribute. |
| **Specific (kept feature-local)** | none | |

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| GET | `/api/resource-bookings/calendar-items?from=YYYY-MM-DD&to=YYYY-MM-DD` | — | `{ items: [{ key, date, startTime, endTime, title, label, sublabel, past, path }] }` | Admin + reception; 400 on a bad or too long range (`checkPlanningRange`). |

---

## 5. Data model

None. Read-only over `resource_bookings`, `reservation_resources.sessions`, `resources`, `reservations`,
`clients`, `properties`.

## 6. UI / UX

See the mock-up. French strings: « Bain nordique » (from the resource name), « Hors séjour », « Les
séances n'ont pas pu être chargées. », « Réessayer ».

- **xs (< 600 px):** chronological list, session rows identical in layout to stay rows (rule 4), 48 px
  min height, whole row tappable.
- **md (~900 px) / lg (≥ 1200 px):** pills under the stays in each week row (rule 3); 44 px touch targets
  on coarse pointers come from the row height rules already applied to bars.
- No `PageActionBar` change (Dashboard and Calendrier keep theirs).
- Focus: pills are focusable buttons (`Enter`/`Space` open), visible focus ring like stay bars.
- Motion: none added.

## 7. Test plan

### Server unit tests
- [x] `tests/calendar-bath-sessions.unit.test.js` — outside + stay sessions in the window, holds and
      cancelled stays excluded (rule 1); item shape, labels, ordering (rule 2); `path` per kind and null
      for reception on outside bookings (rules 5, 10); past rule at the day/time edge (rule 6); range
      refused (400).

### Client tests (Vitest)
- [x] `components/__tests__/CumulativeMonthCalendar.bath-sessions.test.jsx` — pills per day and week
      height, phone chronological order with stay first on the same day, click → path, failure line +
      retry, no slot → unchanged.

### Manual UI verification
- [x] Dashboard and `/calendar` at ≤ 600, ~900, ≥ 1200 with real sessions (outside + stay).
- [x] Click a pill of each kind; reception account: outside pill not clickable.
- [x] Plugin disabled → no pills, no legend entry.
- [x] Regression: stay bars, closures, « Aujourd'hui », infinite scroll.

## 8. Out of scope

- Sessions in the one-logement view.
- Held slots awaiting payment.
- Creating or moving a session from the calendar.
- Calendrier › Ressources and the day planning.

## 9. Open questions

- Q1 Shape on the laptop → **one pill per session** (2026-11-30).
- Q2 Stay vs outside → **same style** (2026-11-30).
- Q3 Name on a stay session → **the client** (2026-11-30).
- Q4 Phone → **mixed with the stays by date**, session row laid out like a stay row: « Bain nordique »
  then the client (2026-11-30).
- Q5 Past sessions → **faded** (2026-11-30).
- Q6 Phone order without the plugin → **chronological everywhere**, the stays too (2026-11-30).
