# Guest app — travellers added by the guest and the bed plan

| Field | Value |
|---|---|
| **Status** | Approved |
| **Branch** | `feature/guest-app-party-and-beds` |
| **Created** | 2026-12-24 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

Mock-up (validated v3, 2026-12-23): `docs/specs/guest-app-bed-plan.html`.

---

## 1. Context

- The reservation's bed counters (`singleBeds`, `doubleBeds`, `babyBeds`) are typed by the operator on the fiche (`specs/linen/bed-config-in-linen-card.md`) or guessed by the platform intakes (`sdk.core.reservations.suggestBeds`, adults in doubles, children in singles). They drive the bed linen, the laundry (`server/src/plugins/linen/laundryModel.js`), the « Lits à préparer » column (`server/src/domains/reservations/utils/receptionView.js`) and the calendar event. Nobody knows who sleeps where before the arrival: an adult alone in a double, an extra mattress in the dormitory, the room of the cot are learnt on the spot.
- Adding a traveller today goes through messages and a hand edit of the fiche.
- No table describes the rooms of a lodging: `properties` only holds `maxGuests`, `maxBabies`, `singleBeds`, `doubleBeds`.
- The cot offer (`specs/guest-app/guest-app-baby-bed-offer.md`) already prices a party-side change by a dry run of the fiche's save path and books it from the app: this spec reuses that path for travellers.

## 2. Goal

From the guest app, the guest sees the party of the stay, adds travellers for the whole stay within the lodging's capacity at the price the engine gives, and says who sleeps in which bed of a plan of the lodging, so that the beds are made and the linen counted from their choice.

## 3. Functional rules

### A. Travellers (« Voyageurs »)

