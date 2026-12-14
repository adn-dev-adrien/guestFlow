# Home — « Taxe de séjour à déclarer »

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/tourist-tax-declaration-due-alert` |
| **Created** | 2026-12-07 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Design reference** | `docs/specs/2026-12-07-tourist-tax-declaration-due-alert.html` |

---

## 1. Context

The tourist tax we collect is declared to the commune month by month, per logement, on an external portal; the
operator then ticks the stays in **Taxe de séjour** (`/finance/tourist-tax`, `specs/tourist-tax/tourist-tax-declared-checkbox.md`,
`specs/tourist-tax/tourist-tax-report-v2.md` rules 56-57). Nothing reminds the operator that a month has closed with tax still to
declare: the page knows it, but only when somebody opens it. A forgotten declaration is a late payment to the commune.

The home already has the place for this: the « À traiter » box and its pinned cards
(`specs/planning/shell-and-home-day-first.md` §3.B), fed by `GET /api/dashboard/attention`.

## 2. Goal

From the first day of a month, the home says which finished months still have tourist tax of ours to declare, per
logement and with the amount, and opens the report on that month and that logement in one tap. Past the 15th the
reminder becomes urgent and is pinned above the day until it is declared.

## 3. Functional rules

1. **A declaration is due for a (month, logement)** when the month is finished (before the server's current month)
   and the tourist-tax report of that month (`period=month`, the attribution of `tourist-tax-declaration-month-stay-end.md`,
   unchanged) shows, for that logement, at least one row of ours that is not declared and can be
   (`byProperty[].declarableRowsCount > 0`). Platform-remitted stays never count (`remittedBy: 'us'` only).
2. **Six finished months are read**: the six months before the current one (on 2026-12-07: June → November 2026).
   An older month never raises the reminder, whatever remains in it (decision of 2026-12-07: the history before the
   « déclarée » tick must not shout).
3. **The amount of a line is the logement's `remainingAmount`** for that month — the figure the report's
   « À reverser » shows for the same selection, so the home and the page never disagree.
4. **A line is late from the 16th of the month after its month** (November 2026 is late from 2026-12-16), judged on
   the server's today (`todayIso()`, the report's own). Nothing else in the rule depends on the commune.
5. **Severity and pinning**: the subject is `urgent` and **pinned** above the day while at least one line is late;
   otherwise `todo`, a row of the « À traiter » box. `tourist-tax-declaration` joins `PINNABLE_KEYS` (money owed to a
   third party — the same reason as `payment-deadlines`), pinned only while its summary says so.
6. **Words** (server-side, `dashboardAttention.js`):
   - title « Taxe de séjour à déclarer »;
   - count = the number of (month, logement) lines;
   - detail: **one single line → none** (the unfolded list already says its month, its amount and « En retard »: the same
     information never twice on a screen — loop-dec finance-devis-9); one month, several lines → « Novembre 2026 · 345,60 € »; several → « 3 mois · 412,00 € » followed by
     « · N en retard » when some are late.
7. **The unfolded card lists the lines**, newest month first, logements in the report's order: month label,
   logement name, amount, a « En retard » badge on a late line. Each line opens
   `/finance/tourist-tax?period=month&month=YYYY-MM&propertyId=ID&declaration=todo`. No `?from=` is added: the page does not
   read it (and `from` is its custom-range key); the browser's back returns to the home.
   One text action « Ouvrir la taxe de séjour » opens the oldest line's month (all logements).
8. **Declaring makes the line disappear**: ticking the stays (or « Marquer {logement} déclaré ») on the page removes
   the line at the next read of the home; nothing is stored for the reminder itself, there is no « ignorer ».
9. **Admin only**, like every attention subject (the call is never made for a reception-only account).
10. **A failed read is named, not hidden**: the source follows rule 20 of `shell-and-home-day-first.md` (listed in
    `unavailable`), no failure summary.
11. **The reminder reads our rows still to declare, nothing else** (loop Dec r2 finance-devis-14). `getDeclarationsDue` asks the report for `dueOnly` (an internal option, never a query parameter): no platform-remitted stay and no stay frozen at 0 € of a platform is read or priced, a stay already ticked as declared is neither listed nor replayed through the engine, and the platform label of a key is looked up once per report. `declarableRowsCount`, `remainingAmount` and the line's `staysCount` — now **the stays still to declare** of that (month, logement) — are the same figures the page shows for `declaration=todo`. The cost of the source is what remains to declare, never the history (`tourist-tax-declaration-due.cost`).

## 4. Architecture

### 4.1 Server (`server/src/`)

| Layer | File | Change |
|---|---|---|
| `server/src/domains/pricing/models/` | `server/src/domains/pricing/models/touristTaxReportModel.js` | NEW `getDeclarationsDue()` — reads `getReport({ period: 'month', month })` for the six finished months (rule 2), keeps the `byProperty` entries of rule 1, returns `{ today, lines: [{ month, monthLabel, propertyId, propertyName, amount, staysCount, late }] }` (rules 3-4), newest month first. |
| `server/src/domains/pricing/controllers/` | `server/src/domains/pricing/controllers/touristTaxReportController.js` | NEW thin `getDeclarationsDue` handler. |
| `server/src/domains/finance/routes/` | `server/src/domains/finance/routes/finance.js` | NEW `GET /finance/tourist-tax/declarations-due` (admin, like the rest of `/finance`). |
| `server/src/domains/dashboard/routes/` | `server/src/domains/dashboard/routes/dashboard.js` | NEW core source `{ key: 'tourist-tax-declaration', rank: 30, handler: getDeclarationsDue }`. |
| `server/src/domains/dashboard/utils/` | `server/src/domains/dashboard/utils/dashboardAttention.js` | NEW `CORE_SUMMARIES['tourist-tax-declaration']` (rules 5-6); key added to `PINNABLE_KEYS`. |

No schema change.

### 4.2 Client (`client/src/`)

| Layer | File | Change |
|---|---|---|
| `client/src/components/` | `client/src/components/TouristTaxDeclarationAlert.jsx` (NEW, specific) | Renders `AttentionCard` with the lines of the endpoint (one list row per line, link per rule 7) and the « Ouvrir la taxe de séjour » action. Specific to this subject, like `VatFranchiseAlert`. |
| `client/src/components/` | `client/src/components/attentionSubjects.js` | Registers `'tourist-tax-declaration'`. |
| `client/src/services/financeApi.js` | `client/src/services/financeApi.js` | NEW `getTouristTaxDeclarationsDue()`. |

Consumes `AttentionCard`, `StatusBadge` (« En retard »), `formatCurrency`. Creates no generic component.

### 4.3 API contract

`GET /api/finance/tourist-tax/declarations-due` →
```json
{ "today": "2026-12-07",
  "lines": [ { "month": "2026-11", "monthLabel": "Novembre 2026", "propertyId": 2, "propertyName": "Le Gîte",
               "amount": 345.6, "staysCount": 4, "late": false } ] }
