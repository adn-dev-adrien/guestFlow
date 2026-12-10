# Guest app — « Mon bain », a light app for a bath booked outside a stay

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/guest-app-bath-session` |
| **Created** | 2026-12-07 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary for decision** | [`docs/specs/2026-12-07-guest-app-bath-session-access.html`](../../docs/specs/2026-12-07-guest-app-bath-session-access.html) |
| **Demo** | The demo link also shows « Mon bain » (fictitious session, simulated orders, extension and gate): `guest-app-demo-mode.md` rules 24-32 (2026-12-08). |

---

## 1. Context

A guest who stays in a lodging gets « Mon séjour » (`guest-app.md`): the gate, the booklet, the shop, the bath card.
A guest who only books the **nordic bath** (an hourly resource booked outside any stay — on the website,
with a gift voucher, or by the team from the planning) gets nothing: a confirmation e-mail, then they show up at
the gate with no key and no way to order a drink for their session.

Everything in the guest app is keyed on a reservation today (facts checked on master 2026-12-07):

- `guest_stay_links.reservationId` and `guest_orders.reservationId` are `NOT NULL`; `guest_sessions` binds a
  reservation and a lodging (`propertyId`); `stayLinksController` refuses anything that is not `kind='reservation'`.
- The app is enabled **per lodging** (`guest_app_lodgings`), the booklet is placed **per lodging**
  (`guest_booklet_placements.propertyId`).
- The shop's bath slots and delivery times are bounded by the stay (`hourly-resources/scheduler.js` `boundsOf`,
  `guest-app.md` rule 41); orders commit to the reservation fiche (`midStayOrderCommit`).
- The gate list (`gate-access/keysModel.js`) reads `reservations` only. Its contract already types the key's
  `reservationId` as an opaque **string** and its `stay` block as optional (`gate-access-sowel-connector.md` §4.3).
- An outside booking (`resource_bookings`, `reservationId IS NULL`) has a full fiche « Passage »
  (`resources/outside-booking-fiche-page.md`) with options, money buckets and « En fin de séance » settlement.
- Its confirmation e-mails are stored templates: A « Confirmation de séance » (website) and B « Confirmation Mon bain »
  (gift voucher) (`emails/outside-stay-email-log.md` rule 16). A booking made by the team sends no e-mail.

## 2. Goal

A guest who booked the bath outside a stay opens a light « Mon bain » app from their confirmation e-mail: their
session at a glance, the gate during the same window as a lodging guest's, a short booklet, and the shop — whose
items are delivered only during their session — plus one more hour when the next one is free.

## 3. Functional rules

### 3.A Who gets it, and the link

1. **Who.** A live outside booking (`resource_bookings` with `reservationId IS NULL`, neither cancelled, deleted nor marked no-show: a no-show has no link, no app and no gate key)
   of a resource whose « Mon bain » space is enabled in the Studio (rule 12). A bath booked **inside** a stay keeps
   « Mon séjour », unchanged: its session is already on the stay's bath card.
2. **One link per booking.** Each booking gets a `sessionToken` built exactly like a `stayToken` (`guest-app.md`
   rule 1: 128 random bits, encrypted at rest + SHA-256, created on first need, regenerable). The link is
   `https://<guest host>/b/<sessionToken>`. Unknown, stale or revoked → « Ce code n'est pas reconnu. », as today.
3. **Where it is given — the confirmation only** _(Adrien 2026-12-07)_. Templates A and B gain the variable
   `{{sessionAppUrl}}` « Lien Mon bain » and the condition `hasSessionApp`, declared by `guest-app` like
   `{{stayAppUrl}}` (empty while the plugin is inactive or the space disabled). The default texts of A and B get, under
   `{{#if hasSessionApp}}`, the sentence « Tout ce qu'il vous faut pour votre séance est dans une application rien que
   pour vous : » followed by the link « Ouvrir Mon bain » _(wording Adrien 2026-12-07)_ — English side: « Everything you
   need for your session is in an app just for you: » / « Open Mon bain ». No reminder e-mail is added.
4. **The fiche « Passage »** carries a « Lien Mon bain » card (copy, QR, regenerate), as the stay fiche's
   « Lien Mon séjour » (`guest-app.md` rule 9bis c), with the same refusal reasons in place of the link. _(Q1, Adrien 2026-12-07)_ The card also carries
   « Envoyer la confirmation »: an operator click sends the confirmation to the booking's client e-mail, in the client's language when known (disabled, with the
   reason as tooltip, without an e-mail address or when the template is disabled), recorded in « Historique des emails ». It is template A, whose « Réglé en ligne » line is printed only
   for what the booking's document really received online (`{{#if hasSessionPaid}}`); a booking made with a gift voucher use is confirmed by the voucher's own confirmation B (« Réglé par : bon cadeau n° … ») when that plugin is live (rule 24). A refusal of the owner (template off, cancelled session, voucher gone) answers 409 with its message, the template switched off in the generic words « Le modèle de l’e-mail est désactivé. » (never naming A or B, as either may be the one that is off). It is the only way a booking made by the team sends its link: nothing is sent automatically
   (`emails/no-automatic-email-without-approval.md`).
