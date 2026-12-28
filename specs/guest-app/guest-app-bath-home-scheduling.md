# Guest app — schedule the nordic bath from the home screen

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/guest-app-bath-home-scheduling` _(built on `feature/pricing-components-c`, ships with the pricing refonte in 4.2.0)_ |
| **Created** | 2026-11-13 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary for decision** | [`docs/specs/2026-11-13-guest-app-bath-home-scheduling.html`](../../docs/specs/2026-11-13-guest-app-bath-home-scheduling.html) — interactive mock-up |

---

## 1. Context

Every stay at Domaine Solio gets **one hour of nordic bath offered** (2026-09-23), and a guest can buy more hours
when booking (site, devis) or later. Today:

- The guest app sells bath slots from the shop (`SlotPickerPage`, specs/guest-app/guest-app.md rules 28-31) and its home shows a
  highlight « Un bain nordique ce soir ? » only when a slot is still free today (`homeHighlight.js`, key `bath`). The
  highlight sells; it never says what the guest **already owns**.
- Hours the guest **owns but has not placed** — the offered hour, hours bought with the stay — can only be placed by the
  operator in the arrival SAS (« Planifier », `hourly-resources/schedulingModel.js` `hoursRemaining`). A guest who
  arrives at 21:00 or wants to plan ahead from J-7 cannot do it.
- When owned hours are placed in the evening band, the stay owes the evening difference. The pricing refonte already
  values the offered hour at the **day rate** (specs/pricing/pricing-components.md rule 24, diff 4) and carries the evening
  difference as a component of the session line (rule 90.3). With the current lodger grid (day 30 €, evening 50 €
  from 20:00) an offered hour taken in the evening owes **20 €** — the same gap as the external grid (50 € / 70 €),
  which is how Adrien states it.

## 2. Goal

From the home of the guest app, a guest who owns bath hours sees them and places them in two taps — all in a row or
spread over the stay — and can add extra hours in the same screen; the screen shows, before the guest commits, the
exact amount due (evening supplement, extra hours), computed by the server.

## 3. Functional rules

### 3.A What the guest owns

1. **Owned hours** of a stay, per hourly resource sold in the guest app: the hours its stay line holds and has not
   placed (`includedHoursLeft`, the very hours an order places at no charge, guest-app rule 82) plus the offered
   minutes the stay is granted and no line carries yet (`sold.freeMinutes.left`). Computed by the server only; the app
   receives `ownedMinutes`, split `offeredMinutes` / `heldMinutes`. A held hour is said « comprise dans le séjour »,
   never « réglée »: the line may not be paid yet.
2. **Placed sessions** of the stay that have not ended yet are listed on the card, oldest first.
3. A stay of a platform keeps the offered hour on the same terms as today (granted by the catalogue's free minutes); this
   spec changes nothing to who is granted what.

### 3.B The home card

4. A **bath card** sits on the home while (a) the shop sells an hourly resource to the
   lodging, (b) the stay has not ended, and (c) the guest owns hours **or** has an upcoming session **or** a slot is
   still bookable before the check-out. Its place (Q2): right under the stay card, above the tiles, while hours are
   to schedule; under the tiles in the two other states.
5. Its three states (wording in §6):
   - **To schedule** — owned hours > 0: « 1 h offerte à programmer » (with « En journée, ou en soirée avec 20 € de
     supplément »), « 3 h à programmer » (with « 1 h offerte, 2 h comprises dans le séjour · À la suite ou réparties sur
     le séjour »). Button « Programmer ».
   - **Scheduled** — owned hours = 0 and an upcoming session: the sessions (« ven. 14 nov. · 18 h – 19 h »), then two
     buttons stacked full width, same height (44 px) and width: « Ajouter une heure » (filled) and « Changer une
     séance » (outlined, opens the contacts sheet, rule 21).
   - **Offer** — nothing owned or placed: « Un bain nordique pendant le séjour ? » / « 30 € l'heure · 50 € en soirée »,
     button « Réserver ». When a slot is still bookable today, the offer takes the former highlight's words: « Un bain
     nordique aujourd'hui ? » before 18:00, « … ce soir ? » from it, with « Premier créneau libre à 20 h » before the
     prices (`firstSlotToday`, heat-up counted from now). No rate can be read when no slot is left to book: the card
     then shows no price line rather than « 0 € l'heure » (review of 2026-11-15).
6. One bath message on the home, never two. The card shows wherever the former `bath` highlight could (it needs the
   shop, the highlight led to it), so the `bath` highlight is **removed** from `homeHighlight.js` and its timely words
   moved into the offer state (rule 5) _(implementation, 2026-11-15: keeping a highlight that can never show would be
   dead code)_.
7. From the booking the card shows like the rest of the app (the app opens at the booking, no longer seven days before the arrival (Amended 2026-12-23 by specs/emails/stay-app-from-booking.md)); the days offered
   stay inside the stay, as for every bath slot of the app.

### 3.C Scheduling

8. « Programmer » opens the scheduling screen with `N` = owned hours. « Réserver » and « Ajouter une heure » open it
   with `N` = 0 and one extra hour.
9. **Mode.** When `N + extra ≥ 2`, a two-way switch: **« À la suite »** (default) / **« Réparties »**. With one hour
   there is no switch.
10. **À la suite** = one session of `N + extra` consecutive hours on one day. The server lists, per day, the start times
    where that many consecutive slots are all bookable (same judgement as one slot: availability, heat-up, turnover,
    service hours, stay bounds). A day without one is not shown; when no day has one, the screen says so and offers
    « Réparties ». When the block is longer than the hours the stay holds, the order places its first hours on the
    stay's line and sells the rest as a line of its own (guest-app rule 82): 2 held hours + 1 more from 11:00 to 14:00
    cost 30 €, not 90 €. The two halves touch and make one continuous bath, with no turnover between them (Adrien,
    2026-11-15, after the review found the whole block sold).
11. **Réparties** = `N + extra` sessions of one hour, chosen freely on any days of the stay, several on one day allowed.
    A counter « 2 sur 3 placées » follows the selection. Tapping a slot once the count is reached is refused in place:
    the slot shakes and the line under the counter says « 3 sur 3 déjà choisies — retirez-en une ou ajoutez une
    heure »; when the extra hours are already at their maximum the line stops at « retirez-en une. » (review of
    2026-11-15). Placing fewer than owned is allowed: the rest stays « à programmer », counted as the owned hours less
    the hours placed, because the order places the held hours first and buys only what goes beyond them.
    _(Amended 2026-12-04 by specs/guest-app/guest-app-feedback-4-14.md rules 2-5: each day of the grid and of the blocks carries the guest's own sessions, drawn first as « Votre séance » — « Déplacer » while movable — and the day chip says « Réservé »; the calendar opens on today when it is a day of the stay, else on the stay's first day, the server naming it with `openOn`.)_
12. Slots are those of `slotsForStay` (only `free` and `evening` states), so the evening ones keep their gold dot and
    « tarif soirée ».

### 3.D Extra hours

13. A stepper « Heures en plus » (0 to the resource's `maxQuantity`, at least 1 when the guest owns nothing) sits in
    the same screen, with the hourly price. Each extra hour raises the count to place; **an extra hour is only ever
    bought with its slot** — the app never sells unplaced hours.
14. In « Réparties », adding an hour by tapping « ajoutez une heure » in the refusal line raises the stepper and takes
    the tapped slot.

### 3.E Price — always the server's

15. Before every commitment the screen shows the server's quote (`POST /orders/quote`, the app's one quote) with the
    bath line's `breakdown`, line by line:
    - owned hours: « Comprise dans le séjour · 2 h » / « Offerte · 1 h », 0 €;
    - each owned hour placed in the evening band: « Supplément soirée » = lodger evening rate − lodger day rate
      (today 50 − 30 = **20 €**), less what the sold line already billed above the day rate (`eveningCredit`);
    - the extra hours at their band (30 € day, 50 € evening): « En plus · 1 h ».
    The breakdown is words only: its parts always add up to the line's total, computed by the existing order pricing
    (`price()`, `orderSupplement`, rules 81-83). The total does not depend on which owned hour lands on which slot: the server values owned hours at the day rate
    (pricing-components rule 24) and prices the placed sessions on the bands.
16. The lodger grid is the reference for the supplement (decided 2026-11-13); the external grid is never read on a
    stay.

### 3.F Commit

17. **Total 0 €** → button « Confirmer mes séances »: `POST /orders` with `payment: 'none'`; the held hours' sessions
    join the stay's line (guest-app rule 82, `placeOnHeld`), the offered minutes price at 0 €; nothing is sold. The 0 €
    guard (guest-app rule 55, `freeCovers`) counts the held hours as well as the offered minutes _(fix, 2026-11-15:
    placing a held hour in the day was refused « ne se commande pas dans l'application »)_.
    _(Amended 2026-11-27 by Adrien: the terms owed are shown and ticked on the page.)_ This path skips the cart, so the page
    itself asks the terms the quote says are owed (`quote.termsRequired`), as the cart does (rule 37 of
    `specs/gift-vouchers/gift-voucher-campaigns.md`): `TermsAcceptance` above the sticky button (checkbox + « Lire »), the button
    closed with « Acceptez les conditions générales pour commander. » until each owed version is ticked, `acceptedTerms` sent with
    the order; `TERMS_OUTDATED` re-asks the quote so the new version shows. Nothing owed (already accepted) → nothing asked. The paid
    path goes to the cart, which asks them.
18. **Total > 0 €** → button « Confirmer · 20 € »: the line goes to the cart (`cart.replace`), whose payment choice is
    the app's own (card first, « sur la note »; specs/guest-app/guest-app.md). Placement and sale are **one** order, the existing
    one: the held hours placed, the evening supplement a line of its own (rules 81-83), the extra hours a new resource
    line with their sessions. A card payment abandoned or refused places nothing (the order's rules 35-36).
19. The order re-judges every slot: a slot taken meanwhile refuses the whole order, the screen says the server's
    sentence and reloads the slots or blocks, so the next free ones show (« Never a dead end »). A quote the server
    refuses is said the same way, and the button stays closed.
20. The placement is recorded like every order (« Commande client #N » in the stay history), and the planning card
    shows the sessions like any other.
21. Moving or cancelling a placed session from the app is **out of scope** (Q1) — **except** the move of a session _(amended 2026-12-03, `specs/guest-app/guest-bath-session-move.md` rules 1-5, after `guest-app-arrival-time.md` rules 33-36)_:
    the « Scheduled » card's « Changer une séance » button opens that shift (`GET/POST /shop/resources/:id/shifts`, `bathShift.js`: before heating to any free slot of the stay, while heating later by one hour at most the same day, a
    started session not at all; judged by the planning, the evening difference quoted and paid, a cheaper band keeping what is collected). When the shift is not possible the sheet says
    why and offers the contacts, which is rule 21's former behaviour. Cancelling a session stays out of scope.
22. **A refused order leaves nothing stale** _(added 2026-11-28, loop R4)_. Whatever the refusal of `POST /orders` (`SLOT_TAKEN`,
    `SLOT_UNAVAILABLE`, `TERMS_OUTDATED`, `TERMS_NOT_ACCEPTED`, a 0 € quote whose total moved — 400 « Choisissez un mode de
    paiement »), the page asks the quote again and reads the session card again; after `SLOT_TAKEN` / `SLOT_UNAVAILABLE` it also
    drops the picked sessions (spread) or the picked start (suite), so the button closes until the guest chooses again. When the
    new quote is above 0 €, rule 18 takes over (the line goes to the cart). Test: `BathPlanPage.refusals.test.jsx`.
    _(Amended 2026-11-28, loop R2)_ The stepper's floor follows the card: when a re-read brings the held hours to 0, the extra hours are clamped
    to 1 (« 1 sur 1 », never « 0 sur 0 ») and the refusal banner is cleared; any later change of selection (slot, block, stepper, mode) also clears a
    stale banner, and « ajoutez une heure » then counts from the hours shown (2 sur 2, not 2 sur 1). Tests: `BathPlanPage.refusals.test.jsx` (3 more).
    _(Amended 2026-12-17)_ A free booking whose answer is lost (`NETWORK`) or still being written (`ORDER_IN_PROGRESS`) keeps its Idempotency-Key, like the cart: the next tap is the same order, not a second one refused `SLOT_TAKEN`. Test: `BathPlanPage.retry-key.test.jsx` (1).
    _(Amended 2026-11-29, loop R3, RL3-9)_ The floor and the banner follow any drop, not only the drop to 0: when the held hours fall from N to
    N-1 under the page, the lost hour moves into the extra hours (capped at the card's maximum), so the total holds (« 2 sur 2 »), both picks
    stay, the quote is asked again (« Confirmer · 30 € ») and the stale banner is cleared. Test: `BathPlanPage.refusals.test.jsx` (1 more).
    _(Amended 2026-11-29, loop R4, guest-demo-bath-9)_ That compensation applies only while a pick or a block survives the drop. After a
    `SLOT_TAKEN` / `SLOT_UNAVAILABLE` the picks are already empty, so nothing is pre-set: the stepper stays at its floor (2 h → 1 h reads
    « 0 sur 1 », 2 h → 0 h reads « 0 sur 1 », never « 0 sur 2 ») and a slot refusal keeps its message across the owned-hours change (the
    next pick clears it). Test: `BathPlanPage.slot-refusal.test.jsx` (2).
23. **« Changer une séance » asks before it opens** _(added 2026-11-29, Adrien — no mock-up, decided in the dialogue; amended 2026-12-03: the button opens the move of rule 21 when it can, the contacts otherwise; only a session that has started refuses, `guest-bath-session-move.md` rule 4)_. Rule 21 stands (otherwise
    the button leads to the contacts), but a session that has started can no longer be moved by the guest (a session being lit, or lit, moves one hour later at most, and the staff is warned; it was refused by anyone before 2026-12-03 (`specs/resources/resource-ignition-task.md` rule 9: the
    ignition time — start minus the resource's heat-up — has passed, or its « Démarrer » is ticked). So the button first asks GuestFlow
    (`GET /shop/resources/:id/move-check` → `{ movable, message }`, the server's answer, fat backend): when no session to come can be moved, the home shows the
    server's sentence « Le bain est déjà en chauffe : l'heure ne peut plus être changée. » (« The bath is already heating: the time can no longer be changed. »
    in English) in the app's own error component, right above the card that was tapped (the scheduled card sits below the tiles: a banner at the top of the page would be
    off-screen on a phone), and the contacts stay closed. A fresh `/me` (the session ended, the card changed) drops the sentence. A movable session, or a check the app cannot read (offline),
    opens the contacts as before: the server refuses a move whatever the app did. Tests: `guest-bath-move-check.unit.test.js` (5), `HomePage.change-session-lock.test.jsx` (5).
24. **One state of what the stay includes of a bath** _(2026-12-25, loop December 3, guest-shop-9; reads rules 1, 4-5, 17)_. The server states it once as `{ total, placed }` in hours — the hours
    the stay's lines hold plus the offered minutes no line carries yet, and how many of them sessions use — and the home's card (`included`, served for the card's own wording, not read by the client yet), the shop's tile (its label is derived from it on the server) and the picker
    (`included`, the one the client reads) all come from it: `total - placed` is what is left to place. An hour the stay holds and has not placed is never also told « offerte — déjà utilisée »: the tile and the picker say
    it is included and to schedule, the used-up wording appears only when nothing is left. Each slot carries `fullPriceLabel` (what it costs once the included hours are gone) where it differs from
    `priceLabel`, and the picker (`SlotGrid`, `includedMinutes`) tags « Offert » only on the first `total - placed` hours among the slots picked, the earliest first, the others at their price.
    Tests: `guest-shop-included-state.unit.test.js` (3), `SlotGrid.included-hours.test.jsx` (4).

25. **One page books the bath** _(Adrien, 2026-12-26, loop December 3 round 2, guest-shop-6; replaces the shop's own slot picker)_. The shop's bath tile opens this page (`/bain/programmer/:id`; the former `/boutique/bain[/:id]` paths render it too, and the home's tile
    with no id). With no home card for the bath (no hour held, nothing booked yet) the page reads the shop's own bath article (name, category, `maxQuantity` as the extra hours' ceiling): one hour to pick, « Heures en plus » to add more, the closed shop's sentence instead of a grid.
    When the article carries equipment (rule 21 of `specs/resources/per-person-equipment.md`) each picked session has a count stepper; the count rides on the session sent to the quote, the price stays the server's. The sessions the basket already holds
    for this bath come back (once): a single session longer than one hour as the « À la suite » block, otherwise as picks of « Réparties ». A session the quote says is no longer free carries a « Retirer » button that takes it off; in « Réparties » its hour leaves the extra ones too, in « À la suite » the hours stay the guest's choice. The former `SlotPickerPage` no longer exists.
    Tests: `ShopPage.bath-door.test.jsx` (1), `BathPlanPage.shop-door-equipment.test.jsx` (1), `BathPlanPage.shop-door-closed.test.jsx` (1), `cart.integrity.test.jsx` (rule 29 case).
26. **The card warns of the heat-up** _(Adrien, 2026-12-28; mock-up `docs/specs/2026-12-28-guest-app-bath-heat-notice.html`)_. Guests
    think an hour's notice books the bath. While the card is in the « to schedule » or « offer » state (rule 5), one line, written by the
    server from the resource's own « Montée en chauffe » and « Prévenance client » (`specs/resources/hourly-resource-booking-notice.md`),
    stands between the detail (or the sessions) and the buttons: « Le bain met 5 h à chauffer : réservez votre séance à l'avance. »,
    or, when the notice is the longer of the two, « … : réservez au moins 7 h à l'avance. » (the stricter of heat-up and notice holds a
    cold slot, `hourly-resource-booking-notice.md` rule 4; a notice under the heat-up changes nothing). No line
    when the resource needs no heat-up, nor in the « scheduled » state: a placed session needs no warning. The line is a gold-framed
    row (`.bathcard .notice`, the clock glyph); it changes no booking rule — the slots offered already count the heat-up — and adds
    no setting. Not on the scheduling screen, which offers reachable slots only.

## 4. Architecture

Built on `feature/pricing-components-c`. It adds no write path: the quote and the commit are the app's existing
`POST /orders/quote` and `POST /orders` with one `{ kind: 'resource', id, sessions }` line, so the price has one source
(the refonte's order pricing) _(implementation, 2026-11-15: the four `/guest/bath/plan` routes first drafted here were
dropped for that reason)_.

### 4.1 Server

| Layer | File | Change |
|---|---|---|
| plugins / guest-app | `server/src/plugins/guest-app/bathPlan.js` | **new**, pure: `ownedOf` (rule 1), `upcomingSessions` (rule 2), `cardState` / `cardView` (rules 4-6, FR/EN words), `consecutiveBlocks` (rule 10). |
| plugins / guest-app | `server/src/plugins/guest-app/controllers/shopController.js` | **new** `bathCards(guest, at, lang)` (rules 1-6, from `soldFor`, `includedHoursLeft` and `slotsForStay`) and `blocks` (`GET /shop/resources/:id/blocks?hours=N`, rule 10: candidates of `consecutiveBlocks`, each judged whole by `scheduler.validateSessions`). `firstBathSlotToday` removed (rule 6). |
| plugins / guest-app | `server/src/plugins/guest-app/controllers/sessionController.js` | `/me` answers `bath` (the cards) when the lodging shows both the bath and the shop. |
| plugins / guest-app | `server/src/plugins/guest-app/controllers/ordersController.js` | a bath quote line carries `breakdown` (rule 15); `freeCovers` counts the held hours (rule 17). The stored order snapshot never keeps `breakdown`. |
| plugins / guest-app | `server/src/plugins/guest-app/homeHighlight.js` | the `bath` highlight removed (rule 6). |
| plugins / guest-app | `server/src/plugins/guest-app/routes/public.js`, `server/src/plugins/guest-app/index.js` | the `blocks` route; `bathCards` wired into the session controller. |
| plugin / guest-app | `server/src/plugins/guest-app/bathPlan.js`, `server/src/plugins/guest-app/controllers/shopController.js`, `server/src/plugins/guest-app/routes/public.js` | rule 23 _(2026-11-29)_: `movable` (pure) and `GET /shop/resources/:id/move-check`. |
| plugin / guest-app | `server/src/plugins/guest-app/bathPlan.js`, `server/src/plugins/guest-app/controllers/shopController.js` | rule 26 _(2026-12-28)_: `heatNotice` (pure, FR/EN) gives the card's `notice` from `heatUpMinutes` / `noticeHours`; `bathCards` passes the resource's `heatUpMinutes` and `bookingNoticeHours`. |
| plugins / guest-app | `server/src/plugins/guest-app/manifest.json` | 1.2.0 and its French changelog. |

### 4.2 Client (guest app, `server/src/plugins/guest-app/apps/guest/src/`)

| Layer | File | Change |
|---|---|---|
| components | `server/src/plugins/guest-app/apps/guest/src/components/BathPlanCard.jsx` | **new**, specific: the home card, three states (rule 5), buttons stacked; the heat-up warning row before the buttons (rule 26, `.bathcard .notice` in `server/src/plugins/guest-app/apps/guest/src/styles.css`). |
| components | `server/src/plugins/guest-app/apps/guest/src/components/Segmented.jsx` | **new**, generic: a two-or-more-way switch with a sliding thumb. |
| components | `server/src/plugins/guest-app/apps/guest/src/components/QuantityStepper.jsx` | reused for « Heures en plus ». |
| components | `server/src/plugins/guest-app/apps/guest/src/components/TermsAcceptance.jsx` | reused above the sticky button at 0 € (rule 17). |
| hooks | `server/src/plugins/guest-app/apps/guest/src/hooks/useLineQuote.js` | `reload()` asks the same line again (after `TERMS_OUTDATED`). |
| components | `server/src/plugins/guest-app/apps/guest/src/components/SlotGrid.jsx` | optional `refusedKey` (the refused slot shakes); a day chip holding a selected slot carries a dot. |
| pages | `server/src/plugins/guest-app/apps/guest/src/pages/BathPlanPage.jsx` | **new**, route `/bain/programmer/:id` (`?ajout=1` opens it with one extra hour). |
| pages | `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx` | renders the cards (Q2 place); the `bath` highlight branch removed. |
| services | `server/src/plugins/guest-app/apps/guest/src/services/api.js` | `blocks(resourceId, hours)`; `moveCheck(resourceId)` (rule 23). |
| pages | `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx` | rule 23: « Changer une séance » asks `moveCheck` first and shows a refusal in `ErrorAlert`. |
| i18n / styles | `server/src/plugins/guest-app/apps/guest/src/i18n/fr.json`, `server/src/plugins/guest-app/apps/guest/src/i18n/en.json`, `server/src/plugins/guest-app/apps/guest/src/styles.css` | `bathPlan.*` strings (`hl.bath` removed); `.bathcard`, `.seg`, `.bathplan` rules. |

No change in the GuestFlow admin client: the sessions show on the planning, the fiche and the SAS as today.

### 4.3 API

```
GET  /public/v1/guest/me
  → { …, bath?: [{ resourceId, name, state: 'toSchedule'|'scheduled'|'offer', eyebrow, title, detail, notice: string | null,
       ownedMinutes, offeredMinutes, heldMinutes, maxExtraHours, priceLine, firstSlotToday?,
       upcoming: [{ date, start, end, label }], actions: [{ key: 'schedule'|'add'|'change', label }] }] }
