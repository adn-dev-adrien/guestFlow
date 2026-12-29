# Suivi financier — what the cancellation insurance earns

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/finance-insurance-commission` |
| **Created** | 2026-12-29 |
| **Author** | Adrien |
| **Related PR** | — |

---

## 1. Context

The guest pays the cancellation insurance in the stay; the premium is owed to the insurer and Meetch gives back a commission, booked per policy
(`specs/plugins/meetch-cancellation-insurance.md` rule 39). The commission shows in the accounting export only: the Suivi financier says nothing of it.

## 2. Goal

The operator sees, for a period and a logement, what the sales of insurance earn.

## 3. Functional rules

1. **The revenue does not change** *(operator, 2026-12-29)*: it keeps the whole amount of the insurance the guest pays, like every other figure of the page
   (a stay of 300 € insured for 16,50 € counts 316,50 €). The commission is a part of that premium: it is shown, never added.
2. **Tile « Assurance »**: the sum of the commissions of the window and the number of policies that earned one. A window with none reads 0 €,
   « aucune assurance »; one that only holds a commission taken back reads « commission reprise ».
3. **Its date is the entry's own**: the day the policy was subscribed (payment received and reconciled), or the day a lower premium or a cancellation took a part
   back. The tile therefore equals the commissions of the accounting export over the same days.
4. **The table** has one line per policy: date, stay number and guest, « Prime 16,50 € » (« · police annulée », « · séjour annulé »), amount. A line that takes
   back is negative. It opens the stay. The movements of one policy inside the window make one line, dated the latest.
5. **A logement selected** keeps the policies of its stays. A cancelled stay counts, its policy having been bought; a deleted stay keeps its line under « Tous les
   logements » only, named by its policy, without its premium, and opens nothing.
6. **Drawn only while a live plugin earns commissions**: it declares it with `ctx.journalEntries(provider, { kinds: ['insuranceCommission'] })`. The core names
   no insurer and asks no other provider, the Mollie journal included. The tile is absent when a plugin's activity card is selected.
7. Goal, comparison with last year, charts, « Encaissé », « À encaisser », channels, export: unchanged.

**Edge cases:** a provider that throws costs a log line and counts 0; a refused window answers as the other tables do.

## 4. Architecture

### 4.1 Server side

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| models | `server/src/domains/finance/models/insuranceCommissionsModel.js` | C | The commissions of a window: amount, count, lines |
| models | `server/src/domains/finance/models/financeDashboardModel.js` | T | The tile and its table |
| utils | `server/src/domains/payments/utils/pluginJournalEntries.js` | T | `listKind(kind, window)`: the live providers that declare the kind, null when there is none |
| SDK | `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/registry.js` | T | The `kinds` a provider declares |
| plugin | `server/src/plugins/meetch/commissions.js`, `server/src/plugins/meetch/index.js` | T | Declares its kind; adds the premium and the policy's state to its entries |

### 4.2 Client side

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| pages | `client/src/pages/FinancePage.jsx` | T | The tile |
| components | `client/src/components/FinanceDetailPanel.jsx` | T | Its table, through the panel's `MovementsTable` |
| constants | `client/src/constants/financeDefinitions.js` | T | The definition behind the « i » of the tile |

**Components:** consumed `SelectableTile`, `ResponsiveTable`; none created.

### 4.3 API contract

`GET /api/finance/dashboard` gains `tiles.insurance: { amount, count, lines }`, absent when no live plugin earns commissions.
`GET /api/finance/dashboard/detail/insurance` answers `{ rows, total }`, 404 in the same case. Roles unchanged.

## 5. Data model

No change.

## 6. UI / UX

Mock-up: `docs/specs/2026-12-29-finance-insurance-commission.html`. Two tiles per row on a phone; the table becomes cards on `xs`. No page action.

## 7. Test plan

- Server `server/src/tests/finance-insurance-commission.unit.test.js`: sum, window, logement, cancelled and deleted stay, movements of one policy, revenue
  unchanged, no plugin, provider that throws, other providers not asked.
- Server `server/src/plugins/meetch/tests/meetch-commission.unit.test.js`: premium and state of an entry.
- Client `client/src/pages/__tests__/FinancePage.insurance-tile.test.jsx`: the tile, its table, its absence.
- Browser: 1280, 900 and 390 px.

## 8. Out of scope

Meetch's invoice and its settlement; the cost of an « offert » insurance; a comparison of the commissions with last year.

## 9. Open questions

None.

### Resolved

- 2026-12-29 — the revenue keeps the whole insurance amount (first answered « premium out, commission in », then corrected by the operator).
- 2026-12-29 — the commission counts at the subscription; the total is a tile with its table.