5. **The link proves the booking.** No name is asked; whoever holds it acts for that booking (shared with the
   party by design). Never shown: e-mail, phone, address, the booking's amounts, any other booking.

### 3.B When it opens — the session window

6. **Session window** = booking `date`+`startTime` **− 3 h** → `date`+`endTime` **+ 2 h**, Europe/Paris — the
   same margins as a lodging (`utils/stayWindow.js`), computed on the session's own hours _(Adrien 2026-12-07:
   « même temps avant et après que les clients de logements »)_. A moved or extended session moves the window.
7. **Phases.** From the link's receipt until the window opens → **before** (Ma séance, booklet, shop open to
   order, no gate). Inside the window → **session** (everything). After → **ended** (rule 11). A guest session
   (`guest_sessions`) expires at the phase's end; the app re-exchanges the stored link, as for a stay (rule 4).
8. **Cancelled or deleted booking, regenerated link, space switched off** → its sessions die on the next request
   (`guest-app.md` rule 9).

### 3.C What « Mon bain » shows

9. **Home** = the « Ma séance » card + the enabled tiles. Modules allowed in a bath space: `session` (new, always
   on), `gate`, `shop`, `booklet`, `orders`, `contacts`. Never `wifi`, `soliomap`, `bath`, heating, home automation,
   the arrival hour or « Venir au domaine »'s lodging card.
9bis. **One home for lodgings and baths** _(Adrien 2026-12-08: « je veux vraiment la même présentation que les logements […]
    le code doit être commun. On change juste le contenu »)_. « Mon bain » is drawn by the lodgings' home, not by a page
    of its own: the same hero, the same top-card slot (« Ma séance » in place of the stay card), the same two-column grid
    on a tablet and centred grid on a wide screen, the same blocks — tiles, « Venir au domaine » (rule 10bis), « En cours »
    (the latest order), the booklet strip — and the same ended screen (`EndedHome`: the still, blurred home behind the
    thank-you card), with the bath's words and its two actions (rule 11). _(Amended 2026-12-09, Adrien, loop December R1, guest-app-bath-demo-4: the ended screen is the lodgings' farewell — no tab bar or rail — and shows the two actions plus « Infos pratiques » when the booklet module is on; see rule 11.)_ The booklet strip shows only when the space's
    « Livret » module (named « Infos pratiques » until 2026-12-09, rule 12) is on in the Studio _(Adrien 2026-12-08)_, as a lodging's strip follows its booklet module.
    On a wide screen the tiles fill the row whatever their count — one or two tiles as three to five do (found on the bath, true of a lodging with few tiles). No activity suggestion, wifi or bath-planning card: those modules do not exist for a bath (rule 9). Summary:
    `docs/specs/2026-12-08-bath-home-shared-layout.html`.
10. **« Ma séance » card** _(Adrien 2026-12-07)_. Titled « Ma séance » / « My session » — the bath's name is the hero's eyebrow above it, said once (loop December 2 round 2, guest-app-bath-demo-c3, DD6, decided by the loop owner); the day, the hours, the party size; a
    countdown before the start (« Dans 2 h 15 »); the bath's state read from the booking, never computed on the
    client: « À venir » → « En chauffe » (ignition done, `ignitionDoneAt`) → « Prêt » (start reached) → « En cours »
    → « Terminée ». Its action: « Prolonger d'une heure » (rule 19). _(Superseded 2026-12-08: the itinerary that
    used to sit in this card, on the session day until the start, moved to its own card — rule 10bis.)_
