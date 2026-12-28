# The stay app from the booking — a confirmation for every channel, with the app's link

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/stay-app-from-booking` |
| **Created** | 2026-12-23 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

- The guest app (`specs/guest-app/guest-app.md` rule 2) opens a stay's **pre-arrival** session from J-7 00:00 only. Before
  J-7, the stay link (`/s/<token>`, and Airbnb's `/a/<code>`) opens the lodging's visitor mode: the booklet without the
  stay, no shop, no bath, no order. Yet the pre-arrival session already lets the guest order (rule 65: shop, bath,
  orders open in `preArrival`), book a baby cot (`guest-app-baby-bed-offer`) and, soon, the early arrival / late
  departure options (their own spec, not yet merged). A guest who books three months ahead waits
  until J-7 to prepare anything.
- The first mail that carries the app's link is the J-7 (`{{stayAppUrl}}` is offered in the J-7 and J-2 templates only,
  `server/src/plugins/guest-app/emailContext.js` `SCOPE`).
- The confirmation mail (`reservation_confirmation`) goes to **direct channels only**
  (`specs/emails/guest-email-sequence.md` §3.1 row 1, rule 2): a Booking or Gîtes de France guest hears nothing from the
  house between the booking and the J-7.
- Airbnb gives no e-mail address: its guests get the house's texts through Airbnb's scheduled messages
  (`specs/platforms/airbnb-scheduled-messages.md`), whose « Confirmation » card is rendered from the confirmation
  template and already receives the `/a/<code>` link as `{{stayAppUrl}}`.

Adrien, 2026-12-23: « dès la réservation, donner le lien de l'application séjour et expliquer qu'elle permet de parfaire
son séjour mais aussi d'en savoir plus sur le domaine ; il faut un mail dès la réservation pour les autres réservations
aussi », and the J-7 is to be revised so that it does not repeat the confirmation (« tu peux reprendre des textes du J-7 »).

## 2. Goal

From the moment a stay is booked, whatever the channel, the guest receives the stay app's link and can use it at once
to prepare the stay (orders, bath, options, baby cot) and discover the estate.

## 3. Functional rules

### 3.A The app opens the stay from the booking

1. **Pre-arrival from the booking.** The stay link opens a **pre-arrival** session from the moment the reservation
   exists (any instant before the stay window opens), no longer from J-7 00:00. Inside the window → the stay session;
   after it → the « séjour terminé » visitor mode, both unchanged (`guest-app.md` rule 2 amended). What a pre-arrival
   session allows is unchanged (rule 65: booklet, Soliomap, shop, bath, orders; the gate and the Domotique stay
   closed until their own instants).
2. **The same for every door to the stay**: `/s/<token>`, Airbnb's `/a/<code>` (resolved to the same link) and the
   `/retrouver` fallback (name + platform number, `guest-app.md` rule 6) accept a live stay from its booking, no longer
   from J-7.
3. **Nothing else moves with it.** The gate key still enters Sowel's list 7 days ahead (`gate-access` `LEAD_DAYS`) and
   opens on the stay window; « Venir au domaine » and the arrival-time card keep their J-2; the baby cot offer, the
   bath and the orders follow the session's mode, so they open from the booking by themselves. Only the stock of the
   app's orders changes, rules 3bis-3e (review of 2026-12-23: an order taken months ahead would hold the
   last units of an article for months).
   > **Sans test** — a negative rule: nothing else moves; the gate, J-2 cards and baby cot stay pinned by their own suites, unchanged.

### 3.A' Pre-orders: an order taken before J-7 does not touch the stock until J-7 (Adrien, 2026-12-23)

3bis. **Pre-order.** An app order on a stock-followed article (`guest-app.md` rule 37bis) confirmed or paid **before
   J-7 00:00** (`startDate` − 7 days, Europe/Paris) is a **pre-order**: it holds no unit (rule 74: an order taken before
   the arrival, paid or not, holds its units until the arrival day, when rule 37ter counts the stay's lines). Its
   payment, price, lines and everything else are those of any order. An order taken inside J-7 is marked as checked
   when it is written (it was judged on the stock then) and is never a pre-order.
3ter. **The app does not refuse a pre-order on the stock.** Before J-7 the count and the units held are not judged:
   no « Plus que N », no « Épuisé », no 409 `OUT_OF_STOCK` for a stock-followed article. An article the operator
   switched « En rupture » still refuses (`guest-app.md` rule 37quater: an explicit choice, not a count).
3quater. **At J-7 the pre-order takes its stock.** From J-7 00:00 — the plugin's stock sweep, idempotent, within
   minutes, and at once for a stay moved inside J-7 — a pre-order becomes an ordinary order for the stock: it holds
   until the arrival day (74), when the stay's lines are counted (37ter). Nothing is counted twice; a pre-order of a
   stay cancelled before J-7 never touched the stock. A pre-order is checked once: a stay moved back beyond J-7 then
   inside it again is not told a second time.
3e. **Short at J-7 → the staff is told, the order stands.** When the units it takes exceed what is left
   (stock minus the units held), the pre-order still takes them (the stock may go below 0, as for staff and website
   sales, 37ter) and the channel « Commandes clients » receives once per order « Précommande sans stock : Cidre ×2 —
   séjour 22301, arrivée le 8 juil. » so the operator restocks or arranges with the guest. Low-stock and sold-out
   pushes (37quater) follow as usual.

### 3.B A confirmation for every channel

4. **Who.** `reservation_confirmation` is due for every live reservation **that has a client e-mail address**, whatever
   its channel (`guest-email-sequence.md` §3.1 row 1 and rule 2 amended: « every channel », no longer « direct channels
   only »). Airbnb stays receive none because they have no address (`noEmail`, as today for any stay without one);
   no platform name is tested (`guest-email-sequence.md` rule 35). A Booking guest receives it at Booking's relay
   address, like the J-7.
5. **When.** Unchanged: due on `date(createdAt)` and sent by the 08:00 pass (2 days of catch-up), or immediately on an
   online payment — **direct stays only** (the immediate path keeps its channel guard: a payment link on a platform
   stay never sends a late confirmation). A platform stay whose e-mail address arrives within those 2 days (intake of
   the platform's mail) is caught by the pass; one whose address arrives later gets no confirmation (no retroactive
   send, rule 6), the J-7 then carries the link.
5bis. **No confirmation for a stay entered after its arrival.** A reservation whose `startDate` is before
   `date(createdAt)` (a stay entered a posteriori, `admin-unlock-past-reservations`) receives no confirmation, whatever
   its channel (new refusal reason « Séjour saisi après l'arrivée »).
6. **No retroactive send.** Stays booked before this release on a non-direct channel do not receive a confirmation,
   except those created in the 2 days before the install, which the pass's catch-up sends at its first run.
   The release report lists them (fiche, number, lodging, dates) for the operator to decide by hand (« Créer un
   email »).
7. **The amount is a direct stay's only.** A new core flag `isDirectStay` (true when `isDirectChannel(platform)`) is
   offered in the stay templates; Solio's confirmation writes « Montant total du séjour (taxe de séjour incluse) » under `{{#if isDirectStay}}`: a
   platform guest paid the platform, whose price is not GuestFlow's. The CGV link stays for every channel (house
   rules of the estate).

### 3.C The app's link in the confirmation, the J-7 revised

8. **`{{stayAppUrl}}` and `hasStayApp` in the confirmation.** The guest-app plugin offers its tokens and flags in the
   `confirmation` section too (`SCOPE` = confirmation, J-7, J-2). The link is the stay link, created on first need
   (`guest-app.md` rule 1): a stay whose lodging is not enabled, or without a guest host, renders `hasStayApp` false
   and the paragraph is absent.
9. **Solio's confirmation** gains one paragraph, after « Votre séjour » and before « Ce qui vous attend sur place »
   (copy §6.1). It reuses the J-7's sentence « tout se règle depuis votre téléphone » and says the app is also the way
   to discover the estate. It offers, never sells (`guest-email-tone`): no price, no option named as a purchase.
   > **Sans test** — operator wording stored in production, not code; verified on the preview of a real stay after install (§7).

10. **Solio's J-7** no longer introduces the app: its paragraph becomes a short reminder « si ce n'est pas déjà fait »
    with the link (copy §6.1). The rest of the J-7 is unchanged.
   > **Sans test** — operator wording stored in production, not code; verified on the preview of a real stay after install (§7).

11. **Airbnb's « Confirmation » card** follows rule 9 by itself (rendered from the confirmation template, `stayAppUrl`
    = `https://<guest host>/a/[Code de confirmation]`, `isDirectStay` false so the amount line is dropped). Its four
    messages are pasted into Airbnb by Claude after the release is installed, the operator logged in a Playwright
    browser (§7, after install).