GET  /public/v1/guest/shop/resources/:id/blocks?hours=N      (2 ≤ N ≤ 12)
  → { open: true, hours, days: [{ date, label, starts: [{ start, end, eveningMinutes }] }] }
  | { open: false, closedReason, days: [] } | 400 INVALID_INPUT | 404 ITEM_NOT_FOUND
GET  /public/v1/guest/shop/resources/:id/move-check      (rule 23)
  → { movable: boolean, message: string | null } | 404 ITEM_NOT_FOUND
POST /public/v1/guest/orders/quote   (existing) — a bath line now carries
  breakdown: [{ key: 'held'|'offered'|'evening'|'extra', hours?, label, amount, amountLabel }]
POST /public/v1/guest/orders         (existing) — unchanged
```

## 5. Data model

No new table, no new column. Sessions land in `reservation_resources.sessions` (owned hours) or in the new lines the
refonte writes (extras, evening component), and the history in `reservation_history`.

## 6. UI / UX

The interactive mock-up is the reference: `docs/specs/2026-11-13-guest-app-bath-home-scheduling.html`.

- **Card** (« Domaine Solio » tokens, specs/guest-app/guest-app.md §6): eyebrow « BIEN-ÊTRE », title in Marcellus, one line of
  detail, one filled button. Night photo fallback like the bath highlight. When the card holds two buttons they are
  stacked, full width, same height and same width, aligned on the same left edge (reviewed on the mock-up 2026-11-13:
  a text button beside a filled one read as misaligned).
- **Scheduling screen**: AppBar « Bain nordique », the owned line (« 1 h offerte · 2 h réglées »), the mode switch,
  day chips, then either start times (« À la suite », each chip « 18 h – 20 h », evening part marked) or the slot grid
  with the counter (« Réparties »), the stepper « Heures en plus », the quote lines, the sticky button with the total.
- **Refusal**: the over-count slot shakes 2× (reduced motion: no shake, the line alone), the line under the counter
  names the two ways out.
- **Mobile** (< 900 px): full-screen page, sticky button in the thumb zone. **Desktop** (≥ 900 px): a page beside the
  rail like the bath picker, slot grid on 4 columns _(implementation, 2026-11-15: the existing bath picker is a page,
  not a dialog; the two screens stay alike)_.
- **Heat-up warning** (rule 26, mock-up `docs/specs/2026-12-28-guest-app-bath-heat-notice.html`): a gold-framed row (amber tint and
  hairline, 13 px, the clock glyph) between the detail and the buttons, in the « to schedule » and « offer » states.
- Strings: card « 1 h offerte à programmer » / « 3 h à programmer » / « 1 h offerte, 2 h comprises dans le séjour » / « Programmer » /
  « Vos séances » / « Ajouter une heure » / « Changer une séance » / « Réserver » / « Le bain met 5 h à chauffer : réservez votre séance à
  l'avance. » / « … réservez au moins 7 h à l'avance. » ; screen « À la suite » / « Réparties » / « 2 sur 3 placées » /
  « Heures en plus » / « Supplément soirée » / « Confirmer mes séances » / « Confirmer · 20 € ». English in `en.json` and in `bathPlan.js`.

## 7. Test plan

Server (`server/src/plugins/guest-app/tests/`, 27 cases):
- `guest-bath-heat-notice.unit.test.js` (3) — rule 26: the warning from the heat-up alone or with the notice, FR/EN, none without heat-up or
  once a session is placed.
- `guest-bath-move-check.unit.test.js` (5) — rule 23: the move-check route answers from the stay's sessions, in the stay's language.
- `guest-bath-plan-units.unit.test.js` (6) — owned minutes, sessions to come, the states, the words of each state, the
  offer's « aujourd'hui / ce soir », the « à la suite » chains.
- `guest-bath-plan-routes.unit.test.js` (13) — through the real routes and the hourly-resources scheduler: the cards of
  `/me` (offered only, held hours, scheduled), no bath highlight beside the card, blocks of 2 h (a taken hour breaks
  them, evening counted), a nonsense `hours` refused, the breakdown (offered in the day 0 €, offered in the evening
  10 € on the test grid, held hours in the evening, 1 offered + 1 extra in a row whatever the allocation, parts adding
  up to the total), a 0 € placement of a held hour that sells nothing and turns the card to « scheduled »; 2 held hours + 1 more in one 3 h block with a 15-minute turnover (30 €, the held line takes 11-13, a line of its own sells 13-14).
- Existing suites moved to the card: `guest-app-home` (the bath has no highlight), `guest-app-slots` rule 11 (the card's
  « aujourd'hui / ce soir »), `guest-app-first-bath-slot-heat` (`firstSlotToday` counts the heat-up from now).

Guest app (Vitest, `apps/guest/src/__tests__/`, 30 cases, fixtures in `bathPlanFixtures.jsx`; `BathPlanPage.refusals.test.jsx` (6) is rule 22):
- `BathPlanCard.states.test.jsx` (3) — states, place above or below the tiles, stacked buttons, contacts sheet.
- `BathPlanCard.heat-notice.test.jsx` (2) — rule 26: the server's warning with its clock before the buttons; nothing without one.
- `HomePage.change-session-lock.test.jsx` (5) — rule 23: the server's sentence beside the tapped card, the contacts of a movable or unreadable check, the refusal dropped when a fresh `/me` arrives (language switch).
- `BathPlanPage.modes.test.jsx` (4) — no switch at 1 h, blocks asked with `hours=N`, no block → « Réparties », the
  over-count refusal and « ajoutez une heure » (the mode stays « Réparties »).
- `BathPlanPage.quote.test.jsx` (3) — the server total on the button and the cart, the 0 € order sent with
  `payment: 'none'`, a refused quote said with the button closed.
- `BathPlanPage.refusals.test.jsx` (6) — rule 22 (loop R4, R2, R3): `SLOT_TAKEN` asks the quote and the card again, drops the ghost pick and closes the button; a price that moved under a 0 € quote (`choosePayment`) asks the quote again and the button follows the new total; held hours dropping to 0 or from 2 to 1 keep the count and the picks and clear the banner; the banner goes once another slot is picked.
- `BathPlanPage.slot-refusal.test.jsx` (2) — rule 22 (loop R4, guest-demo-bath-9): a slot refusal with the held hours dropping (2 h → 1 h, 2 h → 0 h) pre-sets no paid hour and keeps the « créneau pris » message.
- `BathPlanPage.terms.test.jsx` (5) — rule 17 (2026-11-27): the terms shown and the button closed until ticked, `acceptedTerms` sent, « Lire »,
  nothing owed → nothing asked, `TERMS_OUTDATED` re-asks, above 0 € the page asks nothing.

E2E: none. The Playwright suite does not serve the guest app (a separate Vite app); the scenario was played instead in a
real browser against the guest API on an isolated database (2026-11-15): offered hour in the evening → 20 €, 2 held
hours 20-22 h → 40 €, a 2 h day block confirmed at 0 € and the card turned to « Vos séances », the over-count refusal,
390 px and 1280 px, no horizontal scroll.

## 8. Out of scope

- Moving or cancelling a placed session from the app (Q1).
- Buying hours without a slot (decided 2026-11-13: an extra hour is bought with its slot).
- External bookings (specs/sas/outside-booking-sas.md).
- Any change to who is granted the offered hour, or to the grids themselves.

## 9. Open questions

None.

### Resolved (2026-11-13, Adrien)

- **Q1** — Moving or cancelling a session from the app: not in this spec; « Changer une séance » opens the contacts. A
  later spec can allow it up to the heat-up lead of the session.
- **Q2** — Place of the card: under the stay card while hours are to schedule, under the tiles otherwise.

- Built on the pricing refonte (PR C), not on master: the 20 € rule already lives there.
- The evening supplement reads the **lodger** grid (evening − day), not the external one.
- « Réparties » = free choice with a counter, several sessions a day allowed.
- An extra hour is bought **with its slot**, never as a credit to schedule later.
