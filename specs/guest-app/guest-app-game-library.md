# Guest app — « Ludothèque »: games to borrow or play, with their loans

| Field | Value |
|---|---|
| **Status** | Implemented — 2026-12-31 (guest-app 1.44.0), filter band and Modules switch 2027-01-01 (1.47.0) |
| **Branch** | `feature/guest-app-game-library` |
| **Created** | 2026-12-31 |
| **Author** | Adrien |
| **Related PR** | — |

---

## 1. Context

The estate lends board games, builds its own digital games and prepares escape games. The guest app says nothing of them, and nobody
knows which guest holds which box. Two features already hold the needed patterns: the estate map (illustrated cards edited in the
Studio, prepared by Claude as a recipe) and EV charging (a stay in residence picked from the home, a departure SAS step).

Public toy libraries describe a game by minimum age, players and duration, with an icon each; players rate the number of players as
their first search criterion, then the type and the duration.

## 2. Goal

A guest finds a game suited to the children present, reserves it and collects it at the reception building. The operator always knows
who holds each game, and gets it back before the guest leaves.

## 3. Functional rules

Rules marked (Qn) carry Adrien's answers of 2026-12-31 (§9). Rules marked (Pn) carry those of the same day on paid games.

### 3.A The games

1. One library for the whole establishment. A game: name (≤ 80), presentation (rich text), 1 to 10 photos in order (the first is the cover),
   type (`board`, `outdoor`, `digital`, `escape`), minimum age (0 to 18), optional maximum age, players from / to, duration (free text ≤ 20),
   copies to borrow (0 to 20), optional `https` address, price for the guest and replacement price (each optional, up to 500 €, two decimals), online or draft.
   The library is in alphabetical order everywhere, accents and case aside: by French name in the Studio and for the operator, in the displayed language for the guest. Nothing is ordered by hand.
2. What a guest can do follows two independent facts, never the type: copies > 0 → it can be reserved; an address → « Jouer » opens it in a
   new tab. An escape game may have both.
3. Name and presentation are bilingual, French required, English falling back to French.
4. Going online needs a photo, a presentation, and at least one copy or an address.

### 3.B The guest

5. Module `games`, tile « Ludothèque » (EN « Games library »), on by default, shown once a game is online. Stay, pre-arrival and
   visitor modes; not in « Mon bain ». Its switch and its place in the order are in each lodging's « Modules » screen, like every other
   module: the plugin offers it there itself, GuestFlow's lodging declaration naming no module newer than it.
6. The page shows a photo shelf, two games per row (Q1), each with its name, ages, players, duration and state: « Disponible »,
   « Emprunté », « Réservé », « Chez vous », « À jouer ici ».
7. Filters combine, apply at once and keep the scroll (Q2): « Le plus jeune a » (one age, 3 to 13, then 14 and over): a game
   matches when that age is inside its range, 14 and over matching every game without a maximum below 14; « Joueurs » (1 to 5, 6 and
   more); type (« Tout », « À emprunter » = copies > 0 except escape games, « Sur téléphone », « Escape games »). A type with no online game is not offered.
   No match: a sentence and « Effacer les filtres ».
   One band holds it all (Q8) and stays in sight while scrolling: on the left a search by name (accents, case and the kind of apostrophe ignored), on the right « Qui joue ? »,
   which opens a sheet with the players, the age of the youngest, the type only when an online phone or escape game makes it a choice, « Effacer » and
   « Voir N jeux ». A second tap on a choice removes it; a choice that would leave no game is dimmed, never blocked. Once chosen, the right side reads the
   choices (« 4 joueurs », « dès 6 ans ») with a cross that clears them and keeps the name typed; « Effacer les filtres » of the empty shelf clears everything.
8. A game opens in a sheet: photos swiped sideways and opened full screen, facts, presentation, action.
9. « Réserver » takes one free copy for the stay and names the pick-up place (Studio setting, default « Au bâtiment d’accueil »).
   Only a stay in residence (rule 14) reserves (Q3); before, the button is greyed with « À réserver dès votre arrivée ». One copy of a game per stay.
