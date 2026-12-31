# Guest app — « Préparer votre séjour »

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/guest-app-prepare-stay` (this spec); the code goes in the `guest-app` plugin's repository, same branch name |
| **Created** | 2026-12-31 |
| **Author** | Adrien |
| **Related PR** | plugin [#19](https://github.com/adn-dev-adrien/guestflow-plugin-guest-app/pull/19), published as guest-app 1.46.0 on 2026-12-31 |
| **Summary for decision** | [`docs/specs/guest-app-prepare-stay.html`](../../docs/specs/guest-app-prepare-stay.html) |

---

## 1. Context

- Before arriving, guests ask what is on site and what to pack. The J-7 and J-2 e-mails say part of it (luggage, coffee machine); the listings promise a
  « kit de démarrage offert » that neither the e-mails nor the app describe.
- The app's home says nothing about packing. Its « Venir au domaine » card (`guest-app-come-to-estate.md`) shows from J-2.
- The app has no web push to guests: a guest « notification » is a home card (`guest-app-come-to-estate.md` rule 1).

## 2. Goal

In the days before the arrival, the guest reads in the app what is waiting in the lodging and what to bring. The operator writes every word in the Studio,
per lodging. The card gives way to « Venir au domaine » two hours before the arrival.

## 3. Functional rules

1. The notification is a home card, « Préparer votre séjour ». No web push.
   > **Sans test** — a choice of channel: the card itself is judged under rules 2 to 9, and no push is sent because no code sends one.
2. It shows **from the booking** to a `preArrival` or `stay` session of a live stay. The operator may enter a number of days instead (`daysBefore`, 1 to 30, empty by
   default = from the booking): it then shows from J-N 00:00 Europe/Paris.
3. It goes **H hours before the planned arrival** (`hoursBefore`, 0 to 24, 2 by default; a real duration, DST-safe). At exactly that instant it is gone.
   The planned arrival is the stay's own hour: the one the guest gave, else the lodging's check-in time, else 15:00. When it changes, the end follows.
4. An arrival already validated (SAS, or check-in ticked) ends it at once.
5. « Venir au domaine » keeps its own window (J-2): the J-2 e-mail opens the app on it, and a guest far away leaves well before H-2.
   > **Sans test** — nothing changes here: that window belongs to `guest-app-come-to-estate.md` and its own suites.
6. The card holds the title, one sentence (`intro`) and a button, « Voir la liste », which opens a sheet with up to three titled lists: « Sur place »,
   « À emporter », « Bon à savoir ». An empty list is not drawn.
7. Texts are French and English. A line without English shows its French.
8. No line in any list → no card, whatever the switch says. The plugin ships no text: lodging facts are the operator's.
9. The server decides; `/me` carries the card or not (`prepareStay`). It works offline from the cached `/me`.
10. A demo session shows it in its before-arrival moment, whatever the dates.
11. Outside bath sessions (« Mon bain ») do not have it.

### The order of the home's cards

14. **A newer card is above the older ones.** This holds for every card above the tiles: the notices (one block), the arrival hour, « Venir au domaine »,
    « Préparer votre séjour », « Couchages », « Pour bébé », the running charge, the nordic bath to schedule (one entry per bath). What sits under the tiles (the note's balance,
    a bath already scheduled or offered, the highlight) and the tiles do not move.
15. A card is as new as the first time the stay's app showed it: the server keeps that instant per stay and per card, so every phone of the party sees the same order. A card
    that went and comes back is new again. A change inside a card (its text, its state) does not move it.
16. Cards first shown together keep the default order: notices, arrival hour, « Venir au domaine », « Préparer votre séjour », « Couchages », « Pour bébé », charge, bath.
17. The server gives the order (`/me` → `cardOrder`, an array of keys, newest first); the app only follows it, and falls back to the default order without it (cached `/me`).
18. A demo session and a visitor store nothing and get the default order. « Mon bain » is unchanged. A deleted stay takes its rows with it.
    A failure to store never breaks `/me`: the default order is served.

### Studio

12. The module « Préparer votre séjour » (on by default, no tile) switches the card per lodging, in the « Modules » screen. GuestFlow's lodging declaration
    names no such module: the plugin offers it wherever a lodging is offered « Venir au domaine ».
13. Each lodging gets a screen « Avant l'arrivée »: the two durations, the sentence, and the three lists (20 lines at most each, 200 characters at most per
    text, French required). Refusals are said under the field, in the server's words. The screen has no phone preview: the sample home is a
    running stay, where the card never shows.

**Edge cases:**
- Booked less than H hours before the arrival → never shown.
- Arrival hour moved later after the card went → it comes back until the new H-2.
- A line that depends on the booking (towels) is worded for both cases; the card has no per-booking condition.

## 4. Architecture

### 4.1 Server side (`guest-app` plugin repository)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| utils | `server/src/plugins/guest-app/prepareStay.js` | C | Pure: window (rules 2-4) and card view (rules 6-8) |
| utils | `server/src/plugins/guest-app/modules.js` | T | The `prepareStay` module, card only |
| studio | `server/src/plugins/guest-app/studio/fieldTypes/moduleList.js` | T | Offers the module to every lodging (rule 12) |
| studio | `server/src/plugins/guest-app/studio/placeScreens.js` | T | The « Avant l'arrivée » screen, from the existing `number`, `bilingualText` and `rows` fields |
| models | `server/src/plugins/guest-app/models/lodgingsModel.js` | T | Reads and saves the values of the screen |
| controllers | `server/src/plugins/guest-app/controllers/sessionController.js` | T | `prepareStay` on `/me` |
| wiring | `server/src/plugins/guest-app/index.js` | T | Builds the card from the stay, its marks and the lodging |
| models | `server/src/plugins/guest-app/models/homeCardsModel.js` | C | First instant each card was shown, per stay (rules 15, 18) |
| migrations | `server/src/plugins/guest-app/migrations.js` | T | The table `guest_home_cards` |

### 4.2 Client side (guest app, in the plugin)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| components | `server/src/plugins/guest-app/apps/guest/src/components/PrepareStayCard.jsx` | C | The card and its sheet |
| pages | `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx` | T | Draws the cards above the tiles in the order of `cardOrder` |

**Component reuse:** consumed `BottomSheet`, the « Couchages » card's styles; the Studio needs no new component (`RowsField`, `BilingualTextField`, `NumberField`).
`docs/architecture/model.mjs` is updated if it maps the new files.

### 4.3 API

`GET /me` gains `prepareStay` (absent when nothing shows): `{ eyebrow, title, text, action, sections: [{ key, title, lines: [string] }] }`, in the session's language.
It also gains `cardOrder: [string]` (rule 17).

## 5. Data Model

One table, `guest_home_cards(reservationId, cardKey, firstShownAt)`, key `(reservationId, cardKey)`, created by a plugin migration; existing stays start with no row, so their cards
keep the default order at the first read. The screen's values live in the lodging's existing `guest_app_subject_values` JSON, key `prepareStay`:
`{ daysBefore, hoursBefore, intro: { fr, en }, onSite: [{ fr, en }], toBring: [{ fr, en }], goodToKnow: [{ fr, en }] }`.

## 6. UI / UX

- Card: the « Couchages » card's form. One button, 44 px high at least.
- Sheet: the app's `BottomSheet`, three headed lists, scrolls inside itself on a small phone.
- Studio on a phone: the French and English of a line stack, as `RowsField` does today.

## 7. Test Plan

- Unit (`server/tests/guest-app-prepare-stay.unit.test.js` in the plugin): shown from the booking; with a number of days, opens at J-N 00:00 Paris; gone at exactly H-2; follows a changed arrival hour; gone once the
  arrival is validated; empty lists → no card; English falls back to French; module off; demo.
- Unit: the Studio screen saves and reads back, refuses a missing French text and a duration out of range.
- Unit (`server/tests/guest-app-home-card-order.unit.test.js`): together → default order; a later card goes first; gone and back → first; two stays do not mix; demo stores
  nothing; a storage failure serves the default order.
- Guest app: the card and its sheet; absent without `prepareStay`; the home follows `cardOrder`, and the default order without it.
- Manual: Studio then app, at phone and desktop width, light and night.

## 8. Out of Scope

- A real push to guests; per-booking conditions on a line; ticking lines off; changing the J-7 and J-2 e-mails.

## 9. Open Questions

None. **Resolved 2026-12-31 (Adrien):** short card and sheet; « Venir au domaine » stays from J-2; « Préparer votre séjour » from the booking (over « 7 days »);
newer cards above older ones, for every card of the home; Nespresso Original in both lodgings; the kit's content below; the bath mat goes with the bed linen, not in the kit.

## 10. Texts to enter in the Studio after installation

The plugin ships none of them (rule 8).

| List | La Granja | L'Estiva |
|---|---|---|
| Intro | Voici ce qui vous attend à La Granja, pour préparer vos valises tranquillement. / Here is what awaits you at La Granja, so you can pack with peace of mind. | Voici ce qui vous attend à L'Estiva, pour voyager léger. / Here is what awaits you at L'Estiva, so you can travel light. |
| Sur place | Une machine Nespresso, à capsules Original. / A Nespresso machine, for Original capsules. | the same |
| Sur place | Une grande cafetière familiale à filtre, pour le café moulu. / A large family filter coffee maker, for ground coffee. | — |
| Sur place | Un petit cadeau de bienvenue. / A small welcome gift. | the same |
| Sur place | Un kit pour démarrer, côté cuisine : liquide vaisselle, éponge, tablettes pour le lave-vaisselle, torchon à vaisselle, sacs poubelle, sac de cuisson pour le four. / A starter kit for the kitchen: washing-up liquid, sponge, dishwasher tablets, tea towel, bin bags, oven cooking bag. | the same without the dishwasher tablets and the oven bag |
| Sur place | De quoi préparer les premiers repas : capsules de café, filtres à café, sel, poivre et huile. / Enough for the first meals: coffee capsules, coffee filters, salt, pepper and oil. | the same without the filters |
| Sur place | Du savon et un torchon pour les mains, et du papier toilette. / Hand soap, a hand towel and toilet paper. | the same |
| Sur place | Les lits faits à votre arrivée, draps compris, et le tapis de bain. / Beds made up for your arrival, linen included, and the bath mat. | the same, with « des couvertures supplémentaires » / « extra blankets » |
| Sur place | Four, lave-vaisselle, très grand réfrigérateur, appareil à raclette, pierrade et grille-pain. / Oven, dishwasher, very large fridge, raclette grill, hot stone grill and toaster. | Plaque de cuisson, micro-ondes, réfrigérateur et plancha. / Hob, microwave, fridge and plancha griddle. |
| Sur place | Machine à laver, fer à repasser et sèche-cheveux. / Washing machine, iron and hairdryer. | Eau chaude et électricité. / Hot water and electricity. |
| Sur place | D'octobre à mars, le bois pour la cheminée est fourni. / From October to March, firewood is provided. | — |
| À emporter | Vos serviettes de toilette, sauf si vous les avez réservées avec nous. / Your bath towels, unless you have booked them with us. | the same |
| À emporter | Maillots de bain et serviettes pour le bain nordique, et pour la piscine en saison. / Swimwear and towels for the Nordic bath, and for the pool in season. | the same |
| À emporter | Des chaussures fermées pour les sentiers. / Closed shoes for the paths. | the same |
| À emporter | Du café moulu ou des capsules Original pour la suite du séjour. / Ground coffee or Original capsules for the rest of your stay. | without « Du café moulu ou » |
| Bon à savoir | Pour un bébé, le lit et son linge se demandent dans l'application. / For a baby, a cot with its linen can be requested in the app. | the same |
| Bon à savoir | Pour alléger vos courses, des produits locaux se commandent dans la Boutique. / To lighten your shopping, local products can be ordered in the Shop. | the same |
| Bon à savoir | Le wifi est gratuit. / Wifi is free. | Pas de wifi, mais le réseau mobile passe sur tout le domaine. / No wifi, but there is mobile coverage across the estate. |
| Bon à savoir | — | Le parking est à 300 mètres : le dernier bout se fait à pied. Un sac souple se porte mieux qu'une valise à roulettes. / The car park is 300 metres away and the last stretch is on foot. A soft bag is easier to carry than a wheeled suitcase. |
