# Finance — caisse interne, and the plugins' activity (nordic bath, gift vouchers) in the Suivi financier

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/finance-internal-cash` |
| **Created** | 2026-12-07 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

Validation summaries with the interactive mock-ups: `docs/specs/2026-12-07-finance-caisse-and-pace.html` (part 1, caisse) and
`docs/specs/2026-12-07-finance-bath-and-vouchers.html` (bath and vouchers). Decisions of 2026-12-07 recorded in §9. The second
half of the first summary (booking pace) is `specs/pricing/booking-pace-readability.md`, a separate PR.

---

## 1. Context

The Suivi financier (`specs/accounting/finance-dashboard-redesign.md`) reads only the stays of the logements, and only their
money **on the books**:

- **The caisse interne is absent from every figure.** By design (`collect-stay-payment-at-check-in.md` rules 17-18, decision
  2026-08-30): « hors comptabilité » means out of the turnover, so a stay paid entirely in the caisse shows 0 €. The operator
  has no place to see how much money went through the caisse over a period.
- **No sale outside a stay is counted.** The nordic bath's outside sessions (plugin `hourly-resources`) and the gift vouchers
  (plugin `gift-vouchers`) reach the accounting journal through `ctx.standaloneSales`, but the Suivi financier never reads them.
  A session taken during a stay is already in that stay's « total de séjour », hence in its logement's revenue.
- The core must not learn about `resource_bookings` or vouchers: a plugin's figures come **from the plugin**. A precedent exists
  on this very page: the « Versements à venir » tile is fed by the online-payment plugin through `ctx.incomingPayments`
  (`utils/pluginIncomingPayments.js` → `models/incomingPaymentsModel.js` → `financeDashboardModel.incomingTile`).

## 2. Goal

On the Suivi financier, the operator sees how much went through the caisse interne next to the turnover (never inside it), and
sees the nordic bath and the gift vouchers as cards of their own beside the logements, with « Tout le domaine » adding them all.

## 3. Functional rules

### 3.1 Caisse interne — display only

1. **Nothing changes in how the caisse is managed**: no write, no setting, no accounting export, no invoice, no change to any
   existing figure. CA, « Déjà payé », « À encaisser », « En retard », the VAT franchise card and the booking pace stay off the
   caisse exactly as today.
2. **A stay's caisse interne** = what `reservationSettlement.cashCollected(r)` already reads (cash-paid buckets, cash mid-stay
   notes, the net tip/reduction of a cash arrival group, the caisse lines of a split payment kept off the books) **minus the
   refunds paid from the caisse** (`reservation_refunds.method = 'internal'`, i.e. `refundsWithCashTtc − refundsBookTtc`). It is
   computed by one new pure helper, `internalCashOf(r)`, unit-tested on each source.
3. **Same logic as the turnover** (decision Q3): a stay's caisse is attributed to the stay's **attribution date**
   (`ATTRIBUTION_DATE_SQL` / `reservationSettlement.attributionDate`), so a stay's CA and its caisse always fall in the same
   window, month and exercise. Same logement filter, same window, same N-1 reading as the revenue (rules 21/33 of the
   dashboard: « as it stood » when known, the final value otherwise).
   > 2026-12-14: amended by specs/accounting/finance-last-year-whole-exercise.md rule 9 — last year's internal cash is read final (every movement of the shifted window), no longer « as it stood ».
4. Stays only on the core side (`kind = 'reservation'`, the scope of `getSummary`): a cancelled stay's acompte kept in the caisse
   is not counted, as its stay is not on the page. A plugin card brings its own caisse (rule 17).
5. A period's caisse total is the sum of the stays' caisse and of the plugin cards' caisse in scope. It is shown as is, even
   negative (a refund from the caisse attributed to a window where the stay's cash is not) — never clamped, so the sum of the
   months equals the total.
6. **Where it shows** (decision Q1):
   - under the hero's « CA TTC »: « + 1 860 € en caisse interne, hors compta » — hidden when the amount is 0;
   - a tile « Caisse interne » with its amount and its N-1 (« N-1 : 1 240 € · +50 % », same `compare` as the other tiles);
   - the tile opens its detail table: one line per caisse movement in the window — date, séjour (fiche number, link to the
     fiche) or the plugin card's label, nature (« Solde payé à l'arrivée », « Complément de fin de séjour », « Note en cours de
     séjour », « Part espèces d'un paiement en plusieurs moyens », « Pourboire net d'un encaissement groupé », « Remboursement
     depuis la caisse », « Séance de bain »…), amount (a refund negative). Built by the server; the line's date is the
     movement's own date (paid / refund date), the window filter stays the attribution date of rule 3. A footer line: « Ces
     sommes ne sont ni dans le CA, ni dans « Déjà payé », ni dans l'export comptable. »
7. **« Revenu par mois »** (decision Q2 + remark of 2026-12-07): each month keeps **one plain bar** for its turnover (no split,
   no separators between sources), and the month's caisse is stacked **on top** of it as a hatched honey segment
   (`chart.upcoming` stroke over `chart.selected` fill, new chart token `chart.cash`), with its own legend entry « Caisse interne
   (hors compta) ». The tooltip adds « Caisse interne : 85 € ». The value axis covers revenue + caisse. The existing « encaissé /
   à venir » colouring of the revenue bar is unchanged.

### 3.2 Plugin activity — the SDK entry point

8. **New `ctx` entry point `financeActivity(provider)`** (SDK **2.60.0**, MINOR: one entry point added). One provider per
   plugin; declaring twice throws, like its siblings. The provider is **synchronous**, reads the plugin's own tables (and core
   data only through `sdk.coreModule`), and answers:
   ```
   provider({ from, to, today }) → [card]
   card = {
     key,            // stable within the plugin, e.g. 'bath-<resourceId>' or 'vouchers'
     name,           // « Bain nordique », « Bons cadeaux »
     order,          // position after the logements
     entries: [{ date, revenue, revenueHt, internalCash, collected, toCollect, ref, label, nature }],
                     // every money movement attributed to [from, to] (rule 12/19), in euros; `date` = attribution date
     measure: {      // activity of [from, to], already computed by the plugin
       units: { value, label },          // e.g. { value: 58, label: 'séances' }
       volume: { value, unit, label },   // e.g. { value: 96, unit: 'h', label: 'heures' }
       occupancy: { rate, sold, sellable, unit } | null,
       pricePerUnit: { amount, unit } | null,   // € per hour sold
       notes: [string],                  // e.g. « dont 41 h pendant des séjours, comptées dans les logements »
     },
     caption,        // the strip card's second line, e.g. « 34 % occupé · 52 €/h » / « 23 bons vendus »
   }
   ```
   The core's reader `utils/pluginFinanceActivity.js` loops over live plugins exactly as `pluginIncomingPayments.list` does: a
   plugin that is not live is skipped, one that throws contributes nothing and costs a log line; the core never requires a plugin.
9. **The core derives everything else from `entries`**: the window totals, the months of the exercise (a second call over the
   exercise when the window is narrower), the cumulative curve, and N-1 (a call over the window shifted one year). A plugin card's
   N-1 is always its **final** value (no « as it stood » snapshot for plugins); the comparison label says so only when it
   differs from the logements' reading.
10. **Plugin cards in the strip**: after the logements, one `ChoiceCardStrip` card per contributed card, sorted by `order`:
    name, revenue, `caption`. The filter value is `activity:<pluginId>:<key>` in the same URL parameter `logement`; `context()`
    accepts it when a live plugin currently contributes that card, else 400 « Logement inconnu. » as today.
11. **« Tous les logements » becomes « Tout le domaine »** (decision B2) when at least one plugin card exists (label unchanged
    otherwise). Its revenue, revenue HT, « Déjà payé », « À encaisser », caisse, the revenue-per-month bars, the cumulative curve
    and the hero's N-1 add the plugin cards' entries; so does « Trésorerie de l'exercice » (amended 2026-12-25, loop dec3 money-6: an entry's `collected` is received on its date, its `toCollect` expected there; a logement or a card scope adds none). **Night-based figures stay logements only**: occupancy, revenue per night,
    RevPAR, nights, stays, direct share, the occupancy charts, the booking pace, the « Faits marquants » about stays and the
    annual goal's reading of nights. The goal compares to the domain's revenue.
12. **A plugin card selected**: the hero shows its CA TTC, CA HT, caisse line, N-1, and its `measure` (« Séances · heures 58 · 96
    h », « Occupation · prix moyen 34 % · 52 €/h ») with its `notes`; the tiles are « Déjà payé », « À encaisser », « Caisse
    interne » and its units; « Revenu par mois » shows its months only; the logement-only cards (occupancy charts, booking pace,
    per-logement revenue chart) are hidden. Its detail tables list its `entries` (date, label, nature, amount), with a link when
    the plugin gives `ref` as a known route (`/passages/:id` for a session).
11b. **A prepaid instrument spent on a stay is counted once** (decision of 2026-12-07, after review). A stay partly paid by a
    plugin's prepaid instrument (a gift voucher, `payment_tenders.method = 'prepaid'`) keeps that share in its « total de séjour »,
    and the instrument's own card counted it when it was sold. « Tout le domaine » therefore takes the share back once, dated on
    the stay's attribution date (HT in the stay's own HT/TTC ratio), only for the sources of a plugin that contributes a card. The
    logement's own figures and the voucher card alone are unchanged. The same entry takes the share off « Déjà payé » too (the
    stay's collected includes the prepaid tender and the voucher card counted its sale), so revenue and collected both agree.
    Example: a 300 € voucher sold, then spent on a 1 000 € stay
    → logement 1 000 €, « Bons cadeaux » 300 €, « Tout le domaine » 1 000 €.
13. **Plugin switched off**: its cards, amounts and caisse leave the page and every total; nothing is stored by the core; its
    data comes back when it is reactivated (plugin-removal-resilience: no orphan figure, no error).

### 3.3 The nordic bath (`hourly-resources` 1.24.0)

14. One card per resource that shows a planning card (`priceType = 'per_hour' AND showsPlanningCard = 1`), named after it
    (Solio: one card « Bain nordique »).
15. **Revenue = sessions outside a stay only** (decision B1). A session taken during a stay keeps its money in the stay's total,
    hence in its logement's revenue; the bath card counts its **hours** (rule 18) and says it in a note: « dont 41 h pendant des
    séjours, comptées dans les logements ».
16. A session's money is read where it lives: the core sale document of a visit (`standalone_sales` with `originRef =
    'resource-booking:<id>'`, its lines, payments and allocations) since 4.2.0, the legacy columns of `resource_bookings`
    (`paid`, `paidAt`, `paymentTenders`, `paidVatRate`) before — the same two readings `standaloneSales` already reconciles
    without double counting (`bookingsModel.js` l.909-913). **Revenue TTC = the session's price on the books, paid or still
    owed** — what was paid on the books plus `toCollect` (rule 20), like a stay's « total de séjour » (Adrien, 2026-12-11:
    « tu le traites comme les logements »; until then it was the money paid only). What went to the caisse interne (rule 17)
    and what a voucher paid (rule 18) stay out. HT from the frozen VAT, the owed part at the document's own VAT share — or, for a session not yet validated (no
    document, no frozen rate: it is created on the planning and only gets its rate on payment), at the rate in force for it
    (`bookingsModel.vatFor`), never left equal to the TTC.
    `collected` = what was paid on the books, `toCollect` = what is still owed, so `revenue = collected + toCollect` for a
    session entry. A cancelled session and a no-show with nothing paid owe nothing (rule 20), so they add no revenue. A refund only ever settles an obligation (a lowered or offered line, a link surplus), and the sale document's remaining already nets what was given back (`remaining = total − (received − refunded)`): `toCollect` is that remaining as it is, with no second subtraction — a line added after a refund is owed in full.
17. **Caisse interne of a session** = its tenders/allocations flagged internal; never in the revenue (rule 1's logic).
18. **Session paid by a gift voucher** (decision B4): counted in hours and sessions, **not** in the revenue (the money was
    counted when the voucher was sold — the `:prepaid` allocations are off books, as in the journal). Only the remainder paid by
    card, transfer or cash enters the revenue.
19. **Attribution date** (decision B6): the day the session was settled (its last payment day), else the session's date — as a
    stay is attributed to its settlement, else its departure. Refunds and avoirs of a session reduce its revenue on their own
    date; a refund from the caisse reduces the caisse.
20. **`toCollect`** = what a session still owes — counted in the revenue too since 2026-12-11 (rule 16) (a `due` document, a past session not paid); a no-show (`noShowAt`) with nothing
    paid owes nothing.
21. **Measure** (decision B3): hours booked in the window = outside sessions + stay sessions (`occupancyModel.listRange`), each
    session counted for its length; **occupancy** = hours booked ÷ open hours of the window (opening days and hours of the
    resource × its `quantity`, closed days and establishment closures excluded); **price** = revenue ÷ outside hours sold, in
    €/h; units = number of sessions (outside + stay). Notes: the stay hours (rule 15) and « dont N séances payées par bon ».
22. Caption: « 34 % occupé · 52 €/h ».

### 3.4 Gift vouchers (`gift-vouchers`, next MINOR)

23. One card « Bons cadeaux » (decision B5). Revenue = the vouchers sold, on the day they were collected, at their frozen VAT —
    the exact entries of the plugin's `standaloneSales` (`books.js`: sales and refund avoirs); a voucher « Offert » is no sale.
24. Caisse = a voucher sold in cash kept in the caisse interne (« Caisse interne » of the desk sale, `online-sale-invoices.md`
    rule 7, 2026-12-07): its amount is the card's caisse on the day it was sold, never its revenue, and it counts as a voucher sold;
    a cancellation that gives the cash back takes it out of the caisse on the day it was opened. No such voucher → 0 and no caisse line.
25. Measure: units = vouchers sold; note « dont N utilisés pour une séance » when the bath plugin is live (read through the
    voucher's redemptions, not through the bath's tables). No occupancy, no price per unit. Caption: « 23 bons vendus ».

**Edge cases:**
- No caisse movement in the window → no line under the CA, the tile shows « 0 € », its table « Aucun mouvement en caisse sur
  la période. » (`EmptyState`).
- A stay entirely paid in the caisse → CA 0 €, its whole amount in the caisse (the case behind the request).
- A bath session both stay-linked and paid separately cannot exist (rule 46 of `resource-booking-pricing-and-invoicing.md`).
- Bath plugin live, gift-vouchers off → no voucher card; voucher-paid sessions still count in hours, not in revenue.
- A plugin card with no entry and no activity in the window → shown with 0 € (the operator sees the bath exists); a plugin
  that returns no card → nothing.
- Exercise before the plugin existed → its N-1 is 0 € and the comparison reads « — » (no % over 0), never « +∞ ».

---

## 4. Architecture

> Fat backend: every amount, attribution, total, N-1, measure, caption and table line is computed on the server. The client
> renders the payload; plugins contribute data, never UI.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/registry.js` | T | `ctx.financeActivity(provider)` (rule 8), record slot `financeActivity` |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/version.js` | T | `SDK_VERSION = '2.60.0'` |
| `server/src/domains/finance/utils/` | `server/src/plugins/hostSupport/pluginFinanceActivity.js` | C | `list({ from, to, today })` over live plugins, catches and logs, tags `pluginId`; validates the card shape (drops a malformed card with a log line) |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/financeActivityFigures.js` | C | Pure: window totals, months, cumulative curve and detail lines derived from the cards' `entries` (rules 9, 11-12) |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/financeChartLabels.js`, `server/src/domains/payments/utils/standaloneSale.js` | T | `labelOn: 'cash'` above a month's stack (rule 7); `refundsOf(saleId)`, the money given back on a visit's document (rule 19) |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/internalCash.js` | C | Pure: `internalCashOf(r)` (rule 2), `internalCashMovements(r)` → dated, labelled lines for the detail table |
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/financeModel.js` | T | `getSummary` selects the columns `internalCashOf` needs (already mostly there: `STAY_CASH_COLS`, `refundsWithCashTtc`) and returns `internalCashTotal` + per-month `internalCash` on `exerciseMonths` |
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/financeDashboardModel.js` | T | Activity cards in `context()` (filter), strip, « Tout le domaine » sums (rule 11), plugin-card scope (rule 12), caisse line / tile / detail `internalCash`, months' `internalCash`, N-1 |
| `server/src/domains/finance/controllers/` / `server/src/domains/finance/routes/` | `server/src/domains/finance/controllers/financeController.js`, `server/src/domains/finance/routes/finance.js` | T | Pass the `logement` value through; detail tile `internalCash` |
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/financeActivity.js` (C), `server/src/plugins/hourly-resources/index.js`, `server/src/plugins/hourly-resources/manifest.json` (T) | C/T | Rules 14-22; version 1.24.0, `sdk: "^2.60.0"`, French changelog + « Demande le SDK 2.60.0 de GuestFlow. » |
| `server/src/plugins/gift-vouchers/` | `server/src/plugins/gift-vouchers/financeActivity.js` (C), `server/src/plugins/gift-vouchers/index.js`, `server/src/plugins/gift-vouchers/manifest.json` (T) | C/T | Rules 23-25; next MINOR, `sdk: "^2.60.0"`, changelog |

No `server/src/database.js` change.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/FinancePage.jsx` | T | Strip gets the server's activity cards and « Tout le domaine » label; hides logement-only cards when an activity card is selected; caisse tile |
| `client/src/components/` | `client/src/components/FinanceHero.jsx` | T | Caisse line under the CA; activity `measure` and `notes` when given |
| `client/src/components/` | `client/src/components/MonthlyRevenueChart.jsx` | T | One plain revenue bar + stacked hatched caisse segment, legend, tooltip line (rule 7) |
| `client/src/components/` | `client/src/components/FinanceDetailPanel.jsx` | T | `internalCash` and activity tables (server columns) |
| `client/src/theme.js` | `client/src/theme.js` | T | `chart.cash` token (hatch colours) |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `ChoiceCardStrip`, `YearOverYearBadge`, `EmptyState`, `LoadingState`, `ErrorAlert`, `TableCard` | |
| **Created (new generic)** | — | |
| **Specific (kept feature-local)** | — | Only existing finance components are extended. |