10. No limit on the games a stay holds at a time; the Studio may set one (« Jeux à la fois par séjour », 1 to 20, empty = none), reserved and borrowed together (Q6). The operator is not bound by it.
11. The guest cancels a reservation not collected yet. A reservation not collected by 20:00 the next day is released (Q5); it is judged on
    read, no task.
12. « Vos jeux » heads the page with what the stay has reserved or holds, and « À rapporter avant votre départ ».
13. Never shown to a guest: another guest's name, the number of copies.

### 3.C The loans (operator)

14. A **stay in residence** is a live reservation whose arrival SAS is done or arrival hour reached, until its departure SAS is done or its
    departure hour passed. Only those are ever proposed.
15. A line « Ludothèque » on the home, for administrators and « Accueil », shown while a game to borrow is online or a loan is open: « 1 à remettre ·
    2 chez les clients », and « Donner un jeu ».
16. « Donner un jeu »: touch the game (search by name, no free copy → greyed), touch the guest: done. The same guest's reservation becomes the loan.
    A copy reserved by someone else is not free.
17. « Remis » turns a reservation into a loan (Q4); « Rendu » closes a loan. Both act at once, and the toast offers « Annuler ».
18. Every request of a guest — a free reservation, or a paid game once ordered (rule 35) — sends one push to the staff on its own channel « Ludothèque », on by default: guest, lodging, game, amount and how it is settled.
    It opens the home's list. Opening a free online game pushes nothing.
19. A loan whose stay is over is « Non rendu », first in the list, until « Rendu » or « Retirer du stock » (one copy fewer, loan closed, after a confirmation).
20. Stock: free = copies − open reservations − open loans, checked in the transaction that writes. Copies cannot go below what is reserved or out;
    a game with an open loan, or ordered by a stay in residence, cannot be deleted. « Remis » is refused when every copy is already out (a stay extended takes back the reservation its end had released).
21. A cancelled stay releases its reservations; its loans stay open.

### 3.D The departure SAS

22. A step « Jeux à rendre » appears only when the stay holds a game: « Avez-vous rapporté ces jeux ? », each with its photo, « Pas rendu » / « Rendu ».
    Each answer is written at once.
23. The step says « Répondre pour chaque jeu avant de valider le départ. » while an answer is missing, and the server then refuses the departure (`GAMES_UNANSWERED`). « Suivant » itself stays active: it belongs to the `sas` plugin,
    which lets no step hold it, and this feature stays in one plugin. The step sits just before the recap. « Pas rendu » is an answer: a guest is never held.
24. « Pas rendu » marks the loan « Non rendu ». When the game has a replacement price, the step then asks « Ne pas facturer » / « Ajouter à la note » (Q7), an answer rule 23 waits for too. « Ajouter à la note » sells one line
    « <game> non rendu » at that price; changing the answer removes it, and « Rendu » can go back to « Pas rendu » while the copy is still free, in a reopened departure too. Without a price nothing is asked. A game brought back later is « Rendu » as usual; the money is given back by hand from the fiche.

### 3.E The Studio

25. Screen « Ludothèque » under Établissement: the total « 64 jeux », then two sections, « En ligne · 12 » and « Brouillons · 52 », always shown, whose counts follow the draft; in each, the games (thumbnail, name, free / total, price, and a globe when online, a crossed one when not; a new or renamed game takes its place once saved) and the open game. « Enregistrer » is the bar's; the phone preview shows the draft.
    The save deletes only the games removed on the screen: one imported meanwhile is kept. It is refused at « Exemplaires » when a copy left the stock while the screen was open.
26. Several photos dropped at once, reordered by dragging, reduced like the estate map's. A refusal shows on its field.
27. A game taken offline keeps its open loans, visible on the home and in the SAS; the guest who holds it still sees it.

### 3.F Games prepared by Claude

28. A recipe `.zip`: `games.json` (`format: game-library`, `version: 1`, 1 to 50 games) and `images/`. Same endpoint for « Importer » and for a Claude session signed in as an
    administrator. All or nothing, every refusal at its field.
29. An import always creates drafts, never replaces nor publishes. A name already in the library is refused at its field.
30. The library exports to the same recipe.
31. A project skill `game-library` holds the method: start from the operator's photos of the boxes, read age, players and duration on the box, write an original presentation in
    French and English, never copy a publisher's text or picture, list what is missing, import, report.
    > **Sans test** — a working method for Claude, no code.

