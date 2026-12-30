# Planning: one screen, two views

| Field | Value |
|---|---|
| **Status** | Implemented |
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
   property. « Aujourd'hui » is in the action bar of « À faire »; « Occupation » keeps the scroller's own « Aujourd'hui » button (a second one in the bar would double it).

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
    action (rotation, deposit, complement, linen) stays visible on the closed line. The breakfast line starts **open**: the party breakdown, drinks and food are the cook's task, read without a click.
11. **The day header** is a serif title on the page background, « Aujourd'hui » in the action green, and
    the task counter (`specs/planning/planning-day-task-count.md`) as a discreet text. No filled band, no
    repeated icon. Each day is an `h2`.
12. The filter of rule 4 keeps the lines of that property; a line with no property (a bath session, a
    guest-app order of another kind) stays visible. The plugins' cards follow the same rule on the server: `GET /api/planning/resource-cards`, `GET /api/resource-bookings/planning-events` and `GET /api/guest-app/planning/order-cards` accept `propertyId` and drop the cards of a stay or booking of another property; a card with no property (an outside booking with no logement, a bath session's order) stays. The counter counts what is shown.
13. Everything a line does today is kept: « Prêt », « Départ fait », « préparé », the arrival and
    departure dialogs, the breakfast preparation, the order of the day
    (`specs/planning/planning-chronological-day-ordering.md`), the arrival alerts.
14. An empty day says so with the app's empty state: « Rien de prévu aujourd'hui » for today, « Rien de prévu ce jour. » for another day.

**The same line elsewhere**

15. The home's « Événements à venir » and « Réservations à venir » draw a stay with the same line
    component: three drawings become one. What they list is unchanged, and so is what a click does: on those two
    screens a click on the line opens the fiche (the line does not fold there; the home's reception line, which has no
    fiche, folds). Only the planning folds the detail with its line (rule 10); the home's stay tile folds it behind its own
    summary row (`specs/planning/dashboard-day-strip-and-key-figures.md` rule 1).
16. (2026-12-25, loop) « Retour » from a fiche opened in « Occupation · Tous les logements » comes back on « Tous »: the back
    address keeps the `logement` of the screen left, and sets one only when that address already had one
    (`client/src/pages/__tests__/reservationPageHelpers.back-url.test.js`, rule 4).
