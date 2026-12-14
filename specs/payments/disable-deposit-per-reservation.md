# Disable the deposit on a per-reservation basis

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/admin-unlock-past-reservations` _(piggybacks the existing PR per Adrien's call on 2026-06-01)_ |
| **Created** | 2026-06-01 |
| **Author** | Adrien |
| **Related PR** | (same PR as `admin-unlock-past-reservations`) |

> **Updated 2026-10-27 (spec review — drift only).** The code is shipped; every §3 rule is cited by a test since 2026-11-26 (status `Implemented`). The flag, the engine consolidation and the past-lock
> allowlist (rule 6) behave as written. Two things moved: the « unlock past reservations » toggle rule 6
> refers to is now a per-fiche action ([settings-rationalization.md](../settings/settings-rationalization.md) rule 17a),
> and the fiche no longer has an « Acompte » block (rule 8, §6). The switch is **« Sans acompte »**, in the
> row of split settings at the bottom of the « Paiements » section of `FinanceSection`
> (`client/src/components/reservation/FinanceSection.jsx`), hidden when an instalment plan replaces the
> acompte and on a platform stay whose platform does not take a deposit. With the switch on, the acompte
> row of the payment ledger reads « Sans objet · acompte désactivé »
> (`server/src/domains/reservations/utils/reservationLedger.js`).

> **Amended 2026-12-13 ([quote-full-or-installments.md](quote-full-or-installments.md) rule 2).** « Sans acompte » is **not drawn** while the establishment's general
> « Acompte » switch is off (the server says so: `generalDepositOff` on the reservation payload and on the live quote): one switch, one place. A fiche whose
> `depositDisabled = 1` keeps it, no data rewritten; its acompte is 0 either way. Code: `client/src/components/reservation/FinanceSection.jsx`,
> `server/src/domains/reservations/controllers/reservationsController.js`.

---

## 1. Context

A reservation in GuestFlow is split into two encaissements: an **acompte** (deposit, typically 30 % of the pre-arrival total based on the property's `depositPercent`) and a **solde** (balance, the rest). The accounting export ([accountingModel.js:70-72](server/src/models/accountingModel.js#L70-L72)) emits **one journal entry per actually-paid encaissement** — so a standard reservation produces two lines: one when the deposit is marked paid, one when the balance is marked paid.

This split makes no sense when the deposit is handled by the booking **platform itself** (Airbnb, Booking, etc.) and never transits through Adrien's accounts. In those cases:
- The deposit never appears on Adrien's bank statements.
- It still ends up as a journal entry in the export because the reservation has a non-zero `depositAmount` and (potentially) `depositPaid=1`.
- The accountant sees two entries for one platform booking, has to reconcile them, and asks Adrien every quarter "what's this random €120 line?".

The fix is to mark such reservations as having **no deposit at all** — `depositAmount` collapses to 0, `balanceAmount` absorbs the whole pre-arrival total, and the deposit row in the accounting export is structurally absent (no `depositPaid=1` row to emit).

## 2. Goal

For each reservation, Adrien can flip a single switch in the reservation page to declare "this booking has no deposit — all money in the balance". The switch is reversible, defaults OFF (standard split applies), and survives subsequent edits of the reservation (the pricing engine respects it instead of re-computing the deposit from the property's `depositPercent`).

## 3. Functional rules

1. A new boolean column `reservations.depositDisabled INTEGER NOT NULL DEFAULT 0` stores the state per reservation. Default `0` for every existing row, so the change is opt-in per reservation.
2. When `depositDisabled = 1`:
   - The reservation's deposit drops to 0 (`depositAmount = 0`, `depositPaid = 0`, `depositPaidDate = NULL`, `depositDueDate = NULL`).
   - The reservation's balance absorbs the deposit (`balanceAmount = preArrivalAmount`).
   - The pricing engine respects the flag on every recompute (no fallback to `property.depositPercent`).
   - The accounting export emits **zero deposit lines** for this reservation (the existing `WHERE depositPaid = 1 ...` filter does the job — no special-case needed).
3. When `depositDisabled = 0` (default): current behaviour is preserved, no change anywhere.
   _Amended 2026-09-20 ([property-deposit-switch.md](property-deposit-switch.md) rules 2, 4-5): the
   logement now carries an « Acompte » switch of its own, and `depositEnabled = 0` produces the same
   zero acompte for every reservation of that property. The two are not interchangeable — this flag
   zeroes a **paid** acompte on purpose (the platform took it, it never hit the bank), the property
   switch never does._
4. The switch is shown only in the reservation page (`FinanceSection`) next to the "Acompte" title. No confirmation dialog; the toggle is reversible (flip OFF restores the standard pricing computation; the engine will recompute deposit from `property.depositPercent` like for a brand-new reservation, since the original deposit value isn't preserved by Adrien's choice).
5. **Reversibility caveat (documented in the UI hint):** flipping OFF→ON loses the original deposit/balance split because Variant A was chosen over a flag-plus-preserved-values design. Going back ON→OFF re-derives the split from the property's `depositPercent`, which may differ from what was there originally if it was a manual override. Acceptable for the platform-handles-deposit use case where the original split was irrelevant anyway.
6. The flag is included in the existing 14-field allowlist of `pastReservationLocked` so that an admin who realises *after the fact* that a past reservation was a platform booking can still disable the deposit without needing the broader "unlock past reservations" toggle (the two features compose).
   _(Updated 2026-10-27: that global toggle is gone — the broader unlock is now the per-fiche, admin-only
   « Déverrouiller cette fiche » action, [settings-rationalization.md](../settings/settings-rationalization.md) rule 17a.
   `depositDisabled` is still in the past-lock allowlist, `server/src/domains/reservations/controllers/reservationsController.js`
   `allowedLockedFields`, so the rule holds without unlocking.)_
7. The flag is captured in `reservationAudit.buildAuditSnapshotFromPayload` + diffed by `computeAuditChanges` so the reservation history surfaces the toggle changes.
8. _(Superseded 2026-10-27 for the layout — see the note at the top: the ledger's acompte row reads
   « Sans objet · acompte désactivé »; the consolidation into the solde is unchanged.)_ UI behaviour when ON:
   - The whole Acompte block (montant + date d'échéance + bouton "Marquer payé" + date paiement) collapses to a single line in `text.secondary` : *"Acompte désactivé — ajouté au solde"*, with the Switch still visible to flip back.
   - The Solde block displays its amount as usual; that amount is now the full pre-arrival total because the pricing engine has already done the consolidation.
9. **Access**: same as any other reservation edit — admin and accountant cannot edit reservations today (accountant is read-only on reservations); admin handles this exclusively. No role-specific UI gating needed.
10. **Fixed at the 2026-10-27 spec review — a 0 € acompte has no deadline.** Rule 2 said
    `depositDueDate = NULL`, but the model fell back to the date the fiche posted back
    (`quote.depositDueDate || depositDueDate`), so switching the acompte off (here or with the property
    switch) kept the old deadline. Insert and update now store NULL whenever the acompte is 0, and the
    history shows the deadline going.
11. **Fixed at the adversarial review of the 2026-10-27 fixes — a legacy 0 € acompte deadline is read as
    none, then cleared.** Rule 10 nulled the deadline on the payload side of the audit snapshot only;
    `getAuditSnapshotFromDb` returned the stored date, and production holds rows with a 0 € acompte and
    a deadline. Every save of such a PAST fiche was refused (400 `PAST_RESERVATION_LOCKED`, the deadline
    looked edited) and an unlocked one wrote a phantom « Date acompte … → — » history row. Both sides of
    the snapshot now read a 0 € acompte as « no deadline », and a one-shot boot cleanup
    (`zero_deposit_deadline_cleared_v1`, `utils/zeroDepositDeadlineCleanup.js`) sets `depositDueDate =
    NULL` on reservations (not devis) whose acompte rounds to 0 and on which nothing was ever paid
    (`depositPaid = 0`, no `depositPaidDate`), logging the count. It also stops `computePaymentStatus`
    reading an overdue acompte of 0 €.
12. **Fixed at audit R7 M1 (2026-10-30, Adrien's call) — an acompte link paid after « Sans acompte » re-enables
    the acompte.** Turning the acompte off retires its open link as stale
    ([plugins-phase-3a-online-payment.md](../plugins/plugins-phase-3a-online-payment.md) rules 29-30), but the guest can
    still pay it: the Qonto deactivation failed (the rule 8 retry finds it paid) or the payment landed between the
    check and the deactivation (the live path). The booking (`utils/ledgerLinks.js`
    `bookPaidAfterAmountChange`) wrote `depositPaid = 1` on a `depositDisabled = 1` stay: the ledger showed the
    acompte « Sans objet », and the next save forced `depositPaid = 0` and dropped the deposit entry from the
    journal — money really collected vanished from GuestFlow. Now, inside the booking transaction, the acompte is
    re-enabled: `depositDisabled = 0`, the acompte recorded at the amount received (`depositAmount`,
    `depositAmountOverride`, `depositPaid`, `depositPaidDate`), the solde lowered by as much (pre-arrival total
    unchanged), and the history line « Acompte réactivé : payé par un lien retiré ». The ledger then shows the
    acompte collected, a save of the fiche (which posts back `depositDisabled = 0`) keeps it, and the journal keeps
    its deposit entry. The admin alert says so (online-payment rule 48). The invariant « `depositPaid` stays at 0
    whenever `depositDisabled = 1` » holds: it is the flag that moves, not the payment.
13. **Fixed at the review of PR #893 (RC1, 2026-10-30) — an acompte a payment link collected cannot be switched
    off.** Rule 12 re-enabled the acompte, but the save still trusted the fiche's flag: a tab loaded before the
    booking and still holding « Sans acompte » erased it again — sent without its version (« Enregistrer quand
    même », a script) or in the same second as the booking (the live race lands milliseconds after the save, below
    the one-second resolution of the stale-fiche guard). Now, when the stored acompte is paid (`depositPaid = 1`)
    and a paid `deposit` or `full` payment link exists on the stay or on the devis converted into it
    (`utils/ledgerLinks.js` `acompteHeldByLink`), the save (`performUpdate`) and the live quote
    (`POST /calculate-price` with a `reservationId`) ignore `depositDisabled = 1`: the engine, the ledger and the
    stored row keep the acompte, its payment and its journal entry, and the row is written with
    `depositDisabled = 0`. The deliberate case of rule 3 stays: an acompte ticked by hand with no paid link behind
    it (the platform took it) is still zeroed by « Sans acompte ». Giving the link's money back goes through the
    refund (specs/payments/reservation-refunds.md rule 34), never through the switch.
    - **The refused switch keeps the acompte's metadata (re-review of PR #893, RQ1).** The fiche that ticks « Sans
      acompte » also clears the acompte amount it typed and still posts the deadline it showed. When the save
      refuses the flag (requested 1, applied 0), `depositAmountOverride` and `depositDueDate` are taken from the
      stored row before the engine runs and before the row is written: the amount received stays the acompte's
      override, a paid acompte never gains a past deadline, and the history writes no « Acompte saisi » or « Date
      acompte » line.
    - **The fiche says so before the save (re-review of PR #893, RQ2).** `GET /api/reservations/:id` and
      `POST /calculate-price` (with a `reservationId`) carry `depositDisabledLockedReason`: `'collected-by-link'`
      when `acompteHeldByLink` holds, `null` otherwise (and on a devis or a new stay). FinanceSection then disables
      « Sans acompte » and writes under it, as a caption: « Acompte perçu par un lien de paiement : remboursement
      pour l’annuler. » (linked to the switch by `aria-describedby`). The page takes the live quote's value, and
      the GET's until the first quote arrives. On mobile (`xs`) the switches stack, and the caption wraps under its
      switch at full width. From `sm` up it stays under the switch, at most 340 px wide; the tourist-tax switch then
      wraps to the next line, aligned on the left edge (the row spaces its switches with a flex gap).
14. **Fixed at audit R8 (client N2, 2026-10-30) — the lock never freezes « Sans acompte » ON.** The reason of
    rule 13 can arrive while the fiche already ticks the switch: the acompte was paid by its link while the
    operator edited, or he ticked it after the GET and the live quote then answered `'collected-by-link'`. Rule 13
    disabled the switch whatever its state, so it stayed checked and greyed: the caption pointed back to the
    acompte while the only ways out were « Annuler » on the whole fiche or a save the server silently corrected.
    Now the reason disables the switch **only while it is off**: a ticked switch stays enabled, with the same
    caption under it, so the operator can untick it; once off, it is locked again and cannot be ticked. The
    server's refusal of rule 13 is unchanged (a save that still sends `depositDisabled = 1` keeps the acompte).

**Edge cases:**

- `depositPaid = 1` already when admin flips `depositDisabled` to ON → the pricing engine forces `depositPaid = 0` + `depositPaidDate = NULL` and the journal entry for the (already-emitted) deposit isn't undone retroactively; the entry stays in past exports, but no new one is emitted from this point on. Acceptable per Adrien's "I just want to stop the bleeding from now on" mindset.
- A reservation with `customPrice` and `depositDisabled = 1` → the custom price flows into `balanceAmount` directly; same accounting result.
- iCal-sourced reservation imported as a "block" (`kind != 'reservation'`) → not impacted (deposit/balance only apply to `kind = 'reservation'`).

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/database.js` | `server/src/database.js` | T | Add `tryAddReservationCol('depositDisabled', "ALTER TABLE reservations ADD COLUMN depositDisabled INTEGER NOT NULL DEFAULT 0")` near the other reservation column migrations. |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | Add `depositDisabled` to the `INSERT` + `UPDATE` field lists and the `SELECT` shapes. Include it in `getAuditSnapshotFromDb`. |
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/pricing.js` | T | When `depositDisabled === 1`, short-circuit `resolvedDepositAmount = 0` + `resolvedBalanceAmount = preArrivalAmount` (still subject to the existing `depositPaid/balancePaid` lock semantics, but `depositPaid` is forced to `0` upstream by the controller). |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | Read `req.body.depositDisabled`. When `1`, force `req.body.depositPaid = 0` + `req.body.depositPaidDate = null` + `req.body.depositDueDate = null` before pricing runs. Pass `depositDisabled` to `calculateReservationQuote`. Add `depositDisabled` to the 14-field allowlist (line ~338) so an admin can flip it on a past reservation even without the global unlock. |
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/financeModel.js` | T | `getProjection` propagates `depositDisabled` in the per-reservation detail object so the FinancePage projection table can render the disabled state. Other endpoints (`getSummary`, `getOperational`) already pass the column through via the existing `SELECT r.*` + spread. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/reservationAudit.js` | T | Add `depositDisabled` to `buildAuditSnapshotFromPayload` + the diff fields so the reservation history surfaces toggles. |
| `server/src/domains/reservations/models/` | `server/src/plugins/accounting-export/accountingModel.js` | — | No change — the existing `WHERE depositPaid = 1 AND depositPaidDate ...` filter is exactly what we need (no `depositPaid=1` → no journal entry). |
| `server/src/tests/` | `server/src/tests/pricing-deposit-disabled.unit.test.js` | C | New unit test file covering: `depositDisabled=0` (regression), `=1` (deposit collapses to 0, balance absorbs), the engine respects the flag across multiple recomputes (regression for the bug Variant A would have produced), the override doesn't break `complementAmount` math. |
| `server/src/domains/payments/utils/` | `server/src/domains/payments/utils/zeroDepositDeadlineCleanup.js` | C | Rule 11 — one-shot cleanup of the deadline a 0 € unpaid acompte still stores (`zero_deposit_deadline_cleared_v1`, run from `server/src/database.js`). `reservationsModel.getAuditSnapshotFromDb` reads a 0 € acompte as « no deadline », like `buildAuditSnapshotFromPayload`. |
| `server/src/tests/` | ~~`accounting-deposit-disabled.unit.test.js`~~ | C | New: insert a reservation with `depositDisabled=1` + `balancePaid=1`, run the month export, assert exactly one journal entry (the balance) and zero deposit entries. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | Add `depositDisabled: 0` to the initial form state; carry it through the existing payload shape. |
| `client/src/components/reservation/` | `client/src/components/reservation/FinanceSection.jsx` | T | Render the `Switch` next to the "Acompte" title. When ON, collapse the deposit block to a single muted line + keep the Switch visible. When OFF, render the existing deposit UI as today. The Switch is fully controlled: on toggle, it updates `form.depositDisabled` and the parent component re-renders. |
| `client/src/components/` | `client/src/components/PricingSummary.jsx` | T | The Acompte row reads `form.depositDisabled`. When ON, the amount is replaced by an italic muted `Désactivé (ajouté au solde)` line, and the due-date caption + "Acompte payé" chip are hidden. Keeps the summary visually consistent with FinanceSection. |
| `client/src/pages/` | `client/src/pages/Dashboard.jsx` | T | Line ~248 status text: the "Acompte ${depositPaid ? OK : NON}" check becomes "Acompte ${depositPaid \|\| depositDisabled ? OK : NON}" — for a depositDisabled reservation there's nothing to chase. |
| `client/src/pages/` | `client/src/pages/FinancePage.jsx` | T | Three display surfaces patched (projection table, pending-payments table, summary chip line): show italic "Désactivé" / "Acompte désactivé" chip instead of "0€" + "Dû [null]" / checkbox + 0€ / "Acompte non payé" chip. |
| `client/src/services/paymentsApi.js` | `client/src/services/paymentsApi.js` | — | No change — the existing reservation update/create endpoints carry arbitrary body fields. |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `Switch`, `Typography`, `Box`, `Stack` from MUI | Already used throughout `FinanceSection`. |
| **Created (new generic)** | — | None. The collapsed-deposit state is a 2-line `Stack` inside `FinanceSection`, not extracted as a generic. |
| **Specific (kept feature-local)** | The collapsed-deposit block in `client/src/components/reservation/FinanceSection.jsx` | One-off layout for this feature. No reuse value. |

### 4.3 API contract

| Method | Endpoint | Request body | Response | Notes |
|---|---|---|---|---|
| POST | `/api/reservations` | `{ ...usual, depositDisabled?: 0\|1 }` | Created reservation (includes `depositDisabled`) | Defaults to 0 if absent. |
| PUT | `/api/reservations/:id` | `{ ...usual, depositDisabled?: 0\|1 }` | Updated reservation | Honoured even on past-locked reservations (in the allowlist). |
| PATCH | `/api/reservations/:id/payment` | unchanged | unchanged | Not concerned — only payment statuses. |
| GET | `/api/reservations` / `/api/reservations/:id` | — | Each reservation row includes `depositDisabled: 0\|1` | Wired through the SELECT shape. |
| GET / POST | `/api/reservations/:id` / `/api/reservations/calculate-price` | — | `depositDisabledLockedReason: 'collected-by-link' \| null` | Rule 13 — why « Sans acompte » cannot be ticked. Not on the reception view. |

---

## 5. Data model

**New column:** `reservations.depositDisabled INTEGER NOT NULL DEFAULT 0`.

**Migration (idempotent block in `server/src/database.js`)** — follows the existing `tryAddReservationCol` pattern that no-ops if the column is already present:

```sql
ALTER TABLE reservations ADD COLUMN depositDisabled INTEGER NOT NULL DEFAULT 0
```

**Data impact:** None. Every existing reservation gets `depositDisabled = 0` automatically (via the column's DEFAULT). Behavior is unchanged for them.

---

## 6. UI / UX

### Reservation page → FinanceSection — Acompte block

> _Superseded 2026-10-27: the block below predates the payment ledger. Today: a « Sans acompte » switch
> at the bottom of « Paiements », and a « Sans objet · acompte désactivé » acompte row when it is on._

**State A — `depositDisabled = 0` (default):**

```
Acompte                                          [ ⬜ ]   ← Switch OFF
  Montant : [ 120.00 €   ]
  Date d'échéance : [ 2026-05-25 ]
  [ Marquer acompte payé ]   (vert quand payé)
  Date paiement : [ 2026-05-25 ]   (apparaît quand payé)
