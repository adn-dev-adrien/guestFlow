# Guest app — the guest tells the staff they have arrived

| Field | Value |
|---|---|
| **Status** | Implemented (2026-12-11) |
| **Branch** | `feature/guest-arrival-signal` |
| **Created** | 2026-12-11 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary for decision** | [`docs/specs/2026-12-11-guest-app-arrival-signal.html`](../../docs/specs/2026-12-11-guest-app-arrival-signal.html) — interactive mock-up and the open choices of §9 |

---

## 1. Context

- The staff learns that a guest is on the estate only by seeing them. The push « Arrivée aujourd'hui à 16 h »
  (`pwa-push-notifications.md` rule 7, `utils/arrivalDeparturePushRunner.js`) fires at the **planned** hour, whether
  the guest is there or not; the bath's « Séance à 18 h » push (`plugins/hourly-resources/sessionPushRunner.js`) is the same.
- The guest app already has, on the home of a stay, the arrival card (`guest-app-arrival-time.md` rules 1-4,
  `ArrivalTimeCard.jsx`): from J-2 until the arrival SAS is validated, « À quelle heure pensez-vous arriver ? » /
  « Arrivée prévue à 18 h ». « Mon bain » (`guest-app-bath-session-access.md`) shows « Ma séance » (`SessionCard.jsx`)
  and has no arrival card (rule 9 of that spec).
- Staff pushes are per channel and per user (`utils/pushChannels.js`, `ctx.pushChannel`, Réglages › Notifications).
  The guest app has no push of its own: nothing here is sent to the guest.

## 2. Goal

On the day of the arrival, the guest (lodging or « Mon bain ») taps one button to tell the staff they are on the
estate; every staff phone that wants it rings, and the fiche shows the hour they said it.

## 3. Functional rules

### 3.A When the button shows

1. **Window.** The button shows from the planned arrival **− 3 h** (Europe/Paris) — the gate key's margin
   (`utils/stayWindow.js`) — until the arrival is validated or the day ends:
   - a **stay** (`preArrival` / `stay` session): from `startDate` + `checkInTime` − 3 h; the arrival hour the guest
     chose in the app (`guest-app-arrival-time.md`) moves it, being the fiche's `checkInTime`;
   - a **bath session** (« Mon bain », outside a stay): from the booking's `date` + `startTime` − 3 h.
2. **Gone** as soon as: the guest has signalled (rule 6 shows the « sent » state instead, until the end of the day);
   the arrival SAS is validated (`isArrivalValidated`: `arrivalSasDoneAt` or `checkInDone`; a bath:
   `resource_bookings.arrivedAt`); the reservation / booking is cancelled; the arrival day (session day) is over
   (Europe/Paris midnight) _(Q4, Adrien 2026-12-11)_. A bath session also drops it at its end (state « Terminée »).
3. **The server decides.** `/me` carries `arrivalSignal` (stay) or `/me/session` carries it (bath) only inside the
   window; the app never computes the window. A request outside it is refused (rule 9).
4. **Where.** The button reads « Signaler mon arrivée » / « Let us know you're here » _(Q2)_. A stay: inside the arrival card, which on the arrival day from the window's opening reads
   « Vous êtes arrivé ? » with the button « Signaler mon arrivée » first and « Changer l'heure » as the
   secondary action _(Q1, Adrien 2026-12-11)_. A bath: in « Ma séance », under the hours, the same button. No new card: the
   information is said once (`jamais-deux-fois-la-meme-info`).

### 3.B Confirmation and sending

5. **Confirm first** _(Adrien 2026-12-11: « il faut demander confirmation à l'utilisateur avant d'envoyer »)_. A tap
   opens a `BottomSheet`: « Prévenir l'équipe de votre arrivée ? » / « Let the team know you have arrived? », the
   line « L'équipe reçoit une notification sur son téléphone. », then « Confirmer » and « Annuler ». Nothing is sent
   before « Confirmer ».
6. **Sent.** After « Confirmer », the button is replaced by « L'équipe est prévenue · 16 h 42 » / « The team has been
   told · 4:42 pm » (the hour the server stored). No undo: a second signal is never sent for the same arrival.
7. **Once per arrival.** `POST` is idempotent: a second call (double tap, two phones of the same party, a replayed
   request) answers the first stored hour and pushes nothing (`ALREADY_SIGNALLED` is not an error for the app: it
   shows the sent state).
8. **No network.** The sheet keeps « Confirmer » and shows « Pas de réseau. Réessayez dans un instant. »; nothing is
   queued for later (an arrival signalled one hour late misleads more than no signal).