### 4.3 API contract

`GET /api/finance/dashboard` — `propertyId` keeps accepting a logement id; the new value `activity:<pluginId>:<key>` selects a
plugin card. Response additions:

```json
{
  "scopeKind": "all | property | activity",
  "allLabel": "Tout le domaine",
  "activities": [{ "id": "activity:hourly-resources:bath-3", "pluginId": "hourly-resources", "name": "Bain nordique",
                    "revenue": 3640, "caption": "34 % occupé · 52 €/h", "order": 10 }],
  "hero": { "...": "...", "internalCash": 1860, "activity": { "units": {}, "volume": {}, "occupancy": {}, "pricePerUnit": {}, "notes": [] } },
  "tiles": { "...": "...", "internalCash": { "amount": 1860, "previous": 1240, "change": 0.5 } },
  "revenueMonths": [{ "...": "...", "internalCash": 85 }]
}
```

`GET /api/finance/dashboard/detail/internalCash` → `{ rows: [{ date, ref, refLabel, link, nature, amount }], total }`.

---

## 5. Data model

None. Every figure is read from existing columns and plugin tables.

## 6. UI / UX

As in the two mock-ups. Wording: « + 1 860 € en caisse interne, hors compta » · tile « Caisse interne » · « Tout le domaine » ·
plugin card captions from the plugin · « fourni par le plugin » is **not** shown (mock-up annotation only).

