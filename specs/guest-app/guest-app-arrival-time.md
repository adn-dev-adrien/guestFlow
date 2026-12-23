# Guest app — the guest sets the arrival time

| Field | Value |
|---|---|
| **Status** | Implemented 2026-12-03 (server lots 1-5, 7; guest app lot 6); rules 1-3, 5, 8, 16 and §8 amended 2026-12-23 |
| **Branch** | `feature/guest-app-arrival-time` |
| **Created** | 2026-12-03 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary for decision** | [`docs/specs/2026-12-03-guest-app-arrival-time.html`](../../docs/specs/2026-12-03-guest-app-arrival-time.html) — interactive mock-up and the choices of §9 |

---

## 1. Context

- The J-2 e-mail asks « Pouvez-vous nous dire vers quelle heure vous pensez arriver ? Un simple mot en réponse à ce mail
  suffit. » (`guestEmailSequenceTemplates.js` `J2_BODY`). The operator reads the reply and types the hour on the fiche.
- `reservations.checkInTime` is the planned arrival: the planning, its alerts, Google Calendar, the gate key (3 h before,
  `stayWindow.js`), the fiche lock (`hasStayStarted`) and the guest app's own phases all read it.
- An hour earlier than the lodging's `defaultCheckIn` adds the automatic option `early_check_in`, priced by the engine
  (`timedOptions.js`); at 10:00 or before, the stay also takes the previous night (`occupancy.js`).
- The shop refuses to sell that option (`sellable.js` `AUTO_TIMED_REFUSAL`): nothing lets a guest change the hour.

## 2. Goal

From two days before the arrival until they are welcomed, the guests say and change their arrival time in the app, know the
surcharge of an early arrival before accepting it, and pay it as they pay a shop order; the operator is told on their phone.

## 3. Functional rules

### 3.A The home card

1. _(amended 2026-12-23 by `specs/guest-app/guest-app-early-late-booking.md` rules 1-2: one « Vos horaires » card, from the day the app shows the stay until the eve of the departure at 20:00)_ An **arrival card** shows on the home, in the bath card's form, right under the stay card and above the bath card, from
   **J-2 00:00** (Europe/Paris), for a `preArrival` or `stay` session of a live stay.
2. _(amended 2026-12-23 by `specs/guest-app/guest-app-early-late-booking.md` rule 4: only the arrival part goes with the SAS; the departure part stays)_ It goes as soon as the arrival SAS is validated: `arrivalSasDoneAt` set, or the check-in box ticked (`checkInDone`), the two
   marks `isArrivalValidated` already reads. An arrival that was never validated drops the card the day after `startDate`.