10bis. **« Venir au domaine »** _(Adrien 2026-12-08: « reprends cette feature pour l'appliquer sur le bain
    nordique »)_. The lodgings' home card of `guest-app-come-to-estate.md` (rules 1-10), the same component
    (`ComeToEstateCard`), the same words and the same route (the Studio's « Venir au domaine » destination; no
    destination → no card). Placed right under « Ma séance ». Its window is the lodgings' rule, read on the
    session: from **J-2 00:00** Europe/Paris before the session's day, until **2 h after the bath's arrival SAS**
    was validated (`resource_bookings.arrivedAt`, first validation, SQLite UTC); arrival never validated → it goes
    at the session's end, and it is never shown once the session is over (state « Terminée ») nor in the ended phase (rule 11). The server decides: `/me/session` carries
    `comeToEstate` or not. A demo bath session shows it in its before-arrival moment, as `guest-app-come-to-estate.md`
    rule 11. The J-2 e-mail reveal (that spec's rule 18) does not apply: « Mon bain » is opened from the confirmation.
11. **Ended.** The thank-you screen of `guest-app-feedback-4-14.md` rule 9c in its bath wording (« Merci pour votre
    passage au Domaine Solio. Revenez quand vous voulez, nous serons ravis de vous retrouver. ») with two actions
    _(Q4, Adrien 2026-12-07)_: « Offrir un bon cadeau » and « Réserver une autre séance », opening the website's
    gift-voucher page and nordic-bath page (URLs set in the Studio's bath space; an action whose URL is empty is not
    shown). The booklet stays readable behind them. _(Amended 2026-12-09, Adrien — loop December R1, guest-app-bath-demo-4:)_
    the ended screen is the lodgings' farewell in full: **no tab bar and no rail** (`hasEnded` also covers a session in mode
    `ended`), and, when the space's booklet module is on (it is one of the two modules the `ended` phase keeps), a third
    button « Infos pratiques » / « Practical info » opens the booklet, after the gift-voucher and booking actions.
12. **Livret** _(Adrien 2026-12-07; renamed 2026-12-09, see below)_ = the booklet of the bath space: the Studio places existing booklet
    pages (the same page library as the lodgings) for the resource — how to come, parking, changing room and
    shower, the bath's rules, contacts. _(Q3, Adrien 2026-12-07)_ The bath space has **its own placements**
    (`guest_booklet_placements.resourceId`), chosen in the Studio; a lodging's placements are never reused.
    _(Amended 2026-12-09, Adrien: « je n'arrive pas à activer le livret d'accueil pour le bain » — he looked for
    « Livret » in the bath's Modules list and did not recognise « Infos pratiques ».)_ The module is named like a
    lodging's: **« Livret » / « Booklet »**, in the Studio's Modules list, on the guest's tile, and in the Livret
    screen of the bath in the Studio (no separate « Infos pratiques » section title; its empty-state line names
    « Livret »). The ended screen's third action (rule 11, `home.endedAction`) keeps « Infos pratiques » /
    « Practical info »: it is the same key as the lodgings' farewell (`guest-app-feedback-4-14.md`), not the module's name.

### 3.D Gate

13. **Same key, same window** (rule 6): the gate list (`GET /public/v1/gate/keys`) also lists live outside
    bookings whose window starts within 7 days, with `reservationId: "session-<bookingId>"` (the contract's opaque
    string — no Sowel change), label `<resource name> · séance · <first name>`, no `stay` block (optional in
    contract v3). Results are stored against that same string. A cancelled booking holding a key → `revoke`.
    *(Added 2026-12-09, loop dec2 plugins-misc-b1.)* A failed key of a session is shown on the home and in the admin push like a stay's
    failure, named « <resource> · <first name> · <dd/mm> <h h[ mm]> » (the hour unpadded as everywhere in French copy: « 9 h », « 19 h 30 » — plugins-misc-c2; the stored label without « séance », and the session's own start), with
    a link to its fiche `/passages/<bookingId>`; `exists` follows the live session (the provider of the key list), so a cancelled
    session's revoke failure is drawn without a link. Test: `gate-keys-session-alert.unit.test.js`.
14. The « Portail » screen is the stay's (`GateScreens`): `preparing` / `active` / `outside`, with the window's hours.
    The SAS of the session and the fiche « Passage » show the key like a stay's (`gate-access-sowel-connector.md`
    rules 24, 26).

### 3.E Shop — items only for the session's time

15. **Ordering opens with the link** _(Adrien 2026-12-07)_: from the « before » phase until the session's end, an
    order can be placed. Until the window ends the « Commandes » tab shows it.
16. **Delivery only during the session** _(Adrien 2026-12-07)_. A staff-prepared item is delivered at a time `t`
    on the 30-minute grid with `start ≤ t < end` of the session — the stay rule 41 with the session in place of
    the stay — and `[t − leadMinutes, t]` inside a service-hours range. A time outside is refused by the server
    (`DELIVERY_OUTSIDE_SESSION`: « Hors de votre séance (19:00–21:00). »); the picker offers only valid times. An
    extended session (rule 19) widens the choice.
17. **No other bath slot is sold** from « Mon bain » (its `bath` module is off): the session is already booked.
18. **Payment: card or on site** _(Adrien 2026-12-07)_. « Payer par carte » (Qonto link, 30 min, as a stay's card
    order) or « Régler sur place »: the lines join the booking's options on the fiche « Passage » in the
    « En fin de séance » bucket (`outside-booking-fiche-page.md` rules 36-38), settled at the departure SAS. The
    wording never says « note ». A 0 € order is confirmed directly. _(Loop December R1, 2026-12-09)_ The cart's other stay words are replaced too: « Plus aucune heure de livraison pendant votre séance. »
    (`session.noDelivery`) and « Tout est offert : rien à payer. » (`session.free`), chosen wherever the cart already knows it is paying on the spot. _(Loop December R2, 2026-12-09)_ Three more stay words go: the timeline step of a 0 € order reads the server's `freeLabel` (« Offerte » / « Complimentary », the status chip's word, sent for `payment: 'none'`) instead of « Offerte avec le séjour »; an article opened while the shop is closed prints the shop's `closedReason` (« Les commandes sont closes. ») instead of « Disponible pendant votre séjour. »; the empty cart reads `session.emptyText` (« Boissons, produits du domaine… », no bath).

