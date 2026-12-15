# Finance — nights and revenue per platform, month by month (« Plateformes par mois »)

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/platform-monthly-nights-and-revenue` |
| **Created** | 2026-12-12 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

> 2026-12-15: amended by specs/accounting/finance-channels-and-stays.md — the page « Plateformes par mois » is replaced by « Canaux et séjours » (`client/src/pages/ChannelsAndStaysPage.jsx`), which adds the measures « Séjours » and « Panier moyen » and « Répartition des séjours ».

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
   Gross = net + commission. Net and commission are spread by rule 4 in cents and each month part's gross is the sum of its two parts, so a month's gross is always its net plus its commission to the cent. **Tourist tax excluded** (Q5, 2026-12-12):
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
    > 2026-12-15: amended by specs/accounting/finance-channels-and-stays.md rules 1 and 2 — the exercise's totals compare the months up to and including the current one, on both sides.

### 3.3 Previous exercise

8. **Comparison = the exercise just before**, month for month (July 2026 against July 2025), never a
   free choice (Q4, 2026-12-12).
9. **Comparability** follows the dashboard: a month is compared only when its month one year back is
   on or after the coverage start of the scope (`finance-dashboard-redesign.md` rules 17–18). Otherwise
   `previous: null`, never 0.
10. **Reading of the previous exercise** (Q6, 2026-12-12): a month not yet over is compared with last
    year **as it stood a year ago** (stays created on or before today − 1 year, `yearOverYear
    .lastYearReading`), so a July still being booked is not compared with a complete July.
    > 2026-12-14: amended by specs/accounting/finance-last-year-whole-exercise.md rule 1 — last year's months are read final on every comparable month; the `asOf` flag of a month and of the ranking's `change` is gone, and the « à la même date » wording with it.
11. **Change.** Per month and channel, and on the totals: `{ nights: {previous, change, trend},
    net: {previous, change, trend} }` where `change` is the percent of `yearOverYear.change` and
    `trend` `up` / `down` / `stable`; `null` when either side is missing or the previous is 0.
12. **No comparable month** → `comparable: false` and the dashboard's notice « Historique depuis
    <mois> : pas encore d'an dernier à comparer. » (`NoComparisonNotice`).

### 3.4 Page

13. **Menu and route.** « Plateformes par mois », third entry of « Suivi financier » (after « Profil
    des séjours », `order: 17`), route `/finance/plateformes`, admin only (the dashboard's roles).
    `exercice` and `logement` live in the URL.
    > 2026-12-15: amended by specs/accounting/finance-channels-and-stays.md rule 11 — « Plateformes par mois » has no menu entry or route of its own: `/finance/plateformes` redirects to « Canaux et séjours » (`/finance/canaux`, order 15).
14. **One figure, one place** (Adrien, 2026-12-12): no figure appears twice on the page. Hence no
    key-figure tiles (the ranking carries the exercise's total and its leader), no « Exercice » total
    row in the table (the ranking carries each channel's exercise total), no figure written on the
    chart and no tooltip (the table carries them), and a detail that lists only what its cell does not
    show. The page has one monthly chart, plus the year view of rule 16b.
15. **Measure switch** « Nuits · Montant » (default Nuits) drives the ranking, the chart and the table's
    cells; the detail gives the other measure.
16. **Ranking first — « Classement par exercice »** (Q8, Q9, 2026-12-12). Grouped **by exercise**, the
    platforms inside each group:
    - group header: the exercise's label (« · en cours » for the current one), its total in the
      measure, and its change against the previous exercise — for the current exercise on the months
      already comparable, last year read as it stood a year ago (rule 10), labelled « vs 2025-26 à la
      même date »; « pas d'an dernier » without a comparable month;
    - one row per channel with a stay, ranked by the exercise's total in the measure: rank, channel,
      total, **share** (a bar in the channel's colour and its whole percent; the shares of a group add
      up to exactly 100, largest remainder as `stay-profile.md` rule 9), and the change of share in
      points against the previous exercise's final shares (« +7 pt »; none for the oldest exercise);
    - a switch « 1 exercice · 2 · Tous » (default 2): the selected exercise, then the ones before it,
      down to the earliest exercise holding a stay, newest first;
    - caption: the measure, « parts arrondies pour faire 100 % », and, when a shown exercise has months not
      yet over, that it counts only what is already sold;
    - a header row under each group's title: « Plateforme · Nuits|Net · Part · vs <exercice précédent> » (the
      last only when a row carries a change of share), hidden on a phone;
    - the change of share is in whole points (« +7 pt ») since the shares are whole percents;
    - a group with no change in its header says why, from the server: « pas de mois comparable » when the
      previous exercise exists in the data but no month compares, « pas d'an dernier » only when there is no
      previous exercise in the data;
    - sub-precision (negative total): a channel whose exercise total in the measure is negative (a refund)
      has no share (« — »); the shares are computed over the other channels of the group and still add up
      to exactly 100.
    > 2026-12-15: amended by specs/accounting/finance-channels-and-stays.md rules 1, 2 and 13 — the ranking's change and each channel's share points read the months up to the current one; the measures are Nuits · Séjours · Montant · Panier moyen.
16b. **Year view** (Adrien, 2026-12-12): at the top of the ranking panel, a small chart with **one
    stacked column per exercise shown** (oldest left), each segment a channel's cumulative total over
    the exercise in the measure, stacked in the monthly chart's order (the selected exercise's ranking); the part
    from months not yet over is hatched, whichever exercise it belongs to. Its legend only carries the hatch
    item (« Déjà vendu, à venir ») when hatching is present: the channels' colours are the monthly chart's legend. Axis only, no figure on it (the groups below carry them, rule 14); it follows
    the « 1 exercice · 2 · Tous » switch.
17. **Chart « Par mois »** (Q1, 2026-12-12): stacked columns, one segment per channel in the ranking's
    order, the months not yet over hatched (« Déjà vendu, à venir »), the previous exercise's monthly
    total as a dashed line on comparable months. Axis and legend only; its `aria-label` points to the
    table for the figures.
18. **Table « Détail par mois »** (Q2, Q7, 2026-12-12): months as rows × channels as columns (ranking's
    order); each cell shows the value in the measure and, under it, the channel's **share of the
    month** (whole percent); then the month's total, the previous exercise's same month (rule 10) and
    the change. A month not yet over carries « à venir ». No total row. Month labels leave the server
    capitalised (« Octobre 2026 »). A cell whose value is 0 reads « — » with no share line; on a phone a
    month's card lists only the channels with a value that month, or « Aucune nuit » / « Aucun montant » (by
    measure) when it has none.
19. **Detail of a cell** (tap or click, one open at a time, the cell marked open; on desktop under the
    table, on a phone inside the month's card under the tapped line). It shows only what the cell does
    not: the other measure, the gross paid by the guest, the commission and its rate, the net per
    night; then « Face à <mois N-1> » (« , à la même date » for a month not yet over): nights, net,
    share of the month in nights and in net, commission rate — each with its change (percent for
    figures, points for shares and rate). « Pas de <mois N-1> à comparer. » when not comparable. The open
    cell carries `aria-controls` = the detail's id; the focus moves to the detail's heading when it opens, and
    Escape (or the cell again) closes it, Escape returning the focus to the cell.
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
| `server/src/domains/finance/routes/` | `server/src/domains/finance/routes/finance.js` | T | `GET /platforms-monthly` → controller |
| `server/src/domains/finance/controllers/` | `server/src/domains/finance/controllers/platformMonthlyController.js` | C | Parses `exercice` / `logement`, judges them with `financeDashboardModel.context`, returns the payload or a 400 |
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/platformMonthlyModel.js` | C | Loads the two exercises' stays (plus the « as of a year ago » snapshot), commission and channel per stay, calls the pure builder |
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/financeDashboardModel.js` | T | Exports `commissionOf` (already defined) for reuse |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/platformMonthly.js` | C | Pure: spreads nights and cents over months (rule 4), groups by channel, totals, changes, ranking, chart series |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/yearOverYear.js`, `server/src/domains/finance/utils/financeOccupancy.js`, `server/src/domains/reservations/utils/attributionChannel.js` | — | Reused as is |
| `server/src/database.js` | — | — | (none) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/ChannelsAndStaysPage.jsx` (was `PlatformMonthlyPage`) | C | Selectors, measure switch, ranking / chart / table panels, URL state (`exercice`, `logement`) |
| `client/src/components/` | `client/src/components/PlatformMonthlyChart.jsx` | C | Stacked monthly columns per channel + previous exercise line (Recharts); also exports the legend and hatch helpers the ranking's year view reuses |
| `client/src/components/` | `client/src/components/PlatformMonthlyTable.jsx` | C | Months × channels table (`TableCard` from md), month cards on xs, cell detail |
| `client/src/components/` | `client/src/components/PlatformRanking.jsx` | C | Ranking panel: year view chart (rule 16b), exercise groups with share bars, « 1 exercice · 2 · Tous » switch |
| `client/src/constants/` | `client/src/constants/financeMenu.js` | T | Menu entry (rule 13) |
| `client/src/constants/` | `client/src/constants/platformMonthly.js` | C | Path and French strings |
| `client/src/constants/` | `client/src/constants/roles.js` | T | `ROUTE_ROLES['/finance/plateformes']` = admin |
| `client/src/utils/` | `client/src/utils/platformMonthlyFormat.js` | C | Display formatting only (measure values, whole-percent share, axis ticks, short exercise label) |
| `client/src/services/financeApi.js` | `client/src/services/financeApi.js` | T | `getPlatformsMonthly({ exercice, logement })` |
| `client/src/App.jsx` | `client/src/App.jsx` | T | Route |

