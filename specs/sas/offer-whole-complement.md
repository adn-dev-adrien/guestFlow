# Offer the whole complement — gap lines, added guests and their tourist tax, from the SAS and the fiche

| Field | Value |
|---|---|
| **Status** | Implemented (2026-12-26) |
| **Branch** | `feature/offer-whole-complement` |
| **Created** | 2026-12-26 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

The SAS recaps let the operator offer a line of the complement (geste commercial,
[sas-offer-complement-lines.md](sas-offer-complement-lines.md)), but only a line that points at a stored row
(a catalogue option, a resource, a custom line, an end-of-stay line). Everything the engine **derives** is
read-only (rule 7 of that spec):

- the gap lines of an arrival complement that rose after the solde was paid
  ([arrival-complement-gap-lines.md](arrival-complement-gap-lines.md)): « Voyageur supplémentaire »,
  « Hébergement · écart avec le solde réglé », the added units of an option or a resource, « Complément de
  taxe de séjour », and the « Complément d'arrivée » remainder;
- the same lines once the complement is deferred « En fin de séjour » and recalled at check-out
  ([defer-arrival-complement-to-checkout.md](defer-arrival-complement-to-checkout.md)).

Owner, 2026-12-26: « dans le SAS il n'y a qu'un résumé de ce qui est payé et une ligne, on ne peut pas offrir
le complément. En plus, si dans le complément il y a une partie de taxe de séjour, il faut se débrouiller pour
enlever une personne de la résa afin de ne pas déclarer cette personne en taxe de séjour, sinon on va payer
une taxe qu'on n'a pas facturée au client. »

The fiche is no better: its complement card ([FinanceSection.jsx](../../client/src/components/reservation/FinanceSection.jsx),
`ComplementDetail`) lists the lines read-only; only the « Montant ajusté » field lowers the total, and it stops
at the tourist tax (floor of [adjustable-complement-amounts.md](adjustable-complement-amounts.md)).

## 2. Goal

