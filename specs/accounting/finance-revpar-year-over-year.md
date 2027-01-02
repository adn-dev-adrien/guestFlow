# Finance — RevPAR and last-year comparison on the dashboard

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/hc-l3` (integrated through `feature/finance-reporting-hippocamp`) |
| **Created** | 2026-11-05 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

Validation: the design page of the « Finance reporting, inspired by HIPPOCAMP » set, section
`#occupation` (lot 3), approved by Adrien on 2026-11-05. Product decisions D-HC6 (the year-over-year
pill and its single notice), D-HC7 (one comparability rule, the booking pace's) and D-HC8 (every
figure panel states its source).

This spec **adds** to `specs/accounting/finance-dashboard-redesign.md` (the dashboard's source of truth). It
changes none of that spec's rules or fields: rules 17-21 and 33 (comparison with last year), 23-25
(occupancy, revenue per night, RevPAR) and 51 (the 750-day custom window) are reused as they are.

---

## 1. Context

The Suivi financier already shows occupancy per logement, nights sold and the revenue per night sold,
and computes a RevPAR for the « Logements » tile and its table (`finance-dashboard-redesign.md` rule
25). Two things are missing for an operator who steers by them:

- **RevPAR as a headline figure.** The average price per night says whether the stays are sold dear;
  only RevPAR (revenue per open night) rises both when the logements fill better and when they sell
  dearer. It is computed today only per logement, inside a table.
- **Last year beside each figure.** Only the revenue carries a year-over-year badge (`hero.yoy`). The
  design page puts a pill « ↑ +21,3 % (N-1 : 15 210 €) » on each tile — points « pt » for a rate — and,
  when no last year compares, « — vs N-1 » with one notice saying why (D-HC6).
- **Last year on the occupancy chart for the whole scope.** The per-logement small multiples carry
  last year already (rule 23); the design's single « Taux d'occupation par mois » chart draws « Tous
  les logements » this year solid and last year dashed.

HIPPOCAMP, studied for this set, removes the nights blocked from sale from the offer before computing
its occupancy. GuestFlow already does (rule 24: establishment closures, global and per logement, and
the nights before a logement's data starts are neither sold nor sellable). This spec keeps that
denominator and reads it, never a second one.

## 2. Goal

On the Suivi financier, every headline figure — revenue, collected, stays, nights sold, occupancy,
revenue per night sold and RevPAR — can be read against the same window a year earlier, and the
occupancy chart can draw last year's line for the whole scope, all figures coming ready from the
server.

## 3. Functional rules

### 3.1 RevPAR

1. **RevPAR = the window's revenue ÷ its open nights**, rounded to the cent (`financeOccupancy.revPar`,
   rule 25 of the dashboard). The revenue is the page's (`hero.revenue`: Σ « total de séjour »,
   attribution date). The **open nights** are the occupancy denominator of the window, the same
   object that gives `hero.occupancy` (`financeOccupancy.occupancyOver`): the nights of the window
   minus the nights covered by an establishment closure (global or the logement's own, `endDate`
   exclusive) and minus the nights before a logement's data starts. The hero gains `revPar`,
   `openNights` (the denominator) and `occupiedNights` (the numerator of `hero.occupancy`), so that
   « N nuits ouvertes » and the rate are always read from one place. A stay across the window's edge
   counts its nights inside the window only.
   > 2026-11-06: the numerator is the revenue of the window's nights, tourist tax excluded
   > (`finance-dashboard-redesign.md` rule 53, D-HC9), no longer the page's revenue.
2. **One RevPAR per scope.** With one logement selected, `hero.revPar` equals `tiles.properties.revPar`
   and the « Logements » table's `totals.revPar`; with all logements, it equals the table's
   `totals.revPar`. The revenue per night sold (ADR) is the existing `hero.revenuePerNight` — no second
   field is created for it.
3. **No open night, no RevPAR.** A window wholly closed (or before any data) has `openNights: 0`,
   `occupancy: null` and `revPar: null` — a gap, never 0 €.

### 3.2 Comparability (D-HC7)

