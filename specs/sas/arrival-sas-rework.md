# Arrival SAS rework — « En attente », Mon séjour notices, bath page, lighter steps

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-guest-app`: rules 1-3, 5, 6, 8-13, 13bis, 14-38, 40-45, 47 |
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

### B. Caution — « En attente »
4. A caution is **pending** when the arrival SAS is done, the caution amount is > 0, and it is neither received nor waived.
   The server derives it; no new column.
### C. Arrival complement — « En attente »
7. An arrival complement is **pending** when the arrival SAS is done, the complement is > 0, not paid and not deferred to
   check-out. The departure SAS keeps recalling it (`specs/sas/recall-unpaid-arrival-complement-at-checkout.md`).
   _(Amended 2026-12-25: `pendingOf(...).complement` keeps this meaning; the deferred complement is the separate `deferred` key, rule 42, section P.)_
### O. Pending items on the GuestFlow home
39. **Every « En attente » action leaves the fiche's history line** (loop r1 reservations-calendar-sas-2, 2026-12-09; payment ledger rule 76).
    « Reçue », « Pas de caution », « CB / Chèque », « Liquide » and the guest's paid note link flipping the complement write the same
    `paymentMarkEntries` line as the fiche (the model's `settleCaution` / `settleArrivalComplement`, one line per action); « En fin de séjour »
    writes the fiche's « Perçu en fin de séjour » line. A waiver reads « À recevoir → Sans caution ».
### P. What is left to pay at the departure (approved 2026-12-25)
46. **The departure line of the planning** carries, from the server (`departureDue: { pending, note }`):
    - `pending` > 0 → the red badge « Complément à percevoir : X € » (the arrival line's own, `planning-arrival-alerts.md` rule 4):
      the unpaid arrival complement, deferred or not, plus what the departure SAS billed and nobody collected;
    - `note` > 0 → the stay's purchases, a grey badge « Note : X € » on the closed line, never red (Q13).
    A deferred unpaid complement leaves the arrival line: the amount is written once, where it is collected. The « Accueil » role sees
    both, they are door money (`receptionView`).
## 4. Architecture

### 4.0 Section P (rules 42-47)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| reservations utils | `server/src/domains/reservations/utils/pendingStayItems.js` | T | the deferred complement and its lines, beside the pending ones (rules 42-43) |
| reservations utils | `server/src/domains/reservations/utils/stayNoteSettlement.js` | T | the deferred complement payable by card (rule 44) |
| reservations utils | `server/src/domains/reservations/utils/departureDue.js` | C | `departureDueOf` (`{ pending, note }`) and `salesOf` (the purchases left to pay), shared with `server/src/domains/reservations/utils/stayNoteSettlement.js` (rules 44, 46) |
| reservations utils | `server/src/domains/reservations/utils/upcomingArrivals.js` | T | `departureDue` on the departure row (rule 46); the deferred amount leaves the arrival line in `ReservationCard` |
| client | `client/src/components/DepartureMiniRow.jsx`, `client/src/components/ReservationCard.jsx` | T | the badges of rule 46 (`StatusBadge` through `PlanningLine`) |

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin `sas` | `server/src/plugins/sas/controller.js` | T | Drop `sasSales.breakfast/catering` from `getSas` and their commit branches; accept settlement `'pending'` |
| plugin `sas` | `server/src/plugins/sas/arrivalRecap.js` | T | « En attente » settlement in the recap plan (complement unpaid, not deferred) |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/pendingStayItems.js` | C | Derives pending caution and pending arrival complement (rules 4, 7) + complement detail lines; unit-tested |
| plugin `guest-app` | ~~`server/src/controllers/meController.js`~~ (or where `/me` lives) | T | Adds `notices` (rule 13) |
| plugin `hourly-resources` | `server/src/plugins/hourly-resources/sasStep.js` / `server/src/plugins/hourly-resources/index.js` | T | `data` serves the page (sessions with their day, hours left, `persons`); the scheduler provider now exposes `eveningNeed` / `eveningLines` (a moved session was priced at nothing without them); the commit hook is untouched and no longer fed by the arrival SAS |
| plugin `gate-access` | `server/src/plugins/gate-access/index.js` | T | No more `reservation.cards` contribution |
| `server/src/domains/catalogue/utils/` | `server/src/domains/catalogue/utils/breakfastComposition.js` | C | Limits per person, bread from persons, write like `commitArrivalSas` — shared by the SAS commit and the app; unit-tested |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | Arrival-complement card settlement + settled mid-stay note from a paid link |
| `server/src/database.js` | `server/src/database.js` | T | `reservations.breakfastComposedAt TEXT` |
| `server/src/domains/dashboard/utils/` | `server/src/domains/dashboard/utils/dashboardAttention.js` (+ `ctx.attention` of plugin `sas`) | T | « En attente » subject and its actions (rule 38) |
| plugin `online-payment` | reconciliation expected receipts | T | A mid-stay note settled through a link is one receipt (rule 37) |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/notificationService.js` | T | « Note réglée en ligne » on `stay-payments` (rule 36) |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/arrivalTimeChange.js` | T | `sessionAdds` (a first session) and `author` (the history says « SAS d'arrivée ») on `quote` / `apply` |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin `sas` | `client/src/plugins/sas/ReservationSasDialog.jsx` | T | Remove breakfast/catering sale steps; caution answers; « En attente » settlement |
| components | `client/src/components/sas/SasSettlementButtons.jsx` | T | `pending` option « En attente » |
| plugin `gate-access` | ~~`client/src/plugins/gate-access/GateAccessCard.jsx`~~ | removed | Rule 20 |
| plugin `hourly-resources` | `client/src/plugins/hourly-resources/SasBathPage.jsx` + `client/src/plugins/hourly-resources/DayStrip.jsx` + `client/src/plugins/hourly-resources/sasBath.js` | C | Booked / not booked views + inline day strip and slot grid (replaces `SasSchedulingStep` / `SasResourceSchedulingPage`, deleted) |
| pages | `client/src/pages/ReservationPage.jsx` | T | Bar icon via a plugin slot (`reservation.barActions`) |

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

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

- Server unit (`server/src/tests/arrival-sas-rework.unit.test.js`): pending caution / complement derivation; notices;
  note sections and totals; cancel note order (complement decreases) / card order (no refund, sale kept in the books); bath slot
  write re-check (409); J-7 migration only on seeded text; breakfast composition limits and write-through (same columns as
  the SAS, `breakfastComposedAt` respected by SAS defaults); breakfast push wording; « Régler ma note » amount, paid effect
  (arrival complement collected + settled mid-stay note), a sale after payment reopens an amount due; after an online
  payment: notices gone, departure SAS asks nothing for the paid parts, one `stay-payments` push, one expected receipt
  matched by reconciliation; home « En attente » lines and their five actions; SAS bath move priced like the guest app
  (dearer band → complement line, cheaper → only the uncollected part lowered); breakfast groups capped at N.

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.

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
