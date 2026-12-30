# Guest app — « Demander une recharge », and the departure shown on the eve only

| Field | Value |
|---|---|
| **Status** | Draft |
| **Branch** | `feature/guest-app-ev-charge-request` |
| **Created** | 2026-12-30 |
| **Author** | Adrien |
| **Related PR** | — |

---

## 1. Context

The « Recharge » page (`specs/guest-app/guest-app-ev-charging.md` rule 15) tells a guest who is not being billed « Pour recharger
votre véhicule, demandez-nous d'activer la prise. » and gives no way to ask. The guest must find the team.

The home also speaks of the departure long before it matters: once the arrival SAS is done, « Vos horaires » turns into « Départ à
10 h · Partir plus tard ? » (`specs/guest-app/guest-app-early-late-booking.md` rule 4) and stays there for the whole stay.
The « Départ demain : les consignes » card already shows on the eve only.

## 2. Goal

The guest asks for a charge in the app and the staff phones ring; the home speaks of the departure on its eve only.

## 3. Functional rules

### 3.A Asking for a charge

1. **Where.** The « Recharge » page, under the price, when the stay is not the payer: a button « Demander une recharge ». It replaces
   « demandez-nous d'activer la prise ».
2. **When.** From the arrival SAS done (`arrivalSasDoneAt`, not the arrival time passed) until the stay's **departure hour** (a booked late
   departure moves it) or the departure SAS, whichever comes first. The server judges it, on read and on send.
3. **Before the SAS** the page shows the price and « La demande de recharge s'ouvre après votre accueil. », no button. After the departure
   hour: the price alone.
4. **Confirmed before sending**, like « Signaler mon arrivée »: « Demander une recharge ? », « L'équipe est prévenue et vient vous voir. »,
   « Confirmer », « Annuler ». No network: the sheet stays open with the error, nothing is queued.
5. **Sent**: the button gives way to « L'équipe est prévenue · 18 h 42 ». A second tap or a second phone of the same stay
   answers the first request and pushes nothing.
6. **Asking again** _(open question 2)_: the button comes back 30 minutes after a request left unanswered.
7. **Answered**: the stay becomes the payer (that spec's rule 5), from any device. The page then shows the charge. Once that charge is
   closed, the guest may ask again.
8. **Push to the staff**, existing channel « Recharge VE »: title « Recharge demandée — Le Gîte », body « Jean Martin · 18 h 42 ». It opens the
   home with the « Prise VE » dialog, **that stay preselected**; nothing is billed until the operator submits.
9. **The « Prise VE » line of the home** _(open question 3)_ reads « Demandée par Jean Martin · Le Gîte · 18 h 42 » until answered, or until
   rule 2 closes. Latest request first when several stays ask.
10. The request switches nothing and bills nothing. It stays possible while the house is silent or while another guest is billed: the team decides.
11. Demo stay: the button plays, nothing is stored nor pushed. French and English.

### 3.B The departure on the home

12. _(open question 1)_ The « departure » state of « Vos horaires » shows on the eve of the departure only, until 20:00 as today. A card payment
    awaited still shows at any time. Before the arrival SAS nothing changes: a later departure is still booked there with the arrival.

**Edge cases:**
- One-night stay → the eve is the arrival day: the departure card shows as soon as the SAS is done.
- Arrival SAS reopened → the button leaves; a request already sent stays on the staff's line.
- Reservation cancelled or deleted → its request is no longer listed.
- Departure hour changed by the operator → the window follows at the next read.

## 4. Architecture

Everything lives in the `guest-app` plugin's repository; paths are those it is laid at. No core nor SDK change.

### 4.1 Server side

| File | T/C | Responsibility |
|---|---|---|
| `server/src/plugins/guest-app/migrations.js` | T | Table `guest_ev_requests` |
| `server/src/plugins/guest-app/models/evChargesModel.js` | T | Insert, latest and pending requests, mark answered |
| `server/src/plugins/guest-app/evCharging.js` | T | Window, state and words of the request; `setPayer` answers it in its transaction |
| `server/src/plugins/guest-app/controllers/evChargingController.js` | T | Guest `POST`, push once stored |
| `server/src/plugins/guest-app/routes/public.js` | T | The route, behind the `evCharging` module and a stay session, rate limited |
| `server/src/plugins/guest-app/index.js` | T | Wiring |
| `server/src/plugins/guest-app/arrivalTime.js` | T | Rule 12, in the function that decides whether the card shows |

### 4.2 Client side

| File | T/C | Responsibility |
|---|---|---|
| `server/src/plugins/guest-app/apps/guest/src/pages/EvChargingPage.jsx` | T | Button, confirmation sheet, sent line |
| `server/src/plugins/guest-app/apps/guest/src/services/api.js` | T | `requestEvCharge()` |
| `client/src/plugins/guest-app/EvChargingHomeLine.jsx` | T | Rule 9; reads the push's stay and hands it to the dialog |

Components consumed: `BottomSheet`, `ErrorAlert`, `EmptyState`, `Icon` (guest app); `EvChargingDialog` and its existing `reservationId`
preselection (admin). None created.

### 4.3 API contract

| Method | Path | Purpose |
|---|---|---|
| POST | `/public/v1/guest/ev-charging/request` | → `{ sentAt, sentLabel }`. 409 `EV_REQUEST_CLOSED` outside rule 2 |
| GET | `/public/v1/guest/ev-charging` | gains `request: { state: 'early' \| 'open' \| 'sent', label } \| null` |
| GET | `/api/guest-app/ev-charging` | gains `requests: [{ reservationId, label }]` |

## 5. Data model

`guest_ev_requests` (plugin table): `id`, `reservationId`, `requestedAt`, `answeredAt` (NULL = waiting). New table, no existing row touched.

## 6. UI / UX

Interactive summary: `docs/specs/2026-12-30-guest-app-ev-charge-request.html`. One column on the guest app; targets ≥ 44 px; the sent line is
`role="status"`. The « Prise VE » line wraps on a phone.

## 7. Test plan

- Server, `guest-ev-charge-request.unit.test.js`: window (before SAS, after, at the departure hour, late departure, departure SAS), one push for two
  taps, asking again, answered by the payer change, cancelled stay, demo.
- Server, `departure-card-eve.unit.test.js`: mid-stay, eve before and after 20:00, one night, payment awaited, before the SAS.
- Guest app: page states and confirmation. Admin: home line, preselected stay from the push.
- Manual: guest page and home at 390 px, 900 px and 1280 px; one real push on a staff phone.

## 8. Out of scope

- Switching the socket on from the app, or billing without the operator.
- A push to the guest when the team answers.
- A desired time, a battery level or a message with the request.
- The bath guests of « Mon bain ».

## 9. Open questions

1. Which departure element waits for the eve: the « Départ à 10 h · Partir plus tard ? » card, the « à régler avant votre départ » notice, or both.
2. Asking again after 30 minutes, or once until the team answers.
3. The request also on the « Prise VE » line of the home, or the push alone.