From the arrival SAS, the departure SAS and the fiche, the operator can offer **any line** of a complement not
yet collected, or **the whole complement in one gesture**. Offering the people added after payment **removes
them from the reservation**, so their tourist tax is neither billed nor declared (owner's choice, 2026-12-26).

## 3. Functional rules

### 3.1 What can be offered

1. **Every line of an uncollected complement is offerable**, except a tourist tax that does not come from
   added people (rule 6). On top of the lines already offerable, this adds:
   - « Voyageur supplémentaire » (gap of the accommodation explained by added guests);
   - « Hébergement · écart avec le solde réglé » (gap of the accommodation not explained by guests);
   - the gap of an option or a resource (its units added after payment);
   - the « Complément d'arrivée » remainder;
   - « Complément de taxe de séjour » / « Taxe des voyageurs ajoutés » **when it comes from added people**.
2. **Same toggle, same reading** as the other lines: « Offrir » / « ✓ Offert », real amount struck through,
   0 € in the total. In the SAS the gesture is decided in memory and written at the commit; in the fiche it
   is a form change written at « Enregistrer ».
3. **« Tout offrir »** — one button next to the complement total (not in the « Règlement » block), in each SAS recap and in the fiche card,
   offers every offerable line at once (added people included). Pressed again (« ✓ Tout offert ») it bills
   everything back. When a tax that cannot be offered remains, the total shows it and the settlement stays.
4. **Only what is not paid yet is offerable** (owner, 2026-12-26: « dans le SAS, le offrir est seulement pour ce
   qui n'est pas encore payé »). A collected complement (arrival `complementPaid`, end-of-stay
   `endOfStayComplementPaid`) keeps no toggle and no « Tout offrir » (rule 12 of sas-offer-complement-lines);
   the « Déjà réglé » summary, the acompte, the solde, an installment already collected and a mid-stay note
   already settled are never offerable. At check-out, when the arrival complement is paid but the end-of-stay
   one is not, only the end-of-stay lines carry a toggle and « Tout offrir » acts on them alone. The server
   serves `offerable: false` on every paid line and the commit / save ignores an offer on one; the refund path
   stays the way to give paid money back. The same holds in the fiche.

### 3.2 Added people

5. **Offering the added people removes them from the reservation.** « Voyageur supplémentaire » and the tax
   line of added people are **one gesture**: offering either toggles both. On commit / save, the party goes
   back to the party paid with the solde (`touristTaxSoldAdults` / `touristTaxSoldOccupants` and the age split
   of `touristTaxSoldParty`; for a platform stay `platformPaidAdults` / `platformPaidOccupants`). The engine
   re-quotes: the accommodation gap and the tax gap disappear because the people are gone, not because a flag
   hides them — the tourist-tax declaration counts the paid party.
6. **A tax that does not come from added people is never offerable** (rate change, percentage tax on a price
   rise): it is reversed to the commune. It keeps no toggle and a tooltip says « Taxe de séjour due : non
   offrable ».
7. **What else the party drives follows** (bed count, breakfast and per-person options re-quoted by the
   engine as for any party change). When removing people would leave a per-person option sold for more people
   than the party, the save is refused with the existing party-change message — never silently.
   > **Sans test** — the existing party-change engine and refusal, reused unchanged.
8. **The platform « Voyageurs ajoutés » line** (platform-extra-guest-complement) follows rule 5 as well: offering
   it now removes the added guests instead of keeping them at 0 € with their tax due.
8.bis **No confirmation dialog in the SAS**: once the added people are offered, a note under the line says
   « 1 adulte sera retiré de la réservation à la validation du SAS » (fiche: « … à l'enregistrement ») —
   the gesture stays undoable until the commit / save.
9. **History** records « Voyageurs ajoutés offerts : 1 adulte retiré de la réservation » with the date and
   the author; re-adding the person later is an ordinary party change (billed again).

### 3.3 Other gap lines — money

10. **An offered gap line lowers the complement by its amount on its own poste** (accommodation, option,
    resource), through the existing adjustment allocation (`complementAllocation.js`): the books see less
    revenue on that poste, never on the tax. No new bucket.
11. **The offer is stored by key** (`gap:accommodation`, `gap:opt:<id>`, `gap:res:<id>`, `gap:remainder`) so a
    re-opened SAS or the fiche shows the line « ✓ Offert », struck through, and un-offering bills it back.
    If the gap of an offered key changes later (price edited again), the line stays offered at its new gap.
12. **An offered gap and a typed « Montant ajusté » do not stack — the last gesture wins**: typing an amount clears the offered gap
    keys (the typed total is the answer); offering a line clears a typed amount. The helper text says which
    one holds.

### 3.4 Fiche

13. The complement card of the fiche (arrival, merged check-out and end-of-stay) renders each line with the
    same toggle and the card total with « Tout offrir ». The end-of-stay lines written by the departure SAS
    (ménage, serviettes manquantes, extincteur, carried lines) become offerable there too, stored exactly as
    the SAS stores them (`offered: 1`, `amount: 0`, `originalAmount` = real total).
14. The toggles follow the lock of the card's « Montant ajusté » field: where it is editable, they are.
    > **Sans test** — the same lock flag already drives the typed field, covered by `FinanceSection.complement-adjust.test.jsx`.

**Edge cases:**
- Everything offered, no tax left → total 0 €, no « Règlement » block, the commit settles nothing.
- Added person offered, then « Non merci »/party edited back up in the same SAS run → the person is billed
  again (the last answer wins).
- Party already back to the paid party (person removed by hand) → no « Voyageur supplémentaire » line, nothing
  to offer.
- Stay with an installment plan: « Reste de l'échéancier » and « Taxe de séjour » of the plan rest are not
  complement gaps; unchanged, not offerable.

## 4. Architecture

> Fat backend: the client sends which keys are offered (and « remove added people »); the server re-quotes,
> resolves the party to restore and books the amounts.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `utils/` | `server/src/domains/catalogue/utils/complementGapLines.js` | T | Each gap line carries `offerable` and `addedGuests: true` when its gap is explained by added people; offered keys render `offered: 1`, `amount: 0`, `originalAmount`. |
| `utils/` | `server/src/domains/reservations/utils/complementAllocation.js` | T | Allocates the offered gap amounts to their poste (rule 10), tax untouched. |
| `utils/` | `server/src/domains/reservations/utils/addedGuestsOffer.js` | C | Pure: the paid party to restore (`soldPartyOf(row)`, `restoredPartyOf`), the removal text, and the flag of the lines that come from added people. |
| `utils/` | `server/src/domains/reservations/utils/offeredGaps.js` | C | Pure: which gap lines are offerable by key, the amount of the offered keys and the derived `complementAmountOverride`. |
| `models/` | `server/src/domains/reservations/models/reservationsModelOfferedExtras.js` | T | `removeAddedGuests`, `storeOfferedGaps`, `applyOfferedGaps`: the gesture shared by both SAS commits and the fiche save. |
| `models/` | `server/src/domains/reservations/models/reservationsSasOffersModel.js` | T | The stored keys seed the offered set of both recaps on a re-open. |
| `models/` | `server/src/domains/reservations/models/reservationsSasPlanModel.js` | T | Recap lines of both SAS: gap and recalled gap lines served with their key and `offerable`; « Tout offrir » state served. |
| `models/` | `server/src/domains/reservations/models/reservationsSasCommitModel.js` | T | Commit accepts `offeredGapKeys` and `removeAddedGuests`; restores the party, stores the keys, re-quotes. |
| `controllers/` | `server/src/domains/reservations/controllers/reservationsUpdateController.js` | T | Save of the fiche accepts `complementOfferedGaps` and `removeAddedGuests`. |
| `controllers/` | `server/src/plugins/sas/controller.js` | T | Validates and forwards the new commit fields. |
| `controllers/` | `server/src/domains/reservations/controllers/reservationsQuoteController.js` | T | Live quote serves the complement lines with keys, `offerable`, `offered` and the party a removal would restore. |
| `utils/` | `server/src/plugins/sas/sasAudit.js` | T | History line of rule 9 and « (offert) » on gap lines. |
| db/ | `server/src/schema.sql` + `server/src/migrations/` | T/C | Column `complementOfferedGaps TEXT` (JSON array of keys), null by default; no data to migrate. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugins/sas/ | `client/src/plugins/sas/renderSasStepContent.jsx`, `client/src/plugins/sas/renderSasDepartureRecap.jsx` | T | Gap lines rendered through `OfferableLine` with the server's `offerable`; « Tout offrir » next to the total. |
| plugins/sas/ | `client/src/plugins/sas/arrivalDraft.js`, `client/src/plugins/sas/departureDraft.js` | T | Map the offered set onto `offeredGapKeys` / `removeAddedGuests`. |
| plugins/sas/ | `client/src/plugins/sas/offerGroup.js` | C | The offer keys of a recap line (the added people share one key), « Tout offrir » keys and the draft fields. |
| plugins/sas/ | `client/src/plugins/sas/OfferableLine.jsx` | T | `OfferAllButton`. |
| components/reservation/ | `client/src/components/reservation/FinanceSection.jsx` | T | `ComplementDetail` lines with `OfferButton` and « Tout offrir »; form fields `complementOfferedGaps` / `removeAddedGuests` (wired through the `useFiche*` hooks of `client/src/pages/reservation/`, `client/src/utils/ficheQuoteBody.js`). |

Components — consumed: `OfferableLine`, `OfferButton` (`client/src/components/fiche/SummaryRows.jsx`). Created: none.

### 4.3 API contract

| Method | Endpoint | Request body | Response | Notes |
|---|---|---|---|---|
| POST | SAS commit / preview (existing) | `+ offeredGapKeys: string[]`, `+ removeAddedGuests: boolean` | recap lines with `key`, `offerable`, `offered` | additive |
| PUT | `/api/reservations/:id` (existing) | `+ complementOfferedGaps`, `+ removeAddedGuests`, offered end-of-stay lines | reservation | additive |
| POST | calculate-price (existing) | same fields | complement lines with `offerable`, `offered`, `addedGuestsRestore` | additive |

## 5. Data model

`reservations.complementOfferedGaps TEXT NULL` — JSON array of offered gap keys. Party removal writes the
existing `adults` / `teens` / `children` (no new column). CHANGELOG `Migration` note: new nullable column.

## 6. UI / UX

Interactive rendering: [docs/specs/offer-whole-complement.html](../../docs/specs/offer-whole-complement.html).
SAS recap: each line « libellé · détail … montant [Offrir] », « Tout offrir » on the total line. Mobile: the
toggle wraps under the label, 44 px targets (as `OfferableLine` today). Fiche card: same rows, « Tout offrir »
next to the card total, stacked under it on `xs`.

## 7. Test plan

Server unit tests (`server/src/tests/offer-whole-complement.unit.test.js`): offering « Voyageur
supplémentaire » restores the paid party and drops both gaps; tax gap not from added people stays and has no
toggle; offered option gap booked on its poste; « Tout offrir » → 0 € with no tax left; re-open restores the
keys; typed amount clears keys and vice versa; collected complement refuses; platform « Voyageurs ajoutés ».
Result: 12 server tests; client Vitest `ReservationSasDialog.offer-whole-complement.test.jsx` (2) and
`ReservationSasDialog.offer-whole-complement-departure.test.jsx` (1). Delivered limits: the fiche offers the arrival gap
lines and the added people only (not the stored end-of-stay lines, rule 13: no write path yet); a stay whose paid party
is unknown (hand-created `direct`, no sold party stored) offers « Voyageur supplémentaire » as money only, the tax staying
due. Manual: SAS arrival and departure (deferred complement) on a
stay with one added adult, mobile check at 390 px.

## 8. Out of scope

Offering a collected complement (refund path); offering the tourist tax of people who stay on the reservation.

## 9. Open questions

None open.

**Resolved (owner, 2026-12-26):**
- Platform « Voyageurs ajoutés »: same rule, the guests are removed and their tax goes with them (rule 8).
- « Tout offrir » sits next to the total, in the SAS and the fiche (rule 3).
- No confirmation dialog: a note under the line (rule 8.bis).
- Offered line vs typed amount: the last gesture wins and clears the other (rule 12).
- Only the unpaid part is offerable (rule 4).