### 3.F One more hour

19. **« Prolonger d'une heure »** _(Adrien 2026-12-07)_ appears only when the hour right after the session is free
    on the resource (planning, holds and other bookings counted, opening hours respected). Price and band come from
    the server quote, never from the client (`guest-app-bath-home-scheduling.md` §3.E). Payment as rule 18. On
    success the booking's `endTime` moves, the gate window, the delivery bounds and the staff planning follow, and
    the staff get the « Commande client » push. Refused: next hour taken (« L'heure suivante est déjà réservée. »),
    closing hour reached, booking ended. _(Q2, Adrien 2026-12-07)_ Offered before and during the session, **until
    15 minutes before its end** (`TOO_LATE`: « Il est trop tard pour prolonger. »). An extended session can be
    extended again on the same terms. _(Review fixes, 2026-12-07)_ A refusal met while writing the hour (the sale refused, the next slot taken in between) is an answer, never an exception: an on-site order is withdrawn,
    a paid card one becomes `paid_conflict` with its refund. A card extension remembers the end it was asked from (`fromEnd`): if the booking's end has moved when the payment lands (another hour taken
    on the spot), nothing is extended again and the order is `paid_conflict`. Moving an extended booking re-prices the whole new duration once: the extension lines are retired with the session lines, never kept
    beside them (a paid extension line makes the move refuse, `BOOKING_PAID`). _(Loop December R1, 2026-12-09)_ The hour is **offered and payable whatever the « Boutique » module**: the quote answers the
    ways to pay (`canPayCard`, `noteLabel`) and the end hour in the guest's language (`untilLabel`), so the sheet never asks `/shop` (404 when the module is off or sells nothing in the app).

### 3.G Staff side and Studio

20. **Studio › « Mon bain »**: one entry per hourly resource sold outside a stay: enabled switch, modules (rule 9),
    home photo, booklet placements (Q3). Disabled → no link, no variable, no gate key added by this spec.
    _(2026-12-08)_ « Mon bain » is no longer under Réglages: the bath is a place of the Studio's list « Lieux », beside the lodgings, with three
    screens — Modules, Infos du bain, Livret — and the phone preview (`guest-app-studio-bath-as-lodging.md`).
21. **Orders** from « Mon bain » appear on the staff orders page with the session (« Bain · 19:00–21:00 ·
    Marie ») in place of the lodging, and on the fiche « Passage » history as « Commande client #N ». _(Review fixes)_ The standing orders of a session whose booking was deleted or marked no-show are cancelled
    (a minute job and every read of the staff list; `cancelReason = 'session'`), so they are never « À préparer » for a session that is gone; the staff can withdraw such an order, but never an order of a booking that
    still stands, nor a card-paid one, whose lines and refund are on the fiche (`POST /api/guest-app/orders/:id/cancel` answers `ORDER_ON_FICHE` / `ORDER_PAID_BY_CARD`).
    The guest app says « À régler sur place » (timeline step, status), « Livrée pendant votre séance, … » (promise), « Mon bain » (tab title), and names a refused article.
22. **Orders newest first** _(loop December R1, 2026-12-09)_. `GET /orders` lists the session's orders newest first, like a stay's and the demo's: « Commandes en cours » on the home is the latest one.
23. **A card order paid late moves** _(loop December R1, 2026-12-09; bath = lodging, guest-app rule 35)_. When the payment lands after the order's delivery time (or too close to it for the lead), the order
    moves to the next delivery time of the session (the stay's own `deliveryAfterPayment`, shared in `serviceHours`), the guest reads « Livraison décalée au … » (or « Livraison à convenir avec l'équipe » when
    none is left before the end), and the staff push carries the new time.

