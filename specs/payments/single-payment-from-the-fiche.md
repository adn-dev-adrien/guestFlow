# Record the single arrival payment from the fiche

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/single-payment-from-the-fiche` |
| **Created** | 2026-08-31 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

> **Reviewed 2026-11-26 (rule-by-rule money audit).** Rule 10 annotated with the refusals and the adjustment clean-up the undo gained since.

---

## 1. Context

[single-payment-at-check-in.md](single-payment-at-check-in.md) (v2.9.0) lets the operator collect the
stay and the arrival complement **in one gesture** — but only from **inside the arrival SAS**, at the
moment of the check-in.

Real life does not always cooperate. A guest paid everything at the door, and the operator recorded
nothing at the time — or recorded the check-in without settling. The stay and the complement then sit
unpaid on the fiche, and the only way to get the single payment is to **re-open the SAS**.

Re-opening is designed to be safe and it very nearly is: measured on a real closed check-in
(2026-08-31), the breakfast composition, the options sold during the SAS, their quantities, their
served covers, the caution and the handover note all come back and are re-written identically. But it
is **not free**: the « préparé » flag on the planning cards is lost, because the wizard sends its
moments back as `{date, time}` and drops the flag on the way. Walking a whole wizard again — eleven
pages, several questions whose wrong answer *removes* a sale — to record one payment is also a poor
trade.

The fiche already carries every per-bucket control (« Marquer solde payé », « Marquer complément
payé », « Caisse interne »). What it cannot do is say **« these were one payment »**.

## 2. Goal

From the reservation fiche, in one click, record that the stay and the arrival complement were
collected **as a single payment** — with the same effects as the SAS's unified settlement (same
buckets, same date, same accounting, the same group read by the fiche and the Comptabilité) and
**without touching anything the check-in recorded**.

## 3. Functional rules

### 3.1 When the control is offered

1. **Above the payment buckets**, in the same place the « Encaissé à l'arrivée » line already renders
   ([single-payment-at-check-in.md](single-payment-at-check-in.md) rule 16) — that block becomes the
   control when there is no group yet, and the summary once there is one.
2. **Shown only when at least TWO buckets are collectible**: an acompte that is applicable, > 0 and
   unpaid; a solde likewise; an arrival complement > 0 and unpaid; and the **end-of-stay complement**
   (rule 2bis). Fewer than two → nothing is shown, because a group of one is not a group — the
   existing per-bucket buttons already cover it.
2bis. **The end-of-stay complement is groupable** (added 2026-08-31, from production). It is scheduled
   for the door on departure, so the first version excluded it — and that made the control silently
   absent in exactly the case it was written for. A platform booking has its acompte disabled (single
   transfer) and often nothing sold at check-in: the stay is then the ONLY arrival bucket, while the
   money the guest actually handed over also covered 50 € parked in the end-of-stay complement.
   The group records **what happened, not what was planned**: if the guest paid it on arrival, it
   belongs to that collection, and its accounting entry books at that date like every other.
   It carries the name of its accounting entry (`endOfStayComplement`), so the journal stamps it with
   no mapping. The **mid-stay notes stay out**: each one is its own collection, at its own date.
   > **Reading of 2026-11-06 (D20, Adrien).** Only once the guest has left: before the check-out
   > (reservation-payment-ledger rule 68) the end of stay is no bucket of the single payment, in the offer
   > (`arrivalPayment.collectible`) and in the write alike; when it is all that is left, « Encaisser » answers 409
   > `END_OF_STAY_BEFORE_CHECKOUT`. A group stored before D20 that names it is not rewritten. Test:
   > `end-of-stay-after-checkout`, `arrival-payment-from-fiche`.
3. It announces what it will collect: « Encaisser en une fois : 852,82 € » and, underneath, the
   buckets it covers with their amounts (« solde 720,82 € · complément 132,00 € »).
3bis. **The collection date is the operator's**, not the clock's (2026-08-31). A guest who paid at the
   door yesterday is recorded at yesterday's date, and the field sits right there in the block,
   pre-filled with today — the same date the per-bucket « Payé le » fields already carry, set on every
   bucket at once and on the group.
   That date **decides the accounting month**: entries are exported in the month of their paid date,
   and the group's own date is what folds them into one card. Two guards follow:
   - a date **in the future is refused** (« Un encaissement ne peut pas être daté dans le futur ») —
     the money has not been received, and the entry would book into a month nobody is looking at yet;
   - a date **before the booking existed** is refused, for the same reason in the other direction.
   Any other past date is accepted: recording late is exactly the case this feature exists for.
      *Reading of 2026-11-02 — the date window.* The collection date is also refused before today − 5 years
      (« Date trop ancienne : 5 ans au plus. », `specs/tech/reservations-backend-mvc.md` rule 13, second reading).
4. **Never shown to a reception-only user** ([reception-role-checkin-only.md](../sas/reception-role-checkin-only.md)):
   the fiche is finance-stripped for that role, and the amounts are not in its payload.

### 3.2 What it does

5. **Two actions, the same grammar as everywhere else**: **« CB / Chèque »** (ordinary accounting) and
   **« Caisse interne »** (off the books — accounting, export and turnover, exactly as a cash
   complement, [cash-complement-and-endofstay-finance.md](../sas/cash-complement-and-endofstay-finance.md)).
6. One click settles **every collectible bucket at once**, with **the chosen date** (rule 3bis) on
   each, then records the group at that same date. A bucket that is already paid is left strictly
   alone and is not named by the group.
7. **The per-bucket contribution snapshot runs on every stay bucket it flips**, exactly as
   `PATCH /reservations/:id/payment` does today (`captureContribsOnFlip`). It stays **best effort**
   for the same reason as at check-in ([single-payment-at-check-in.md](single-payment-at-check-in.md)
   §3.2, and rule 13 of the spec before it): on a booking whose stored solde is the platform's own
   figure the capture legitimately fails, and losing the whole payment over an attribution the
   operator cannot fix would be worse than storing it with NULL contribs.
8. **Nothing else is touched.** No SAS page runs, no option is re-resolved, no `cardOccurrences` is
   re-written — so the planning « préparé » flags, the breakfast composition and the sold prestations
   are untouched by construction. That is the whole point of the control.
9. **History**: the fiche's « Historique des modifications » records « Paiement unique encaissé à
   l'arrivée » with the amount, the means and the buckets covered.
   *Reading of 2026-11-10 (audit R44-RES-L2):* written for the operator, the French way: « 281,98 € — CB / Chèque le
   01/09/2026 — solde, complément de fin de séjour » (`utils/arrivalPaymentHistoryText`: the history's money format,
   DD/MM/YYYY, the buckets « acompte », « solde », « complément d'arrivée », « complément de fin de séjour »), with no
   « vide → » before it. The same holds for its undo (« 281,98 € (solde, …) → annulé »), the group's dissolution trace,
   the adjusted total (« 300 € → 281,50 € (réduction 18,50 €) ») and the sas's folded line (sas 1.9.3). A line stored
   before is read back the same way, the stored row untouched; the cancel entry's « Acompte conservé », « Solde
   abandonné » and « Somme conservée » read as amounts. Two refusals that printed a dot decimal now write a comma (the
   mid-stay note's « reste à percevoir », the refund's stay cap). *Why:* the fiche read « 281.98 € — CB / Chèque le
   2026-09-01 — balance, endOfStayComplement » beside rows reading « 281,98 € » and « 30/08/2026 ». Test:
   `tests/history-texts-french.unit.test.js`, `arrival-payment-history-line`, `arrival-payment-dissolution-is-traced`,
   sas `sas-history-folds-the-single-payment`, `mid-stay-note-refusal-french-amount` (both note refusals, verification
   R44 L4).
   *Reading of 2026-11-10 (audit R45-PL-L1):* « a line stored before » includes the sas's folded line stored before
   sas 1.9.3 (and by the core SAS of v3.21.0), kept as rendered text (`fromText` « — », `toText` « 144.95 € — CB /
   Chèque le 2026-09-01 — solde, complément »): `reservationAudit` reads every `arrivalPayment` /
   `arrivalPaymentAdjustment` text through the same French reading, the bare « complément » named « complément
   d'arrivée ». It is idempotent: a line already French reads the same. Test:
   `tests/history-legacy-sas-single-payment.unit.test.js`.

### 3.3 Undoing it

10. When a group exists, the block shows the payment (rule 16 of the previous spec) plus **« Annuler
    ce paiement »**. It un-settles **exactly the buckets the group named** — `*Paid`, `*PaidDate`,
    `*PaidCash` cleared, `clearContribsOnUnflip` called — and dissolves the group. A bucket paid
    outside the group is never touched.
    *(Amended — the undo is refused when a refund already rests on a bucket of the group
    ([reservation-refunds.md](reservation-refunds.md) rule 52) or when the split payment was matched at the bank
    ([mixed-method-payments.md](mixed-method-payments.md) rule 43), and it also clears the group's réduction /
    pourboire ([arrival-payment-detail-and-adjustment.md](../sas/arrival-payment-detail-and-adjustment.md)).)*
11. Un-ticking a single bucket by its own button keeps its existing behaviour and **dissolves the
    group** as well (already true since v2.9.0: the group dies with any bucket it names). The fiche
    then stops announcing a payment that is no longer true.
11bis. **Enregistrer la fiche ne touche à aucun drapeau de paiement** (ajouté le 2026-08-31, depuis la
    production). `depositPaid`, `balancePaid` et `complementPaid` ne sont pas des champs du
    formulaire : « Marquer … payé », le SAS et « Encaisser en une fois » les écrivent chacun par son
    propre point d'entrée, et le formulaire ne fait que les refléter. Ce que le navigateur renvoie à
    l'enregistrement est donc, au mieux, identique — au pire **périmé**, quand la fiche a été chargée
    avant que l'argent ne soit enregistré. **L'état stocké gagne, toujours** : le serveur repart de la
    ligne en base et ignore les trois drapeaux reçus, y compris pour le devis qu'il calcule, afin que
    les branches « échéance gelée » du moteur et la ligne qu'il s'apprête à écrire ne puissent pas
    diverger. La seule exception est `depositDisabled`, qui EST un champ du formulaire et continue de
    remettre l'acompte à zéro ([disable-deposit-per-reservation.md](disable-deposit-per-reservation.md)).
    **Étendu le 2026-10-19 aux quatre colonnes de la caution** (`cautionReceived`,
    `cautionReceivedDate`, `cautionReturned`, `cautionReturnedDate`) par
    [reservation-payment-ledger.md](reservation-payment-ledger.md) règle 13 : l'enregistrement les
    relit en base, la liste blanche de la fiche passée ne les contient plus, et seul le PATCH de
    paiement — avec ses contrôles d'ordre et de date — les modifie.

    **Mesuré en production sur la réservation 22281 le 2026-08-31.** L'opérateur ouvrait la fiche,
    cliquait « Encaisser en une fois » — le solde et le complément de fin de séjour étaient encaissés
    et le groupe écrit — puis « Enregistrer ». Le formulaire, chargé *avant* l'encaissement, portait
    encore « solde payé = non » ; l'enregistrement le renvoyait, le serveur y lisait un dé-paiement, et
    `releaseStayBucket` dissolvait le paiement unique. À chaque fois, et sans rien dans l'historique
    pour le dire. La comptabilité affichait alors deux écritures au lieu d'une carte.

    Côté client, deux conséquences indissociables, **trouvées au test de bout en bout** et sans
    lesquelles la garde serveur serait une régression :
    - `reloadReservationFinance` rafraîchit aussi les deux échéances du séjour, sinon le formulaire
      continue d'afficher « non payé » juste après le clic ;
    - **« Marquer acompte / solde payé » écrit désormais tout de suite** (`PATCH`), comme le
      complément le fait déjà, au lieu de n'écrire qu'à l'enregistrement sur une réservation
      verrouillée. Sans ce changement, le serveur ignorant les drapeaux, **dé-cocher une échéance
      n'aurait plus rien fait du tout** : le bouton basculait l'affichage et l'enregistrement
      rétablissait l'état stocké. Le geste reste donc possible — il passe simplement par le chemin qui
      encaisse, comme tous les autres mouvements d'argent de la fiche. La caution garde son
      fonctionnement (elle n'est pas concernée par la garde).

### 3.4 What this is not

12. It does **not** replace the per-bucket buttons: an operator who really collected the solde on
    Tuesday and the complement on Thursday keeps recording two payments, which is the truth.
13. It does **not** re-price anything. The amounts are the stored bucket amounts; no quote is replayed
    beyond the contribution capture of rule 7.
14. It does **not** reach the mid-stay notes: each is its own collection, at its own date. The
    end-of-stay complement, excluded here at first, **is** groupable — see rule 2bis, corrected from
    production on 2026-08-31.

**Edge cases:**
- Only the complement is due (the ordinary prepaid stay) → no control; « Marquer complément payé »
  already does the job.
- A platform stay with the acompte disabled, no arrival complement and an end-of-stay complement → two
  buckets, so the control appears (rule 2bis). Before that rule it did not, and nothing on screen said
  why — the silence is what made the case hard to diagnose.
- Complement already paid, stay still due → no control (one bucket left).
- A reservation with a group whose complement is later adjusted → the group keeps the amount actually
  collected; the difference is an ordinary unpaid complement, as at check-in.
- Devis (`kind = 'devis'`) → no payment buckets at all, no control.
- Cancelled reservation → the fiche is read-only for money; no control.

---

## 4. Architecture

> **Fat backend.** Which buckets are collectible, what the total is, what gets written and the group
> itself are all resolved server-side. The fiche renders the payload and posts an intent.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/arrivalPaymentGroup.js` | T | New pure `collectibleArrivalBuckets(row)` → `[{ bucket, amount }]`: the buckets that are applicable, > 0 and unpaid. Shared by the payload and the write, so the fiche can never be offered something the server would refuse. |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | `getById` exposes `arrivalPayment.collectible` (`{ total, buckets[] }`, absent for reception). New `settleArrivalPayment` handler: settle every collectible bucket + capture contribs + write the group, or undo the group. Reuses `resolveStayPayment` / `resolveComplementPayment` and `captureContribsOnFlip` rather than re-implementing the rules. |
| `server/src/domains/reservations/routes/` | `server/src/domains/reservations/routes/reservations.js` | T | `POST /:id/arrival-payment` (`{ mode: 'card' \| 'cash' \| 'undo' }`). |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | `settleArrivalBuckets(reservationId, { mode, date })` — one transaction, mirroring what `commitArrivalSas` does for the same buckets, and `releaseArrivalPaymentGroup` for the undo. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/arrivalPaymentDate.js` | C | Pure validation of the collection date (rule 3bis): format, not in the future, not before the booking. Returns the reason, so the API and the field say the same thing. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/receptionView.js` | T | Strip `arrivalPayment.collectible`; the route refuses the write for that role. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/reservationAudit.js` | T | The history line of rule 9. |
| `server/src/database.js` | — | — | **No migration**: `arrivalPaymentGroup` and `complementPaidAtArrival` shipped in v2.9.0. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/components/` | `client/src/components/reservation/FinanceSection.jsx` | T | The block above the buckets becomes: the « Encaisser en une fois » control when `arrivalPayment.collectible` has ≥ 2 buckets, the « Encaissé à l'arrivée » summary + « Annuler ce paiement » when a group exists. |
| `services/` | `client/src/services/reservationsApi.js` | T | `settleArrivalPayment(id, mode)`. |
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | Carries `arrivalPayment` (already done in v2.9.0) and reloads the finance block after the call, like the other money actions. |