### 3.G Paid games

32. A game with a price is paid. Its photo wears a small logo in the top corner showing the price (« 4 € », « 3,50 € », P2), on the shelf and in the sheet, named « Payant, 4,00 € » to a screen reader. A free game wears nothing.
33. The price is paid once and covers the whole stay: borrowing the game again, or playing it again, costs nothing more.
34. The sheet offers the shop's two ways to pay: « Payer maintenant » (hidden without a card provider) and « Ajouter à ma note ». They replace « Réserver ». A paid game follows rules 9, 10 and 14: only a stay in residence orders one,
    and only while the stay's note can still take a sale.
35. It is an order of the app, alone in its order as the arrival hour is, listed in « Mes commandes » and « Commandes clients »; the sale goes through the core's sale service as a line named after the game, taxed as the shop's options. On the note:
    sold and reserved in one transaction. By card: nothing is reserved nor told to the staff until the payment, 30 minutes at most; a last copy gone meanwhile makes it a paid order to refund, as in the shop. The limit of rule 10 does not refuse money already taken. A payment left unfinished is withdrawn by the game's next order, « Donner un jeu » included: only one can be paid. It sends rule 18's push,
    never a second one on « Commandes clients ».
36. The address of a paid online game is never sent to a guest who has not ordered it: the payload says only that it is played online. Once ordered, « Jouer » opens it until the end of the stay, even if the game goes offline. The game itself checks nothing.
37. A paid reservation is kept until the departure: rule 11's release does not apply. The guest who changes their mind contacts the team (P1); the operator cancels the reservation or the order, one cancelling the other: the note's line is removed,
    a card payment is refunded by hand.
38. « Donner un jeu » on a paid game the stay has not ordered asks « Ajouter 4,00 € à la note » or « Offrir ». « Annuler » in the toast removes the line too.
39. A price changed later never changes an order already taken. A demo stay simulates the order like the shop's.
40. The reception reads whether a game is « Payé », « Sur la note » or « Offert », and the price it is about to add; never the stay's other amounts.

**Edge cases:**
- Two guests take the last copy together → the second is told « Ce jeu vient d’être réservé ».
- Offline → the games read once stay readable, « Réserver » asks for the network.
- The note refuses the line (stay already settled) → nothing is reserved, handed over nor marked billed, and the refusal is shown.
- A stay cancelled → its unpaid game orders are cancelled with it, like the shop's.
- Demo stay → reserving is simulated, nothing written.
- A departure validated elsewhere, or no departure SAS → rule 19 takes over.
- Two devices answer for the same loan → the second write changes nothing.

---

## 4. Architecture

Everything lives in the `guest-app` plugin's own repository: one plugin to publish, no GuestFlow release. The slots used exist (`dashboard.status`, `sas.departure.steps`, `sasCommit.validateDeparture`,
`ctx.reception`, `ctx.pushChannel`).

### 4.1 Server side

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| plugin | `server/src/plugins/guest-app/migrations.js` | T | The two tables (§5) |
| plugin | `server/src/plugins/guest-app/games.js` | C | Pure: game validation, online refusals, guest payload |
| plugin | `server/src/plugins/guest-app/gameLoans.js` | C | Reserve, hand over, return, release, departure refusal |
| plugin | `server/src/plugins/guest-app/gameRecipe.js` | C | The recipe ↔ the library; archive reading shared with the estate cards |
| plugin | `server/src/plugins/guest-app/estateCardRecipe.js` | T | Its archive reader and media staging become shared helpers |
| models | `server/src/plugins/guest-app/models/gamesModel.js` | C | Prepared statements, both tables |
| controllers | `server/src/plugins/guest-app/controllers/gamesController.js` | C | Guest, operator and Studio operations |
| controllers | `server/src/plugins/guest-app/controllers/ordersController.js` | T | A `game` order beside the arrival hour and the travellers: paid by card, abandoned, shown |
| models | `server/src/plugins/guest-app/models/ordersModel.js` | T | `isGameOrder`; a game order prepares, delivers and stocks no article |
| plugin | `server/src/plugins/guest-app/modules.js` | T | Module `games`, prerequisite `onlineGames > 0` |
| plugin | `server/src/plugins/guest-app/studio/fieldTypes/moduleList.js` | T | Offers `games` in the lodging's « Modules » screen (rule 5) |
| studio | `server/src/plugins/guest-app/studio/fieldTypes/games.js` | C | Field type `games` |
| studio | `server/src/plugins/guest-app/studio/establishmentSubject.js` | T | Screen « Ludothèque », pick-up place, games at a time |
| routes | `server/src/plugins/guest-app/routes/public.js`, `server/src/plugins/guest-app/routes/admin.js` | T | §4.3 |
| plugin | `server/src/plugins/guest-app/index.js` | T | Push channel, SAS data and refusal, reception routes; the stays in residence of EV charging shared |

