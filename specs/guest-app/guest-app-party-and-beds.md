# Guest app — travellers added by the guest and the bed plan

| Field | Value |
|---|---|
| **Status** | Implemented |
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
6. **Payment online, mandatory, non-refundable** (amended 2026-12-26): an addition whose total is above 0 € is paid **by card now**, nothing else (no « À l'arrivée », no balance). Under the total the page says « **Non remboursable**, comme votre séjour : payé en ligne maintenant, ce supplément ne sera pas remboursé si ces voyageurs ne viennent pas. » and a mandatory box « J'ai compris, ce supplément n'est pas remboursable. » enables the button « Payer 294,90 € en ligne et ajouter ». At 0 € the button is « Ajouter 2 voyageurs », no box. The card is offered whatever the stay's money state (complement open or already settled, acompte/solde paid or not, platform stay): the payment is recorded on the reservation for exactly the quoted delta — settled on the addition's line when it lands in the arrival complement, otherwise as a payment of the reservation that covers the delta it added to the balance. The acceptance (date, wording) is stored with the order.
7. The travellers are written on the reservation **only once paid** (card), or at once at 0 €. A card payment holds an order `awaiting_payment` like the shop; when the payment lands and the capacity (or the overflow lodging's availability, section D) no longer allows the addition, the order ends `paid_conflict` and is flagged for refund (the shop's existing outcome — the only refund case, our side).
8. Platform reservations (Airbnb, Booking…) follow the same path; the engine's platform rules decide what is owed to us (`splitExtraGuestCount`, `resolveAddedGuestsTouristTax`).
9. Each addition written sends a staff push on a new channel « Voyageurs et couchages » (`guest-party`): « La Granja · +2 voyageurs (84,90 € payés) » / « (84,90 € à l'arrivée) » / « (gratuit) », linking to the fiche. A history entry records it on the fiche.
10. The home then shows « 2 voyageurs ajoutés, 84,90 € payés. Pensez aux couchages. » and the « Couchages » card asks to place them (rule 22).

### B. Bed plan of a lodging (Studio)

11. A lodging's bed plan is declared once in the Studio, on a new « Couchages » screen of the lodging: floors (ordered, named), rooms (ordered, named) and, per room, its beds, its « lits bébé possibles » (0–3) and an optional **annotation** (≤ 120 characters); each bed may carry its own annotation too (e.g. room « Lit bébé non adapté au grenier », bunk « Lit du haut à partir de 6 ans »). Annotations are shown in the room's box on the guest's plan.
12. Bed types and places: `double` (2), `single` (1), `bunk` (2 places, bottom and top), `extra` (1, « lit d'appoint »). Any bed can be flagged « d'appoint »; an `extra` always is. A double counts as one double for the linen, a single, a bunk level or an extra bed as one single.
13. The « Couchages » card and page exist only when the lodging has a plan **and** the reservation carries a bed linen option (an option with `countsAsBedLinen`). Otherwise there is no card, no page (`/couchages` answers `BEDS_NOT_OFFERED`) and everything stays as today. A linen option removed after a validation hides the card; the stored assignment is ignored (the counters were already emptied by the linen rule).
14. La Granja's plan (to enter at install): 1er étage — Chambre Marron (double; 1 cot), Chambre Verte (double + bunk; 2 cots), Chambre Rose (double + single; 1 cot). Grenier — Chambre du grenier (double; 0 cot), Dortoir (3 singles + 2 extra; 0 cot).

> **Approved 2026-12-29** (rules 39-43; mock-up `docs/specs/2026-12-29-studio-bed-plan-preview.html`, drawn before rule 42: Adrien chose the full plan, free beds, the real phone width, and three single beds for the bunk).

39. **The « Couchages » screen has the phone preview** of the other Studio screens: the guest's « Couchages » page itself (`BedPlanEditor`), redrawn from the draft (300 ms) with FR/EN and day/night. The preview answers no request but its model: beds, cots, floor tabs and « Proposer une répartition » work on the phone (the last one from the model's `suggestion`), « Valider » and « Plus de voyageurs que prévu ? » do nothing, nothing is stored (session storage included).
    - Travellers simulated: the places of every bed of the plan, extra beds included, and every cot, so each bed declared is visible at once.
    - The page opens with free beds. A change of the plan starts it again from free beds, on the floor that changed (on the new one when a floor was added); a change of language or day/night keeps the taps.
    - The frame draws this page at 390 px wide, scaled to the phone, so that beds wrap as on a real phone. The other previews keep their size.
    - A refused draft (a floor or room without a name) keeps the last good drawing, with « Aperçu figé : corriger les champs signalés » (`specs/guest-app/guest-app-studio-subject-interface.md` rule 19), and the missing names are shown under their fields at once. A plan without any bed says « Sans couchage déclaré, le voyageur ne voit pas cette page. »
    - The overflow lodging (section D) is not drawn.
40. **New bed type `bunk3`, « Lits superposés à 3 couchages »** (3 places): three single beds one above the other, drawn as three stacked levels. It joins the closed catalogue of rule 12 for every lodging; `bunk` (2 places) is unchanged and no stored plan moves.
    - Tap cycle (rule 17): free → 3 (or the travellers left, when fewer) → 2 → 1 → free.
    - Linen (rule 12): one single per person, like `bunk`.
    - Suggestion (rule 22): after the doubles, before the 2-place bunks. It may be flagged « d'appoint » like any type.
41. The page's help line reads « … des superposés, une ou plusieurs » and the « lit du haut, à partir de 6 ans » note shows for both bunk types. Room lines (rule 30) read « superposés 3 couchages ×n »; the overflow sentence (rule 33) counts them with the bunks.
42. **No floor until a second one is added** (amends rule 11). An empty plan offers « Ajouter une chambre »; the rooms go in a first floor the server stores without a name. While the plan has a single floor, the Studio shows neither its name field nor its « Retirer l'étage » button, and the guest app shows no floor. « Ajouter un étage » appears once a room exists; with two floors or more every floor's name is asked and required, and the guest gets one tab per floor. Back to one floor, the field disappears again (a name already typed stays stored, never shown). A single floor left without a room is no plan: the plan is emptied.
43. **The plan is saved by the screen's bar** like any field: a change enables « Enregistrer » and « Annuler », leaving the page with a change asks first. (Fixed 2026-12-29: `bedPlan` was missing from the Studio's drafted types, so no plan could be saved.) A test compares the Studio's drafted types with the server's `saveable` types, so a new type cannot be forgotten again.

> **Approved 2026-12-29** (rule 44; mock-up `docs/specs/2026-12-29-bed-plan-alignment.html`).

44. **The beds of a room are centred in its width and stand on one line**, bunks included, and on the same line as those of the room beside it, whatever a two-line room name or an annotation takes: title, beds and annotations of two neighbouring rooms share their rows. Beds that do not fit wrap below, centred too. The kind of a bed (« superposés », « appoint », « bébé ») is written in full under the bed, never on it, so it stays readable once the bed is taken. Same drawing in the guest app and in the Studio's preview.

### C. Bed assignment (« Couchages »)

15. Under rule 13, the home shows a « Couchages » card from the reservation's confirmation until the freeze (rule 23): « Qui dort où ? Placez vos 8 voyageurs, les lits seront faits pour vous. Avant le 24 décembre. » → « Répartir les couchages ». Once validated: « ✓ 8 voyageurs répartis dans 4 chambres » → « Voir ou modifier ».
16. The « Couchages » page draws the plan schematically, one tab per floor (with the count placed on it), one box per room with its beds drawn by type, the occupants as dots and the room's count.
17. **Tapping a bed** assigns it, tapping it again frees it (amended 2026-12-26). **A double always holds exactly 2 persons**, except in a lodging that has a single person to place (an overflow lodging taken for 1, section D). **A bunk holds 1 or 2**: a free bunk takes 2 (or 1 when only one traveller is left), a tap on a bunk holding 2 sets it to 1, the next frees it. A single or an extra bed takes 1. Tapping a free double when only one traveller is left shows « Un lit double accueille 2 personnes : il reste 1 voyageur à placer. Choisissez un lit simple. » and changes nothing. A line above the plan says « Touchez un lit pour l'attribuer, touchez encore pour le libérer. Un lit double compte 2 personnes ; des superposés, 1 ou 2. »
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
26. _(Amended 2026-12-31: every plan rings, not only one with a message.)_ A plan validated for the first time or changed (beds, cots or message) sends a push on `guest-party`, laid out like « Achat boutique » (`specs/guest-app/guest-app.md` rule 44); the same plan validated again sends none, nor a swap between two beds the push names alike (two single beds of one room). An assignment made on another version of the lodging's plan (rule 29) always counts as changed. The overflow lodging's plan (rule 37) sends its own, with its name and its fiche. The push opens the fiche.
    - Title: « Couchages — Marie Dupont ».
    - First line: « La Granja · du ven. 8 janv. au lun. 11 janv. » (the dates are always ahead: the beds close at D-3, rule 27).
    - Second line: « Lits : Chambre Verte (lit double ×2, lit bébé ×1), Dortoir (superposés ×2) », the room lines of rule 30.
    - Third line, with a message only: « Message : « Mamie se lève tôt » ».
27. **Freeze at D-3 — beds only**: the assignment is open until 23:59 (Europe/Paris) of the day three days before the arrival (arrival 27 → until the 24th). After that the page is read-only (« Figé depuis le 24 décembre : les lits sont en préparation. ») and the home card is gone, whether the travellers were placed or not (amended 2026-12-28: a closed card offers nothing to do). The server refuses late writes with `BEDS_FROZEN`. The addition of travellers is not frozen (rule 2bis).
28. Travellers added after a validation **keep the assignment already made**: only the travellers still missing are to place. The plan opens with a counter « À placer : 3 voyageurs · 1 lit bébé » (« ✓ Tout le monde est placé » once done), « Proposer une répartition pour les voyageurs restants » fills only the free beds, and the counters keep their last values until the new validation. Before the freeze the card says « 3 voyageurs à placer » → « Compléter la répartition ». After the freeze there is no card (rule 27) and the staff is warned by the addition's push (rule 2bis).
29. A plan changed in the Studio after a validation (a bed removed or retyped): the stored assignment no longer matches; the counters keep their values, the card asks to redo the assignment, the old one is discarded at the next validation.
30. The fiche shows, in the bed linen card, a read-only « Couchages (appli séjour) » block: one line per room (« Chambre Verte : lit double ×2, superposés ×2, lit bébé ×1 »), the guest's message and the validation date. The operator may still edit the counters by hand; a later guest validation overwrites them again.
31. The demo mode (`specs/guest-app/guest-app-demo-mode.md`) shows both pages; booking and validating are simulated, nothing written.

### D. Overflow lodging as an option (« l'Annexe ») — added 2026-12-26, amended the same day

32. A lodging may name, in the Studio (« Couchages » screen), its **overflow lodging** and the sentence describing it (La Granja → Annexe Granja, « Chambre indépendante avec salle de bain privative »). No lodging is named in the code.
33. On the « Voyageurs » page, as soon as one traveller is being added and the overflow lodging is free on every night of the stay (same availability rules as the fiche, iCal blocks included), a card « Option : l'Annexe » describes it (« Une chambre indépendante avec salle de bain privative, à côté de la Granja : 1 lit double, jusqu'à 2 personnes ») with a switch « Loger des voyageurs ajoutés à l'Annexe » and, on, a stepper of persons from 1 to min(its `maxGuests`, travellers being added). Not free → « L'Annexe n'est pas libre à vos dates. » Offered until the arrival day included.
34. The steppers' ceiling becomes the main lodging's room left plus the overflow lodging's capacity. When the travellers being added exceed the main lodging's room, the switch is on and locked (« Au-delà de 13 à la Granja, l'Annexe est nécessaire. »).
35. **One quote, one total, one payment**: the travellers lodged in the overflow lodging are taken from the added adults first, then teens, then children; the **main lodging's supplement is computed for the remaining added travellers only** (engine dry run of rule 4 with those counts), and the **overflow lodging's price of the period** (engine dry run of its create path: nights, mandatory options such as cleaning, tourist tax of its persons) is added. Example: +3 with 2 at the Annexe → the main supplement for 1 traveller + the Annexe's price. Lines name their lodging (« 1 voyageur à la Granja… », « Annexe pour 2 personnes · 3 nuits × 85 € », « Annexe · ménage », « Taxe de séjour à l'Annexe… »). Paid online, non-refundable, under rule 6.
36. Once paid, in one transaction: the main reservation takes its added travellers (rule 7) and a **linked reservation** of the overflow lodging is created (same client, same dates and hours, its persons, its bed linen option the same as the main stay's) with the payment recorded on it for its share. The link is stored by the guest-app plugin (§5); one linked overflow reservation per stay. The overflow lodging taken meanwhile → `paid_conflict` for the whole order.
37. Its bed plan (the overflow lodging's own, from the Studio) becomes **an extra tab of the « Couchages » page**, to assign like the others with its persons (rule 17's exception for one person); its validation writes the linked reservation's counters. The freeze and rule 13 follow the main stay.
38. A push on `guest-party`: « La Granja · +3 voyageurs dont 2 à l'Annexe (294,90 € payés) », linking to the main fiche; both fiches show the link (« Fiche liée — L'Annexe » / « Séjour principal »). The main stay cancelled → the linked one is not touched automatically (the staff decides). The overflow lodging with no price for a night (closed) → not offered.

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
| core utils | `server/src/domains/reservations/utils/travellersOffer.js` | C | `facts(id, add)` dry run of the fiche's save path with the new counts → quote lines + capacity verdict; `add(id, add, { label, paid, acceptedTotalCents })` the real save in a transaction + history, the card booked as a card note on the addition's own line (`extraSale.__sale.settleCard`, key `extraGuests`), whatever the stay's money state (rule 6). Built on `server/src/domains/reservations/utils/babyBedOffer.js`'s pattern |
| plugin utils | `server/src/plugins/guest-app/bedPlan.js` | C | Pure: assignment + plan → `{ singleBeds, doubleBeds }` (rule 12), validation (rules 17, 19, 21, 24), the annotations (rule 11), the suggestion that keeps what is placed (rules 22, 28), plan hash, freeze. Kept in the plugin (not the core domain) to avoid a `server/src/plugins/sdk/coreModules.json` entry |
| plugin utils | `server/src/plugins/guest-app/bedPlanWords.js` | C | The sentences (card states, room lines, notice, push) in fr/en |
| core utils | `server/src/domains/reservations/utils/bedsFromPlan.js` | C | `set(id, { singleBeds, doubleBeds }, { label })`: the counts written through `performUpdate` (sale gesture, `bedsFromPlan` flag), verified, history entry; behind `sdk.core.reservations.setBedsFromPlan` |
| core utils | `server/src/domains/reservations/utils/stayOfferSupport.js` | C | `storedStay`, `isComposed`, `saleOptions`: the dry-run helpers extracted from `server/src/domains/reservations/utils/babyBedOffer.js` |
| plugin utils | `server/src/plugins/guest-app/partyWords.js` | C | The sentences of the party (capacity, quote lines, buttons, notice, push, order line) in fr/en |
| core utils | `server/src/domains/reservations/utils/babyBedOffer.js` | T | Shares the dry-run helpers with `server/src/domains/reservations/utils/travellersOffer.js` (extracted, not copied) |
| core controllers | `server/src/domains/reservations/controllers/reservationsSupport.js` | T | `checkCapacity` accepts counts flagged as coming from a validated plan (rule 24); `server/src/domains/reservations/controllers/reservationsUpdateController.js` judges the beds only when the counters move and lets a started stay take the counts of `guestsAdded` |
| SDK | `server/src/plugins/sdk/coreServices.js` | T | `sdk.core.reservations.travellersFacts / addTravellers / setBedsFromPlan` |
| plugin controllers | `server/src/plugins/guest-app/controllers/partyController.js` | C | `GET /party` (counts, capacity, freeze), `POST /party/quote`, `POST /party` (card → order, arrival/0 € → write), idempotency like the cart |
| plugin controllers | `server/src/plugins/guest-app/controllers/bedPlanController.js` | C | `GET /beds` (plan + assignment + suggestion + freeze), `POST /beds/suggest` (the draft completed for the travellers missing), `PUT /beds` (validate, store, write counters, push) |
| plugin controllers | `server/src/plugins/guest-app/controllers/ordersController.js` | T | New order kind `party`: `paid()` writes the travellers, `paid_conflict` when capacity moved |
| plugin controllers | `server/src/plugins/guest-app/controllers/sessionController.js` | T | `/me`: `party` (labels, counts) and `bedsCard` (state, sentences) when the lodging has a plan |
| plugin | `server/src/plugins/guest-app/index.js` | T | Routes, push channel `guest-party`, history labels |
| plugin | `server/src/plugins/guest-app/refusals.js` | T | `PARTY_OVER_CAPACITY`, `PARTY_STAY_ENDED`, `BEDS_NOT_OFFERED`, `BEDS_FROZEN`, `BEDS_INVALID`, `BEDS_PLAN_CHANGED` sentences (fr/en) |
| plugin models | `server/src/plugins/guest-app/models/bedAssignmentsModel.js` | C | Reads/writes `guest_bed_assignments` |
| plugin migrations | `server/src/plugins/guest-app/migrations.js` | T | Creates `guest_bed_assignments` |
| Studio | `server/src/plugins/guest-app/studio/fieldTypes/bedPlan.js` | C | New field type `bedPlan`: validation (types, places, cots 0–3, names, annotations ≤ 120) |
| Studio | `server/src/plugins/guest-app/studio/fieldTypes/index.js` | T | Registers `bedPlan` in the closed catalogue (`specs/guest-app/guest-app-studio-subject-interface.md` rule 7 amended) |
| Studio | `server/src/plugins/guest-app/studio/placeScreens.js` | T | « Couchages » screen of the lodging subject |
| demo | `server/src/plugins/guest-app/demoStay.js` | T | Demo answers for `/party` and `/beds` (rule 31) |