### 4.3 API contract

- `GET /api/reservations/:id` — `arrivalPayment` gains `collectible: { total, buckets: [{ bucket, label, amount }] }`. Absent (or empty) when fewer than two buckets are collectible, and for a reception-only user.
- `POST /api/reservations/:id/arrival-payment` — body `{ mode: 'card' | 'cash' | 'undo', date: 'YYYY-MM-DD' }`. `date` is required for `card`/`cash`, ignored for `undo`, and **validated server-side** (rule 3bis) — the client proposes it, it is never trusted. Returns the refreshed `arrivalPayment` + the bucket flags, so the fiche re-renders without a second round-trip. `403` for reception, `409` when the state moved under the operator, `400` with the reason when the date is refused.

## 5. Data model

**No change.** `arrivalPaymentGroup` and `complementPaidAtArrival` were added in v2.9.0 and carry
everything this feature needs.

## 6. UI / UX

- **No group yet, ≥ 2 buckets collectible** — a bordered block above « Acompte » / « Solde »:
  « Encaisser en une fois : 852,82 € », the covered buckets in a caption, an **« Encaissé le » date
  field** pre-filled with today, then two buttons **« CB / Chèque »** and **« Caisse interne »**.
  A refused date shows its reason under the field and leaves both buttons disabled — the operator
  never discovers the problem after the write.
