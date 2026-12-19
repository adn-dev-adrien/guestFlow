# Planning: one screen, two views

| Field | Value |
|---|---|
| **Status** | Approved |
| **Branch** | `feature/ux-study` |
| **Created** | 2026-12-19 |
| **Author** | Adrien |
| **Related PR** | — |

---

## 1. Context

Study: `docs/rapports/2026-12-18-etude-ergonomie.html` (decision 1 taken on 2026-12-19: one Planning
screen with two views, linked by the day).

- `/planning` (`client/src/pages/PlanningPage.jsx`) tells what to prepare; `/calendar`
  (`client/src/pages/CalendarPage.jsx`) tells which dates are free. They are two menu entries with no
  bridge: a day of the calendar cannot be opened in the planning.
- The planning is the one screen that does not follow `DESIGN.md`: a palette per card type (purple, amber,
  cyan, raw red and blue), filled day headers, upper-case chips, eleven font sizes, three home-made card
  recipes (`ReservationCard`, `DepartureMiniRow`, `OptionDayCard`), an arrival card of up to eight lines.
- The same stay is drawn three ways: on the planning, on the home (`DayEventTile` + `StayEventBody`) and on
  « Réservations à venir ».
- No property filter, no way to reach a date. The push link `/planning?date=` sent by
  `server/src/plugins/hourly-resources/sessionPushRunner.js` is not read by the page.
- On a computer the note of a calendar day opens by right-click only.

## 2. Goal

One « Planning » entry: « À faire » shows the day's work in one consistent, quiet line per task;
« Occupation » shows the month; a day clicked in the month opens that day in « À faire ».

## 3. Functional rules

**The screen**

1. `/planning` carries two views chosen by tabs in the action bar: « À faire » (default) and
   « Occupation ». The view is in the address (`/planning?vue=occupation`), so it survives a reload and
   the back button.
2. The menu entry « Calendrier » disappears; `/calendar` and its query string redirect to
   `/planning?vue=occupation`. Every in-app link to `/calendar` is updated.
3. A reception account sees « À faire » only: no tabs, and `?vue=occupation` falls back to « À faire ».
   Its rights are otherwise unchanged (no finance, arrival dialog locked to the day).
4. One property filter, shared by both views and kept in the address (`?logement=<id>`): « Tous » or one
   property. « Aujourd'hui » is in the action bar of both views.

**« Occupation »**

5. It is today's calendar, unchanged in what it does: month grid per property and the cumulative month for
   « Tous » on a computer, the day agenda on a phone, drag to create a reservation, closures, public
   holidays, school holidays, quotes, the plugins' items, markers and menu.
6. The day number is a link: it opens that day in « À faire » (`/planning?date=YYYY-MM-DD`), keeping the
   filter. On the phone agenda the day title does the same.
7. The day note has a visible button on the day (shown on hover and on keyboard focus on a computer, always
   on a phone); the right-click keeps working. The conflict message stops using `alert()` and uses the
   app's toast.

**« À faire »**

8. Continuous scroll of days, empty fortnights folded, as today. `?date=` scrolls to that day and loads its
   window when it is not loaded yet — which repairs the bath push link. The existing deep links
   (`?sas=`, `?breakfast=`) keep working.
9. **One line recipe** for every task (arrival, departure, option to prepare, breakfast, and the plugins'
   cards): the time on the left in tabular figures, a pictogram on a soft tinted background for the type,
   the name, one grey line (property · platform · party), the tick on the right on a 44 px target. Alerts
   are soft badges. No upper-case chip, no filled chip, no raw colour: only tokens of `client/src/theme.js`.
10. **The detail folds.** An arrival shows its line; beds, options, note, deposit and complement open on a
    click or Enter on the line (a button with `aria-expanded`), one level below. An alert that needs
    action (rotation, deposit, complement, linen) stays visible on the closed line.
11. **The day header** is a serif title on the page background, « Aujourd'hui » in the action green, and
    the task counter (`specs/planning/planning-day-task-count.md`) as a discreet text. No filled band, no
    repeated icon. Each day is an `h2`.
12. The filter of rule 4 keeps the lines of that property; a line with no property (a bath session, a
    guest-app order of another kind) stays visible. The counter counts what is shown.
13. Everything a line does today is kept: « Prêt », « Départ fait », « préparé », the arrival and
    departure dialogs, the breakfast preparation, the order of the day
    (`specs/planning/planning-chronological-day-ordering.md`), the arrival alerts.
14. An empty day says so with the app's empty state.

**The same line elsewhere**

15. The home's « Événements à venir » and « Réservations à venir » draw a stay with the same line
    component: three drawings become one. What they list and what a click does are unchanged.

