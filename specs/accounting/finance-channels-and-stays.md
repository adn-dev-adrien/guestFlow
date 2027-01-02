# Finance — « Canaux et séjours », comparison on the months done, aligned tiles, plan comptable as a tab

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/finance-pages-merge` |
| **Created** | 2026-12-15 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

Summary for decision: `docs/specs/2026-12-15-finance-pages-merge-and-layout.html` (choices of 2026-12-15 in §9).

This spec **amends** `specs/accounting/finance-last-year-whole-exercise.md` rules 6, 7 and 9,
`specs/accounting/finance-dashboard-redesign.md` rules 12, 13, 22-23 and 26, `specs/accounting/finance-revpar-year-over-year.md`
(its pills), `specs/accounting/stay-profile.md` (its page, rules 12 and 17) and
`specs/accounting/platform-monthly-nights-and-revenue.md` (its page, rule 13, its ranking's change), and
`specs/accounting/accountant-accounting-export.md` (the « Plan comptable » page becomes a tab of Comptabilité). Each amended rule
carries a dated note pointing here.

---

## 1. Context

On 15/12/2026 Adrien compared the production (v4.30.0) with a shadow of master on a copy of the production data:

- **Comparisons.** Since #1332 every change badge compares the whole exercise on both sides: on 15/12 the hero read
  « −58 % vs N-1 » (13 948 € sold for the exercise 2026-2027, mostly months to come, against the whole 2025-2026),
  where v4.30.0 read « +442 % » on the two months over. Adrien wants the charts to keep last year's whole exercise
  (#1332) but every figure of comparison to read only the months already done or in progress.
- **Tiles.** On a wide screen the tiles sit on one row; « 4 logements » leaves its tile and the amounts do not line
  up, as titles of one and two lines push them down.
- **Logements strip.** On a laptop the strip cuts « Bons cadeaux » with no sign that more cards follow.
- **Revenu par mois / Taux d'occupation.** Side by side, each at its own height (dashboard rule 26): a large blank under
  « Revenu par mois » on a wide screen.
- **Two pages say the same thing.** « Profil des séjours » splits the stays by channel (stays, amount) and
  « Plateformes par mois » ranks the same channels (nights, amount). Adrien likes the second page's presentation.
- **Plan comptable** is a menu entry of its own, next to « Comptabilité », though it is the accounting settings.

## 2. Goal

The finance pages compare like with like (this year's months done or in progress against the same months last year,
while the charts show both years whole), read at a glance (aligned tiles, nothing cut, no blank), say each thing once
(one page « Canaux et séjours ») and keep the accounting in one place (Comptabilité with a « Plan comptable » tab).

## 3. Functional rules

### 3.1 Comparison with last year: the months done or in progress

1. **Comparison span.** Every change figure of the finance pages (badge, pill, « N-1 : … » value, change column,
   share points) compares the **months of the window up to and including the current month**, on both sides: this
   year's figures of those months as the page shows them (past and already booked, the whole current month included),
   against last year's **final** figures of the same months shifted one year back. The span is still clamped to the
   coverage start (dashboard rules 17-18). A window entirely past compares whole (unchanged); a window entirely to
   come has no comparison (« — vs N-1 », reason `noCurrentValue`-like: `notStarted`).
2. **What it covers.** The hero badge and the four hero metrics (nights, occupancy, revenue per night, RevPAR), the
   tiles' pills (Encaissé, Caisse interne, Séjours), the logement table's change column, the « meilleur mois » insight
   (already on months over, unchanged), the ranking of « Canaux et séjours » (exercise totals' change and each
   channel's share points), and « Encaissé » last year (final collected amount over the same months).
    > 2027-01-02: amended by specs/planning/mobile-dashboard-exercise-cash.md rule 23 — « Encaissé » compares what was received by the same day in both years, like « Trésorerie de l'exercice »; the other figures keep this rule.
3. **What it does not change.** The figures themselves (hero revenue, tiles, ranking values) keep the whole window
   (13 948 € on 15/12). The charts keep last year over the whole exercise (#1332 rules 1-5). A month to come keeps its
   last-year value in a chart and in a monthly table, with no change figure (« — vs N-1 »).
4. **Notice.** One notice per page states the span when it is shorter than the window: « Comparé à l'an dernier
   d'octobre à décembre, mois en cours compris. » (first and last month of the span, French month names, « mois en cours
   compris » when the span ends on the current month). The coverage reason, when it applies, joins in the same sentence
   (#1332 rule 7). The sentence « Année en cours : les mois à venir ne comptent que les séjours déjà réservés. » is gone.
5. **Accounting synthesis.** Unchanged (`asItStood`, #1332 rule 10).

### 3.2 Suivi financier — tiles

6. **One row from `xl`, aligned.** From `xl` (≥ 1536 px) all tiles sit on one row (as today); from `md` to `xl`, four per
   row; on `xs`, two per row. In every layout each tile's title holds on **one line** (no wrap, no ellipsis needed: the
   titles are short), so the amounts of a row share one baseline; a tile with a pill keeps it under its caption.
7. **Short titles, values without their unit word.** Titles: « Encaissé », « À encaisser », « Caisse interne »,
   « Versements », « En retard », « Séjours », « Logements », « Canaux », and a plugin's unit tile as the server names it.
   The figure of « Séjours » is the count alone (« 15 », caption « 7 à venir »), of « Logements » the count alone (« 4 »,
   caption « en tête : Granja »; one logement selected: its revenue, unchanged). The pill of « Séjours » reads
   « N-1 : 52 ». No title repeats its figure's word (« jamais deux fois la même info »).
8. **Nothing leaves its tile.** A figure never overflows its tile at any width from 360 px: the test is a 7-figure amount
   (« 1 234 567 € ») in the narrowest tile of each layout.

### 3.3 Suivi financier — logements strip

9. **Scroll with two arrows, everywhere.** The strip stays one row and scrolls sideways (scroll-snap per card), with a
   « Précédent » / « Suivant » pair of icon buttons (44 px, French tooltip and `aria-label`) at its right end. Each button
   is disabled at its end of the strip; both are hidden when every card fits. The left and right arrow keys move the
   focus from card to card (radiogroup behaviour, unchanged). The selected card is scrolled into view on load.

### 3.4 Suivi financier — revenue and occupancy

10. **One under the other, full width.** « Revenu par mois » takes the full width, then « Taux d'occupation » the full
    width: the all-logements chart, then « Par logement » as a row of small charts (four per row from `md`, two on `xs`).
    No card leaves a blank beside or under it. Dashboard rule 26 (each card at its own height) is void.
    > **Sans test** — pure layout (grid sizes), checked by hand on the shadow at 1920, 1280 and 390 px.

### 3.5 « Canaux et séjours » — one page for the two

11. **The page.** « Profil des séjours » and « Plateformes par mois » become one page « Canaux et séjours » at
    `/finance/canaux`, third entry of the Suivi financier menu (order 15). Its title and its menu entry read « Canaux et
    séjours ». `/finance/profil` and `/finance/plateformes` open it (redirect, query kept where it maps).
12. **Layout — that of « Plateformes par mois ».** Toolbar: exercise, logement, measure. Then, in order: « Classement par
    exercice » (unchanged presentation), « Par mois » (the stacked chart), « Détail par mois » (the table), then
    « Répartition des séjours » (rule 15). The month and custom windows of the former Profil page are not carried over:
    the page reads one exercise.
13. **Measures.** The measure selector reads « Nuits · Séjours · Montant · Panier moyen ». Each measure drives the ranking,
    the chart and the detail table alike:
    - **Nuits**, **Montant**: unchanged (`platform-monthly-nights-and-revenue`).
    - **Séjours**: the number of stays of a channel; a stay counts **once, in the month of its arrival** (and in the
      exercise of its arrival), while its nights and its amount still spread over the months they fall in. A channel
      may therefore show nights and no stay in a month (example of 15/12: Abracadaroom, 1 night in October 2026, 0 stay
      in 2026-2027, its stay arrived in September 2026).
    - **Panier moyen**: a channel's amount ÷ its stays, both counted at arrival (the stay's whole amount net of
      commission, tourist tax excluded), `—` when there is no stay. Its ranking shows no share column (an average has no
      share); its chart draws one line per channel instead of stacked bars; its detail table shows the value per cell
      and the month's average in the total column.
    All four are computed by the server (CLAUDE.md §6.0).
14. **Channels listed one by one.** Every channel with at least one night or stay in the exercise or the previous one
    has its row; no « Autres » group (the former Profil grouped the small channels).
15. **« Répartition des séjours ».** The former Profil's split by **Durée · Délai · Tranche de prix** (its « Canal »
    dimension is dropped: the ranking shows it), each row stays and amount and share, counted at arrival, for the selected
    exercise and logement. Its « Nombre / Montant » switch is gone: both columns show.
16. **The average basket per month** of the former Profil is no longer a card: it is the « Panier moyen » measure of
    « Par mois » and « Détail par mois ». Month to come: last year's value shown, no change (rule 3).
17. **Footnote.** The note under « Détail par mois » no longer says « mois à venir comparés à l'an dernier à la même
    date » (void since #1332); it reads « Nuits comptées dans le mois où elles sont dormies, séjours dans le mois de leur
    arrivée ; montant net hors taxe de séjour. » The values of a cell and their share sit on the cell's top line
    (today the dashes and the figures are misaligned).

### 3.6 Comptabilité — « Plan comptable » tab

18. **Fourth tab.** Comptabilité's tabs read « Synthèse · Encaissements · Écritures · Plan comptable ». The last one
    holds the former « Plan comptable » page unchanged (accounts, Mollie journal); on that tab only, the page bar carries
    its « Enregistrer » and « Annuler ». Leaving the tab with unsaved changes asks as the page asked before
    (`useDirtyFormGuard`).
19. **One door.** The « Plan comptable » menu entry is removed. `/comptabilite/plateformes` opens Comptabilité on the
    tab (`?tab=plan`); the « Plan comptable » links of Paramètres › Plateformes and › TVA & exercice open the tab. The
    tab follows the page's roles (admin, accountant) as the former page did.
21. **One save on the tab** _(loop dec3, accounting-export-7, 2026-12-25)_. The « Journal Mollie » fields are part of the tab's draft: the
    bar's « Enregistrer » saves them (after the accounts), « Annuler » restores them, and the unsaved-changes guard counts them; the card has no
    button of its own. The tab strip keeps its room beside a bar with no subtitle, so « Plan comptable » is not cut at 1280 px. Test:
    `client/src/plugins/accounting-export/__tests__/PlatformAccountsPage.mollie-single-save`.

20. **The month in progress is worded « en cours » (2026-12-25, loop dec3).** Each month of the monthly payload carries `current` (the month of today); the table's hatched marker under a month not yet over reads « en cours » for it and « à venir » for the later ones.
    Tests: `server/src/tests/platformMonthly.current-month.unit.test.js`, `client/src/pages/__tests__/ChannelsAndStaysPage.current-month.test.jsx`.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | Path | Status | Responsibility |
|---|---|---|---|
| utils | `server/src/domains/finance/utils/financeComparison.js` | M | `comparisonWindow` clamps the span to the months up to the current month (rule 1), reason `notStarted` for a window to come, notice per rule 4; `asItStood` branch unchanged |
| models | `server/src/domains/finance/models/financeDashboardModel.js` | M | Hero badge, hero metrics, tiles' pills, logement table over the clamped span (rules 1-2), « Encaissé » last year by the same day; figures and charts unchanged (rule 3) |
| utils | `server/src/domains/finance/utils/platformMonthly.js` | M | Per cell and per ranking row: `stays` (counted at arrival) and `basket` (amount ÷ stays at arrival), their previous values and changes; the ranking's change and share points over the clamped span; no change on a month to come; every channel listed (rules 13-14, 16) |
| models | `server/src/domains/finance/models/platformMonthlyModel.js` | M | Reads each stay's arrival date and whole net amount for the two new measures |
| utils | `server/src/domains/reservations/utils/stayProfile.js` | M | Serves the « Répartition » dimensions (length, lead time, price band) for an exercise and a logement; the channel dimension and the basket leave its payload |
| models | `server/src/domains/finance/models/stayProfileModel.js` | M | Unchanged queries; follows the payload change |
| controllers / routes | `server/src/domains/finance/controllers/platformMonthlyController.js`, `server/src/domains/finance/controllers/stayProfileController.js` | M | Same endpoints, payloads per §4.3 |

A server file that would pass 1 500 lines is split, never added to the size baseline (CLAUDE.md §6.1).

### 4.2 Client side (`client/src/`)

| Layer | Path | Status | Responsibility |
|---|---|---|---|
| pages | `client/src/pages/ChannelsAndStaysPage.jsx` | C | The merged page (rules 11-17): toolbar, ranking, chart, detail table, « Répartition des séjours » |
| pages | the two former pages « Profil des séjours » and « Plateformes par mois » | D | Deleted, replaced by the merged page |
| components | `client/src/components/PlatformRanking.jsx`, `client/src/components/PlatformMonthlyChart.jsx`, `client/src/components/PlatformMonthlyTable.jsx` | M | The two new measures (no share column, line chart for « Panier moyen »), the aligned cells and the footnote (rule 17) |
| components | `client/src/components/StayBreakdownCard.jsx` | C | « Répartition des séjours »: segmented Durée · Délai · Tranche de prix over a `ShareTable` (stays, amount, share) |
| components | `client/src/components/ChoiceCardStrip.jsx` | M | Scroll-snap, the two arrow buttons, disabled at the ends, hidden when all fits (rule 9) |
| pages | `client/src/pages/FinancePage.jsx` | M | Tiles grid and short titles (rules 6-8), revenue and occupancy stacked (rule 10), the new notice wording read from the server |
| constants | `client/src/constants/financeMenu.js`, `client/src/constants/roles.js`, `client/src/constants/platformMonthly.js`, `client/src/constants/stayProfile.js` | M | One menu entry and path, the new measures' labels, the former Profil texts kept only where the breakdown uses them |
| root | `client/src/App.jsx` | M | Route `/finance/canaux`, redirects from the two former paths |
| plugins | `client/src/plugins/accounting-export/AccountingPage.jsx`, `client/src/plugins/accounting-export/PlatformAccountsPage.jsx`, `client/src/plugins/accounting-export/index.js`, `client/src/plugins/accounting-export/PlatformAccountsLink.jsx`, `client/src/plugins/accounting-export/synthesisCopy.js` | M | The fourth tab hosting the plan comptable body (its bar actions on that tab only), redirect of the former route, menu entry removed, the settings links to `?tab=plan` (rules 18-19) |
| plugins | `server/src/plugins/accounting-export/manifest.json` | M | Version bump, French changelog line, « Demande le SDK … de GuestFlow. » |

**Component reuse declaration:** consumes `PageActionBar`, `PageTabs`, `Panel`, `SegmentedSelect`, `ShareTable`,
`NoComparisonNotice`, `PlatformRanking`, `PlatformMonthlyChart`, `PlatformMonthlyTable`, `ChoiceCardStrip`; creates
`StayBreakdownCard`.

### 4.3 API contract

- `GET /api/finance/dashboard`: `comparison` gains `span: { from, to } | null` (the compared months) and its `notice`
  follows rule 4; `comparison.reason` may be `notStarted`. Every `previous` / `change` of the comparison reads the
  clamped span. Charts' `previous` unchanged.
- `GET /api/finance/platforms-monthly`: each `months[].cells[channel]` gains `stays`, `basket` (and the same under
  `previous`, `change.stays`, `change.basket`); `ranking.exercises[].rows` gains `stays` and `basket` lists beside
  `nights` and `net`; `ranking.exercises[].total` gains `stays` and `basket`; `ranking.exercises[].change` and each row's
  `shareChange` read the clamped span; a month to come carries `change: null`. `comparison.notice` per rule 4.
- `GET /api/finance/stay-profile`: `dimensions` without `channel`; `basket` removed. Exercise window only.

## 5. Data model

None. **Data impact:** none, read-only change.

## 6. UI / UX

Mock-up: `docs/specs/2026-12-15-finance-pages-merge-and-layout.html` (the Comptabilité tab there is drawn as the
second; it is the fourth, rule 18). Tokens and variants of `DESIGN.md` only; `kpiValue` and `kpiLabel` unchanged.

- **Desktop ≥ 1536 px:** eight tiles on one row, titles on one line, amounts on one baseline; strip with arrows when it
  overflows; revenue then occupancy, full width.
- **900-1536 px:** four tiles per row, two aligned rows.
- **Mobile ≤ 600 px:** two tiles per row; the strip scrolls by finger and by its arrows; « Par logement » two per row;
  « Canaux et séjours » keeps the former Plateformes mobile layout (stacked rows), the measure selector wraps under the
  toolbar; the Comptabilité tabs scroll as today.

## 7. Test plan

### Server unit tests
- `server/src/tests/finance-comparison-months-done.unit.test.js` (new, 9 tests): span up to the current month (whole current
  month, booked stays included), last year final on the same months, past window whole, window to come `notStarted`,
  coverage clamp joined, notice wording (one month, several, with coverage), « Encaissé » last year by the same day, the
  synthesis unchanged.
- `server/src/tests/platform-monthly-stays-basket.unit.test.js` (new, 7 tests): stays at arrival (a stay across two months and
  across two exercises), basket = amount ÷ stays at arrival, `—` with no stay, no « Autres » group, ranking change on the
  span, no change on a month to come.
- `server/src/tests/platform-monthly-span-edges.unit.test.js` (new, 2 tests, review of 2026-12-15): no value on the span → share points null; a span before the history while later months compare → the span's notice.
- Existing suites asserting the whole-window badge (#1332: `finance-last-year-whole-exercise`, `finance-comparison-window`,
  `finance-comparison-review-fixes`, `finance-yoy-comparison`), the platforms payload (`platformMonthly.*`) or the Profil
  payload (`stay-profile`, `stay-profile.review-fixes`, `finance-tax-in-total-shared`, `finance-window-impossible-month`) are
  updated in place, each change citing this spec; `stay-profile.other-fold` is deleted with the « Autres » group.

### Client tests
- `client/src/pages/__tests__/ChannelsAndStaysPage.render.test.jsx` (16 tests, the former Plateformes page's suite moved and extended) and `ChannelsAndStaysPage.precision.test.jsx` (9): the four measures, the breakdown switch, the
  former paths redirect.
- `client/src/hooks/__tests__/useDirtyFormGuard.same-path-tab.test.jsx` (new, 1 test, review of 2026-12-15): the « Comptabilité » menu entry leaves a dirty « Plan comptable » tab only after asking.
- `client/src/components/__tests__/ChoiceCardStrip.arrows.test.jsx` (new, 4 tests): arrows disabled at the ends, hidden when all fits.
- `client/src/pages/__tests__/FinancePage.tiles-aligned.test.jsx` (new, 3 tests): short titles, « Séjours » and « Logements » figures
  without their word.
- `client/src/plugins/accounting-export/__tests__/AccountingPage.plan-tab.test.jsx` (new, 5 tests): the tab, its bar actions, the
  dirty guard, the former route.
- Tests of the two former pages moved to the new page's files or were deleted with their page (the six `StayProfilePage.*` suites);
  `client/src/constants/__tests__/financeMenu.channels-and-stays.test.js` (1) replaces the two menu-entry tests.

### Manual UI verification (shadow on a copy of the production data)
- Suivi financier 2026-2027 on 15/12: badges on October-December, notice, charts whole; exercise 2025-2026 unchanged.
- Tiles at 1920, 1280 and 390 px: one line of titles, amounts aligned, nothing outside a tile.
- Strip at 1280 px: arrows, « Bons cadeaux » reachable.
- « Canaux et séjours »: the four measures, Abracadaroom's night without a stay, the breakdown; mobile.
- Comptabilité › Plan comptable: save, cancel, leave with changes; `/comptabilite/plateformes`.

## 8. Out of scope

- The month and custom windows on « Canaux et séjours » (exercise only, rule 12).
- The booking pace and the accounting synthesis comparisons.
- Any change to a figure other than the comparisons (rule 3).

## 9. Open questions

None.

### Decisions taken while implementing (2026-12-15)
- « Répartition des séjours » shows one share column, the share of the **stays** (its amount column carries the money).
- Its amounts stay the page's « total de séjour » (tourist tax included, as the former Profil's breakdowns); the « Montant » and
  « Panier moyen » measures use the amount without the tourist tax.
- A month window ending within the current month, or a past window, compares whole and has no notice; a one-month span reads
  « Comparé à l'an dernier sur le mois d'octobre, mois en cours compris. ».
- A window whose compared span falls before the coverage start answers `noHistory` (with the coverage notice), not `notStarted`.
- « Panier moyen » ranks channels by basket, a channel with no stay last; the ranking of « Séjours » carries the share of stays.

### Resolved
- 2026-12-15 — Charts keep last year whole; figures of comparison only on the months done or in progress (Adrien).
- 2026-12-15 — The hero and tiles keep the whole window; only the comparison is clamped (Adrien, « Exercice entier,
  écart sur les mois faits »).
- 2026-12-15 — The current month counts whole on both sides (Adrien).
- 2026-12-15 — Tiles on one row, short titles on one line, amounts aligned (Adrien).
- 2026-12-15 — Strip: scroll with two arrows everywhere; revenue and occupancy one under the other, full width; page
  name « Canaux et séjours »; « Panier moyen » a measure; a stay counts once, at arrival; Plan comptable a tab only,
  menu entry removed, former address opens the tab (Adrien, decision page).