- **Group present** — the v2.9.0 summary line, plus a discreet **« Annuler ce paiement »**.
- **Caisse interne** adds the usual « hors comptabilité » caption, so the consequence is never hidden
  behind a word.
- **Responsive**: the two buttons stack on `xs` and stay ≥ 44 px; the block never widens the fiche.

## 7. Test plan

### Server unit tests — 26 new, suite at 3763
- `collectibleArrivalBuckets`: applicable/unpaid only; a disabled acompte excluded; a 0 € complement
  excluded; already-paid buckets excluded.
- `settleArrivalBuckets`: card → every collectible bucket paid **at the chosen date**, not cash, group
  written at that same date with the right total and buckets; cash → all cash-flagged and off the
  books; a single collectible bucket → settled but **no group**; `undo` → exactly the group's buckets
  reverted, group cleared, a bucket paid outside it untouched.
- `arrivalPaymentDate`: a future date and a pre-booking date are refused with their reason, and
  **nothing is written** when they are — the check runs before the transaction opens.
- A backdated payment lands in the accounting month of ITS date, not of the write: two buckets settled
  at 2026-08-30 export in August even when recorded in September, carrying the same group.
- The contribution capture runs on the stay flips, and a capture that throws does not lose the payment.
- **Nothing else moves**: options, `cardOccurrences` (« préparé » flags included), breakfast counts and
  `complementAmount` are byte-identical before and after — the regression this feature exists to avoid.
