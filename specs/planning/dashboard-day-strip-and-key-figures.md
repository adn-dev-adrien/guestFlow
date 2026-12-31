# Home — folded stay detail, « Aujourd'hui » strip and two key figures

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/dashboard-day-strip-and-pace-exercise` |
| **Created** | 2026-12-27 |
| **Author** | Adrien |
| **Mock-up** | `docs/specs/dashboard-notes-and-key-figures.html` |
| **Related PR** | (link once opened) |

---

## 1. Context

On the home (`client/src/pages/Dashboard.jsx`), a stay's tile draws its whole detail under the line — beds, options and the
note in full. A note can hold a pasted platform message (821 characters on one live stay): one tile then fills the screen.
Nothing on the home says who is on site: a stay in progress shows only in the calendar at the bottom. And the home carries
no figure since the KPI tiles left it (`specs/planning/shell-and-home-day-first.md` decision 1, 2026-10-19).

Benchmark (HippoCamp survey of 2026-11-05, Cloudbeds, Smoobu): the first page answers « who arrives, who leaves, who is
here » in counts, and shows a couple of month figures; HippoCamp buries them under fourteen blocks, which we do not copy.

## 2. Goal

The operator reads the day in four counts, opens a stay's detail only when needed, and sees two figures of the month
without opening the Suivi financier.

## 3. Functional rules

Decisions of 2026-12-27 (the mock-up's four questions): whole detail folded · strip with four counts · « Encaissé ce mois »
and « Occupation du mois » · figures at the top.

### 3.A Folded stay detail

1. On the home, a stay tile's detail (beds, options and resources, note) is **folded by default** for every role. The summary row under the line — one 44 px button across the tile, a chevron at its end —
   opens and closes it (`aria-expanded`, `aria-controls`); the
   summary row names what the detail holds, from what the stay has, in this order: « Lits », « options », « note »
   (e.g. « Lits, options, note »; « Options » alone). A stay with none of the three has no row.
2. The rest of the line still opens the fiche (admin); reception keeps its line-wide fold (unchanged).
3. What asks for action stays visible on the closed tile: the « Caution » badge and the collection status
   (`CollectionStatusCell`, `specs/planning/dashboard-collection-alert.md`) are not folded.
4. Open, the note keeps its line breaks (`white-space: pre-line`) and wraps anywhere.
5. The fold state is local to the tile and is not kept across a reload. The Planning page's lines are unchanged.

### 3.B « Aujourd'hui » strip

6. `GET /api/planning/today` adds `daySummary`, four counts in this order, each `{ key, label, count, caption }`, every word
   written by the server:
   - `arrivals` « Arrivées » — today's stay arrivals; caption « N faite(s) · N à venir », « toutes faites » when none is
     left, « aucune » at 0.
   - `departures` « Départs » — same recipe on today's stay departures (« N fait(s) · N à venir », « tous faits », « aucun »).
   - `inHouse` « Séjours en cours » — live stays occupying tonight (`startDate <= today < endDate`); caption
     « sur N logement(s) » (the active properties).
   - `guests` « Sur place » — the people of those stays (adults + children + teens + babies); caption « personne(s) ce soir ».
     Amended 2026-12-28: this entry also carries `stays`, see `specs/planning/dashboard-on-site-list-and-phone-scroll.md` rule 4.
7. The counts read stays only (`kind = 'reservation'`, not cancelled, not superseded); a plugin's events (the bath) are
   not counted. An arrival or departure counted is one drawn in « Événements à venir » for today — the two never disagree.
8. The strip carries no amount: reception sees it. It is drawn right under the page bar, above the pinned subjects; four
   tiles in one row from `sm`, two per row on `xs`. Tiles are static (no click).
   Amended 2026-12-28: « Sur place » opens the stays, see `specs/planning/dashboard-on-site-list-and-phone-scroll.md` rules 5-9.
9. A tick on a tile (« Arrivé », « Parti ») updates the strip from the next load, like the list's order (existing rule 13
   of `dashboard-upcoming-events`).

### 3.D « Séjours en cours » (added 2026-12-28)

14. `GET /api/planning/today` adds `inProgress`: the stays begun **before** today and leaving **after** it
    (`startDate < today < endDate`, same stay filter as rule 7), the soonest departure first, each
    `{ key, untilLabel, reservation }` (`untilLabel` « jusqu'au <day> », written by the server). A stay arriving or leaving
    today is not in it: it is already a tile of « Événements à venir ». On the home, the section « Séjours en cours » is
    drawn right after « Événements à venir », in the same tile format (`DayEventTile`, kind `stay`, no tick), only when
    `inProgress` is not empty; a tile opens the stay's fiche (admin), reception's tiles open nothing. The strip's tiles stay
    static (rule 8), except « Sur place », which lists everyone here tonight, today's arrivals included
    (`dashboard-on-site-list-and-phone-scroll.md` rules 4-9).

> **Sans test** — no behaviour of its own: the strip is rebuilt by every load of `GET /api/planning/today` (rule 6, tested) and nothing updates it in between.

### 3.C Key figures

10. `GET /api/dashboard/key-figures` (same guard as `GET /api/finance/dashboard`) returns two figures of the **current
    calendar month**, all logements: `{ month, figures: [{ key, label, value, format, caption, comparison, href }] }`.
    - `collectedMonth` « Encaissé ce mois » — `format: 'amount'`; the Suivi financier's « Encaissé » tile on the month window.
    - `occupancyMonth` « Occupation du mois » — `format: 'percent'`; the Suivi financier's occupancy on the month window;
      caption « N nuits sur M ».
    `comparison` is the Suivi financier's year-over-year for that figure (`{ change, previous, unit }`, or null
    when not comparable). `href` opens `/finance` on that month.
11. **One source:** each value equals, to the cent, what `GET /api/finance/dashboard` answers for the same month; the
    endpoint calls the finance dashboard model, it recomputes nothing.
12. The row is drawn under the strip, two tiles side by side on every width, only for a user who may open the Suivi
    financier and never for reception. A tile is a link to its `href`, named « <label> : <value> ».
13. Loading → two skeleton tiles; a load error → an `ErrorAlert` with « Réessayer » in the row's place; the day's lists do
    not wait for it.

**Edge cases:**
- No event today → strip at « 0 · aucune » / « 0 · aucun », in-house counts still drawn.
- A stay leaving today is not « en cours » tonight; one arriving today is.
- First month with no year-earlier data → figure without pill.
- Note of 2 000 characters, name of 60 → the tile wraps, no horizontal scroll on `xs`.

---

## 4. Architecture

### 4.1 Server side

| Layer | File | New (N) / Touched (T) | Responsibility |
|---|---|---|---|
| utils | `server/src/domains/calendar/utils/daySummary.js` | N | Pure: the four counts and their captions from today's stay events and tonight's stays (rules 6-7). |
| controllers | `server/src/domains/calendar/controllers/planningController.js` | T | `today()` adds `daySummary` and `inProgress` (rule 14). |
| models | `server/src/domains/calendar/models/planningDaysModel.js` | T | `inProgressOn(date)` (rule 14), `inHouseOn(date)` (stays occupying the night and their people) and `propertyCount()`, on the same `read_reservations` filter as the day's arrivals and departures. |
| controllers | `server/src/domains/dashboard/controllers/keyFiguresController.js` | N | Rule 10-11: asks the finance dashboard model for the month window and shapes the two figures. |
| routes | `server/src/domains/dashboard/routes/dashboard.js` | T | `GET /key-figures`, finance guard. |
| tests | `server/src/tests/day-summary.unit.test.js`, `server/src/tests/dashboard-key-figures.unit.test.js`, `server/src/tests/dashboard-stays-in-progress.unit.test.js` | N | Counts, captions, plural, edge cases; equality with the finance dashboard payload. |

### 4.2 Client side

| Layer | File | New (N) / Touched (T) | Responsibility |
|---|---|---|---|
| pages | `client/src/pages/Dashboard.jsx` | T | Strip and key figures above the pinned subjects; « Séjours en cours » right after « Événements à venir » (rule 14). |
| components | `client/src/components/DaySummaryStrip.jsx` | N | The four static tiles (`SelectableTile` without `onClick`). |
| components | `client/src/components/StaysInProgressList.jsx` | N | Rule 14: « Séjours en cours », one `DayEventTile` per stay, nothing when empty. |
| components | `client/src/components/DashboardKeyFigures.jsx` | N | Loads and draws the two tiles (`SelectableTile`, `LoadingState`, `ErrorAlert`). |
| components | `client/src/components/PlanningLine.jsx` | T | `detailSummary` prop: with an `onClick`, the detail folds behind a summary row and its own chevron button; `status` prop: what asks for action, drawn under the line and never folded. |
| components | `client/src/components/StayEventBody.jsx`, `client/src/components/DayEventTile.jsx` | T | Pass the summary words; collection status passed as `status`, outside the fold (rule 3). |
| services | `client/src/services/dashboardApi.js` | T | `getKeyFigures()`. |
| constants | `client/src/constants/planningCopy.js` | T | « Lits », « options », « note » summary words. |

### 4.3 API contract

`GET /api/planning/today` → adds
`"daySummary": [{ "key": "arrivals", "label": "Arrivées", "count": 2, "caption": "0 faite · 2 à venir" }, …]`.

`GET /api/dashboard/key-figures` →
`{ "month": "2026-12", "figures": [{ "key": "collectedMonth", "label": "Encaissé ce mois", "value": 3420.5, "format": "amount",
"caption": "", "comparison": { "change": 18, "previous": 2898.2, "unit": "percent" }, "href": "/finance?…" }, …] }`.

## 5. Data model

No schema change.

## 6. UI / UX

See the mock-up. Mobile: strip two tiles per row, key figures two per row, the fold's chevron a 44 px target; the open
note wraps, never scrolls sideways.

## 7. Test plan

- Server: `dashboard-stays-in-progress.unit.test.js` (rule 14: window, order, today's arrivals and departures out); `day-summary.unit.test.js` (counts, done / remaining captions, plurals, leaving-today not in house, cancelled
  ignored); `dashboard-key-figures.unit.test.js` (values equal the finance dashboard's on the month window, guard, no
  comparison).
- Client: `StayEventBody.folded-detail.test.jsx` (folded by default, chevron opens, line click still opens the fiche,
  caution and collection visible closed); `DaySummaryStrip.test.jsx`; `StaysInProgressList.test.jsx` (empty → nothing, click opens the fiche); `DashboardKeyFigures.test.jsx` (skeleton, error +
  retry, href); `Dashboard` reception test: strip shown, no key figures call.
- E2E: none reads a home tile's detail; no spec changed.
- Manual at 390 / 900 / 1280: a 800-character note folded then open; reception account; month with no last year.

## 8. Out of scope

Weather, shortcuts, « dernières réservations », a 7-day occupancy forecast, a choice of figures per user, any change to
the Planning page's lines or to the Suivi financier's own tiles.

## 9. Open questions

None. **Resolved 2026-12-27** (mock-up): note → whole detail folded; strip → four counts; figures → « Encaissé ce mois » +
« Occupation du mois »; place → at the top.
