# Baby cot — booked by the guest in the app, never set by a platform intake

| Field | Value |
|---|---|
| **Status** | Approved |
| **Branch** | `feature/guest-app-baby-bed-offer` |
| **Created** | 2026-12-22 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

The three platform intakes (Airbnb mail, Gîtes de France mail, Booking extranet page) fill a fiche's party
and put **one cot per baby** (`babyBeds = babies`, `server/src/plugins/airbnb-intake/intakeService.js`,
`server/src/plugins/gites-de-france-intake/intakeService.js`, `server/src/plugins/booking-intake/intakeService.js`).
A cot is a paid option (« Lit bébé » supplement, `specs/options/baby-bed-supplement.md`, free on Booking by its
rule 20) and a limited stock (`specs/options/baby-bed-count-independent.md`): a family travelling with a baby
does not always want one (own travel cot, baby sleeping with the parents). The intake therefore sells and
holds a cot nobody asked for.

Measured on production on 2026-12-22: two stays to come carry a cot put by the Airbnb mail intake
(HMN2HQHJAQ, Granja 26 → 30 Dec., 2 cots; HMHPBMXBBW, Granja 2 → 4 Jul. 2027, 1 cot). They are listed to the
owner, nothing is changed automatically (owner decision, 2026-12-22).

## 2. Goal

A platform intake never adds a cot. A guest whose party counts a baby, and who has fewer cots than babies,
sees in « Mon séjour » until the arrival day an offer to book a cot, and books it in one gesture when one is
free for the dates.

## 3. Functional rules

### 3.1 Intakes

1. The Airbnb, Gîtes de France and Booking intakes write **no** `babyBeds`: the field leaves their patch.
   A new fiche keeps its default (no cot); a fiche re-applied keeps the cots already on it (a cot booked by the
   guest or by the operator is never removed by an intake). Babies are still written (`babies`).
   Amends `specs/platforms/airbnb-mail-intake.md` rule 12, `specs/platforms/gites-de-france-mail-intake.md`
   rule 10 and the Booking intake's apply rules.

### 3.2 The offer on the home

2. **When.** A stay session (not « Mon bain », not a visitor) shows the offer when all hold:
   - the stay's `babies` > its `babyBeds`;
   - the property sells cots (its catalogue holds the « Lit bébé » auto option, enabled) — the supplement may be 0 €;
   - at least one cot is free on the stay's nights (the core's `getBabyBedAvailability`, the same judge as the fiche);
   - the stay clock has not passed the arrival day (until 23:59 Europe/Paris on the arrival day included).
   Otherwise no offer, no trace (no greyed card).
3. **What it says.** One card under the stay card: eyebrow « POUR BÉBÉ », the sentence « Un lit bébé peut être
   installé pour votre arrivée. » and the unit price as the fiche bills it: « 5,00 € le lit pour le séjour »,
   « Offert » on a stay that bills none (Booking, 0 € supplement). English: « A baby cot can be set up for
   your arrival. », « €5.00 per cot for the stay », « Free ».
4. **How many.** The guest chooses the number of cots with a stepper, from 1 to the **cots free for the stay's
   nights** (the core's `getBabyBedAvailability`, as on the fiche, `specs/options/baby-bed-count-independent.md`):
   the count is not capped by the number of babies (owner decision, 2026-12-22). The stepper is shown only when
   that ceiling exceeds 1. The button carries the server total for the chosen count: « RÉSERVER · 10,00 € » /
   « RÉSERVER · OFFERT ».
5. **Booking.** `POST` re-checks every rule 2 condition and the free cots **at write time**, then adds the
   count to the fiche's `babyBeds` through the fiche's ordinary save path (reprice, held-stock check, « Lit
   bébé » line exactly as when the operator enters it). History line « Lit bébé réservé dans l'application
   séjour » (from → to). No push, no mail to the staff (owner decision, 2026-12-22): the fiche, the planning
   and the linen read the count as they do today.
6. **After.** The card gives way to a confirmation stating the amount once (owner decision, 2026-12-22):
   « Lit bébé réservé · 5,00 € ajoutés à votre note » / « 2 lits bébé réservés · 10,00 € ajoutés à votre note »,
   « Lit bébé réservé · offert » when free; English « Baby cot booked · €5.00 added to your bill »; for the rest
   of the session's page; on the next load the offer is gone unless rule 2 still holds (e.g. 2 babies, 1 cot
   booked, still a free cot). The amount reaches the guest's note like any fiche line: the home's
   « complément » notice (`specs/sas/arrival-sas-rework.md` rules 12-13) says it when the stay owes it.
7. **Refusals**, said in place of the button, the card staying:
   - no cot left any more (taken meanwhile) → « Plus aucun lit bébé n'est disponible pour vos dates. », the
     offer closes;
   - fewer left than asked → « Il ne reste que 1 lit bébé pour vos dates. » (plural « 2 lits bébé »), the
     stepper's ceiling drops to it and nothing is written;
   - arrival day passed / babies already covered → the offer closes without a message.
