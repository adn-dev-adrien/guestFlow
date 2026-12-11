# Push notifications for lighting a resource and for the start of its sessions

| Field | Value |
|---|---|
| **Status** | Approved |
| **Branch** | `feature/resource-ignition-and-session-push` |
| **Created** | 2026-12-11 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Extends** | [resource-ignition-task.md](resource-ignition-task.md) (its Out of scope « une notification push pour l'allumage » is lifted here), [../pwa-push-notifications.md](../pwa-push-notifications.md) |

---

## 1. Context

On 2026-12-11 Adrien had a bain nordique session at 18:00 and received nothing on his phones. Nothing was
broken: GuestFlow pushes at a scheduled time only for a lodging arrival / departure
(`arrivalDeparturePushRunner`, `kind = 'reservation'`) and for breakfast. A session of an hourly resource —
during a stay (`reservation_resources.sessions`) or outside one (`resource_bookings`) — never notifies.

The moment that matters most is not the session itself but **when the fire must be lit**: the bath needs
`heatUpMinutes` (240 in production) to be ready. The plugin already computes that moment
(`planningCardsModel.ignitionMoment`, [resource-ignition-task.md](resource-ignition-task.md) §3), but only to
draw a planning card when the lighting falls before 08:00 (the evening before). An 18:00 session lights at
14:00: no card, no reminder. And sessions booked **outside a stay** get no ignition card at all, nor count in
the « still hot » check — a gap against the « bain = logement » rule.

## 2. Goal

- A push **at the moment the resource must be lit**, computed from the resource's own settings, for every
  session — during a stay or outside one.
- A push **at the start of every session**.
- Both live in the **`hourly-resources` plugin** (pushChannel + job of the plugin SDK), not in the core.
- **No second mechanism.** The lodging arrival / departure push already solves « send at a time, once, not
  after a restart »; that engine is extracted from `arrivalDeparturePushRunner` into a generic core pass
  that the lodging, breakfast and resource pushes all use (§4). Likewise the outside visit's arrival SAS is
  opened from a push by the same deep-link helper as the lodging SAS.
- Outside-stay sessions get the planning's ignition card too, and count for the « still hot » check.

## 3. Functional rules

### 3.1 Channels

1. The plugin declares two push channels (`ctx.pushChannel`), shown in Réglages › Notifications while the
   plugin is live, **per user, ON by default** (the core default of `user_push_channel_prefs`):
   - `resource-ignition` — « Allumage des ressources »;
   - `resource-session-start` — « Début des séances ».

### 3.2 Which sessions

2. **One session list** feeds both pushes and the planning's ignition cards: every session of a resource
   with `showsPlanningCard = 1` —
   - stay sessions: `reservation_resources.sessions` of a `kind = 'reservation'` reservation (today's
     ignition-card population);
   - outside-stay sessions: `resource_bookings` rows (`date`, `startTime`, `endTime`) **not marked
     no-show** (`noShowAt IS NULL`).
   A deleted or moved session simply stops existing in the list: nothing is stored ahead of time.

### 3.3 Ignition push

3. **Ignition moment** of a session = `start − heatUpMinutes`, the resource's own setting
   (resource-ignition-task rule 1). `heatUpMinutes = 0` → no ignition push, ever.
4. **Still hot → no push.** If another session of the same resource — stay or outside-stay — ends within
   `heatRetentionMinutes` before this one starts, nothing is lit: no push (resource-ignition-task rule 3,
   now fed by the full list of rule 2).
5. **When the push leaves:**
   - ignition moment at or after **08:00** of its day (the operator's day, resource-ignition-task rule 2)
     → the push leaves **at the ignition moment**. _Example: 18:00 session, 240 min → 14:00._
   - ignition moment **before 08:00** → the push leaves **the evening before at the reminder time**
     (new plugin setting `ignitionReminderTime`, default `20:00`). _Example: 09:00 session, 240 min →
     ignition 05:00 → push the day before at 20:00._
   - ignition moment the previous day or earlier at or after 08:00 (heat-up longer than the start's hour,
     e.g. 03:00 session → 23:00 the day before) → at the ignition moment, like the first case.
6. **Already lit → no push.** An ignition card ticked « fait » (`ignitionDone`) before its push time
   cancels the push.
7. **Text** — title « Allumer <ressource> à <HH:MM> », body « Séance <aujourd'hui|demain|le JJ/MM> <HH:MM> —
   <client> · <logement or « hors séjour »> ». Opens `/planning?date=<day of the card or of the session>`.
   Two sessions sharing one fire (the second covered by rule 4) → one push, the first's.

### 3.4 Session-start push

8. At the session's **start time**, push « <ressource> <HH:MM> » — body « <client> · <logement or « hors
   séjour »> ». It is the session's counterpart of the lodging arrival push (pwa-push-notifications rules
   7, 10): an outside-stay session **opens its arrival SAS directly** — `/passages/:id?sas=arrival`, read
   by the same deep-link helper as `/planning?sas=arrival`, params cleared after opening — and falls back
   to the fiche when the visit's arrival SAS is no longer offered. A stay session has no SAS of its own
   (its hours were set in the stay's arrival SAS): it opens the stay `/reservations/:id`.
   _(Decided 2026-12-11, Q1.)_
9. A no-show outside-stay booking (rule 2) is not pushed.

### 3.5 Timing guarantees (both pushes)

10. A **per-minute** plugin job: each pass sends every push whose time is reached today and not yet sent,
    then records it in a plugin log (rule 12). Read on the process's local clock (`Europe/Paris`,
    `server-timezone.md`).
11. **No flood after a restart — same rule as the lodging:** the first pass after boot records without
    sending every push already due (pwa-push-notifications rule 12). It is the shared engine's `firstRun`,
    not a copy of it. _(Decided 2026-12-11, Q2: 0 minute of catch-up, lodging parity.)_
12. **Once per session and kind**, guarded by `hourly_resource_push_log` (rule 5 of §5): moving a session to
    another time makes it a new key, so it pushes at its new time; a session moved after its push does not
    push twice for the same time.
13. A session created after its push time has passed is notified at the next pass, like a lodging
    reservation whose check-in time has passed today and is not stamped (pwa-push-notifications rule 9):
    the due check is « time reached today and not stamped », identical for both.

### 3.6 Planning — outside-stay ignition card

14. The planning's « Démarrer <ressource> » card (resource-ignition-task rules 2-7) now also comes from
    outside-stay sessions. Its tick is stored on the booking (`resource_bookings.ignitionDone`, rule 6 there:
    the tick follows the session). Same look, same counter.

### 3.7 Setting

15. `ignitionReminderTime` — « Heure du rappel d'allumage la veille », `HH:MM` between `08:00` and `23:59`;
    anything else is refused « Heure du rappel : entre 08:00 et 23:59. » Shown in the plugin's settings.

**Edge cases:**
- Session booked the same evening after its reminder time → pushed at the next pass (rule 13).
- Heat-up > 24 h → push at the computed moment if ≥ 08:00, otherwise the evening before it (rule 5).
- A session at 08:30 with 30 min heat-up → ignition 08:00 → same day at 08:00.
- Push channel OFF for a user → that user's devices receive nothing; the log is still written.
- Plugin disabled → no job, no channel, no push.

## 4. Architecture

### 4.1 Server side (`server/src/`)

**Generalised, not duplicated.** The three runners share one engine; the session list and the ignition
maths exist once and feed both the planning and the pushes.

| Layer | File | New / Touched | Responsibility |
|---|---|---|---|
| utils | `utils/scheduledPushPass.js` | N | The generic pass extracted from `arrivalDeparturePushRunner`: for each due event `{ pref, payload, stamp }` send through `pushService.sendToPref` unless `firstRun`, then `stamp()`; one bad event never aborts the pass; returns `{ sent, stamped }`. |
| utils | `utils/arrivalDeparturePushRunner.js` | T | Builds its arrival / departure events and calls the pass. Behaviour unchanged (its tests stay green). |
| utils | `utils/breakfastPushRunner.js` | T | Same: events + pass. Its private `hhmm` goes; `localHourMinute` of `utils/localDate.js` serves all three. |
| plugin sdk | `plugins/sdk/coreModules.json` + `coreModuleHistory.json` + `version.js` | T | Exposes `scheduledPushPass` to plugins (`sdk.coreModule('scheduledPushPass')`), SDK MINOR bump. |
| plugin | `plugins/hourly-resources/sessionList.js` | N | Pure: the single session list of rule 2 — stay sessions (today's `planningCardsModel` query, moved here) + outside-stay bookings → `{ source: 'stay'\|'outside', sourceId, resourceId, resourceName, date, start, end, ignitionDone, client, place, reservationId?, bookingId? }`. |
| plugin | `plugins/hourly-resources/ignition.js` | N | Pure: `ignitionMoment` + `stillHot` moved out of `planningCardsModel` (no behaviour change) + `ignitionPushAt(session, resource, reminderTime)` (rule 5). |
| plugin | `plugins/hourly-resources/planningCardsModel.js` | T | Reads `sessionList` + `ignition`; outside-stay ignition cards; the existing `kind: 'ignition'` toggle also writes `resource_bookings.ignitionDone` (rule 14). |
| plugin | `plugins/hourly-resources/sessionPushRunner.js` | N | Due ignition + start events of today (rules 3-13) handed to `scheduledPushPass`; stamps in `hourly_resource_push_log`. |
| plugin | `plugins/hourly-resources/index.js` | T | `ctx.pushChannel` ×2; `ctx.jobs.every({ name: 'resource-session-push', intervalMs: 60 000 })` with the first run flagged as the core runner does. |
| plugin | `plugins/hourly-resources/settings.js` | T | `ignitionReminderTime` + validator (rule 15). |
| plugin | `plugins/hourly-resources/migrations.js` | T | `hourly_resource_push_log`, `resource_bookings.ignitionDone`. |
| plugin | `plugins/hourly-resources/manifest.json` | T | Version bump (Y), French changelog + « Demande le SDK … », `sdk` range raised. |

Why a log table and not a stamp column like `reservations.arrivalNotifiedAt`: a stay's sessions live in a
JSON column the SAS rewrites; stamping it from a per-minute job would race those writes. One table keyed by
session identity serves both sources and makes a moved session a new key (rule 12).

### 4.2 Client side (`client/src/`)

| Layer | File | New / Touched | Responsibility |
|---|---|---|---|
| utils | `utils/sasDeepLink.js` | T | `readSasDeepLink` generalised to any page (mode + id param name), so the outside fiche reads `?sas=arrival` with the same helper. |
| hooks | `hooks/useSasDeepLink.js` | N | The read → open → clear-params effect now inline in `PlanningPage`, extracted and used by `PlanningPage` and `OutsideBookingPage`. |
| plugin page | `plugins/hourly-resources/OutsideBookingPage.jsx` | T | Opens `ResourceArrivalDialog` from `?sas=arrival` through the hook (rule 8). |
| plugin settings | the hourly-resources settings view | T | One `HH:MM` field (rule 15) through the existing settings form. |
| — | push settings card, planning ignition card | — | Unchanged: plugin channels are already listed; the card component already renders ignition cards. |

### 4.3 API contract

- The planning ignition toggle accepts an outside-stay session (its booking id) beside the existing
  stay-session key; same endpoint.
- No new endpoint.

## 5. Data model

- `hourly_resource_push_log (kind TEXT, source TEXT, sourceId INTEGER, resourceId INTEGER, date TEXT,
  start TEXT, sentAt TEXT, delivered INTEGER)` — `UNIQUE(kind, source, sourceId, resourceId, date, start)`;
  `kind ∈ ignition|start`, `source ∈ stay|outside`, `delivered = 0` for first-run records (rule 11).
  Rows older than 60 days are pruned by the job.
- `resource_bookings.ignitionDone INTEGER NOT NULL DEFAULT 0`.
- Plugin setting `ignitionReminderTime`, default `20:00`. No existing data changes.

## 6. UI / UX

- Two toggles in Réglages › Notifications (core card, plugin channels).
- Planning: outside-stay sessions now show their « Démarrer » card when lit the evening before; identical on
  mobile and desktop (existing card).
- Plugin settings: one time field, full width on `xs`.
- The notification itself is the main surface (phone lock screen): texts in rule 7 and 8.

## 7. Test plan

### Server unit tests
- `scheduled-push-pass.unit.test.js` — the engine: send + stamp, firstRun stamps only, a throwing event
  doesn't stop the others. Existing arrival/departure and breakfast push tests stay green unchanged.
- `resource-session-push.unit.test.js` — rule 5 (day, night → evening, previous-day ignition), rule 4 with a
  stay session warming an outside one and vice versa, rule 6, rules 8-9 (targets), rule 11, rule 12 (move →
  new push, no double), rule 13, channel routing.
- `resource-ignition-outside-card.unit.test.js` — rule 14: outside-stay card, tick stored on the booking.
- `ignition-reminder-setting.unit.test.js` — rule 15 accepted / refused values.
- Existing `resource-ignition-task` tests stay green (helpers moved, behaviour unchanged).

### Client tests
- `utils/__tests__/sasDeepLink.test.js` — extended for the generalised reader.
- `OutsideBookingPage.sas-deep-link.test.jsx` — `?sas=arrival` opens the arrival dialog and clears the param.

### Manual UI verification
- Réglages › Notifications: both toggles listed, off for one user → no push for them.
- « Envoyer une notification de test » still reaches both phones.
- Outside-stay 09:00 session with 240 min: card the evening before on the planning, tick it, mobile check.

## 8. Out of scope

- An end-of-session push (not asked).
- A push to guests (memory: no guest push).
- Making 08:00 a setting (resource-ignition-task keeps it a constant).

## 9. Open questions

- None open. Resolved 2026-12-11 by Adrien: evening reminder at a settable time (default 20:00); outside-stay
  sessions covered by both pushes and the planning card; two separate toggles; code in the
  `hourly-resources` plugin; **Q1** the start push opens the outside visit's arrival SAS directly;
  **Q2** no catch-up after a restart (lodging parity); generic code — the lodging mechanism is reused, not
  copied.