**Edge cases:**
- `?date=` far in the past or the future → that fortnight is loaded and shown; an invalid date is ignored.
- `?logement=` of a deleted property → « Tous ».
- A push link opened by a reception account with `?vue=occupation` → « À faire ».
- Reduced motion → the fold opens without animation.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `controllers/` | `server/src/domains/calendar/controllers/planningController.js` | T | `GET /api/planning/days` accepts `propertyId` |
| `models/` | `server/src/domains/calendar/models/planningDaysModel.js` | T | Filters stays and option cards by property; counts follow |
| plugin | `server/src/plugins/linen/planningController.js` | T | Same `propertyId` filter on its days |

No schema change. The calendar endpoints are untouched.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `pages/` | `client/src/pages/PlanningPage.jsx` | T | Hosts the two views, the tabs, the filter, « Aujourd'hui »; reads `vue`, `date`, `logement` |
| `pages/` | `client/src/pages/CalendarPage.jsx` | T | Becomes the « Occupation » view rendered by the planning page (no action bar of its own) |
| `components/` | `client/src/components/PlanningLine.jsx` | C | The one line recipe: time, pictogram, title, grey line, badges, tick, folded detail |
| `components/` | `client/src/components/ReservationCard.jsx`, `client/src/components/DepartureMiniRow.jsx`, `client/src/components/OptionDayCard.jsx` | T | Rebuilt on `PlanningLine`; their own colours and sizes removed |
| `components/` | `client/src/components/PlanningDayHeader.jsx` | T | Rule 11 |
| `components/` | `client/src/components/DayEventTile.jsx`, `client/src/components/StayEventBody.jsx`, `client/src/components/UpcomingEventsList.jsx` | T | Rule 15 (home) |
| `pages/` | `client/src/pages/ReservationsUpcomingPage.jsx` | T | Rule 15 |
| `components/` | `client/src/components/CalendarMonthGrid.jsx`, `client/src/components/CalendarDayAgenda.jsx` | T | Day link, visible note button |
| `hooks/` | `client/src/hooks/usePlanningTimeline.js` | T | Loads the window of `?date=`; passes the property filter |
| `constants/` | `client/src/constants/navMenu.js`, `client/src/constants/roles.js`, `client/src/constants/calendarMenu.js`, `client/src/constants/planningCopy.js` | T | Menu entry removed, redirect, tab labels |
| app | `client/src/App.jsx` | T | `/calendar` redirect |
| plugins | `client/src/plugins/linen/LaundryDayCard.jsx`, `client/src/plugins/hourly-resources/PlanningResourceCard.jsx`, `client/src/plugins/guest-app/PlanningOrderCard.jsx` | T | Dressed by `PlanningLine` (exported through the plugin SDK); receive the filter |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed** | `PageActionBar`, `PageTabs`, `EmptyState`, `FoldedDayList`, `StatusBadge` | |
| **Created (generic)** | `PlanningLine` | Used by the planning, the home, « Réservations à venir » and three plugins. |
| **Specific** | — | |

Slots kept as they are: `planning.days`, `planning.actions`, `planning.arrivalChip`, `sas.dialog`,
`calendar.items`, `calendar.dayMarkers`, `calendar.menu`, `dashboard.events`. Plugins touched get a
`versions.d/` fragment each, and the SDK one for the exported component.

## 5. Data model

None.

## 6. UI / UX

Interactive mock-up: section « Planning et calendrier » of `docs/rapports/2026-12-18-etude-ergonomie.html`
(views, filter, role, computer and phone). `DESIGN.md` « Before the PR » applies.

Phone: the tabs and the filter stay in the action bar (filter as an icon opening a menu); a line keeps the
time and the tick on its first row and wraps the grey line; « Occupation » is the day agenda; no horizontal
scroll.

## 7. Test plan

- Server unit: `propertyId` on `/api/planning/days` (stays, option cards, counts), own file; linen filter.
- Client: `PlanningLine` states (tick, fold, alert visible when closed, keyboard); the page's views by role
  and address; the `/calendar` redirect; `?date=`; day link and note button of the grid.
- E2E touched: `e2e/specs/planning/`, `e2e/specs/mobile/planning-mobile.spec.js`,
  `e2e/specs/calendar/calendar-property-parity.spec.js` (new address), plus one new spec: month → day → tick.
- Manual: computer, tablet and phone; reception account; one push link of each kind.

## 8. Out of scope

- The weekly hour grid of the bath (`/resource-planning`) and the fiche's mini strip.
- Any change to what the calendar can do, to the arrival and departure dialogs, to the alerts' rules.
- Printing the planning.

## 9. Open questions

None.