4. **One comparable range, the dashboard's.** The comparison reads the range that already drives
   `hero.yoy`: `yearOverYear.comparableRange` (rules 17-20 — the window shifted one year back,
   clamped to the coverage start) and, while last year « as it stood » is not known (rule 33: the
   booking pace's own tracking start `paceStartOf`, a year of booking dates), only the months already
   over (`clampToMonthsOver`). `utils/financeComparison.comparisonWindow` computes it once per request
   and the dashboard's `figures()` reads it from there, so the badge and every comparison share it.
   29 February compares with 28 February (`shiftYear`).
   > 2026-12-14: amended by specs/accounting/finance-last-year-whole-exercise.md rule 6 — the months-over clamp (`clampToMonthsOver`) is no longer applied: the range is clamped to the coverage start only. (The accounting synthesis keeps the clamp through `asItStood`, rule 10 of that spec.)
5. **No data a year back → `reason: 'noHistory'`.** When no part of the window a year back is on or
   after the coverage start, nothing compares: `comparable: false`, and the notice reads « Pas de
   comparaison avec l'an dernier : les données commencent en <mois année>. » (« … : aucun séjour
   enregistré. » when the scope has no stay at all).
6. **Not known yet → `reason: 'notYetKnown'`.** When a range exists but none of its months is over
   and last year's snapshot is not known (rule 33), nothing compares yet. `comparableFrom` is the first
   day a part of the window will compare: the day after the window's first month ends, or the booking
   pace's `comparableFrom` (tracking start + 1 year) when that comes first. Notice: « Comparaison avec
   l'an dernier à partir du <date>. »
   > 2026-12-14: amended by specs/accounting/finance-last-year-whole-exercise.md rule 8 — `notYetKnown` is no longer produced (`comparableFrom` is always null); a comparable month always has a final last year. (The synthesis still produces it through `asItStood`, rule 10.)
7. **Partial range → a notice, still comparable.** When only part of the window compares, the
   comparison holds on that part on both sides (`months` of `totalMonths`) and the notice says why:
   « Comparaison sur N mois sur M : les données commencent en <mois année>. » (coverage), or « … : un
   mois en cours se compare une fois terminé. » (rule 33's months-over clamp). A complete comparison
   has no notice. There is **one** notice per page, never one per tile (D-HC6).
   > 2026-11-06: worded « Comparé à l'an dernier sur N mois sur M : … » (rule 27).
   > 2026-12-14: amended by specs/accounting/finance-last-year-whole-exercise.md rule 7 — the second reason is now « les mois à venir ne comptent que les séjours déjà réservés » (window not over), alone as « Année en cours : … » when the window is fully covered.

### 3.3 The figures compared

8. **Seven figures, each read by the function that computes it.** `comparison.metrics` holds
   `revenue`, `collected`, `stays`, `nights`, `occupancy`, `revenuePerNight` and `revPar`. This year's
   side is read on the range's current part, last year's on its previous part, with the very
   computations of the hero and tiles: `getSummary` (revenue, stays count, collected), `stayNights`
   (nights, priced nights for the revenue per night), `occupancyOver` (occupancy, open nights for
   RevPAR). `revenue` therefore equals `hero.yoy` (current, previous, change), and on a complete range
   each `current` equals the figure shown on its tile. The operational tiles (« À encaisser », « En
   retard ») ignore the window (rule 14) and are not compared.
9. **Units and rounding.** Money, counts and per-night amounts compare in percent (`unit: 'percent'`,
   `yearOverYear.change`: one decimal). A rate compares in points (`unit: 'points'`: the difference
   of the two rates × 100, one decimal, half away from zero, never « −0 »). `current` and `previous`
   are the raw figures (rates as fractions, money to the cent); formatting stays on the client.
10. **Each figure says whether it compares, and why not.** `comparable: true` only when the page
    compares and the figure has a base. Otherwise one `reason`: the page's (`noHistory`,
    `notYetKnown`, with `current`/`previous` null), or `noPreviousValue` (last year 0 for a percent,
    or no rate because last year had no open night — never « +∞ % ») or `noCurrentValue` (no value this
    year, e.g. no night sold, so no revenue per night). Last year's « Encaissé » as it stood counts the
    payments received by `today − 1 year` only (the « Encaissé » ledger's dates), while the snapshot is
    known; otherwise (months over only) its final figure.
    > 2026-12-14: amended by specs/accounting/finance-last-year-whole-exercise.md rule 9 — « Encaissé » (and the caisse) of last year is the final amount over the shifted window, never the amount received by today − 1 year.
    > 2027-01-02: amended by specs/planning/mobile-dashboard-exercise-cash.md rule 23 — « Encaissé » compares by the same day again (the caisse stays final).
11. **The stays read covers the range.** The dashboard's single read of the stays' nights starts at
    the earliest of the window's start, last exercise's start and the comparable range's previous
    start, so that a custom window starting before last exercise (≤ 750 days, rule 51) reads its own
    last year. No other query is added per logement or per month.

### 3.4 Occupancy chart, all logements

12. **`occupancyAll`** — the scope's monthly occupancy over the selected exercise (all logements, or
    the selected one): for each month `current` = Σ nights sold ÷ Σ open nights of the scope, and
    `previous` = the same month a year back on rules 18, 21 and 33 (the scope's coverage; « as it
    stood » or final), **null** where the month is not comparable; a month with no open night is a gap
    (`null`). `average` is the exercise's rate. With one logement selected it equals that logement's
    series in `occupancy`. The per-logement series keep their existing `previous` (rule 23).
    > 2026-12-14: amended by specs/accounting/finance-last-year-whole-exercise.md rule 1 — `previous` is last year's final occupancy on every comparable month, over or not.