- Reception: the write is refused, the payload carries no amount.

### Server unit tests — rule 11bis (`tests/fiche-save-keeps-the-payment.unit.test.js`, 6)
- A stale « non payé » in the save no longer un-pays the solde, the complément or the acompte, and
  their dates are the stored ones.
- The mirror case: a save claiming « payé » on a bucket the server knows is unpaid books nothing.
- `depositDisabled` still force-zeroes the acompte — the one flag the save owns.
- The quote is priced on the stored flags, so the engine and the row about to be written agree.
- Pinned by running the file against the pre-fix controller: 5 of the 6 fail there.

### Client tests (vitest) — 7 new, suite at 1175
- The control appears only with ≥ 2 collectible buckets, and never once a group exists.
- « CB / Chèque » posts `mode: 'card'` with the date shown in the field; « Caisse interne » posts
  `mode: 'cash'`. Changing the date changes what is posted.
- A future date disables both buttons and shows its reason.
- With a group, the summary and « Annuler ce paiement » render; the control does not.

### Full suites (2026-08-31)
- [x] `cd server && npm test` — 3757 tests.
- [x] `cd client && npx vitest run` — 1175 tests.
- [x] `cd client && npm run build`.
- [x] `npm run test:e2e`.

### Manual UI verification
- On a copy of production: a reservation with an unpaid stay and an unpaid complement → « Encaisser en
  une fois », **backdated to the day the guest actually paid** → one line on the fiche, **one card in
  the Comptabilité of THAT month**, and the planning « préparé » flags of that stay verified untouched.
