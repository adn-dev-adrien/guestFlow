# Finance — nights and revenue per platform, month by month (« Plateformes par mois »)

| Field | Value |
|---|---|
| **Status** | Draft |
| **Branch** | `feature/platform-monthly-nights-and-revenue` |
| **Created** | 2026-12-12 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

Validation summary with the interactive mock-up: `docs/specs/2026-12-12-platform-monthly-nights-and-revenue.html`.

---

## 1. Context

The Suivi financier answers « how much, when, compared with last year » for the whole window. Two
places split by channel, both as a single total over a window: the « Canaux » tile of the dashboard
(`finance-dashboard-redesign.md` rule 13: stays, nights, gross, commission, net per platform) and the
« Canal » breakdown of « Profil des séjours » (`stay-profile.md` rule 5). Neither shows **how each
platform weighs month by month**, nor how that month compares with the same month a year earlier.

The operator wants to know, for any exercise including a past one, how many nights each platform sold
and for how much, month by month, against the previous exercise — to judge whether a platform is
gaining or losing ground in a given season.

Decisions taken with Adrien on 2026-12-12 (chat):
- a night belongs to the **month it is slept** (not the attribution date, not the booking day);
- the amount shown is the **net** (« total de séjour » base), with gross and commission in the detail;
- « the year » is the **exercise** of the page's existing selector, past exercises included;
- the view is a **new page** under « Suivi financier ».

## 2. Goal

Under « Suivi financier », a page « Plateformes par mois » shows, for a chosen exercise and logement,
the nights sold and the amount earned by each platform in each month, next to the previous exercise.

## 3. Functional rules

### 3.1 Scope

1. **Exercise and logement.** The page takes `exercice` (default: the current exercise; any exercise
   back to the one holding the earliest stay) and `logement` (« Tous les logements » by default), with
   the dashboard's names, refusals and messages (« Période inconnue. », « Logement inconnu. », 400).
   There is no *Mois* or *Personnalisée* window: the page is the exercise's twelve months.
2. **Stays counted.** `kind = 'reservation'` on a logement. A cancelled stay, a devis and an hourly
   resource session (bain nordique) never count.
3. **Nights in the month they are slept.** Each night `[startDate, endDate)` belongs to the calendar
   month of that night (`financeOccupancy.nightsOf`). A stay from 30 July to 3 August gives 2 nights to
   July and 2 to August. This is independent of the attribution date (`fiscal-year-and-nights-sold.md`
   rule 6) and is the occupancy chart's night count (`finance-dashboard-redesign.md` rule 24), so a
   month's total nights, all platforms, equal that chart's nights sold.
4. **Amount spread over the nights.** A stay's amount is split over its nights in cents, each month
   receiving `amount × nightsInMonth ÷ nights`, the rounding remainder going to the month holding the
   most nights (ties: the earlier month), so the months of a stay add up to its amount exactly. A stay
   of 0 night (same-day, should not exist) gives its whole amount to its arrival month and 0 night.
5. **Net, gross, commission.** Net = « total de séjour » (`finance-overview-rework.md` §3.1: TTC, net
   of the platform commission, caisse interne excluded). Commission = the dashboard's `commissionOf`.
   Gross = net + commission. All three are spread by rule 4. **Tourist tax excluded** (Q5, 2026-12-12):
   a stay's net and gross lose the tourist tax actually inside its total (`stayTouristTaxInTotal`, the
   basket's rule of `stay-profile.md` rule 22), so a platform that collects the tax itself (Airbnb) and
   one that does not are compared on the same footing.

### 3.2 Channels

6. **Rows are the « Canaux » tile's channels** (`bookingChannelOf` → `platformDisplayName`): every own
   channel is one row « Direct » (`isDirectChannel`, never a platform name; Q3, 2026-12-12), every
   other platform one row. A channel with no night in either exercise has no row. Rows are ranked by
   the exercise's net, then nights, descending, then label.
7. **Totals.** Each month carries its total over the channels; the exercise carries each channel's
   total and the grand total. Every total is a sum of cents computed on the server.

### 3.3 Previous exercise

8. **Comparison = the exercise just before**, month for month (July 2026 against July 2025), never a
   free choice (Q4, 2026-12-12).
9. **Comparability** follows the dashboard: a month is compared only when its month one year back is
   on or after the coverage start of the scope (`finance-dashboard-redesign.md` rules 17–18). Otherwise
   `previous: null`, never 0.
10. **Reading of the previous exercise** (Q6, 2026-12-12): a month not yet over is compared with last
    year **as it stood a year ago** (stays created on or before today − 1 year, `yearOverYear
    .lastYearReading`), so a July still being booked is not compared with a complete July.
11. **Change.** Per month and channel, and on the totals: `{ nights: {previous, change, trend},
    net: {previous, change, trend} }` where `change` is the percent of `yearOverYear.change` and
    `trend` `up` / `down` / `stable`; `null` when either side is missing or the previous is 0.
