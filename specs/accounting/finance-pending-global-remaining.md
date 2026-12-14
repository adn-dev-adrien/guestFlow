# Finance overview — « En attente de règlement » global & au restant dû

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `fix/finance-pending-global-remaining` |
| **Created** | 2026-07-17 |
| **Author** | Adrien |
| **Related PR** | [#340](https://github.com/adn-dev-adrien/guestFlow/pull/340) |
| **Amends** | [finance-overview-rework.md](finance-overview-rework.md) §3.2 item 5 |

> **Reviewed 2026-11-26 (spec reorganization).** The card, its breakdown dialog and the pie are gone: the Suivi financier dashboard has no « En attente de règlement » card, and « Reste à encaisser » now counts the window's stays (`specs/planning/mobile-dashboard-exercise-cash.md` rule 11). Rules 1-3 and 7-8 (global scope, `remainingToPay` amount in `getSummary().totalPending` and `getOperational().pending`) are live in the model.

> **Reviewed 2026-11-26 (rule-by-rule money audit).** Rules 1-3, 7-8 verified against `getSummary` / `getOperational`; nothing to correct. `getSummary().totalPending` (rules 1-3, 7) has no client reader left.

> **Reviewed 2026-11-26 (money audit follow-up).** `getSummary().totalPending` / `totalPendingHt` are removed (computed, read by no client); rules 1-3 are retired and rule 7 now speaks of the summary's two other figures. Only the operational tab (rule 8, `getOperational().pending`) carries the figure.

---

## 1. Context

On the « Suivi financier » → Vue générale, the « En attente de règlement » card
(`financeModel.getSummary().totalPending`) is **bounded to the selected du/au period** (default: the
current month) and counts the **whole** `totalSejour` of past unsettled reservations. Two problems
Adrien reported (2026-07-17, prod):

1. **Past unpaid stays fall out of the card** when their `endDate` predates the selected window.
   Prod example (period = July 2026): Stéphane Victor (ended 28/06, 668 € unpaid) is missing —
   the card shows 1 298,21 € while the « Paiements en attente » operational tab (already
   period-free) correctly shows all 3 reservations / 1 966,21 €. The mismatch made the operational
   table *look* incomplete; it is in fact complete (verified against raw SQL on the prod import) —
   the card is the wrong one.
2. **Double counting**: a past, partially-paid reservation counts for its FULL `totalSejour` in the
   card even though the paid part already sits in « Encaissé ».

The other two figures already match Adrien's rules and stay unchanged: « Revenu total » =
Σ `totalSejour` of the period's reservations (`endDate` in range); « Encaissé » = Σ paid components
(net of each échéance's commission, caisse interne excluded) of the period's reservations. All
figures are already **net of platform commission** (specs/platforms/fiche-total-sejour-net-of-commission.md).

## 2. Goal

The « En attente de règlement » card shows the money actually still owed to the operator across
**all** finished stays — regardless of the selected period — matching the « Paiements en attente »
operational tab to the euro.

## 3. Functional rules

Decision (AskUserQuestion, 2026-07-17): amount = **restant dû** (`remainingToPay`), not the whole
`totalSejour` — no double counting with « Encaissé », and the card equals the operational chip.

1. *(Retired 2026-11-26 — `getSummary().totalPending` is removed; the global scope lives on in `getOperational().pending`, rule 8.)*
   > **Sans test** — retired rule
2. *(Retired 2026-11-26 — same: the amount is `getOperational().pending.totals.remainingToPay` = Σ `remainingToPay` (still-owed buckets, net of the unpaid échéances' commissions).)*
   > **Sans test** — retired rule
3. *(Retired 2026-11-26 — `totalPendingHt` is removed with `totalPending`.)*
   > **Sans test** — retired rule
4. *(Retired 2026-11-26 — `getBreakdown` and its dialog are gone.)*
   > **Sans test** — retired rule
5. *(Retired 2026-11-26 — the card is gone; the dashboard tile « Reste à encaisser » follows the exercise window, specs/planning/mobile-dashboard-exercise-cash.md rule 11.)*
   > **Sans test** — retired rule
6. *(Retired 2026-11-26 — the « Répartition » pie is gone.)*
   > **Sans test** — retired rule
7. **« Revenu total » and « Encaissé » of `getSummary()` unchanged** (they already match the requested rules); pinned
   by existing tests. Together with the operational pending amount they still reconstruct the stay total
   (`finance-model.unit.test.js`).
8. **Operational « Paiements en attente » tab unchanged** (already global + correct); its
   completeness gets pinned by a test (endDate-passed unpaid reservation OUTSIDE any typical
   period still listed).

**Edge cases:**
- Past reservation with deposit paid, balance unpaid → card counts only the unpaid balance (net of
  solde commission); « Encaissé » keeps the deposit. Sum of the two = totalSejour.
- Caisse-interne complement → still settled → excluded (unchanged).
- `endDate === today` → not yet « terminé » (strictly `<`, matches operational; unchanged).
- Empty period selection → `totalPending` unaffected (global).

---

## 4. Architecture

> Fat backend, thin frontend: computation changes live in `financeModel` only.

### 4.1 Server (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/financeModel.js` | T | `getSummary`: `totalPending`/`totalPendingHt` computed from a global past-unsettled query (Σ `remainingToPay`), decoupled from the `[from,to]` loop. `getBreakdown`: `totalPending` predicate/amount mirrored + period-free row source for that metric. |
| `server/src/domains/finance/controllers/` | `server/src/domains/finance/controllers/financeController.js` | — | (pass-through, unchanged) |

### 4.2 Client (`client/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/FinancePage.jsx` | T | Card caption « sur la période » → « séjours terminés » on the `totalPending` card only. |
| `client/src/pages/__tests__/` | ~~`client/src/pages/__tests__/FinancePage.test.jsx`~~ | T | Caption assertion updated. |

### 4.3 API — shapes unchanged; only the semantics/values of `totalPending`, `totalPendingHt`, and the `totalPending` breakdown rows change.

## 5. Data model — none.

## 6. UI / UX

Card « En attente de règlement » keeps its place/accent; caption becomes « séjours terminés ».
Values now always equal the operational tab's chip. No layout change, no responsive change.

## 7. Test plan

### Server unit tests (`finance-model.unit.test.js` + `financeBreakdown.unit.test.js`)
- [x] `totalPending` ignores the period: a past unsettled reservation with `endDate` BEFORE `from`
      still counts (the prod Victor shape); `revenueTotal` stays period-bound in the same fixture.
- [x] `totalPending` = Σ `remainingToPay`: past reservation with paid deposit + unpaid balance →
      only the balance counts; `totalCollected + totalPending` reconstructs the stay total; platform
      variant nets the unpaid échéance's commission (300 − 30 = 270).
- [x] `totalPendingHt` follows the remaining amount (200 → 181,82 at 10 %).
- [x] Breakdown `totalPending`: `window.kind = 'global'`, finished stay outside the period listed,
      row amount = restant dû, total === summary figure.
- [x] Operational pin + invariant: `getOperational().pending` lists both finished unpaid stays
      period-free and `totals.remainingToPay === getSummary().totalPending`.
- [x] Existing suites: no re-baseline needed (their fixtures were fully-unpaid within wide windows,
      so old and new semantics coincided); full server suite 2014/2014.

### Client (vitest)
- [x] `FinancePage.test.js`: caption « séjours terminés » on the pending card (and « sur la
      période » no longer asserted on it). Full client suite 652/652; E2E 32 passed.

### Manual UI verification (2026-07-17, prod-import DB, headless Playwright)
- [x] Period = July 2026: card shows 1 966 € / 1 783 € HT « séjours terminés » (was 1 298 € before —
      Victor restored) = operational chip.
- [x] Breakdown dialog: « séjours terminés (toutes périodes) », 3 rows (668 + 237,21 + 1 061),
      total 1 966,21 €.

## 8. Out of scope

- « Revenu total » / « Encaissé » definitions (already conform; period by `endDate`).
- `getProjection` (its own pending notion is date-targeted, untouched).
- Overdue tab logic (direct-only dunning), upcoming tab.

## 9. Open questions

- Q: Amount = restant dû or whole totalSejour? — **A (2026-07-17): restant dû** (`remainingToPay`),
  aligned with the operational chip, no double counting.