- The same in caisse interne, then « Annuler ce paiement ».
- Mobile (`xs`) at 420 px.
- [x] **Done 2026-08-31, rule 2bis** on a copy of production, rebuilt to Testy's exact shape (platform
      booking, acompte disabled, no arrival complement, 50 € in the end-of-stay complement): the control
      now appears, announces **1 983,52 €**, and settles both at 2026-08-17. The fiche reads « solde
      1 933,52 € · complément de fin de séjour 50,00 € », and August's Comptabilité carries the two
      entries — `balance` and `endOfStayComplement` — under the group `11:2026-08-17`.
- [x] **Done 2026-08-31** on a copy of production (réservation 11, solde 1 933,52 € + complément
      21,00 € dus): the control announced « Encaisser en une fois : 1 954,52 € », was **backdated to
      2026-08-17**, and settled both. The fiche then reads « Encaissé à l'arrivée : paiement unique de
      1 954,52 € le 17/08/2026 — CB / Chèque », the Comptabilité of **August** carries the two entries
      under the group `11:2026-08-17`, and a byte-level diff of the reservation's options, their
      `cardOccurrences` and the breakfast counts shows **no change at all**. « Annuler ce paiement »
      put it back. Checked at 1280 px and 420 px (buttons stacked, full width).

## 8. Out of scope

- Grouping buckets **already paid** on separate days after the fact.
- The mid-stay notes (the end-of-stay complement is in scope since rule 2bis).
- Fixing the SAS's lost « préparé » flag — a separate bug, worth its own fix, and this feature removes
  the main reason to hit it.

## 9. Open questions

- **Q1 — should « Annuler ce paiement » also exist for a group made by the SAS?** As written, yes: the
  group is the same object whoever made it. Worth confirming that undoing a check-in's payment from
  the fiche is wanted, rather than only from the SAS.

## Amendment 2026-11-12 (manual trial of 4.0.0) — never a stale total

« Encaisser en une fois » adds up the STORED buckets (the server's `arrivalPayment.collectible`). While the fiche holds an
unsaved change (a guest added, whose nights change the complement the ledger rows show live), the block would announce a
total the ledger no longer says (shadow: 847,80 € above a complement row reading 333,80 €). It is therefore withdrawn while
the fiche is not pristine and comes back once saved or cancelled. Test: `FinanceSection.single-payment-draft.test.jsx`.
Not reproduced on the copy: the reported mix of a stale complement tile with a fresh « Encaisser » prefill (see the PR).