```

`staysCount` counts the logement's stays of ours in that month, those already declared included (the report's
`byProperty[].staysCount`); the card does not show it.

## 5. Data model

None.

## 6. UI / UX

See the maquette. Desktop: a row of the « À traiter » box (todo) or a pinned card above « Départs » (urgent); the
unfolded body lists one line per (month, logement): month · logement on the left, amount right-aligned
(tabular), « En retard » badge. Mobile (≤ 600 px): the same lines stacked — month + badge on the first line,
logement on the second, amount right; the whole line is the touch target (≥ 44 px).

## 7. Test plan

### Server unit tests (`server/src/tests/tourist-tax-declaration-due.unit.test.js`, NEW — 16 tests)
- a finished month with an undeclared declarable stay of ours → one line, amount = report `remainingAmount`;
- the current month never appears; a 7th-month-ago stay never appears;
- a platform-remitted stay → no line; a declared stay → no line;
- one of two stays declared → the line carries the logement's `remainingAmount`, below the month's whole tax (review 2026-12-07);
- a stay listed but not declarable yet (an installment still due) → no line, until it is paid (review 2026-12-07);
- two logements in one month → two lines; newest month first;
- `late` false on the 15th of M+1, true on the 16th;
- summary: count, detail one month / several months / « N en retard », severity todo / urgent, pinned only when late;
- no line → `null` (subject absent).

### Client vitest (`client/src/components/__tests__/TouristTaxDeclarationAlert.test.jsx`, NEW — 4 tests)
- lines rendered with month, logement, amount, badge on late; each line opens `period/month/propertyId/declaration`; the action opens the oldest month; nothing when empty or failed.

### Manual UI verification
- dev base with an undeclared finished month: home shows the row; tick on the page → row gone at reload;
- date set past the 15th: card pinned in red; check at 390 px, ~900 px, ≥ 1200 px.

## 8. Out of scope

- A configurable cadence (quarterly / yearly) or per-commune deadlines.
- Declaring from the home (the declaration is typed on the commune's portal first, then ticked on the page).
- E-mail or push reminders.

## 9. Open questions

None open. Resolved on 2026-12-07 by Adrien (maquette arbitrages):
- **Count** = the number of (month, logement) declarations — the number of entries to type on the portal (rule 6).
- **Rank 30** in the box while not late: after the payment deadlines (rank 20), before the e-mails (§4.1).
- **No « Marquer déclaré » on the home**: each line opens the filtered report, where the stays are ticked (rule 7).
- The model takes `today` as an injectable argument (tests only; never read from a request).
- Trigger « finished month with tax left », urgent from the 16th, six months of history (rules 1, 2, 4, 5).