12. **No comparable month** → `comparable: false` and the dashboard's notice « Historique depuis
    <mois> : pas encore d'an dernier à comparer. » (`NoComparisonNotice`).

### 3.4 Page

13. **Menu and route.** « Plateformes par mois », third entry of « Suivi financier » (after « Profil
    des séjours », `order: 17`), route `/finance/plateformes`, admin only (the dashboard's roles).
    `exercice` and `logement` live in the URL.
14. **Measure switch** « Nuits · Montant » (default Nuits) drives the chart and the table's figures.
15. **Chart** « Par mois » (Q1, 2026-12-12): stacked columns, one segment per channel, the months not
    yet over hatched (« à venir, déjà réservé »), the previous exercise's monthly total as a dashed line
    on comparable months — see §6; the server sends the series ready (one per channel, platform
    colour from `constants/`), the previous exercise's monthly total as its own series.
16. **Table** « Détail par plateforme » (Q2, 2026-12-12) — months as rows × channels as columns, a total column and row, the previous
    exercise and the change (§6). A month's cell opens its detail: nights, net, gross, commission, this
    exercise and the previous one.
17. **Percentages in the detail.** A cell's detail also gives, this exercise and the previous one, the
    channel's **share of the month** in nights and in net (`nights ÷ month nights`, `net ÷ month net`),
    and its **commission rate** (`commission ÷ gross`), each to one decimal, with the change in points
    (`+16 pt`). `null` when the month's total is not positive (« — »). *(Open question Q7: also under each
    table cell.)*
18. **Ranking of the platforms.** Panel « Classement des plateformes »: each channel's cumulative total
    over the whole exercise in the selected measure (nights or net) and its **share** — whole percents
    adding up to exactly 100 (largest remainder, `stay-profile.md` rule 9) — ranked by the selected
    exercise, with the change of share in points against the previous exercise.
19. **Several exercises in the ranking.** A switch « 1 exercice · 2 · Tous » shows the selected exercise
    and the ones before it (down to the earliest exercise holding a stay), one column per exercise,
    newest first; the selected exercise drives the rank. The current exercise is labelled « (en cours) »
    and counts only what is already sold: its shares are comparable, its totals are not, and the
    caption says so. Past exercises are read at their final figure. *(Open questions Q8 form, Q9
    default.)*
20. **Empty exercise** → `EmptyState` « Aucune nuit vendue sur l'exercice. », the selectors stay.

**Edge cases:**
- Stay straddling the exercise boundary (30 Sept → 3 Oct with a September closing) → its September
  nights in the old exercise, its October nights in the new one, amount split by rule 4.
- Stay with a refund that made its total negative → a negative amount spread like any other; the
  totals stay exact.
- Platform renamed or merged into « Direct » since last year → each exercise is read with today's
  channel rules: the row is the same on both sides.
- A logement created this year → its previous-exercise cells are `null` (rule 9), not 0.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `routes/` | `finance.js` | T | `GET /platforms-monthly` → controller |
| `controllers/` | `platformMonthlyController.js` | C | Parses `exercice` / `logement`, judges them with `financeDashboardModel.context`, returns the payload or a 400 |
| `models/` | `platformMonthlyModel.js` | C | Loads the two exercises' stays (plus the « as of a year ago » snapshot), commission and channel per stay, calls the pure builder |
| `models/` | `financeDashboardModel.js` | T | Exports `commissionOf` (already defined) for reuse |
| `utils/` | `platformMonthly.js` | C | Pure: spreads nights and cents over months (rule 4), groups by channel, totals, changes, ranking, chart series |
| `utils/` | `yearOverYear.js`, `financeOccupancy.js`, `attributionChannel.js` | — | Reused as is |
| `database.js` | — | — | (none) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `pages/` | `PlatformMonthlyPage.jsx` | C | Selectors, measure switch, chart panel, table panel, URL state |
| `components/` | `PlatformMonthlyChart.jsx` | C | Stacked monthly columns per channel + previous exercise line (Recharts) |
| `components/` | `PlatformMonthlyTable.jsx` | C | Months × channels table (`TableCard` from md), month cards on xs, cell detail |
| `components/` | `PlatformRanking.jsx` | C | Ranking panel: share bars per exercise, ranking table, platform cards on xs, « 1 exercice · 2 · Tous » switch |
| `constants/` | `financeMenu.js` | T | Menu entry (rule 13) |
| `constants/` | `platformMonthly.js` | C | Path and French strings |
| `api.js` | `api.js` | T | `getPlatformsMonthly({ exercice, logement })` |
| `App.jsx` | `App.jsx` | T | Route |

**Component reuse declaration (mandatory):**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `PageActionBar`, `PeriodSelector` (exercise), `Panel`, `TableCard`, `ResponsiveTable`, `YearOverYearBadge`, `NoComparisonNotice`, `EmptyState`, `LoadingState`, `ErrorAlert`, `PlatformChip`, `ChartDataTable` | Same look as « Profil des séjours ». |
| **Created (new generic)** | — | |
| **Specific (kept feature-local)** | `PlatformMonthlyChart`, `PlatformMonthlyTable`, `PlatformRanking` | Their shape (stacked channels + N-1 line, months × channels matrix) exists nowhere else. |

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| GET | `/api/finance/platforms-monthly?exercice=2026&logement=` | — | see below | admin; 400 `{ error }` with the dashboard's messages |