8. **Demo mode** (`specs/guest-app/guest-app-demo-mode.md`): the offer shows when the fictitious stay meets
   rule 2; booking is simulated, nothing written.

**Edge cases:**
- Composed stay (several lodgings): the cot stock and the supplement are read on the composed fiche, as the
  fiche does; one offer per stay.
- Operator lowers `babies` after the offer was shown → the `POST` refuses (rule 7, closes silently).
- A stay booked with 0 babies → never an offer, even if cots are free.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin | `server/src/plugins/airbnb-intake/intakeService.js` | T | Drop `babyBeds` from the patch (rule 1) |
| plugin | `server/src/plugins/gites-de-france-intake/intakeService.js` | T | Same |
| plugin | `server/src/plugins/booking-intake/intakeService.js` | T | Same |
| plugin | `server/src/plugins/guest-app/babyBedOffer.js` (planned) | C | Pure: the offer of a stay (rule 2-4) from the stay, the cots free, the unit price, the clock and the language |
| plugin | `server/src/plugins/guest-app/controllers/babyBedController.js` (planned) | C | `POST` of rule 5: re-judge, write through the SDK, map the refusals of rule 7 |
| plugin | `server/src/plugins/guest-app/controllers/homeController.js` | T | `/me` carries `babyBedOffer` |
| plugin | `server/src/plugins/guest-app/routes/public.js` | T | `POST /public/v1/guest/baby-bed` behind the stay session |
| SDK | `server/src/plugins/sdk/coreServices.js` | T | `reservations.cotsFree(reservationId)` (read) and `reservations.addBabyBeds(reservationId, count, historyLabel)` through the fiche's save path (held-stock refusal returned, not thrown) |
| domain | `server/src/domains/reservations/models/reservationsAvailabilityModel.js` | T | Reused as is (`getBabyBedAvailability`, `heldStockRefusal`); touched only if the SDK needs a named read |

Plugins write core data through SDK services only: no SQL in the guest-app plugin. `versions.d/` fragments for
the SDK, `guest-app`, `airbnb-intake`, `gites-de-france-intake`, `booking-intake`. No new file outside the
`(planned)` ones; `docs/architecture/model.mjs` maps the two new files.

### 4.2 Client side (guest app, `server/src/plugins/guest-app/apps/guest/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| component | `BabyBedOfferCard.jsx` (planned) | C | Renders `babyBedOffer`: eyebrow, sentence, price, optional stepper (bounded by `max`), button with the server's total, refusal text in place, confirmation |
| page | the home page | T | Places the card under the stay card |

Renders only: the ceiling, the total and the wording come from the server.

### 4.3 API

| Method | Path | Auth | Body | Response |
|---|---|---|---|---|
| GET | `/public/v1/guest/me` | stay session | — | adds `babyBedOffer: { max, unitPrice, unitPriceLabel, free, text, totals: [{ count, label }] } \| null` |
| POST | `/public/v1/guest/baby-bed` | stay session | `{ count }` | 200 `{ booked: count, babyBeds, confirmation, babyBedOffer }` · 409 `{ code: 'COTS_UNAVAILABLE', left, message }` · 409 `{ code: 'OFFER_CLOSED' }` · 400 bad count |

## 5. Data model

No schema change. `reservations.babyBeds` is written by the guest; the history carries its origin.

## 6. UI / UX

Mock-up and decisions: `docs/specs/guest-app-baby-bed-offer.html`. Guest-app tokens (`specs/guest-app/guest-app.md` §6):
card on `card` with a `line` border, eyebrow `ocreInk`, primary button `action`, stepper 44 px targets. Mobile
first (the app is a phone app); on `md+` the card keeps the column's width.

## 7. Test plan

Server (`node --test`, one file per subject):
- `guest-app-baby-bed-offer.unit.test.js` — rule 2 each condition, rule 3 price / « Offert », rule 4 ceiling, English.
- `guest-app-baby-bed-book.unit.test.js` — rule 5 write + history + reprice on a real core; rule 7 refusals
  (stock taken meanwhile, fewer left, arrival passed, babies lowered); demo writes nothing.
- The three intake suites: the patch carries no `babyBeds`; a re-apply keeps existing cots.

Guest app (Vitest): `BabyBedOfferCard.render.test.jsx` — no stepper at 1, stepper bounded, refusal in place, confirmation.

Manual: on a phone, a stay with 2 babies and 2 free cots: book 1, see the offer stay at 1, book it, gone; the
fiche shows 2 cots and the supplement; a stay with no free cot shows nothing.

## 8. Out of scope

- Telling the staff (no push, no mail).
- Cancelling a cot from the app.
- Changing the two stays already set by an intake (listed to the owner).
- Asking the guest anything at the arrival SAS about cots.

## 9. Open questions

None open.

### Resolved (2026-12-22)

- Placement → under the stay card, before the tiles (rule 3).
- After booking → confirmation with the amount added to the bill (rule 6).
- Ceiling → the cots free for the dates only, not the number of babies (rule 4).
