# Bank reconciliation v2 — assisted matching, split and grouped payments, platform penalties

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-online-payment`: rules 1-22, 31-34, 36-39, 41, 47, 48, 42-46 |
| **Branch** | `feature/reconciliation-assisted-matching` (PR → `inte/plugins`, one PR per lot) |
| **Created** | 2026-10-28 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Extends** | [qonto-bank-reconciliation.md](https://github.com/adn-dev-adrien/guestflow-plugin-online-payment/blob/main/specs/accounting/qonto-bank-reconciliation.md) (v1, Implemented) — its rules 1–46 stand unless a rule below names one it revises |
| **Summary page** | [docs/specs/2026-10-28-reconciliation-assisted-matching.html](../../docs/specs/2026-10-28-reconciliation-assisted-matching.html) — interactive mock-ups, 1280 and 390 px |

> **Reviewed 2026-11-26 (rule-by-rule money audit).** Rule 17: the grouped-payout window now cites rule 42's stay-based window instead of the first version's « 3 days after ».

**Why a new spec rather than more rules in v1.** v1 is Implemented, 46 rules long and its architecture
table describes shipped files. This change adds three new surfaces (the fiche's linking dialog, bulk
confirmation, platform penalties), two new endpoints families and a core data model (penalties). Appending
it to v1 would interleave « shipped » and « draft » in the same tables. v1 keeps its rule numbers; the
rules it loses or changes carry a one-line « Revised 2026-10-28 » pointer to the rule here (v1 rules 11,
18, 22, 26 and §6).

---

## 1. Context

Feedback of 2026-10-28 on the `inte/plugins` shadow (production copy of 2026-10-22, real Qonto CSV export of
114 credits, start date 2026-01-01). Measured on that shadow: 49 receipts « À traiter » — 40 proposals (21
« sûr », 12 « probable », 7 « à vérifier »), 9 gaps, 14 platform credits « non rattachés », 27 « autres
crédits ». Six problems, each grounded in the code:

**A — « Rattacher un virement » on the fiche lists the wrong credits.**
[controller.js:360-362](../../server/src/plugins/online-payment/reconciliation/controller.js#L360) hands the fiche
`data.credits.filter(remaining > 0, not outside, EUR).slice(0, 40)`: the 40 **newest** credits of the
account, whatever the fiche expects. On the shadow, the fiche of a stay whose acompte was due on 14/03
gets 40 credits settled between 05/06 and 12/10 — the transfers that could pay it are **not in the list at
all** (the cap cuts them off). 25 of the 40 are platform payouts already proposed to other fiches and 12 are
« autres crédits » (owner transfers, interest…). There is no amount or date filter and no search.
[LinkTransactionDialog.jsx:62-83](../../client/src/plugins/online-payment/LinkTransactionDialog.jsx#L62) renders them
as one flat radio list, and links **one** credit to **one** échéance per opening.

**B — A guest who pays in two transfers.** The data model already allows several credits per receipt
(v1 rule 12) and the `partial` state (v1 rule 37), but the only way to get there is to open the dialog twice
and type each amount. The matcher never proposes two credits together: `directProposals`
([matcher.js:185-233](../../server/src/plugins/online-payment/reconciliation/matcher.js#L185)) works one credit at a
time, so two 150 € transfers for a 300 € acompte are two « à vérifier » guesses at best. With an
installment plan ([direct-installments.md](../payments/direct-installments.md)) the receipts are `installment-N`, often of
**equal amounts** (334 + 334 + 333,50): the matcher picks among them by date distance only, so a late first
payment can land on installment 2.

**C — Not automatic enough.** Every proposal waits for a click (v1 rule 11), including the 21 « sûr » ones
(a recognised platform, one fiche, the amount to the cent). The home already has two alerts that speak about
the same money without knowing each other: the core « Échéances » card
([PaymentDeadlinesAlert.jsx](../../client/src/components/PaymentDeadlinesAlert.jsx),
[paymentDeadlines.js](../../server/src/domains/payments/utils/paymentDeadlines.js) — overdue from the **fiche's** flags) and the
plugin's « Écarts de règlement » ([attention.js](../../server/src/plugins/online-payment/reconciliation/attention.js)).
Adrien asks for « une alerte quand un paiement n'a pas été reçu à l'échéance »: the core card already raises it,
but it cannot say whether the money is in fact on the account.

**D — Grouped platform payouts.** The matcher already looks for the smallest combination of up to 6 payout
rows whose sum is exact (v1 rule 14, [matcher.js:132-138](../../server/src/plugins/online-payment/reconciliation/matcher.js#L132)),
and the shadow shows it working (two Booking pairs, two Abracadaroom pairs). It only combines rows **whose
payout is recorded** (`recorded`), with no constraint on how far apart the stays are. A week of bookings whose
fiches carry the gross only (`platform-unrecorded`, rule 32) is never combined: those credits end « non
rattachés ».

**E — Platform penalties.** A platform sometimes withholds part of a payout (host cancellation, relocation
costs, non-compliance). Nothing can express it. When the operator types the bank amount as the payout, the
core computes `commission = gross − payout − tax − acompte commission`
([platformCommission.js:14-21](../../server/src/domains/reservations/utils/platformCommission.js#L14)): the penalty silently becomes
**commission**, booked on the commission account with deductible VAT
([accountingModel.js:740-760](../../server/src/plugins/accounting-export/accountingModel.js#L740)) — wrong in the
books, and wrong in every « commissions » figure of the finance pages. When the operator types the statement
figure instead, the reconciliation shows an `amount_gap` forever. Vocabulary trap: « Taxe de séjour retenue »
already names the tourist tax a platform keeps (`booking-intake`, `airbnb-intake`), so a penalty must never be
called « retenue ».

**F — The reconciliation page.** The four counters only switch the tab
([ReconciliationPage.jsx:30-35, 136](../../client/src/plugins/online-payment/ReconciliationPage.jsx#L30)): « Écarts »
and « À confirmer » both open « À traiter » with everything mixed. Confirming 40 proposals is 40 clicks.

## 2. Goal

The operator reconciles the account with as few gestures as the evidence allows: certain matches confirm
themselves, the rest is confirmed in one batch or picked from a short list of plausible transfers — one or
several, for one échéance or a whole group of stays — and a platform's penalty is declared once and lands
on the right account, on the fiche, in the finance pages and in the accounting export.

## 3. Functional rules

### 3.4 Platform penalties (Lot 3 — E)
23. **What a penalty is.** An amount a platform keeps on a stay's payout for a reason other than its
    commission or the tourist tax (host cancellation fee, relocation costs, non-compliance…). It is declared
    on the platform stay whose payout it reduced. Core feature (any platform, any accommodation); offered
    only on a stay settled by a platform (`reservation-payment-ledger.md` rule 24), never on a direct stay.
24. **Declaring.** From the fiche's « Paiement plateforme » block (« Déclarer une pénalité ») or from a
    reconciliation `amount_gap` line whose credit is below the expected payout (« Déclarer une pénalité de
    40,00 € », prefilled with the gap), the operator gives: **amount** (> 0, 2 decimals max), **motif**
    (required, 3–120 characters, suggestions « Frais d'annulation hôte », « Frais de relogement », « Non-
    conformité »), **date** (default: the payout's received date, else today; never in the future).
    _Reading of 2026-11-18 (loop t23 S23-1, plugins-phase-1-sdk rule 54 reading):_ a preview that fails after an earlier answer no longer
    leaves that answer's figures (« Commission … → … ») and choice drawn with no word: they go, « Calcul impossible. » (or the server's
    reason) shows with « Réessayer », which stays drawn while the retry is asked. The amount, motif, date and the before / after choice
    are draft inputs and stay mounted: the choice, once asked (chosen, or needed by the last answer), is no longer drawn from the answer
    in hand, so the radio just clicked is not taken away by the failed request (its payout figure reads « — » meanwhile). « Enregistrer »
    stays disabled until a new answer. Test
    `useLatestPreview.failed-recompute` (row `PlatformPenaltyDialog`).
25. **Before or after the penalty.** The server needs to know whether the payout recorded on the fiche is
    the platform's statement figure (before the penalty) or the bank amount (after it):
    - declared from a reconciliation gap → the payout is the statement figure: it is kept, the commission is
      kept, and the bank now expects `payout − acompte net − penalties`;
    - declared from the fiche with a payout recorded → the dialog asks « Le versement saisi (570,02 €) est :
      ○ le montant du relevé, avant pénalité · ○ le montant reçu sur le compte, pénalité déjà déduite ».
      The second choice adds the penalty to the payout (610,02 €) so the commission drops by the same amount
      (`computePlatformCommission`, unchanged) — the penalty stops being booked as commission;
    - no payout recorded → nothing to choose; when the payout is recorded later (by hand or by v1 rule 36),
      the reconciliation's written payout is `credit + acompte net + penalties`.
    The dialog shows the server's preview of both figures, e.g. « Commission 152,40 € → 112,40 € · Net reçu
    610,02 € → 570,02 € ».
26. **Guards.** The server refuses a penalty on a direct stay (422) or a cancelled one (409 `PENALTY_CANCELLED`); it refuses (422) an amount ≤ 0, a total of
    penalties above the stay's payout net of its acompte (or above the gross minus the entered commission when
    no payout is recorded), a commission that would turn negative (rule 25, second choice), a future date or
    an empty motif. Refusals are inline in the dialog, in words.
    *Reading of 2026-11-02 — the date window.* The penalty's date is also refused before today − 5 years,
    « Date trop ancienne : 5 ans au plus. » (`specs/tech/reservations-backend-mvc.md` rule 13, second reading).
27. **Where it shows.** The ledger's platform balance row gains a detail line « Pénalité plateforme −40,00 € ·
    Frais de relogement » per penalty; its « net » figures subtract the penalties. The fiche's history records
    each declaration and removal. Every « net received » reader subtracts the penalties of the stay: the
    finance pages (`financeModel.js` received/payout, `financeDashboardModel.js` collected), the reconciliation's
    expected bank amount (rule 25). Commissions shown anywhere stay the commission alone.
28. **Accounting.** Each penalty is its **own** journal entry, dated on the penalty's date: debit the
    « Pénalités plateformes » account (accounting-export setting, default `658000` pending the accountant —
    open question Q3), credit the client's auxiliary account, **no VAT**. The balance entry is unchanged
    (case « before »), or carries the lowered commission (case « after », rule 25). Σ debit = Σ credit on
    each entry; the client account nets to the money actually received. The Plan comptable page lists the new
    account with the others. A penalty never touches the 70xxx revenue lines.
29. **Already-exported months.** When a declaration or a removal changes an entry dated in a month before the
    current one (the balance entry in case « after », or a back-dated penalty), the preview warns « L'écriture
    de juin change : si juin est déjà transmis, prévenir le comptable. » The write is not refused.
30. **Removing.** « Supprimer » on a penalty line (confirm dialog) removes it and its accounting entry; in
    case « after » it takes the penalty back off the payout **only if** the payout still is the value the
    declaration wrote, otherwise the penalty is removed alone and the answer says « Versement modifié depuis :
    vérifier la commission à la main » (same principle as v1 rule 38).
### 3.5 Review of 2026-10-28 (appended; no rule above is renumbered)
35. **The fiche's headline follows the penalty.** « Vous percevez » (`sejourNetTotal` of the engine and
    `storedNetTotal` of the stored row) subtracts the stay's penalties, like the ledger and the finance pages: in
    case « après » the commission drops by X and the penalty rises by X, so the figure does not move.
40. **A penalty is declared where the payout is.** The platform payout row of the ledger carries « Déclarer une
    pénalité » (`penaltyAction`) and its penalty lines with a delete (`detail.penalties`), on a locked fiche too;
    any open panel (the statement editor included) closes after a declaration or a removal, so its draft can
    never write a stale payout or commission back on the next save.
## 4. Architecture

### 4.1 Server side (`server/src/`)

| Lot | Layer | File | T/C | Responsibility in this change |
|---|---|---|---|---|
| 2 | `server/src/plugins/sdk/` | `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/registry.js`, `server/src/plugins/sdk/version.js` | T | `ctx.paymentDeadlineDecorator(fn)` — generic, inert without a plugin; SDK 2.9.0 (one bump for all the bricks: `FilterChip`, `PlatformPenaltyDialog`, `paymentDeadlineDecorator`, `platformPenaltiesModel`, the event `platform-penalty.changed`). |
| 2 | `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/pluginPaymentDeadlineDecorators.js` | C | Applies the live plugins' decorators to the card's rows; a throwing one changes nothing. |
| 2 | `server/src/domains/dashboard/controllers/` | `server/src/domains/dashboard/controllers/dashboardController.js` | T | `paymentDeadlines` passes its rows through `decorateDeadlineRows` (rule 22). |
| 3 | `server/src/database.js` | `server/src/database.js` | T | Table `reservation_platform_penalties`, column `reservations.platformPenaltyAmount` (§5). |
| 3 | `server/src/domains/finance/models/` | `server/src/domains/finance/models/platformPenaltiesModel.js` | C | CRUD of penalty lines; keeps `reservations.platformPenaltyAmount` = Σ lines in the same transaction. |
| 3 | `server/src/domains/finance/controllers/` | `server/src/domains/finance/controllers/platformPenaltiesController.js` | C | Guards (rules 23, 26), preview (rule 25, 29), declare / remove with the payout adjustment and its undo condition (rules 25, 30), history entries (rule 27). |
| 3 | `server/src/domains/reservations/routes/` | `server/src/domains/reservations/routes/reservations.js` | T | Thin routes `…/:id/platform-penalties` (§4.3). |
| 3 | `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/reservationLedger.js` | T | Penalty detail lines on the platform balance row, net figures net of penalties (rule 27). |
| 3 | `server/src/domains/finance/models/`, `server/src/domains/reservations/utils/` | `server/src/domains/finance/models/financeModel.js`, `server/src/domains/finance/models/financeDashboardModel.js`, `server/src/domains/pricing/utils/reservationSettlement.js` (`platformPenalty`), `server/src/domains/payments/utils/paymentDeadlines.js`, `server/src/domains/reservations/models/reservationsModel.js` (deadline candidates) | T | Net received − penalties (rule 27): « total de séjour », « encaissé », « reste à percevoir », a late payout, the cash-flow line. The fiche's headline « Vous percevez » (`sejourNetTotal`, `storedNetTotal`) is net of the penalties too — decision of the 2026-10-28 review (rule 35); the penalty also shows as its own line of the payout row. |
| 3 | `server/src/plugins/accounting-export/` | `server/src/plugins/accounting-export/accountingModel.js`, `server/src/plugins/accounting-export/accountPlan.js`, `server/src/plugins/accounting-export/settings.js`, `server/src/plugins/accounting-export/manifest.json` | T | One penalty entry per line (rule 28); setting `platformPenaltyAccount` (default `658000`); Plan comptable row; version 1.0.15. |
| 3 | `server/src/plugins/sdk/` | `server/src/plugins/sdk/coreModules.json`, `server/src/plugins/sdk/coreModuleHistory.json`, `server/src/plugins/sdk/version.js` | T | Expose `platformPenaltiesModel` to the accounting plugin; included in SDK 2.9.0 (client export of `PlatformPenaltyDialog`). The reconciliation reads `reservations.platformPenaltyAmount` only. |
| — | `server/src/scheduledTasks.js` | — | — | (none — the job is the plugin's) |
| — | `server/src/middleware/` | — | — | (none — existing `admin` role check) |

### 4.2 Client side (`client/src/`)

| Lot | Layer | File | T/C | Responsibility in this change |
|---|---|---|---|---|
| 2 | `client/src/components/` | `client/src/components/PaymentDeadlinesAlert.jsx` | T | Renders an optional `row.bank` decoration (label + « Confirmer ») — generic, nothing when absent (rule 22). |
| 3 | `client/src/components/reservation/` | `client/src/components/reservation/FinanceSection.jsx` | T | « Déclarer une pénalité » and the penalty lines with « Supprimer » on the payout row of the ledger (rules 24, 30, 40); `PlatformStatementEditor` is unchanged. |
| 3 | `client/src/components/reservation/` | `client/src/components/reservation/PlatformPenaltyDialog.jsx` | C | Amount, motif (with suggestions), date, the before/after choice, server preview, inline refusals (rules 24–26, 29). Specific to the platform statement. |
| 3 | `client/src/plugins/sdk/` (client) | `client/src/plugins/sdk/index.js` | T | Re-export `PlatformPenaltyDialog` so the plugin opens the core dialog. |
| 3 | `services` / `client/src/services/financeApi.js` | `client/src/services/financeApi.js` | T | `listPenalties`, `previewPenalty`, `declarePenalty`, `removePenalty`. |
| — | `client/src/hooks/`, `client/src/utils/`, `client/src/constants/` | — | — | (none — search is server-side; motif suggestions come with the preview payload) |

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `PageActionBar`, `FormDialog`, `ConfirmDialog`, `StatusBadge`, `EmptyState`, `ErrorAlert`, `LoadingState`, `PageTabs`, `TableCard`, `PlatformChip`, `AttentionCard`, `useToast` | Through the SDK for the plugin. |
| **Created (new generic)** | `FilterChip` — « Écarts · 9 ✕ » active-filter chip with a close button and `Échap` handling. | Generic: the Clients page (« passés masqués ») and the finance tables need the same « active filter, one click to leave » pattern. `client/src/components/FilterChip.jsx`, JSDoc. |
| **Specific (kept feature-local)** | `LinkTransactionDialog`, `BulkConfirmDialog`, `PlatformPenaltyDialog` | Each is bound to one server payload (allocation preview, bulk summary, penalty preview); their parts are compositions of `FormDialog`, MUI `Checkbox`, `TextField`. |

### 4.3 API contract

| Method | Endpoint | Request | Response |
|---|---|---|---|
| GET | `/api/payments/reconciliation/candidates?transactionId=&q=&offset=` | — | Rule 14: `{ likely: [Receipt], others: { total, offset, items }, query }`, `Receipt = { key, reservationId, ledgerKey, reservation, label, expectedCents, openCents, anchorDateLabel }`. |
| GET | `/api/payments/reconciliation/reservations/:id/credits?q=&offset=` | — | `{ receipts: [{ key, label, openCents, anchorDateLabel }], likely: [Credit], others: { total, offset, items: [Credit] }, query: { tokens: [{ kind: 'date'\|'amount'\|'text', value }] } }`, `Credit = { transactionId, amountCents, remainingCents, dateLabel, counterparty, reference, reasons: ['exact'\|'amount'\|'name'], fitsKey, proposedElsewhere, partlyUsed }`. 422 `RESERVATION_OUT_OF_SCOPE`. |
| POST | `/api/payments/reconciliation/allocation-preview` | `{ reservationId?, transactionIds: [id], receiptKeys?: [key], pairs?: [{ transactionId, reservationId, ledgerKey, amountCents }], proposalId? }` — `reservationId` allocates over that fiche's open receipts, `receiptKeys` alone over those receipts (credit → fiches); `pairs` validates typed amounts; `proposalId` also checks the shares of a group (rule 18) | `{ valid, pairs: [...], receipts: [{ key, label, expectedCents, coveredCents, after: 'covered'\|'partial', statusLabel }], leftover: [{ transactionId, cents, dateLabel, message }], totalCents, creditCount, summaryLabel, errors: [{ code, field, message }] }` — never writes. |
| POST | `/api/payments/reconciliation/links/batch` | `{ pairs: [{ transactionId, reservationId, ledgerKey, amountCents }], proposalId? }` (≤ 10 credits; `proposalId` of a group = its shares must sum to the credit) | 201 `{ ok, marked, notWritten }`; 422 `ALLOCATION_EXCEEDS_TRANSACTION`, `ALLOCATION_EXCEEDS_RECEIPT`, `SHARES_DO_NOT_SUM`, `INVALID_ALLOCATION`; core refusals pass through; nothing stored on any error. |
| GET | `/api/payments/reconciliation?view=&filter=` | — | v1 payload + `filter` echoed (null when unknown) + `bulk: { proposalIds, count, totalCents, amounts, toVerify: { same shape } }` + `autoConfirmed: { count, at }` (last read). A proposal item gains `parts[]` (several credits), `pairs[]` and `needsShares`; a reconciled line gains `auto` and `alsoCovers`. |
| POST | `/api/payments/reconciliation/confirm-all` | `{ proposalIds: [id], amounts?: { [id]: totalCents } }` | 200 `{ confirmed: [{ proposalId, keys }], skipped: [{ proposalId, reason: 'changed'\|'refused', message }], totalCents }`. |
| GET | `/api/dashboard/payment-deadlines` (core) | — | Each row may carry `bank: { state: 'proposed'\|'nothing', label, proposalId, amountCents }` when a decorator is registered. |
| GET | `/api/reservations/:id/platform-penalties` (core) | — | `{ items: [{ id, amount, reason, date, dateLabel, payoutAdjusted }], total, canDeclare, suggestions: [string] }` |
| POST | `/api/reservations/:id/platform-penalties/preview` | `{ amount, reason, date, payoutIncludesPenalty? , source? }` | `{ valid, needsChoice, before: { payout, commission, netReceived }, after: {…}, warnings: [string], errors: [{ field, message }] }` |
| POST | `/api/reservations/:id/platform-penalties` | same body | 201 `{ item, reservation: { platformPayoutAmount, platformCommissionAmount, platformPenaltyAmount }, warnings }`; 422 `PENALTY_NOT_PLATFORM`, `PENALTY_EXCEEDS_PAYOUT`, `COMMISSION_NEGATIVE`, `INVALID_PENALTY`; 409 on a cancelled stay. |
| DELETE | `/api/reservations/:id/platform-penalties/:penaltyId` | — | 200 `{ ok, payoutRestored: boolean, message? }` |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

### Server unit tests (`server/src/plugins/online-payment/tests/`, one file per subject)
- [x] `server/src/tests/payment-deadlines-decorator.unit.test.js` (3) — rule 22 core side: no decorator →
      rows unchanged, decorator applied, decorator throwing → rows unchanged.
- [x] `server/src/tests/platform-penalties.unit.test.js` (14) — rules 23–27, 29–30: direct refused, guards,
      before / after cases with commission figures, negative commission refused, preview warnings for a past
      month, removal restores the payout only if unchanged, aggregate column kept in sync, history entries,
      ledger detail line, finance readers net of penalties.
- [x] `server/src/plugins/accounting-export/tests/accounting-platform-penalty.unit.test.js` (6) — rule 28 (and
      `accountant-accounting-export.md` rule 36): own entry, no VAT, balanced, account setting, case « after »
      commission lowered, no 70xxx touched.

### Client tests
- [x] `client/src/components/__tests__/FilterChip.test.jsx` (3).
- [x] `client/src/components/__tests__/PaymentDeadlinesAlert.bank.test.jsx` (3) — decoration rendered, absent.
- [x] `client/src/components/reservation/__tests__/PlatformPenaltyDialog.test.jsx` (6) — choice shown only when
      needed, preview figures, refusals inline, suggestions.

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.

## 10. Implementation lots

| Lot | Content | Rules | Ships alone? | Size |
|---|---|---|---|---|
| 1 | Fiche dialog (plausible, search, folded list, multi-credit, manual split), page filters, bulk confirmation, linking a credit to several receipts | 1–14 | Yes — plugin only, no core change | ~10 files, ~55 tests |
| 2 | Split-payment and grouped-payout proposals, plan order, automatic confirmation, due-date card decoration (SDK 2.9.0) | 15–22 | Yes, after lot 1 (uses its batch path and split dialog) | ~12 files, ~40 tests |
| 3 | Platform penalties: core table + column, fiche dialog, ledger + finance readers, accounting entry, reconciliation link | 23–31 | Yes — core + 2 plugins; the reconciliation link needs lot 1 | ~16 files, ~35 tests |

## 11. Implementation progress

Implemented 2026-10-28 on `feature/reconciliation-assisted-matching`; review fixes the same day (§3.5–3.6, rules 32–46).

- **Lot 1** (rules 1–14): `ficheCredits.js`, `allocation.js`, controller (`ficheCredits`, `previewAllocation`, `linkBatch`, `confirmAll`, filters, `candidates`), `LinkTransactionDialog` rewrite, `BulkConfirmDialog`, `FilterChip`, page counters as filters. Plugin 1.4.0 (one entry), SDK 2.9.0.
- **Lot 2** (rules 15–22): split payments, equal installments, estimated grouped payouts + `SplitSharesDialog`, `autoConfirm.js`, `deadlineDecorator.js`, `ctx.paymentDeadlineDecorator`, setting `reconciliationAutoConfirm`, migration `reconciliation_v2`. Plugin 1.4.0, SDK 2.9.0.
- **Lot 3** (rules 23–31): core table + column, `platformPenaltiesModel/Controller`, routes, readers, accounting entry, reconciliation link, `PlatformPenaltyDialog`. Accounting 1.0.15.
- Clarified while implementing: rule 5 (a credit equal to one receipt goes to it), rule 9 (« unreconciled »), rule 2 (anchor fallback), rule 13 (`amounts`), rule 17 (single estimated row stays rule 32), rule 22 (overdue states only; `late` leaves the home count, not the page counter), rule 30 (the commission is restored with the payout, hence the two `commissionAdjusted*` columns).
- Tests: server unit files listed in §7 (plus `finance-platform-penalty-totals`), client files likewise; recette on the shadow in the PR notes.
- **A3 reminder:** the penalty account `658000` is a placeholder — confirm it with the accountant before the first real penalty is booked.
