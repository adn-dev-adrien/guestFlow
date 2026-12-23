# Baby cot — booked by the guest in the app, never set by a platform intake

| Field | Value |
|---|---|
| **Status** | Implemented |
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
   - the stay has not started (the core's stay phase: the check-in hour reached, or the arrival validated on its day) — from then on the fiche is locked and no longer takes a cot,
     so the offer ends there (_amended at implementation, 2026-12-22: the first draft said « until 23:59 on the arrival day »_).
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
   count to the fiche's `babyBeds` through the fiche's save on the **sale path** (the stay restated at today's
   engine, the write carrying only the difference onto the stored figures — `extraSale` rule 30, so a stay whose
   stored prices differ from today's tariff keeps them and only the « Lit bébé » line is added; held-stock check
   as when the operator enters it). The unit price shown and the amount confirmed are that line's, the confirmation
   being built from what was written. History line « Lit bébé réservé dans l'application
   séjour » (from → to). No push, no mail to the staff (owner decision, 2026-12-22): the fiche, the planning
   and the linen read the count as they do today.
6. **After.** The card gives way to a confirmation stating the amount once (owner decision, 2026-12-22):
   « Lit bébé réservé · 5,00 € ajoutés à votre note » / « 2 lits bébé réservés · 10,00 € ajoutés à votre note »,
   « Lit bébé réservé · offert » when free; English « Baby cot booked · €5.00 added to your bill »; for the rest
   of the session's page; on the next load the offer is gone unless rule 2 still holds (e.g. 2 babies, 1 cot
   booked, still a free cot).
6bis. **Where the money goes** (owner decision, 2026-12-22): the cots booked in the app are **collected at arrival**, in
   the arrival complement, on every stay (platform or direct) — as « Ajouter au complément »
   (`specs/payments/complement-payment-request.md` rules 7-8) would route them. Never to the balance: on a platform stay
   nobody would ask the guest for it. The home's « complément » notice (`specs/sas/arrival-sas-rework.md` rules 12-13)
   and the arrival SAS then show the line « Lit bébé ». A Booking stay (cot free) adds nothing.
7. **Refusals**, said in place of the button, the card staying:
   - no cot left any more (taken meanwhile) → « Plus aucun lit bébé n'est disponible pour vos dates. », the
     offer closes;
   - fewer left than asked → « Il ne reste que 1 lit bébé pour vos dates. » (plural « 2 lits bébé »), the
     stepper's ceiling drops to it and nothing is written;
   - arrival day passed / babies already covered → the offer closes without a message.
8. **Demo mode** (`specs/guest-app/guest-app-demo-mode.md`): the fictitious stay counts no baby, so rule 2 never holds: no offer is shown and `POST` answers `OFFER_CLOSED`, nothing written
   (_amended at implementation, 2026-12-22: simulating a booking would have needed a baby on every demo stay_).