- **xs**: the strip scrolls as today; the caisse line wraps under the CA; the caisse segment stays on the month bar; the detail
  tables use the existing card layout of `FinanceDetailPanel` on phones.
- **md / lg**: as today, the extra cards take their place in the strip's grid.
- `PageActionBar`: unchanged.

## 7. Test plan

### Server unit tests (one file per subject)
- `server/src/tests/finance-internal-cash.unit.test.js` (14 tests) — `internalCashOf` per source (each bucket, notes, cash group net,
  split off-books − waived cash, internal refund subtracted); attribution with the stay; window, logement filter, months sum to
  the total; negative month kept; N-1; detail lines (dates, natures, sign); CA and « Déjà payé » unchanged.
- `server/src/tests/finance-plugin-activity.unit.test.js` (15 tests) — the SDK entry point (declared once, shape validated), reader skips
  a non-live plugin and survives a throwing one; « Tout le domaine » sums; night figures unchanged; activity filter accepted /
  unknown → 400; plugin off → totals back to logements only.
- `server/src/plugins/hourly-resources/tests/hourly-resources-finance-activity.unit.test.js` (14 tests, next to the plugin's other suites) — outside session revenue (document and legacy), stay
  session in hours not revenue, voucher-paid part out of revenue, caisse part, refund, attribution date, occupancy and €/h.
- `server/src/plugins/gift-vouchers/tests/gift-vouchers-finance-activity.unit.test.js` (6 tests) — sales and refunds, « Offert » ignored, units, the voucher used for a session.
- Plugin/SDK checks: `sdk-v2-plugin-ranges.unit.test.js`, `plugin-core-hardening-floor.unit.test.js`,
  `plugin-client-sdk-floor.unit.test.js` (unchanged exports), `node scripts/check-plugin-versions.mjs --base origin/master`,
  the full server suite.

### Client tests
- `client/src/components/__tests__/MonthlyRevenueChart.internal-cash.test.jsx` (4 tests) — one bar per month, caisse segment, legend,
  tooltip line.
- `client/src/pages/__tests__/FinancePage.activity-cards.test.jsx` (9 tests) — strip shows the server's cards and « Tout le domaine »;
  selecting the bath hides the logement-only cards; the caisse tile opens its table.

### E2E / manual
- On a copy of the Solio database, at 390, ~900 and 1280 px: caisse line and tile, a stay paid in the caisse, the bath and
  voucher cards, « Tout le domaine » totals, the chart's caisse segment, bath plugin switched off.

## 8. Out of scope

- Any change to the caisse's management, accounting export, invoices, VAT franchise.
- The bath in the booking pace (`booking-pace-readability.md` stays on the logements' nights).
- Moving the stay sessions' share out of the logements' revenue (decision B1).
- A plugin-drawn UI in the finance page (no client slot): the payload is generic.

## 9. Decisions (2026-12-07)

- **Q1** caisse: line under the CA + tile with the movements' detail. **Q2** caisse stacked above the revenue bar, hatched
  honey; **remark**: the revenue bar is one plain bar of the total (no separators by source), the caisse stays on top.
  **Q3** caisse attributed like the CA (stay's attribution date). **Q4** stays + the bath's outside sales; the bath must appear
  like a logement, contributed by its plugin through the SDK.
- **Voucher on a stay** (2026-12-07, review): « Tout le domaine » takes back the share a voucher paid on a stay; the logement keeps it (rule 11b).
- **B1** bath revenue = outside sessions only, stay sessions signalled in hours. **B2** « Tout le domaine ». **B3** hours,
  occupancy % of open hours, €/h. **B4** voucher-paid session: hours and sessions, not revenue. **B5** gift vouchers get their
  own card through the same entry point. **B6** settlement day, else session day. **B7** two PRs: this one, then the pace.

## 10. Implementation progress

- [x] Caisse interne (rules 1-7)
- [x] SDK entry point and core reader (rules 8-13)
- [x] Bath card (rules 14-22)
- [x] Voucher card (rules 23-25)

### Readings made while implementing (2026-12-07)

- **Where the plugin suites live**: next to the plugin (`server/src/plugins/<id>/tests/`), as every plugin suite of the repository, not under `server/src/tests/`.
- **`standaloneSale.refundsOf(saleId)`** (core, additive) lists the money given back on a visit's document with whether it left the books or the caisse interne: it is how the bath reads rule 19 without reaching the core tables.
- **Total above the month's stack** (rule 7): with a caisse segment on top, the month's compact total is drawn above the whole stack (`labelOn: 'cash'`); the tooltip says which part is the caisse.
- **The cash projection** (« Trésorerie de l'exercice ») stays the stays' own, also under « Tout le domaine »; it is hidden for a plugin card selected (no stays, nothing to project).
- **« Tout le domaine » tables**: « Déjà payé » and « À encaisser » list the plugin cards' lines among the stays' (a line with a `link` opens its page), so each table still adds up to its tile.
- **Price per hour** (rule 21) is the card's revenue (net of refunds, extras of the visit included) over the outside hours that were not a no-show, voucher-paid hours included, as written; a month where vouchers carry most sessions therefore reads a low €/h.
- **Review of 2026-12-07 (fresh reviewer), fixed in this PR:** a voucher spent on a stay was counted twice under « Tout le domaine »
  (rule 11b); the detail panel could draw a tile of the previous scope while the dashboard of the new one was loading (it now waits
  for both, and a tile the new scope lacks closes); a session ticked « Payé » before the payment record (`paid = 1`,
  `paymentRecordedAt` NULL) read as owed — it now owes nothing and brings no revenue, its hours count; the caisse's N-1 « as it
  stood » keeps only the movements dated by then (rule 3); a voucher's share given back on a session no longer reads as a caisse
  refund (`refundsOf` returns `prepaid`). The caisse detail cites the fiche by its `reservationNumber`, never its id.
- **A bath session refunded or cancelled**: a refund of a visit's document reduces revenue (or the caisse) on the refund's own day; a cancelled document owes nothing. An unsettled session is attributed to its own day with the money on the books so far.
