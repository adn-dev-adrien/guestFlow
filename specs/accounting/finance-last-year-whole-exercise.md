# Finance — last year drawn over the whole exercise

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/finance-last-year-whole-exercise` |
| **Created** | 2026-12-14 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

Summary for decision: `docs/specs/2026-12-14-finance-last-year-whole-exercise.html`.

This spec **amends** `specs/accounting/finance-dashboard-redesign.md` rules 19-21 and 33,
`specs/accounting/finance-revpar-year-over-year.md` rules 4, 6, 7, 10 and 12, `specs/accounting/stay-profile.md`
rule 12 and `specs/accounting/platform-monthly-nights-and-revenue.md` (its last-year reading of months not over).
Each amended rule carries a dated note pointing here.

---

## 1. Context

On the Suivi financier, last year only appears on months that are already over. On 14/12/2026 the
exercise 2026-2027 showed last year on October and November only: no bar, no dashed line, no point for
December to September, although exercise 2025-2026 is entirely past and known (33 124 € of revenue). The
cumulative curve showed no last-year line at all (it is drawn only once the whole window is over), and
this year's curve stopped at today although 5 500 € of stays are already booked for the coming months.
The same cut applies to the average basket of « Profil des séjours » and to « Plateformes par mois ».

The cut came from rule 33 (2026-10-18): GuestFlow cannot yet say what last year looked like *a year ago*
(as it stood, before the bookings that came later), so a month not over had no last year at all. The
operator wants the year to read whole: last year as it ended, every month, next to this year.

## 2. Goal

- Every chart of the finance pages draws last year **over the whole exercise**, at its final figure.
- The cumulative curve shows last year's whole curve and this year's curve up to the end of the window,
  booked stays included.
- The change badges compare **the whole window** on both sides (decision of 14/12/2026), with a notice
  that says this year's coming months only count the stays already booked.

## 3. Functional rules

### 3.1 Last year's series

1. **Final figure, every comparable month.** On every chart, last year's value of month *M* is the
   figure of *M − 1 year* **as it ended** (stays as they are today, cancelled ones excluded, the same
   computation as that month's own figure on last exercise's page), on every month that is comparable
   by coverage (dashboard rule 18, unchanged). Whether *M* is over, ongoing or to come no longer matters.
   A month before the coverage start stays a gap (`previous: null`), never 0.
2. **Charts concerned.** « Revenu par mois » in both modes (month of payment, month of the stay's nights),
   « Taux d'occupation » (all logements and each logement), the hero's cumulative curve, « Revenu par
   nuit » / RevPAR monthly series where they show last year, the average basket per month of « Profil
   des séjours », and « Plateformes par mois » (nights and net amount of last exercise's months).
3. **No « as it stood » reading on these pages.** Dashboard rule 21 (last year read as it stood a year
   ago for months not over) and rule 33's « a month not over has no N-1 » no longer apply to the finance
   pages above. The booking pace keeps its own as-it-stood comparison (out of scope).

### 3.2 Cumulative curve

> 2027-01-02: the hero's curve is now drawn for a plugin card only (`specs/accounting/finance-dashboard-redesign.md` rule 9);
> elsewhere last year's cumulative money is the grey dashed line of « Trésorerie de l'exercice »
> (`specs/planning/mobile-dashboard-exercise-cash.md` rules 21-22). Rules 4-5 hold for the curve where it is drawn.

4. **Last year's whole curve.** The hero's dashed last-year line is drawn over the whole window as soon
   as one month of the window is comparable (was: only once the whole window was over). Each point is
   last year's final revenue attributed on or before the same day a year back; points before the
   coverage start are gaps.
5. **This year up to the end of the window.** After today, this year's curve goes on
   to the window's end with the stays already booked (« à venir »), drawn in the upcoming colour
   (`chart.upcoming`), dashed, with the « aujourd'hui » marker between the two parts. Up to today it is
   unchanged (fir, filled area). The tooltip of a point after today reads « dont X € à venir ».
   The marker sits on today itself: on a window wider than 62 days the curve is sampled every 7 days,
   and the server always adds a point on `asOf` when it falls inside the window off that grid, so the
   marker and the share « à venir » are never off by up to 6 days. The marker carries the small label
   « aujourd'hui » (hidden on `xs`).

### 3.3 Change badges and comparison

6. **Whole window on both sides.** The hero badge, the tiles' pills, the logement table and the best-month
   insight compare the window's figures as the page shows them (passé + à venir) with last year's final
   figures over the same window shifted one year back, clamped to the coverage start only (dashboard
   rule 20 keeps the coverage clamp, loses the months-over clamp). `hero.yoy.current` equals the hero's
   revenue on a window fully covered.
    > 2026-12-15: amended by specs/accounting/finance-channels-and-stays.md rule 1 — the badge compares the months of the window up to and including the current one (whole on both sides), against last year's final figures of the same months; `hero.yoy.current` is no longer the hero's revenue while months are to come.
7. **Notice.** One notice per page (D-HC6), naming every reason that applies:
   - coverage (unchanged): « Comparé à l'an dernier sur N mois sur M : les données commencent en
     <mois année>. »;
   - window not over (new, only when the window ends **after** today): « Année en cours : les mois à
     venir ne comptent que les séjours déjà réservés. » for an exercise window, « Période en cours : les
     jours à venir ne comptent que les séjours déjà réservés. » for a month or custom window. Both
     reasons may appear, joined in one sentence.
   A window entirely past (or ending today) and fully covered has no notice.
    > 2026-12-15: amended by specs/accounting/finance-channels-and-stays.md rule 4 — the notice names the span (« Comparé à l'an dernier d'octobre à décembre, mois en cours compris. »), joined with the coverage reason; the « Année en cours / Période en cours » sentences are gone.
8. **Reasons.** `notYetKnown` and `comparableFrom` no longer occur on these pages (a comparable month
   always has a final last year). `noHistory`, `noPreviousValue` and `noCurrentValue` are unchanged.
9. **« Encaissé » last year** compares on last year's final collected amount over the shifted window
   (all payments received for it), not on the amount received by `today − 1 year`.
    > 2026-12-15: amended by specs/accounting/finance-channels-and-stays.md rule 2 — « Encaissé » of last year is its final collected amount over the same compared months, not the whole shifted window.
    > 2027-01-02: amended by specs/planning/mobile-dashboard-exercise-cash.md rule 23 — what was received by the same day a year ago; final only once the exercise is over.
10. **The accounting synthesis keeps its months-over comparison.** It reads `dashboard.lastYearRange`
   with `asItStood: true`: last year as it stood, months-over clamp, `notYetKnown` and `comparableFrom`
   as before. Its output is byte-identical to before this spec; on an ongoing window the synthesis and
   the dashboard may therefore differ (`specs/accounting/accounting-synthesis.md` rule 9).

**Edge cases:**
- Window starting before the coverage start: the months before it are gaps on both the chart and the
  badge's span (« sur N mois sur M »).
- A logement opened this exercise: no comparable month → no last-year series, no badge (unchanged).
- Custom window up to 750 days (rule 51): same rules, last year shifted by one year.
- 29 February compares with 28 February (`shiftYear`, unchanged).

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | Path | Status | Responsibility |
|---|---|---|---|
| utils | `server/src/domains/finance/utils/financeComparison.js` | M | `comparisonWindow`: by default the range is the coverage-clamped range only (no months-over clamp), no `notYetKnown` branch, notice per rule 7. Its opt-in `asItStood: true` restores the former reading byte for byte (months-over clamp while the snapshot is unknown, `notYetKnown` + `comparableFrom`, former notices): only the accounting synthesis passes it (rule 10) |
| models | `server/src/domains/finance/models/financeDashboardModel.js` | M | `lastYearRange` forwards `asItStood` (return shape unchanged, exported to plugins); cumulative gets a point on `asOf` and each point after today its `toCome`; monthly `previous` read final on every comparable month (revenue both modes, occupancy, occupancyAll); cumulative `previous` over the whole window when comparable; cumulative `upcoming` after today (rule 5); comparison figures over the whole window, last year final (rules 6, 9) |
| plugins | `server/src/plugins/accounting-export/synthesisModel.js` | M | Passes `asItStood: true` to `lastYearRange`: the synthesis keeps its own comparison (rule 10) |
| models | `server/src/domains/finance/models/stayProfileModel.js` | M | Basket `previous` final on every comparable month |
| models | `server/src/domains/finance/models/platformMonthlyModel.js` | M | Last exercise's months read final |
| utils | `server/src/domains/finance/utils/platformMonthly.js` | M | Its month reading: final on every month of last exercise; no `knownAt` input, no `asOf` flag on a month or on the ranking's `change` |
| utils | `server/src/domains/finance/utils/yearOverYear.js` | — | Unchanged: `clampToMonthsOver`, `lastYearReading`, `lastYearSnapshotKnown` stay exported (plugin SDK surface, `server/src/plugins/sdk/coreModules.json`); the finance pages stop calling the first two |
| utils | `server/src/domains/finance/utils/bookingPace.js` | — | Unchanged (out of scope) |

**Notes:** no new query: the dashboard already reads last year's stays (yoy rule 11); the « as it
stood » subset (`staysKnownN1`) is no longer used by the dashboard.

### 4.2 Client side (`client/src/`)

| Layer | Path | Status | Responsibility |
|---|---|---|---|
| components | `client/src/components/FinanceHero.jsx` | M | Cumulative: last-year dashed line whenever present; this year's « à venir » part (dashed, `chart.upcoming`, joined to the solid curve at today's point) after a `chart.today` marker; the `ReferenceLine` sits on the `asOf` point with an « aujourd'hui » label (`chart.today`, hidden on `xs`); tooltip « dont X € à venir » reads the point's server `toCome`; legend « À venir » only when drawn; the « Courbe de l'an dernier dès que… » sentence is gone (a compared window always has its curve) |
| components | `client/src/components/PlatformMonthlyTable.jsx`, `client/src/components/PlatformRanking.jsx`, `client/src/constants/platformMonthly.js` | M | The « à la même date » wording dropped with the `asOf` flags (last year is read final) |
| components | `client/src/components/MonthlyRevenueChart.jsx` | — | Unchanged: already draws every non-null `previous` |
| pages | `client/src/pages/FinancePage.jsx` | — | Unchanged (occupancy charts draw non-null `previous`); verify the notice |
| pages | `client/src/pages/ChannelsAndStaysPage.jsx` (was `StayProfilePage`) | — | Unchanged; verify |
| pages | `client/src/pages/ChannelsAndStaysPage.jsx` (was `PlatformMonthlyPage`) | — | Unchanged; verify |

**Component reuse declaration:** consumes `FinanceHero`, `MonthlyRevenueChart`, the existing occupancy
chart; creates none.

### 4.3 API contract

- `GET /api/finance/dashboard`: `hero.cumulative[]` gains `upcoming: number|null` (this year's cumulated
  revenue including booked stays, after today; null up to today; like `current` it adds the plugin cards' entries, so its last point equals `hero.revenue`)
  and `toCome: number|null` (this year's booked stays still to come: `upcoming` minus `current` on the `asOf` point, cents; null up to today). A point sits on `asOf` whenever it falls strictly inside the window, even off the 7-day grid of a window wider than 62 days (`current` set, `upcoming` and `toCome` null there). `previous` is filled over the whole
  window on comparable days. `revenueMonths[].previous`, `revenueMonthsByNight[].previous`,
  `occupancy[].months[].previous`, `occupancyAll.months[].previous`: final, every comparable month.
  `comparison.reason` never `notYetKnown`; `comparison.comparableFrom` always null. The accounting
  synthesis payload is unchanged (rule 10).
- `GET /api/finance/stay-profile`: `months[].previous` final on every comparable month.
- `GET /api/finance/platforms-monthly`: last exercise's figures final.

## 5. Data model

None. **Data impact:** none, read-only change.

## 6. UI / UX

Mock-up: `docs/specs/2026-12-14-finance-last-year-whole-exercise.html`. Desktop and mobile identical in
structure; on `xs` the cumulative curve keeps its compact height and the « à venir » part stays
readable (dashed honey, ≥ 3:1). Colours from `theme.palette.chart` only (`current`, `upcoming`,
`lastYear`, `lastYearEdge`, `today`).

## 7. Test plan

### Server unit tests
- New `server/src/tests/finance-last-year-whole-exercise.unit.test.js` (15): final previous on months to
  come; a last-year stay created after the same day a year ago counted everywhere (revenue both modes,
  occupancy, badge, basket); gaps before coverage; cumulative previous over the whole window; `upcoming`
  after today only; the point on today and `toCome`; badge over the whole window; notices (coverage,
  window not over for an exercise / a month, ending today, both, none); « Encaissé » by the same day; the
  synthesis's `asItStood` clamp kept (`comparisonWindow` and `lastYearRange`).
- Existing suites asserting the months-over clamp on the finance pages are updated in place
  (`finance-comparison-window`, `finance-comparison-review-fixes`, `finance-n1-tracking-start`,
  `stay-profile`, platform monthly), each change citing this spec.

### Client tests
- `client/src/components/__tests__/FinanceHero.whole-year.test.jsx` (6): the « à venir » line and legend, the
  last-year line on a partial window, the tooltip. `client/src/pages/__tests__/PlatformMonthlyPage.render.test.jsx`
  updated in place for the dropped « à la même date ».

### Manual UI verification
- Exercise 2026-2027 on prod data copy: last year on all 12 months, the cumulative curves, the notice.
- Exercise 2025-2026 (past): no notice, unchanged figures.
- Mobile (≤ 600 px): the hero curve and the monthly chart.

## 8. Out of scope

- The booking pace (« Rythme de réservation ») and its as-it-stood comparison.
- The accounting synthesis keeps its months-over comparison (`asItStood`): its output does not move.
- Forecasting the months to come beyond booked stays.

## 9. Open questions

None.

### Resolved
- 2026-12-14 — A. This year's cumulative curve goes on after today with the stays already booked (Adrien).
- 2026-12-14 — Badges compare the whole window on both sides (Adrien, « Courbe entière et % sur
  l'année »).