17. (2026-12-25, loop) `?date=` that is not a real day (`2027-02-31`) is ignored like any invalid date: the day is checked by a round trip, not by `Date` parsing.
18. (2026-12-26, loop dec3, planning-8) A closure seen in « Occupation » opens: its bar (« Tous »), the « Tout fermé » label of a week, its phone row, its ribbon and every closed day cell of a logement grid (the closed half of a start or
    reopening day included; the phone agenda's closure rows too) are buttons (`onClosureClick`) that go to `/parametres/vacances-fermetures/fermetures?ouvrir=<id>`, back address kept; the section opens that closure's
    dialog once its list is read and drops `ouvrir` from the address, an unknown id opens nothing. « Occupation » is the administrator's view, so no extra gate; the
    dashboard's calendar passes no handler and stays inert. Amends calendar-property-parity rule 11 (« never opens a fiche »: a closure opens its closure, never a fiche). Tests:
    `CumulativeMonthCalendar.closure-open.test.jsx`, `CalendarDayCell.closure-open.test.jsx`, `EstablishmentClosuresPage.open-from-planning.test.jsx`.
19. (2026-12-26, loop dec3, planning-6) The two « Occupation » drawings are aligned lightly, the stay bars unchanged: one toolbar (« Aujourd'hui » and a folded
    « Légende » on its right, `PlanningLegendToggle`; on a logement it holds « Ménage » and the plugins' dots), one day cell (paper, a hairline, a 2 px ring today, a past
    free day not filled; on a closed day the dashed edges leave today's ring alone), « férié » and the plugins' zone dots in the day band of « Tous » as on a logement (the number sits top-left in both). Phone lists are unchanged.
    Test: `CumulativeMonthCalendar.closure-open.test.jsx` (the grid), manual check at 390 / 900 / 1280 in Chromium and WebKit.
20. (2026-12-26, loop dec3, planning-7) On a phone the property filter is the icon alone while « Tous » is chosen, and carries the property's name (truncated at 168 px)
    beside the icon once one is kept; its accessible name is unchanged. Test: `PlanningPropertyFilter.phone-name.test.jsx`.
21. (2026-12-26, loop dec3 R3, eui-2) Switching to « Occupation » from « À faire » scrolls the page to the top: the browser kept the scroll position of the long day feed, which left « Aujourd'hui » / « Légende » half under the sticky bar (measured at 390, 900 and 1280 px). Test: `PlanningPage.view-switch.test.jsx`.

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
| `controllers/` | `server/src/plugins/hourly-resources/controller.js`, `server/src/plugins/hourly-resources/planningPropertyFilter.js`, `server/src/plugins/guest-app/controllers/ordersAdminController.js` | T/C | The plugins' day endpoints accept `propertyId` (rule 12); the hourly-resource sessions carry their `propertyId` (`server/src/plugins/hourly-resources/sessionList.js`, `server/src/plugins/hourly-resources/planningCardsModel.js`) |
| `models/` | `server/src/domains/catalogue/models/breakfastModel.js`, `server/src/domains/reservations/models/breakfastStayReadsModel.js`, `server/src/domains/reservations/models/planningOptionCardsModel.js` | T | Breakfast and option cards carry `propertyId` and are filtered by it; the controller filters stays and blocked rows, the counts follow |

The linen trip is a trip-level aggregate with no property: `server/src/plugins/linen/planningController.js` is **not** filtered (a line without a property stays visible, rule 12), and the linen loader ignores the extra `propertyId` of the range.

No schema change. The calendar endpoints are untouched.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `pages/` | `client/src/pages/PlanningPage.jsx` | T | Hosts the two views (the « À faire » body is an inner component of this file), the tabs, the filter, « Aujourd'hui »; reads `vue`, `date`, `logement` |
| `pages/` | `client/src/pages/CalendarPage.jsx` | T | Becomes the « Occupation » view, lazy-loaded by the planning page; it still draws the shared action bar itself, with the host's `tabs` and filter; its own property picker is gone |
| `components/` | `client/src/components/PlanningLine.jsx`, `client/src/components/PlanningPropertyFilter.jsx`, `client/src/components/DayNumberLink.jsx`, `client/src/utils/stayLine.js` | C | The one line recipe (time, pictogram, title, grey line, badges, ticks, folded detail); the filter button and menu; the day number as a real link; the party and beds words of a stay's line |
| `components/` | `client/src/components/ReservationCard.jsx`, `client/src/components/DepartureMiniRow.jsx`, `client/src/components/OptionDayCard.jsx` | T | Rebuilt on `PlanningLine`; their own colours and sizes removed |
| `components/` | `client/src/components/PlanningDayHeader.jsx` | T | Rule 11 |
| `components/` | `client/src/components/DayEventTile.jsx`, `client/src/components/StayEventBody.jsx` | T | Rule 15 (home): `DayEventTile` takes `{kind, name, meta, time, done, badges, ticks, action, detail, onClick}` and draws a `PlanningLine`; `StayEventBody` renders its own tile |
| `components/` | `client/src/components/CalendarDayCell.jsx`, `client/src/components/CalendarDayAgenda.jsx`, `client/src/components/CumulativeMonthCalendar.jsx` | T | Day link, visible note button |
| `hooks/` | `client/src/hooks/usePlanningTimeline.js` | T | Loads the window of `?date=`; passes the property filter |
| `constants/` | `client/src/constants/navMenu.js`, `client/src/constants/roles.js`, `client/src/constants/planningCopy.js` | T | « Calendrier » entry removed; the `calendar.menu` entries (« Ressources ») become top-level items after « Planning »; tab labels. `calendarMenu.js` is deleted |
| `services/`, `utils/` | `client/src/services/calendarApi.js`, `client/src/utils/planningTimeline.js` | T | `getPlanningDays` sends `propertyId`; `buildTimeline` keeps the focus day |
| app | `client/src/App.jsx` | T | `/calendar` redirect |
| plugins | `client/src/plugins/linen/LaundryDayCard.jsx`, `client/src/plugins/hourly-resources/PlanningResourceCard.jsx`, `client/src/plugins/hourly-resources/DashboardBookingTile.jsx`, `client/src/plugins/guest-app/PlanningOrderCard.jsx`, `client/src/plugins/sdk/index.js` | T | Dressed by `PlanningLine` (exported through the plugin SDK); the range handed to a `planning.days` loader carries `propertyId`, which the two loaders forward to their endpoints (`client/src/plugins/guest-app/planningOrders.js`, `client/src/plugins/hourly-resources/planningDays.js`) |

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

- The links of an open line (« Ouvrir la fiche », « Ouvrir la préparation », « Fiche client ») are small outlined neutral buttons (`variant="outlined" color="inherit"`) with a start icon — `ArticleOutlinedIcon` for a fiche or a preparation, `PersonOutlineIcon` for the client — aligned with the line's text (no negative margin) (2026-12-28).

Interactive mock-up: section « Planning et calendrier » of `docs/rapports/2026-12-18-etude-ergonomie.html`
(views, filter, role, computer and phone). `DESIGN.md` « Before the PR » applies.

Phone: the tabs and the filter stay in the action bar (filter as an icon opening a menu); a line keeps the
time and the tick on its first row and wraps the grey line; « Occupation » is the day agenda; no horizontal
scroll.

## 7. Test plan

- Server unit: `propertyId` on `/api/planning/days` (stays, option cards, breakfast, blocked rows), `server/src/tests/planning-days-property-filter.unit.test.js` (3 tests); on the plugins' endpoints, `server/src/plugins/hourly-resources/tests/planning-property-filter.unit.test.js` (2 tests) and `server/src/plugins/guest-app/tests/planning-order-cards-property-filter.unit.test.js` (2 tests).
- Client: `PlanningLine` states (tick, fold, keyboard); `PlanningPropertyFilter`; `PlanningPage.views` (tabs, reception, `?vue=`, unknown `?logement=`); `CalendarRedirect`; the agenda's day link; the existing cards' tests rebuilt on the line. Not covered by a client test: the grid cell's day link and note button (E2E only).
- E2E touched: `e2e/specs/planning/`, `e2e/specs/reception/sas-day-window.spec.js`,
  `e2e/specs/calendar/calendar-property-parity.spec.js` (new address), plus one new spec, `e2e/specs/planning/month-to-day-to-tick.spec.js`. Written, not run by the implementer.
- Manual: computer, tablet and phone; reception account; one push link of each kind.

## 8. Out of scope

- The weekly hour grid of the bath (`/resource-planning`) and the fiche's mini strip.
- Any change to what the calendar can do, to the arrival and departure dialogs, to the alerts' rules.
- Printing the planning.

## 9. Open questions

None.