**Edge cases:**
- Composed stay (several lodgings): **no offer** (owner's representative, 2026-12-22) — the save re-derives the
  stay's cots from its composition lines, so a count sent by the app would be ignored; the facts answer 0 free
  cots, a `POST` is refused `OFFER_CLOSED`. For every stay, after the write the stored `babyBeds` is re-read: if it
  is not « before + count » the write is rolled back and refused `OFFER_CLOSED`, never reported as booked.
- Known limit: a stay that already holds cots whose line sits in the balance keeps that placement when the app adds
  more (one engine line per option).
- Load: `/me` reads the cheap facts first and runs the dry-run price only once the offer holds (babies > cots, not
  started, the lodging sells cots, a cot free, not composed); an unexpected error of that preview is logged and
  answers no offer, never a failing `/me`.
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
| plugin | `server/src/plugins/guest-app/babyBedOffer.js` | C | Pure: the offer of a stay (rule 2-4) from the stay, the cots free, the unit price, the clock and the language |
| plugin | `server/src/plugins/guest-app/controllers/babyBedController.js` | C | `POST` of rule 5: re-judge, write through the SDK, map the refusals of rule 7 |
| plugin | `server/src/plugins/guest-app/controllers/sessionController.js` | T | `/me` carries `babyBedOffer` |
| plugin | `server/src/plugins/guest-app/routes/public.js` | T | `POST /public/v1/guest/baby-bed` behind the stay session |
| SDK | `server/src/plugins/sdk/coreServices.js` | T | `reservations.babyBedFacts(reservationId)` (read: babies, cots, cots free, sells cots, what one more cot bills) and `reservations.addBabyBeds(reservationId, count, historyLabel)` through the fiche's save path (refusal returned, not thrown) |
| domain | `server/src/domains/reservations/utils/babyBedOffer.js` | C | The two services: the facts (the unit price is a dry run of the sale path, stored prices kept) and the write (stock re-judged, `performUpdate`, history line) |
| domain | `server/src/domains/reservations/models/reservationsAvailabilityModel.js` | — | Reused as is (`getBabyBedAvailability`) |

Plugins write core data through SDK services only: no SQL in the guest-app plugin. `versions.d/` fragments for
the SDK, `guest-app`, `airbnb-intake`, `gites-de-france-intake`, `booking-intake`. The new files are covered by the globs of `docs/architecture/model.mjs`.

### 4.2 Client side (guest app, `server/src/plugins/guest-app/apps/guest/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| component | `server/src/plugins/guest-app/apps/guest/src/components/BabyBedOfferCard.jsx` | C | Renders `babyBedOffer`: eyebrow, sentence, price, optional stepper (bounded by `max`), button with the server's total, refusal text in place, confirmation |
| page | `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx` | T | Places the card after the arrival and itinerary cards, before the tiles; keeps the confirmation for the page |
| service | `server/src/plugins/guest-app/apps/guest/src/services/api.js`, `server/src/plugins/guest-app/apps/guest/src/i18n/fr.json`, `server/src/plugins/guest-app/apps/guest/src/i18n/en.json`, `server/src/plugins/guest-app/apps/guest/src/styles.css` | T | `bookBabyBed`, the stepper's label, the card's style |

Renders only: the ceiling, the total and the wording come from the server.

### 4.3 API

| Method | Path | Auth | Body | Response |
|---|---|---|---|---|
| GET | `/public/v1/guest/me` | stay session | — | adds `babyBedOffer: { eyebrow, text, max, unitPrice, unitPriceLabel, free, totals: [{ count, label }] }` (absent when none) |
| POST | `/public/v1/guest/baby-bed` | stay session | `{ count }` | 200 `{ booked: count, babyBeds, confirmation, babyBedOffer }` (the offer as it stands after, or null) · 409 `{ error: { code: 'COTS_UNAVAILABLE', message, details: { left } } }` · 409 `OFFER_CLOSED` · 400 `INVALID_INPUT` (bad count, any other field) |

## 5. Data model

No schema change. `reservations.babyBeds` is written by the guest; the history carries its origin.

## 6. UI / UX

Mock-up and decisions: `docs/specs/guest-app-baby-bed-offer.html`. Guest-app tokens (`specs/guest-app/guest-app.md` §6):
card on `card` with a `line` border, eyebrow `ocreInk`, primary button `action`, stepper 44 px targets. Mobile
first (the app is a phone app); on `md+` the card keeps the column's width.

## 7. Test plan

Server (`node --test`, one file per subject):
- `server/src/plugins/guest-app/tests/guest-app-baby-bed-offer.unit.test.js` (8) — rule 2 each condition and the real `/me`, rule 3 price / « Offert » / Booking, rule 4 ceiling, rules 6-7 wording, English.
- `server/src/plugins/guest-app/tests/guest-app-baby-bed-book.unit.test.js` (9) — rule 5 write + supplement line + price + history + no push on a real core; rule 6 second cot and confirmation (French, English, « offert »); rule 4 several cots; rule 7 refusals
  (more than free, stock taken meanwhile, babies lowered, bad count) with nothing written.
- `server/src/plugins/guest-app/tests/guest-app-baby-bed-complement.unit.test.js` (4) — rule 6bis on a real core: an Airbnb and a direct stay, 2 cots → one « Lit bébé » line of 10 € in the arrival complement, balance unchanged; Booking adds nothing; a stay already holding cots keeps its line's routing.
- `server/src/plugins/guest-app/tests/guest-app-baby-bed-keeps-pricing.unit.test.js` (1) — a stay stored at a figure today's engine no longer reproduces: the announced unit price is the cot line's, booking 2 cots adds exactly 10 € and leaves the rest of the stay untouched, the confirmation equals the written amount.
- `server/src/plugins/guest-app/tests/guest-app-baby-bed-composed.unit.test.js` (3) — a composed stay gets no offer and a `POST` is refused `OFFER_CLOSED`, nothing written; a save that does not store the cots asked rolls back; a failing preview leaves `/me` answering without an offer.
- `server/src/tests/platform-intake-keeps-cots.unit.test.js` (2) — a patch without `babyBeds` keeps the fiche's cots.
- The three intake suites (airbnb 1, gites-de-france 1, booking 1 assertions amended): the patch carries no `babyBeds`.

Guest app (Vitest): `server/src/plugins/guest-app/apps/guest/src/__tests__/BabyBedOfferCard.render.test.jsx` (7) — no stepper at 1, stepper bounded, refusal in place, no button at 0 left, closed offer reloads, confirmation, nothing.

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
