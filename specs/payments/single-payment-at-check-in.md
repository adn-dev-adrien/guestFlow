# One payment at check-in — the stay and the complement settled in a single gesture

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-sas`: rules 1-5, 10-14, 18, 19 |
| **Branch** | `feature/single-payment-at-checkin` |
| **Created** | 2026-08-30 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

> **Reviewed 2026-11-26 (rule-by-rule money audit).** Rule 7 now states the stored group shape as the code writes it (`total`, four possible buckets).

---

## 1. Context

Since [collect-stay-payment-at-check-in.md](../sas/collect-stay-payment-at-check-in.md) (v2.8.0) the arrival
SAS can collect **two different things** at the door:

- the **stay** itself — acompte + solde still unpaid, the last-minute case;
- the **arrival complement** — what the guest owes on top: linen, cleaning, and the prestations sold
  during the check-in itself (breakfast, restauration —
  [sas-breakfast-and-catering-upsell.md](https://github.com/adn-dev-adrien/guestflow-plugin-sas/blob/main/specs/sas/sas-breakfast-and-catering-upsell.md)).

Rule 22 of that spec made them **settle separately, on purpose**: they are different accounting
objects, and one may be deferred to the check-out while the other is collected. The recap therefore
shows « Règlement du séjour » and « Règlement du complément », two button rows, and the commit writes
two independent settlements.

**Reality at the door contradicts that shape.** A last-minute guest arrives, takes a « repas des
trappeurs » during the check-in, and hands over **one card, once, for the whole thing**. GuestFlow
then records *two* collections: a `balance` and a `complement`. The operator sees two ticks on the
fiche and **two entries in the Comptabilité** (badge **S** and badge **C**) for a single 530 € line on
the bank statement — and has to remember, months later, that those two rows were one payment.

The separation is not wrong; it is just not always true. What is missing is the ability to say
« the guest paid everything, once ».

## 2. Goal

When the guest settles the stay and the arrival complement **in one gesture**, the operator records
**one payment**: one button in the SAS, one payment on the fiche, one encaissement in the
Comptabilité — while the accounting ventilation (revenue accounts, VAT rates, tourist tax,
commission) stays exactly as correct as it is today.

## 3. Functional rules

### 3.2 What is written

6. **The buckets are untouched in structure.** A unified settlement writes exactly what the two
   separate ones write today — `depositPaid` / `balancePaid` / `complementPaid`, their dates, their
   cash flags, the `*PaidAtArrival` markers — with **the same date and the same cash flag on every
   bucket it covers**. No amount moves between buckets, so the accounting ventilation is unchanged by
   construction.
7. **The group is recorded, not guessed.** A new nullable column
   `arrivalPaymentGroup` on `reservations` holds the JSON of the single payment:
   `{ "at": "2026-08-30", "cash": 0, "total": 530, "buckets": ["balance", "complement"] }`
   (`total`, the sum actually handed over, was added with rule 12; `buckets` may also name `deposit` and
   `endOfStayComplement`, `utils/arrivalPaymentGroup.js`, single-payment-from-the-fiche rule 2bis). It is written by the SAS
   commit when — and only when — the operator used the unified settlement.
   **Deriving the group instead (« same date + same cash flag ») is refused**: a complement genuinely
   collected by a second, separate card payment on the same day would be merged into the first, and
   the operator would have no way to tell the app it was wrong.
8. **The group is cleared** whenever any bucket it names stops being settled — re-opening the SAS and
   choosing « Plus tard », un-ticking « Solde payé » on the fiche, or a `PATCH /reservations/:id/payment`
   that flips a bucket back. Same ownership discipline as the `*PaidAtArrival` markers
   ([collect-stay-payment-at-check-in.md](../sas/collect-stay-payment-at-check-in.md) rule 15): the app never
   claims a single payment it no longer owns.
8bis. **La dissolution d'un paiement unique laisse une trace** (ajouté le 2026-08-31, depuis la
    production). La règle 8 fait mourir le groupe avec n'importe laquelle de ses échéances — mais elle
    le faisait **en silence** : aucune ligne d'historique, donc un opérateur voyait son encaissement
    disparaître sans le moindre moyen de savoir ce qui l'avait effacé. C'est ce silence qui a rendu les
    deux bugs du 2026-08-31 impossibles à diagnostiquer depuis l'application — il a fallu lire la base
    de production. La ligne dit **ce qui disparaît et pourquoi** : « Paiement unique à l'arrivée :
    184,95 € le 2026-08-30 (solde, complément de fin de séjour) → dissous — « solde » n'est plus
    encaissé ». Elle est écrite au point d'écriture unique (`releaseArrivalPaymentGroup`), donc par
    tous les chemins qui dissolvent, et par le SAS re-joué en « Plus tard ». Elle ne change aucun
    comportement : elle rend le comportement lisible.

9. **`complementPaidAtArrival`** — a new marker, mirroring the two stay ones, so a re-opened SAS knows
   the complement settlement is **its own** and may undo it. Today the complement has no such marker
   because it has always been the SAS's business; the group makes the ownership explicit.
### 3.3 The Comptabilité
15. A **caisse interne** group is excluded from the accounting exactly as its buckets already are —
    the group changes nothing about what is on or off the books.

### 3.4 The fiche

16. The reservation's finance section gains, above the buckets, a **« Encaissé à l'arrivée »** line
    when a group exists: « Paiement unique de 530,00 € le 30/08 — CB / Chèque », followed by what it
    covered (« solde 480,00 € · complément 50,00 € »). Caisse interne is spelled out when it applies.
    **Superseded on 2026-08-31** by
    [arrival-payment-detail-and-adjustment.md](../sas/arrival-payment-detail-and-adjustment.md) §3.1: the
    caption now lists the PRESTATIONS the payment covered rather than its buckets. The bucket caption
    survives as the fallback for a payment whose contribution snapshots were never captured (rule 8
    there), so nothing is lost when the detail cannot be built.
17. **The per-bucket controls stay exactly as they are.** They are still separate amounts with
    separate accounting; the group is a reading aid above them, not a replacement. Un-ticking one of
    them clears the group (rule 8) and the line disappears — the fiche never shows a payment that is
    no longer true.
## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | `updatePayment` and the full save clear `arrivalPaymentGroup` when they un-settle a bucket the group names (rule 8). |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | `commitArrivalSas`: settle the stay buckets and the complement in one pass when the mode is unified, write `arrivalPaymentGroup` + `complementPaidAtArrival`, revert them together on « Plus tard ». New `releaseArrivalPaymentGroup(reservationId, bucket)`. |
| `server/src/domains/reservations/models/` | `server/src/plugins/accounting-export/accountingModel.js` | T | `encaissementsByMonth` selects `arrivalPaymentGroup` (behind the usual column guard) and attaches `paymentGroup` to the entries the group names. **No change to which entries are emitted, nor to their content.** |
| `server/src/domains/reservations/utils/` | `server/src/plugins/accounting-export/accountingExport.js` | T | `entryToStructured` carries `paymentGroup` through. Found only in the browser: the page reads the **mapped** entry, which rebuilds the object from an explicit field list, so a field not listed there never reaches the UI. Covered by a test. |
| `server/src/domains/reservations/utils/` | `server/src/domains/pricing/utils/arrivalPaymentGroup.js` | C | Pure: parse / build / validate the group JSON, and answer « does this bucket belong to the group? ». Unit-testable, no DB. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/receptionView.js` | T | Drop the unified-mode fields from a reception commit, fail-closed. |
| `server/src/database.js` | `server/src/database.js` | T | Idempotent migration: `arrivalPaymentGroup` TEXT NULL, `complementPaidAtArrival` INTEGER NOT NULL DEFAULT 0. |
| `server/src/schema.sql` | `server/src/schema.sql` | T | The same two columns on the baseline table. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/components/` | `client/src/components/reservation/FinanceSection.jsx` | T | The « Encaissé à l'arrivée » line above the buckets (rule 16). |
| `client/src/pages/` | `client/src/plugins/accounting-export/AccountingPage.jsx` | T | Exported pure `groupEntries(entries)` folds the entries of one collection into one block; the journal renders a framed card per group — header « Encaissé le … — … € » + a « Paiement unique » chip — holding the per-bucket `JournalEntryCard`s untouched. A group left with a single entry falls back to a plain card. |
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | Carries the server-shaped `arrivalPayment` into the fiche form (and clears it on a blank form), like `midStaySettledNotes`. |
| `client/src/components/` | ~~`client/src/components/PaymentModeButtons`~~ _(existing)_ | — | Reused as-is — the unified block is the same control with a different label. |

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