9. **Refusals** (409, the guest's language): `SIGNAL_CLOSED` (« Ce signal s'ouvre 3 h avant votre arrivée. » / after
   the day: « Ce signal n'est plus disponible. »), `ARRIVAL_DONE` (« Votre arrivée est déjà enregistrée. »). The app
   reloads `/me` on a refusal so the card shows the true state.
10. **Demo** (`guest-app-demo-mode.md`): the button shows in the arrival moment, the confirmation works, the sent
    state shows; nothing is stored, no push.

### 3.C What the staff receives

11. **Push channel** _(Adrien 2026-12-11)_: its own channel **« Client arrivé »** (`guest-arrived`), declared by the
    guest-app plugin with `ctx.pushChannel`, **on by default**, switched off per user in Réglages › Notifications like
    the others. Independent of « Arrivées » (the planned-hour push).
12. **Content.** Title « Client arrivé — {logement} » (a composed stay: its name, `stayName`); a bath « Client arrivé —
    {bain} ». Body « {client} · {16 h 42} (prévu {16 h}) »; a bath « {client} · séance {18 h – 20 h} ».
13. **Opens** the arrival SAS: a stay → `/planning?sas=arrival&reservationId=:id` (the fiche `/reservations/:id` when
    the SAS plugin is off, as `arrivalDeparturePushRunner.pushUrl`); a bath → `/passages/:id?sas=arrival` (as
    `sessionPushRunner.startUrl`).
14. The push is sent after the write is committed, in a contained `try/catch`: a push failure never fails the
    guest's request (`pwa-push-notifications.md` §3.4).

### 3.D What GuestFlow keeps

15. **The hour on the fiche** _(Adrien 2026-12-11)_. The signal's instant is stored. It shows:
    - on the reservation fiche (and the « Passage » fiche of a bath), under the arrival hour: « Arrivé à 16 h 42
      (signalé par le client) »;
    - on the planning, on the reservation's / booking's card of the arrival day: a chip « Arrivé 16 h 42 » _(Q3, Adrien 2026-12-11)_.
16. **It validates nothing.** The arrival SAS, `checkInDone`, the gate, the planning's arrival alerts and the
    reservation's status are unchanged: the staff still does the SAS. Once the SAS is validated, the fiche keeps the
    line (it is the history), the planning chip goes (the card's own « arrivé » state takes over).
17. The arrival-time push (`guest-app-arrival-time.md` rule 23) and this one never merge: different events.

**Edge cases:**
- Guest arrives earlier than planned − 3 h → no button (the window is the gate's); they call, as today.
- The operator changes `checkInTime` after the window opened → the window follows on the next `/me`; a signal already
  sent stays.
- A bath of a lodging guest (inside the stay) → no button on it: the stay's arrival is the one that counts.
- A stay and an outside bath the same day for the same person → two apps, two signals, two pushes: different visits.
- Reservation deleted after the signal → the row goes with it (foreign key cascade), nothing to show. A deleted bath booking leaves an unread row (no foreign key across plugins).
- A bath's push names the guest by the first name `sessionOf` gives (the greeting name), not the full name.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| plugins/guest-app | `server/src/plugins/guest-app/arrivalSignal.js` | C | Pure: the window (rules 1-3: `stayWindow`, `sessionWindow`), the state (`stateOf`), the card's field and its FR/EN words (`view`), the POST's answer (`sentAnswer`), the push's title / body / url (`pushOf`, `pushUrl`), the staff's line and chip (`staffView`); `PUSH_CHANNEL = 'guest-arrived'` |
| plugins/guest-app | `server/src/plugins/guest-app/controllers/arrivalSignalController.js` | C | `POST /arrival-signal` (judge the window, insert once, push after commit; demo branch), `viewOf` (the field `/me` and « Ma séance » carry), the staff's reads (`reservationRead`, `bookingRead`, `pending`) |
| plugins/guest-app | `server/src/plugins/guest-app/models/arrivalSignalsModel.js` | C | `guest_arrival_signals`: `ofReservation`, `ofBooking`, `insertOnce`, `since` |
| plugins/guest-app | `server/src/plugins/guest-app/demoOrders.js` | T | `signalOf` / `signal`: a demo session's simulated signal, in memory (rule 10) |
| plugins/guest-app | `server/src/plugins/guest-app/controllers/sessionController.js`, `server/src/plugins/guest-app/controllers/bathSessionController.js` | T | `/me.arrivalSignal` (stay); `arrivalSignal` inside the « Ma séance » card, so `/me.session` and `/me/session` both carry it (bath) |
| plugins/guest-app | `server/src/plugins/guest-app/routes/public.js`, `server/src/plugins/guest-app/routes/admin.js`, `server/src/plugins/guest-app/refusals.js` | T | `POST /arrival-signal` under `limiters.arrivalTime` (the existing per-stay / per-booking guest limiter, 20 an hour, a refusal is free); the three admin reads; the words of `SIGNAL_CLOSED` (`signalNotYet`, `signalClosed`) |
| plugins/guest-app | `server/src/plugins/guest-app/index.js`, `server/src/plugins/guest-app/migrations.js`, `server/src/plugins/guest-app/manifest.json` | T | `ctx.pushChannel({ key: 'guest-arrived', label: 'Client arrivé' })`; migration `guest_arrival_signals_v2`; the reception's allowlist for the three reads; minor bump 1.25.0 |
| plugins/hourly-resources | `server/src/plugins/hourly-resources/manifest.json` | T | patch bump 1.39.1 (two slots below render inside its pages) |

No core table changes: the signal belongs to the guest app (switching the plugin off hides it everywhere).

### 4.2 Client side

Guest app (`server/src/plugins/guest-app/apps/guest/src/`):

| File | T/C | Responsibility |
|---|---|---|
| `server/src/plugins/guest-app/apps/guest/src/components/ArrivalSignalSheet.jsx` | C, specific | The confirmation sheet (rule 5), its no-network and refusal lines (rules 8-9); shared by the stay and the bath. Also exports `ArrivalSignalSent`, the sent line (rule 6) both cards show |
| `server/src/plugins/guest-app/apps/guest/src/components/ArrivalTimeCard.jsx` | T | The « Vous êtes arrivé ? » state (new props `signal`, `onSignal`): « Signaler mon arrivée » first, « Changer l'heure » second (« Reprendre le paiement » kept while a payment is awaited); once sent, the line and no button |
| `server/src/plugins/guest-app/apps/guest/src/components/SessionCard.jsx` | T | The same button and sent line in « Ma séance » (new prop `onSignal`) |
| `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx` | T | Opens the sheet; reloads `/me` (and « Ma séance ») after a send or a refusal |
| `server/src/plugins/guest-app/apps/guest/src/services/api.js`, `server/src/plugins/guest-app/apps/guest/src/i18n/fr.json`, `server/src/plugins/guest-app/apps/guest/src/i18n/en.json`, `server/src/plugins/guest-app/apps/guest/src/styles.css` | T | `signalArrival`; the four sheet words (`signal.*`); the `.sent` line's style |

Admin client (`client/src/`). No existing slot fitted a fiche line or a planning chip, so three slots are added to the core and to `hourly-resources`
pages; they are slot **names** only (`<Slot>` and `useSlot` are already SDK exports), so the SDK version does not move:

| Slot | Rendered by | Contributed by `guest-app` |
|---|---|---|
| `reservation.arrivalLine` (prop `reservationId`) | `client/src/components/reservation/StaySection.jsx`, under the arrival hour, on a saved reservation | `client/src/plugins/guest-app/ArrivalSignalLine.jsx` |
| `outsideBooking.arrivalLine` (prop `bookingId`) | `client/src/plugins/hourly-resources/OutsideBookingPage.jsx`, right under « Séance » | `client/src/plugins/guest-app/ArrivalSignalLine.jsx` |
| `planning.arrivalChip` (prop `reservationId` or `bookingId`) | `client/src/components/ReservationCard.jsx` (top row, after the time pill) and `client/src/plugins/hourly-resources/PlanningResourceCard.jsx` (outside bookings only) | `client/src/plugins/guest-app/ArrivalSignalChip.jsx` (one read of `/arrival-signals/pending` serves every card, kept 15 s, read again every minute so a signal sent while the planning is open shows; the cards render the slot only while their arrival SAS is not validated) |

`client/src/plugins/guest-app/guestAppApi.js` gains `getArrivalSignal` and `getPendingArrivalSignals`.

**Component reuse declaration:** reuses `BottomSheet`, `.btn`, `ErrorAlert`, `Icon` (guest app) and MUI `Chip` with the planning's soft success palette (admin).
Creates `ArrivalSignalSheet` (specific: one confirmation, used twice).

### 4.3 API contract

All under `/public/v1/guest`, cookie session (`stay`, `preArrival`, or a bath session).

```
GET  /me          → { …, arrivalSignal?: { state: 'open'|'sent', label, title, detail, sentAt?, sentLabel? } }   (stay: `title` « Vous êtes arrivé ? », `detail` « Arrivée prévue à 16 h »)
GET  /me          → { …, session: { …, arrivalSignal?: { state, label, sentAt?, sentLabel? } } }               (bath; `/me/session` answers the same card)
POST /arrival-signal   → 200 { sentAt, sentLabel } | 200 { sentAt, sentLabel, demo: true }
     errors 409: SIGNAL_CLOSED, ARRIVAL_DONE   — a second call answers the first stored instant, even once the arrival is validated (rule 7)
     403 STAY_REQUIRED for a session with nothing to signal; 401 for a visitor without a session
```

No `Idempotency-Key` is needed: the write is insert-once on `UNIQUE(reservationId)` / `UNIQUE(resourceBookingId)`, so a replay is naturally the same answer.

Admin (`/api/guest-app`, admin and reception — the reception's allowlist carries them):

```
GET /reservations/:id/arrival-signal       → { signal: { at, line: 'Arrivé à 16 h 42 (signalé par le client)', chip: 'Arrivé 16 h 42' } | null }
GET /resource-bookings/:id/arrival-signal  → the same for the « Passage » fiche
GET /arrival-signals/pending               → { signals: [{ reservationId | resourceBookingId, chip }] }   signalled in the last 36 h, arrival not validated
```

## 5. Data model

New plugin table `guest_arrival_signals (id PK, reservationId INTEGER NULL, resourceBookingId INTEGER NULL,
signalledAt TEXT NOT NULL, createdAt)`, `UNIQUE(reservationId)`, `UNIQUE(resourceBookingId)`, exactly one of the two
set (`CHECK`). `reservationId` references `reservations(id) ON DELETE CASCADE`. `resourceBookingId` has **no foreign key**:
`resource_bookings` belongs to `hourly-resources`, which may be switched off, and a plugin's table never references another
plugin's (a booking deleted leaves an orphan row that nothing reads). Idempotent migration `guest_arrival_signals_v2` in
`plugins/guest-app/migrations.js`. **No existing row changes.**

## 6. UI / UX

The mock-up is the reference. The stay's arrival card keeps its dawn ground; on the arrival day, from the window,
its main button becomes « Signaler mon arrivée ». The bath: one more button in « Ma séance ». Confirmation:
bottom sheet on a phone, centred dialog ≥ 900 px (`BottomSheet`). Sent: a line with the gold check, no button.
44 px targets, reduced motion honoured, day and night registers, FR and EN. Admin: one line on the fiche, one chip
on the planning card, mobile and desktop alike.

## 7. Test plan

Server (`node --test`, `server/src/plugins/guest-app/tests/`, one file per subject):
- `guest-arrival-signal-window.unit.test.js` (9) — rules 1-3: before − 3 h, inside, after validation, day over,
  moved `checkInTime`, bath start / end. A cancelled stay has no live session, so it is not a case of its own.
- `guest-arrival-signal-routes.unit.test.js` (10) — rules 6-10: stored once, second call and two taps at once answer the
  first instant and push nothing, refusals, a replay after validation, bath, visitor (no cookie: 401; a lodging QR session through the real limiter: 403 `STAY_REQUIRED`), demo stores nothing.
- `guest-arrival-signal-push.unit.test.js` (10) — rules 11-14, 17: channel `guest-arrived`, title/body/url for a stay, a
  composed stay, a bath; SAS off → fiche; push failure (rejected, thrown, or while writing its words) does not fail the request.
- `guest-arrival-signal-staff.unit.test.js` (4) — rules 15-16: the fiche's line, the planning's chip until the SAS is
  validated, the bath's passage, a signal validates nothing.

Guest app (Vitest, `apps/guest/src/__tests__/`): `ArrivalTimeCard.arrival-signal.test.jsx` (5), `ArrivalSignalSheet.confirm.test.jsx`
(5: ask, cancel, confirm, no network, refusal), `SessionCard.arrival-signal.test.jsx` (4); fixtures in `arrivalSignalFixtures.jsx`.

Admin client (Vitest, `client/src/plugins/guest-app/__tests__/`): `ArrivalSignalLine.fiche.test.jsx` (3), `ArrivalSignalChip.planning.test.jsx` (3); `client/src/components/__tests__/ReservationCard.arrival-signal.test.jsx` (2, rule 16).

Manual: stay and bath at 390 px and 1280 px, day and night; the push received on an iPhone and opening the SAS;
the fiche line and the planning chip.

## 8. Out of scope

- Any push or message to the guest.
- Validating the arrival from the guest's tap (rule 16).
- Location / geofencing (« arrived » detected automatically).
- A « departure » signal.

## 9. Open questions

None.

### Resolved (2026-12-11, Adrien)
- **Q1** The stay's button lives inside the existing arrival card, not a card of its own — rule 4.
- **Q2** The button reads « Signaler mon arrivée » / « Let us know you're here » (no gender, no plural) — rules 4-5.
- **Q3** The planning card shows the chip « Arrivé 16 h 42 » until the SAS is validated — rule 15.
- **Q4** The button stays until the end of the arrival day (or the SAS, whichever comes first) — rule 2.
- The button opens 3 h before the planned arrival — rule 1.
- A confirmation before sending — rule 5.
- The hour is kept on the fiche, nothing else is validated — rules 15-16.
- Its own push channel « Client arrivé », on by default — rule 11.