### 3.5 Sources and compatibility

13. **Every figure names its source (D-HC8).** Each `comparison.metrics.<key>` carries `source`:
    `'stays'` (« Sur les montants des séjours » — revenue, stays, nights, occupancy, revenue per night,
    RevPAR) or `'payments'` (« Sur les encaissements » — collected). A panel shows figures of one
    source only; the client captions it from this field.
    > 2026-11-06: `collected` reads `'stays'` — the tile is « Déjà payé », the money paid on the window's
    > stays (`finance-dashboard-redesign.md` rule 54, D-HC11). No figure of this page reads `'payments'`.
14. **The payload only gains fields.** Every field of `GET /api/finance/dashboard` and its detail
    tables keeps its value and meaning; added: `hero.revPar`, `hero.openNights`,
    `hero.occupiedNights`, `occupancyAll`, `comparison`. A test pins the payload produced before this
    spec on a fixed fixture.

### 3.6 UI (round 2, 2026-11-05)

15. **Every tile and hero figure has its « i ».** With the new payload, the six tiles and the hero's
    figures carry a definition (`DefinitionButton`, report grammar rule 2), written in
    `constants/financeDefinitions.js`. A definition names its source when the figure reads money
    (D-HC8): « Sur les encaissements : … » for « Encaissé », « Sur les montants des séjours : … » for
    the others. The source is stated in the definitions, not as an extra caption on each panel: the
    hero and the tiles already say what they count, and a caption on every card added noise.
16. **The year-over-year pill.** « Encaissé » and « Réservations » (tiles) and « nuits vendues »,
    « taux d'occupation », « revenu moyen / nuit » and « RevPAR » (hero) show the pill of report
    grammar rule 3 from `comparison.metrics.<key>`: the server's change, in « pt » for the occupancy,
    and last year's value formatted like the figure (one decimal for a rate). A metric that does not
    compare reads « — vs N-1 ». « À encaisser », « En retard », « Logements », « Canaux » and « en
    direct » have no pill (rule 8). The revenue keeps its existing badge (`hero.yoy`). The hero's grid
    gains « RevPAR · par nuit ouverte » and « nuits ouvertes » (rules 1-2): six figures, two by row.
    Labels follow rule 25 of the dashboard: « revenu moyen / nuit », never « prix ».
    > 2026-12-15: amended by specs/accounting/finance-channels-and-stays.md rules 1, 2 and 7 — the pills compare the months up to the current one; « Séjours » (formerly « Réservations ») reads « N-1 : 52 », its figure is the count alone.
17. **One notice.** `NoComparisonNotice` shows `comparison.notice` once, under the hero, above the
    pills it explains; nothing when the server sends none.
