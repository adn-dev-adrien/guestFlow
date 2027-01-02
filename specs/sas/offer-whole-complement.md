# Offer the whole complement — gap lines, added guests and their tourist tax, from the SAS and the fiche

| Field | Value |
|---|---|
| **Status** | Implemented (amendment §3.5 2026-12-28; rules 1-14 2026-12-26) |
| **Branch** | `feature/offer-whole-complement` |
| **Created** | 2026-12-26 |
| **Author** | Adrien |
| **Related PR** | (link once opened) — amendment §3.5: `feature/offer-complement-gap-party` |

---

## 1. Context

The SAS recaps let the operator offer a line of the complement (geste commercial,
[sas-offer-complement-lines.md](https://github.com/adn-dev-adrien/guestflow-plugin-sas/blob/main/specs/sas/sas-offer-complement-lines.md)), but only a line that points at a stored row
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
   stays the way to give paid money back. The same holds in the fiche. At check-out a collected end-of-stay complement keeps its stored
   lines closed (no toggle, the offer on them ignored, their paid state kept); what the complement grew by after the payment — a line
   the run adds, or the stored « Ajouté après l'encaissement du complément d'arrivée » line, whose lowering is the existing
   `sas-collected-end-of-stay-growth` case — is the unpaid part and stays offerable.

### 3.2 Added people

5. **Offering the added people removes them from the reservation.** The accommodation gap — « Voyageur
   supplémentaire » when the tariff names it, « Hébergement · écart avec le solde réglé » otherwise (a tariff
   without a single per-night extra-guest price) — and the tax line of added people are **one gesture**:
   offering either toggles both (found in the browser check of 2026-12-26: the unnamed gap stayed billed in
   the recap while the total fell to 0 €). On commit / save, the party goes
   back to the party paid with the solde (`touristTaxSoldAdults` / `touristTaxSoldOccupants` and the age split
   of `touristTaxSoldParty`; for a platform stay `platformPaidAdults` / `platformPaidOccupants`). The engine
   re-quotes: the accommodation gap and the tax gap disappear because the people are gone, not because a flag
   hides them — the tourist-tax declaration counts the paid party.
6. **A tax that does not come from added people is never offerable** (rate change, percentage tax on a price
   rise): it is reversed to the commune. It keeps no toggle and a tooltip says « Taxe de séjour due : non
   offrable » (the server serves it as the line's `reason`, SAS recaps and fiche cards alike).
7. **What else the party drives follows** (bed count, breakfast and per-person options re-quoted by the
   engine as for any party change). When removing people would leave a per-person option sold for more people
   than the party, the save is refused with the existing party-change message — never silently.
   > **Sans test** — the existing party-change engine and refusal, reused unchanged.
8. **The platform « Voyageurs ajoutés » line** (platform-extra-guest-complement) follows rule 5 as well: offering
   it now removes the added guests instead of keeping them at 0 € with their tax due. A line already offered before this version
   (`extraGuestSurchargeOffered = 1`) reads as that removal on a re-open — the seeds of both SAS answer `guests:removed` instead of
   `extraGuests:0` — in the arrival and the departure recap, and the removal resets the flag (re-adding a person bills again).
   A stay whose sold party is unknown keeps the former 0 € behaviour.
8.bis **No confirmation dialog in the SAS**: once the added people are offered, a note under the line says
   « 1 adulte sera retiré de la réservation à la validation du SAS » (fiche: « … à l'enregistrement ») —
   the gesture stays undoable until the commit / save. In the fiche, the « Complément d'arrivée » row stays in
   the ledger at 0 € while one of its lines is offered (`reservationLedger.js`), so the note and the toggles
   do not vanish with the amount.
9. **History** records « Voyageurs ajoutés offerts : 1 adulte retiré de la réservation » with the date and
   the author; re-adding the person later is an ordinary party change (billed again). The offered gap keys that no longer name a
   line once the people are gone are dropped from the stored set; the history of a SAS commit names the offered gap lines
   (« Voyageur supplémentaire (offert) »). The minors restored are the ones the sold party's record names
   (`touristTaxSoldParty.teens` / `.children`, stamped with it), else the occupants less the adults, children leaving first.

### 3.3 Other gap lines — money

10. **An offered gap line lowers the complement by its amount on its own poste** (accommodation, option,
    resource), through the existing adjustment allocation (`complementAllocation.js`): the books see less
    revenue on that poste, never on the tax. No new bucket.
11. **The offer is stored by key** (`gap:accommodation`, `gap:opt:<id>`, `gap:res:<id>`, `gap:remainder`) so a
    re-opened SAS or the fiche shows the line « ✓ Offert », struck through, and un-offering bills it back.
    If the gap of an offered key changes later (price edited again), the line stays offered at its new gap.
12. **An offered gap and a typed « Montant ajusté » do not stack — the last gesture wins**: typing an amount clears the offered gap
    keys and the removal of the added people (the typed total is the answer); offering a line clears a typed amount. A save that
    carries a moved override and no key keeps the amount and clears the stored keys; a save or SAS commit that offers nothing and
    stores nothing writes nothing (a complement the engine routes elsewhere, rule 122, is untouched). Any edit of the party in the
    fiche form drops a pending « remove the added people » (the restored party never overwrites a later edit). The helper under
    « Montant ajusté » says which one holds (« Lignes offertes : taper un montant les efface. » / « Montant tapé : les lignes
    offertes sont effacées. »).

### 3.4 Fiche

13. The complement card of the fiche (arrival, merged check-out and end-of-stay) renders each line with the
    same toggle and the card total with « Tout offrir ». The end-of-stay lines written by the departure SAS
    (ménage, serviettes manquantes, extincteur, carried lines) become offerable there too, stored exactly as
    the SAS stores them (`offered: 1`, `amount: 0`, `originalAmount` = real total), through the save field `endOfStayOfferedLines`
    (the keys the SAS recap issues, `stored:<index>:<hash>`; absent = leave as is, a key naming no line is ignored, a collected
    end of stay refuses). The live quote prices the end of stay under the offered keys. The mid-stay lines, rebuilt by the engine at
    every save, carry no offer.
14. The arrival toggles (and « Tout offrir » when it holds arrival lines) follow the lock of the card's « Montant ajusté » field: where it is
    editable, they are; locked, they are disabled with its reason as tooltip. The end-of-stay toggles are not tied to that field.

### 3.5 Stays with no recorded paid party — the complement names the people (amended 2026-12-28)

Owner, 2026-12-28, on reservation 202611001 (direct, 9th adult added on 01/11, solde of 1 732,20 € paid on 03/11 for
8 adults, complement 60,40 € never collected): « fais un bouton pour que je puisse faire comme ce que tu viens de faire mais
via les boutons Tout offrir du SAS ou de la fiche résa ». Rules 5-9 could not act: a direct stay records no sold party
(`touristTaxSoldAdults` is stamped for platform stays only), and here a stamp would have held 9 adults anyway, the person
having been added *before* the solde was recorded. The complement itself knows who was not paid for: its gap lines count
them (« 1,20 € × 1 adulte × 2 nuits », « 1 × 25 € × 2 nuits »).

15. **When the stay records no sold party (`soldPartyOf` null), the people to remove are read from the complement's gap
    lines:** the added adults = the tax gap ÷ (unit amount × nights), when the tax mode is per person per night and the
    quotient is a whole number ≥ 1; the added occupants = the count of « Voyageur supplémentaire » (gap accommodation of a
    tariff with a single per-night extra-guest price, `extraGuest.count` of the gap, k × unit × nights), never fewer than the
    added adults. The restored party is the live party less those people — adults first, then children, then teens (rule 9's
    order). A recorded sold party (platform stays) keeps precedence: rules 5-9 unchanged.
    **Every money gap must be explained by those people, or nobody is named** (review of 2026-12-28): what the solde paid
    in tax is exactly the tax of the other adults; the accommodation gap is nothing (an adult within the included guests) or
    exactly the « Voyageur supplémentaire » count × unit × nights; the rate frozen at payment (`touristTaxFrozenUnitAmount`)
    is the current one. Added nights (6 adults from 2 to 3 nights: the tax gap is a whole « 2 adults ») and a rate change
    (3 × 1,00 € = 2 × 1,50 €) therefore name nobody.
16. **The tax line of those people becomes offerable and joins the « guests:removed » gesture** (rule 5): offering it, or
    « Tout offrir », removes the people, re-quotes, and the tax gap disappears because they are gone — the declaration counts
    the party left. When no whole number of adults explains the tax gap (percentage mode, rate change, partial gap), nothing
    changes: the tax keeps « Taxe de séjour due : non offrable » and the accommodation gap stays a money offer (rule 10).
17. **The per-person lines the removed people raised go down with them** (owner, 2026-12-28: « les baisser aussi »): an
    option or resource priced per person (one unit per removed person) or per person and night (one per removed person and
    night) whose gap units are covered by the removed people has its billed count lowered by those units, any other price
    type releasing nothing — the line returns to what the solde paid, no 0 € unit is left behind, and the party-change refusal of rule 7
    is not met. This holds on a started or past stay as long as the complement is unpaid: the removal is the operator's
    gesture, not a reduction of a sold extra, so `ARRIVAL_EXTRAS_FROZEN` does not refuse those units (any other reduction
    still does). Units beyond the removed people stay as gap lines, offerable as money (rule 10). On a locked fiche the
    removal opens `adults`, `teens` and `children` only, and only while the complement is unpaid and the server derived a
    removal: the counts written are the restored ones, never the body's.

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
| `utils/` | `server/src/domains/reservations/utils/addedGuestsOffer.js` | C | Pure: the paid party to restore (`soldPartyOf(row)`, `restoredPartyOf`), the removal text, and the flag of the lines that come from added people. §3.5: with no sold party, the people counted by the complement's gap basis (tax gap ÷ unit × nights, extra-guest count) and the per-person units they raised (`releasedExtraUnitsOf`, read by the frozen-extras judge and the locked-fiche allowlist of the save). |
| `utils/` | `server/src/domains/reservations/utils/endOfStayOffers.js` | C | Pure: the stored end-of-stay lines the fiche offers (keys of the SAS recap, the detail with the named lines offered, collected = closed). |
| `utils/` | `server/src/domains/reservations/utils/departureSasPlan.js` | T | `paidLinesOf`: what a collected end-of-stay complement already holds (rule 4). |
| `utils/` | `server/src/domains/reservations/utils/checkoutComplement.js` | T | The merged card serves the end-of-stay lines with key, `offerable`, `offered`, `originalAmount`, and a `reason` on a tax with no toggle. |
| `utils/` | `server/src/domains/pricing/utils/pricing/steps/touristTax.js` | T | The sold party's record carries its age split (`teens`, `children`) for rule 9. |
| `utils/` | `server/src/domains/reservations/utils/offeredGaps.js` | C | Pure: which gap lines are offerable by key, the amount of the offered keys and the derived `complementAmountOverride`. |
| `models/` | `server/src/domains/reservations/models/reservationsModelOfferedExtras.js` | T | `removeAddedGuests`, `storeOfferedGaps`, `applyOfferedGaps`: the gesture shared by both SAS commits and the fiche save. |
| `models/` | `server/src/domains/reservations/models/reservationsSasOffersModel.js` | T | The stored keys seed the offered set of both recaps on a re-open (the legacy platform line as the removal key); a collected end of stay keeps its lines' paid state. |
| `models/` | `server/src/domains/reservations/models/reservationsSasPlanModel.js` | T | Recap lines of both SAS: gap and recalled gap lines served with their key and `offerable`; « Tout offrir » state served. |
| `models/` | `server/src/domains/reservations/models/reservationsSasCommitModel.js` | T | Commit accepts `offeredGapKeys` and `removeAddedGuests`; restores the party, stores the keys, re-quotes. |
| `utils/` | `server/src/domains/reservations/utils/midStayExtrasWindow.js` | T | §3.5 rule 17: the frozen-extras judge lets the units of a removal through. |
| `controllers/` | `server/src/domains/reservations/controllers/reservationsUpdateController.js` | T | Save of the fiche accepts `complementOfferedGaps`, `removeAddedGuests` and `endOfStayOfferedLines`; `performUpdate({ silent })` for a save played inside a rolled-back SAS preview. |
| `controllers/` | `server/src/plugins/sas/controller.js` | T | Validates and forwards the new commit fields. |
| `controllers/` | `server/src/domains/reservations/controllers/reservationsQuoteController.js` | T | Live quote serves the complement lines with keys, `offerable`, `offered` and the party a removal would restore. |
| `utils/` | `server/src/plugins/sas/sasAudit.js` | T | History line of rule 9 and « (offert) » on gap lines (`offeredGaps`, read by `snapshotSas` of `server/src/plugins/sas/controller.js`). |
| db/ | `server/src/schema.sql` + `server/src/migrations/` | T/C | Column `complementOfferedGaps TEXT` (JSON array of keys), null by default; no data to migrate. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugins/sas/ | `client/src/plugins/sas/renderSasStepContent.jsx`, `client/src/plugins/sas/renderSasDepartureRecap.jsx` | T | Gap lines rendered through `OfferableLine` with the server's `offerable`; « Tout offrir » next to the total. |
| plugins/sas/ | `client/src/plugins/sas/arrivalDraft.js`, `client/src/plugins/sas/departureDraft.js` | T | Map the offered set onto `offeredGapKeys` / `removeAddedGuests`. |
| plugins/sas/ | `client/src/plugins/sas/offerGroup.js` | C | The offer keys of a recap line (the added people share one key), « Tout offrir » keys and the draft fields. |
| plugins/sas/ | `client/src/plugins/sas/OfferableLine.jsx` | T | `OfferAllButton`, the `reason` tooltip of a line with no toggle. |
| components/reservation/ | `client/src/components/reservation/FinanceSection.jsx` | T | `ComplementDetail` lines with `OfferButton`, « Tout offrir », the lock, the helper and the tax tooltip; form fields `complementOfferedGaps` / `removeAddedGuests` / `endOfStayOfferedLines` (wired through the `useFiche*` hooks of `client/src/pages/reservation/`, `client/src/utils/ficheQuoteBody.js`; `withPartyGesture` of `client/src/pages/reservation/reservationPageHelpers.js` drops the removal on a party edit). |

Components — consumed: `OfferableLine`, `OfferButton` (`client/src/components/fiche/SummaryRows.jsx`). Created: none.

### 4.3 API contract

| Method | Endpoint | Request body | Response | Notes |
|---|---|---|---|---|
| POST | SAS commit / preview (existing) | `+ offeredGapKeys: string[]`, `+ removeAddedGuests: boolean` | recap lines with `key`, `offerable`, `offered` | additive |
| PUT | `/api/reservations/:id` (existing) | `+ complementOfferedGaps`, `+ removeAddedGuests`, `+ endOfStayOfferedLines` | reservation | additive |
| POST | calculate-price (existing) | same fields | complement lines with `key`, `offerable`, `offered`, `reason`, `addedGuestsRemoval` | additive |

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
Result: 13 server tests (the 13th: the unnamed accommodation gap is part of the gesture). Review fixes, in their own files: `offer-whole-complement-review.unit.test.js` (12: last gesture
wins in both orders, keys pruned after a removal, insurance price kept on the re-quote, sold-party age split, no side effect of a
preview, platform line as removal in both SAS, history « (offert) », tax reason), `offer-whole-complement-review-routed.unit.test.js`
(2: a plain save and a departure SAS offering nothing keep the money routed elsewhere), `offer-whole-complement-review-paid.unit.test.js`
(1: collected end of stay closed), `offer-whole-complement-review-end-of-stay.unit.test.js` (3: the fiche offers the stored end-of-stay lines).
Client Vitest: `ReservationSasDialog.offer-whole-complement.test.jsx` (2), `ReservationSasDialog.offer-whole-complement-departure.test.jsx` (1),
`FinanceSection.offer-whole-complement.test.jsx` (6), `OfferableLine.reason.test.jsx` (2), `reservationPageHelpers.party-gesture.test.js` (3).
Amendment §3.5 (`offer-whole-complement-gap-party.unit.test.js`, 13 tests, review fixes included — added nights, rate change, percentage tax, per-night line, a paid complement opens nothing; the unrecorded-party fixtures of `offer-whole-complement*.unit.test.js` now zero the tax rate so no whole number of adults explains the gap): the 202611001 shape (direct, 9 adults + 2 children, solde paid for 8, gap 50 + 8 + 2,40) → « Tout offrir » leaves 8 adults, towel linen 10, tax 19,20 €, complement 0, through the fiche save and the arrival and departure SAS commits; a past stay (departure SAS done) accepts it; a tax gap of 1,5 adult stays not offerable; an extra-guest count above the tax adults removes a child; a recorded sold party wins over the gap. Former limit (lifted by §3.5): a stay whose paid party is unknown (hand-created `direct`, no sold party stored) offers « Voyageur supplémentaire » as
money only, the tax staying due; the sold party's age split exists for sales priced after this version (an older record falls back to
the occupants less the adults). Manual: SAS arrival and departure (deferred complement) on a
stay with one added adult, mobile check at 390 px.

## 8. Out of scope

Offering a collected complement (refund path); offering the tourist tax of people who stay on the reservation.

## 9. Open questions

None open.

**Resolved (owner, 2026-12-28):**
- Per-person lines the removed people raised: lowered with them, not kept at 0 € (rule 17).

**Resolved (owner, 2026-12-26):**
- Platform « Voyageurs ajoutés »: same rule, the guests are removed and their tax goes with them (rule 8).
- « Tout offrir » sits next to the total, in the SAS and the fiche (rule 3).
- No confirmation dialog: a note under the line (rule 8.bis).
- Offered line vs typed amount: the last gesture wins and clears the other (rule 12).
- Only the unpaid part is offerable (rule 4).