3. _(amended 2026-12-23 by `specs/guest-app/guest-app-early-late-booking.md` rule 3: the states and their words are those of the one card)_ Two states: **to say** (the guest never answered: « À quelle heure pensez-vous arriver ? » — amended 2026-12-04 by specs/guest-app/guest-app-feedback-4-14.md rule 15, EN « What time do you expect to arrive? » —, « Indiquer l'heure ») and **said**
   (« Arrivée prévue à 18 h », « Changer l'heure »). The hour shown is always the fiche's: the operator's change shows at once.
   An awaited card payment shows « Arrivée à 14 h en attente de paiement », with « Reprendre le paiement ».
4. The card is not a module to switch on: it shows wherever the guest app is on for the lodging.

### 3.B The times offered

5. _(amended 2026-12-23 by `specs/guest-app/guest-app-early-late-booking.md` rules 7-8: the early range starts at `properties.earliestCheckIn`, or the previous departure plus the cleaning when the previous night is booked; the threshold hour alone is a full night)_ The server lists every 30 minutes between the **lodging's own settings**, never a figure written in the app:
   - *included*: from `properties.defaultCheckIn` to the lodging's latest arrival (rule 6);
   - *early*: from the early option's « Seuil nuit complète » (`autoFullNightThreshold`) to `defaultCheckIn`, with its surcharge, only
     when the lodging's `early_check_in` option is on. The threshold hour is offered and costs the full night.
   - anything else is not listed. No « evening before » deadline: the settings and the availability decide (Adrien, 2026-12-03).
5bis. **The fiche's own hour is always confirmable**, even off the half-hour grid or already past: it is listed as the current one
    (`current: true`), with no surcharge change, and confirming it writes nothing.
6. **Latest arrival**: GuestFlow has no such setting today (checked 2026-12-03: `defaultCheckIn`, `defaultCheckOut`, `cleaningHours` and the
   timed options only). A field « Arrivée au plus tard » is added to each lodging, beside its default times (`properties.latestCheckIn`,
   17:00 by default — the lodging's default arrival when that is later, _amended 2026-12-03, `guest-bath-session-move.md` rule 15_). Later, the sheet says to call, with the contacts.
7. Inside these bounds an hour the previous departure + `cleaningHours` forbids, or that takes a previous night already sold, is not
   listed. The judge is `reservationsModel.validateAvailability`, never a second copy. When it removes hours, the sheet says « Logement
   disponible à partir de 14 h ce jour-là » and names no one.
8. _(amended 2026-12-23 by `specs/guest-app/guest-app-early-late-booking.md` rule 12: the arrival part is closed once the SAS is done and on the eve of the departure)_ A time already past on the arrival day is not offered. A guest who is late (their hour has passed, arrival not validated) can
   still choose a later one, free, never a sale.
9. **Multiple stays and privatizations** are handled like any other:
   - the included hour is the event's own clock (earliest `defaultCheckIn` of the chosen properties, of the domain for a
     privatization: domain-privatization rules 8, 8bis, multi rule 21);
   - the latest hour is the earliest of the included properties' latest arrivals, so every property can be met;
   - an early hour must be free on **every** property of the composition (`availability.judge`), its threshold is the latest of theirs;
   - one surcharge for the whole stay, the engine's composed one (composed-stay-shared-options rules 3-4), never one per property;
   - one card, one answer, one push, naming the stay (« La Granja et Aventura Lodge », « Domaine entier »);
   - the guest app's and the gate's windows start from that same clock: the stay composer answers `defaultCheckInOf` (the earliest default check-in of
     the domain, or of the chosen properties), read by the stays readers of both plugins; with the plugin off the lead's own applies.

### 3.C Surcharge and payment

11. The surcharge is the engine's, quoted by the server on the stored stay (same seam as `extraSale.quote`: nights read as stored,
    only the difference counted). The client computes nothing. No rate is copied in the app.
12. A change with nothing to pay is written at once.
13. A change that costs something shows the old and new times, the amount and « Accepter et payer », then the app's one
    `PaymentChoice`: card (first), or « sur la note » (the arrival complement). Same conditions as a shop order: a card only with an
    active provider, terms asked only if owed, the same ceiling.
14. **On the note**: the hour and the surcharge are written in one transaction, the line in the arrival complement
    (`inComplement`), on a platform stay too. **Only the line this gesture sells goes there**: an early line the stay already stores keeps its
    routing (acompte, solde or complement) and is re-priced where it sits, so the difference alone is asked — by the engine's own routing, in the
    arrival complement once the bucket it sat in is collected — and the money already collected is never asked again nor lowered. Nothing is
    re-routed when the hour is unchanged (a bath moved alone, the hour kept), and an early option the stay does not store (enabled after the
    booking) is neither pulled in by such a move nor moves the balance; an hour change that does sell it bills it in full, into the complement.
15. **By card**: nothing changes before the payment. The order row (`guest_orders`, 30 minutes) carries the hour; when paid, the hour is
    judged and priced again, then written with the surcharge already paid. No longer possible or dearer → `paid_conflict`, refund
    obligation of origin `orderConflict`, push to the staff, exactly the shop's rules 35-36. Abandoned or expired → the hour is
    unchanged. A second change while a payment is awaited withdraws that link first — **any successful change does, the free and the note ones too**
    (a bath moved alone and an hour change withdraw each other only on a session both touch). A card payment that contains no early surcharge (an
    evening difference alone) never sets `earlyArrivalDueTime`. A bath moved alone by card says so in its snapshot (`bathOnly`): it is worded as a
    bath move everywhere (order line « Bain 17 h → 18 h », the link's line, the confirmation, the push « Séance déplacée »), never shows on the
    home's arrival card, and at payment it writes the **fiche's hour of that moment**, not the one read at the quote. A `paid_conflict` arrival
    order shows in the staff's orders list (« Payée · à rembourser », « Arrivée à 14 h ») and its push says « heure ou séance plus disponible ».
16. _(replaced 2026-12-23 by `specs/guest-app/guest-app-early-late-booking.md` rule 16: lowered or cancelled hours are refunded until J-2 before the arrival; from J-2 the paid hours stay due and nothing is refunded)_ **From early to another hour**: earlier → only the difference is charged. Later → accepted, and **a surcharge paid is never refunded**
    (Adrien, 2026-12-03). Said before paying: « Supplément non remboursable, même en cas d'arrivée plus tardive », and again on the later
    change. The app opens no refund. Why not automatic: GuestFlow calls no refund API (`reservation-refunds.md` rule 4); the
    Mollie token is read-only, and a paid Qonto link is refunded by hand from the provider's space. A surcharge on the note is
    unpaid: lowered or removed by a later hour until the evening before, due from the arrival day 00:00. **Collected where it sits counts as
    paid**: a surcharge collected in the acompte, the solde or the arrival complement is kept by a later (or lower) hour exactly as a card-paid one
    (`earlyArrivalDueTime` = the billed hour), the answer is a total of 0 — never `OVERPAID`, never a refund. Keeping a paid line under an hour that no longer calls for it is this spec's change to the engine-derived line: it is kept as a sold, collected line, never re-derived away.
17. A surcharge the operator offered stays offered; a fiche whose arrival complement was typed by hand
    (`COMPLEMENT_OVERRIDDEN`) refuses a paid change with the contacts.
18. A quote whose amount moved before acceptance is refused (`PRICE_CHANGED`): the sheet asks the quote again and shows the new amount, with the
    card and the note as the server now offers them. The amount the guest is asked is never negative: a lowered hour on the note quotes
    `total: 0` (the server compares `acceptedTotal` with `max(0, change)`).

### 3.D Effects of the hour

19. **The fiche is changed**: the hour is `reservations.checkInTime` itself, written by the fiche's own save in one transaction with the
    surcharge line, so the fiche, its finances, the history (« Heure arrivée », author « Client — Mon séjour »), planning, alerts, Google
    Calendar and iCal show it at once. A bath moved with it (3.H) is written on the fiche's session too, with its history entry.
20. **The gate and the shop never open later because of an announced late hour** : the window's start reads the earlier of
    `checkInTime` and the lodging's `defaultCheckIn`, less 3 h. An early hour opens them earlier, as today.
21. The stay clock reads the new hour. Moving it later on the arrival day un-starts a stay that started by the clock alone; the
    baseline follows the existing false-start path (pricing-components rule 103), and a sale already taken keeps its moment.
22. The guest's answer is recorded (`guest_arrival_times`), so « said » survives a change by the operator.

### 3.E The operator's notification

23. Every change of hour pushes « Heure d'arrivée — L'Estiva », « Claire Morel · sam. 5 déc. · 16 h → 18 h »; an early one adds
    « Supplément 48,33 € · payé » or « · sur la note ». It opens the fiche.
24. A first answer equal to the planned hour pushes too, « Arrivée confirmée à 16 h ». Re-saving the same hour later pushes nothing.
25. A card payment pushes when paid, never before. A conflict pushes like a shop order's.
26. Its own channel, « Heures d'arrivée » (`guest-arrival-time`), on by default, switched off per user like the others.

### 3.F The J-2 e-mail

27. The sentence of §1 becomes, when the guest has a stay link of the app: « - Indiquez-nous votre heure d'arrivée dans
    l'application : {{stayAppUrl}} » (EN: « - Please tell us your arrival time in the app: … »). The link must be the app's own
    (`hasStayApp`), never the gate key's. Without the app, the current sentence stays.
28. Both sentences are editable paragraphs of the « Textes des emails » page (`arrivalTimeParagraph`, `arrivalTimeAppParagraph`).
29. **Migration**: a stored J-2 template holding the former line exactly gets the new block in its place, once, FR and EN; any other
    character of it is untouched. A template whose line was rewritten by hand is left alone.
29bis. **A J-2 rewritten by hand** (no app block, the former line absent): its one « - » line asking for the hour (« vers quelle heure »,
    « when you expect to arrive ») is kept word for word for a stay without the app and replaced by the app's sentence for a stay with it, once
    (`j2_custom_arrival_time_line_v1`), FR and EN independently. Two such lines, or none: left alone. Emptying « Arrivée — heure, par réponse » on
    the texts page also hides the kept line (Adrien, 2026-12-04: the operator's own J-2 asked « …et nous serons là pour vous recevoir. »).
30. A J-2 already prepared or sent is not rewritten.

### 3.G Demo

31. A demo session plays the card and the sheet like a real one and writes nothing: no hour, no order, no link, no push.

### 3.H The nordic bath placed before the arrival

32. When the hour chosen falls after the start of a bath session of the arrival day, the sheet says so before anything is saved:
    « Votre bain nordique est prévu à 17 h, avant votre arrivée. », and offers to move it in the same gesture.
33. **The shift rule** _(amended 2026-12-03 by `guest-bath-session-move.md` rules 1-5)_: a session moves by its regime — **free** before heating (any bookable slot of the stay, earlier,
    later or another day, same duration), **heating** later only, the same day, **at most one hour in total** counted from the first start of its heating shift (`guest_bath_shifts`,
    which records heating shifts only), **started** not at all. The server judges; the app only lists what it answers.
34. A target is listed when it also starts at or after the new arrival and passes the planning's judgement (the other bookings with turnover, the opening and service hours, the stay's
    bounds, and — for a free target — the heat-up counted from now; a heating session is not asked its heat-up again). The session itself is never in its own way. The guest's right
    to move is `bathShift.regimeOf`; the staff's lock stays `sessionMoveLock` and warns instead of refusing (`guest-bath-session-move.md` rule 8).
35. The component is the app's existing bath one, `SlotGrid`, in the sheet (day chips and slots). « Changer une séance » only asks `move-check` (refused for a started session only)
    then opens the same sheet; the move itself is `bathShift.js` and the controller's `shiftsOf`.
36. A move into a dearer band owes the evening difference, quoted and paid with the surcharge. A move into a cheaper band keeps what is collected (never refunded, never credited)
    and lowers what is not (`guest-bath-session-move.md` rules 10-12); a band already paid is not owed twice.
37. Arrival and bath move are one transaction: both or neither. By card, both wait for the payment and are judged again.
38. No target possible (arrival more than one hour after the bath, next booking, bath heating): the sheet says why and the guest may
    still give the hour, the bath unchanged; the push adds « Bain à 17 h non déplacé ». The fiche keeps such a session as stored.
39. A moved bath pushes with the hour: « Bain 17 h → 18 h ».
40. Any other delivery of an app order before the new hour is moved to the next delivery time, as after a late payment, and said so: in the
    same transaction as the change, the standing orders (`confirmed`, `paid`) of the arrival day whose `deliverAt` is before the new hour move to the
    next delivery slot (`deliveryAfterPayment`'s slots, `deliverMoved`), and the answer carries one sentence per order (`notes`), shown by the sheet's
    toast; with no slot left the order stays and the sentence says the delivery is to be arranged with the team.
41. **A lost answer is replayed**: a free or note save is answered again, with the same result, under the same `Idempotency-Key` (`guest_arrival_saves`;
    a card payment already is, by its order row).
42. **The hour the sheet saw is the fiche's**: the save carries `expectedCurrent` (the `current` of `GET /arrival-time`); another hour on the fiche
    answers 409 `CURRENT_CHANGED` with the fresh list (`details`: as the read), nothing written, and the sheet reads the hours again.
43. **A bath moved alone on a stay that has started** (the hour kept) collects its evening difference where `extraSale.collectionOf` says: the arrival
    complement, the departure's once the stay's extras are carved out (note or card), refused only when closed. A surcharge of the hour itself still
    needs the arrival complement.
44. **Without the shop module**, an arrival-hour order is still read (`GET /orders/:id`) and given up (`POST /orders/:id/abandon`), and the terms of the
    `resource` activity are still readable: these routes do not depend on `shop` for what the arrival hour needs.
45. **Demo**: a free change or a note leaves no simulated order (only a card payment does); the answered hour is kept beside the orders; a bath moved
    alone never answers the hour.
46. **Properties**: « Arrivée au plus tard » absent or blank in a save keeps the stored value, and a default arrival moved past it lifts it (it is not refused as an unsent field).
47. **A card paid for the hour the fiche already holds** _(loop-dec round 1, 2026-12-09)_: when, at payment, no bath moves and the paid hour equals the fiche's, the
    payment is judged a conflict **before** anything is written (rule 15): `paid_conflict`, « Payée · à rembourser », refund obligation, push to the staff, the
    answer not recorded. The order is never left `paid` with the money owed back.
    _(Round 3, guest-app-stay-d3)_ The guest reads the reason-free conflict sentence of guest-app rule 36 (the hour IS theirs: no « créneau plus libre »); the staff push says « heure déjà enregistrée sur la fiche, paiement non utilisé ». Test: `guest-app-conflict-wording.unit.test.js`.

**Edge cases**
- The operator changes the hour while the sheet is open → the save answers 409 `CURRENT_CHANGED` with the fresh times (rule 42).
- Two devices of one stay → the last one wins, one push each.
- Offline → the button says the connection is needed.
- SAS validated while the sheet is open → 409, « Votre arrivée est déjà enregistrée. ».
- Stay cancelled with a payment awaited → the shop's cancellation rules (72, 110).
- Dates moved under an answer → the answer no longer counts (it stores its `startDate`): the card asks again.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| plugins/guest-app | `server/src/plugins/guest-app/arrivalTime.js` | C | Pure: when the card shows, its state, the times, the FR/EN words (rules 1-8) |
| plugins/guest-app | `server/src/plugins/guest-app/controllers/arrivalTimeController.js` | C | `read`, `quote`, `save`; the paid side of its order; the push |
| plugins/guest-app | `server/src/plugins/guest-app/models/arrivalTimesModel.js` | C | `guest_arrival_times`, `guest_bath_shifts` |
| plugins/guest-app | `server/src/plugins/guest-app/bathShift.js`, `server/src/plugins/guest-app/controllers/shopController.js` | C/T | Rules 33-34: the allowed later starts of a session |
| plugins/domain-privatization | `server/src/plugins/domain-privatization/save.js`, `server/src/plugins/domain-privatization/pricing.js`, `server/src/plugins/domain-privatization/manifest.json` | T | Rule 9 if the composed save needs it; bump |
| database, models, controllers | `server/src/database.js`, properties model/controller | T | `properties.latestCheckIn` (rule 6) |
| plugins/guest-app | `server/src/plugins/guest-app/controllers/ordersController.js` | T | An order of kind `arrivalTime` routes its payment to the new controller; `orderView` names it |
| plugins/guest-app | `server/src/plugins/guest-app/controllers/sessionController.js` | T | `/me` answers `arrivalTime` |
| plugins/guest-app | `server/src/plugins/guest-app/routes/public.js`, `server/src/plugins/guest-app/rateLimiters.js` | T | The routes and their limiter |
| plugins/guest-app | `server/src/plugins/guest-app/emailContext.js`, `server/src/plugins/guest-app/index.js`, `server/src/plugins/guest-app/migrations.js`, `server/src/plugins/guest-app/manifest.json` | T | Push channel, table, minor version bump, SDK requirement |
| utils | `server/src/domains/reservations/utils/arrivalTimeChange.js` | C | Core: `options` / `quote` / `apply` of an hour change on a stored stay, on `performUpdate` and the sale pipeline |
| plugins/sdk | `server/src/plugins/sdk/createContext.js`, its version | T | Exposes it to a plugin |
| utils | `server/src/domains/reservations/utils/stayWindow.js` + its readers' selects | T | Rule 20 |
| utils | `server/src/domains/emails/utils/guestEmailSequenceTemplates.js`, `server/src/domains/reservations/utils/stayTextCatalogue.js`, `server/src/domains/emails/utils/stayContentContext.js`, `server/src/domains/emails/utils/templateTokens.js` | T | Rules 27-28 |

### 4.2 Client side

Guest app (`server/src/plugins/guest-app/apps/guest/src/`):

| File | T/C | Responsibility |
|---|---|---|
| `server/src/plugins/guest-app/apps/guest/src/components/ArrivalTimeCard.jsx` | C, specific | The home card (say / said / pending), in the bath card's form on a dawn ground; renders `/me.arrivalTime` as sent |
| `server/src/plugins/guest-app/apps/guest/src/components/ArrivalTimeSheet.jsx` | C, specific | `BottomSheet`: the hours on the `.slots` grid, then the bath step, then the surcharge step (`PaymentChoice`, `TermsAcceptance`, non-refundable notice), with a way back; every refusal of §4.3 |
| `server/src/plugins/guest-app/apps/guest/src/components/BathShiftSheet.jsx` | C, specific | `BathShiftPicker` (shared by the arrival sheet's bath step) and the « Changer une séance » sheet: session, then later start, then payment when an evening difference is owed |
| `server/src/plugins/guest-app/apps/guest/src/components/LodgingContacts.jsx` | C, generic | The lodging's contacts (`ContactBlock` with `tel:` built), for every « appelez-nous »; also the home's contacts sheet |
| `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx` | T | The card right under the stay card; « Changer une séance » keeps `move-check`, then opens the shift sheet |
| `server/src/plugins/guest-app/apps/guest/src/components/OrderCard.jsx`, `server/src/plugins/guest-app/apps/guest/src/pages/OrdersPages.jsx` | T | An `arrivalTime` order reads « Arrivée à 14 h », « Heure d'arrivée enregistrée », « Abandonner ce paiement » (home, never the cart) |
| `server/src/plugins/guest-app/apps/guest/src/services/api.js`, `server/src/plugins/guest-app/apps/guest/src/i18n/fr.json`, `server/src/plugins/guest-app/apps/guest/src/i18n/en.json`, `server/src/plugins/guest-app/apps/guest/src/styles.css` | T | The five calls, the chrome words, `.arrivalcard` / `.sum` / `.shiftbox` / `.slot.early` |

Admin client (`client/src/`): `client/src/components/property/PropertyStayTab.jsx` + `client/src/pages/PropertyDetail.jsx`: « Arrivée au plus tard ».

**Implementation notes, guest app (2026-12-03).**
- The sheet quotes (`POST /arrival-time/quote`) on « Continuer » and decides its next step from the answer alone: `bath` → bath step; a total or `termsRequired` → surcharge step; otherwise the hour is saved at once. The stay's own hour is chosen when the sheet opens, so confirming a planned hour is one tap.
- Idempotency: one `Idempotency-Key` per request body (a lost answer keeps it, a changed body gets a new one); a double tap sends once (an in-flight guard, the button disabled).
- « Changer une séance » has no quote: the shift targets carry their own `supplement` and `supplementLabel` (server change: `GET /shop/resources/:id/shifts` no longer strips them) and the terms text answers its `versionId` (`GET /terms/:activity`), so a refused `TERMS_NOT_ACCEPTED` can be ticked and sent again. The payment step reads `/shop` (`canPayCard`, `canPayNote`, `noteLabel`).
- `returnPath` is not sent: the card link always returns on `/commande/:id`.
- Tests (Vitest): `ArrivalTimeCard.states`, `ArrivalTimeSheet.times`, `.surcharge`, `.bath`, `.refusals`, `BathShiftSheet.change-session`, `OrderPage.arrival-order`; `HomePage.change-session-lock` and `BathPlanCard.states` follow the new behaviour.

### 4.3 API contract

All under `/public/v1/guest`, cookie session of a stay (`stay` or `preArrival`), every refusal in the guest's language (`{ error: { code, message, details? } }`).

```
GET  /me                       → { …, arrivalTime?: { state: 'say'|'said'|'pending', eyebrow, title, detail, time, pending?: { orderId, paymentUrl }, action: { key, label } } }
GET  /arrival-time             → { current, currentLabel, answered, times: [{ time, label, state: 'early'|'included', surcharge, surchargeLabel, fullSurcharge }], notes: [] }
                                 `surcharge`/`surchargeLabel`: what the hour adds NOW to what the stay already bills (the difference), null label when nothing; `notes`: « Logement disponible à partir de 14 h ce jour-là »
POST /arrival-time/quote       { time, bathShifts?: [{ resourceId, date, start, to, toDate? }] }
                               → { time, timeLabel, changed, total, totalLabel, canCard, canNote, noteLabel, termsRequired?: [...], nonRefundableNotice: string|null, bathNotice?: string,
                                   bath: null | { sessions: [{ resourceId, date, start, end, label, message, movable, regime, notice?, reason?, reasonMessage?, days: [{ date, label, available, reasonLabel?, slots: [{ start, end, label, state, band, priceLabel, supplement, supplementLabel?, noteChangeLabel? }] }] }] } }
POST /arrival-time             { time, bathShifts?, payment: 'none'|'note'|'card', acceptedTotal (euros), acceptedTerms?, expectedCurrent?, returnPath? } (Idempotency-Key)
                               → { time, notes?: [string] } | { orderId, paymentUrl } (card) | { …, demo: true } (demo session)
GET  /shop/resources/:id/shifts?date&start&notBefore? → { movable, regime: 'free'|'heating'|'started', message, notice, days: [{ date, label, available, reasonLabel?, slots }] }
POST /shop/resources/:id/shifts { date, start, to, toDate?, payment?, acceptedTotal?, acceptedTerms? } (Idempotency-Key) → as the save; the hour stays the fiche's
errors (409 unless said): ARRIVAL_CLOSED (outside J-2 → the day of the arrival), ARRIVAL_DONE, CURRENT_CHANGED (details: the fresh list), TIME_UNAVAILABLE (details.times, details.availableFromLabel), PRICE_CHANGED (details.total),
  PAYMENT_REQUIRED, COMPLEMENT_OVERRIDDEN, SESSION_MOVE_LOCKED, SESSION_NOT_FOUND, SLOT_TAKEN, SLOT_UNAVAILABLE (a target the planning does not list), CARD_UNAVAILABLE, 422 TERMS_NOT_ACCEPTED
```

`reason` of a session that cannot move: `started` (its start has passed), `far` (a heating session: no start left within the hour) (the arrival is more than one hour after the first stored start), `none` (no target free).
A card payment is an order of the shop (`GET /orders/:id`, `POST /orders/:id/abandon`): its line is `{ kind: 'arrivalTime', time, previousTime, bathShifts, requests, total, bathOnly? }`, labelled « Arrivée à 14 h » (« Bain 17 h → 18 h » when `bathOnly`).

**Implementation notes (2026-12-03).**
- The shift routes live in `server/src/plugins/guest-app/controllers/arrivalTimeController.js` (not in `shopController`): the hour and « Changer une séance » share one judge and one save.
- `hourly-resources` 1.19.1, then 1.21.0: `scheduler.slotsForStay` / `validateSessions({ ignoreSessions })` — a moved session is not its own neighbour; `validateSessions({ alreadyHeating })` (`specs/guest-app/guest-bath-session-move.md`).
- The core module also exposes `stayName(reservationId, lang)` (the lodging or the composer's name, rule 9) and `times()` carries `owedCents` per hour.
- A bath moved alone is allowed to a stay that has started (the hour kept); `ARRIVAL_DONE` only refuses a different hour.
- The card is limited to the window J-2 → the arrival day for the hour; the shift routes have no window (the shop's own).
- Orders of kind `arrivalTime` are read by the guest's own list and page only: never by the staff's list, the planning cards, the arrival SAS, the stock or the shop's consumption (`ordersModel.NOT_ARRIVAL`).
- Demo: the transient stay takes the lodging's own night rate so an early surcharge shows; a simulated save is kept in the session's memory only.
- Tests: `guest-arrival-time-routes`, `-card-payment`, `-bath-shift`, `-conflicts`, `-push`, `-demo`, `-readers`, `-review` (guest-app), `j2-arrival-time-line`, `guest-arrival-time-late-guest`, `-money-matrix`, `-started-stay`, `-review-core` (core), `composed-stay-event-clock` (domain-privatization).
- First review (2026-12-03): the money matrix (channel × collected state × note/card × hour) pins rules 14-16; `guest_arrival_saves` (migration `guest_arrival_saves_v9`) keeps the replayable answers (rule 41).

## 5. Data model

`guest_arrival_times (reservationId PK, startDate, time, answeredAt)` in the plugin. `guest_orders` gets no column: the hour lives in
`linesJson` (`kind: 'arrivalTime'`). `guest_bath_shifts (reservationId, resourceId, date, originalStart, currentStart)` and `guest_arrival_saves (sessionId, clientKey, answerJson, createdAt)` (rule 41) in the plugin; `properties.latestCheckIn TEXT` (core,
idempotent, default 17:00) and `reservations.earlyArrivalDueTime TEXT` (core, NULL): the hour an early surcharge was paid or became due for. The engine bills
the early option on the earlier of it and `checkInTime` (which stays the real hour), on every quote of the stored stay; it is set by a card payment that paid an early surcharge, by a later
hour over a surcharge that is collected (complement, acompte or solde), and by a later hour from the arrival day 00:00 over a surcharge still on the note (rule 16). The core service is
`utils/arrivalTimeChange.js` (`times` / `quote` / `apply`, SDK 2.55.0, `plugins-phase-1-sdk.md` rule 64); the sale pipeline names it (`arrivalTimeChange`) to keep the
early line and, for a guest who is late, to move `checkInTime` later on a locked fiche. No existing data changes but the J-2 template line (rule 29).

## 6. UI / UX

The mock-up is the reference. Card in the bath card's form, on a dawn ground. The sheet: the times in a two-column grid, early ones with
their amount, one sticky button. Choosing an early time opens the surcharge step in the same sheet, with a way back. Mobile: bottom
sheet; ≥ 900 px: centred dialog (`BottomSheet`). 44 px targets, reduced motion honoured, day and night registers, FR and EN.

## 7. Test plan

Server: `guest-arrival-time-card` (rules 1-4), `-times` (5-8), `-composed` (9, multi and privatization), `-bath-shift` (32-40, ±1 h cumulative, lock, neighbours), `-conflicts` (edges), `-price` (11-18, direct and platform),
`-card-payment` (15), `-routes`, `-readers`, `-late-guest` (rules 8, 21, extras baseline stored), `-window` (19-22, gate window, DST), `-push` (23-26), `j2-arrival-time-line` (27-29), `-demo` (31).
Guest app (Vitest): `ArrivalTimeCard.states`, `ArrivalTimeSheet.times`, `.surcharge`, `.bath`, `.refusals`, `BathShiftSheet.change-session`, `OrderPage.arrival-order`. Admin E2E: suite must stay green.
Manual: 390 px and 1280 px, card payment on a test link, push received on a phone.

## 8. Out of scope

- A web push to the guests' phones (the « notification » is the home card, like the bath).
- Refunds paid from the app; bath-only bookings. (The departure time moved to `specs/guest-app/guest-app-early-late-booking.md`, 2026-12-23.)

## 9. Open questions

None.

### Resolved (2026-12-03, Adrien)

- Times come from the lodging's settings, earliest and latest; no separate deadline for an early arrival.
- A paid surcharge is never refunded; a later hour is accepted.
- The gate and the shop open as today (3 h before the normal hour) whatever late hour is announced.
- A first answer equal to the planned hour pushes « Arrivée confirmée à 16 h ».
- Multiple stays and privatizations are in scope; the fiche is changed; a bath before the arrival is flagged and can be moved one hour later.
- « Arrivée au plus tard » starts at 17:00 (`guest-bath-session-move.md` rule 15), changed per lodging.
- A bath that cannot be moved enough: the hour is accepted after the warning, the bath unchanged.
- A surcharge on the note, then later: removed until the day before, due from the arrival day.
- « Changer une séance » opens the same one-hour shift; a shift into the evening band owes the evening difference.
