# Finance — revenue by month of the stay's nights

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/finance-revenue-by-stay-night` |
| **Created** | 2026-12-14 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Mock-up** | `docs/specs/2026-12-14-finance-revenue-by-stay-night.html` |

---

## 1. Context

« Revenu par mois » on the Suivi financier (`finance-dashboard-redesign.md` rules 22, 44) attaches each
stay to **one** month: its attribution date — the day its solde was collected, else its departure
(`fiscal-year-and-nights-sold.md` §3.2, cash basis). A stay paid in June for an August week shows in June;
a 29 January → 3 February stay shows whole in one month. The chart answers « when did the money come
in », not « which month did I earn it in ».

The app already has a night split — `bookingPace.spreadOverNights`, « the one night split of the app »,
read by the booking pace (rule 3) and by the dashboard's revenue per night and RevPAR (rule 53) — but it
spreads the total **evenly** over the nights. The engine prices every night on its own (season, weekend,
holiday), and the save stores that price per night in `reservation_nights`. A stay whose Friday and
Saturday cost twice the Sunday is split as if every night cost the same.

## 2. Goal

See, month by month, the revenue of the nights actually spent in that month: a stay over two months
gives each month the revenue of its own nights, at the price the engine gave each night.

## 3. Functional rules

**The split**

1. **Revenue of a month by stay night** = for each live stay with an amount, its « total de séjour »
   without its tourist tax (rule 53's amount: net of platform commission, options and resources
   included, caisse interne excluded), **split over its nights in proportion to the engine's price of
   each night** (`reservation_nights.price`), the share of its nights falling in the month (Q2).
2. **Weights are valid** when the stored nights are exactly the stay's nights (same count, same dates,
   `startDate` … `endDate − 1`) and their sum is > 0. Otherwise — no stored nights (iCal imports, old
   fiches), dates moved without re-pricing, all nights at 0 € — the stay is split **evenly**, as today (Q3).
3. A stay without a night (same-day) counts whole in the month it starts (unchanged).
4. Rounding: each stay's share per month is computed unrounded; each month's total is rounded to the
   cent once. The months of an exercise add up to the stays' amounts to within a cent per month.
5. Cancelled stays are left out, as in rule 53: their retained amounts have no night (they stay on
   « Indemnités d'annulation » and in the cash view).

**The chart**

6. « Revenu par mois » gains a two-way switch **« Date de paiement » / « Date de séjour »** (Q1, Q6).
   « Date de paiement » is the current chart, untouched. « Date de séjour » draws the same exercise
   months with rule 1's figures.
7. Same page logic as every other figure: the exercise selector picks the months; a month or custom
   window highlights its months (existing band); the logements strip filters the stays (rule 3 of the
   dashboard).
8. In « Date de séjour », a month's column is stacked **nights already spent** (sapin) / **nights to
   come** (miel profond), cut at today — the night of today counts as « à venir ».
9. Last year: the dashed line of `finance-ht-collection-and-last-year-line.md`, computed the same way
   on last year's stays, with the same comparability rules (rule 33's « as it stood » / « final »). No
   comparable month → gap in the line.
   > 2026-12-14: amended by specs/accounting/finance-last-year-whole-exercise.md rule 1 — last year is read « final » on every comparable month; the « as it stood » reading is gone from the dashboard.
10. Tooltip: « Août 2026 : 11 938 € (dont 3 120 € à venir) », then « Août 2025 : 10 410 € ». Month
    totals above the columns from the same `labelRevenueMonths` as the cash view.
11. The caisse interne hatched segment is drawn in « Date de paiement » only.
12. The switch lives in the URL (`?revenu=sejour`, absent = date de paiement), so the back button
    restores it (dashboard rule 4). Default: « Date de paiement » (Q4) — the hero and tiles above it are
    on the cash basis too.

**Consistency**

13. `spreadOverNights` takes the weights (rule 2's validity, even split otherwise), so revenue per
    night, RevPAR (dashboard rule 53) and the booking pace « CA des nuits » (pace rule 3) read the same
    weighted split — one night split in the app, as its comment already promises (Q5). Their
    definitions' wording « chaque séjour réparti sur ses nuits » gains « au prix de chaque nuit ».
14. **Activity entries have no night** (review 2026-12-14): the plugins' activity cards (bath sessions,
    gift vouchers…, `finance-internal-cash-and-plugin-activity.md` rule 11) count on their own date in
    « Date de séjour » as in « Date de paiement » — added to « Tout le domaine » and alone on an
    activity card's scope, last year's line included. *Why:* without them, « Tout le domaine » showed
    two different totals depending on the view, and an activity card's nights view read 0 € every month.

**Edge cases:**
- Stay 29 Jan → 3 Feb, nights 120 / 120 / 180 (Fri) / 180 (Sat) / 120 → January gets 3 nights' share
  (420 / 720 of the amount), February 2 nights' (300 / 720).
- Stay across the exercise's end → only the nights inside the exercise appear on its chart.
- Platform stay without stored nights → even split.
- Stay with options worth more than the nights → options follow the nights' weights (Q2).
- Exercise with no stay → chart empty state, as today.

---

## 4. Architecture

All of it on the server; the client renders a second, same-shaped month list.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `models/` | `server/src/domains/finance/models/financeModel.js`, `server/src/domains/finance/models/financeOutlookModel.js` | T | `getPaceStays` attaches each stay's night weights (`nightWeights: [{date, price}]`, null when none), one grouped read of `reservation_nights` (skipped where the table is absent) |
| `utils/` | `server/src/domains/finance/utils/bookingPace.js` | T | `spreadOverNights` (now exported) splits by valid weights (rule 2), even split otherwise; `revenueOfNights` unchanged signature |
| `utils/` | `server/src/domains/finance/utils/nightRevenueMonths.js` | C | Pure: stays + exercise months + today → per month `{ revenue, past, upcoming }` (rules 1-5, 8) |
| `models/` | `server/src/domains/finance/models/financeDashboardModel.js` | T | Builds `revenueMonthsByNight` (current + last year, comparability rule 9), labelled by `labelRevenueMonths`; activity entries added on their date (rule 14) |
| `routes/`, `controllers/` | — | — | (none — same endpoint) |
| `server/src/database.js` | — | — | (none) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `pages/` | `client/src/pages/FinancePage.jsx` | T | Switch state in the URL (`revenu=sejour`), passes the right month list and caption |
| `components/` | `client/src/components/MonthlyRevenueChart.jsx` | T | `mode` prop: legend words by mode (« payé ou passé » vs « nuits passées »); no caisse segment since the nights list carries none |
| `constants/` | `client/src/constants/financeDefinitions.js` | T | Revenue per night / RevPAR definitions: « au prix de chaque nuit » (rule 13); switch options and captions |
| `components/` | `client/src/components/BookingPaceCard.jsx` | T | « CA des nuits » definition: « au prix de chaque nuit » (rule 13) |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `MonthlyRevenueChart`, `SegmentedSelect` (the switch, full width on a phone) | No new generic component. |
| **Created (new generic)** | — | |
| **Specific (kept feature-local)** | — | |

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| GET | `/api/finance/dashboard` | unchanged | adds `revenueMonthsByNight`: same items as `revenueMonths` (`month, label, initial, short, isCurrent, past, upcoming, revenue, previous, previousLabel, inWindow, totalLabel, labelOn`) | Additive; both lists always sent |

---

## 5. Data model

None. `reservation_nights` (date, price per reservation) already exists and is written by every priced save.
**Data impact:** read-only.

## 6. UI / UX

- Card « Revenu par mois »: title, then the switch « Date de paiement | Date de séjour » on the title's row
  (right-aligned from `sm`, under the title on `xs`, full width, 44 px targets).
- Caption by mode: « Exercice 2026 · chaque séjour dans le mois de son paiement (ou de son départ s'il
  n'est pas payé) » / « Exercice 2026 · chaque séjour réparti sur ses nuits, au prix de chaque nuit », plus « · la période choisie est surlignée » when the
  window is not the exercise.
- Legend in nights mode: « Nuits passées » (sapin), « Nuits à venir » (miel), « 2025 » (dashed).
- Mobile: same chart, month initials (existing), switch full width above it.
- No `PageActionBar` change.

## 7. Test plan

### Server unit tests
- [x] `tests/finance-revenue-by-stay-night.unit.test.js` (10 tests) — rules 1-5, 8: weighted split across two months,
      invalid weights → even split, same-day stay, cancelled stay excluded, months sum to the stays.
- [x] Same file — rule 9: last year's line, comparable and non-comparable months.
- [x] `tests/finance-plugin-activity.unit.test.js` (+2 tests) — rule 14: entries in « Tout le domaine » and an activity card alone.
- [x] Rule 13: covered in the same file (weighted `revenueOfNights`); existing nights/pace tests needed no change (their fixtures store no nights, so they keep the even split).

### Client tests
- [x] `components/__tests__/MonthlyRevenueChart.by-night.test.jsx` (4 tests) — legend and tooltip words in nights mode, no caisse segment.
- [x] `pages/__tests__/FinancePage.revenue-by-night.test.jsx` (3 tests) — switch reads/writes `?revenu=sejour`.

### Manual UI verification
- [x] Exercise view, switch both ways: URL `?revenu=sejour` set and removed, legend and caption follow (2026-12-14, 1280 px).
- [x] Month window: the month highlighted in « Date de séjour », caption says so. Logement filter: covered by the rule 7 server test, not re-checked in the browser.
- [x] Half-width card (lg, 1280 px) and 900 px: the title stays on one line, the switch wraps under it when short of room.
- [x] Phone (390 px): switch full width, both segments 44 px high, no horizontal scroll.

## 8. Out of scope

- The hero, tiles and « Déjà payé » keep the cash basis (rule 5 of the dashboard).
- Cancellation compensations and the caisse interne in the nights view.
- HT per night (TTC only, like the cash chart's columns).
- Re-pricing old fiches to fill `reservation_nights`.

## 9. Open questions

Resolved by Adrien on 2026-12-14 (mock-up `docs/specs/2026-12-14-finance-revenue-by-stay-night.html`):
- Q1: switch on « Revenu par mois » or a dedicated chart? → **switch on the existing chart.**
- Q2: amount split? → **the stay's revenue (net of commission, options included, without tourist tax)
  in proportion to the engine's night prices.**
- Q3: fiches without stored nights? → **even split.**
- Q4: default view? → **the cash view (« Date de paiement »).**
- Q5: same weighted split for revenue per night, RevPAR and the booking pace? → **yes.**
- Q6: labels? « Encaissement / Nuits du séjour » did not say which date files a stay in a month →
  **« Date de paiement » / « Date de séjour ».**