12. **Where the texts change.** The stored templates are operator wording and are never overwritten by a seed
    (`guest-email-sequence.md` rules 38-39): Solio's confirmation and J-7 are edited in production through the
    templates API after the release is installed (§7). The core seeds stay neutral: the seeded confirmation gains the
    `{{#if isDirectStay}}` around the amount (a change to a seed reaches only new installations).
   > **Sans test** — a statement about stored templates and seeds (insert-only); the seeded amount line is tested by rule 7.

**Edge cases:**
- Stay created from an iCal block, its address filled later by the intake → confirmation if within the 2-day catch-up,
  else none (rule 5).
- Stay booked less than 7 days before arrival → the J-7 is not sent (unchanged); the confirmation now carries the link.
- Lodging disabled in the guest app → no paragraph in the confirmation (`hasStayApp` false), J-7 unchanged behaviour.
- Cancelled stay before the 08:00 pass → nothing (rule 3.2.1 of the sequence, unchanged).
- English guest → the English version of the confirmation (§6.1, same paragraph in English); no English version → no
  mail (`email-language-fr-en`, unchanged).
- Template in `manual` mode → the confirmation is queued in « À envoyer » as today, for every channel.

## 4. Architecture

> Fat backend: the eligibility, the flag and the link are server-side; the client only gains the new flag in the
> variable picker, which reads the server's token list.

