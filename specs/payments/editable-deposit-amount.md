# Editable deposit amount

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/editable-deposit-amount` _(user-managed)_ |
| **Created** | 2026-06-11 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

> **Reviewed 2026-11-26 (rule-by-rule money audit).** Rule 1 and the platform edge case rewritten: the override is also honoured on a platform that takes an acompte, outranked by the property switch OFF; editing moved to the ledger editor.

---

## 1. Context

The deposit ("acompte") of a direct reservation is computed by the pricing engine as
`acompte = preArrival × property.depositPercent%`, and the balance ("solde") as
`solde = preArrival − acompte` ([pricing.js:1361](../../server/src/domains/pricing/utils/pricing.js#L1361)).
Today the amount is **read-only** in the UI: [FinanceSection.jsx](../../client/src/components/reservation/FinanceSection.jsx)
only lets the operator edit the due dates and the paid toggles, and [PricingSummary.jsx](../../client/src/components/PricingSummary.jsx)
displays `quote.depositAmount` / `quote.balanceAmount` as plain text.

Operators sometimes negotiate a deposit that differs from the default percentage (a round number,
a client arrangement). They currently have no way to set it.

## 2. Goal

On a direct reservation, the operator can override the deposit amount with a manual value. Once
overridden, the deposit is **frozen** at that value and the balance absorbs the rest of the
pre-arrival total — including any later increase (added options, etc.). Clearing the field restores
the automatic calculation.

## 3. Functional rules

1. The deposit amount is **editable** (today through the ledger's amount editor, not the former
   « Montant acompte » field of the Finance section — [reservation-payment-ledger.md](reservation-payment-ledger.md)
   rule 16) on a reservation whose deposit is **not disabled** (`depositDisabled = 0`), whose property has the
   deposit switch ON, and which is **direct** or on a platform that takes an acompte. *(Amended: a platform
   with « Acompte = Oui » honours the override — `pricing/schedule.js`, [platform-deposit-toggle.md](../platforms/platform-deposit-toggle.md);
   the property switch OFF outranks the override — [property-deposit-switch.md](property-deposit-switch.md) rule 5.)*
   Platforms without an acompte keep no deposit and `depositDisabled` keeps « Acompte désactivé — ajouté au solde ».
2. **Empty field = automatic.** When no override is set (`depositAmountOverride = NULL`), the engine
   keeps the historic behaviour: `acompte = preArrival × depositPercent%`, `solde = preArrival − acompte`.
3. **A manual value freezes the deposit.** When `depositAmountOverride` is set, the engine uses it as
   the deposit and recomputes `solde = preArrival − acompte`. The override is re-fed to the engine on
   every recompute, so the deposit **does not change** when the stay total changes — the delta lands
   in the **solde** (and, once both deposit and balance are paid, in the Complément, exactly like a
   paid deposit does today).
4. The override is **refused above the accommodation** (`depositAmountOverride > accommodationPreArrival`,
   the tourist tax stays on the solde) and below zero, in French, by the ledger's amount editor and
   again at save (400) — amended 2026-10-19 by
   [reservation-payment-ledger.md](reservation-payment-ledger.md) rule 16; it is no longer silently
   clamped. The engine keeps its clamp to `[0, accommodation]` only as a last line of defence: an
   override stored before, then overtaken by a price drop, is clamped and the ledger row says so
   (ledger rule 17).
5. Marking the deposit **paid** does not change the amount: the paid path already freezes
   `depositAmount` (rule 3 just makes the same freeze happen *before* payment). Editing is disabled
   once the deposit is paid.
6. Clearing the field (empty) **restores the automatic calculation** on the next recompute.
7. **"Actualiser tarifs"** refreshes the accommodation base price to the current catalog but does
   **not** clear the override — per the operator's decision the deposit stays frozen; only the solde
   reflects the refreshed total. (To return to auto, clear the field.)
8. The override survives reload: it is persisted on the reservation and rehydrated into the form.
9. **Fixed at the 2026-10-27 spec review — refusals in French.** A negative (or non-numeric) amount
   answered the raw code `{"error":"NEGATIVE_AMOUNT"}`. Every money / percentage refusal of the
   reservation endpoints now answers `{ error: <French>, code }` (`financeErrorBody` in
   `utils/financeValidation.js`): « Un montant ne peut pas être négatif. », « Montant invalide : saisir
   un nombre. », « Pourcentage invalide : entre 0 et 100. ».
10. **An acompte typed above 0 is refused when the property's acompte is off** (loop r1 prod-data-3, 2026-11-28). With the property's
    switch OFF the engine ignores the override (rule 5 of `property-deposit-switch`), so a typed amount was stored and silently ignored
    (stay 22303: 250 € received recorded as a « 0 € acompte »). The save answers `400 LEDGER_AMOUNT_REFUSED`, « Le logement n'a pas
    d'acompte : aucun acompte ne peut être saisi. ». 0, a cleared field, an acompte already collected and a value sent back unchanged
    are not re-judged.
11. **A paid full link never ticks a 0 € acompte** (same finding): `recordStayPayment(bucket: 'full')` flips the acompte only when it
    is above 0; the solde alone carries a single payment.
12. **The refusal also covers creation and a 0 € mark; the readers follow** (loop r1 prod-data-3, second pass, 2026-11-28). A stay
    **created** (POST) with an acompte typed above 0 on a property without acompte answers the same `400 LEDGER_AMOUNT_REFUSED`; a typed
    amount on a stay whose acompte is ticked collected at **0 €** (older code) is judged like an open acompte instead of being stored
    and ignored. A stay with no acompte to collect (0 €, or switched off) and its solde paid counts as **engaged** for the Neat
    eligibility scan (plugin neat 1.3.7), so a paid full link — which no longer ticks the acompte — keeps its insurance subscription.
    The 0 € marks already stored (#22303, #22331, #22336) are corrected by a dry-run data script, not by a reader: the chip « Acompte de
    0,00 € marqué perçu » stays the warning that says the mark is wrong.

**Edge cases:**
- Override set, then platform changed to a non-direct platform **without** acompte → engine ignores the
  override (deposit = 0); the stored value is harmless and is re-applied if the platform takes an acompte
  again or reverts to direct. On a platform that takes an acompte the override is honoured.
- Override set, then `depositDisabled` toggled ON → deposit = 0, balance absorbs all (disabled branch
  wins); override ignored while disabled.
- Override > preArrival → deposit clamped to preArrival, balance = 0.
- Override = 0 → deposit explicitly 0, balance = full preArrival (distinct from "auto", which would
  apply the percentage). This is a legitimate "no deposit, but deposit concept still on" choice.

---

## 4. Architecture

> **Fat backend, thin frontend.** The freeze/clamp/recompute logic lives entirely in the pricing
> engine. The client only renders an editable field and round-trips the raw override value.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/reservations/routes/` | `server/src/domains/reservations/routes/reservations.js` | — | No signature change (body field is additive). |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | Read `depositAmountOverride` from body, validate it (money), pass to the engine on create + update. |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | Persist `depositAmountOverride` (insert + update); rehydrate it (coerced to `''`/number) in `getByIdWithDetails`. |
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/pricing.js` | T | New `depositAmountOverride` param; frozen-deposit branch (direct + not disabled + not paid) with clamp to `[0, preArrival]`. |
| `server/src/domains/finance/utils/` | `server/src/domains/pricing/utils/financeValidation.js` | — | Reused as-is (`validateMoneyAmount` already treats empty/null as "not provided"). |
| `server/src/database.js` | `server/src/database.js` | T | Idempotent migration: `ALTER TABLE reservations ADD COLUMN depositAmountOverride REAL` (nullable, NULL = auto). |
| `server/src/tests/` | ~~`pricing.deposit-override.test.js`~~ | C | Unit tests for rules 2–4 + edge cases. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | `depositAmountOverride` in form state, quote input, and save payload; hydrate from loaded reservation. |
| `client/src/components/` | `client/src/components/reservation/FinanceSection.jsx` | T | Editable "Montant acompte" field (`ArithmeticTextField`) in the Acompte block; disabled when paid / disabled / platform. |
| `client/src/components/` | `client/src/components/PricingSummary.jsx` | — | Unchanged — already renders `quote.depositAmount` / `quote.balanceAmount`. |
| `client/src/services/paymentsApi.js` | `client/src/services/paymentsApi.js` | — | Unchanged — payload is a plain object, field passes through. |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `ArithmeticTextField` | Same component already used for `customPrice`; supports arithmetic + commit-on-blur. |
| **Created (new generic)** | — | None. |
| **Specific (kept feature-local)** | `FinanceSection` | Already reservation-specific. |

### 4.3 API contract

| Method | Endpoint | Request body | Response | Notes |
|---|---|---|---|---|
| POST | `/api/reservations` | `{ …, depositAmountOverride? }` | `{ id }` | `depositAmountOverride`: number ≥ 0 or null/'' (auto). |
| PUT | `/api/reservations/:id` | `{ …, depositAmountOverride? }` | reservation | Same; rejected with `NEGATIVE_AMOUNT` if < 0. |
| GET | `/api/reservations/:id` | — | `{ …, depositAmountOverride }` | `''` when auto, number when overridden. |

---

## 5. Data model

New column on `reservations`:

```sql
ALTER TABLE reservations ADD COLUMN depositAmountOverride REAL;  -- nullable; NULL = automatic
```

- Idempotent block in [database.js](../../server/src/database.js) (guarded by `cols.includes(...)`).
- Default for existing rows: `NULL` → automatic calculation → behaviour unchanged.
- No backfill. `depositAmount` (the resolved amount) stays the persisted authoritative figure used
  by accounting; `depositAmountOverride` is only the operator's frozen input re-fed to the engine.

**Data impact:** none on existing records — they keep `NULL` and behave exactly as before.

## 6. UI / UX

**Acompte block in `FinanceSection` (direct, not disabled):**
- A new `ArithmeticTextField` labelled **"Montant acompte (€)"** above the existing "Échéance acompte"
  field, mirroring the "Prix ajusté" pattern.
- Empty value → placeholder/helper text "Calcul auto ({depositPercent}%)" so the operator sees what
  auto would produce; the actual computed amount is shown in the right-panel summary.
- Helper text when a value is set: "Acompte figé — le solde absorbe les variations de tarif."
- Disabled when the deposit is paid (`form.depositPaid`) — with helper "Acompte payé, montant figé."
- Not shown at all for platform reservations / when `depositDisabled` is ON (existing italic notes stay).

**`PricingSummary` (right panel):** unchanged — the Acompte / Solde lines already reflect the
engine's `depositAmount` / `balanceAmount`, so the override is visible there live as the operator types.

**Responsive:** the field is inside the existing Acompte `Grid` cell (`xs=12, md=6`); it inherits the
section's responsive stacking. `ArithmeticTextField` is `fullWidth size="small"` — full-width on `xs`,
half-column on `md+`. No new breakpoint logic.

**`PageActionBar`:** not touched — `ReservationPage` already owns its action bar; this change adds no
page-level action.

## 7. Test plan

### Server unit tests
- [ ] `tests/pricing.deposit-override.test.js`
  - rule 2 — no override → percentage-based deposit + balance (unchanged).
  - rule 3 — override set → deposit frozen, balance = preArrival − override; adding an option grows
    the balance, not the deposit.
  - rule 4 — override > preArrival → deposit clamped to preArrival, balance 0.
  - edge — override = 0 → deposit 0, balance = full preArrival.
  - edge — override ignored when platform non-direct and when `depositDisabled = 1`.

- [x] `tests/zero-acompte-marks.unit.test.js` (5, loop r1 prod-data-3) — rules 10-12: an acompte typed above 0 on a property whose acompte is off is refused; a paid full link never ticks a 0 € acompte.

### Manual UI verification
- [ ] Happy path: direct reservation, type an override → summary shows frozen deposit + adjusted solde; save + reload keeps it.
- [ ] Add an option after setting the override → solde increases, deposit unchanged.
- [ ] Clear the field → deposit returns to the percentage calculation.
- [ ] Regression: platform reservation still shows "Pas d'acompte"; `depositDisabled` toggle still shows "Acompte désactivé".
- [ ] Mobile (`xs`): field stacks full-width, no horizontal scroll.
- Spec review 2026-10-27 (rule 9): `server/src/tests/deposit-due-date-and-override-history.unit.test.js` — negative acompte refused in French with its code; `complement-override-validation.unit.test.js` now asserts `code`.

## 8. Out of scope

- ~~Editing the **balance** directly~~ — now settable from the ledger: the split when the acompte is not
  perceived, the price otherwise ([reservation-payment-ledger.md](reservation-payment-ledger.md) rules
  17-18, 2026-10-19).
- A per-property default "deposit as fixed amount" setting (this is per-reservation only).
- Changing how a **paid** deposit behaves (already frozen).
- Platform reservations' single-transfer model.

## 9. Open questions

- Q: On "Actualiser tarifs", should the override be cleared back to auto?
  - A (2026-06-11, Adrien): **No.** Once set manually the deposit must not change; only the solde
    reflects tariff changes. Clearing the field is the explicit way back to auto. (Rule 7.)
- Q: Which dropdowns/screens are affected?
  - A: Only the reservation editor (FinanceSection + PricingSummary). No other screen edits the deposit.