**Component reuse declaration (mandatory):**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `PageActionBar`, `SegmentedSelect`, `Panel`, `TableCard`, `ResponsiveTable`, `YearOverYearBadge`, `NoComparisonNotice`, `EmptyState`, `LoadingState`, `ErrorAlert`, `PlatformChip`, `ChartDataTable` | Same look as « Profil des séjours ». |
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
    "month": "2025-10", "label": "Octobre 2025", "short": "oct.", "comparable": true, "over": true,
    "cells": { "airbnb": { "nights": 12, "net": 1043.50, "gross": 1210.00, "commission": 166.50,
                            "previous": { "nights": 9, "net": 820.00, "gross": 950.00, "commission": 130.00 },
                            "change": { "nights": { "change": 33.3, "trend": "up" }, "net": { "change": 27.3, "trend": "up" } } } },
    "total": { "nights": 30, "net": 2600.00, "gross": 2900.00, "commission": 300.00, "previous": { … }, "change": { … } }
  }],
  "totals": { "airbnb": { … }, "all": { … } },
  "ranking": {
    "exercises": [{ "key": 2027, "label": "Exercice 2026-2027", "current": true,
                   "total": { "nights": 289, "net": 37174.00 }, "change": { "nights": 25.1, "net": 26.0, "asOf": true } }],
    "rows": [{ "key": "direct", "label": "Direct", "rank": 1,
               "values": { "2027": { "nights": 104, "net": 13812.00, "nightsShare": 37, "netShare": 37 }, "2026": { … } },
               "shareChange": { "nights": 6, "net": 6 } }]
  }
}
```

`&rang=1|2|all` sets how many exercises the ranking carries (default `2`; anything else is refused with `Classement inconnu.`, 400).

**As built** (the sketch above is indicative; the payload the code serves differs on these points, which the
client relies on):
- channel keys are the « Canaux » tile's (`direct`, `platform:airbnb`), not bare slugs;
- the payload also carries `propertyId` and `properties` (the logement selector), and each month carries
  `previousLabel` (« octobre 2025 », lowercase: it sits inside a sentence), `asOf` (read as it stood a year ago) and `over`;
- a cell carries `commissionRate`, `netPerNight`, `share`, `previous` (same figures plus its `share`) and
  `change`: `{ nights, net }` as `{ previous, change, trend }` and `points: { shareNights, shareNet,
  commissionRate }`; a month's `total` has the same shape without `share`; `totals` is keyed by channel and
  `all`;
- `ranking` is `{ series, exercises, yearView }`: `series` the channels of the ranking with their colour;
  `exercises[]` one group per exercise shown, newest first — `{ key, label, current, ahead (a month of it is not yet over), changeNote (why `change` is null), previousLabel, total:
  { nights, net }, change: { nights, net, asOf } | null, rows: { nights: [...], net: [...] } }`, each row
  `{ key, label, color, rank, nights, net, share, shareChange }` already ranked for its measure (the client
  never sorts); `yearView[]` one column per exercise, oldest first, `segments[channelKey][measure] =
  { done, pending }`. Each cell also carries its `share`
(`{ nights, net }` of the month, one decimal) and `commissionRate`, previous exercise included, so the
client never divides.

---

## 5. Data model

None. Read-only over existing columns.

## 6. UI / UX

Reference: `docs/specs/2026-12-12-platform-monthly-nights-and-revenue.html` (approved 2026-12-12).
Order of the page: page bar → « Classement par exercice » (year view, then the exercise groups) → « Par mois » → « Détail par mois ».
- **lg / md**: panels full width (`max-width: 1240`). Ranking rows on one line (rank, channel, total,
  share bar + %, change). Table in `TableCard`, horizontal scroll inside the card only, month column
  sticky.
- **xs**: page bar controls stacked full width; ranking rows on two lines (rank, channel, total,
  change / share bar + %); chart 200 px high, month labels every 3 months; the table becomes one card
  per month (header: month, total, change; one 44 px line per channel: value + share; the detail opens
  inside the card).
- `PageActionBar` title « Plateformes par mois », no Save / Cancel (read-only page). Exercise, logement and
  the « Nuits · Montant » switch sit in a toolbar right under the bar (the bar's centre slot is hidden on a
  phone), like « Profil des séjours ».
- Loading: a skeleton per panel (also on every reload — exercise, logement, ranking range — never the previous figures); load error: `ErrorAlert` with retry under the toolbar, which is kept (Exercice, Logement, Nuits · Montant) from the last answer.
- Ranking row on xs: line 1 = rank, platform, total, change of share; line 2 = share bar and percent.

## 7. Test plan

### Server unit tests
- [x] `tests/platformMonthly.unit.test.js` (8) — rules 3–7 (straddling stay, remainder in cents, 0-night stay, tourist tax, direct grouping, ranking, totals exact)
- [x] `tests/platformMonthly.comparison.unit.test.js` (6) — rules 8–12 (coverage, as-of-a-year-ago, null vs 0, notice)
- [x] `tests/platformMonthly.ranking.unit.test.js` (9) — rules 16, 16b, 18–19 (shares to 100, change in points, group change « à la même date », exercises back to the earliest, current exercise flag, year view, cell share and detail figures, one colour per channel)
- [x] `tests/platformMonthly.route.unit.test.js` (5) — rule 1 refusals, rule 2 exclusions, rule 13 admin only, rule 20 empty exercise
- [x] `tests/platformMonthly.precision.unit.test.js` (9) — rule 4 gross to the cent, rule 3 exercise boundary, rule 2 bath sessions, rule 16 negative share and group header note, rule 16b hatch on any exercise, rule 18 labels, rule 10 tracking start

### Client tests
- [x] `pages/__tests__/PlatformMonthlyPage.render.test.jsx` (12) — rules 1, 12, 14–20: measure switch, ranking groups and switch, year view, chart, table, cell detail, empty, error, xs cards
- [x] `pages/__tests__/PlatformMonthlyPage.precision.test.jsx` (9) — §6 toolbar kept on error and skeleton on reload, rule 16 header row / whole points / group note / xs layout, rule 16b legend and caption, rules 18–19 empty cells, phone cards, detail focus
- [x] `constants/__tests__/financeMenu.platform-monthly.test.js` (1) — rule 13; `__tests__/api.platform-monthly.test.js` (1) — query parameters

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

None.

**Resolved (2026-12-12, implementation):**
- Two stays on the same night of a logement (an iCal duplicate) count one night, as the occupancy chart does
  (rule 3's equality with that chart); the amount of the duplicated stay is still spread over its own nights.
- A channel has a row when it sold a night **or** carries an amount in either exercise, so a 0-night stay's
  amount (rule 4) is never dropped from the totals.
- A month not over reads last year as it stood a year ago only when that snapshot is known (tracking start
  reached); otherwise it has no comparison (`previous: null`), as the dashboard does.
  > 2026-12-14: amended by specs/accounting/finance-last-year-whole-exercise.md rule 1 — superseded: a comparable month reads last year final, over or not.

**Resolved (2026-12-12, mock-up round 2):**
- Q7 percentages: under each table cell (share of the month) and in the detail against last year (rules 18–19).
- Q8 ranking: one share bar per platform inside each exercise group (rule 16), replacing the stacked bar + table that showed the same shares twice.
- Q9 ranking on opening: the selected exercise and the previous one, switch « 1 exercice · 2 · Tous » (rule 16).
- Added by Adrien: ranking grouped by exercise with the platforms inside; one monthly chart; no figure shown twice (rule 14).
- Added by Adrien at approval: a small year view, one stacked column per exercise (rule 16b).

**Resolved (2026-12-12, mock-up round 1):**
- Q1 chart: stacked columns per platform + previous exercise as a dashed line (rule 15).
- Q2 table: months as rows, platforms as columns; one card per month on a phone (rule 16, §6).
- Q3 own channels: one « Direct » row (rule 6).
- Q4 comparison: always the previous exercise (rule 8).
- Q5 amounts: tourist tax excluded (rule 5).
- Q6 month not yet over: compared with last year as it stood a year ago (rule 10).
- Added by Adrien: a percentage in the detail and a cumulative platform ranking with each one's share, over several exercises (now rules 16, 18–19).