### 4.1 Server side (`server/src/`)

| Layer | File | Change |
|---|---|---|
| plugin (guest app) | `server/src/plugins/guest-app/currentStay.js` | Pre-arrival from the booking: `resolveLink` and `resolveLookup` accept any instant before the window (the `PRE_ARRIVAL_DAYS` opening is removed). |
| plugin (guest app) | `server/src/plugins/guest-app/controllers/sessionController.js` | The visitor branch « before J-7 » disappears; the visitor session serves the ended stay only. |
| plugin (guest app) | `server/src/plugins/guest-app/emailContext.js` | `SCOPE` gains `confirmation`. |
| plugin (guest app) | `server/src/plugins/guest-app/modules.js`, `server/src/plugins/guest-app/middleware/guestSession.js`, `server/src/plugins/guest-app/index.js`, `server/src/plugins/guest-app/controllers/stayLinksController.js` | Comments citing J-7 corrected. |
| domain (reservations) | `server/src/domains/reservations/utils/guestEmailSequence.js` | The confirmation's `notDirect` refusal removed: every channel, `noEmail` still applies; new refusal `enteredAfterArrival` « Séjour saisi après l'arrivée » when `startDate < date(createdAt)` (rule 5bis). |
| domain (reservations) | `server/src/domains/reservations/utils/reservationEmailSender.js` | `buildConfirmationSender` (the immediate send on an online payment) refuses a non-direct stay (`not-direct`, rule 5); the 08:00 pass serves the platforms. |
| plugin (guest app) | `server/src/plugins/guest-app/models/stockModel.js` | Rules 3bis-3e: `heldByKey` holds only from J-7; `states(at, startDate)` judges no count before J-7 (only « En rupture »); `convertPreOrders(at)` marks the pre-orders that reached J-7 and returns those past the stock, adding them in turn to what the other orders hold. |
| plugin (guest app) | `server/src/plugins/guest-app/models/ordersModel.js` | Rule 3bis: an order written inside J-7 gets `preorderCheckedAt` at once (never a pre-order). |
| plugin (guest app) | `server/src/plugins/guest-app/index.js` | `tellShortPreOrders` pushes « Précommande sans stock : … » once per short order, from the stock sweep and from the reservation events. |
| plugin (guest app) | `server/src/plugins/guest-app/controllers/ordersController.js`, `server/src/plugins/guest-app/controllers/arrivalOrdersController.js`, `server/src/plugins/guest-app/controllers/shopController.js` | The stay's `startDate` is passed to `stock().states` (quote, order, late payment, arrival-order edit, shop payload). |
| plugin (guest app) | `server/src/plugins/guest-app/migrations.js` | `guest_orders.preorderCheckedAt`. |
| domain (emails) | `server/src/domains/emails/utils/templateTokens.js` | New flag `isDirectStay` « Si vente directe », offered in the stay templates. |
| domain (emails) | `server/src/domains/emails/utils/stayContentContext.js` | `isDirectStay` from `isDirectChannel(reservation.platform)` (where the stay's flags are built). |
| plugin (Airbnb intake) | `server/src/plugins/airbnb-intake/scheduledMessages.js` | The card passes `isDirectStay: false` so the amount line goes and is not listed as left out. |
| domain (emails) | `server/src/domains/emails/utils/guestEmailSequenceTemplates.js` | Seeded confirmation: amount line under `{{#if isDirectStay}}`. |
| domain (emails) | `server/src/domains/emails/utils/platformMessageRender.js` | Nothing to change if `isDirectStay` renders false for a listing (checked by a test). |

No new file, no table, no route: `docs/architecture/model.mjs` is unchanged.

### 4.2 Client side

| Layer | File | Change |
|---|---|---|
| guest app | `server/src/plugins/guest-app/apps/guest/src` | Nothing: no copy names J-7 (checked). |
| admin | `client/src` | Nothing: the variable picker lists the server's tokens. |

### 4.3 API contract

No endpoint changes. `GET /api/email-templates/tokens` (existing) lists `isDirectStay`, and `stayAppUrl` / `hasStayApp`
for the confirmation.

## 5. Data model

One column, `guest_orders.preorderCheckedAt` (TEXT, null = a pre-order not yet converted at J-7), added by the plugin migration `guest_orders_preorder_checked_v1` (idempotent). Existing rows are set to their `createdAt`: orders already on the books count as converted, so nothing is held or pushed twice. The stored templates stay edited by the operator (rule 12).

No hold is stored: it is read from the orders and the stay's start date, so a stay moved inside J-7 holds at once.

**Data impact:** none on existing rows; from the release, non-direct stays created that day become eligible to the
confirmation.

## 6. UI / UX

No screen changes. The guest app shows the pre-arrival home from the booking (the screen that opens today at J-7).

### 6.1 The texts (Solio's stored templates, edited after install)

**Confirmation — new paragraph** (between « Votre séjour » and « Ce qui vous attend sur place ») :

```
{{#if hasStayApp}}Votre application de séjour est déjà prête : petit-déjeuner, repas, bain nordique, options de votre séjour, tout se règle depuis votre téléphone, dès aujourd'hui. Vous y découvrirez aussi le domaine, son livret d'accueil, ses sentiers et ses animaux.
{{stayAppUrl}}
Partagez-la avec tout votre groupe.

{{/if}}
```

English: « Your stay app is already open: breakfast, meals, the nordic bath, your stay's options, everything is
arranged from your phone, starting today. It is also where you will discover the estate, its welcome booklet, its
trails and its animals. » + link + « Share it with your whole group. »

**Confirmation — amount line**: `{{#if isDirectStay}}- Montant total du séjour (taxe de séjour incluse) : {{stayTotalWithTax}}
{{/if}}`.

**J-7 — the app paragraph replaced by**:

```
{{#if hasStayApp}}Si ce n'est pas déjà fait, c'est le bon moment pour réserver votre petit-déjeuner, vos repas ou votre bain nordique dans votre application de séjour :
{{stayAppUrl}}

{{/if}}
```

English: « If you have not done so yet, now is a good time to book your breakfast, meals or nordic bath in your stay
app: » + link.

**Airbnb « Confirmation »**: the confirmation above, with `https://<guest host>/a/[Code de confirmation]` and without the
amount; the « mail » line is adapted when pasted (« Répondez simplement à ce message »).

## 7. Test plan

### Server unit tests (one file per subject)
- [x] `server/src/plugins/guest-app/tests/guest-app-pre-arrival-from-booking.unit.test.js` (5) — rules 1-2: link and lookup open
  pre-arrival 3 months before arrival; stay inside the window; ended after; cancelled → unknown; a link session lives until the window.
- [x] The tests pinning J-7 in `server/src/plugins/guest-app/tests/guest-app-current-stay.unit.test.js` (14) and
  `server/src/plugins/guest-app/tests/guest-app-sessions.unit.test.js` (30) rewritten, with `guest-app-shop-quote`, `guest-app-j2-route-email` and `guest-app-stay-links` (the confirmation scope) and `server/src/tests/guest-email-sequence-exclusions.unit.test.js` / `guest-email-sequence-runner.unit.test.js` (the platform confirmation) for rule 1 (counts updated in `guest-app.md` §7).
- [x] `server/src/tests/guest-email-confirmation-every-channel.unit.test.js` — rules 4-7: a Booking stay with an
  address is due on its creation day; an Airbnb stay without address is `noEmail`; `isDirectStay` true for direct and
  « vente directe » platforms, false otherwise; the seeded confirmation hides the amount for a platform stay.
- [x] `server/src/plugins/airbnb-intake/tests/scheduled-messages.unit.test.js` — the confirmation card carries the
  `/a/[Code de confirmation]` link when the template writes the paragraph (rule 11).

- [x] `server/src/plugins/guest-app/tests/guest-app-preorder-stock.unit.test.js` (8) — rules 3bis-3e: no hold and no judgement on the count before J-7; « En rupture » still refuses; at J-7 the pre-order holds and one push per short order (idempotent, the order stands); a fitting one pushes nothing; of two pre-orders converting together only the one past the stock is told; an order taken inside J-7 is never told as a pre-order; a stay moved inside J-7 converts on the core event; cancelled before J-7 touches nothing.
- [x] `server/src/tests/guest-email-confirmation-guards.unit.test.js` (3) — rule 5: no immediate confirmation for a platform stay, a direct one reaches the plan; rule 5bis: a stay entered after its arrival is refused with its reason, a same-day booking is not.
- [x] `server/src/tests/guest-email-sequence-runner.unit.test.js` — the platform confirmation now comes from the 08:00 pass only (rules 4-5).

### Manual verification
- [ ] Dev: a stay 3 months ahead → its link opens the pre-arrival home with the shop and the bath.
- [ ] Dev: preview of the confirmation for a Booking stay (link, no amount) and a direct stay (link, amount), mobile mail client.

### After install (production, Claude)
- [ ] Edit Solio's `reservation_confirmation` (FR + EN) and `arrival_reminder_7d` (FR + EN) as §6.1, preview on a real stay.
- [ ] List the non-direct upcoming stays booked before the release (rule 6) for Adrien.
- [ ] Paste the four Airbnb messages per lodging (Playwright, Adrien logs in), then « Copier » on each card.

## 8. Out of scope

- Ordering anything that the pre-arrival session does not allow today (no new module, no new payment path).
- A confirmation for Airbnb by e-mail (no address); a retroactive send (rule 6).
- The gate, the Domotique, the J-2 and the J+1.
- The early arrival / late departure options (their own spec), which simply become bookable from the booking.

## 9. Open questions

- Q: Pre-arrival from the booking, or also ordering more than today? — A (Adrien, 2026-12-23): pre-arrival from the
  booking; shop, services and options are already bookable there.
- Q: Who receives the confirmation? — A (Adrien, 2026-12-23): every channel except Airbnb (no address).
- Q: Stays already booked on platforms? — A (Adrien, 2026-12-23): listed for him, he decides.
- Q: Airbnb messages? — A (Adrien, 2026-12-23): pasted by Claude after the release, Adrien logs in Playwright.
- Q: An app order taken months ahead holds the last units of a stock article for months (review 2026-12-23). — A
  (Adrien, 2026-12-23): pre-order without stock until J-7, staff told if short then (rules 3bis-3e).
