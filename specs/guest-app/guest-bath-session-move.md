# Guest app — the guest moves a bath session

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/guest-bath-session-move` |
| **Created** | 2026-12-03 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary for decision** | [`docs/specs/2026-12-03-guest-bath-session-move.html`](../../docs/specs/2026-12-03-guest-bath-session-move.html) |

## 1. Context

`guest-app-arrival-time.md` rules 33-36 (merged 2026-12-03, unreleased) let a guest move a session later only, one hour at most, and never
once heating. Adrien, 2026-12-03: that limit is meant for the heat-up time only; before it, the session can be moved freely; the team is told on
its phones of every move. The lodging's « Arrivée au plus tard » defaults to 17:00, not 20:00.

## 2. Goal

Until heating starts, guests move any bath session of their stay to any free slot; while it heats, later by one hour at most. Every move is pushed.

## 3. Functional rules

### 3.A When and where a session moves (amends arrival-time rules 33-35, bath-home rules 21 and 23)

1. **Before heating** (`sessionMoveLock` not locked): any bookable slot of the stay, earlier or later, another day included, same duration,
   same attributes. The slots are the scheduler's own (bounds, opening and service hours, neighbours, turnover, heat-up from now).
2. **Heating** (ignition hour passed or « Démarrer » ticked), until the session's start: later only, the same day, one hour at most in total.
   The heat-up is not asked again: the bath is already heating. The other judgements stand (neighbours, opening hours, stay bounds).
3. The hour is counted from the first start the heating shift was made from (`guest_bath_shifts`). A session holding such a record stays in
   rule 2 even when its later start puts the ignition hour back in the future. A free move (rule 1) records nothing.
4. **Started** (its start has passed): not movable.
5. A move keeps every mark of the session: a lit bath stays lit (`ignitionDone`), in heating; a free move carries none, as none is ticked.
6. All sessions of the stay: offered, bought, placed by the operator, on any channel; composed stays included.
7. A move before the arrival hour is not offered (stay bounds). When the hour itself changes after a session, the arrival sheet offers the
   targets of rules 1-2 that start at or after the new hour, on any day of the stay. None → arrival-time rule 38 unchanged.
8. **The staff is warned, never refused** _(Adrien, 2026-12-03; replaces the refusal of `resource-ignition-task.md` rule 9)_. On the fiche, the SAS and an
   outside booking (dialog, fiche, planning), moving a session that heats or is lit answers 409 `SESSION_MOVE_LOCKED` with « Le bain est déjà en
   chauffe. » ; the screen shows it in the existing confirmation dialog (« Déplacer quand même » / « Annuler »), and the confirmed save carries
   `confirmHeatingMove: true`, which passes. The flag lifts only this lock: every other judgement stands. Nothing is written before the confirmation.
   A session moved the same day keeps « Démarrer »; moved to another day, its tick is cleared (the bath must be lit again). Never read from a guest's request.
   The guest's heating shift passes the same lock from its own controller, for the exact session and target judged under rule 2.
9. The guest's right is judged again at the save, and at the payment.

### 3.B Price (amends arrival-time rule 36)

10. A dearer band owes the difference, quoted and paid (card or note), as today.
11. A cheaper band: what is **collected** is kept, never refunded nor credited; what is **not yet collected** goes down with the engine's price.
    The sheet says which before the confirmation: « Le supplément déjà réglé n'est pas remboursable. » or « Votre note baisse de 20 € ».
    A later move back to a band already paid owes nothing twice. An offered line stays offered and covers its own amount only.
    The evening counts wherever it is billed: the supplement lines, a session sold in the evening (its line goes down), the SAS's evening component.
    It is read on the stay of the moment, at the payment too; the arrival SAS never bills it again.
12. The amounts are the server's (`quote`), the client computes nothing; a change of amount answers `PRICE_CHANGED`.

### 3.C Notification

13. Every move pushes once, when written (a card payment: once paid): « Séance déplacée — L'Estiva », « Claire Morel · sam. 5 déc. 18 h →
    dim. 6 déc. 10 h », « Bain en chauffe » added under rule 2, the supplement as today. It opens the fiche. A move made with an arrival hour
    stays in that push. The channel is renamed « Arrivées et séances », same key. The demo pushes nothing.
14. The fiche's history names the old and new sessions, author « Client — Mon séjour ».

### 3.D Latest arrival

15. `properties.latestCheckIn` defaults to **17:00** (schema, migration, new lodging, form, fallbacks); a lodging whose default arrival is later
    gets its default arrival. No released version carries 20:00, so no stored choice is overwritten.

**Edge cases**
- The bath starts heating while the sheet is open → 409 `SLOT_UNAVAILABLE` with the fresh targets.
- Two sessions side by side: each moves alone; a session is not its own neighbour.
- A block placed as two touching halves (guest-app rule 82) moves half by half.
- A card payment awaited, and the session moved otherwise meanwhile → `paid_conflict`, as today.
- A resource without heat-up: free until the start, then rule 4.

## 4. Architecture

### 4.1 Server (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| plugins/guest-app | `server/src/plugins/guest-app/bathShift.js` | T | Pure: regime (`free`/`heating`/`started`), heating candidates, words |
| plugins/guest-app | `server/src/plugins/guest-app/controllers/arrivalTimeController.js`, `server/src/plugins/guest-app/models/arrivalTimesModel.js` | T | Targets by day, dated moves, heating record, price both ways, push |
| plugins/guest-app | `server/src/plugins/guest-app/bathPlan.js`, `server/src/plugins/guest-app/controllers/shopController.js` | T | `move-check` follows rules 1-4 |
| plugins/guest-app | `server/src/plugins/guest-app/arrivalTime.js`, `server/src/plugins/guest-app/orderLabels.js`, `server/src/plugins/guest-app/index.js`, `server/src/plugins/guest-app/manifest.json` | T | Push and order words with the day, channel label |
| plugins/hourly-resources | `server/src/plugins/hourly-resources/scheduler.js`, `server/src/plugins/hourly-resources/manifest.json` | T | `slotsForStay({ ignoreSessions })`; `validateSessions` without heat-up for a session already heating |
| utils | `server/src/domains/reservations/utils/arrivalTimeChange.js`, `server/src/domains/reservations/utils/sessionMoveLock.js`, `server/src/domains/reservations/controllers/reservationsController.js` | T | `sessionMoves` with a target day; the exemption of rule 8; a lowered uncollected price |
| database | `server/src/database.js`, `server/src/schema.sql`, `server/src/domains/catalogue/models/propertiesModel.js`, `server/src/domains/catalogue/utils/propertyValidation.js` | T | Rule 15 |
| plugins/hourly-resources, controllers | `server/src/plugins/hourly-resources/schedulingModel.js`, `server/src/plugins/hourly-resources/sasStep.js`, `server/src/plugins/hourly-resources/bookingsModel.js`, `server/src/plugins/hourly-resources/controller.js` | T | Rule 8: the confirmed move |
| plugins/sdk | version | T | Only if a core signature seen by plugins changes |

### 4.2 Client

Guest app: `server/src/plugins/guest-app/apps/guest/src/components/BathShiftSheet.jsx` (targets on the existing `SlotGrid`, day chips), `server/src/plugins/guest-app/apps/guest/src/components/ArrivalTimeSheet.jsx`, `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx`, `server/src/plugins/guest-app/apps/guest/src/services/api.js`, `server/src/plugins/guest-app/apps/guest/src/i18n/fr.json`, `server/src/plugins/guest-app/apps/guest/src/i18n/en.json`.
Admin: `client/src/components/property/PropertyGeneralTab.jsx`, `client/src/pages/PropertyDetail.jsx` (17:00); rule 8's confirmation wherever a save meets `SESSION_MOVE_LOCKED` (fiche, SAS, outside booking), on `ConfirmDialog`. No new component.

### 4.3 API contract

```
GET  /shop/resources/:id/shifts?date&start&notBefore? → { movable, regime, message, notice, days: [{ date, label, available, reasonLabel, slots: [{ start, end, state, priceLabel, supplement, supplementLabel?, noteChangeLabel? }] }] }
POST /shop/resources/:id/shifts  { date, start, to, toDate?, payment?, acceptedTotal?, acceptedTerms? }   (toDate absent = the same day)
POST /arrival-time[/quote]       bathShifts: [{ resourceId, date, start, to, toDate? }]
```

## 5. Data model

No new column. `guest_bath_shifts` holds heating shifts only.

## 6. UI / UX

The sheet of « Changer une séance »: the session, day chips and free slots (before heating), or the later starts only with « Le bain est en
chauffe : une heure plus tard au maximum » (heating). Then the payment step when owed. Same on phone and desktop (bottom sheet, 44 px targets).

## 7. Test plan

- Server: regimes at each bound (ignition ± 1 min, ticked early, start passed); earlier / later / other day; stay bounds; neighbour, turnover,
  own slot ignored; heating cumulated hour, tick kept, record keeps the regime; fiche, SAS and outside booking: 409 then confirmed,
  nothing written before, the flag lifts no other refusal, tick kept the same day and cleared on another, flag ignored from a guest; price matrix day/evening × collected/not × card/note × offered; move back; push text, once, after payment; DST night;
  composed stay; demo; 17:00 default and later default arrival.
- Guest app (Vitest): free and heating sheets, notices, refusals, payment.
- Manual: 390 px and 1280 px on an isolated database.

## 8. Out of scope

Cancelling a session, changing its duration. **Outside guests** (site, vouchers): the next delivery — Adrien wants them to have their own very
restricted access to the stay app (the move and its notification included); it gets its own spec.

## 9. Open questions

None. Resolved 2026-12-03: heating → later, 1 h at most; another day allowed; collected kept, note lowered; stays first; the staff moves anything, warned.

> _Amended 2026-12-04 (arrival SAS rework):_ Reused whole by the arrival SAS (`specs/sas/arrival-sas-rework.md` rules 22-25): the operator's `/api/guest-app/reservations/:id/bath/shifts` and `bath/move[/quote]` call this spec's `shiftsOf`, quote and apply (rules 1-4, 10-12), adding the slots that cannot be chosen (greyed, with their reason), a first session for a bath not placed yet, and the history author « SAS d'arrivée ». The scheduler provider now exposes `eveningNeed` / `eveningLines` (rules 10-11 were inert through the registered provider).

> _Amended 2026-12-04 (Adrien, arrival SAS):_ rule 4 binds the **guest**. The operator of the arrival SAS may move a session that heats (rule 2) or has started (rule 4) after a warning: `409 SESSION_HEATING` / `SESSION_STARTED` with its words, then the same request with `force: true`, which lifts that refusal only (slots, other stays, price re-check stand). This is the « Déplacer quand même » of the old SAS step (resolved question of rule 8), kept on the planning the SAS now reuses. The operator's move also withdraws the guest's waiting card payment on the session (rule 15) and requires `acceptedTotal`. The SAS dialog's own confirmation of rule 8 (`confirmHeatingMove` on a `resourceScheduling` payload) is removed: that step no longer sends a payload.