```

**State B — `depositDisabled = 1`:**

```
Acompte                                          [ ⬛ ]   ← Switch ON
  Acompte désactivé — ajouté au solde
```

Le bloc Solde reste identique dans les deux états ; quand ON, son montant est juste plus élevé (le moteur fait la consolidation).

**State C — acompte perçu par un lien de paiement (rule 13, `depositDisabledLockedReason = 'collected-by-link'`):**

```
[ ⬜ ] Sans acompte          ← Switch OFF, disabled
Acompte perçu par un lien de paiement : remboursement pour l’annuler.   ← caption, text.secondary
```

When the reason arrives on a fiche that already ticks the switch (rule 14), the switch stays **ON and enabled**
with the same caption: unticking it is allowed, and it is disabled again once off.

```
[ ⬛ ] Sans acompte          ← Switch ON, enabled (can only be unticked)
Acompte perçu par un lien de paiement : remboursement pour l’annuler.
```

### Responsive behavior

State C (rule 13): on `xs` the caption wraps under its switch at full width; from `sm` up it stays under the switch, at most 340 px wide, and the tourist-tax switch wraps to the next line, left-aligned. The rest: no breakpoint-specific change. The Switch is small enough to fit on any width next to the title. The collapsed-block on `depositDisabled=1` is one line of caption-style text — fits naturally on mobile.

### Sticky action bar

No change. ReservationPage already uses `PageActionBar`. The toggle change is captured by the existing dirty-form draft + the existing Save button.

### Copy (French strings)

| Where | String |
|---|---|
| Switch label / aria-label | `Désactiver l'acompte (encaissé directement au solde)` — _shipped as `Sans acompte` (noted 2026-10-27)_ |
| Collapsed-state line | `Acompte désactivé — ajouté au solde` — _now the ledger row `Sans objet · acompte désactivé` (noted 2026-10-27)_ |
| Locked switch caption (rule 13) | `Acompte perçu par un lien de paiement : remboursement pour l’annuler.` |

