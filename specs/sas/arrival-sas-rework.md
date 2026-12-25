# Arrival SAS rework — « En attente », Mon séjour notices, bath page, lighter steps

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/arrival-sas-rework` |
| **Created** | 2026-12-04 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Mockup** | `docs/specs/2026-12-04-arrival-sas-rework.html` |

## 1. Context

The property arrival SAS (`client/src/plugins/sas/ReservationSasDialog.jsx`) has grown one step per feature. Since the
« Mon séjour » guest app (`specs/guest-app/guest-app.md`) took over breakfast and catering orders, the gate and the bath
booking, several SAS steps duplicate the app, and a few things the operator needs at the desk are missing:

- the caution and the arrival complement can only be « collected now » or « deferred to check-out » — there is no way to
  say « the guest will come and settle it during the stay », and nothing reminds the guest;
- the Mon séjour step carries a validity line (« Le lien vaut jusqu'au … ») and a gate keypad fallback that no longer help;
- the orders recap lists offered lines (the bath) and opens folded when everything is paid;
- an order can only be withdrawn in the SAS, and only when unpaid; nothing anywhere else;
- the bath step (`resourceScheduling`) asks to plan sessions but does not show the booked one first, and its slot list does
  not come from the engine the guest app uses (`scheduler().slotsForStay`: heat-up, retention, other bookings);
- the reservation fiche still shows the gate card while the gate now lives in Mon séjour, and the Mon séjour QR sits in a
  card far down the page;
- the guest app has no share button, its orders page is named « Mes commandes » and only lists orders;
- the J-7 email paragraph about the app is long and never says it can be shared with the group;
- the Sowel gate page (`sowel-plugin-guest-access`) has a text button « Partager l'accès », not the standard share icon.

## 2. Goal

A shorter arrival SAS that settles what can be settled at the desk, marks the rest **En attente**, and lets the guest app
remind the guest of it; one place to share and find the Mon séjour app; the bath planned in the SAS with the real planning.

## 3. Functional rules

### A. Mon séjour step (SAS)

1. The step title is « QR Code de l'application « Mon Séjour » ». Under the QR, one line says what the app is for:
   « Commander le petit déjeuner, les repas et les boissons, piloter le portail et la domotique. »
2. The validity line (« Le lien vaut jusqu'au … ») and the « Secours — code du clavier du portail » line are removed from
   this step. The « Partager » / « Copier le lien » and « Régénérer le lien » buttons stay; « QR du portail seul » stays.

### B. Caution — « En attente »

3. The caution step offers three answers: « Caution perçue », « En attente », « Non ». « En attente » replaces « Reporter
   au départ »: the data is the same (`cautionReceived = 0`, `cautionWaived = 0`), the meaning is « the guest brings it
   during the stay ».
4. A caution is **pending** when the arrival SAS is done, the caution amount is > 0, and it is neither received nor waived.
   The server derives it; no new column.
5. While pending, the guest app home shows the notice « Pensez à nous remettre votre caution » (rule 12). It disappears as
   soon as the caution is marked received or waived (SAS, fiche).

### C. Arrival complement — « En attente »

6. The arrival complement settlement buttons become: « CB / Chèque », « Payé en liquide », « En attente », « En fin de
   séjour ». « En attente » = collected during the stay; « En fin de séjour » keeps today's behaviour (merged into the
   check-out complement, `specs/sas/defer-arrival-complement-to-checkout.md`). The same choice exists on the unified
   stay + complement settlement.
7. An arrival complement is **pending** when the arrival SAS is done, the complement is > 0, not paid and not deferred to
   check-out. The departure SAS keeps recalling it (`specs/sas/recall-unpaid-arrival-complement-at-checkout.md`).
   _(Amended 2026-12-25: `pendingOf(...).complement` keeps this meaning; the deferred complement is the separate `deferred` key, rule 42, section P.)_
8. While pending, the guest app home shows « Il vous reste un complément à régler de X € ». A tap opens the detail: one
   line per item (label, quantity, amount) and the total, built by the server from the arrival complement lines, and a « Payer par carte » button (rule 30).
   _(Amended 2026-12-25: each line carries its arithmetic and its English words, rule 43, section P.)_

### D. Orders recap in the SAS

9. The « Commandes Mon séjour » step is **always open** when it appears. It lists only what the guest ordered before
   arriving: a 0 € order and an offered line (an offered bath, a gift) are not listed. If nothing remains, the step is not
   shown.
10. One line per order: delivery day and time, the items in one comma-separated line (« 2 × Petit déjeuner, 1 × Planche
    apéro »), the amount, and a status word (« Payée » / « À régler »). The order number and timeline are dropped from
    this view.

### E. Cancelling an order (operator only)

11. Any order can be cancelled by the operator, before or during the stay, from the SAS recap and from the orders page
    (`GuestOrdersPage`): a « Annuler » action with a confirmation. The guest can never cancel.
    - An order on the note (`payment = note`) is cancelled and its amount leaves the complement it was in.
    - An order paid by card is cancelled **without refund**: the confirmation says « Payée par carte : pas de
      remboursement. » The sale stays in the books as revenue (Q5, 2026-12-04): the order is cancelled for the kitchen,
      not for the accounts.
    - A delivered order can be cancelled too (the guest was mistaken after delivery is rare but real); it follows the same
      two cases.
    - `cancelReason` gains `'operator'`.

### F. Guest app notices

12. The home shows pending items as **notices**, above the highlight card, one line each, with a small red exclamation
    badge like a phone notification. Order: caution, then complement. A notice with detail (complement) opens a sheet; the
    caution notice has no detail. _(Amended 2026-12-25: a complement deferred to the check-out is a notice too, rule 42, section P.)_
13. Notices are computed by the server in `/me` (`notices: [{ kind, text, amount?, detail? }]`), from rules 4 and 7.
13bis. **No push to the guest** (revised 2026-12-04, after Q3): the guest app has no push subscription of its own (the web
    push of `specs/guest-app/pwa-push-notifications.md` is the staff's). Adrien chose the in-app notices of rule 12 only;
    they show at every opening of the app, which the guest has in hand at the SAS.
> **Sans test** — a decision not to build: nothing to test.

### G. « Ma note » page (ex « Mes commandes »)

14. The orders page is renamed **« Ma note »** (Q4, 2026-12-04). It shows two sections:
    - **À régler en fin de séjour**: every note order and every pending amount (arrival complement en attente, mid-stay
      sales on the end-of-stay complement), with the total;
    - **Déjà réglé**: orders paid by card and complements already collected, with the date.
    Cancelled orders appear struck through under their section with « Annulée ». An offered order (`payment: 'none'`, the bath
    the stay includes) is never listed in « Ma note », not even under « Commandes » (amended 2026-12-04, after 4.16.0). All amounts and totals come from the
    server (`GET /public/v1/guest/note`). _(Amended 2026-12-25: the deferred complement is in « À régler » (rule 44) and the « Réglé au départ » section is removed, section P.)_

### H. Sharing the app

15. The guest app header gets a share icon (the standard three circles linked by lines, `ShareIcon` shape). On a device with
    `navigator.share` (phone, tablet), a tap opens the system share sheet with the stay link and a short text
    (« Notre séjour au Domaine Solio : petit déjeuner, bain, portail… »). Elsewhere (computer), a sheet shows the link, a
    « Copier le lien » button and one line: « À transmettre par mail au reste du groupe. »
16. The shared link is the same stay link (same access as the person who shares it).
17. The Sowel gate page carries the same share icon (three linked circles, label « Partager cet accès »); it shares only the
    gate link. **Corrected 2026-12-05:** the page guests open (`acces.domainesolio.com`) is the Sowel core's shared-access
    visitor page (spec 181 of `mchacher/sowel`), not the `sowel-plugin-guest-access` plugin, abandoned since shared access
    moved into the core and not installed in production. The icon is proposed in `mchacher/sowel#1364` (reviewed and merged
    by Marc); the plugin change of 2026-12-04 (#4, v1.5.1) reaches no guest.
> **Sans test** — Lives in the Sowel core repository (`mchacher/sowel#1364`), outside this repository.

### I. J-7 email

18. The app paragraph becomes three short lines: what it does (« Petit déjeuner, repas, bain nordique, portail et
    domotique : tout se règle depuis votre téléphone. »), the link, and « Partagez-la avec tout votre groupe. » The stored
    wording is migrated like `migrations/migrateJ7BathLine.js` (only when it still matches the seeded text, never an operator
    edit); `specs/emails/guest-email-sequence.md` rules 38-39 are updated.

### J. Reservation fiche

19. The page bar gets a « QR Mon séjour » icon (`QrCode2Icon`, `actionsBefore`). It opens a dialog with the QR, the
    purpose line (rule 1), « Partager » / « Copier le lien », « Ouvrir » and « Régénérer le lien ». « Ouvrir » opens the
    stay's link in a new tab, so the operator sees the app exactly as the guests do; it is on the fiche dialog only, not in
    the arrival SAS step (2026-12-05). « Régénérer le lien » asks first (« Régénérer le lien ? »), as in the SAS: a click
    by mistake would cut every phone already on the app. *The « Lien Mon séjour » card
    (`StayLinkCard`) is removed from the fiche (Q6, 2026-12-04).
20. The gate card (`GateAccessCard`, slot `reservation.cards`) is removed from the fiche with all its section. The gate
    keys still work; the gate settings card in Réglages stays.

### K. Steps removed from the property SAS

21. The breakfast sale (`breakfastSale`, `breakfastMornings`) and catering sale (`cateringAsk`, `cateringItems`) steps
    are removed from the property arrival SAS: the guest orders them in Mon séjour. The `breakfast` composition step of an already booked breakfast **stays** (Q1,
    2026-12-04). The server's `sasSales.breakfast` / `sasSales.catering` and their commit
    branches go with them; the outside-booking SAS is not concerned.

### L. Bath page in the SAS

22. When the stay includes the bath (sold or offered), the SAS shows a « Bain nordique » page:
    - **booked**: day and time of each session in large type, persons, and a « Changer » button per session;
    - **not booked**: a reminder « Bain nordique non planifié » with « Planifier » and « Plus tard ».

23. « Changer » / « Planifier » opens the planning **inside the SAS page** (no new window, no route change). It is the
    guest app's bath planning, reused whole (`specs/guest-app/guest-bath-session-move.md`): the same days and slots
    (`/shop/resources/:id/shifts` → heat-up, retention, other stays' sessions, outside bookings), **the same prices**
    (the bath calendar's bands: each slot shows its `priceLabel` / `supplementLabel`, « Soirée · +15 € »), and the same
    move-and-price rules (that spec's rules 10-12: a dearer band owes the difference; a cheaper one lowers only what is
    not yet collected, never refunds what is). A slot not bookable is greyed with its reason and cannot be chosen.
    Confirming writes the session at once through the same server path (`arrivalTime` quote + move, operator flag) and
    the page goes back to the « booked » view; a supplement becomes a line of the arrival complement (it shows in the
    SAS recap), or stays offered when the operator offers it there (`OfferableLine`).
    - **The notice says where the line goes** _(2026-12-04)_: « ajouté au complément d'arrivée », or « ajouté à la note de fin de
      séjour » once the arrival complement is collected (the bucket the core service chose, `collectAt`). The server words it;
      a `PRICE_CHANGED` refusal carries it too.
    - **Warned, then moved** _(Adrien, 2026-12-04; restores the old SAS step's « Déplacer quand même », amends guest-bath-session-move
      rule 4 for the operator)_: the slots offered are the guest app's, but a session of this stay that heats or has started can be
      moved by the operator. The server refuses first with `409 SESSION_HEATING` / `SESSION_STARTED` and its words (« Le bain est déjà
      en chauffe. » / « La séance a déjà commencé. »); the page shows them with « Déplacer quand même », and the retry carries
      `force: true`. `force` lifts that regime refusal only (never slot availability, other stays, or the price re-check). A started
      session is offered the stay's free slots (the guest never sees it as movable).
    - **A first session is one block** _(Adrien, 2026-12-04)_: planning a bath not scheduled yet places ONE block of the hours left
      (2 h left = one 2 h session), judged whole by the engine (price bands, minimum usage, following-hours prices); the starts offered
      are those where the whole block fits, and the plan answer carries its `durationLabel`.
    - The operator's move withdraws the guest's waiting card payment on the same session (rule 15 of guest-bath-session-move), and the
      write requires `acceptedTotal` (`400 INVALID_INPUT` otherwise).
    - Every label of the page (day, `startLabel`, `durationLabel`, `personsLabel`) is the server's; the client computes none.

24. The slot and the price are checked again by the server when written (`409` taken meanwhile, `PRICE_CHANGED`): the
    grid refreshes and the new price is shown before a second confirm.

25. This page replaces the current `resourceScheduling` « Planifier » step for the property arrival SAS.

### M. Breakfast ordered in Mon séjour = breakfast entered in the SAS

26. The guest app breakfast sheet (`BreakfastSheet.jsx`) asks in two steps:
    1. **« Combien de petits déjeuners ? »** — a count from 1 to the party size (the server's `breakfastPersons`), with
       the mornings and the hour;
    2. the composition, with that count **N** as a hard ceiling — the « + » of a group is disabled once the group
       reaches N, so more than one per person can never be chosen (not merely shown in red):
       - **« Boisson »**: café, thé, chocolat chaud, lait — N in total at most (milk is one of the drinks, as the arrival
         SAS counts it: Q9 of 2026-12-04, amended 2026-12-05 at Adrien's request);
       - **« Viennoiserie ou céréales »**: N in total at most, viennoiseries preset to N (Q8, 2026-12-04);
       - **bread** is not asked: the server computes it, N × ½ baguette (`specs/sas/sas-breakfast-bread-and-push.md`
         rule 3), and the sheet shows it as a line;
       - an optional note (« Une précision ? »).
    Lowering N lowers every group above it to N. The server refuses any group above N (`BREAKFAST_COMPOSITION_INVALID`,
    422). The SAS step's soft hint « N à manger pour P » is reworded « N viennoiseries ou céréales pour P personnes ».
27. When the order is sold (note, free, or card once paid), the server writes the composition exactly as the SAS commit
    does: `reservations.breakfastTime` (+ the occurrences' time, `persistBreakfastTime`), `breakfastCoffee/Tea/Chocolate/
    Milk/Pastries/Cereals/Bread/Note`. The mornings and persons keep going to the breakfast option's `cardOccurrences` /
    `cardPersons` (`stayOrderLines.withBreakfast`), so the planning card, the prep popup and the serving-time push show
    it like a SAS-entered breakfast. A new column `breakfastComposedAt` marks a composition set before the SAS, so the
    SAS defaults (pastries = persons, bread = persons × ½) no longer overwrite it and the SAS step opens pre-filled.
28. The composition is one per stay (as in the SAS): a later breakfast order replaces it.
29. The staff push of a breakfast order names the mornings, the hour and the persons, like a bath booking: « Le Gîte ·
    Martin — Petit déjeuner 4 pers. sam. 6, dim. 7 à 8 h 30 (sur la note) » (`orderLabels.pushText`, channel
    `guest-orders`).

### N. Paying « Ma note » from Mon séjour

30. Once the arrival SAS is done, « Ma note » shows a filled « Régler ma note · X € » button when something is due. X is
    computed by the server: the pending arrival complement (rule 7) + the stay sales not yet settled (the mid-stay
    remaining of `specs/sas/mid-stay-notes.md` rule 9). A complement deferred « En fin de séjour » stays for the departure
    (Q10, 2026-12-04); « Ma note » lists it under « Réglé au départ ». _(Replaced 2026-12-25 by Q12, rule 44: the deferred complement is payable by card and is in « À régler ».)_ The tourist tax follows the complement that carries
    it (`touristTaxInComplementAmount` is a line of the arrival complement): paid with it when the guest pays a pending
    complement, at the departure when the complement was deferred. One open link per stay: a new tap withdraws the
    previous link (review 2026-12-04). The
    complement notice sheet (rule 8) carries the same button.
31. The button opens a Qonto basket link for exactly that amount (`basketPayments.basketLink`, as a card order). The
    server snapshots the lines and keys paid in the link.
32. When the link is paid (`applyPaidEffect` → the guest-app `paymentBasket`):
    - the pending arrival complement is marked collected by card (`settleArrivalBuckets` arrival part, date = payment);
    - the sales part is recorded as a **settled mid-stay note** (card) with the snapshotted lines — the existing register,
      journal entry and departure SAS « Déjà réglé en séjour » line follow (mid-stay-notes rules 1, 14, 20);
    - the guest app shows the gold check and the note moves to « Déjà réglé ».
33. The button is offered all stay long whenever something is due; a sale made after a payment opens a new amount due
    (mid-stay-notes rule 12) (Q11, 2026-12-04).
34. A link left unpaid expires like a card order's (30 min); nothing is marked.
35. **Everything reads as paid at once** — nothing new to maintain, the existing state does it:
    - the guest app notices (rules 5, 8) disappear, since the complement is collected;
    - the fiche shows the arrival complement collected (card, date of payment) and the note in « Encaissements en séjour »;
    - the departure SAS asks nothing for them: the arrival complement is collected (no recall), the note shows on the
      read-only « Déjà réglé en séjour » line, and the end-of-stay complement keeps only what is left (tax, deferred
      lines, later sales).
36. **The operator is told on the phone**: one push on the existing `stay-payments` channel (« Paiements en ligne
    reçus », `specs/payments/online-payment-notices.md` rules 2-3): « Note réglée en ligne · 179 € », body « Le Gîte ·
    Martin », link to the fiche. It also counts in the home's « Paiements reçus » subject.
37. **Bank reconciliation**: the paid link is **one expected receipt** (channel `link`, its gross amount, date of
    payment), grouping its parts like a « paiement unique » (`specs/accounting/qonto-bank-reconciliation.md` rule 8,
    amended: a mid-stay note settled **through a link** is a receipt; one settled on the spot still is not). The Qonto
    credit is matched by the link reference as any other link payment.
    **Known and accepted (2026-12-09):** a « Ma note » link whose basket *carried* the complement hides the paid complement
    receipt of the day (`noteLinkDays`) even if staff collected that complement another way the same day before the guest
    completed the link (the complement then flips only while pending): that day's « Paiements-En-Personne » batch cannot be
    matched to the cent and the operator links it by hand. Rare, no money lost; not worth a stored `complementSettled` field.

### O. Pending items on the GuestFlow home

38. A home attention subject **« En attente »** (severity `todo` — the home's name for a warning row, `dashboardAttention.js` `ROW_SEVERITY` — `AttentionCard`) lists every stay in progress with a
    pending caution or arrival complement (rules 4, 7), one line each: « Résa 1287 · Martin — Caution 500 € » /
    « Complément 123 € ». Actions on the line, without opening the fiche:
    - caution: « Reçue » · « Pas de caution »;
    - complement: « CB / Chèque » · « Liquide » · « En fin de séjour » — the same server paths as the SAS and the fiche
      (`settleArrivalBuckets`, the defer of `specs/sas/defer-arrival-complement-to-checkout.md`).
    A line leaves the subject as soon as it is settled, whatever the path (home, fiche, SAS, online payment). A line opens
    the fiche on click. The « Accueil » role sees the caution lines only (no amounts of complement, `receptionView`).

39. **Every « En attente » action leaves the fiche's history line** (loop r1 reservations-calendar-sas-2, 2026-12-09; payment ledger rule 76).
    « Reçue », « Pas de caution », « CB / Chèque », « Liquide » and the guest's paid note link flipping the complement write the same
    `paymentMarkEntries` line as the fiche (the model's `settleCaution` / `settleArrivalComplement`, one line per action); « En fin de séjour »
    writes the fiche's « Perçu en fin de séjour » line. A waiver reads « À recevoir → Sans caution ».
40. **A sale withdraws the open note link** (loop r1 reservations-calendar-sas-3 and -5, 2026-12-09). Whenever a sale lands on a stay
    (`extraSale.sold`), or a line moves (`extraSale.lineMoved`) or a save changes the amount due (`reservation.updated`), the stay's open
    « Régler ma note » link is withdrawn at the provider and its record closed, so the amount it was minted for — now stale — can never be
    paid (a line moving between the complement and the sales keeps the total but changes what the link settles). On a move or a save only a
    link whose snapshot (complement + sales lines) differs from what is due now is withdrawn; a sale withdraws it unconditionally; the guest taps « Régler » again for the new amount (rules 31, 34). A withdrawal that answers
    `expired` closes the record like `cancelled`; a provider error leaves it open (the next tap retries); a link paid meanwhile is left to its
    paid effect. The arrival and the departure SAS commits are saves like « Enregistrer »: each publishes `reservation.updated` once the write succeeded (loop r2 reservations-calendar-sas-r2-2), so a re-opened SAS that grows the complement withdraws the stale link, and the guest-app stock and the Google Calendar push see the write. The home « En attente » actions on the arrival complement (« CB / Chèque », « Liquide », « En fin de séjour », rule 38) are saves too (loop r3 reservations-calendar-sas-r3-1): `pendingController.settle` publishes `reservation.updated` after its write, so an open note link is withdrawn when the complement is settled or deferred; every booking of a link retired and paid anyway (`ledgerLinks.bookPaidAfterAmountChange`: complement, deposit, balance, or a `full` link) publishes it as well, because the deposit and balance branches raise the open complement when the payment falls short. The fiche's own payment marks are saves too (loop 2 reservations-calendar-sas-b1, 2026-12-09): `PATCH /api/reservations/:id/payment` (« Complément perçu », caisse interne, « En fin de séjour », note adjust / cancel, split `tenders`, undo, the Suivi financier mark) publishes `reservation.updated` after every successful write, as `pendingController.settle` does, so the open link is withdrawn (the Google Calendar push, the Google Vacation Rentals push and a Neat pass run on it like on any save; the online-payment reconciliation fiche writer emits it too, deferred past the commit). Tests: `note-link-stale.unit.test.js`, `complement-link-paid-announces-update.unit.test.js`.
41. **The « Bain nordique » page needs the guest app** (loop r1 reservations-calendar-sas-4, 2026-12-09). It plans through the guest app's routes
    (rule 25): without the guest app live it shows the booked sessions and the « non planifié » reminder read-only, with no « Changer »,
    « Planifier » or « Plus tard ».

### P. What is left to pay at the departure (approved 2026-12-25)

A complement answered « En fin de séjour » was silent everywhere: no notice in the guest app (rule 7), nothing on the departure line of the
planning. Real case: 60,40 € due for one more guest, moved to the check-out.

42. **A deferred complement is a notice too** (amends rules 7, 8, 12). Once the arrival SAS is done, a complement > 0, not collected and
    deferred shows on the guest app home like the caution, red exclamation badge included: « Il vous reste X € à régler avant votre départ ».
    The tap opens the same sheet as rule 8. It leaves as soon as the complement is collected.
43. **The sheet says why.** Each line carries its arithmetic when the server has it (« Voyageur supplémentaire — 1 × 25 € × 2 nuits »), in
    the guest's language (`labelEn`, `detailEn`). Holds for a complement « En attente » as well.
44. **Card payment of a deferred complement** (Q12, replaces Q10): the notice sheet and « Régler ma note » include it. Its payment
    collects the arrival complement alone, on the date of payment; the departure SAS then asks nothing for it.
45. **Shop purchases are information, not a reminder.** What the guest put on the note during the stay (the mid-stay remainder, rule 30)
    shows on the home as one quiet line under the tiles, no badge and no red: « Votre note : X € », opening « Ma note ». Nothing at 0 €.
46. **The departure line of the planning** carries, from the server (`departureDue: { pending, note }`):
    - `pending` > 0 → the red badge « Complément à percevoir : X € » (the arrival line's own, `planning-arrival-alerts.md` rule 4):
      the unpaid arrival complement, deferred or not, plus what the departure SAS billed and nobody collected;
    - `note` > 0 → the stay's purchases, a grey badge « Note : X € » on the closed line, never red (Q13).
    A deferred unpaid complement leaves the arrival line: the amount is written once, where it is collected. The « Accueil » role sees
    both, they are door money (`receptionView`).
47. **No more gate card on the home** (amends `specs/guest-app/guest-app.md` rule 11). « Le portail est actif » and « Votre accès au portail
    se prépare » are removed: the tile says it (« Nouveau », its preparing state). Domotique has no card of its own, only the tile's
    « Nouveau »: nothing to remove. The order and departure-eve cards stay.

## 4. Architecture

### 4.0 Section P (rules 42-47)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| reservations utils | `server/src/domains/reservations/utils/pendingStayItems.js` | T | the deferred complement and its lines, beside the pending ones (rules 42-43) |
| reservations utils | `server/src/domains/reservations/utils/stayNoteSettlement.js` | T | the deferred complement payable by card (rule 44) |
| reservations utils | `server/src/domains/reservations/utils/departureDue.js` | C | `departureDueOf` (`{ pending, note }`) and `salesOf` (the purchases left to pay), shared with `server/src/domains/reservations/utils/stayNoteSettlement.js` (rules 44, 46) |
| reservations utils | `server/src/domains/reservations/utils/upcomingArrivals.js` | T | `departureDue` on the departure row (rule 46); the deferred amount leaves the arrival line in `ReservationCard` |
| plugin guest-app | `server/src/plugins/guest-app/notices.js` | T | the departure wording, the lines' arithmetic and language |
| plugin guest-app | `server/src/plugins/guest-app/controllers/sessionController.js` | T | `/me.noteBalance` (rule 45) |
| plugin guest-app | `server/src/plugins/guest-app/controllers/noteController.js` | T | « Ma note » follows rule 44 |
| plugin guest-app | `server/src/plugins/guest-app/homeHighlight.js` | T | the two gate highlights removed (rule 47) |
| guest app | `server/src/plugins/guest-app/apps/guest/src/components/ComplementSheet.jsx`, `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx` | T | the arithmetic, the quiet note line |
| client | `client/src/components/DepartureMiniRow.jsx`, `client/src/components/ReservationCard.jsx` | T | the badges of rule 46 (`StatusBadge` through `PlanningLine`) |

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin `sas` | `server/src/plugins/sas/controller.js` | T | Drop `sasSales.breakfast/catering` from `getSas` and their commit branches; accept settlement `'pending'` |
| plugin `sas` | `server/src/plugins/sas/arrivalRecap.js` | T | « En attente » settlement in the recap plan (complement unpaid, not deferred) |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/pendingStayItems.js` | C | Derives pending caution and pending arrival complement (rules 4, 7) + complement detail lines; unit-tested |
| plugin `guest-app` | ~~`server/src/controllers/meController.js`~~ (or where `/me` lives) | T | Adds `notices` (rule 13) |
| plugin `guest-app` | `server/src/plugins/guest-app/controllers/noteController.js` | C | `GET /public/v1/guest/note`: « À régler » / « Déjà réglé » sections, totals (rule 14) |
| plugin `guest-app` | `server/src/plugins/guest-app/controllers/arrivalOrdersController.js` | T | Hide 0 € orders and offered lines; one-line item summary (rules 9-10) |
| plugin `guest-app` | `server/src/plugins/guest-app/controllers/ordersAdminController.js` + `server/src/plugins/guest-app/models/ordersModel.js` | T | `POST /api/guest-app/orders/:id/cancel` for any status; card → no refund; note → amount leaves its complement; `cancelReason 'operator'` |
| plugin `guest-app` | `server/src/plugins/guest-app/controllers/stayLinksController.js` | T | Purpose line in the payload; validity label no longer used by the SAS |
| plugin `guest-app` | `server/src/plugins/guest-app/emailContext.js` +  | T/C | New J-7 paragraph; one-shot migration of the seeded wording |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/sasStep.js` / `server/src/plugins/hourly-resources/index.js` | T | `data` serves the page (sessions with their day, hours left, `persons`); the scheduler provider now exposes `eveningNeed` / `eveningLines` (a moved session was priced at nothing without them); the commit hook is untouched and no longer fed by the arrival SAS |
| plugin `gate-access` | `server/src/plugins/gate-access/index.js` | T | No more `reservation.cards` contribution |
| plugin `guest-app` | `server/src/plugins/guest-app/controllers/ordersController.js` + `server/src/plugins/guest-app/sellable.js` | T | Breakfast composition validated (rule 26) and written on sale (rule 27) |
| `server/src/domains/catalogue/utils/` | `server/src/domains/catalogue/utils/breakfastComposition.js` | C | Limits per person, bread from persons, write like `commitArrivalSas` — shared by the SAS commit and the app; unit-tested |
| plugin `guest-app` | `server/src/plugins/guest-app/orderLabels.js` | T | Push names mornings, hour, persons (rule 29) |
| plugin `guest-app` | `server/src/plugins/guest-app/controllers/noteController.js` + `server/src/plugins/guest-app/index.js` `paymentBasket` | T | « Régler ma note » link and its paid effect (rules 30-34) |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | Arrival-complement card settlement + settled mid-stay note from a paid link |
| `server/src/database.js` | `server/src/database.js` | T | `reservations.breakfastComposedAt TEXT` |
| `server/src/domains/dashboard/utils/` | `server/src/domains/dashboard/utils/dashboardAttention.js` (+ `ctx.attention` of plugin `sas`) | T | « En attente » subject and its actions (rule 38) |
| plugin `online-payment` | reconciliation expected receipts | T | A mid-stay note settled through a link is one receipt (rule 37) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/notificationService.js` | T | « Note réglée en ligne » on `stay-payments` (rule 36) |
| plugin `guest-app` | `server/src/plugins/guest-app/controllers/arrivalTimeController.js` + `server/src/plugins/guest-app/routes/admin.js` | T | `slotDays` (the free-regime slots, shared by the guest's `shiftsOf` and the operator's reads), `adminShifts` / `adminQuote` / `adminMove` (rules 22-25); the reception is judged on its arrival-day window |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/arrivalTimeChange.js` | T | `sessionAdds` (a first session) and `author` (the history says « SAS d'arrivée ») on `quote` / `apply` |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin `sas` | `client/src/plugins/sas/ReservationSasDialog.jsx` | T | Remove breakfast/catering sale steps; caution answers; « En attente » settlement |
| components | `client/src/components/sas/SasSettlementButtons.jsx` | T | `pending` option « En attente » |
| plugin `guest-app` | `client/src/plugins/guest-app/SasStayAppStep.jsx` | T | New title, purpose line, no validity, no keypad fallback |
| plugin `guest-app` | `client/src/plugins/guest-app/SasArrivalOrdersStep.jsx` | T | Always open, condensed lines, « Annuler » |
| plugin `guest-app` | `client/src/plugins/guest-app/GuestOrdersPage.jsx` | T | « Annuler » with confirmation |
| plugin `guest-app` | `client/src/plugins/guest-app/StayAppQrDialog.jsx` | C | QR dialog opened from the fiche bar (specific: Mon séjour link); passes `showOpen` for « Ouvrir » |
| plugin `guest-app` | ~~`client/src/plugins/guest-app/StayLinkCard.jsx`~~ | removed | Rule 19 |
| plugin `gate-access` | ~~`client/src/plugins/gate-access/GateAccessCard.jsx`~~ | removed | Rule 20 |
| plugin `hourly-resources` | `client/src/plugins/hourly-resources/SasBathPage.jsx` + `client/src/plugins/hourly-resources/DayStrip.jsx` + `client/src/plugins/hourly-resources/sasBath.js` | C | Booked / not booked views + inline day strip and slot grid (replaces `SasSchedulingStep` / `SasResourceSchedulingPage`, deleted) |
| pages | `client/src/pages/ReservationPage.jsx` | T | Bar icon via a plugin slot (`reservation.barActions`) |

Guest app (`server/src/plugins/guest-app/apps/guest/src/`): `server/src/plugins/guest-app/apps/guest/src/components/BreakfastSheet.jsx` (T — composition, rule 26), `server/src/plugins/guest-app/apps/guest/src/components/NoticeList.jsx` (C), `server/src/plugins/guest-app/apps/guest/src/components/ComplementSheet.jsx`
(C), `server/src/plugins/guest-app/apps/guest/src/components/ShareButton.jsx` (C — header share icon, native sheet or copy sheet), `server/src/plugins/guest-app/apps/guest/src/pages/NotePage.jsx` (C, replaces
`server/src/plugins/guest-app/apps/guest/src/pages/OrdersPages.jsx` list; `/commandes/:id` kept), `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx` (T), `server/src/plugins/guest-app/apps/guest/src/i18n/fr.json` + `server/src/plugins/guest-app/apps/guest/src/i18n/en.json` (T).

Components consumed: `SlotPickerGrid`, `SasAnswerButtons`, `ConfirmDialog`, `FormDialog`, `PageActionBar`; guest app
`Sheet`, `Banner`. Created generic: `ShareButton` (guest app; reused by any shareable page).

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| POST | `/api/reservations/:id/sas/arrival` | settlement may be `'pending'` | as today | Rules 3, 6 |
| GET | `/public/v1/guest/me` | — | `+ notices[]`, `+ noteBalance { amount, text }` | Rules 13, 42, 45 |
| GET | `/public/v1/guest/note` | — | `{ due: {lines, total}, paid: {lines, total}, payable }` | Rules 14, 30 |
| POST | `/public/v1/guest/note/pay` | — | `{ paymentUrl }` | Rules 31-34 |
| POST | `/public/v1/guest/orders` | breakfast line `+ composition {coffee, tea, chocolate, milk, pastries, cereals, note}` | as today | Rules 26-27 |
| POST | `/api/guest-app/orders/:id/cancel` | — | `{ order, refunded: false }` | Rule 11 |
| GET | `/api/guest-app/reservations/:id/bath/shifts?resourceId=&date=&start=` | — | the guest app's `shifts` payload (days, slots, `priceLabel`, `pickLabel`; also the slots that cannot be chosen, `unavailable` + `reasonLabel`). Without `date`/`start`: the slots of a first session (`mode: 'plan'`) | Rule 23 |
| POST | `/api/guest-app/reservations/:id/bath/move[/quote]` | `{ resourceId, date, start, to, toDate, force?, acceptedTotal }` (a first session: `resourceId, to, toDate` only; `acceptedTotal` required on `move`) | quote `{ total, totalLabel, supplementNotice, bathNotice }` / `{ ok }`; `409` `SLOT_UNAVAILABLE`, `SESSION_HEATING` / `SESSION_STARTED` (+ `warning`), `PRICE_CHANGED` (+ the fresh price and its notices) | Rules 23-24 |
| GET | `/api/dashboard/attention` | — | `+ subject « En attente »` | Rule 38 |
| POST | `/api/reservations/:id/pending/settle` | `{ item: 'caution'\|'complement', mode: 'received'\|'waived'\|'card'\|'cash'\|'end' }` | updated pending list | Rule 38 |

## 5. Data model

`reservations.breakfastComposedAt TEXT` (NULL for existing rows: today's SAS defaults keep applying). `guest_orders.cancelReason` accepts `'operator'`. Pending states are derived (rules 4, 7).

## 6. UI / UX

See the mockup. Mobile: the SAS is full-screen on xs; the slot grid scrolls by day inside the page; the guest app share
sheet follows the bottom-sheet pattern. Texts impersonal and short, no internal mechanics.

## 7. Test plan

- Server unit (`server/src/tests/arrival-sas-rework.unit.test.js`): pending caution / complement derivation; notices;
  note sections and totals; cancel note order (complement decreases) / card order (no refund, sale kept in the books); bath slot
  write re-check (409); J-7 migration only on seeded text; breakfast composition limits and write-through (same columns as
  the SAS, `breakfastComposedAt` respected by SAS defaults); breakfast push wording; « Régler ma note » amount, paid effect
  (arrival complement collected + settled mid-stay note), a sale after payment reopens an amount due; after an online
  payment: notices gone, departure SAS asks nothing for the paid parts, one `stay-payments` push, one expected receipt
  matched by reconciliation; home « En attente » lines and their five actions; SAS bath move priced like the guest app
  (dearer band → complement line, cheaper → only the uncollected part lowered); breakfast groups capped at N.
- Client Vitest: `ReservationSasDialog.arrival-sas-rework.test.jsx` (steps removed, « En attente »), guest app
  `NoticeList`, `ShareButton` (share vs copy), `NotePage`.
- E2E: arrival SAS with caution and complement « En attente » → guest app shows both notices; bath change in the SAS.
- Section P: `server/src/plugins/guest-app/tests/end-of-stay-balance.unit.test.js` (notice, sheet lines FR/EN, card payment of a deferred
  complement, note line apart, no gate card), `server/src/tests/departure-due.unit.test.js` (red and note amounts, collected → none, reception role) and
  `client/src/components/__tests__/DepartureMiniRow.departure-due.test.jsx`.
- Manual at 390 / 900 / 1280.

## 8. Out of scope

Guest-side cancellation; refunds; the departure SAS beyond its existing recall; selling a bath in the SAS when the stay
has none; the outside-booking SAS.

## 9. Open questions

None. Q1–Q11 answered 2026-12-04, Q12 (a deferred complement is payable by card in the app) and Q13 (a grey badge on the departure line)
answered 2026-12-25; all folded into the rules above.

## 10. Implementation progress (2026-12-04)

Implemented: rules 1-12, 13, 14-16, 18-25, 26-41, 42-47 (section P, 2026-12-25: `pendingOf` gains `deferred`, `payableOf` includes it, `departureDue` on the departure row, `/me.noteBalance`, gate highlights removed). Rule 13bis is a decision not to push (2026-12-04); rule 17 lives in the Sowel repository (PR #4, merged 2026-12-04).

Decisions taken where the spec was silent:

- **Complement answer value.** « En attente » is sent as `complementSettled: false` + `complementPending: true` (and `arrivalPaymentMode: 'pending'` on the unified payment); `complementPending` is persisted as « not deferred » — no new column. The default answer stays « En fin de séjour ».
- **Unified payment.** The unified stay + complement settlement offers « En attente » next to its existing « Plus tard ».
- **Orders recap.** The amend endpoint (`POST /api/guest-app/orders/:id/amend`) stays for its other callers; the SAS step now offers only « Annuler ». A 0 € order and an offered line are not listed.
- **Server input of the dialog's own sales.** The dialog no longer sends `soldOptions`; the server keeps accepting the field (plugins' sales and stored sale intents ride the same path) and `getSas` no longer serves `sasSales`.
- **« Régler ma note ».** The snapshot a link was minted for lives in the guest app table `guest_note_payments`; the money logic (`utils/stayNoteSettlement.js`, SDK 2.59.0) is the core's. The arrival complement is collected through `reservationsModel.settleArrivalComplement` (the complement bucket alone, also used by the home's actions), the sales through `settleMidStayNote`. What the stay no longer asks when the payment lands is owed back (`partlyOwed`).
- **« Ma note » sections.** « À régler en fin de séjour » lists the fiche's pending complement lines and the mid-stay remainder; the « Réglé au départ » section of the deferred complement was removed on 2026-12-25 (rule 44: it is payable, so due); cancelled orders appear struck through.
- **Fiche QR.** A new slot `reservation.barActions` (data: `Icon`, `tooltip`, `Dialog`) lets a plugin add an icon to the reservation page bar; the guest app contributes the QR.
- **Reconciliation.** The existing basket receipt already makes one receipt per paid link; the complement row it flipped (same day) is skipped so it is not expected twice.
- **Mockup location.** `docs/specs/2026-12-04-arrival-sas-rework.html` (only Markdown lives under `specs/`).

**Bath page (rules 22-25), built 2026-12-04**

- **Same engine, a reservation id.** The operator routes live in the guest app's admin router (`/api/guest-app/reservations/:id/bath/…`, the precedent of the SAS « Mon séjour » and orders steps), not under `/api/reservations`: they call the guest's own `shiftsOf`, `change().quote` and `change().apply` with the evening port, so slots, prices and the move rules are not copied. The reception is allowed on the arrival day of a SAS not committed yet, like the orders step.
- **No freer rules for the operator.** A heating session moves later by one hour at most and a started one does not move, as in the guest app; the operator list only adds the greyed slots (`state: 'unavailable'`, reason « Réservé » / « Chauffe » / « Fermé » / « Passé » / « Indisponible »).
- **Writing.** The supplement is the evening difference the core's service writes as a line `evening:resource:<id>` of the arrival complement (offerable there like any line); a move to a cheaper band lowers only what is not collected. The SAS commit reads that line as already charged, so it bills no second evening. History author: « SAS d'arrivée ». No push to the team (the operator is the team).
- **First session.** A bath sold or offered with hours left (`quantity` − placed) is planned one slot at a time (the resource's slot length, shortened to the hours left), through the same slots and prices; `sessionAdds` writes it on the resource's first line.
- **The page sends no payload at the SAS commit** (no `payloadOf`), so `pluginSteps.resourceScheduling` is never sent from the property arrival SAS: the commit hook's `write` does not run and the stored sessions stay. The old picker and its tests are removed. Consequence: the per-person equipment count typed on a session (`per-person-equipment.md` rule 19) is no longer entered in the arrival SAS; it stays in the fiche's session picker.
- **Found on the way.** The hourly plugin's scheduler provider did not expose `eveningNeed` / `eveningLines`, so every moved session was priced at nothing through the registered provider; fixed in `hourly-resources/index.js`.
- **Test.** `server/src/plugins/guest-app/tests/arrival-sas-rework-bath.unit.test.js` (9) and `client/src/plugins/hourly-resources/__tests__/SasBathPage.arrival-sas-rework.test.jsx` (11).

**Section P (rules 42-47), built 2026-12-25**

- **One payable complement.** `payableOf` takes `pendingOf(...).complement || .deferred` (mutually exclusive), so « Ma note », the link and `settle` need no second path: `settleArrivalComplement` already collects the arrival part and clears the deferral. Deferring a complement to the check-out no longer withdraws an open link (the amount is unchanged and stays payable).
- **Link snapshot.** `snapshotOf` keeps the lines as `{ label, quantity, amount }` whatever the lines now carry (`labelEn`, `detail`, `detailEn`), so a link minted before this change compares equal and settles as before.
- **Sheet.** A line with an arithmetic shows `label` and `detail` (no quantity prefix); the others keep « n × label ». `detail.payLabel` is set only when the note bills more than the complement (purchases beside it); the button then reads « Régler ma note · X € ».
- **`/me`.** `corePending` also returns `payable: { total, sales }` (the note's own figures); `notices.js` words `noteBalance` from it. The line is on the home only.
- **After the review (2026-12-25).** An end-of-stay total typed by hand is never charged online: paying its lines would leave the typed amount due. The home and « Ma note » show what is left of the purchases, settled at the desk. An arrival complement typed by hand gets an « Ajustement » line, so the detail adds up to what is asked. Without the orders module (« Ma note »), the notice stays without its payment button and the quiet line is not sent (staff sell from the fiche too). A stay composed over several properties prints its complement on its first card only.
- **Departure.** `departureDue.js` (new, reservations utils) holds `departureDueOf` and `salesOf` (moved from `stayNoteSettlement.js`): `note` = the mid-stay purchases left, capped by the end-of-stay amount still due; `pending` = the rest of arrival + end-of-stay due. The « Ma note » `departure` section and its i18n are removed.
- **Arrival line.** The deferred unpaid complement is hidden in `arrivalBadges` from the existing `complementDeferredToCheckout` marker (no new server field); `ARRIVAL_COPY.complementAtCheckout` removed.