18. **Occupancy chart, last year dashed.** The « Taux d'occupation » card draws `occupancyAll` first
    as a `TrendChart` (this exercise solid with its area, last exercise dashed, named by the
    exercises' labels, months by their short name, « ⋯ » menu with the table view and the copy), in the
    selected logement's colour when one is selected. The per-logement small multiples follow under
    « Par logement » while the scope has more than one logement; with one logement they would repeat
    the chart and are not drawn. Last year's series is omitted when no month of it compares. An older
    payload without `occupancyAll` / `comparison` renders the page exactly as before.

### 3.7 Review fixes (2026-11-06, review of d11bfb2d)

19. **A partial pill names its span** (R3-3). When `comparison.complete` is false, each pill's last-year
    value is followed by « · sur N mois » (« ↓ −61,8 % (N-1 : 76 · sur 10 mois) »), as the revenue badge
    says « sur N mois comparables »: the change is computed on those months only, while the figure above
    is the whole window's.
    > Superseded by rule 27 (2026-11-06).
    > **Sans test** — superseded: rule 27 pins the opposite, and no pill carries a span any more.
20. **The open nights name the occupied ones** (R3-2). The hero's « nuits ouvertes » reads « · dont N
    occupées » (`hero.occupiedNights`, the rate's numerator), and the occupancy's definition says « Nuits
    occupées dans la période ÷ nuits ouvertes »: « nuits vendues » counts the nights of the window's stays,
    which may fall outside it.
21. **The notice names every reason** (R3-5). A range cut by the data's start and by the months not over
    (rule 33) says both: « Comparaison sur 3 mois sur 12 : les données commencent en décembre 2025, et un
    mois en cours se compare une fois terminé. »
    > 2026-11-06: the notice opens « Comparé à l'an dernier sur N mois sur M » (rule 27).
22. **A tracking start on 29 February** (R3-6). The day last year's snapshot becomes known is the first
    day d with shiftYear(d, −1) ≥ the tracking start (`yearOverYear.snapshotKnownFrom`): 1 March for a
    29 February, never the 28th. The booking pace's `comparableFrom` reads the same helper.
23. **« 1er », and what the date is about** (R3-7, R6-7). Every long date of a sentence writes the first of
    a month « 1er » (`dateFr.formatDateLongFr`, the notices of this page and of the booking pace; the
    emails' `formatDateLong` is unchanged). The « not yet known » notice says which date it gives: « …
    une fois le premier mois terminé, à partir du 1er décembre 2026 » or « … à partir du 10 avril 2027,
    avec un an de dates de réservation », so it never reads against the pace card's own date.
24. **Per-night amounts keep their cents under 100 €** (R3-11). The hero's « revenu moyen / nuit » and
    RevPAR and their pills' last-year value are written to the cent below 100 € (« 5,26 € », « N-1 :
    5,62 € »), in whole euros above.
25. **The occupancy chart is drawn on 0-100 %** (R5-05). « Taux d'occupation par mois » passes
    `yDomain={[0, 1]}` to `TrendChart` (the report grammar's fixed domain, nice ticks 0 / 25 / 50 / 75 /
    100 %), like the small multiples under it: a 16 % month never looks like a peak.
26. **Each chart card keeps its own height** (R5-20). The « Revenu par mois » / « Taux d'occupation »
    row aligns its cards at the top, so the shorter card no longer carries a 170 px blank at 1280.


### 3.8 Review fixes, round 2 (2026-11-06)

27. **« sur N mois » is said once, under the hero** (Adrien, D-HC14; supersedes rule 19). On a partial
    comparison the pills stay short — « ↑ +12 % (N-1 : 11 140 €) », never « · sur N mois » — and the one notice
    under the hero opens « Comparé à l'an dernier sur N mois sur M » with its reasons (rule 21). Rule 52 of
    the dashboard holds: each hero pill on one line from `sm` up, wrapping on a phone, inside its cell, with no
    horizontal page scroll at 1280 / 900 / 390 (review V3-1: the suffix overflowed every cell and gave 9 px of
    page scroll at 390). Tests: `utils/__tests__/comparisonPill.test.js`, `FinancePage.yoy-pills.test.jsx`.
28. **The occupancy chart says « et N-1 » only when it draws it** (V3-3). Its name (and its table's caption)
    reads « Taux d'occupation par mois, 2025-2026 » when no month of last year compares, « …, 2025-2026 et
    2024-2025 » with the dashed series. Test: `FinancePage.round2.test.jsx`.
29. **The occupancy chart's copy is in percent** (V5-9). It passes `ratio` to `TrendChart` (report grammar):
    « Copier les données » writes « 2026 (%) » and 14,6, as the table shows 14,6 %. Test:
    `FinancePage.round2.test.jsx`.
30. **« Payé » for the stays' money, everywhere on the page** (V3-2, D-HC11 words). The « Déjà payé » table's
    total reads « Total déjà payé · N paiements », the projection of « À encaisser » « Déjà payé X », and the
    « Revenu par mois » legend « Payé ou passé ». « Encaissé » stays for money received in a period (the
    accounting synthesis). Test: `FinancePage.round2.test.jsx`.

**Edge cases:**
- Window wholly closed → `openNights: 0`, `revPar: null`, occupancy comparison `noCurrentValue` or
  `noPreviousValue`.
- Last year's month wholly closed → its rate is null → `occupancy` and `revPar` `noPreviousValue`;
  the money still compares.
- Leap year → February 2028 (29 open nights) against February 2027 (28).
- Stay across the window's end → only its nights inside the window are occupied nights.
- Exercise not started (future) → the range compares on « as it stood » once the snapshot is known,
  otherwise `notYetKnown`.
  > 2026-12-14: amended by specs/accounting/finance-last-year-whole-exercise.md rule 8 — the dashboard no longer produces `notYetKnown`: an exercise not started compares on last year's final figures; only the accounting synthesis (`asItStood`) still does.

---

## 4. Architecture

> Fat backend: every figure, delta, unit, reason and notice is computed on the server. The client
> renders the pill from `comparison.metrics.<key>` and the notice from `comparison.notice`.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/financeComparison.js` | C | Pure: `comparisonWindow` (the range of rules 17-20 + 33, its status, reason, notice, `comparableFrom`), `compare` (percent / points, reasons), `pointsChange` |
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/financeDashboardModel.js` | T | `figures()` reads its range from `comparisonWindow` (unchanged values); `getDashboard` adds `hero.revPar` / `openNights` / `occupiedNights`, `comparison`, `occupancyAll`; the stays read starts early enough for the range (rule 11); per-month occupancy factored into one helper shared by the per-logement and all-logements series |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/yearOverYear.js`, `server/src/domains/finance/utils/financeOccupancy.js`, `server/src/domains/finance/utils/bookingPace.js` | — | Reused as is |
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/financeDashboardModel.js` | T | 2026-11-06: `nightsRevenue` (dashboard rule 53) — per-night figures on the revenue of the nights, read from one `getPaceStays({ withTax: true })` per request that also gives the tracking start; `collected` source `stays` (rule 54) |
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/financeModel.js`, `server/src/domains/finance/models/financeOutlookModel.js` | T | 2026-11-06: `getPaceStays({ withTax })` adds `taxInTotal` (`withTouristTaxInTotal`, the stay profile's own reading, dashboard rule 56) when asked; the pace's own read is unchanged |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/bookingPace.js` | T | 2026-11-06: `spreadOverNights` / `revenueOfNights`, the one night split (pace month values identical); `comparableFrom` via `snapshotKnownFrom`, notice dates via `formatDateLongFr` |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/yearOverYear.js` | T | 2026-11-06: `snapshotKnownFrom` (rule 22) |
| `server/src/domains/finance/utils/` | `server/src/shared/dateFr.js` | T | 2026-11-06: `formatDateLongFr` — « 1er janvier 2027 » (rule 23) |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/financeComparison.js` | T | 2026-11-06: notices of rules 21-23 |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/stayProfile.js` | — | `withoutTouristTax` reused (rule 53 of the dashboard) |
| `server/src/domains/finance/routes/`, `server/src/domains/finance/controllers/` | — | — | None: the existing `GET /api/finance/dashboard` carries the new fields |
| `server/src/database.js` | — | — | None |

### 4.2 Client side (`client/src/`)

The UI round (2026-11-05, rules 15-18) renders the fields with lot 0's report grammar
(`specs/design-system/report-grammar.md`). No figure, delta or comparability is computed on the client.

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/FinancePage.jsx` | T | Tiles get `info` + `comparison` (rules 15-16), the hero its pills and definitions, one `NoComparisonNotice` (rule 17), « Taux d'occupation » draws `occupancyAll` as a `TrendChart` and keeps the small multiples only for several logements (rule 18) |
| `client/src/components/` | `client/src/components/FinanceHero.jsx` | T | Optional `comparisons` / `definitions`; each figure may carry its « i » and its pill; « RevPAR · par nuit ouverte » and « nuits ouvertes » when the payload has them |
| `client/src/utils/` | `client/src/utils/comparisonPill.js` | C | Presentational: a server metric → the pill's props (last year formatted, change null when not comparable); `rateOneDecimal` |
| `client/src/constants/` | `client/src/constants/financeDefinitions.js` | C | The French definitions of the tiles and hero figures, with their source (D-HC8) |
| `client/src/components/` | `client/src/components/FinanceDetailPanel.jsx` | T | 2026-11-06: « Déjà payé » title, RevPAR basis in the « Logements » subtitle |
| `client/src/utils/` | `client/src/utils/comparisonPill.js` | T | 2026-11-06: `perNightAmount` (rule 24); round 2: no span in the pill (rule 27) |
| `client/src/components/` | `client/src/components/MonthlyRevenueChart.jsx` | T | 2026-11-06 round 2: legend « Payé ou passé » (rule 30) |
| `client/src/services/financeApi.js` | — | — | None: `getFinanceDashboard` already returns the whole payload |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `SelectableTile` (`info`, `comparison`), `YearOverYearBadge` (report mode), `DefinitionButton`, `NoComparisonNotice`, `TrendChart` (with `ChartMenu` / `ChartDataTable`), `SmallMultiplesLineChart` | Lot 0's grammar, unchanged |
| **Created (new generic)** | — | |
| **Specific (kept feature-local)** | `FinanceHero` (extended) | Tied to `dashboard.hero` |

### 4.3 API contract

`GET /api/finance/dashboard` — unchanged query, refusals and messages. Added fields:

```jsonc
{
  "hero": { /* …existing… */ "revPar": 2.41, "openNights": 581, "occupiedNights": 17 },
  "occupancyAll": {
    "average": 0.0293 | null,
    "months": [ { "month": "2024-08", "label": "août 2024", "initial": "A", "current": 0.0645 | null, "previous": 0.0484 | null } ]
  },
  "comparison": {
    "comparable": true, "reason": null | "noHistory" | "notYetKnown",
    "notice": "Comparaison sur 8 mois sur 12 : les données commencent en mai 2023." | null,
    // 2026-12-14: amended by specs/accounting/finance-last-year-whole-exercise.md rule 8 — the dashboard no longer returns "notYetKnown" (the synthesis still may).
    "months": 8, "totalMonths": 12, "complete": false,
    "comparableFrom": null | "2026-12-01",
    "current": { "from": "2024-05-01", "to": "2024-12-31" } | null,
    "previous": { "from": "2023-05-01", "to": "2023-12-31" } | null,
    "metrics": {
      "revenue":         { "current": 1400, "previous": 1000, "change": 40, "unit": "percent", "comparable": true, "reason": null, "source": "stays" },
      "collected":       { "…": "…", "source": "payments" },
      "stays":           { "…": "…" },
      "nights":          { "…": "…" },
      "occupancy":       { "current": 0.037, "previous": 0.0251, "change": 1.2, "unit": "points", "…": "…" },
      "revenuePerNight": { "…": "…" },
      "revPar":          { "…": "…" }
    }
  }
}
```

`reason` of a metric ∈ `noHistory | notYetKnown | noPreviousValue | noCurrentValue | null`.
> 2026-12-14: amended by specs/accounting/finance-last-year-whole-exercise.md rule 8 — the dashboard no longer produces `notYetKnown`; the accounting synthesis (`asItStood`) still may.

---

## 5. Data model

None. Read-only aggregation. **Data impact:** none.

## 6. UI / UX

Adapted from the design page `#occupation` to the existing Suivi financier instead of a separate
section: the occupancy figures already live in the hero (a light card since 2026-11-05, dashboard rule 52) (rule 8 of the dashboard: no tile repeats
them), so the hero's grid of figures grows from four to six — nuits vendues, taux d'occupation, revenu
moyen / nuit, RevPAR · par nuit ouverte, en direct, nuits ouvertes — each with its « i » and, where rule 16 says, its pill under the label. « Encaissé » and « Réservations » carry their
pill in the tile. The notice sits under the hero. « Taux d'occupation » shows the scope's `TrendChart`
(220 px, area under this year, last year dashed, names at the line ends, « ⋯ » menu) above the
per-logement small multiples. The ADR label follows rule 25 of the dashboard: « revenu moyen », not
« prix de la nuitée » and not « hors options et taxe » (see §9).

- **lg (1280):** hero two columns (revenue | 2×3 figures); tiles three across; charts side by side.
- **md (900):** hero one column, the figures' grid full width so the pills stay on one line; charts stacked.
- **xs (390):** hero one column, figures two across with the pills wrapping « (N-1 : …) » to their own
  line; tiles two across; the occupancy chart full width with fewer month ticks. No horizontal page
  scroll (checked: `scrollWidth − clientWidth = 0`).
- Copy: the definitions of `constants/financeDefinitions.js`, « RevPAR · par nuit ouverte », « nuits
  ouvertes », « Par logement », « Nuits vendues ÷ nuits ouvertes, par mois · <logement | tous les
  logements> »; the notice is the server's.
- `PageActionBar`: unchanged (« Suivi financier », « Actualiser »).

## 7. Test plan

### Server unit tests (one file per subject)
- [x] `tests/finance-comparison-window.unit.test.js` (8) — rules 4-7, 9-10: the range is the dashboard's, the reasons and notices, `comparableFrom`, leap year, percent / points rounding, no base.
- [x] `tests/finance-revpar.unit.test.js` (5) — rules 1-3 (and 9): RevPAR with closures, open / occupied nights, one RevPAR per scope (hero = tile = table), wholly closed window, window edge, leap year.
- [x] `tests/finance-yoy-comparison.unit.test.js` (9) — rules 5-6, 8, 10-11, 13: the seven figures on a partial range, revenue = `hero.yoy`, complete range = the tiles, sources, last year closed, a custom window before last exercise, no history, not known yet, « Encaissé » as it stood.
- [x] `tests/finance-occupancy-all-series.unit.test.js` (3) — rule 12: the scope's series, gaps and non-comparable months, one logement = its series.
- [x] `tests/finance-revpar-yoy-payload-pin.unit.test.js` (7) — rule 14: the pre-change payload (exercise, one logement, one month) and its detail tables unchanged, the added fields exactly the documented ones. Fixture: `tests/financeComparisonFixture.js`, pin: `tests/fixtures/finance-dashboard-payload-pin.json` (produced by the model at `5437951d`).
- [x] `tests/finance-comparison-review-fixes.unit.test.js` (3, 2026-11-06) — rules 21-23: both reasons in the notice, 29 February (dashboard and pace), « 1er » and what the date is about.
- [x] `tests/finance-dashboard-repeated-exercise.unit.test.js` (2, 2026-11-06 round 2) — dashboard rule 57 over the controllers: 400 `{ error: 'Exercice inconnu.', code: 'UNKNOWN_EXERCISE' }` on the dashboard, a detail table and the stay profile.
- [x] `tests/finance-dashboard-round2.unit.test.js` (3, 2026-11-06 round 2) — dashboard rule 57: a repeated or nested `fiscalYear` refused on the dashboard, a detail table and the stay profile; a single unusable value reads the current exercise; the served exercise among the options (dashboard and profile).
- 2026-11-06 round 2: the notices of `finance-comparison-window`, `finance-yoy-comparison`, `finance-comparison-review-fixes` read « Comparé à l'an dernier sur … » (rule 27); the VAT golden's `finance/dashboard/2025|2026` gained the served exercise in `fiscalYears` (dashboard rule 57), nothing else moved.
- [x] `tests/finance-nights-revenue.unit.test.js` (5, 2026-11-06) — dashboard rule 53: a solde paid before the nights, the tourist tax left out, a stay across the edge, one figure in the hero / strip / tile / table / comparison, the pace's split shared.
- [x] `tests/finance-tax-in-total-shared.unit.test.js` (3, 2026-11-06) — dashboard rule 56: the tax left out is the one inside the total, the stay profile’s reading; read in chunks on a large book.
- 2026-11-06: `finance-revpar.unit.test.js`, `finance-yoy-comparison.unit.test.js` read the per-night figures of rule 53 (1 600 € of nights, 15 nights) and the `stays` source of « Déjà payé »; the payload pin leaves out the per-night fields of rule 53 (`withoutSuperseded`), every other field still pinned.
- [x] `tests/vat-regime-golden.unit.test.js` — its four `finance/dashboard/*` captures rewritten for rule 14 after checking that, the added fields removed, each is byte for byte the previous capture.

### Client tests (Vitest)
- [x] `pages/__tests__/FinancePage.yoy-pills.test.jsx` (6) — rules 15-18: the tiles' and hero's pills (points for the occupancy, « — vs N-1 » without a base), RevPAR and open nights, definitions naming their source, one notice under the hero, no history, an older payload unchanged.
- [x] `pages/__tests__/FinancePage.occupancy-trend.test.jsx` (3) — rule 18: the scope's series and last year's with the table view, no dashed series without a comparable month, one logement without small multiples.
- [x] `utils/__tests__/comparisonPill.test.js` (5) — rules 16, 19, 24: metric → pill props, not comparable, one-decimal rate, partial span, cents under 100 €.
- [x] `pages/__tests__/FinancePage.round2.test.jsx` (6, 2026-11-06 round 2) — rules 28-30 and dashboard rule 57: « et N-1 » only with its series, `ratio` on the occupancy chart, « payé » wording in the panel / projection / legend, an `UNKNOWN_EXERCISE` refusal offering « Exercice en cours », any other refusal not.
- 2026-11-06 round 2: `comparisonPill.test.js` and `FinancePage.yoy-pills.test.jsx` pin rule 27 (no span in the pills; the notice says it); `FinancePage.review-fixes.test.jsx` cites rule 27 instead of 19.
- [x] `pages/__tests__/FinancePage.review-fixes.test.jsx` (8, 2026-11-06) — rules 19, 20, 24, 25, 26 and dashboard rules 53-55: complete pill without span, occupied nights, RevPAR to the cent, `yDomain`, chart row alignment, « Déjà payé », the « Logements » tile without RevPAR, the per-night basis in the definition.
- Fixture: `pages/__tests__/financeComparisonFixtures.jsx`. The existing FinancePage suites (older payload) pass unchanged.
- 2026-11-05 follow-up: the five server suites pin the clock for the whole file (`mock.timers`, Date = 2026-11-05) and the closed-exercise rows of `financeComparisonFixture.js` carry `date-literal-ok` (`specs/tech/server-test-isolation.md` rule 7, `scripts/check-test-dates.mjs --strict`). The banner became a light card (`finance-dashboard-redesign.md` rule 52), so the pills of rule 16 sit in their light-surface style; the hero is two columns from `lg` only, so each pill stays on one line from `sm` up.

### Manual UI verification (2026-11-05, isolated instance on ports 47130 / 47131, throwaway DB)
Seeded: two logements (Granja all year, Estiva closed November-March), 99 stays over 2025-2026, booking
dates from 2025-01 (snapshot known).
- [x] Desktop 1280, exercise 2026: pills on « Encaissé » (+44,4 %), « Réservations » (+20,0 %), nuits (+52,1 %), occupancy (+10,9 pt), revenue per night (−4,3 %, red), RevPAR (+45,4 %); « 579 nuits ouvertes »; RevPAR definition opens; occupancy chart 2026 solid over 2025 dashed, small multiples below.
- [x] Desktop 1280, exercise 2025: every pill « — vs N-1 » and one notice « Pas de comparaison avec l'an dernier : les données commencent en janvier 2025. »; the chart without a 2025 dashed series.
- [x] Desktop 1280, Estiva selected: the chart in Estiva's colour, no small multiple.
- [x] Mobile 390: hero figures two across, pills wrap, tiles two across, no horizontal scroll.

## 8. Out of scope

- A room-only revenue (« hors options et taxe ») — see §9.
- Comparing the operational tiles (« À encaisser », « En retard ») and the channels' commission.
- A second « as it stood » reading including the stays cancelled since (see §9).

## 9. Open questions

**Resolved by default (2026-11-05, brief rule 12 — safest and simplest):**
- Q: RevPAR and ADR on the room revenue only (« hors options et taxe », as the design page's caption
  says)?
  - **Decided 2026-11-06 (Adrien, D-HC9):** on the revenue of the nights, tourist tax excluded, options
    included — `finance-dashboard-redesign.md` rule 53. The answer below is history.
  - A (2026-11-05): No — on the page's revenue basis, as rule 25 of the dashboard already decides (« revenu
    moyen », extras included). The room-only part of a stay is not stored uniformly (a platform stay
    carries one net amount, no lines), so a second revenue basis would be a figure derived two ways on
    one page, and the « Logements » tile already shows a RevPAR on this basis. Adrien may reopen it as
    a separate change of rule 25.
- Q: The tourist tax inside the per-night figures (D-HC8 excludes it from the average basket)?
  - **Decided 2026-11-06 (D-HC9):** excluded (dashboard rule 53). The answer below is history.
  - A (2026-11-05): Kept as rule 25 has it today, for the same reason: changing the basis would change
    `hero.revenuePerNight` and `tiles.properties.revPar`, which rule 14 forbids. To revisit with rule
    25 if Adrien wants it.
- Q: « Last year as it stood » with the stays cancelled since (the booking pace's cancellation
  ledger)?
  - A: The comparison reads last year exactly as `hero.yoy` does (rule 21: the stays on the books,
    created by `today − 1 year`), so the revenue pill and the badge are one figure. The pace's rule is
    reused for **when** last year compares (tracking start, `comparableFrom`, rules 4 and 6).
- Q: Where do the comparisons live — on each tile object, or in one place?
  - A: One place, `comparison.metrics.<key>`, keyed like the hero / tile figures; the hero's scalar
    fields could not take an object without changing their type.
- Q: The per-logement occupancy series' last year?
  - A: Already present (`occupancy[].months[].previous`, rule 23); only the all-logements series is new.
- Q: A separate « Occupation » section with its own four tiles, as on the design page?
  - A: No — the hero already shows nights, occupancy and revenue per night, and rule 8 of the dashboard
    forbids a tile repeating them. RevPAR and the open nights join the hero's grid, the pills go under
    the figures. Decided in the UI round (2026-11-05).
- Q: The tiles' colour dot?
  - A: A tile with a definition shows the « i » where the dot was (`SelectableTile`, report grammar rule
    2): with the new payload the six tiles carry an « i » and no dot. An older payload keeps the dots.
