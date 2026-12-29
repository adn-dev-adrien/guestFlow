# Suivi financier — the insurance commission in the revenue, the premium out of it

| Field | Value |
|---|---|
| **Status** | Draft |
| **Branch** | `feature/finance-insurance-commission` |
| **Created** | 2026-12-29 |
| **Author** | Adrien |
| **Related PR** | — |

---

## 1. Context

The guest pays the cancellation insurance in the stay. The premium is owed to the insurer (`specs/payments/cancellation-insurance.md` rule 36: booked on a
third-party account, no revenue) and Meetch gives back a commission (`specs/plugins/meetch-cancellation-insurance.md` rule 39: booked per policy).

The Suivi financier knows neither: `totalSejour` counts the whole premium as revenue of the logement, and the commission appears nowhere. For a stay of 300 €
insured for 16,50 €, with 4,54 € of commission, the page shows 316,50 €.

## 2. Goal

The operator sees what the insurance sales earn, and the revenue of a logement holds that commission instead of the premium owed to the insurer.

## 3. Functional rules

1. **Revenue of a stay = total de séjour − premium still held for the insurer + commission** *(operator, 2026-12-29)*. 300 + 16,50 − 16,50 + 4,54 = 304,54 €.
2. **The premium** is the split frozen on the insurance line (`reservation_options.insurancePremiumCents`), whatever plugin priced it, less the share given back
   by a refund of that line. A margin (Neat) stays revenue. A line without a split, or paid into the caisse interne, changes nothing.
3. **The commission** is what the plugin booked for the stay's policy: the sum of its movements, reversals included. It is attributed to the stay (its logement,
   channel and attribution date), so a window's revenue and its commissions always cover the same stays. The accounting export keeps its own dates.
4. **When** *(open question Q1; proposed: at the subscription)*. Until the policy is subscribed, the stay counts neither premium nor commission.
5. **Everywhere the page says revenue**: hero, comparison with last year, goal, cumulative curve, revenue per month (both views), logements, channels, stays,
   revenue per night, RevPAR, booking pace, and « Canaux et séjours ». One server helper gives the figure; no screen adds or subtracts.
6. **Revenue without tax**: the commission carries no VAT, its HT equals its amount. The premium leaves the HT for the amount it had in it. In the HT band the
   premium leaves « encaissé » in the proportion the stay was collected, and a booked commission counts as « encaissé ».
7. **The money tiles stay real money.** « Encaissé » and « À encaisser » keep the premium: the guest pays it, and their tables list payments. The share
   « N % du chiffre d'affaires » is read without the premium, so it never exceeds 100 % because of it.
8. **Where the total shows** *(open question Q2; proposed: a tile)*. Tile « Assurance » : the commissions of the window, « N assurances · dans le CA ». It opens a
   table: stay, guest, logement, premium, commission, state. It is drawn only while a live plugin gives commissions.
9. **A cancelled stay** is not in the revenue of the page, so neither is its commission; the tile lists it and counts it, marked « séjour annulé, hors CA ».
10. An « offert » insurance adds its commission; the premium the operator pays for the guest is a cost, not shown here.
11. The core knows no insurer: a plugin declares its commissions through a new `ctx` entry point. Switched off, its commissions leave the page and the premium
    stays out of the revenue.
12. The stay's fiche, the devis, the invoices, the accounting export and the VAT screens do not change.

**Edge cases:** a policy cancelled at Meetch brings the commission back to 0; a provider that throws costs a log line and gives no commission; no insured stay
in the window → figures identical to today, to the cent.

## 4. Architecture

### 4.1 Server side

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| finance utils | `server/src/domains/finance/utils/stayInsurance.js` (planned) | C | Pure: premium held, commission and their HT for one stay |
| finance models | `server/src/domains/finance/models/financeReadHelpers.js` | T | `stayRevenue` beside `totalSejour`: the one figure of rule 1 |
| finance models | `server/src/domains/finance/models/financeModel.js`, `server/src/domains/finance/models/financeOutlookModel.js` | T | Revenue, HT, channels and months read `stayRevenue` |
| finance models | `server/src/domains/finance/models/financeDashboardModel.js` | T | Tile and detail table « Assurance »; share of « Encaissé » |
| finance models | `server/src/domains/finance/models/bookingPaceModel.js`, `server/src/domains/finance/models/platformMonthlyModel.js`, `server/src/domains/finance/models/stayProfileModel.js` | T | Same figure for the pace and « Canaux et séjours » |
| ports | `server/src/domains/settings/ports/pluginHost.js` | T | `stayCommissions.list()` |
| plugin host | `server/src/plugins/hostSupport/pluginStayCommissions.js` (planned) | C | Reads the live plugins, drops a malformed answer |
| SDK | `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/registry.js` | T | `ctx.stayCommissions(provider)` |
| plugin | `server/src/plugins/meetch/commissions.js`, `server/src/plugins/meetch/index.js` | T | Gives `[{ reservationId, amountCents, premiumCents, reference, state }]` |

`docs/architecture/model.mjs` gets the two new files. Fragments: SDK and `meetch` in `versions.d/`, one in `changelog.d/`.

### 4.2 Client side

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| pages | `client/src/pages/FinancePage.jsx` | T | The tile |
| components | `client/src/components/FinanceDetailPanel.jsx` | T | Its table |

**Components:** consumed `SelectableTile`, `ResponsiveTable`; none created.

### 4.3 API contract

`GET /api/finance/dashboard` gains `tiles.insurance: { amount, count, pending }`, absent when no live plugin gives commissions.
`GET /api/finance/dashboard/detail/insurance` answers `{ rows, total }`. Roles unchanged.

## 5. Data model

No schema change, nothing rewritten. Meetch has never been live in production, so no past figure moves because of its commissions.

## 6. UI / UX

Mock-up: `docs/specs/2026-12-29-finance-insurance-commission.html`. Tile among the existing ones, two per row on a phone; its table becomes cards on `xs`.
No page action added.

## 7. Test plan

- Server: the 304,54 € case; refund, partial refund, « offert », caisse interne, margin of Neat; a stay before subscription; a policy cancelled; a cancelled
  stay; channels, logements and months still add up to the total; HT band; no insurance → identical figures; provider that throws; plugin off.
- Client: the tile, its absence, its table.
- Browser: 1280, 900 and 390 px.

## 8. Out of scope

Meetch's invoice and its settlement; the cost of an « offert » insurance; a yearly report by insurer.

## 9. Open questions

- **Q1** — the commission enters the revenue at the subscription (proposed) or as soon as the insurance is sold, estimated.
- **Q2** — the total is a tile with its table (proposed) or one line under the revenue.

### Resolved

- 2026-12-29 — the logement's revenue takes the commission in and the premium out (304,54 € in the example), and the total shows apart too.