```json
{
  "exercise": { "key": 2026, "label": "Exercice 2025-2026", "from": "2025-10-01", "to": "2026-09-30" },
  "previousExercise": { "key": 2025, "label": "Exercice 2024-2025" },
  "exercises": [{ "key": 2026, "label": "…" }],
  "comparable": true, "notice": null, "empty": false,
  "channels": [{ "key": "airbnb", "label": "Airbnb", "color": "#…" }],
  "months": [{
    "month": "2025-10", "label": "octobre 2025", "short": "oct.", "comparable": true, "over": true,
    "cells": { "airbnb": { "nights": 12, "net": 1043.50, "gross": 1210.00, "commission": 166.50,
                            "previous": { "nights": 9, "net": 820.00, "gross": 950.00, "commission": 130.00 },
                            "change": { "nights": { "change": 33.3, "trend": "up" }, "net": { "change": 27.3, "trend": "up" } } } },
    "total": { "nights": 30, "net": 2600.00, "gross": 2900.00, "commission": 300.00, "previous": { … }, "change": { … } }
  }],
  "totals": { "airbnb": { … }, "all": { … } },
  "ranking": {
    "exercises": [{ "key": 2027, "label": "2026-27", "current": true }, { "key": 2026, "label": "2025-26", "current": false }],
    "rows": [{ "key": "direct", "label": "Direct", "rank": 1,
               "values": { "2027": { "nights": 104, "net": 13812.00, "nightsShare": 37, "netShare": 37 }, "2026": { … } },
               "shareChange": { "nights": 6, "net": 6 } }]
  }
}
```

`&rang=1|2|all` sets how many exercises the ranking carries. Each cell also carries its `share`
(`{ nights, net }` of the month, one decimal) and `commissionRate`, previous exercise included, so the
client never divides.

---

## 5. Data model

None. Read-only over existing columns.

## 6. UI / UX

To be fixed by the mock-up's answers (Q1, Q2). Responsive:
- **lg / md**: chart panel full width, then the table in `TableCard` (months as rows, channels as
  columns, total and N-1 columns on the right); horizontal scroll inside the card only.
- **xs**: chart full width (12 thin columns, labels every 3 months); the table becomes one card per
  month (channels as lines: figure, N-1, change), the month's total in the card header.
- `PageActionBar` title « Plateformes par mois », no Save / Cancel (read-only page); the exercise
  selector and the logement filter in the bar's centre slot, like « Profil des séjours ».

## 7. Test plan

### Server unit tests
- [ ] `tests/platformMonthly.unit.test.js` — rules 3–4 (straddling stay, remainder in cents, 0-night stay), 6 (direct grouping, ranking), 7 (totals exact)
- [ ] `tests/platformMonthly.comparison.unit.test.js` — rules 8–12 (coverage, as-of-a-year-ago, null vs 0, notice)
- [ ] `tests/platformMonthly.ranking.unit.test.js` — rules 17–19 (shares to 100, change in points, exercises back to the earliest, current exercise flag, tourist tax excluded)
- [ ] `tests/platformMonthly.route.unit.test.js` — rule 1 refusals, rule 2 exclusions, admin only

### Client tests
- [ ] `__tests__/PlatformMonthlyPage.render.test.jsx` — measure switch, empty, error, xs cards

### Manual UI verification
- [ ] Happy path on a copy of the production database: exercise 2026-2027, Nuits then Montant, a cell's detail
- [ ] Past exercise selected, then a logement; monthly nights total = occupancy chart's nights sold
- [ ] Mobile ≤ 600 px: month cards, no page-level horizontal scroll

## 8. Out of scope

- Booking pace per platform (booking day) and attribution-date amounts — other questions, other pages.
- Bain nordique and gift vouchers (not nights).
- Export CSV of the table.
- Commission rate per platform over time.

## 9. Open questions

- Q7: percentages — in the cell's detail only, or also under each table cell?
- Q8: ranking — share bars per exercise above the table, or the table alone?
- Q9: ranking on opening — the selected exercise and the previous one, or every exercise?

**Resolved (2026-12-12, mock-up round 1):**
- Q1 chart: stacked columns per platform + previous exercise as a dashed line (rule 15).
- Q2 table: months as rows, platforms as columns; one card per month on a phone (rule 16, §6).
- Q3 own channels: one « Direct » row (rule 6).
- Q4 comparison: always the previous exercise (rule 8).
- Q5 amounts: tourist tax excluded (rule 5).
- Q6 month not yet over: compared with last year as it stood a year ago (rule 10).
- Added by Adrien: a percentage in the detail (rule 17) and a cumulative platform ranking with each one's share, over several exercises (rules 18–19).
