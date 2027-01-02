# Booking pace — one answer, one curve, one row per month

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/booking-pace-readability` |
| **Created** | 2026-12-07 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

Validation summary with the interactive mock-up: `docs/specs/2026-12-07-finance-caisse-and-pace.html` (part 2). Reworks the
UI of `specs/pricing/booking-pace.md`; its counting rules (§3.1, 3.3, 3.6) stay the reference and are not repeated here. Ships
after `specs/accounting/finance-internal-cash-and-plugin-activity.md` (decision B7).

---

## 1. Context

Adrien asked on 2026-12-07 to see how bookings progress against last year, « de préférence sur un graphique », noting that the
information might exist but is hard to read. It exists: the card « Réservations à venir — à date » (`booking-pace.md`). Three
things make it hard to read:

- **No answer.** It draws three series per month (this year, last year at the same date, last year's final as a dashed ghost on
  a hidden second axis) and leaves the comparison to the eye; on a phone the twelve months scroll sideways.
- **No comparison before 10 April 2027.** Every stay entered when GuestFlow started (9 April 2026) carries its import day as
  booking date (`booking-pace.md` rule 1), so nothing is comparable until a year of booking dates exists (rule 9). Today the card
  shows small bars beside dashed ghosts. Decision Q7: **wait** — no back-fill of platform booking dates.
- **Rolling twelve months** match no season; the operator thinks « 2027 against 2026 ».

What the market does (research of 2026-12-07): HippoCamp's « Comparative N-1 » table and a curve by booking (creation) date;
Septeo's monthly barometer, a sentence and a % at a given date; Mews' and PriceLabs' cumulative booking curves this year vs the
same date last year, with last year's final; PriceLabs' own help warns that stacking series makes the graphs busy.

## 2. Goal

The operator opens the Suivi financier and reads in one line whether this stay year is ahead or behind last year at the same
date, sees it on one curve, and sees which months make the difference.

## 3. Functional rules

1. **Horizon** (decision of 2026-12-27, replacing Q5's calendar stay year): by default the **current exercise** — the fiscal
   year holding today (`fiscal year end month` setting; Solio: « Exercice 2026-2027 », October → September), like the rest of
   the page. Its months already over are drawn too, muted, with their final figures. A two-way switch « Exercice <label> » /
   « 12 prochains mois » keeps the rolling view. The choice is kept in the URL (`pace=fy|rolling`). The card always reads the
   exercise holding today, never the one picked in the page's selector (a closed exercise has no « à date »).
2. **Default measure** (decision Q6): **Nuits**. « CA des nuits » and « Réservations » stay available.
3. **The answer** (server sentence): when comparable, « En avance sur l'an dernier à la même date » / « En retard sur… » / « Au
   même niveau que… » with the % badge (tone neutral within ±5 %, as rule 11 of `booking-pace.md`), and under it « Au 7 déc. :
   29 nuits réservées, contre 27 l'an dernier à la même date. L'an dernier a fini à 324 : déjà 9 % atteints. » When not
   comparable: « 29 nuits réservées au 7 déc. » + « L'an dernier a fini à 324 nuits. » and the existing notice (rule 10) with
   its date.
4. **The curve**: cumulative value on the books over the whole horizon **by booking
   date**, from 270 days before the scope's first day to its last day. This year in solid fir up to today; last year (each date
   shifted one year) dashed `chart.lastYearEdge`; a « période du séjour » band behind the scope's stay dates; the « aujourd'hui »
   marker in `chart.today`; at today, both points and the gap between them labelled (« +2 »), coloured by tone; at the end, last
   year's final as an open circle labelled « final l'an dernier : 324 » (« final N-1 : 324 » under 600 px). Hover / tap reads
   the date, this year's value (up to today) and last year's at the same date.
5. **Not comparable** (rule 9 of `booking-pace.md`): last year's line is drawn only from the date it becomes comparable
   (`comparableFrom − 1 year` in its own calendar); before that, nothing — never the import day's vertical step, which would read
   as « everything booked on 9 April ». The final marker and the month rows' final tracks stay.
6. **One standing bar per month** of the horizon (decision of 2026-12-27, replacing the stacked rows: the card was too
   tall), twelve side by side under the curve: a sand track = last year's final, a fir fill rising from the bottom = booked
   today, a 2 px ink tick = last year at the same date (only when comparable); above the bar the écart (« ▲ +1 », « ▼ −1 »,
   « = », nothing when not comparable or for a month over), coloured by tone; under it the month and « 9 / 62 ». The bars
   share one scale. From `lg` the twelve fit the card's width; below (the pickup chips and the sidebar leave under 44 px a column) each column is 52 px wide in a horizontally
   scrollable row (scroll-snap) opened on the current month — the page itself never scrolls sideways.
7. **Tap a month** (whole column, ≥ 44 px wide, keyboard Enter/Space, `aria-expanded` + `aria-controls`) → the list of its stays opens
   under the bars, inside the card (rule 10). The curve, the answer and the pickup chips **never change**. Tap the month again, or ✕ → the
   list closes and the focus is on the month; another month → its list replaces the first. Changing the horizon closes the
   list; changing the measure or the logement reloads it. The row's `aria-label` reads its figures. *(2027-01-02, Adrien: « voir la
   liste des séjours au clic plutôt que changer l'affichage du graphique »; the month's own curve is removed.)*
8. **Pickup** chips (« Pris ces 7 / 30 derniers jours », with last year) move beside the rows on md+ and under them on xs;
   values and rules unchanged (`booking-pace.md` rule 12), scoped to the horizon.
9. When an activity card (bath, vouchers) is selected in the strip, the card is hidden (finance-internal-cash rule 12).
10. **The stays of a month** (2027-01-02) — two lists: the month (« Exercice 2026-2027 · mai 2027 ») and the same month a year earlier
    (« L'an dernier · mai 2026 »), side by side when the card is wide enough for two columns of 300 px, otherwise stacked, this year first.
    - **Which stays**: exactly those the bar counts, on the books today (cancelled ones out), within the page's logement filter: at least one night
      in the month for « Nuits » and « CA des nuits », an arrival in the month for « Réservations ». Sorted by arrival. A stay across two
      months is in both. Two fiches on the same nights (an imported duplicate) are both listed, where « Nuits » counts the night once.
    - **Each line**: first name and last name; the platform badge; arrival → departure and its nights (« 3 nuits », or « 2 de ses 3 nuits ce
      mois-ci » when it crosses the month); « réservé le 2 déc. » (with the year when it is not the arrival's); the stay's whole « total de séjour » as the rest of the page
      counts it, net of commission and without the caisse interne (« Vous percevez » of a platform fiche, not what the guest pays) (« Montant à saisir » for a platform stay with no amount). The line opens the fiche.
    - **The booking date is left out when it is not one**: a fiche created on the import day (`booking-pace.md` rule 8, read over the whole estate, so a stay never
      loses its date under a logement filter), or created after the arrival (a stay entered afterwards).
    - **Head of each list**: « 3 séjours · 1 950 € », the sum of the exact amounts, each shown to the euro. It is not the bar's « CA des nuits » when a stay crosses the month.
    - Nothing → « Aucun séjour. »; a last-year month before the coverage start (`finance-dashboard-redesign.md` rule 17) → « Aucune donnée avant juin 2025. ».
    - Loading and error show inside the list's panel, with « Réessayer »; a late answer for a month or measure already left is dropped (`booking-pace.md` rule 16).

> **Sans test** — carried by the page, already held by `FinancePage.activity-cards.test.jsx` (« the booking pace is asked for the logements only, never for a plugin card »).

## 4. Architecture

### 4.1 Server side
| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/bookingPace.js` | T | Horizon (fy / rolling), the exercise holding today (rule 1), cumulative series by booking date for a scope with the comparable cut (rules 4-5), answer sentence and tone (rule 3), rows' fields (rule 6), the two lists of a month (rule 10) |
| `server/src/domains/reservations/models/` | `server/src/domains/finance/models/bookingPaceModel.js` | T | `horizon` param; one payload carries the horizon curve; `/pace/:month` returns the month's stays, this year and last (rule 10) |
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/financeOutlookModel.js` | T | `getPaceStays` also carries each stay's id, client name, platform and « montant à saisir » |
| `server/src/domains/finance/routes/`, `server/src/domains/finance/controllers/` | `server/src/domains/finance/routes/finance.js`, `server/src/domains/finance/controllers/financeController.js` | T | `horizon=fy\|rolling` (400 otherwise); default metric `nights` |

### 4.2 Client side
| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `client/src/components/` | `client/src/components/BookingPaceCard.jsx` | T | Answer, horizon + measure switches, curve, rows, pickup; the open month and its request |
| `client/src/components/` | `client/src/components/PaceMonthStays.jsx` | C | Finance-specific: the panel of rule 10, two lists of stays; draws the server's labels |
| `client/src/pages/` | `client/src/pages/FinancePage.jsx` | T | Passes `onOpenReservation` to the card |
| `client/src/components/` | `client/src/components/PaceCurveChart.jsx` | C | Finance-specific: the cumulative curve of rules 4-5 (replaces ~~`client/src/components/PickupCurveChart.jsx`~~) |
| `client/src/components/` | `client/src/components/PaceMonthRows.jsx` | C | Finance-specific: the bullet rows of rule 6 (replaces ~~`client/src/components/PaceMonthChart.jsx`~~) |
| `client/src/components/` | ~~`client/src/components/PaceMonthChart.jsx`~~, ~~`client/src/components/PickupCurveChart.jsx`~~ | removed | Superseded |

Consumed: `PlatformChip`, `YearOverYearBadge`, `LoadingState`, `ErrorAlert`, `useLatestRequest` (rule 16 of `specs/pricing/booking-pace.md` keeps holding).

### 4.3 API contract
`GET /api/finance/pace?metric=nights&horizon=fy&propertyId=` →
`{ asOf, horizon: { kind, label, from, to }, metric, comparable, comparableFrom, answer: { tone, title, change, text, notice },
curve: { from, to, today, stayFrom, points: [{ date, current|null, lastYear|null }], finalLastYear }, months: [{ month, label,
tick, current, sameTimeLastYear|null, lastYearFinal, delta|null, tone, ariaLabel }], pickup }` — a point every
3 days. `GET /api/finance/pace/:month?metric=&propertyId=` (2027-01-02) → `{ month, title, thisYear, lastYear }`, each list
`{ label, countLabel, total, emptyText|null, rows: [{ id, clientName, platform, datesLabel, nightsLabel, bookedLabel|null, amount, amountMissing }] }`
(`title` « Séjours de mai », « Séjours d'avril »).

Implemented payload, additions to the contract above: `horizons: [{ kind, label }]` (the switch's two labels, « Exercice 2026-2027 » /
« 12 prochains mois »; `horizon.kind` is `fy` or `rolling`); `curve.finalLabel` (last year's final as printed on the marker) and `curve.gap: { current, lastYear,
label, tone } | null` (the gap at today, over the comparable months — the same figures as the answer); `months[]` also carries
`past` (true for a month already over: muted, `deltaLabel` empty), `figures` (« 6 / 62 »), `deltaLabel` (« ▲ +2 », « ▼ −1 », « = », empty when not comparable) and `bar: { final, current, tick }` (percent of the shared
scale, `tick` null when not comparable); `answer` is `{ tone, title, change, text, notice }`. `pickup` keeps its shape, scoped to the
stays arriving in the horizon (last year: the same range a year earlier).

## 5. Data model
None.

## 6. UI / UX
As in the mock-up. xs: switches wrap under the title, the curve keeps 230 px height with quarter ticks every four months,
rows stack, pickup under the rows. md/lg: rows and pickup side by side.
The list of a month (rule 10): mock-up `docs/specs/finance-pace-month-stays.html`; a panel right under the bars
and their caption (before the pickup chips on xs, full width under both on md+), lines ≥ 44 px high, ✕ 44 px;
at 390 px the two lists stack and nothing scrolls sideways.

## 7. Test plan
- `server/src/tests/booking-pace-readability.unit.test.js` (13 tests) — exercise horizon; curve points and the
  comparable cut (no import step); answer tones and sentences; rows' écart « = »; `horizon` 400.
- `client/src/components/__tests__/BookingPaceCard.readability.test.jsx` (7 tests; shared payloads in `bookingPaceFixtures.js`) — answer, switches, rows (tick only when comparable),
  aria.
- `server/src/tests/booking-pace-exercise-horizon.unit.test.js` (4 tests) — exercise bounds and label for a September and a December closing, months over flagged `past` with no écart, curve and pickup over a horizon starting in the past.
- `client/src/components/__tests__/PaceMonthRows.bars.test.jsx` (2 tests) — fill height from the bottom, `past` flag, whole column as the button.
- `client/src/pages/__tests__/FinancePage.pace-horizon.test.jsx` (2 tests) — `pace=` read from and written to the URL, no dashboard reload.
- `booking-pace.unit.test.js`, `finance-charts-readability.unit.test.js`, `BookingPaceCard.test.jsx` and `.stale-answers.test.jsx`
  moved to the new payload; the tests of the removed components (`PaceMonthChart.touch-target`, the pace cases of
  `FinanceCharts.readability`) are deleted. Update or retire the tests of the removed components; E2E `pace-chart-phone` rewritten (removed 2026-12-27, `specs/tech/test-suite-diet.md` rule 5: pure geometry) for the
  rows (no horizontal scroll, one tap opens a month at 390 px).

- `server/src/tests/booking-pace-month-stays.unit.test.js` — (7 tests) — rule 10: which stays (crossing, arrival only, cancelled, filter), labels, booking date left
  out (import day, entered after the arrival), totals, uncovered last year, client name and platform from the database.
- `client/src/components/__tests__/BookingPaceCard.month-stays.test.jsx` (7 tests) — rules 7 and 10: the curve and the answer stay, toggle, ✕ and focus, another
  month, measure reload, horizon closes, line opens the fiche, error and retry, late answer dropped.

## 8. Out of scope
Back-filling booking dates from platform exports (decision Q7: wait for 10 April 2027). Market data. The bath and vouchers.

## 9. Decisions (2026-12-07)
Q5 stay year with a switch to rolling 12 months · Q6 nights by default · Q7 wait for 10 April 2027, no back-fill · Q8/B7 second PR.

**Decisions of 2026-12-27** (mock-up `docs/specs/booking-pace-exercise-compact.html`): the horizon is the current exercise, no
longer the calendar stay year (rule 1) · the months are standing bars side by side (rule 6) · the curve, the answer, the pickup
chips and every other part of the card stay exactly as they are (place, height, format) · « 12 prochains mois » stays as the second horizon. The `year` horizon
kind becomes `fy`; `horizons` reads « Exercice 2026-2027 » / « 12 prochains mois ».

**Decisions of 2027-01-02** (mock-up `docs/specs/finance-pace-month-stays.html`): the two years side by side · the amount is the stay's whole total, as the operator earns it (255 € for a 300 € stay with 45 € of commission) ·
arrival and departure, plus the booking date. The curve of a single month is given up.

## 10. Implementation notes and deviations (2026-12-07)
- **This year's line starts the day booking dates are trusted** (`paceStart`): before it, `current` is null in the points, so
  the import day's vertical step is not drawn on this year's side either (rule 5 only names last year's line; same reasoning).
- The horizon's rows list the stay year's twelve months, past ones included (`Année 2027` read in July 2027 shows January to
  June at their final figures).
- The curve of a horizon sums the covered months only for last year (a month before the coverage start has no last year); the
  answer, the gap and the final marker use the same months, so the three always agree.
- `horizon` is held by `FinancePage` (the URL belongs to the page) and passed to the card; changing it does not reload the
  dashboard (`paramsKey` ignores `pace`).
- E2E `pace-chart-phone` rewritten for the rows (removed 2026-12-27, `specs/tech/test-suite-diet.md` rule 5).
- **Visual check on a copy of the dev database (2026-12-07, 1280 and 390 px):** the notice now reads « … : il faut un an de dates de
  réservation. D'ici là, la courbe de l'an dernier ne part que de cette date. » (the line IS drawn from the comparable date, rule 5;
  « n'est pas tracée » contradicted the chart). The « période du séjour » label is drawn only when the band is at least 110 px wide (a
  month opened on a phone left it clipped over the final label).
- **Review of 2026-12-07 (fresh reviewer), fixed:** (1) with a horizon only partly comparable, this year's line summed every month while
  the answer, the gap and last year's line kept the comparable ones — the curve now draws the answer's months, and the sentence names
  them (« Sur 9 mois comparables, au 7 déc. : … »; not comparable: « L'an dernier a fini à … sur 7 mois connus. »); (2) the curve
  was read month by month for every point (≈ 3 s on 1 500 stays) — contiguous months are read in one pass, over the stays touching
  them only; (3) the nightly plugin-removal E2E contract (`e2e/removal/coreContract.js`) expects `answer`, `curve`, `months`,
  `pickup`; (4) the curve's window always holds today (a month more than 270 days away drew no line of this year); (5) the gap reads
  « = » when it rounds to 0 € ; (6) a tap's tooltip is dropped when the curve changes; row figures may wrap on a phone (long CA).
