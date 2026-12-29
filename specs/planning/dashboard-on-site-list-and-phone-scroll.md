# Home — who is on site, and a calendar the finger can leave

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `claude/confident-archimedes-oeu7zg` |
| **Created** | 2026-12-28 |
| **Author** | Adrien |
| **Mock-up** | `docs/specs/2026-12-28-dashboard-on-site-and-scroll.html` |
| **Amends** | `specs/planning/dashboard-day-strip-and-key-figures.md` rules 6 and 8, `specs/planning/cumulative-month-calendar.md` rule 20 |
| **Related PR** | (link once opened) |

---

## 1. Context

**The home traps the finger on a phone.** The calendar closing the home (`client/src/pages/Dashboard.jsx`) is a bounded scroll
box as tall as the visible screen (`PHONE_BOX_HEIGHT` in `client/src/components/InfiniteMonthScroller.jsx`, rule 20 of
`cumulative-month-calendar.md`). Once the page is at its bottom, the box covers everything under the page bar: every
swipe lands in it. It loads earlier months without end, so its top is never reached, and `overscroll-behavior: contain`
would not hand the gesture to the page anyway. Nothing above the calendar can be reached again.

**« Sur place » is a dead figure.** The strip says how many people sleep here tonight, not who they are.

## 2. Goal

From any position on the home, the operator can go back up with a finger. From the people count, they reach the
reservation of whoever is on site.

## 3. Functional rules

### 3.A Leaving the calendar (phone)

1. On the home, on `xs`, the calendar box takes **65 % of the height visible under the page bar** instead of all of it: with the
   page at its bottom, the « Aujourd'hui » row and the end of the content above stay on screen, and a swipe there scrolls the page.
2. A browser without `dvh` takes 50vh.
3. Nothing else changes: the bounded box, the loading both ways, `overscroll-behavior: contain` and rules 15-19 and 21 of
   `cumulative-month-calendar.md`. The « Occupation » view of the Planning and `sm+` keep their heights.

### 3.B « Sur place » opens the stays

4. The `guests` entry of `daySummary` gains `stays`: `[{ reservationId, clientName, propertyName, guests }]`, the very stays its
   count adds up (`startDate <= today < endDate`), ordered by property name then id. `clientName` is « last name first name »;
   without either, the iCal summary, else « Réservation #id ». A stay composed over several properties is one entry, named as its
   composer does (« Domaine entier »).
5. **One stay** → a tap on the tile opens its fiche (back returns to the home).
6. **Several stays** → a tap unfolds the list under the strip, a second tap folds it. One row per stay: name, logement, number of
   people. A tap on a row opens its fiche.
7. **No stay** → the tile is static.
8. **Reception** has no fiche: the server sends it no `stays` and its tile stays static.
9. The three other tiles stay static.

**Edge cases:**
- A stay whose party is not filled in is listed with « 0 pers. »; the tile opens even when the count is 0 but a stay is in progress.
- A stay leaving today is not listed, as it is not counted (rule 7 of `dashboard-day-strip-and-key-figures.md`).
- The day is reloaded with a single stay left while the list is open → the list closes.
- A long name wraps; no horizontal scroll on `xs`.

---

## 4. Architecture

No file moves between components; a created file is added to `docs/architecture/model.mjs`.

### 4.1 Server side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| models | `server/src/domains/calendar/models/planningDaysModel.js` | T | `inHouseStaysOn(date)`: the stays behind `inHouseOn`, same filter, with names and party. |
| utils | `server/src/domains/calendar/utils/daySummary.js` | T | Shapes `stays` on the `guests` entry (rule 4). |
| controllers | `server/src/domains/calendar/controllers/planningController.js` | T | Passes the stays with composed labels; none for reception (rule 8). |
| tests | `server/src/tests/day-summary-on-site-stays.unit.test.js` | C | Rules 4 and 8. |

### 4.2 Client side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| pages | `client/src/pages/Dashboard.jsx` | T | Passes `onOpenStay` to the strip and the phone height to the calendar. |
| components | `client/src/components/DaySummaryStrip.jsx` | T | « Sur place » opens the fiche or the list (rules 5-9). |
| components | `client/src/components/OnSiteStaysList.jsx` | C | The unfolded rows (rule 6). |
| components | `client/src/components/SelectableTile.jsx` | T | Optional `actionName`: the button's accessible name; such a tile takes the static anatomy (aligned in the row) and a keyboard focus ring. Other users unchanged. |
| components | `client/src/components/CumulativeMonthCalendar.jsx`, `client/src/components/InfiniteMonthScroller.jsx` | T | Forward an optional phone height; default unchanged (rules 1-3). |

**Component reuse:** consumed `SelectableTile`, `Panel`. Specific: `OnSiteStaysList` (a stay of the day summary, home only).

### 4.3 API contract

`GET /api/planning/today`, `daySummary` entry `guests` →
`{ "key": "guests", "label": "Sur place", "count": 7, "caption": "personnes ce soir", "stays": [{ "reservationId": 12, "clientName": "Dupont Jean", "propertyName": "Granja", "guests": 5 }] }`.
`stays` is absent for reception.

## 5. Data model

No schema change.

## 6. UI / UX

See the mock-up. The list is a panel across the strip's width, under it, at every breakpoint; rows are at least 44 px high and are
buttons. The tile announces « Sur place : ouvrir la réservation » with one stay, « afficher / masquer le détail » with several.
The page bar is unchanged.

## 7. Test plan

- Server: stays equal the count's people; order; name fallbacks; composed stay in one entry; leaving today out; nothing for reception;
  a real privatization listed once as « Domaine entier » (`server/src/plugins/domain-privatization/tests/domain-privatization-on-site-stay.unit.test.js`).
- Client: `DaySummaryStrip.on-site.test.jsx` — 0, 1 and several stays, fold, row click, no `stays`; the phone height reaches the
  scroller on the home only (`client/src/pages/__tests__/Dashboard.phone-calendar.test.jsx`); from the home, the only stay opens with the way back
  (`client/src/pages/__tests__/Dashboard.on-site-stay.test.jsx`).
- Browser, done 2026-12-29 (Chromium, simulated touch) at 390 px: page at its bottom, a swipe above the box brings the strip back; a swipe in the box still scrolls
  the months. 900 and 1280 px: calendar unchanged. To confirm on the operator's own phone after install.

## 8. Out of scope

The « Occupation » view of the Planning, clicks on the other tiles, the fiche itself.

## 9. Open questions

None. **Resolved 2026-12-28** (mock-up): leaving the calendar → a shorter box; the list → unfolded under the strip.