1. The stay card's party line on the home (`StayCard`, « 8 voyageurs + 1 bébé ») opens a « Voyageurs » page: the counts of the reservation per category (adults, teens, children, babies) and the lodging's capacity sentence (« La Granja accueille jusqu'à 13 personnes, bébés en plus »).
2. The guest adds travellers per category with steppers that start at 0 (« +0 »). Removing a traveller from the reservation is not offered (no refund path). A traveller is always added for **the whole stay**: no partial dates, even when added during the stay.
2bis. Adding travellers is open **at any time** while the capacity allows: from the confirmation to the departure day included, after the D-3 freeze of the beds (rule 27) and during the stay alike. An addition after the freeze is written like any other; the push says « après la clôture des couchages » so that the staff makes the beds by hand.
3. Capacity is the fiche's own rule (`server/src/domains/reservations/utils/capacity.js`): adults + teens + children ≤ `maxGuests`, babies bounded by `maxBabies`. The « + » of a category is disabled at the ceiling and the page says « Capacité atteinte : 13 personnes »; a full lodging shows « La Granja est complète » and only the babies stepper (if `maxBabies` allows). The server re-checks at quote and at booking; a request above capacity is refused `PARTY_OVER_CAPACITY` with the server's sentence. A lodging with no ceiling (`maxGuests` = 0) that has a bed plan is bounded by the places of its plan (regular and extra beds); without a plan only the per-request limit applies.
4. Price: as soon as one traveller is added, the page shows the server's quote for the whole stay: the travellers within the included base (« compris dans votre tarif »), the extra-guest supplement and the tourist tax, each line and the total as the server words them. The quote is the difference of a **dry run of the fiche's save path** with the new counts (the cot offer's method, `server/src/domains/reservations/utils/babyBedOffer.js`): locked night prices and the frozen tourist tax inputs apply, the stay is never repriced at today's tariff, and the client computes nothing.
5. A baby added is free; the cot stays the cot offer's business (its home card appears once the party has more babies than cots).
6. Payment follows the other purchases of the app (`PaymentChoice`): « Carte, maintenant » or « À l'arrivée » (added to the arrival complement), the choice offered only when the total is above 0 € and on the methods the shop module allows. Button: « Payer 84,90 € et ajouter », « Ajouter · 84,90 € à l'arrivée », or « Ajouter 2 voyageurs » at 0 €. The card is offered whenever the total is above 0 € and a payment provider is active **and** the addition landed whole in the arrival complement (which may hold other lines); it is settled as a card note on that addition only (`extraSale.__sale.settleCard`). When the acompte or the solde is not paid yet the addition melts into it: the card is not offered and the page, the notice and the push say « sur votre solde » (« Ajouter · 84,90 € sur votre solde ») instead of « à l'arrivée ».
7. The travellers are written on the reservation **only once paid** (card) or **at once** (arrival complement, or 0 €). A card payment holds an order `awaiting_payment` like the shop; when the payment lands and the capacity no longer allows the addition, the order ends `paid_conflict` and is flagged for refund (the shop's existing outcome).
8. Platform reservations (Airbnb, Booking…) follow the same path; the engine's platform rules decide what is owed to us (`splitExtraGuestCount`, `resolveAddedGuestsTouristTax`).
9. Each addition written sends a staff push on a new channel « Voyageurs et couchages » (`guest-party`): « La Granja · +2 voyageurs (84,90 € payés) » / « (84,90 € à l'arrivée) » / « (gratuit) », linking to the fiche. A history entry records it on the fiche.
10. The home then shows « 2 voyageurs ajoutés, 84,90 € payés. Pensez aux couchages. » and the « Couchages » card asks to place them (rule 22).

### B. Bed plan of a lodging (Studio)

11. A lodging's bed plan is declared once in the Studio, on a new « Couchages » screen of the lodging: floors (ordered, named), rooms (ordered, named) and, per room, its beds and its « lits bébé possibles » (0–3).
12. Bed types and places: `double` (2), `single` (1), `bunk` (2 places, bottom and top), `extra` (1, « lit d'appoint »). Any bed can be flagged « d'appoint »; an `extra` always is. A double counts as one double for the linen, a single, a bunk level or an extra bed as one single.
13. The « Couchages » card and page exist only when the lodging has a plan **and** the reservation carries a bed linen option (an option with `countsAsBedLinen`). Otherwise there is no card, no page (`/couchages` answers `BEDS_NOT_OFFERED`) and everything stays as today. A linen option removed after a validation hides the card; the stored assignment is ignored (the counters were already emptied by the linen rule).
14. La Granja's plan (to enter at install): 1er étage — Chambre Marron (double; 1 cot), Chambre Verte (double + bunk; 2 cots), Chambre Rose (double + single; 1 cot). Grenier — Chambre du grenier (double; 0 cot), Dortoir (3 singles + 2 extra; 0 cot).

### C. Bed assignment (« Couchages »)

15. Under rule 13, the home shows a « Couchages » card from the reservation's confirmation until the freeze (rule 23): « Qui dort où ? Placez vos 8 voyageurs, les lits seront faits pour vous. Avant le 24 décembre. » → « Répartir les couchages ». Once validated: « ✓ 8 voyageurs répartis dans 4 chambres » → « Voir ou modifier ».
16. The « Couchages » page draws the plan schematically, one tab per floor (with the count placed on it), one box per room with its beds drawn by type, the occupants as dots and the room's count.
17. **Tapping a bed** assigns it, tapping it again frees it (amended 2026-12-26). **A double always holds exactly 2 persons — never 1.** A bunk takes 2, or 1 when only one traveller is left; a single or an extra bed takes 1. Tapping a free double when only one traveller is left shows « Un lit double accueille 2 personnes : il reste 1 voyageur à placer. Choisissez un lit simple. » and changes nothing. A line above the plan says « Touchez un lit pour l'attribuer, touchez encore pour le libérer. Un lit double compte 2 personnes. »
18. Never more places than the travellers of the reservation: tapping a free bed when everyone is placed shows « Tous les voyageurs sont placés : libérez un lit d'abord. » and changes nothing. Every such refusal (rules 17, 18) carries the button of rule 18bis.
18bis. A button « Plus de voyageurs que prévu ? » sits on the page under « Proposer une répartition » and inside the refusals; it opens the « Voyageurs » page (section A, price from the engine), whose back arrow returns to the plan. Once the lodging's capacity is reached, that page offers the overflow lodging (section D).
19. Extra beds appear (dashed, « appoint ») only when **the travellers still to place outnumber the places of the regular beds still entirely free** (a double holding one person counts as taken). An extra bed holding someone stays visible. The plan says « Les lits ne suffisent plus : des lits d'appoint apparaissent au dortoir. »
20. Bunks carry the note « Lits superposés : le lit du haut, à partir de 6 ans. » Nothing is blocked (the app does not know ages).
21. Cots: the cots to place are `min(babyBeds, Σ cots of the plan)`; a surplus is installed by the staff and said by the server (« 1 lit bébé sera installé par nos soins. »), never blocking; a row per room allowing cots, with a stepper bounded by the room's maximum and the cots left. Babies without a cot point to the cot offer.
22. « Proposer une répartition » fills the plan from the server's suggestion (regular beds first, doubles by two and never with one person, then singles, extra beds last; cots in plan order, up to the cots to place).
23. A footer shows « 6 / 8 voyageurs placés · encore 2 » with a bar; « Valider la répartition » is enabled only when every traveller and every cot is placed. An optional message field closes the page: « Un message pour nous ? (facultatif) », 500 characters.
24. Validation (server-checked: a double holds exactly 2, other beds occupancy ≤ places, total = adults + teens + children, extra beds only under rule 19 — refused when the regular beds left entirely free could hold the persons in extra beds —, cots within each room's maximum and = the cots to place of rule 21) stores the assignment and the message, and **replaces the reservation's `singleBeds` and `doubleBeds`** with the counts derived by rule 12, through the fiche's save path (history entry, linen and laundry follow). The bed guard of the fiche (`checkCapacity`) does not refuse counts that come from a validated plan of the lodging (extra beds above `properties.singleBeds`): the guard judges the bed counters only in a save that moves them, so a later save of the party or an operator edit still goes through. The counters and the assignment are written in one transaction.
25. _(Withdrawn 2026-12-24: without a bed linen option the assignment is not offered at all, rule 13.)_

   > **Sans test** — withdrawn rule, nothing to build.
26. A validated plan whose message is new or changed sends a push on `guest-party`: « La Granja · couchages : « Mamie se lève tôt » ». A plan validated without a message sends none.
27. **Freeze at D-3 — beds only**: the assignment is open until 23:59 (Europe/Paris) of the day three days before the arrival (arrival 27 → until the 24th). After that the page is read-only (« Figé depuis le 24 décembre : les lits sont en préparation. ») and the home card says « La répartition est close ». The server refuses late writes with `BEDS_FROZEN`. The addition of travellers is not frozen (rule 2bis).
28. Travellers added after a validation leave the assignment as is and the counters at their last values; before the freeze the card says « 2 voyageurs à placer » → « Compléter la répartition ». After the freeze the card stays closed and the staff is warned by the addition's push (rule 2bis).
29. A plan changed in the Studio after a validation (a bed removed or retyped): the stored assignment no longer matches; the counters keep their values, the card asks to redo the assignment, the old one is discarded at the next validation.
30. The fiche shows, in the bed linen card, a read-only « Couchages (appli séjour) » block: one line per room (« Chambre Verte : lit double ×2, superposés ×2, lit bébé ×1 »), the guest's message and the validation date. The operator may still edit the counters by hand; a later guest validation overwrites them again.
31. The demo mode (`specs/guest-app/guest-app-demo-mode.md`) shows both pages; booking and validating are simulated, nothing written.

### D. Overflow lodging (« l'Annexe ») — added 2026-12-26

32. A lodging may name, in the Studio (« Couchages » screen), its **overflow lodging**: another lodging offered when it is full (La Granja → Annexe Granja). No lodging is named in the code.
33. On the « Voyageurs » page, once adults + teens + children (with the travellers being added) reach the lodging's `maxGuests`, a card « Encore plus nombreux ? » offers the overflow lodging for the same dates: its description from the Studio, a stepper of persons (1 to its `maxGuests`), the price **of the period from the engine** of that lodging (nights, its mandatory options such as cleaning, tourist tax) and the payment choice of rule 6. Button: « Payer 291,60 € et réserver l'Annexe » / « Réserver l'Annexe · 291,60 € à l'arrivée ».
34. Offered only when the overflow lodging is free on every night of the stay (same availability rules as the fiche, iCal blocks included); otherwise the card says « L'Annexe n'est pas libre à vos dates. Appelez-nous, nous chercherons une solution. » Offered until the arrival day included; from the first night on, the card says to call.
35. Booking creates a **linked reservation**: a new reservation of the overflow lodging, same client, same dates and hours, the persons chosen (adults), priced by the engine's create path; card → created only once paid (order like rule 7, `paid_conflict` if the lodging was taken meanwhile); « À l'arrivée » → created at once, its amount due at arrival. The link is stored by the guest-app plugin (§5). One linked overflow reservation per stay.
36. Its beds are set by its own lodging's plan or defaults (Annexe: 1 double); in the « Couchages » page of the main stay it appears as a read-only tab « Annexe » with its bed and its persons (« Réservation liée : ce lit est fait pour vous. »).
37. A push on `guest-party`: « La Granja · Annexe réservée pour 2 personnes (291,60 € payés) », linking to the new fiche; both fiches show the link (« Annexe (fiche liée) » / « Séjour principal »).
38. Edge cases: the main stay cancelled → the linked one is not touched automatically (the staff decides; the fiche shows the link); the overflow lodging has no price for a night (closed) → not offered.

**Edge cases:**
- Party reduced by the operator below the assigned count → the assignment is discarded (counters untouched), the card asks again.
- Reservation cancelled → pages gone with the stay.
- Two devices validating at once → last write wins (the assignment is one row per reservation).
- `maxGuests = 0` (guard off on the fiche) → no ceiling in the app either beyond the bed plan's places.
- Addition on the departure day after the check-out hour → refused `PARTY_STAY_ENDED`.

---

## 4. Architecture

`docs/architecture/model.mjs` is updated with every created file (components of the guest-app plugin and of the core reservations domain).

### 4.1 Server side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| core utils | `server/src/domains/reservations/utils/travellersOffer.js` | C | `facts(id, add)` dry run of the fiche's save path with the new counts → quote lines + capacity verdict; `add(id, add, { label, paid, acceptedTotalCents })` the real save in a transaction + history, the card settled as a card note on what the addition added to the arrival complement; the quote carries `cardPayable` and `inComplement`. Built on `server/src/domains/reservations/utils/babyBedOffer.js`'s pattern |
| plugin utils | `server/src/plugins/guest-app/bedPlan.js` | C | Pure: assignment + plan → `{ singleBeds, doubleBeds }` (rule 12), validation (rules 18, 19, 21, 24), suggestion (rule 22), plan hash, freeze. Kept in the plugin (not the core domain) to avoid a `server/src/plugins/sdk/coreModules.json` entry |
| plugin utils | `server/src/plugins/guest-app/bedPlanWords.js` | C | The sentences (card states, room lines, notice, push) in fr/en |
| core utils | `server/src/domains/reservations/utils/bedsFromPlan.js` | C | `set(id, { singleBeds, doubleBeds }, { label })`: the counts written through `performUpdate` (sale gesture, `bedsFromPlan` flag), verified, history entry; behind `sdk.core.reservations.setBedsFromPlan` |
| core utils | `server/src/domains/reservations/utils/stayOfferSupport.js` | C | `storedStay`, `isComposed`, `saleOptions`: the dry-run helpers extracted from `server/src/domains/reservations/utils/babyBedOffer.js` |
| plugin utils | `server/src/plugins/guest-app/partyWords.js` | C | The sentences of the party (capacity, quote lines, buttons, notice, push, order line) in fr/en |
| core utils | `server/src/domains/reservations/utils/babyBedOffer.js` | T | Shares the dry-run helpers with `server/src/domains/reservations/utils/travellersOffer.js` (extracted, not copied) |
| core controllers | `server/src/domains/reservations/controllers/reservationsSupport.js` | T | `checkCapacity` accepts counts flagged as coming from a validated plan (rule 24); `server/src/domains/reservations/controllers/reservationsUpdateController.js` judges the beds only when the counters move and lets a started stay take the counts of `guestsAdded` |
| SDK | `server/src/plugins/sdk/coreServices.js` | T | `sdk.core.reservations.travellersFacts / addTravellers / setBedsFromPlan` |
| plugin controllers | `server/src/plugins/guest-app/controllers/partyController.js` | C | `GET /party` (counts, capacity, freeze), `POST /party/quote`, `POST /party` (card → order, arrival/0 € → write), idempotency like the cart |
| plugin controllers | `server/src/plugins/guest-app/controllers/bedPlanController.js` | C | `GET /beds` (plan + assignment + suggestion + freeze), `PUT /beds` (validate, store, write counters, push) |
| plugin controllers | `server/src/plugins/guest-app/controllers/ordersController.js` | T | New order kind `party`: `paid()` writes the travellers, `paid_conflict` when capacity moved |
| plugin controllers | `server/src/plugins/guest-app/controllers/sessionController.js` | T | `/me`: `party` (labels, counts) and `bedsCard` (state, sentences) when the lodging has a plan |
| plugin | `server/src/plugins/guest-app/index.js` | T | Routes, push channel `guest-party`, history labels |
| plugin | `server/src/plugins/guest-app/refusals.js` | T | `PARTY_OVER_CAPACITY`, `PARTY_STAY_ENDED`, `BEDS_NOT_OFFERED`, `BEDS_FROZEN`, `BEDS_INVALID`, `BEDS_PLAN_CHANGED` sentences (fr/en) |
| plugin models | `server/src/plugins/guest-app/models/bedAssignmentsModel.js` | C | Reads/writes `guest_bed_assignments` |
| plugin migrations | `server/src/plugins/guest-app/migrations.js` | T | Creates `guest_bed_assignments` |
| Studio | `server/src/plugins/guest-app/studio/fieldTypes/bedPlan.js` | C | New field type `bedPlan`: validation (types, places, cots 0–3, names) |
| Studio | `server/src/plugins/guest-app/studio/fieldTypes/index.js` | T | Registers `bedPlan` in the closed catalogue (`specs/guest-app/guest-app-studio-subject-interface.md` rule 7 amended) |
| Studio | `server/src/plugins/guest-app/studio/placeScreens.js` | T | « Couchages » screen of the lodging subject |
| demo | `server/src/plugins/guest-app/demoStay.js` | T | Demo answers for `/party` and `/beds` (rule 31) |

Section D (overflow lodging, 2026-12-26):

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| core utils | `server/src/domains/reservations/utils/overflowOffer.js` (planned) | C | Availability of the overflow lodging on every night, dry-run quote and real create of the linked reservation through the fiche's create path |
| SDK | `server/src/plugins/sdk/coreServices.js` | T | `sdk.core.reservations.overflowFacts / bookOverflow` |
| plugin controllers | `server/src/plugins/guest-app/controllers/overflowController.js` (planned) | C | `/party/annex` endpoints, card order kind `overflow`, push |
| plugin models | `server/src/plugins/guest-app/models/overflowLinksModel.js` (planned) | C | `guest_overflow_links` |
| guest PWA | `server/src/plugins/guest-app/apps/guest/src/components/OverflowCard.jsx` (planned) | C | « Encore plus nombreux ? » card of the « Voyageurs » page |

### 4.2 Client side

Guest PWA (`server/src/plugins/guest-app/apps/guest/src/`):

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| pages | `server/src/plugins/guest-app/apps/guest/src/pages/PartyPage.jsx` | C | « Voyageurs »: counts, steppers, server quote, payment choice, booking |
| pages | `server/src/plugins/guest-app/apps/guest/src/pages/BedPlanPage.jsx` | C | « Couchages »: floors, tap cycle (local draft only), cots, message, footer, validation |
| components | `server/src/plugins/guest-app/apps/guest/src/components/BedPlanFloor.jsx` | C | Draws one floor: rooms and beds by type, occupants, accessible bed buttons |
| components | `server/src/plugins/guest-app/apps/guest/src/components/BedsCard.jsx` | C | Home card « Couchages » (server sentences) |
| components | `server/src/plugins/guest-app/apps/guest/src/components/StayCard.jsx` | T | The party line becomes a button to « Voyageurs » |
| pages | `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx` | T | Places `BedsCard`, the post-addition notice |
| app | `server/src/plugins/guest-app/apps/guest/src/App.jsx` | T | Routes `/voyageurs`, `/couchages` |
| i18n | `server/src/plugins/guest-app/apps/guest/src/i18n/fr.json`, `server/src/plugins/guest-app/apps/guest/src/i18n/en.json` | T | Page copy |

Consumed: `PaymentChoice`, `QuantityStepper`, `Segmented`, `ErrorAlert`, `newKey` of `server/src/plugins/guest-app/apps/guest/src/components/CartBody.jsx`. The tap cycle is local UI state: the client draws the draft, the server validates and derives every count.

Studio (`server/src/plugins/guest-app/apps/studio/src/`): `server/src/plugins/guest-app/apps/studio/src/components/fields/BedPlanField.jsx` — floors → rooms → beds editor (add, retype, flag « appoint », remove, cots stepper).

GuestFlow client: `client/src/plugins/guest-app/BedPlanFicheBlock.jsx` — rule 30's block, contributed to a new slot `reservation.linenBeds` rendered by `client/src/components/reservation/OptionRow.jsx` (T) under the linen counters; `client/src/plugins/guest-app/index.js` (T) declares it.

### 4.3 API contract (guest session auth, like the other guest routes)

| Method | Endpoint | Request | Response |
|---|---|---|---|
| GET | `/public/v1/guest/party` | — | `{ partyLabel, kinds:[{key,label,count,group}], left:{guests,babies}, capacity:{sentence,state,reachedSentence,stateSentence}, offered, payments:{canCard,canNote,noteLabel} }` |
| POST | `/public/v1/guest/party/quote` | `{ add:{adults,teens,children,babies} }` | `{ lines:[{label, amountCents}], totalCents, totalLabel, free, noteLabel, buttons, canCard, canNote }` or refusal |
| POST | `/public/v1/guest/party` | `{ add, payment:'card'\|'note'\|'none', quotedTotalCents }` + `Idempotency-Key` | 0 €/note: `{ written:true, notice }`; card: `{ orderId, paymentUrl }`. `PARTY_QUOTE_STALE` when the total moved |
| GET | `/public/v1/guest/party/annex` | — | `{ offered, free, lodging:{name, description, maxGuests}, sentence }` |
| POST | `/public/v1/guest/party/annex/quote` | `{ persons }` | `{ lines, totalCents, totalLabel, buttons, canCard, canNote }` or `ANNEX_NOT_FREE` / `ANNEX_NOT_OFFERED` |
| POST | `/public/v1/guest/party/annex` | `{ persons, payment, quotedTotalCents }` + `Idempotency-Key` | `{ written:true, notice, reservationId }` or `{ orderId, paymentUrl }`; `ANNEX_QUOTE_STALE` |
| GET | `/public/v1/guest/beds` | — | `{ floors, travellers, babies, babyBeds, cotsToPlace, cotsSurplusSentence, assignment, planChanged, suggestion, frozen, frozenSentence, deadline, hint }` |
| PUT | `/public/v1/guest/beds` | `{ beds:{[bedId]:n}, cots:{[roomId]:n}, message }` | `{ assignment, counters, notice }` or `BEDS_INVALID` / `BEDS_FROZEN` / `BEDS_PLAN_CHANGED` |

---

## 5. Data model

- Bed plan: inside the lodging subject's values (`guest_app_subject_values`, `type='lodging'`, `instanceId=propertyId`), key `bedPlan`: `{ floors:[{ id, name, rooms:[{ id, name, cots, beds:[{ id, type, extra }] }] }] }`. Stable ids (generated by the server at creation) keep assignments valid across renames.
- New plugin table `guest_bed_assignments(reservationId INTEGER PRIMARY KEY, bedsJson TEXT NOT NULL, cotsJson TEXT NOT NULL, message TEXT NOT NULL DEFAULT '', planHash TEXT NOT NULL, validatedAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`; `planHash` detects rule 29.
- Overflow lodging: lodging subject value `overflowLodgingId` (Studio, rule 32). New plugin table `guest_overflow_links(reservationId INTEGER PRIMARY KEY, overflowReservationId INTEGER NOT NULL UNIQUE, createdAt TEXT NOT NULL)` (rule 35); no core schema change.
- Travellers and counters live where they already are (`reservations.adults/teens/children/babies/singleBeds/doubleBeds`): no core schema change.
- **Data impact:** none on existing rows; counters change only on a guest validation, through the fiche's save path (history kept).

## 6. UI / UX

The validated mock-up is the reference for the layout and the copy (`docs/specs/guest-app-bed-plan.html`). The guest app is phone-first; on a wide screen the pages keep the app's column. Touch targets ≥ 44 px (beds included), `prefers-reduced-motion` respected, each bed a button labelled « Lit double, Chambre Verte : 2 personnes ». Studio: the editor stacks on a phone. Fiche block: read-only lines, wraps on `xs`.

## 7. Test plan

- Unit (server): see the implementation notes for the counts; `bedPlanCounters` (derivation per type, extra-bed rule 19 incl. a double held by one, refusals, suggestion); `travellersOffer` (included base → 0 €, beyond base per night with a locked price, tourist tax, capacity refusal, babies); `bedPlan` field validation; party and beds controllers (beds freeze at D-3 23:59 Paris, travellers still addable after it and during the stay, refused after the check-out, card → order → `paid()` writes, `paid_conflict`, idempotency replay, push sent once, no push without message, no card nor page without a bed linen option, plan changed).
- Client (Vitest): `PartyPage` (steppers bounded, quote shown, button labels per payment), `BedPlanPage` (tap cycle 2→1→0, refusal when all placed, extra beds appear/disappear, validate disabled until complete, message sent), `BedsCard` states.
- Section D (unit/controller): offered only at capacity and when free every night, quote from the engine for the period, card → created on `paid()` / `paid_conflict` when taken meanwhile, « À l'arrivée » → created at once, one link per stay, push, read-only tab. Bed tap: a double refused with one traveller left, suggestion never puts one in a double, validation refuses a double with 1.
- E2E: one guest path on a demo plan — add a traveller at 0 €, assign, validate, see the counters on the fiche.
- Manual (phone): La Granja plan in the Studio, a real stay link, both pages at 390 px.

## 8. Out of scope

Converting the stay into a multi-property fiche (« Plusieurs logements ») for the overflow lodging; removing a traveller or refunding; travellers for part of the stay; names per bed; an architect's plan or picture; prices on extra beds; heating the occupied rooms only; using the plan for the platform intakes' bed guess.

## 9. Open questions

None. Settled with Adrien on 2026-12-23 (see the mock-up's « Déjà tranché ») and on 2026-12-24: travellers addable at any time within capacity (rule 2bis); no bed assignment without a bed linen option (rule 13, rule 25 withdrawn). On 2026-12-26: a double always holds 2 (rule 17 amended), button « Plus de voyageurs que prévu ? » (rule 18bis), overflow lodging offered at capacity as a linked reservation (section D).

### Implementation notes (beds, 2026-12-24)

- Routes are the guest app's public ones: `GET/PUT /public/v1/guest/beds`; the fiche block reads `GET /api/guest-app/reservations/:id/beds`. The PUT answer also carries `lines` and `hint`.
- Bed tests live in `server/src/plugins/guest-app/tests/` (`guest-app-bed-plan-counters.unit.test.js` 9, `guest-app-bed-plan.controller.test.js` 11, `guest-app-bed-plan-demo.unit.test.js` 1, `guest-app-bed-plan-review.controller.test.js` 4, `studio-bed-plan-field.unit.test.js` 4), guest app Vitest (`BedsCard.states`, `BedPlanPage.tap-cycle` 13, `HomePage.beds-card`), Studio Vitest (`BedPlanField.editor` 4), client Vitest (`BedPlanFicheBlock.fiche` 3).

### Implementation notes (travellers, 2026-12-24)

- Money routing: the engine puts the addition in the arrival complement on a stay whose acompte and solde are paid, and on a platform stay with its brut entered; on a direct stay whose acompte or solde is still unpaid it melts into them. The quote's `cardPayable` / `inComplement` say where it landed; the card is settled as a card note (`extraSale.__sale.settleCard`, key `extraGuests`) on the addition only, so the complement may hold other lines. Known limit: the engine does not route a direct stay's unpaid balance to the complement, so those additions are worded « sur votre solde » and only « À l'arrivée »-style notes (no card) are offered.
- A note or 0 € addition also writes a plugin order row (kind `party`, status `confirmed`) for idempotency and as the guest's record; it first withdraws a waiting party card order. It is excluded from staff, arrival and delivery lists, and a paid card party order is not repeated in « Ma note ». `paid()` re-checks capacity (`paid_conflict`).
- `/me` `stay.partyLabel` carries the party line (the home's party line opens `/voyageurs`); `GET /party` also answers `partyLabel`, `kinds`, `left`, `offered`. Refusals: `PARTY_QUOTE_STALE` (with the new quote), `PARTY_OVER_CAPACITY`, `PARTY_NO_CARD`, `PARTY_STAY_ENDED`, `PARTY_NOT_OFFERED`.
- Locked price proof: `server/src/tests/travellers-offer.unit.test.js` raises the tariff after the sale; adding one adult moves `finalPrice` by exactly the supplement (+3000 cents) and the tourist tax by +450 cents, the nights stay at the sold price.
- Tests: `travellers-offer.unit.test.js` 7, `travellers-offer-card.unit.test.js` 8 (card with a shop line in the complement, late guest, platform brut, unpaid balance, beds guard after a plan with extra beds), `guest-app-party.controller.test.js` 17, `guest-app-party-demo.unit.test.js` 1, `guest-app-bed-plan-review.controller.test.js` 4 (cots beyond the plan, atomic validation, plan-bounded party), guest app Vitest `PartyPage.add-and-quote` 8, `BedPlanPage.tap-cycle` 13.
