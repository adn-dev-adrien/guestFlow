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
   The window is named once, by the card's title: the band's first label is « CA HT »
   (2026-12-11, review: « CA HT · Exercice 2026-2027 » repeated the title just above). It was
   « CA HT des séjours » until rule 13 made the band cover the whole domain (2026-12-11).
8. All three amounts are computed by the server, **per stay** of the window:
   `remainingHt = max(0, stayHt − collectedHt)`, `collectedHt = stayHt − remainingHt`. Summed over
   the window, `total = collected + remaining` holds exactly (to the cent). An overpaid stay counts
   as fully collected; its excess never reduces another stay's remainder.
9. `ratio = collected / total` (null when total is 0), drives the bar; the client draws it as is.
10. The band is shown even when no stay is under VAT (`showHt` false), but its labels drop « HT »:
    « CA », « encaissé », « reste à encaisser » — specs/accounting/vat-optional-mode.md
    rule 12 (d) (no HT figure for an operator without VAT). Adrien, 2026-12-11, superseding the mock-up's
    « the label HT stays ».
11. Total 0 (empty window) → the band shows three « 0 € » and an empty bar, no division error.
12. The tiles « Déjà payé » and « À encaisser » are unchanged (TTC; « À encaisser » stays all
    exercises).

13. **The band covers the same scope as the big figure** (Adrien, 2026-12-11: « dans le CA Tout le domaine, il
    faut que tu inclues les ventes annexes, notamment le bain nordique, tu le traites comme les logements »):
    - « Tout le domaine »: the stays' split (rule 8) **plus** every plugin card's entries in scope, the
      rule-11b prepaid adjustment included; `htCollection.total` then equals `hero.revenueHt`.
    - A plugin card selected (`hero.activity`): the band is drawn, from that card's entries only.
    - A logement selected: the stays of that logement only, as before.
    - A plugin entry's split, computed by the core, never by the plugin:
      `collectedHt = revenue ≠ 0 ? revenueHt × collected / revenue : 0` (the entry's own HT/TTC ratio);
      `remainingHt = max(0, revenueHt − max(0, collectedHt))`; `collected` adds `revenueHt − remainingHt`.
      A refund entry (negative revenue and collected) lowers both the total and the collected; it never
      raises the remainder. `total = collected + remaining` still holds to the cent.
    - The bath counts like a logement for this (specs/accounting/finance-internal-cash-and-plugin-activity.md
      rule 16 as amended): a session's revenue is its full price on the books, paid or still owed.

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
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/financeModel.js` | T | In the summary loop, accumulates per stay `collectedHtCapped` and `remainingHt` (rule 8); returns `htCollection: { total, collected, remaining }` |
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/financeDashboardModel.js` | T | Puts `hero.htCollection = { total, collected, remaining, ratio }` in the payload (rules 6-11); `withActivity` adds the plugin entries' split (rule 13) |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/financeActivityFigures.js` | T | `htCollectionOf(entries)` — the per-entry HT split of the plugin cards (rule 13) |
| `server/src/tests/` | `server/src/tests/finance-ht-collection-domain.unit.test.js` | C | Rule 13: domain / card / logement scopes, refund, identity to the cent |
| `server/src/tests/` | `server/src/tests/finance-ht-collection.unit.test.js` | C | Rules 8, 9, 11 and the refund/overpaid edge cases |

No route, migration or new dependency. `hero.revenueHt` stays in the payload (other consumers).

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/components/` | `client/src/components/MonthlyRevenueChart.jsx` | T | `BarChart` → `ComposedChart`; sand `Bar` removed; dashed `Line` on `previous` drawn after the bars, `connectNulls={false}` (rules 1-5) |
| `client/src/components/` | `client/src/components/FinanceHero.jsx` | T | Renders `hero.htCollection` as the band, on a plugin card too (rules 6, 13); drops the « … € HT · » mention |
| `client/src/components/__tests__/` | `client/src/components/__tests__/MonthlyRevenueChart.last-year-line.test.jsx` | C | Line present / absent, legend |
| `client/src/components/__tests__/` | `client/src/components/__tests__/FinanceHero.ht-collection.test.jsx` | C | Three amounts, window label, empty window |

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
- Server, rule 13: `finance-ht-collection-domain.unit.test.js` (9 tests) — the per-entry split, overpaid entry, « Tout le domaine » = stays + cards with total = `hero.revenueHt`, identity to the cent, a card selected, a refund, an empty card, a logement selected; the bath's side in `hourly-resources/tests/finance-revenue-like-stays.unit.test.js` (7 tests).
- Client: `MonthlyRevenueChart.last-year-line.test.jsx` (4 tests: line style and order, hollow dots and gap,
  dashed legend, no comparable month) and `FinanceHero.ht-collection.test.jsx` (7 tests: amounts and captions,
  mention gone, window not repeated, `showHt` false without « HT », empty window, band on a plugin card too,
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

Resolved 2026-12-11 (rule 13): the band covers the same scope as the big figure — « Tout le domaine » includes the
plugin cards (the bath counts like a logement: its sessions' full price, paid or owed), a card selected draws the
band from its own entries; the per-entry split is computed by the core. First label « CA HT » / « CA ».