24. **« Envoyer la confirmation » goes through the booking's own owner** (added 2026-12-09, December loop). A booking made from the website is confirmed again as its order is (same calendar event `session-<ref>`, same history key and label « Confirmation de séance »); a booking made with a voucher use, through the voucher's own confirmation (`gift-voucher-use:<id>`, « Confirmation Mon bain »), so the guest's calendar never gets a second event and a move or an extension updates the one it has. Only a booking with neither (made by the team) is sent as `booking-<id>`, from the live slot; without a live voucher owner (gift-vouchers off) it leaves with the session's own confirmation « Confirmation de séance » — a plugin only sends its own templates, so the voucher's is never sent from here (amended 2026-12-09, loop Dec r2 emails-3, emails-4). Test: `session-team-confirmation-resend.unit.test.js` (the last case runs the real `ctx.mail.sendTemplate`), `bath-send-confirmation-refusals.unit.test.js`.
25. **A card extension is refused rather than refunded** _(owner decision 2026-12-09, loop December 2, guest-app-bath-demo-b1; completes rule 19)_. Rule 19's cutoff (end − 15 min) judges when the
    guest may ASK, and `extend` judges it again at the PAYMENT instant, so a link payable 30 minutes could be paid after the cutoff and end in « à rembourser » for the wrong
    reason. The card link of an extension therefore lapses at the cutoff: validity = `min(30, minutes until end − 15)` (the order is held no longer than its link); under 3
    minutes the extension quote answers `canPayCard: false` and a card `POST /session/extend` answers 409 `CARD_UNAVAILABLE` (« Régler sur place » only; the sheet then offers on site only — it drops the card and selects « Régler sur place » on that very refusal, loop December 2 round 2, guest-app-bath-demo-c2). The local link
    lapses at the cutoff but the provider only deactivates it at the next lifecycle pass (up to 15 minutes), so a guest who opened the checkout earlier can still pay
    after it: the validity narrows that window, it does not close it. Such a payment (`extend` answering `TOO_LATE` / `ENDED`) is a `paid_conflict` for its true reason
    « prolongation payée après l’heure limite » — the staff push says « prolongation payée après l’heure limite : à rembourser » and the guest notice (any extension
    conflict) reads « La prolongation n’a pas pu être ajoutée : l’équipe vous rembourse. », never « plus disponible / plus libre ». Orders other than the extension keep
    their 30 minutes. Test: `guest-session-extend-card-cutoff.unit.test.js` (3).
26. **The ask carries what the guest was shown; the key follows the cart** _(owner decisions 2026-12-09, loop December 2 round 2, guest-app-bath-demo-c1, -c2; completes rule 19)_. `POST /session/extend`
    sends `{ payment, endTime }`, the `endTime` of the quote the sheet displays. The server re-quotes and, when its own quote's end differs (a second phone, the desk moved the session), answers 409
    `EXTENSION_STALE` « La séance a changé : voici la nouvelle proposition. » before anything is written or any link minted; a body WITHOUT `endTime` (an old cached bundle) is refused the same way — the
    sheet then asks the quote again and shows the new proposal. The card path is the same route. The sheet's idempotency key follows the cart's pattern: a new key when the payment changes, dropped
    after any refusal but a lost answer (`NETWORK`) or `ORDER_IN_PROGRESS`; a replay of a withdrawn (`cancelled`) on-site order answers 409 `ORDER_KEY_SPENT`, never « confirmed ». Tests: `guest-session-extend-stale-ask.unit.test.js` (4),
    `ExtendSheet.refusals.test.jsx` (4).

**Edge cases:**
- Two bookings for the same e-mail → two links, two apps; nothing merges them.
- Booking moved by the team → window, gate key and delivery bounds follow; an order already placed whose delivery
  falls outside the new hours is shown to the staff as « Hors séance » (no automatic move).
- Weekend window bookings (`hourly-weekend-window.md`) → the window spans the booked hours of the first and last day.
- A gift-voucher booking paid by the voucher → shop card or on site, as any booking.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | Status | Responsibility |
|---|---|---|---|
| plugin | `plugins/guest-app/sessionLinks.js` | C | Token for an outside booking: create, read, regenerate, resolve (twin of `stayLinksController`) |
| plugin | `plugins/guest-app/visitResolver.js` | C | Resolve a guest session to either a stay or a booking; phases and window (rule 6-7) |
| plugin | `plugins/guest-app/middleware/guestSession.js` | M | Carry `kind: 'stay' \| 'session'`; module gate per space |
| plugin | `plugins/guest-app/modules.js` | M | `session` module; allowed modules per kind (rule 9) |
| plugin | `plugins/guest-app/controllers/sessionController.js` | C | `GET /me/session` (Ma séance card), `POST /session/extend/quote`, `POST /session/extend` |
| plugin | `plugins/guest-app/controllers/shopController.js` | M | Delivery bounds from the booking; commit target = booking |
| plugin | `plugins/guest-app/bathSpaces.js` | C | Studio CRUD of the bath spaces (rule 20), incl. the gift-voucher and bath page URLs of rule 11 |
| plugin | `plugins/guest-app/index.js` | M | Routes `/b/:token`, e-mail variable `sessionAppUrl` + flag `hasSessionApp`, fiche « Passage » card |
| plugin | `plugins/guest-app/migrations.js` | M | Tables and columns of §5 |
| plugin | `plugins/hourly-resources/…` (SDK `core.resourceBookingOffer`) | M | `extendQuote` / `extend` for an outside booking; `orderCommit` writing options lines into the « En fin de séance » bucket |
| plugin | `plugins/gate-access/keysModel.js` / `keys.js` | M | List outside bookings as `session-<id>` keys; store their results |
| utils | `utils/stayWindow.js` | M | `windowOfSession(booking)` beside the stay window, same margins |

