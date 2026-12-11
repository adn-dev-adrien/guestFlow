# Finance — HT collection band and last year's dashed line

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/finance-ht-collection-and-last-year-line` |
| **Created** | 2026-12-11 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Mock-up** | `docs/specs/2026-12-11-finance-ht-collection-and-last-year-line.html` |

---

## 1. Context

On « Suivi financier » (`client/src/pages/FinancePage.jsx`):

- « Revenu par mois » (`MonthlyRevenueChart`) draws last year beside each month as a second, sand
  column (specs/accounting/finance-dashboard-redesign.md rule 22). Two columns per month halve the width of
  this year's column and make the chart hard to read.
- The hero card (`FinanceHero`) gives the HT revenue only as a small « … € HT · » mention under the
  big figure. The tiles « Déjà payé » / « À encaisser » are TTC, and « À encaisser » spans every
  exercise (it is the dunning tool), so nothing says how much of this year's HT revenue is
  already in the bank and how much is still to come.

The server already computes everything needed: `summary.revenueTotalHt`, the per-stay HT of what
was collected (`htAmount(r, comptaCollected(r), vatOf(r))`), and last year's monthly revenue.

## 2. Goal

The operator reads last year's monthly revenue as a dashed line over this year's columns, and sees
the window's HT revenue split into « encaissé » and « reste à encaisser » at the top of the page.

## 3. Functional rules

**Last year on « Revenu par mois »**

1. Last year's monthly revenue is drawn as a **thin dashed line over the columns** (colour
   `chart.lastYearEdge`, 1.5 px, dash 4 3), with a small hollow dot on each month. Choice 1 of the
   mock-up (2026-12-11): over, not behind, so it stays visible in months where this year exceeds
   last year.
2. The sand columns are **removed**: last year appears once (choice 2). This year's stacked column
   (« Payé ou passé » + « À venir ») takes the freed width.
3. The line uses the same values and the same comparability rule as today's `previous`
   (rule 22 of specs/accounting/finance-dashboard-redesign.md): a month without a comparable previous value
   is a **gap** in the line (no zero, no interpolation across it).
4. No comparable month at all → no line, no legend entry, and the existing « Pas encore d'an
   dernier à comparer. » stays.
5. Legend: a short dashed stroke labelled with last year (`fiscalYear.previousLabel`, e.g.
   « 2025 ») replaces the sand swatch. The tooltip is unchanged (one line per year).

**HT revenue band in the hero card**

6. Under the big figure, the hero card shows a band: a two-segment bar (encaissé in
   `primary.main`, reste in `chart.upcoming`) and three amounts — **CA HT**, **encaissé HT**,
   **reste à encaisser HT**. It replaces the « … € HT · » mention (choice 3); the line keeps
   « net de commissions · N séjours ».
7. The band follows the **selected window**, like the rest of the hero card (choice 4): the
   exercise by default, a month or a custom range when chosen, the selected logement when one is.
   The window is named once, by the card's title: the band's first label is « CA HT des séjours »
   (2026-12-11, review: « CA HT · Exercice 2026-2027 » repeated the title just above, and in the
   all-domain view « des séjours » says why it can differ from the big figure, rule 13).
8. All three amounts are computed by the server, **per stay** of the window:
   `remainingHt = max(0, stayHt − collectedHt)`, `collectedHt = stayHt − remainingHt`. Summed over
   the window, `total = collected + remaining` holds exactly (to the cent). An overpaid stay counts
   as fully collected; its excess never reduces another stay's remainder.
9. `ratio = collected / total` (null when total is 0), drives the bar; the client draws it as is.
10. The band is shown even when no stay is under VAT (`showHt` false), but its labels drop « HT »:
    « CA des séjours », « encaissé », « reste à encaisser » — specs/accounting/vat-optional-mode.md
    rule 12 (d) (no HT figure for an operator without VAT). Adrien, 2026-12-11, superseding the mock-up's
    « the label HT stays ».
11. Total 0 (empty window) → the band shows three « 0 € » and an empty bar, no division error.
12. The tiles « Déjà payé » and « À encaisser » are unchanged (TTC; « À encaisser » stays all
    exercises).

13. The band is the stays' own: with a plugin card selected (`hero.activity`) it is not drawn, and in the
    all-domain view it covers the stays only (plugin revenue has no collection state), as the server sends it.

**Edge cases:**
- A refund larger than what was collected on a stay → that stay is all remaining (its `collectedHt`
  floored at 0, `remainingHt` capped at its own `stayHt`); the other stays are untouched.
- Phone (`xs`): the three amounts stay in one row of three columns (labels may wrap to two lines,
  amounts never wrap); the chart keeps its month initials and draws the line the same way.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `models/` | `financeModel.js` | T | In the summary loop, accumulates per stay `collectedHtCapped` and `remainingHt` (rule 8); returns `htCollection: { total, collected, remaining }` |
| `models/` | `financeDashboardModel.js` | T | Puts `hero.htCollection = { total, collected, remaining, ratio }` in the payload (rules 6-11) |
| `tests/` | `finance-ht-collection.unit.test.js` | C | Rules 8, 9, 11 and the refund/overpaid edge cases |

No route, migration or new dependency. `hero.revenueHt` stays in the payload (other consumers).

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `components/` | `MonthlyRevenueChart.jsx` | T | `BarChart` → `ComposedChart`; sand `Bar` removed; dashed `Line` on `previous` drawn after the bars, `connectNulls={false}` (rules 1-5) |
| `components/` | `FinanceHero.jsx` | T | Renders `hero.htCollection` as the band (rule 6); drops the « … € HT · » mention |
| `components/__tests__/` | `MonthlyRevenueChart.last-year-line.test.jsx` | C | Line present / absent, legend |
| `components/__tests__/` | `FinanceHero.ht-collection.test.jsx` | C | Three amounts, window label, empty window |

**Component reuse declaration:** both components are feature-local (they render one payload as is);
the band is a part of `FinanceHero`, not a new generic component. No computation on the client.

### 4.3 API

`GET /api/finance/dashboard` — `hero` gains:

```json
"htCollection": { "total": 61307.0, "collected": 57187.0, "remaining": 4120.0, "ratio": 0.9328 }
```

Backward-compatible addition.

## 5. Data model

No change.

## 6. UI / UX

See the mock-up. Desktop: the band sits under the big figure in the left column of the hero card,
max 560 px wide. Phone: same order, full width. Colours and type from `theme.js`.

## 7. Test plan

- Server: `finance-ht-collection.unit.test.js` (8 tests) — total = collected + remaining on a mixed window
  (paid, partly paid, upcoming unpaid, overpaid, refunded stay), VAT and non-VAT stays, empty window, and the
  dashboard hero payload (`ratio`, null on an empty window).
- Client: `MonthlyRevenueChart.last-year-line.test.jsx` (4 tests: line style and order, hollow dots and gap,
  dashed legend, no comparable month) and `FinanceHero.ht-collection.test.jsx` (7 tests: amounts and captions,
  mention gone, window not repeated, `showHt` false without « HT », empty window, no band on a plugin card,
  payload without `htCollection`). `PricingSummary.not-subject.test.jsx` rule 12 (d) now renders a hero
  with `htCollection`.
- The chart stays a `BarChart` with a `Line` child: Recharts 3 draws the month-wide hover band only for
  `BarChart` (a `ComposedChart` turns it into a 1 px vertical line).
- Manual: `/finance` at 390 / 900 / 1280 px, exercise and month windows, one logement selected; a
  dev base without last year (no line, notice shown).

## 8. Out of scope

- The goal in HT, the accounting export, the « À encaisser » all-exercise tile.
- The cumulative curve of the hero (already dashed for last year).

## 9. Open questions

Resolved 2026-12-11 (mock-up choices): line over the columns; sand columns removed; band in the hero
card replacing the « € HT » mention; band follows the selected window.
