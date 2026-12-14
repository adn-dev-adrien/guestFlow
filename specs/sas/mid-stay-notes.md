# Notes en séjour — group, sell and settle extras during the stay

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/mid-stay-notes` _(user-managed)_ |
| **Created** | 2026-08-06 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

> **Reviewed 2026-11-26 (spec reorganization).** Code paths corrected to the current tree (SAS and accounting export now live under `server/src/plugins/`, `client/src/plugins/sas/`; `.js` components are `.jsx`) and relative links re-based for the folder move.

---

## 1. Context

Since [mid-stay-extras-to-end-of-stay-complement.md](mid-stay-extras-to-end-of-stay-complement.md)
(PR #379), a reservation has **three collection moments**:

| Moment | Bucket | Settlement |
|---|---|---|
| **Check-in** | Arrival complement (`complementAmount`) | at the arrival SAS, or deferred to check-out ([defer-arrival-complement-to-checkout.md](defer-arrival-complement-to-checkout.md)) |
| **During the stay** | → everything lands in the end-of-stay complement | ❌ **cannot be collected before departure** |
| **Check-out** | End-of-stay complement (`endOfStayComplementAmount` + detail) | as a single block at the departure SAS (one global `endOfStayComplementPaid` flag) |

The gap: a guest who takes a breakfast mid-stay and **wants to pay for it on the spot** cannot —
the end-of-stay complement is only collectable as a whole, at the door. And the same guest can take
another extra the next day and leave *that one* for check-out: the decision is per purchase, not per
stay.

A per-line « Encaisser » button on every complement line was considered and **rejected** (decision
2026-08-06): it would clutter the fiche. The retained design is the **note** (a bar/restaurant tab):
a dedicated dialog where the operator composes a group of prestations — picked from what is already
pending and/or added from the catalogue — and closes it with **one global payment choice**: settle
now (CB / caisse interne) or leave it for check-out.

Building blocks reused untouched:

- the mid-stay split (`midStayExtras.js`): every euro sold after arrival is identified per line key
  (`opt:<id>` / `res:<id>` / `custom:<label>`) and carved out of the frozen pre-arrival buckets;
- the option catalogue with collapsible categories (Boissons / Restauration —
  [option-categories.md](../options/option-categories.md)) as the source for in-stay sales;
- the « caisse interne » convention ([cash-complement-and-endofstay-finance.md](cash-complement-and-endofstay-finance.md)):
  cash-settled money counts in the financial tracking but stays out of the accounting.

## 2. Goal

During a stay, the operator opens **« Nouvelle note »** from the fiche, reviews what is pending and
adds new prestations, and closes the note with one payment choice. Settled notes accumulate in a new
**« Encaissements en séjour »** fiche block (running total + browsable history), are counted in the
finance tracking and the accounting at their payment date, and the end-of-stay complement simply
becomes **the remainder** — collected at check-out exactly as today.

## 3. Functional rules

### 3.1 The notes register

1. The reservation carries a **register of settled notes** `midStaySettledNotes`: a JSON array of
   notes `{ id, paidDate, paidCash, total, lines: [{ label, qty, unitPrice, amount, key }] }`.
   Each note is one punctual collection of one or more mid-stay sales. `NULL`/empty by default.
   `id` is a per-reservation increment (max + 1) so a note can be cancelled unambiguously.
2. **A note only exists if it was settled.** A note closed with « En fin de séjour » simply leaves
   (or puts) its prestations in the end-of-stay remainder — no register entry, no trace beyond the
   normal complement lines. The register is a history of **collections**, not of sales.
3. **Cancelling a note** (typo/mis-click): the note is removed from the register and its lines are
   re-inserted into the end-of-stay detail (merged by key with any existing remainder line of the
   same key). Refused with a 409 when the end-of-stay complement is already collected globally
   (`endOfStayComplementPaid = 1` or `…PaidCash = 1`) — un-mark the global flag first, same freeze
   philosophy as everywhere else. Cancelling a settlement does **not** un-sell the prestations: they
   go back to « to collect at check-out »; removing the sale itself is a separate fiche edit.
4. The **end-of-stay complement keeps its exact current contract** — stored amount + detail = the
   remainder (unsettled mid-stay sales + departure-SAS lines), one global « payé » flag, chip on the
   planning, merged deferred card, departure-SAS collection. Nothing that reads it changes meaning.

### 3.2 Composing and settling a note

5. The note dialog offers two sources (decision 2026-08-06, Q3):
   - **« À percevoir »** — the current end-of-stay **mid-stay remainder lines**, each checkable
     (whole-line selection, showing its amount). Departure-SAS lines (ménage, linge, extincteur)
     never appear here — they are born at check-out and stay on the global flag.
   - **« Ajouter une prestation »** — the reservation's option catalogue (same categories as the
     fiche Options section). Adding items here **is a normal sale**: on validation the reservation
     is saved through the standard pipeline (pricing engine, planning cards, laundry counts…), and
     the new amounts land in the remainder like any mid-stay sale. A **planning-card option**
     (petit-déjeuner…) is billed by its scheduled occurrences, never by a raw quantity — like the
     fiche, which shows no Qté field for it, the dialog offers a simple **« Ajouter » / « Ajouté ✓ »**
     and the days stay editable on the fiche ([option-planning-card.md](../options/option-planning-card.md) §3.4).
     Auto-timed options (arrivée anticipée / départ tardif) are never a mid-stay sale and are absent.
5bis. **The baseline the preview uses.** The arrival baseline is captured lazily, on the first save
   at/after `startDate` ([mid-stay-extras-to-end-of-stay-complement.md](mid-stay-extras-to-end-of-stay-complement.md) §3.1
   rule 3). A stay that started but was never re-saved therefore has none, and the note total would
   read 0 € for a prestation just added. The **read path synthesizes** the baseline the next save
   would store (the currently stored extras) so the preview matches the post-save reality — and
   never writes. Once captured, the stored baseline always wins. **Corrected 2026-11-05 (audit R23-C8):** the
   baseline is due on the arrival act, not on the date (specs/sas/arrival-moment-is-the-check-in.md): a check-in, an arrival
   SAS or a collected complement. A started stay with none of them has no baseline for the preview, which synthesizes none,
   so the note total stays 0 € for an addition. **Corrected 2026-11-05 (R23 verification F3):** the save is another
   matter: on a locked fiche `enterMidStayExtrasWindow` stores the baseline whether or not the check-in was marked, as rule 23 says.
6. **Closing the note** offers three choices: **CB / Chèque**, **Caisse interne** (both = settle
   now), **En fin de séjour** (= sale only, everything stays in the remainder).
7. **Amounts are engine-authoritative.** *(Superseded by rule 22 on 2026-10-27: the dialog now sends keys, not amounts.)* The dialog's displayed note total comes from the live
   server quote (`midStayExtrasLines`); the settle request sends per-key **instructions**
   `{ key, amount }` that the server validates against the stored remainder (`amount ≤ remaining(k)`,
   409 otherwise) — no client-computed money is ever trusted as-is.
8. **Partial settlement per key is supported at the server** (the bar case: 2 breakfasts from
   yesterday unpaid, the guest pays only today's 3rd one): when the instructed `amount` is lower
   than the key's remainder, the remainder line is **split** — the paid part moves into the note,
   the rest stays. Qty/unitPrice of both parts follow the existing whole-units heuristic of
   `midStayExtras` (whole units when divisible, flat amount otherwise). The dialog composes this
   naturally: a catalogue addition settles its own delta; a checked pending line settles whole.

### 3.3 Engine

9. Per key `k`: `midStay(k) = max(0, T(k) − base(k))` (unchanged), `settled(k) = Σ note lines[k]`,
   `remaining(k) = max(0, midStay(k) − settled(k))`. The synced end-of-stay mid-stay lines are the
   `remaining` parts. The amount **extracted from the pre-arrival / arrival-complement buckets stays
   `midStay(k)` whole** (remaining + settled): money settled during the stay never flows back into
   the frozen buckets.
10. The engine takes the register as input and exposes `midStaySettledTotal` (+ note lines).
    `endOfStayComplementTotal = endOfStaySasAmount + Σ remaining` (the fiche's end-of-stay figure is
    the remainder only), and `sejourNetTotal = net + complementAmount + endOfStayComplementTotal +
    midStaySettledTotal`.
11. **Freeze**: unchanged for the remainder (once `endOfStayComplementPaid`, the stored lines rule).
    The register is frozen **by construction** — historical amounts, never re-priced.
12. **Selling more of an already-settled key** (2 breakfasts settled Tuesday, a 3rd taken Thursday):
    `remaining = midStay − settled` = the new part → it reappears in the remainder. The register
    keeps the settled notes untouched.
13. **Removing/shrinking a line after settlement**: `remaining` clamps to 0; the register keeps its
    money (it is physically in the till). A refund = cancel the note (rule 3), then remove the sale.
    > _Amended 2026-11-16 (pricing-components rule 104, loop t4 S4-3):_ the money the register keeps is credited to the stay: it comes off
    > what the stay still asks (the open arrival complement, the end-of-stay remainder, an unpaid solde of a direct stay), and only what no open
    > bucket takes is a trop-perçu to refund (or, on a platform stay, the lowering is refused until the note is adjusted).

### 3.4 Finance & accounting

14. **One journal entry per note** (2026-08-06 — supersedes the earlier « one entry per line »
    answer, which predated the note design; the note IS the real-world collection): each non-cash
    note emits an encaissement of kind **`midStayComplement`** in the month of its `paidDate` — the
    note's flat TTC total split HT + VAT at the app `vatRate`, booked on the « options » revenue
    bucket (70600010), no commission, no tourist tax. Exact parity with the `endOfStayComplement`
    entry shape; French label « Prestations en séjour ». Several notes of one reservation can
    coexist in one month (one entry each).
15. **Caisse interne**: a `paidCash = 1` note is excluded from the accounting + CSV export and
    follows the **same conventions as the existing cash complements at every aggregate** (financial
    tracking counts it as collected money; CA/compta aggregates exclude it — site by site, mirroring
    what `complementPaidCash` does there).
16. The register is never « pending »: `remainingToPay`, `isSettled`, the dashboard collection alert
    and the operational payments table are untouched (a note is collected by definition; the
    remainder keeps flowing through the existing end-of-stay pending path).

### 3.5 Fiche & SAS

17. **Deux points d'entrée, une seule règle.** L'action est disponible :
    - depuis la **barre d'actions collante** de la fiche — bouton « Nouvelle note » (icône
      `PointOfSale`, vert), **en tête de `actionsBefore`** ;
    - depuis le **bloc « Encaissements en séjour »** (FinanceSection, entre le complément d'arrivée
      et celui de fin de séjour) : total courant des notes encaissées, bouton « + Nouvelle note » et
      **historique** dépliable (date, mode CB / Caisse interne, total, lignes, ✎ modifier et
      « Reporter au départ » — ex-✕ « annuler », renommé le 2026-08-22, voir
      [adjustable-complement-amounts.md](adjustable-complement-amounts.md) §3.4 règle 24 — avec
      confirmation).

    La règle d'affichage est **partagée** par les deux via `utils/midStayNoteAccess.js` (pure, testée)
    et l'état d'ouverture de la fenêtre vit dans `ReservationPage` : visible quand le séjour a commencé
    (`startDate ≤ today`) **ou** que le registre n'est pas vide ; désactivée avec une infobulle
    explicative tant que le complément de fin de séjour est encaissé (rule 3 / 11) ; jamais sur un
    devis ni sur une réservation non enregistrée.

    > **Pourquoi la barre d'actions (2026-08-07).** Le bloc seul ne suffisait pas : sur une fiche de
    > 4500 px, il se trouve à **81 % du défilement**, entre les champs de commission et le bloc
    > caution. Or c'est l'action la plus fréquente d'un séjour en cours — le client prend une
    > consommation au comptoir. Rangé par logique comptable, il était introuvable à l'usage.
18. **The end-of-stay complement block is unchanged** — no per-line buttons (2026-08-06 decision:
    avoid clutter). It keeps showing the remainder lines + the global « Marquer payé » / « Caisse
    interne » controls.
19. **PricingSummary cascade**: the « perçus sur place » deduction covers arrival complement +
    end-of-stay remainder + settled notes; each comes back as its own line (« Complément d'arrivée »,
    « Complément de fin de séjour », « Encaissements en séjour »); « Total perçu sur le séjour »
    includes all three. Direct reservations: a « dont encaissements en séjour » line.
20. **Departure SAS recap**: an informational « Déjà réglé en séjour : X € » line (read-only) above
    the billed lines; the « Total à percevoir » stays the remainder (+ recalled arrival complement).
    The register lives in its own column and is **not** re-sent by the commit — no loss risk.
21. **« Accueil » (reception) role**: no access to note settlement/cancellation in v1 — the
    fail-closed payment-patch field filter (`toReceptionPaymentPatch`) drops the new fields.
22. **The note's amounts and total are the server's** *(fixed at the 2026-10-27 audit; supersedes the
    `{ key, amount }` instructions of rule 7)*. The dialog used to derive `added = live − base`, the
    ticked share, the rounding and the total in React, and the server only checked `amount ≤
    remaining(k)`. Now:
    - while the operator ticks and adds, the dialog posts `{ opening, current, checkedKeys }` (the
      remainder it opened on, the live quote's `midStayExtrasLines`, the ticked keys) to
      `POST /api/reservations/mid-stay-note/preview` and prints the `total` it gets back;
    - on « CB / Chèque » / « Caisse interne » it sends `settleMidStayNote: { checkedKeys, opening, cash }`
      — no amount. The server (fiche saved first) derives each key's amount against the **stored**
      remainder with the same rule (`utils/midStayNotePlan.js`): `added = max(0, current − opening)`,
      `ticked = min(opening, current)` when ticked, `amount = ticked + added`, rounded to the cent once;
      then `settleMidStayNote(id, { items })` moves them as before (rule 8). An `items` field sent by a
      client is ignored.
    _Reading of 2026-11-19 (loop t26 UI26-2):_ the preview goes through `useLatestPreview`, like every money preview
    (specs/plugins/plugins-phase-1-sdk.md rule 54). « Total de la note » reads « — » until the first answer and after a failed one — never
    « 0,00 € » for an unknown total —; a failure shows its reason with « Réessayer », and « À encaisser : — » / « Encaisser — » when
    « Plusieurs moyens » is open. While a recompute is asked (a key ticked, a prestation added) the latest total stays, dimmed, and
    « CB / Chèque », « Caisse interne » and « Encaisser … » are disabled until the answer for the note on screen (no action on an unknown
    value) — a prestation added is first priced by the fiche's live quote, so its request in flight counts too (`pricingQuotePending`
    of the form context, from `ReservationPage`). The « Plusieurs moyens » lines stay mounted through a recompute; unmounted on an unknown total, they come back as typed
    (`initialDraft`, mixed-method-payments rule 59) and take the focus only when the operator opens them; the dialog keeps the focus when
    a recompute removes or disables the control holding it (`FocusKeeper`). Tests `MidStayNoteDialog.preview-latest` (6),
    `useLatestPreview.failed-recompute` (row `MidStayNoteDialog`), `SaleDialogs.pending-blocks` and `SaleDialogs.focus-on-answer` (one
    row each).

23. **A note on a started stay with no arrival marked stays open and says so** (D19, Adrien, 2026-11-05; audit R23-C8).
    With no baseline (no check-in, no arrival SAS, no collected complement) the note total stays 0 € and « CB / Chèque » and
    « Caisse interne » stay disabled. **Corrected 2026-11-05 (R23 verification F3):** closing on « En fin de séjour » on the
    locked fiche pins the baseline and the sale lands on the end-of-stay complement (`source: midStayExtra`), due and
    collectable at the next opening; it did not go to the ordinary balance. The caption's wording is D19's and stays. The dialog sends
    `reservationId` with its preview, and `POST /api/reservations/mid-stay-note/preview` answers
    `arrivalNotMarked` (`reservationsModel.isArrivalNotMarked`, read at each preview, so it follows a check-in marked
    meanwhile). True: the caption « Arrivée non marquée : la vente rejoint le solde. » under the total. No stay named, a
    stay not found or a failed preview: no caption. Tests: server `mid-stay-note-arrival-flag`, client
    `MidStayNoteDialog.arrival-not-marked`.
24. **A refused note action is shown** (audit R30-C-L2, 2026-11-08). « Reporter au départ » on a note
    (`cancelMidStayNote`) and the settlement of « Nouvelle note » (`settleMidStayNote`) show the server's refusal as an
    error toast and re-read the fiche. The settlement runs after the fiche's save, which does not wait for it: the fiche
    waits for it before closing the dialog, so a refusal (for example 409 `END_OF_STAY_BEFORE_CHECKOUT` from a stale tab)
    leaves the dialog open on what was ticked. Both used to fail as an uncaught error, the dialog closing anyway. Test:
    client `FinanceSection.silent-refusals`.
    After such a refusal the dialog's opening snapshot is taken again: the settlement is refused only once
    the fiche was saved, so « Annuler » returns the form to what is stored, never to the pre-save opening
    (audit R31-C-L1, 2026-11-08; `MidStayNoteDialog.refused-settle-cancel`).
    *Reading R32-C-L2 (2026-11-09).* Only the settlement's PATCH decides the outcome: the re-read that follows it is best
    effort. A re-read failing after a refusal used to leave « Nouvelle note » busy, every button disabled (« Annuler »
    included, no way out on a phone), and a stored settlement followed by a failed re-read was reported « Encaissement
    impossible ». The refusal is now shown and the dialog usable again; a stored settlement closes the dialog. The fiche's
    re-read of its money (`reloadReservationFinance`) is best effort everywhere for the same reason: it follows a write
    whose outcome is already known, so a failed one never turns a stored write into an error (a ledger mark, the arrival
    payment, a penalty removed, a link settled) nor leaves a mark waiting. Test: client
    `FinanceSection.settle-reread-fails` (2 cases).
    *Reading 2026-11-17 (stabilisation loop t14, UI14-1).* A refused SAVE is a refusal too: when the fiche's save before the
    settlement (or before « En fin de séjour ») answers no — a validation alert, a declined confirmation, the fiche re-reading
    after a sale (pricing-components rule 101) — the dialog stays open on what was ticked and nothing is settled. The opening
    snapshot is kept, since nothing was stored. Before, the dialog closed as on a payment. Test: client
    `ReservationPage.quiet-reread`.

**Edge cases:**

- Note settling the **whole** remainder with no SAS lines → end-of-stay amount falls to 0, global
  flag stays 0 (nothing left at the door); the departure SAS shows « Déjà réglé en séjour » and a
  zero total. Nothing is ever due twice.
- Settle instruction on a key with no remainder, or `amount > remaining(k)` (double-click, stale
  second tab) → 409, no state change, the fiche reloads the fresh state.
- Cancelling a note whose key **also** has a new remainder part (3rd breakfast after the note) →
  re-inserted lines merge into the existing remainder line of the key (single line per key after the
  next sync).
- End-of-stay complement already collected globally → « Nouvelle note » disabled (tooltip
  « Complément de fin de séjour déjà encaissé — décochez-le pour créer une note »); cancelling a
  note is refused (rule 3) until the global flag is un-marked.
- Dialog cancelled after touching the catalogue → the form additions are rolled back (snapshot on
  open, restored on cancel); nothing is saved, nothing is settled.
- The fiche form has unsaved edits when the note is validated → the note's validation performs the
  **standard save** (whole current form, dirty-guard semantics unchanged) — the note never bypasses
  the normal save pipeline.
- Reservation created before this spec → register `NULL`, behaviour identical to PR #379.
- The deferred arrival complement (`complementDeferredToCheckout`) is orthogonal and unchanged: the
  merged door card keeps showing arrival + remainder; a settled note is already-collected money and
  never joins a « to collect » card.

---

## 4. Architecture

> **Fat backend, thin frontend.** The settle/cancel transactions, the per-key validation + split,
> the remainder↔register moves and every aggregate live on the server. The client composes a note
> visually, then plays two existing pipelines: the standard reservation save, and a payment PATCH
> carrying instructions.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/database.js` | `server/src/database.js` | T | Idempotent migration: `midStaySettledNotes TEXT DEFAULT NULL`. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/midStayNotePlan.js` | **C** | Rule 22 — `planMidStayNote({ opening, current, checkedKeys })` → `{ items, total }`: what a note collects per key. Pure; used by the preview and by the settlement. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/midStayExtras.js` | T | Register helpers: `parseNotes`, `settledByKey(notes)` (Σ per key across notes), `nextNoteId`; `resolveMidStaySplit` deducts `settled(k)` in both branches (live + frozen); split-line heuristic factored for reuse by the partial settle. |
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/pricing.js` | T | New input `midStaySettledNotes`; deducts `settled(k)` from the synced remainder while still extracting `midStay(k)` whole from the frozen buckets; exposes `midStaySettledTotal`; `sejourNetTotal` per rule 10. |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | `settleMidStayNote(id, { items: [{ key, amount }], cash })` — transactional: validate each amount against the stored remainder, split lines when partial, append one note (today, cash, server-summed total), rewrite the detail, re-total. `cancelMidStayNote(id, noteId)` — inverse move with per-key merge, 409 when the global end-of-stay flag is set. `resolveArrivalExtrasBaseline` (rule 5bis). `writeEndOfStayDetail` — the single write point where the remainder + the register always move together. Columns guarded like `arrivalExtrasBaseline`. |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | `updatePayment`: two new action fields `settleMidStayNote` / `cancelMidStayNote`, applied FIRST and mapped to 404/409 by code; the settle derives its items from `{ checkedKeys, opening }` against the stored remainder (rule 22); `previewMidStayNote` answers the dialog's total; `midStayQuoteInputs` loads the register + the resolved baseline for the engine. |
| `server/src/domains/reservations/models/` | `server/src/plugins/accounting-export/accountingModel.js` | T | Emit one `midStayComplement` entry per non-cash note whose `paidDate` falls in the month (rule 14); select the guarded column. **The month WHERE clause gains a note branch** (`midStaySettledNotes LIKE '%"paidDate":"YYYY-MM-%'`): a stay whose only collection of the month is a note has no bucket paid in it and would otherwise never be selected. `inMonth` stays the authoritative per-row filter. |
| `server/src/domains/reservations/utils/` | `server/src/plugins/accounting-export/accountingExport.js` | — | **No change**: the export is kind-agnostic (libellé = client name, rows built from the entry's buckets), so the new kind flows through as `endOfStayComplement` already does. |
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/financeModel.js` | T | Notes join the aggregates with the same cash conventions as the existing complements (rule 15); never pending. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/reservationSettlement.js` | T | Collected-side aggregates gain the notes; `remainingToPay`/`bucketStates` untouched (rule 16). |

**Notes:** the settle transaction works on **stored amounts only** (no engine call inside the
transaction) — the next quote/save reconverges by construction (`remaining = midStay − settled`).

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/components/reservation/` | `client/src/components/reservation/MidStayNoteDialog.jsx` | **C** | The « Nouvelle note » dialog: checkable pending lines + catalogue picker bound to the same form state as the Options section (snapshot/rollback on cancel), note total from `POST /reservations/mid-stay-note/preview` through `useLatestPreview` (rule 22: it computes no amount; « — » + « Réessayer » on a failure, settle buttons only on a fresh total — reading of 2026-11-19), three closing actions. Feature-specific by design (wired to the reservation form contract) — not a generic component. |
| `client/src/components/reservation/` | `client/src/components/reservation/FinanceSection.jsx` | T | New « Encaissements en séjour » block (rule 17): running total, « Nouvelle note » button, collapsible note history with ✕ cancel; end-of-stay block untouched (rule 18). Consomme l'état + la règle d'accès de la page — n'en tient plus de copie locale. |
| `client/src/utils/` | `client/src/utils/midStayNoteAccess.js` | **C** | La règle « quand peut-on ouvrir une note ? » en un seul endroit, partagée par la barre d'actions et le bloc, plus `countMidStayNotes`. Pure, 9 tests. |
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | Détient l'état d'ouverture de la fenêtre (deux surfaces l'ouvrent) et calcule la règle une fois ; ajoute l'entrée « Nouvelle note » en tête de `actionsBefore`. |
| `client/src/components/` | `client/src/components/PricingSummary.jsx` | T | Cascade per rule 19 (notes deducted + re-added on their own line; direct variant). |
| `client/src/components/sas/` | `client/src/plugins/sas/ReservationSasDialog.jsx` | T | « Déjà réglé en séjour : X € » info line in the departure recap (from the reservation row). |
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | Load `midStaySettledNotes` into the form (+ `EMPTY_FORM`); host the dialog (open state, post-settle refresh). |
| `client/src/services/reservationsApi.js` | `client/src/services/reservationsApi.js` | T | `markPayment` already passes arbitrary payment payloads through; `previewMidStayNote(data, { signal })` (rule 22; the signal lets `useLatestPreview` abort an older request). |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `FormDialog`, `ConfirmDialog`, `StatusBadge` | Note dialog shell, cancel confirmation, settled badges. |
| **Created (new generic)** | — | None. |
| **Specific (kept feature-local)** | `MidStayNoteDialog` | Bound to the reservation form contract (options state, quote flow) — not meaningfully generalisable. |

### 4.3 API contract

| Method | Endpoint | Request body (additive) | Notes |
|---|---|---|---|
| POST | `/api/reservations/mid-stay-note/preview` | `{ opening: [{ key, amount, label? }], current: [{ key, amount, label? }], checkedKeys: [key] }` → `{ items: [{ key, label, amount }], total }` | Rule 22 — the dialog's live total. |
| PATCH | `/api/reservations/:id/payment` | `{ settleMidStayNote?: { checkedKeys: [key], opening: [{ key, amount }], cash }, cancelMidStayNote?: { id } }` | Settle (rule 22): the server derives the amounts against the stored remainder; 409 `NOTE_EMPTY` when nothing is left to collect. Cancel: 409 when the end-of-stay flag is set. Reception role: fields dropped (rule 21). |
| GET | `/api/reservations/:id` | — | `r.*` carries the new column. |
| POST | `/api/reservations/calculate-price` | unchanged | Response adds `midStaySettledTotal`; `endOfStayComplementTotal` is the remainder-based figure. |
| GET | `/api/accounting/sales[.csv]` | — | New `midStayComplement` entries (one per settled note, cash excluded). |

---

## 5. Data model

Idempotent `ALTER TABLE` block in [database.js](../../server/src/database.js):

```sql
ALTER TABLE reservations ADD COLUMN midStaySettledNotes TEXT DEFAULT NULL;
```

Content: JSON array of notes, e.g.

```json
[{ "id": 1, "paidDate": "2026-08-06", "paidCash": 0, "total": 30,
   "lines": [
     { "label": "Petit-déjeuner", "qty": 2, "unitPrice": 12, "amount": 24, "key": "opt:9" },
     { "label": "Coca", "qty": 2, "unitPrice": 3, "amount": 6, "key": "opt:14" }
   ] }]
```

**Data impact:** purely additive; existing rows get `NULL` (empty register) and behave exactly as
before. Settling only ever **moves** stored amounts between the end-of-stay detail and the register
inside one transaction — the invariant `remainder + register = everything sold mid-stay` holds at
every step. No backfill, no loss.

## 6. UI / UX

- **Fiche → new block « Encaissements en séjour »** (between arrival and end-of-stay complements):

  ```
  Encaissements en séjour ............... 47,00 €
    [ + Nouvelle note ]
    ▸ Voir l'historique (2 notes)
      06/08 — 30,00 € — CB                    [ ✕ ]
        Petit-déjeuner : 2 × 12,00 € = 24,00 €
        Coca : 2 × 3,00 € = 6,00 €
      05/08 — 17,00 € — Caisse interne        [ ✕ ]
        Boisson : 5,00 €
        Gâteau : 12,00 €
  ```

- **« Nouvelle note » dialog** (`FormDialog`, fullScreen on mobile):

  ```
  Nouvelle note
  ── À percevoir ─────────────────────────────
  ☑ Petit-déjeuner : 2 × 12,00 € = 24,00 €
  ☐ Location vélo : 18,00 €
  ── Ajouter une prestation ──────────────────
  [▸ Boissons]   Coca 3,00 €   qté [2]
  [▸ Restauration] …
  ────────────────────────────────────────────
  Total de la note : 30,00 €
  [ CB / Chèque ]  [ Caisse interne ]  [ En fin de séjour ]      Annuler
  ```

  « En fin de séjour » is shown only when the note adds new prestations (a pending-only selection
  left for check-out is a no-op). Cancel rolls back any catalogue addition.
- **Copy (FR):** « Encaissements en séjour », « Nouvelle note », « À percevoir »,
  « Ajouter une prestation », « Total de la note », « En fin de séjour », « payé le {date} (CB) » /
  « (Caisse interne) », confirmation du report « Reporter cette note au départ ? Ses prestations
  rejoignent le complément de fin de séjour, à encaisser en une seule fois. La note disparaît du
  registre. » (ex-« Annuler cet encaissement ? Les prestations redeviennent à percevoir en fin de
  séjour. »), accounting label « Prestations en séjour ».
- **States:** button disabled + tooltip while the end-of-stay complement is globally collected;
  settle/cancel errors surface through the existing fiche error path; actions disabled while a PATCH
  is in flight; empty history → the block shows only the button (total hidden at 0 €).
- **Responsive:** dialog `fullScreen` on `xs`; the three closing actions stack vertically full-width
  on `xs`; history lines wrap on two lines on `xs` (date+total / mode); catalogue categories reuse
  their existing mobile behaviour. No behavioural difference `md`/`lg`.
- **PageActionBar:** N/A (content inside existing pages and dialogs).

## 7. Test plan

### Server unit tests (`cd server && npm test` → **2359 verts**, +26)

- [x] `mid-stay-extras.unit.test.js` (extend, +7) — `settledByKey` / `notesTotal` / `nextNoteId`;
      deduction from the remainder while the carve-out keeps the whole sale; fully-settled key leaves
      the remainder; sell-more-after-settle; remove-after-settle clamps; frozen branch counts stored
      remainder + register; `buildMidStayLine` unit heuristic.
- [x] `pricing-mid-stay-extras.unit.test.js` (extend, +4) — invariant `acompte + solde + complément +
      reste + notes = totalStayPrice`; note partielle; note + facturation SAS; « aucune note →
      moteur strictement identique » (non-régression).
- [x] `reservations-mid-stay-sync.unit.test.js` (extend, +9) — `settleMidStayNote`: multi-key move,
      **partial split** (cas du bar), server-summed total, 409 on unknown key / over-amount / global
      flag set; `cancelMidStayNote`: inverse move with per-key merge, 404 unknown, 409 when settled;
      the remainder resync never touches the register; `resolveArrivalExtrasBaseline` (rule 5bis).
- [x] `accounting-encaissements-integration.unit.test.js` (extend, +3) — one `midStayComplement`
      entry per non-cash note at its own `paidDate`, HT+VAT at the app rate on the options bucket;
      cash notes + out-of-month notes absent; a note-settled sale keeps the `complement` entry balanced.
- [x] `finance-model.unit.test.js` (extend, +3) — a note raises the total AND the collected figure,
      never the pending one; a caisse-interne note is off-books on both sides.

- [x] `mid-stay-note-server-amounts.unit.test.js` (**new**, 8 — audit 2026-10-27, rule 22) — the plan
      per key (nothing, ticked, delta only, new key + cent rounding, shrunk remainder, garbage), the
      preview endpoint, and a settlement that takes its amounts from the stored remainder and ignores
      a client `items` field.

### Client tests (`cd client && npx vitest run` → **788 verts**, +14)

- [x] `MidStayNoteDialog.test.js` (**new**, 6; rewritten 2026-10-27 for rule 22) — pending lines
      checkable, the total is the preview's, the settle sends `{ checkedKeys, opening }` and no
      amount, the live remainder goes to the preview after a catalogue addition, cash flag, buttons
      inert while the note is empty, cancel rolls back.
- [x] `FinanceSection.mid-stay-notes.test.js` (**new**, 6) — block visibility (stay started / notes
      present), running total, history with date + mode + lines, cancel → confirm → PATCH + reload,
      button disabled when the end-of-stay complement is settled, **and no per-line button on the
      end-of-stay block**.
- [x] `PricingSummary.commission.test.js` (extend, +2) — notes line in the platform cascade + direct
      « dont encaissements en séjour ».
- [x] The 4 `FinanceSection.*` suites now render inside `DialogProvider` (the block uses the app-wide
      confirm service).
- [x] `FinanceSection.settle-reread-fails.test.jsx` (**new**, 2 — audit R32-C-L2, rule 24 reading) — refused then a
      failed re-read: the refusal shows and the dialog is usable again; stored then a failed re-read: the dialog closes,
      no refusal shown; no unhandled rejection in either.
- [x] `MidStayNoteDialog.preview-latest.test.jsx` (**new**, 6 — loop t26 UI26-2, rule 22 reading of 2026-11-19) — « — » and
      nothing settles before the first answer; the latest total kept and the settle buttons disabled while a recompute is asked, and
      while the fiche's live quote is in flight;
      « Plusieurs moyens » takes the focus on the operator's opening only; a recompute keeps the typed lines, the focus and a pending
      button; a failure shows « — », the reason and « Réessayer », keeps the focus in the dialog, and the lines come back as typed.
      `MidStayNoteDialog.test.jsx` reads the total after the first answer.

### E2E (`npm run test:e2e`)

- [x] Existing suite green (45 passed, 1 skipped) — no new journey.

### Manual UI verification — exécutée le 2026-08-06 sur le serveur de dev

- [x] Réservation Lodgify **en cours** : le bloc « Encaissements en séjour » + « Nouvelle note » sont là.
- [x] Fenêtre : catalogue par catégories (Prestations / Animations / Boissons / Restauration),
      steppers pour les options simples, **« Ajouter » / « Ajouté ✓ »** pour les options à carte de
      planning, total de la note **live depuis le moteur** (24,00 €).
- [x] « CB / Chèque » → note enregistrée `{id 1, total 24, CB, ligne « Petit déjeuner 24 »}` ;
      **acompte 124,50 et solde 310,90 inchangés**, complément d'arrivée 0, **complément de fin de
      séjour 0** (rien ne reste à percevoir au départ).
- [x] Fiche rechargée : bloc « Encaissements en séjour (24,00 €) » + historique
      « 06/08 — 24,00 € — CB » avec sa ligne et le ✕.
- [x] Cascade : 459,40 → − 24,00 (perçus sur place) → 435,40 soumis à commission → versement 435,40
      → + 24,00 encaissements en séjour → **Total perçu 459,40**. Équilibrée.
- [x] Report au départ (ex-annulation) : confirmation « Ses prestations rejoignent le complément de fin de séjour… » →
      la note disparaît, les 24 € reviennent en ligne `midStayExtra` du complément de fin de séjour.
- [ ] Départ SAS « Déjà réglé en séjour » : non rejoué à la main (couvert par le rendu conditionnel
      + les tests unitaires) — le récap du SAS avait été vérifié sur la spec précédente.
- [ ] Page comptabilité : non rejouée à la main (couverte par les tests d'intégration compta).
- [ ] Mobile (≤600 px) : non rejoué — dialog `fullScreen` + actions empilées par construction.

## 8. Out of scope

- Online payment links for notes (`paymentLinksModel` unchanged).
- Custom (free-text) lines **created from** the note dialog — they stay a fiche edit; an existing
  pending custom line is checkable like any other.
- Automatic refunds (cancel-the-note + remove-the-sale is the manual path).
- Per-line settlement of departure-SAS lines (global flag only, as today).
- « Accueil » (reception) access to notes.
- Guest-facing notification/receipt for a note.
- A printable/PDF note.

## 9. Open questions — resolved 2026-08-06

- **Q1 — settlement gesture.** Initially answered « per-line Encaisser button »; **superseded the
  same day** by Adrien's design feedback: per-line buttons clutter the fiche. → **The note dialog**
  (compose a group, one global payment choice) + a dedicated « Encaissements en séjour » block with
  running total + history.
- **Q2 — accounting granularity.** Initially « one journal entry per line »; with the note design
  the real-world collection **is the note** → **one entry per settled note** at its `paidDate`
  (same spirit: one entry per actual collection, no artificial day-grouping).
- **Q3 — note dialog content.** → **Pending lines + catalogue** (not catalogue-only, not
  pending-only): covers both « the guest pays what he just took » and « the guest drops by to pay
  yesterday's extras ».

> _Amended 2026-12-04 (arrival SAS rework):_ A mid-stay note can also be settled by the guest's card link « Régler ma note » (rules 30-35 of `specs/sas/arrival-sas-rework.md`): the register holds a note with `method: 'card'`, `source: 'guestNote'`, the date of payment; the fiche reads it « Payée en ligne ». A sale made after such a payment opens a new amount due (rule 12 above).
