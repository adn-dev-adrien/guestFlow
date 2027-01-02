# Collect the whole stay at check-in (arrival SAS)

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-sas`: rules 1-13, 13bis, 13ter, 14, 16, 21-25 |
| **Branch** | `feature/collect-stay-payment-at-check-in` _(user-managed)_ |
| **Created** | 2026-08-30 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

> **Reviewed 2026-11-26 (spec reorganization).** Code paths corrected to the current tree (SAS and accounting export now live under `server/src/plugins/`, `client/src/plugins/sas/`; `.js` components are `.jsx`) and relative links re-based for the folder move.

---

## 1. Context

A reservation is paid through four buckets — **acompte**, **solde**, **complément d'arrivée**,
**complément de fin de séjour** ([reservationSettlement.js](../../server/src/domains/pricing/utils/reservationSettlement.js)).
The arrival SAS only ever talks about the last two, plus the caution: it lists what to collect **at the
door** and settles it with the « CB / Chèque · Payé en liquide · En fin de séjour » buttons of
[sas-recap-payment-buttons.md](https://github.com/adn-dev-adrien/guestflow-plugin-sas/blob/main/specs/sas/sas-recap-payment-buttons.md).

**Last-minute bookings break that assumption.** A stay booked inside the solde window gets
`depositAmount = 0` and the **whole pre-arrival total in the solde**
([pricing.js:2244](../../server/src/domains/pricing/utils/pricing.js#L2244) via
`isLastMinuteStay`, [deposit-blocks-the-dates.md](../payments/deposit-blocks-the-dates.md) rules 4-6), with a
`balanceDueDate` clamped to the booking day. The guest has not paid anything and arrives tomorrow: the
money is collected **at the door, at check-in** — exactly where the SAS is — but the SAS has no idea the
stay is unpaid and offers no way to record it. The operator has to leave the wizard, open the fiche and
tick « Marquer solde payé » by hand, which in practice happens later or not at all.

The same hole shows up outside the last-minute case: a direct booking whose solde was never wired, an OTA
where the guest pays « sur place ». In every one of them the money is handed over at check-in.

## 2. Goal

At check-in, the operator can collect **everything the guest still owes on the stay itself** — acompte
and solde — from inside the arrival SAS, with the same one-tap settlement buttons already used for the
complement, and the payment is recorded on the reservation (and in the accounting) without leaving the
wizard.

## 3. Functional rules

### 3.3 Settling
15. **The markers follow the fiche.** A **flip** of `depositPaid` / `balancePaid` from outside the SAS
    (`PATCH /reservations/:id/payment`, the full fiche save) **clears that bucket's `*PaidAtArrival`
    marker and its cash flag** (`releaseStayBucket`): the SAS never claims a decision it no longer owns,
    and a bucket the operator just un-ticked must not keep reading « settled » through a stale cash flag.
    Only on a **real change** — saving the fiche for an unrelated reason must not silently pull a stay
    collected at the door back into the accounting.
### 3.4 « Caisse interne » on the stay
17. A stay bucket flagged `*PaidCash = 1` is treated **exactly like a cash complement**
    ([cash-complement-and-endofstay-finance.md](cash-complement-and-endofstay-finance.md) §3.2):
    - **excluded from the accounting entries** and therefore from the CSV export (`encaissementsByMonth`
      drops it, both in the SQL filter and in the per-entry emission);
    - **excluded from « encaissé »** (`comptaCollected`) and from the **« total de séjour »**
      (`financeModel.totalSejour`);
    - **counted as settled**: `bucketStates().settled` is true, so `remainingToPay` is 0 and the
      reservation reads « soldé » in the Suivi financier and on the dashboard.
18. **Consequence, accepted (decision 2026-08-30):** a stay entirely collected in caisse interne shows
    **0 € of turnover** on the Finances page while carrying no « reste à payer ». This is what keeps the
    documented invariant `comptaCollected(r) + remainingToPay(r) === totalSejour(r)` true, and it is the
    same treatment the two complements already get. « Hors comptabilité » means out of the turnover, not
    just out of the export.
19. The **taxe de séjour** owed to the commune is **not** affected: it is declared per stay
    (`touristTaxDeclaredAt`), never derived from the accounting entries — same rule as the refunds
    ([reservation-refunds.md](../payments/reservation-refunds.md) §3.5).
20. The **fiche** displays the flag: the « Acompte payé » / « Solde payé » buttons of
    [FinanceSection.jsx](../../client/src/components/reservation/FinanceSection.jsx) gain the same
    « Caisse interne ✓ » marker the complement blocks already show. Un-ticking a bucket clears its cash
    flag. No new fiche control is added — the caisse-interne choice is made at the door, in the SAS.

### 3.7 Accounting split of a bucket collected at the door (added 2026-10-19)
26. **A bucket collected at the door never lands entirely on the tourist-tax account.** The SAS stay
    payment and the single arrival payment from the fiche (« Encaisser en une fois »,
    `settleArrivalBuckets`) capture a bucket through one shared helper, `captureBucketSplit`
    (`utils/forceItemContribsCapture.js`):
    1. the engine-replayed split (`captureContribsOnFlip`) first;
    2. when its conservation invariant fails (stored amounts that drifted from today's engine) **and
       the reservation already carries a per-line contribution somewhere** (typically the acompte,
       marked from the fiche), the **stored-amount split** (`captureStoredSplit`): the tourist tax the
       export puts on that entry, the rest pro rata on the accommodation and the lines still owed, on
       the stored amounts;
    3. otherwise no split at all — the reservation has no contribution anywhere, so the export reads
       every bucket of it from the stored money, consistently (rule 13).

    Each attempt runs in its own savepoint and the helper never throws: if even the stored-amount
    split fails, the failure is logged and the payment is recorded with no split. Why: the export picks
    the per-line path **for the whole reservation** as soon as one contribution exists
    (`accountingModel.buildPerLineData` → `hasContribs`); a solde left NULL beside a captured acompte
    then credited nothing but its tourist tax, the whole solde falling on 46710000 — no revenue, no
    VAT (production stay 22224, June 2026). Why not always the stored split: on a reservation with no
    contribution at all, giving one bucket a split would switch the whole reservation to the per-line
    path, and a NULL acompte paid earlier would then drop out of its (possibly already exported) month.
    The adjustment of a single payment (réduction / pourboire) books on its own entry and is unchanged.
    Existing rows are not rewritten.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/reservations/routes/` | `server/src/domains/reservations/routes/reservations.js` | — | (none — the SAS endpoints already exist) |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | `updatePayment` + the full save clear `depositPaidAtArrival` / `balancePaidAtArrival` (and the cash flag when a bucket goes back to unpaid) whenever they write a stay bucket — rule 15. |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | `commitArrivalSas` gains the stay-settlement block, at the **end** of the existing transaction (after the complement lines are written): flip / revert the buckets, write the dates + cash + marker columns. New `captureStayContribs` (best-effort snapshot, rule 13) and `releaseStayBucket` (ownership release, rule 15, also called by `updateReservation` on a real flip). |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/forceItemContribsCapture.js` | T | `captureBucketSplit` (engine split → stored-amount split when the reservation is already on the per-line path → none; savepoints, never throws) and `captureStoredSplit` — rule 26. `captureStayContribs` delegates to it. |
| `server/src/domains/reservations/models/` | `server/src/plugins/accounting-export/accountingModel.js` | T | `encaissementsByMonth`: exclude a cash-flagged acompte / solde, in the SQL `WHERE` **and** in the per-entry `inMonth(...)` guards — same shape as the two complements. |
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/financeModel.js`, `server/src/domains/finance/models/financeReadHelpers.js` | T | `totalSejour` drops a cash-paid acompte / solde (rule 17); the summary SQL selects the two new cash columns. |
| `server/src/domains/reservations/utils/` | `server/src/domains/pricing/utils/reservationSettlement.js` | T | `bucketStates` marks a cash-settled bucket `settled`; `remainingToPay` and `comptaCollected` exclude it; new pure `stayDueAtArrival(r)` returning `{ total, deposit, balance }` — the single source of truth shared by the SAS payload and the tests. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/stayPayment.js` | C | Pure `resolveStayPayment({ paidInput, cashInput, prev… , today })` → `{ paid, cash, date }` per bucket, mirroring `server/src/domains/reservations/utils/complementPayment.js`. Unit-testable, no DB. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/receptionView.js` | T | New `toReceptionStayPayment()` (returns the `{ applicable: false }` shell) + `toReceptionSasCommit()` dropping `stayPaid` / `stayPaidCash`. |
| `server/src/database.js` | `server/src/database.js` | T | Idempotent migration block: 4 columns (§5). |
| `server/src/schema.sql` | `server/src/schema.sql` | T | Same 4 columns on the baseline `reservations` table, so a fresh DB matches production. |
| `server/src/middleware/` | — | — | (none) |
| `server/src/scheduledTasks.js` | — | — | (none) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/components/reservation/` | `client/src/components/reservation/FinanceSection.jsx` | T | « Caisse interne ✓ » marker on the acompte / solde buttons; un-ticking a bucket clears its cash flag (rule 20). |
| `client/src/pages/` | — | — | (none) |
| `services/` `client/src/services/reservationsApi.js` | — | — | (none — the two SAS endpoints are unchanged in shape) |
| `client/src/utils/` `client/src/constants/` `styles/` | — | — | (none) |

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | MUI `Stack` / `Typography` / `Button` / `Alert`, the dialog's existing `PaymentModeButtons` | `PaymentModeButtons` is reused verbatim with a third label variant (« Pas maintenant » in place of « En fin de séjour ») — it already takes its defer slot as a prop-driven option. |
| **Specific (kept feature-local)** | `SasStayPaymentPage` | Renders one SAS step: channel-aware copy + bucket lines + settlement. Not a candidate for generification — it is the SAS's money grammar, not a layout. |

### 4.3 API contract

| Method | Endpoint | Request body | Response | Notes |
|---|---|---|---|---|
| GET | `/api/reservations/:id/sas` | — | `{ …, stayPayment: { applicable, total, deposit: { amount, applicable, settled, due, owned, collectible }, balance: {…}, channel: 'direct'\|'platform', platformLabel, paid, paidCash } }` | Additive. Reception-only → `{ applicable: false }`, no amounts. `collectible` = still owed **plus** what this SAS already collected, so a re-opened wizard shows the amount it took instead of 0 €; `owned` = the `*PaidAtArrival` marker. |
| POST | `/api/reservations/:id/sas/arrival` | `{ …, stayPaid?: boolean, stayPaidCash?: boolean }` | `{ ok, complementAmount, eveningSupplement }` | Additive, tri-state: `stayPaid` absent = the step never ran → the stay buckets are untouched. Reception-only → both fields dropped. No new error shape: a contribution capture that fails is logged, not raised (rule 13). |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

See the other half.

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.

## Amendment 2026-12-01 — « Envoyer un lien de paiement » (outside-booking-fiche-page rule 34)

The « Séjour à régler » page carries a fourth action under « CB / Chèque », « Payé en liquide » and « Pas maintenant »: **« Envoyer un lien de paiement »**
(`SasStayPaymentLink`, the shared `SalePaymentLink` block). The click calls `api.createStayPaymentLink(reservationId, type)` — `type` `full` when
nothing is paid (acompte and solde both owed), else `balance` — which mints or reuses the reservation's link **without any e-mail**; the link is shown with
« Copier le lien » and « Envoyer par e-mail », and `api.sendPaymentRequestOfType` leaves **only on that second click**, to the client's address in the
client's language. Then the page reads « Lien envoyé — en attente du paiement » and the choice falls back to « Pas maintenant » (the stay stays owed; the
reservation's link poller settles it later). Rules: only on a direct stay (a platform solde is the OTA's payout) with no installment plan; the link bills the
**stored** bucket, so while the SAS holds a change of the stay amount (the plan's figures differ from the served ones) the action is disabled and says
« Enregistrez d'abord les modifications du séjour. »; « Envoyer par e-mail » is disabled when the client has no address. The page's shared parts
(`SasSettlementButtons`; the former `SasPaymentStep` went with the page, 2026-12-01) are the session SAS's too (components/sas/); nothing else changes on the screen. Tests:
`ReservationSasDialog.stay-payment-link`.