### 4.2 Client side

| App | File | T/C | Responsibility |
|---|---|---|---|
| GuestFlow | `client/src/plugins/guest-app/GameLoansHomeLine.jsx` | C | Rules 15-19, « Donner un jeu » in a `FormDialog` |
| GuestFlow | `client/src/plugins/guest-app/SasGamesStep.jsx` | C | Rules 22-24 |
| GuestFlow | `client/src/plugins/guest-app/index.js` | T | The two contributions |
| guest | `server/src/plugins/guest-app/apps/guest/src/pages/GamesPage.jsx` | C | Shelf, filters, sheet; lazy chunk |
| guest | `server/src/plugins/guest-app/apps/guest/src/components/GameFilterBar.jsx` | C | The band: search by name, « Qui joue ? » and its sheet (rule 7) |
| guest | `server/src/plugins/guest-app/apps/guest/src/App.jsx`, `server/src/plugins/guest-app/apps/guest/public/sw.js` | T | Route `/ludotheque`, offline read |
| studio | `server/src/plugins/guest-app/apps/studio/src/components/fields/GamesField.jsx` | C | List and editor |

The filters run in the browser on a list the server shaped; no stock, right or date is judged there.

**Components:** consumed `FormDialog`, `ConfirmDialog`, `StatusBadge`, `useToast` (GuestFlow), `BottomSheet`, `PhotoViewer`, `Photo` (guest), `SortableList`, `PhotoDrop`, `BilingualField` (Studio);
created generic: none; specific: the four above.

### 4.3 API contract

| Method | Endpoint | Response | Notes |
|---|---|---|---|
| GET | `/public/v1/guest/games` | `{ pickupPlace, games: [{ id, name, html, photos, kind, ages, players, duration, playable, url, price, priceLabel, ordered, state }], mine }` | Session or visitor; `state` is worded by the server; `url` only when free or ordered |
| POST | `/public/v1/guest/games/:id/reserve` | fresh list | Stay in residence; `409 GAME_TAKEN`, `GAME_LIMIT` |
| POST | `/public/v1/guest/games/:id/order` | `{ orderId, status }` or `{ orderId, paymentUrl }` | `{ payment: card \| note }`, `Idempotency-Key`; refusals of `reserve`, `CARD_UNAVAILABLE`, `SHOP_CLOSED` |
| POST | `/public/v1/guest/games/loans/:id/cancel` | fresh list | Own free reservation only |
| GET | `/api/guest-app/game-loans` | `{ summary, toHand, out, games, stays }` | Admin and reception |
| POST | `/api/guest-app/game-loans` | fresh view | `{ gameId, reservationId, billing }`; `billing` (`note`, `free`) required for a paid game not ordered yet |
| POST | `/api/guest-app/game-loans/:id/:action` | fresh view | `hand`, `return`, `missing` (`{ bill }`), `cancel`, `undo`, `scrap` (admin) |
| POST | `/api/guest-app/games/import` | `201 { games }` / `422 { errors }` | Admin; drafts |
| GET | `/api/guest-app/games/recipe` | `.zip` | Admin |

## 5. Data model