Section D (overflow lodging, 2026-12-26):

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| core utils | `server/src/domains/reservations/utils/overflowOffer.js` | C | Availability of the overflow lodging on every night, dry-run quote and real create of the linked reservation through the fiche's create path (`performCreate` of `server/src/domains/reservations/controllers/reservationsCreateController.js`, T: dry run rolled back, `reservation.created` deferred to the caller) |
| SDK | `server/src/plugins/sdk/coreServices.js` | T | `sdk.core.reservations.overflowFacts / bookOverflow` |
| plugin controllers | `server/src/plugins/guest-app/controllers/partyController.js` | T | Combined quote and card order (main supplement + overflow lodging), non-refundable acceptance, card only above 0 €; small hooks to `server/src/plugins/guest-app/overflow.js` (`overflowPersons` of the body, `paid()` of a line carrying `overflowPersons`) |
| plugin | `server/src/plugins/guest-app/overflow.js`, `server/src/plugins/guest-app/overflowWords.js` | C | The Studio's overflow lodging of a stay, the page's `overflow` object, the combined quote and its words, the order's `paid()` (booking, link, push) |
| plugin controllers | `server/src/plugins/guest-app/controllers/overflowBedsController.js` | C | `GET/PUT /beds/overflow`, `POST /beds/overflow/suggest` (the linked reservation's plan as an extra tab, its counters written through the fiche), `GET /reservations/:id/overflow-link` |
| Studio | `server/src/studio/lodgingSubject.js`, `server/src/plugins/guest-app/models/lodgingsModel.js`, `server/src/plugins/guest-app/studio/engine.js` | T | `overflowLodgingId` and `overflowDescription` on the « Couchages » screen, stored with the lodging's values |
| plugin models | `server/src/plugins/guest-app/models/overflowLinksModel.js` | C | `guest_overflow_links` |
| guest PWA | `server/src/plugins/guest-app/apps/guest/src/components/OverflowCard.jsx` | C | « Option : l'Annexe » card of the « Voyageurs » page; `server/src/plugins/guest-app/apps/guest/src/pages/PartyPage.jsx` (T) holds its switch and persons, `server/src/plugins/guest-app/apps/guest/src/pages/BedPlanPage.jsx` (T) its extra tab |
| GuestFlow client | `client/src/plugins/guest-app/OverflowLinkLine.jsx` | C | « Fiche liée » / « Séjour principal » line of both fiches (slot `reservation.arrivalLine`) |

### 4.2 Client side

Guest PWA (`server/src/plugins/guest-app/apps/guest/src/`):

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| pages | `server/src/plugins/guest-app/apps/guest/src/pages/PartyPage.jsx` | C | « Voyageurs »: counts, steppers, server quote, non-refundable notice + box, online payment |
| pages | `server/src/plugins/guest-app/apps/guest/src/pages/BedPlanPage.jsx` | C | « Couchages »: counter, floors, tap cycle (local draft started from the stored assignment), « Plus de voyageurs que prévu ? », cots, message, footer, validation |
| components | `server/src/plugins/guest-app/apps/guest/src/components/BedPlanFloor.jsx` | C | Draws one floor: rooms and beds by type, occupants, annotations, accessible bed buttons |
| components | `server/src/plugins/guest-app/apps/guest/src/components/BedsCard.jsx` | C | Home card « Couchages » (server sentences) |
| components | `server/src/plugins/guest-app/apps/guest/src/components/StayCard.jsx` | T | The party line becomes a button to « Voyageurs » |
| pages | `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx` | T | Places `BedsCard`, the post-addition notice |
| app | `server/src/plugins/guest-app/apps/guest/src/App.jsx` | T | Routes `/voyageurs`, `/couchages` |
| i18n | `server/src/plugins/guest-app/apps/guest/src/i18n/fr.json`, `server/src/plugins/guest-app/apps/guest/src/i18n/en.json` | T | Page copy |

Consumed: `PaymentChoice`, `QuantityStepper`, `Segmented`, `ErrorAlert`, `newKey` of `server/src/plugins/guest-app/apps/guest/src/components/CartBody.jsx`. The tap cycle is local UI state: the client draws the draft, the server validates and derives every count.

Studio (`server/src/plugins/guest-app/apps/studio/src/`): `server/src/plugins/guest-app/apps/studio/src/components/fields/BedPlanField.jsx` — floors → rooms → beds editor (add, retype, flag « appoint », remove, cots stepper).

GuestFlow client: `client/src/plugins/guest-app/BedPlanFicheBlock.jsx` — rule 30's block, contributed to a new slot `reservation.linenBeds` rendered by `client/src/components/reservation/OptionRow.jsx` (T) under the linen counters; `client/src/plugins/guest-app/index.js` (T) declares it.

**Rules 39-43 (2026-12-29):**

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| core Studio subject | `server/src/studio/lodgingSubject.js` | T | Declares `preview: 'bedPlan'` on the « Couchages » screen |
| plugin utils | `server/src/plugins/guest-app/bedPlan.js` | T | Floor name required from two floors only (rule 42); type `bunk3` (places, linen counts, suggestion rank); the plan as the guest reads it, shared by the guest API and the preview |
| plugin controllers | `server/src/plugins/guest-app/controllers/bedPlanController.js` | T | Uses that shared view |
| Studio | `server/src/plugins/guest-app/studio/previewModels.js` | T | `bedPlan` model: `{ kind, data, emptyLabel, tabs, activeTab, caption }`, `data` shaped like `GET /beds`, ids by position so a redraw is stable |
| Studio | `server/src/plugins/guest-app/studio/engine.js` | T | Dispatches `preview: 'bedPlan'` |
| Studio | `server/src/plugins/guest-app/studio/fieldTypes/bedPlan.js` | T | Label of `bunk3` |
| plugin utils | `server/src/plugins/guest-app/bedPlanWords.js` | T | Words of `bunk3`, fr/en |
| plugin utils | `server/src/plugins/guest-app/overflow.js` | T | Counts `bunk3` with the bunks of the overflow sentence |
| guest pages | `server/src/plugins/guest-app/apps/guest/src/pages/BedPlanPage.jsx` | T | Exports `BedPlanEditor` (`startFloor`, `onMoreTravellers`); tap cycle of any bunk |
| guest components | `server/src/plugins/guest-app/apps/guest/src/components/BedPlanFloor.jsx`, `server/src/plugins/guest-app/apps/guest/src/styles.css` | T | Draws `bunk3` |
| Studio app | `server/src/plugins/guest-app/apps/studio/src/preview/PreviewApp.jsx` | T | `bedPlan` screen: the guest editor with inert saves |
| Studio app | `server/src/plugins/guest-app/apps/studio/src/components/PhonePreview.jsx` | T | 390 px wide, scaled, for this kind |
| Studio app | `server/src/plugins/guest-app/apps/studio/src/components/fields/BedPlanField.jsx` | T | Rooms without a floor while there is one floor (rule 42) |
| Studio app | `server/src/plugins/guest-app/apps/studio/src/utils/screenValues.js` | T | `bedPlan` drafted, compared and saved (rule 43) |

Components: consumed `BedPlanEditor`, `PhonePreview`, `StudioPage`; created none. No source file added, no schema change; stored plans stay valid.

Tests (+11): server +7 — `server/src/plugins/guest-app/tests/guest-app-bed-plan-three-sleeper.unit.test.js` (4: `bunk3` counts for 1/2/3 persons and refusal of 4, suggestion, fiche line, floor name asked from two floors) and `server/src/plugins/guest-app/tests/studio-bed-plan-preview.unit.test.js` (3: the `bedPlan` model, empty plan and refused draft, drafted types against saveable types). Client +4 — guest `server/src/plugins/guest-app/apps/guest/src/__tests__/BedPlanPage.three-sleeper.test.jsx` (tap cycle 3→2→1→0); Studio `server/src/plugins/guest-app/apps/studio/src/__tests__/SubjectScreen.bed-plan-save.test.jsx` (Save enabled, plan in the payload), `server/src/plugins/guest-app/apps/studio/src/__tests__/BedPlanField.single-floor.test.jsx` (no floor name with one floor, asked with two), `server/src/plugins/guest-app/apps/studio/src/__tests__/PreviewApp.bed-plan.test.jsx` (draws the model, « Valider » sends nothing, the floor that changed is shown). Manual — Studio at 375, 900 and 1280 px, FR/EN, day/night.

Rule 44 (+1): guest `server/src/plugins/guest-app/apps/guest/src/__tests__/BedPlanFloor.bed-kind.test.jsx`; centring and alignment are measured in a browser, not in jsdom.

### 4.3 API contract (guest session auth, like the other guest routes)

| Method | Endpoint | Request | Response |
|---|---|---|---|
| GET | `/public/v1/guest/party` | — | `{ partyLabel, kinds:[{key,label,count,group}], left:{guests,babies}, capacity:{sentence,state,reachedSentence,stateSentence}, offered, payments:{canCard} }` |
| POST | `/public/v1/guest/party/quote` | `{ add:{adults,teens,children,babies} }` | `{ lines:[{label, amountCents}], totalCents, totalLabel, free, nonRefundable:{notice,accept}\|null, buttons:{card,none}, canCard }` or refusal |
| POST | `/public/v1/guest/party` | `{ add, overflowPersons?, quotedTotalCents, nonRefundableAccepted }` + `Idempotency-Key` | 0 €: `{ written:true, notice }`; above 0 €: `{ orderId, paymentUrl }` (the order line stores `terms:{acceptedAt, wording, notice}`). `PARTY_QUOTE_STALE` when the total moved, `PARTY_TERMS_REQUIRED` (400) without the acceptance above 0 €, `CARD_UNAVAILABLE` without a payment provider |
| GET/PUT | `/public/v1/guest/beds/overflow` | `{ beds, cots:{}, message }` | the linked reservation's plan and validation, like `/beds` (`BEDS_NOT_OFFERED` without a linked stay) |
| POST | `/public/v1/guest/beds/overflow/suggest` | `{ beds }` | `{ beds, cots:{} }` the overflow draft completed for the travellers still missing, like `/beds/suggest` |
| — | (section D) | `GET /party` also answers `overflow:{ offered, free, name, description, maxGuests, sentence }`; `POST /party/quote` and `POST /party` take `add` + `overflowPersons` and `nonRefundableAccepted:true` (required when the total > 0); one combined quote and one card order (`ANNEX_NOT_FREE`, `PARTY_TERMS_REQUIRED`) |
| GET | `/public/v1/guest/beds` | — | `{ floors, travellers, babies, babyBeds, cotsToPlace, cotsSurplusSentence, assignment, planChanged, suggestion, doubleHoldsOne, frozen, frozenSentence, deadline, hint }` (rooms and beds carry `note`; `suggestion` completes the stored assignment) |
| POST | `/public/v1/guest/beds/suggest` | `{ beds:{[bedId]:n}, cots:{[roomId]:n} }` (the draft) | `{ beds, cots }`: the draft kept, the free beds filled for the travellers missing (rules 22, 28) |
| PUT | `/public/v1/guest/beds` | `{ beds:{[bedId]:n}, cots:{[roomId]:n}, message }` | `{ assignment, counters, notice }` or `BEDS_INVALID` / `BEDS_FROZEN` / `BEDS_PLAN_CHANGED` |

---

## 5. Data model

- Bed plan: inside the lodging subject's values (`guest_app_subject_values`, `type='lodging'`, `instanceId=propertyId`), key `bedPlan`: `{ floors:[{ id, name, rooms:[{ id, name, cots, note?, beds:[{ id, type, extra, note? }] }] }] }`. Stable ids (generated by the server at creation) keep assignments valid across renames.
- New plugin table `guest_bed_assignments(reservationId INTEGER PRIMARY KEY, bedsJson TEXT NOT NULL, cotsJson TEXT NOT NULL, message TEXT NOT NULL DEFAULT '', planHash TEXT NOT NULL, validatedAt TEXT NOT NULL, updatedAt TEXT NOT NULL)`; `planHash` detects rule 29.
- Overflow lodging: lodging subject value `overflowLodgingId` (Studio, rule 32). New plugin table `guest_overflow_links(reservationId INTEGER PRIMARY KEY, overflowReservationId INTEGER NOT NULL UNIQUE, createdAt TEXT NOT NULL)` (rule 35); no core schema change.
- Travellers and counters live where they already are (`reservations.adults/teens/children/babies/singleBeds/doubleBeds`): no core schema change.
- **Data impact:** none on existing rows; counters change only on a guest validation, through the fiche's save path (history kept).

## 6. UI / UX

The validated mock-up is the reference for the layout and the copy (`docs/specs/guest-app-bed-plan.html`). The guest app is phone-first; on a wide screen the pages keep the app's column. Touch targets ≥ 44 px (beds included), `prefers-reduced-motion` respected, each bed a button labelled « Lit double, Chambre Verte : 2 personnes ». Studio: the editor stacks on a phone. Fiche block: read-only lines, wraps on `xs`.

## 7. Test plan

- Unit (server): see the implementation notes for the counts; `bedPlanCounters` (derivation per type, extra-bed rule 19 incl. a double held by one, refusals, suggestion); `travellersOffer` (included base → 0 €, beyond base per night with a locked price, tourist tax, capacity refusal, babies); `bedPlan` field validation; party and beds controllers (beds freeze at D-3 23:59 Paris, travellers still addable after it and during the stay, refused after the check-out, card → order → `paid()` writes, `paid_conflict`, idempotency replay, push sent for a plan new or changed and not for the same one again, no card nor page without a bed linen option, plan changed).
- Client (Vitest): `PartyPage` (steppers bounded, quote shown, button labels per payment), `BedPlanPage` (tap cycle 2→1→0, refusal when all placed, extra beds appear/disappear, validate disabled until complete, message sent), `BedsCard` states.
- Section D (unit/controller): offered only at capacity and when free every night, quote from the engine for the period, card → created on `paid()` / `paid_conflict` when taken meanwhile, « À l'arrivée » → created at once, one link per stay, push, read-only tab. Bed tap: a double refused with one traveller left, suggestion never puts one in a double, validation refuses a double with 1.
- E2E: one guest path on a demo plan — add a traveller at 0 €, assign, validate, see the counters on the fiche.
- Manual (phone): La Granja plan in the Studio, a real stay link, both pages at 390 px.

## 8. Out of scope

Converting the stay into a multi-property fiche (« Plusieurs logements ») for the overflow lodging; removing a traveller or refunding; travellers for part of the stay; names per bed; an architect's plan or picture; prices on extra beds; heating the occupied rooms only; using the plan for the platform intakes' bed guess.

## 9. Open questions

None. Settled with Adrien on 2026-12-23 (see the mock-up's « Déjà tranché ») and on 2026-12-24: travellers addable at any time within capacity (rule 2bis); no bed assignment without a bed linen option (rule 13, rule 25 withdrawn). On 2026-12-26: a double always holds 2, a bunk 1 or 2 (rule 17), button « Plus de voyageurs que prévu ? » (rule 18bis), annotations per room and bed (rule 11), additions paid online only and non-refundable with an explicit acceptance (rule 6), the overflow lodging as an option of the « Voyageurs » page with one combined total (section D), the assignment kept and a counter of the travellers left to place (rule 28).

### Implementation notes (beds, 2026-12-24)

- Routes are the guest app's public ones: `GET/PUT /public/v1/guest/beds`; the fiche block reads `GET /api/guest-app/reservations/:id/beds`. The PUT answer also carries `lines` and `hint`.
- Bed tests live in `server/src/plugins/guest-app/tests/` (`guest-app-bed-plan-counters.unit.test.js` 9, `guest-app-bed-plan-double-and-notes.unit.test.js` 6 (double of two, bunk, suggestion that keeps, annotations), `guest-app-bed-plan.controller.test.js` 11, `guest-app-bed-plan-amendment.controller.test.js` 5, `guest-app-bed-plan-demo.unit.test.js` 1, `guest-app-bed-plan-review.controller.test.js` 4, `studio-bed-plan-field.unit.test.js` 4), guest app Vitest (`BedsCard.states`, `BedPlanPage.tap-cycle` 17 (double of two, bunk cycle, refusal with « Plus de voyageurs que prévu ? » and the way back, counter, suggestion completing the draft, annotations), `HomePage.beds-card`), Studio Vitest (`BedPlanField.editor` 5), client Vitest (`BedPlanFicheBlock.fiche` 3).

### Implementation notes (travellers, 2026-12-24)

- Money routing (rewritten 2026-12-26, rule 6): card only above 0 €, recorded on the reservation for the quoted delta wherever the engine routed it (complement line, or a payment covering the balance it raised); « sur votre solde » and `PARTY_NO_CARD` are gone.
- Recording of the card when the delta is not in the arrival complement (stay with an unpaid acompte or solde): `settleCard` writes the same settled card note (`midStaySettledNotes`, key `extraGuests`) and re-states the stay, which nets the delta out of the stored acompte/solde; the balance keeps its pre-addition amount and `payment_allocations` hold a payment of exactly the quoted total on the reservation. Proved on a direct stay with an unpaid solde, a stay mid-way after its complement was settled, and a platform stay.
- A 0 € addition also writes a plugin order row (kind `party`, status `confirmed`) for idempotency and as the guest's record; it first withdraws a waiting party card order. It is excluded from staff, arrival and delivery lists, and a paid card party order is not repeated in « Ma note ». `paid()` re-checks capacity (`paid_conflict`).
- `/me` `stay.partyLabel` carries the party line (the home's party line opens `/voyageurs`); `GET /party` also answers `partyLabel`, `kinds`, `left`, `offered`. Refusals: `PARTY_QUOTE_STALE` (with the new quote), `PARTY_OVER_CAPACITY`, `PARTY_TERMS_REQUIRED`, `PARTY_STAY_ENDED`, `PARTY_NOT_OFFERED`.
- Locked price proof: `server/src/tests/travellers-offer.unit.test.js` raises the tariff after the sale; adding one adult moves `finalPrice` by exactly the supplement (+3000 cents) and the tourist tax by +450 cents, the nights stay at the sold price.
- Tests: `travellers-offer.unit.test.js` 7, `travellers-offer-card.unit.test.js` 9 (card with a shop line in the complement, late guest, unpaid balance, mid-stay after the complement was settled, platform brut, beds guard after a plan with extra beds), `guest-app-party.controller.test.js` 18, `guest-app-party-demo.unit.test.js` 1, `guest-app-bed-plan-review.controller.test.js` 4 (cots beyond the plan, atomic validation, plan-bounded party), guest app Vitest `PartyPage.add-and-quote` 10.

### Implementation notes (overflow lodging, 2026-12-26)

- The overflow lodging's figures: a dry run of `performCreate` (the fiche's create, rolled back) — stay price, lines of the options not offered, tourist tax; the linked stay is created with `depositDisabled` and `touristTaxInComplement: false` so its whole price falls before the arrival and the card payment is recorded as paid in full (`recordStayPayment`, bucket `full`). A price that leaves anything in the arrival complement makes the lodging « not free ».
- The lines name the lodging by its property name (« Annexe Granja pour 2 personnes · 3 nuits × 120 € »); the push reads « La Granja · +3 voyageurs dont 2 à Annexe Granja (399,00 € payés) ».
- The overflow tab is offered while the main stay has a bed plan; the freeze follows the main stay. The tab's read returns `doubleHoldsOne` like `/beds`, and its judgement calls `bedPlan.checkAssignment` with the linked stay's travellers: one person may take a double alone (rule 17's exception). Each tab keeps its own draft across the detour through « Voyageurs ». An overflow lodging priced 0 € is not offered (rule 38), so the combined total is always paid by card.
- Linked fiche read: `GET /api/guest-app/reservations/:id/overflow-link`. Demo mode answers the card from the configured lodging and prices nothing.
- Tests: `overflow-offer.unit.test.js` 8, `guest-app-overflow.controller.test.js` 8, `guest-app-overflow-beds.controller.test.js` 6, guest app Vitest `OverflowCard.add-persons` 5, client Vitest `OverflowLinkLine.fiche` 3.