### 4.2 Client side

| Layer | File | Status | Responsibility |
|---|---|---|---|
| guest app | `apps/guest/src/pages/HomePage.jsx` | M | Session home: « Ma séance » card + tiles |
| guest app | `apps/guest/src/components/SessionCard.jsx` | C | The « Ma séance » card (state, countdown, extend) |
| guest app | `apps/guest/src/pages/SlotPickerPage.jsx` | M | Delivery times bounded by the session (read from the server) |
| guest app | `apps/guest/src/components/PaymentChoice.jsx` | M | « Régler sur place » wording for a session |
| studio | `apps/studio/src/…` | M | « Mon bain » entries |
| admin | `client/src/plugins/guest-app/…` | M | « Lien Mon bain » card on the fiche « Passage » (shared with the stay card) |

**Component reuse declaration:** reuses `GateScreens`, `BookletPages`, `ShopPage`, `CartPage`, `OrdersPages`,
`PaymentChoice`, the stay link card of the fiche. Creates `SessionCard` (specific to a booking; the stay's bath card
stays as is).

### 4.3 API contract

| Method | Endpoint | Body | Response |
|---|---|---|---|
| POST | `/public/v1/guest/sessions` | `{ sessionToken }` | as `{ stayToken }`; `kind: 'session'` |
| GET | `/public/v1/guest/me/session` | — | `{ resourceName, date, dayLabel, startsAt, endsAt, serverNow, timeLabel, people, state, stateLabel, countdown, extend: { offered, reason?, label, until, priceCents, priceLabel, endTime }, comeToEstate }` (the card as `cardOf` builds it) |
| POST | `/public/v1/guest/session/extend/quote` | — | `{ lines, total, totalLabel, endTime, untilLabel, canPayCard, noteLabel }` or 409 `NEXT_HOUR_TAKEN` / `CLOSED` / `TOO_LATE` / `ENDED` |
| POST | `/public/v1/guest/session/extend` | `{ payment: 'card' \| 'note', endTime }` (`endTime` = the quote's; anything else: 400 « Le mode de paiement est invalide. ») | `{ orderId, status }` (on site, or free) or `{ orderId, paymentUrl }` (card); 409 `NEXT_HOUR_TAKEN` / `CLOSED` / `TOO_LATE` / `ENDED` / `CARD_UNAVAILABLE` / `EXTENSION_STALE` (rule 26) |
| GET/POST | `/api/resource-bookings/:id/guest-link` | — / `{ regenerate }` | `{ url, qr }` or 409 with the reason |
| POST | `/api/resource-bookings/:id/guest-link/send-confirmation` | — | `{ sent, email }` or 409 (`NO_EMAIL`, `TEMPLATE_DISABLED`, `CONFIRMATION_REFUSED`) |
| GET | `/public/v1/gate/keys` | — | unchanged shape; `session-<id>` keys added |

## 5. Data model

- New `guest_session_links (id, resourceBookingId UNIQUE NOT NULL, tokenEnc, tokenHash, createdAt, revokedAt)`.
- New `guest_app_bath_spaces (resourceId PK, enabled, modulesJson, heroMediaId, giftUrl, bookUrl, updatedAt)`.
- `guest_sessions` + `resourceBookingId INTEGER NULL` (exactly one of `reservationId` / `resourceBookingId` for a
  non-visitor session).
- `guest_orders` + `resourceBookingId INTEGER NULL`, and `reservationId` becomes nullable — **a table rebuild**
  (SQLite cannot drop `NOT NULL`): copy, swap, indexes, in one transaction, row count checked.
- `guest_booklet_placements` + `resourceId INTEGER NULL` (Q3), `propertyId` nullable if it is `NOT NULL` today (rebuild as for `guest_orders`).
- `gate_key_results.reservationId` already TEXT-compatible: verify at implementation; else store `session-<id>`.

**Data impact:** the `guest_orders` rebuild is the only risky step: every row copied unchanged, tested on a copy of
the production database before release. No other existing row changes.

## 6. UI / UX

See the summary page (interactive) linked above. Mobile first (the guest is on a phone); from 900 px the existing
rail layout. Wording: « Mon bain », « Ma séance », « Régler sur place », never « note » or « séjour ».

## 7. Test plan

### Server unit tests (one file per subject)
- `guest-session-link.unit.test.js` — token life, refusals, bath space disabled.
- `guest-session-window.unit.test.js` — phases at −3 h / +2 h, moved and extended booking.
- `guest-session-shop-bounds.unit.test.js` — delivery inside/outside, lead time, service hours, after extension.
- `guest-session-extend.unit.test.js` — free / taken / closing hour, price from the quote, on-site bucket.
- `gate-keys-sessions.unit.test.js` — `session-<id>` create / revoke, no `stay` block, results stored.
- `guest-orders-rebuild.unit.test.js` — migration keeps every row.

### Manual UI verification
- Phone (390 px): open the link before, during, after; order for 19:30; try 21:30 (refused); extend; gate screen.
- Desktop (1280 px): Studio « Mon bain », fiche « Passage » link card.

### As built (2026-12-07)

Server — 77 tests in 13 files: `guest-session-link` (6), `guest-session-window` (5), `guest-session-come-to-estate` (5, rule 10bis), `guest-session-shop-bounds` (13), `guest-session-extend.api` (6, guest side of rule 19), `guest-session-orders-staff` (6, rule 21),
`guest-session-booklet` (4, rules 12, 20), `guest-orders-rebuild` (5, with the empty-table counter) — all in `plugins/guest-app/tests/`; `guest-session-extend` (9, the booking side of rules 18-19: double billing, stale hour, refusals as answers, no-show) and
`guest-session-operator-confirmation` (4, rule 4) in `plugins/hourly-resources/tests/`; `gate-keys-sessions` (7) in `plugins/gate-access/tests/`; `guest-session-email-link` (4, rule 3) and `session-paid-line-migration` (3, rule 4) in `src/tests/`.
Loop December 2 (2026-12-09): server `guest-session-extend-card-cutoff` (3, rule 25); round 2: server `guest-session-extend-stale-ask` (4, rule 26), guest `ExtendSheet.refusals` (4, rules 25-26), `SessionCard.states` (title, rule 10). Loop December R1 (2026-12-09): server `guest-session-extend-shop-off` (2, rule 19), `guest-session-orders-newest-first` (1, rule 22), `guest-session-paid-late-delivery` (2, rule 23); guest `ExtendSheet.shop-off` (2), `CartPage.session-wording` (2, rule 18); guest `AppShell.session-ended` (4, rules 9bis, 11: no bar, third button).
Guest app (Vitest) — `SessionCard.states` (4), `SessionHome.shared-layout` (6: rule 9bis — shared grid, « Commandes en cours », booklet strip follows the module, ended screen); server `guest-session-home-shared.unit` (2), `CartPage.session-delivery` (2), `App.session-title` (2). Admin client — `BathLinkDialog.bath-session` (4).

## 8. Out of scope

- A reminder e-mail with the link (decided: confirmation only).
- Wi-Fi, Activités, heating, home automation in « Mon bain ».
- Booking another bath session from « Mon bain ».
- Merging several bookings of one guest into one app.

## 9. Open questions

None.

### Resolved (2026-12-07, Adrien, summary page)

- Proposal accepted as is.
- **Q1** → « Lien Mon bain » card on the fiche « Passage » + « Envoyer la confirmation » (template A, operator click) — rule 4.
- **Q2** → before and during the session, until 15 min before its end — rule 19.
- **Q3** → own booklet placements per bath space, chosen in the Studio — rule 12.
- **Q4** → thank-you + « Offrir un bon cadeau » + « Réserver une autre séance » — rule 11.
- E-mail wording → « … est dans une application rien que pour vous : » — rule 3.
- Earlier the same day in the dialogue: modules « Ma séance », « Infos pratiques », « Prolonger » (no Wi-Fi); ordering from the link's receipt, delivery only during the session; card or « Régler sur place »; link in the confirmation only.

## 10. Implementation notes (2026-12-07)

What was built differs from §4-§5 in these places, each a choice made while building:

- **Where the code sits.** `plugins/guest-app/`: `models/sessionLinksModel.js`, `models/bathSpacesModel.js`, `bathModules.js`, `visitResolver.js` (rules 6-8, pure), `controllers/bathSessionController.js` (the guest side:
  `/me`, `/lodging`, `/gate`, shop, orders, extension, paid callback) and `controllers/bathAdminController.js` (the Studio spaces and the fiche's link routes); `routes/public.js` answers a session guest first and hands every
  other guest to the stay's route of the same path (`next('route')`). `plugins/hourly-resources/sessionAccess.js` (+ `visitModel.sellGuest`) holds what the guest app asks of the booking. `plugins/gate-access/keys.js`
  lists the session keys. Guest PWA: `pages/HomePage.jsx` (the lodgings' home, which also draws « Mon bain », rule 9bis; `pages/SessionHome.jsx` is gone), `hooks/useSessionCard.js` (the card re-read every minute), `components/EndedHome.jsx` (words and actions as props), `components/SessionCard.jsx`, `components/ExtendSheet.jsx`, `pages/SessionOrdersPage.jsx`. Studio: `pages/BathModulesPage.jsx`, `pages/BathInfoPage.jsx`, `pages/BathBookletPage.jsx` (`guest-app-studio-bath-as-lodging.md`).
- **SDK 2.63.0.** `ctx.outsideSessionApp({ urlOf, gateSessions })` (handed out as `ctx.core.outsideSessionApp()`) is how `hourly-resources`, `gift-vouchers` (the `{{sessionAppUrl}}` of templates A and B) and `gate-access`
  (the session keys) reach the app without naming it. The booking-side calls are optional members of `ctx.resourceBookingOffer`: `sessionOf`, `sessionsAround`, `priceLines`, `addLines`, `extendQuote`, `extend`, `sendConfirmation`.
  The core module `stayWindow` gains `windowOfSession`.
- **Booklet placements (Q3) keep the table as it is.** A bath space is a scope `propertyId = -resourceId` of `guest_booklet_placements` / `guest_booklet_versions` (no property has a negative id), so pages, order,
  publication and the preview are the lodging's own mechanism; no `resourceId` column and no rebuild of that table. Studio routes: `/studio/bath-spaces/:resourceId/…`, `POST /studio/pages/:id/placements { resourceId }`.
  The module shows once the space's last **published** booklet holds a page.
- **Tables.** `guest_app_bath_spaces` also carries `contactsJson` (the `contacts` module needs them). `guest_sessions` is rebuilt (`propertyId` nullable, modes `before` / `session` / `ended`, `resourceBookingId`); a
  session opened from a booking's link keeps that link's id in `stayLinkId`. `gate_key_results.reservationId` is rebuilt as a TEXT key (the old column was an INTEGER PRIMARY KEY, which refuses `session-<id>`); every row is kept.
- **Fiche « Passage » (rule 4).** The « Lien Mon bain » is an icon of the page bar opening a dialog (QR, « Copier le lien », « Régénérer le lien », « Envoyer la confirmation »), as the stay's QR is on the reservation
  fiche (`arrival-sas-rework.md` rule 19) — not a card in the page body. The sent confirmation prints « Réglé en ligne » only for money really received online (B for a voucher booking), and « Renvoyer » of the e-mail history does not re-send one the operator sent from here.
- **Shop.** The items are the resource's « Options proposées » (the website's list) that the app sells (`guest_app_items.sold`); an item with a tracked stock is not sold from « Mon bain » (its counts are the stay's).
  A card payment is a core `saleLink` of the basket source `guestOrder`; when it lands, the lines (or the extension) are written to the booking's document under `visit-end` and the money is received on the document, filed
  by the core in sale order — the document's total owed is right, the line a payment is marked against may not be the one ordered. **Allocation risk:** card money paid for ordered lines may be filed by the core against an unpaid session
  line; if the operator later lowers the session, a refund can open for money that was paid for drinks. The payment link carries each line's real VAT rate. The staff cannot cancel or amend such an order from the orders page while its booking stands (the lines are the booking's:
  the fiche does it; the server refuses it too); an extension is no order to prepare and is not listed there.
- **Not verified here.** Sowel's reading of an extended session's key (the key is listed again with the new end), and a production-copy run of the `guest_orders` / `gate_key_results` rebuilds (their tests copy every row).

27. **Round 3 readings** _(owner decisions 2026-12-10, loop December 2 round 3, guest-app-bath-demo-d1, -d2, studio-d2; completes rules 12, 19, 26)_. (a) After `EXTENSION_STALE` the sheet shows the new proposal and keeps the way to pay the guest chose; only a card that became impossible falls back to « Régler sur place » (test: `ExtendSheet.refusals.test.jsx`, rule 26 case). (b) The guest's order list leaves out a cancelled non-card order — an ask refused while writing (`NEXT_HOUR_TAKEN`, `ITEM_UNAVAILABLE`) withdraws it and it never existed for the guest; the staff list is unchanged (test: `guest-session-withdrawn-order.unit.test.js`). (c) Rule 12: the Studio `Section` draws its description even without a title, so the Livret section keeps its explanation under no heading (test: `BookletPagesField.place-description.test.jsx`).