`guest_games`: `id`, `name`, `body` (bilingual JSON), `mediaIds` (JSON), `kind`, `minAge`, `maxAge`, `minPlayers`, `maxPlayers`, `duration`, `copies`, `url`, `priceCents`, `replacementCents`, `sortOrder` (no longer read, rule 1),
`published` (default 0), `createdAt`, `updatedAt`.
`guest_game_loans`: `id`, `gameId`, `reservationId`, `status` (`reserved`, `out`, `returned`, `cancelled`), `reservedAt`, `outAt`, `missingAt`, `closedAt`, `orderId`, `billing` (`card`, `note`, `free`),
`saleRef`, `replacementRef` (the note's lines, by stable key), `lastGesture` (`hand`, `gift`, `return`: what « Annuler » of the toast takes back, once). A paid game with no copy is known by its order alone. Index on `(gameId, status)`.
New tables only, idempotent; no existing row changes. Both join the list erased with the plugin's data.

## 6. UI / UX

Interactive mock-up: `docs/specs/guest-app-game-library.html` (the phone, the home, the SAS, the Studio and the open questions, linked together).

- Guest: two columns on a phone, three from 900 px, four on a desktop; one sticky band for the name and « Qui joue ? », the same width as the shelf (mock-up `docs/specs/guest-app-game-library-filters.html`); the sheet becomes a centred dialog from 900 px.
- Home line: buttons under the text on a phone; the dialog is full screen on `xs`; « Remis » / « Rendu » are 44 px high.
- SAS: « Pas rendu » left, « Rendu » right, under the game on a phone.
- Studio: the list and the open game side by side from 1 100 px, each scrolling on its own in the height of the screen, so that the last game of a long list opens in view; stacked below, where choosing a game brings its editor to the screen. Empty: « Aucun jeu » with « Ajouter un jeu ».
- No page is added to GuestFlow, so no `PageActionBar`.

## 7. Test plan

- Server: validation and online refusals; stock under concurrent reservations; the limit; release at 20:00 (summer and winter time); who is in residence at each bound; the departure refused then accepted; a stay over; a cancelled stay; reception
  allowed and refused routes; no other guest's name in the guest payload; import all-or-nothing, duplicates, hostile archive; export then import.
- Money: an order by note and by card; the last copy gone before the payment; a late payment; the replay of an order; the line removed when cancelled, undone, or answered otherwise in the SAS; a settled stay refused; an unfinished card payment withdrawn; a line settled mid-stay kept; the address absent from the payload until ordered;
  one push per request; the VAT of the line equal to an option's.
- Studio: the lodging's « Modules » offers the library, read and saved; « Mon bain » does not.
- Guest: the search by name (accents, case), each filter and their combination, the cross and « Effacer les filtres », bounds of an age range, empty result, each state of the action, offline.
- GuestFlow: give in two touches, undo, a guest gone meanwhile; the SAS step hidden, waiting, answered.
- Order: accents, case, numbers; each language of the guest; a new game still open once saved. Counter: after a game goes online, then is removed.
- Studio: each game opens from its top; refusals on their field, photos reordered, copies below the loans.
- E2E: a guest reserves, the operator hands over, the departure SAS gets it back; a paid game added to the note.
- By hand: a phone at ≤ 600 px, in the guest app and on the home.

## 8. Out of scope

- Deposit, a price per day or per hour, automatic card refunds, a paid game in the shop's cart, reminders by e-mail or push to the guest, ratings, waiting list, a loan to « Mon bain » guests, bar codes, the inventory of a box's pieces.
- The digital and escape games themselves: the library only links to them.

## 9. Open questions

None.

### Resolved (2027-01-01, Adrien)

- **Q9** The Studio counts the games, in two sections, online and drafts, each game with its icon; the alphabetical order replaces the manual one, in the Studio and in the guest app.
- **Q8** The filters: one band, the search by name beside « Qui joue ? »; no « Temps de jeu » filter. The library's switch is in « Modules » (rule 5).

### Resolved (2026-12-31, Adrien)

- **Q1** Photo shelf. **Q2** Age, players and type. **Q3** During the stay only. **Q4** The operator marks it on handing over.
- **Q5** A reservation never collected is released the next day at 20:00.
- **Q6** No limit by default, set in the Studio. **Q7** The SAS proposes the replacement price.
- **P1** A guest who gives up a paid game already ordered contacts the team, as in the shop. **P2** The logo shows the price.
- Added by Adrien: paid games, settled as in the shop, with a small logo; a notification on the staff's phones at each request.