No empty / loading / error states unique to this section — handled by the parent ReservationPage.

---

## 7. Test plan

### Server unit tests

- [x] `pricing-deposit-disabled.unit.test.js` — 7 cases: default (regression), flag=1 collapses deposit+absorbs balance, boolean variant accepted, survives 3 repeated calls (no silent reset), depositPercent=0 edge case, flag wins over a stale depositPaid=true, every falsy variant is a no-op. All green at first run.
- ~~`accounting-deposit-disabled.unit.test.js`~~ — **not needed**. The accounting export emits a deposit entry only when `depositPaid=1 AND depositPaidDate is in the month` (existing behaviour at [accountingModel.js:54-56](server/src/models/accountingModel.js#L54-L56)). The server pipeline (pricing engine + controller force-zero of `depositPaid`) guarantees `depositPaid` stays at 0 whenever `depositDisabled=1` — so no deposit row is ever emitted for those reservations. No new accounting code was added, hence no new accounting test surface. The pricing test above covers the upstream invariant.

### Manual UI verification

- [ ] Open a future reservation → see the Switch next to "Acompte" in OFF state, montant Acompte affiché normalement.
- [ ] Flip the Switch ON → bloc Acompte se réduit à la ligne "Acompte désactivé — ajouté au solde" ; Save → reload → état persisté ; le solde affiche maintenant le total complet.
- [ ] Marquer le solde payé → export comptable du mois → **une seule ligne** (le solde au montant total), pas de ligne acompte.
- [ ] Re-flipper OFF → bloc Acompte revient avec montant recalculé par le moteur (depositPercent de la propriété).
- [ ] Régression : créer une réservation normale (sans toucher le Switch) → 2 lignes dans l'export comme avant.
- [ ] Régression : flipper sur une réservation passée (without « Déverrouiller cette fiche », the flag being on the allowlist — the former `allowEditPastReservations` setting no longer exists, noted 2026-10-27) → Save accepté.
- [ ] Mobile (`xs`) : titre "Acompte" + Switch tiennent sur une ligne, ou label/Switch stack vertical proprement.

---
- Spec review 2026-10-27 (rule 10): `server/src/tests/deposit-due-date-and-override-history.unit.test.js` — deadline cleared on save and at creation.
- Adversarial review of the 2026-10-27 fixes (rule 11): `server/src/tests/zero-deposit-deadline-legacy-rows.unit.test.js` (3 tests — past locked fiche with a legacy deadline saves, no phantom history row, boot cleanup limited to unpaid 0 € acomptes and idempotent).
- Audit R7 M1, 2026-10-30 (rule 12): `server/src/tests/deposit-link-paid-on-disabled-acompte.unit.test.js` (8 tests — live and `amount-changed` retry paths × acompte re-enabled with the history line; the alert wording; ledger collected and `depositPaid` kept by a save; journal entry kept after a save).
- Review of PR #893, RC1, 2026-10-30 (rule 13): `server/src/tests/deposit-collected-by-link-kept-on-save.unit.test.js` (12 tests — live and retry paths × a « Sans acompte » save without its version, the same in the same second, the acompte's stored override and due date kept with no « Acompte saisi » / « Date acompte » history line, the journal entry kept; the live quote keeps the acompte; a hand-ticked acompte with no paid link is still switched off; the GET and the live quote carry `depositDisabledLockedReason`, null for a hand-ticked acompte). Shared setup: `server/src/tests/disabledAcompteLinkFixture.js`. Client: `client/src/components/reservation/__tests__/FinanceSection.deposit-held-by-link.test.jsx` (2 tests — the locked switch is disabled, described by its caption and inert; without a reason it is free and has no caption).

## 8. Out of scope

- **Visual trace on the accounting CSV** that the disabled-deposit reservation had its acompte handled elsewhere. Adrien decision (2026-06-01): clean single line, no special column / mention. Add later if the accountant asks.
- **Auto-detection by platform** (e.g. "if `platform = 'airbnb'`, set `depositDisabled = 1` by default"). Manual per-reservation decision — Adrien wants generic.
- **Preserving the original `depositAmount` value to restore on toggle-back** (Variant B from my original proposal). Adrien chose the lossy Variant A: re-activation re-derives from `property.depositPercent`. Trade-off accepted.
- **Bulk toggle** (e.g. select all Airbnb reservations and disable their deposits in one click). Not needed — per-reservation is enough.
- **Audit trail in `reservation_history` with a dedicated "deposit disabled" event**. The flag is captured by the standard audit snapshot diff, so every toggle change shows up as a normal field-change row. Good enough.

## 9. Open questions

(Resolved before moving Status to Approved.)

- ~~Q: Lossy mutation (Variant A) or flag column?~~ → A: Flag column (Adrien 2026-06-01, after discovery that lossy mutation didn't survive pricing-engine recompute).
- ~~Q: Trace in the accounting export?~~ → A: No (Adrien 2026-06-01).
- ~~Q: For which payment fields does the "undo" capability apply?~~ → A: This spec is **not** about undoing payment statuses — it's about removing the deposit *concept* for a specific reservation. The payment-status fields stay as they are.
- Q: Should an iCal-sourced reservation default to `depositDisabled = 1`? → **Proposed:** No, default 0 to keep behaviour predictable. Adrien manually toggles per-reservation if needed.
