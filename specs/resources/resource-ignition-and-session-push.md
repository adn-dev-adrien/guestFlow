# Push notifications for lighting a resource and for the start of its sessions

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/resource-ignition-and-session-push` |
| **Created** | 2026-12-11 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Extends** | [resource-ignition-task.md](resource-ignition-task.md) (its Out of scope « une notification push pour l'allumage » is lifted here), [../guest-app/pwa-push-notifications.md](../guest-app/pwa-push-notifications.md) |

---

## 1. Context

On 2026-12-11 Adrien had a bain nordique session at 18:00 and received nothing on his phones. Nothing was
broken: GuestFlow pushes at a scheduled time only for a lodging arrival / departure
(`arrivalDeparturePushRunner`, `kind = 'reservation'`) and for breakfast. A session of an hourly resource —
during a stay (`reservation_resources.sessions`) or outside one (`resource_bookings`) — never notifies.

The moment that matters most is not the session itself but **when the fire must be lit**: the bath needs
`heatUpMinutes` (**480 = 8 h in production** — the same setting is the booking notice for a cold bath, when no
earlier session has heated it; corrected 2026-12-11, it was wrongly given as 240) to be ready. The plugin already computes that moment
(`planningCardsModel.ignitionMoment`, [resource-ignition-task.md](resource-ignition-task.md) §3), but only to
draw a planning card when the lighting falls before 08:00 (the evening before). An 18:00 session lights at
10:00: no card, no reminder. _(Sessions booked outside a stay already carry that card and count in the « still hot »
check — [resource-ignition-task.md](resource-ignition-task.md) rule 8, `resource_bookings.ignitionDoneAt`. The first
draft of this spec said they did not; the code showed otherwise, so rule 14 below only records that the push reads the
same list.)_

## 2. Goal

- A push **at the moment the resource must be lit**, computed from the resource's own settings, for every
  session — during a stay or outside one.
- A push **at the start of every session**.
- Both live in the **`hourly-resources` plugin** (pushChannel + job of the plugin SDK), not in the core.
- **No second mechanism.** The lodging arrival / departure push already solves « send at a time, once, not
  after a restart »; that engine is extracted from `arrivalDeparturePushRunner` into a generic core pass
  that the lodging, breakfast and resource pushes all use (§4). Likewise the outside visit's arrival SAS is
  opened from a push by the same deep-link helper as the lodging SAS.
- The planning's ignition cards and the pushes read **one** session list (stay and outside-stay sessions), so a
  session is never counted by one and missed by the other.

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

3. **Ignition moment** of a session = `start − lead`, where the lead is the resource's « Allumage conseillé »
   (`ignitionLeadMinutes`) or, when it is empty, `heatUpMinutes`
   (`resource-advised-ignition` rules 1-2; resource-ignition-task rule 1). `heatUpMinutes = 0` → no ignition push, ever,
   whatever the lead.
4. **Still hot → no push.** If another session of the same resource — stay or outside-stay — ends within
   `heatRetentionMinutes` before this one starts, nothing is lit: no push (resource-ignition-task rule 3,
   now fed by the full list of rule 2).
5. **When the push leaves** (the lead below is the one of rule 3; a push moment already past leaves at the next pass,
   whichever day it fell on — `resource-advised-ignition` rule 6):
   - ignition moment at or after **08:00** of its day (the operator's day, resource-ignition-task rule 2)
     → the push leaves **at the ignition moment**. _Example (production, 480 min): 18:00 session → 10:00._
   - ignition moment **before 08:00** → the push leaves **the evening before at the reminder time**
     (new plugin setting `ignitionReminderTime`, default `20:00`). _Example (480 min): 09:00 session →
     ignition 01:00 → push the day before at 20:00._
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
    The same holds after **a gap of more than 3 minutes between two passes** — the plugin turned off then on,
    a lapsed licence, a stalled process: the plugin's ticks were skipped, and reactivating it at 18:00 must
    not fire the whole day at once. _(Added 2026-12-11 after review.)_
12. **Once per session and kind**, guarded by `hourly_resource_push_log` (rule 5 of §5): moving a session to
    another time makes it a new key, so it pushes at its new time; a session moved after its push does not
    push twice for the same time. Two lines of one resource at the same hour of one stay make one push.
13. A session created after its push time has passed is notified at the next pass, like a lodging
    reservation whose check-in time has passed today and is not stamped (pwa-push-notifications rule 9):
    the due check is « time reached today and not stamped », identical for both — **bounded by the
    session itself**: no ignition push once the session has begun (nothing left to light), no start push once
    it is over (a session entered or moved after the fact). A session past midnight ends the next day.
    _(Added 2026-12-11 after review.)_

### 3.6 Planning — outside-stay ignition card

14. The planning's « Démarrer <ressource> » card (resource-ignition-task rules 2-8) already comes from outside-stay
    sessions, its tick stored on the booking (`resource_bookings.ignitionDoneAt`, rule 6 there: the tick follows the
    session). _(Corrected on implementation: nothing is added here, no column, no endpoint.)_ What changes is the
    source: card and push read the same `sessionList` (rule 2), and rule 6 of this spec reads that tick.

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
| utils | `server/src/domains/emails/utils/scheduledPushPass.js` | N | The generic pass extracted from `arrivalDeparturePushRunner`: for each due event `{ pref, payload, stamp }` send through `pushService.sendToPref` unless `firstRun`, then `stamp()`; one bad event never aborts the pass; returns `{ sent, stamped }`. |
| utils | `server/src/domains/emails/utils/arrivalDeparturePushRunner.js` | T | Builds its arrival / departure events and calls the pass. Behaviour unchanged (its tests stay green). |
| utils | `server/src/domains/emails/utils/breakfastPushRunner.js` | T | Same: events + pass. Its private `hhmm` goes; `localHourMinute` of `server/src/shared/localDate.js` serves all three. |
| plugin sdk | `server/src/plugins/sdk/coreModules.json` + `server/src/plugins/sdk/coreModuleHistory.json` + `server/src/plugins/sdk/version.js` | T | Exposes `scheduledPushPass` to plugins (`sdk.coreModule('scheduledPushPass')`) and `localDate` (`localIsoDate`, `localHourMinute` — a plugin may not import the core's utils directly), SDK MINOR bump 2.76.0. |
| plugin | `server/src/plugins/hourly-resources/sessionList.js` | N | Pure: the single session list of rule 2 — stay sessions (today's `planningCardsModel` query, moved here) + outside-stay bookings → `{ source: 'stay'\|'outside', sourceId, resourceId, resourceName, date, start, end, ignitionDone, client, place, reservationId?, bookingId? }`. |
| plugin | `server/src/plugins/hourly-resources/ignition.js` | N | Pure: `ignitionMoment` + `stillHot` moved out of `planningCardsModel` (no behaviour change) + `ignitionPushAt(session, resource, reminderTime)` (rule 5). |
| plugin | `server/src/plugins/hourly-resources/planningCardsModel.js` | T | Reads `sessionList` + `ignition` instead of its own queries; same cards as before (outside-stay ones included), same toggles. |
| plugin | `server/src/plugins/hourly-resources/pushLogModel.js` | N | `hourly_resource_push_log`: `has` / `record` / `prune` of the once-per-session-and-kind guard. |
| plugin | `server/src/plugins/hourly-resources/sessionPushRunner.js` | N | Due ignition + start events of today (rules 3-13; an ignition whose push moment is past leaves at the next pass, `resource-advised-ignition` rule 6) handed to `scheduledPushPass`; stamps in `hourly_resource_push_log`; `createSessionPushJob` holds the first-run and in-progress flags. |
| plugin | `server/src/plugins/hourly-resources/index.js` | T | `ctx.pushChannel` ×2; `ctx.jobs.every({ name: 'resource-session-push', intervalMs: 60 000 })` running `createSessionPushJob`, whose first pass is flagged `firstRun` and which skips an overlapping pass, as the core runners do. The log table joins `ctx.data.tables`. |
| plugin | `server/src/plugins/hourly-resources/settings.js` | T | `ignitionReminderTime` + validator (rule 15). |
| plugin | `server/src/plugins/hourly-resources/migrations.js` | T | `hourly_resource_push_log_v24` (the outside-stay tick column `ignitionDoneAt` exists since v15). |
| plugin | `server/src/plugins/hourly-resources/manifest.json` | T | Version bump (Y), French changelog + « Demande le SDK … », `sdk` range raised. |

Why a log table and not a stamp column like `reservations.arrivalNotifiedAt`: a stay's sessions live in a
JSON column the SAS rewrites; stamping it from a per-minute job would race those writes. One table keyed by
session identity serves both sources and makes a moved session a new key (rule 12).

### 4.2 Client side (`client/src/`)

| Layer | File | New / Touched | Responsibility |
|---|---|---|---|
| utils | `client/src/utils/sasDeepLink.js` | T | `readSasDeepLink` generalised to any page (mode + id param name), so the outside fiche reads `?sas=arrival` with the same helper. |
| hooks | `client/src/hooks/useSasDeepLink.js` | N | The read → open → clear-params effect now inline in `PlanningPage`, extracted and used by `PlanningPage` and `OutsideBookingPage`. |
| plugin sdk | `client/src/plugins/sdk/index.js` | T | Exports `useSasDeepLink` to plugins (client SDK 2.76.0, with the server SDK's `scheduledPushPass`). |
| plugin page | `client/src/plugins/hourly-resources/OutsideBookingPage.jsx` | T | Opens `ResourceArrivalDialog` from `?sas=arrival` through the hook (rule 8). |
| plugin settings | `client/src/plugins/hourly-resources/SettingsSection.jsx` | T | One `HH:MM` field (`TimeField`, rule 15) beside the VAT rate, saved through the same bar; refusal under the field. |
| — | push settings card, planning ignition card | — | Unchanged: plugin channels are already listed; the card component already renders ignition cards. |

### 4.3 API contract

- No new endpoint, no change: the planning ignition toggle already accepts an outside-stay session (its booking id,
  resource-ignition-task rule 8).

## 5. Data model

- `hourly_resource_push_log (kind TEXT, source TEXT, sourceId INTEGER, resourceId INTEGER, date TEXT,
  start TEXT, sentAt TEXT, delivered INTEGER)` — `UNIQUE(kind, source, sourceId, resourceId, date, start)`;
  `kind ∈ ignition|start`, `source ∈ stay|outside`, `delivered = 0` for first-run records (rule 11).
  Rows older than 60 days are pruned by the job.
- Plugin setting `ignitionReminderTime`, default `20:00`. No existing data changes (the outside-stay tick stays
  `resource_bookings.ignitionDoneAt`).

## 6. UI / UX

- Two toggles in Réglages › Notifications (core card, plugin channels).
- Planning: unchanged (the « Démarrer » cards, outside-stay ones included, already exist).
- Plugin settings: one time field, full width on `xs`.
- The notification itself is the main surface (phone lock screen): texts in rule 7 and 8.

## 7. Test plan

### Server unit tests
- `scheduled-push-pass.unit.test.js` (6 tests) — the engine: send + stamp, firstRun stamps only, a throwing event or
  stamp doesn't stop the others, and the lodging and breakfast runners go through it. The existing arrival/departure
  and breakfast push tests stay green unchanged.
- `resource-session-push.unit.test.js` (26 tests) — rule 5 (day, night → evening, previous-day ignition, 08:00 edge,
  heat-up over a day), the reminder setting, rules 3 / 7 / 8 (texts, targets, channels), rule 4 both ways and a shared
  fire, rule 6 (stay and outside), rule 9, rule 11, rule 12 (move → new push, no double), rule 13, the 60-day log, the
  job's first-run flag and overlap guard, the channel / job wiring.
- `ignition-reminder-setting.unit.test.js` (4 tests) — rule 15 accepted / refused values, default.
- ~~`resource-ignition-outside-card.unit.test.js`~~ — dropped: the outside-stay card and its tick already have
  `resource-ignition-outside-booking.unit.test.js` (resource-ignition-task rule 8), which stays green after the move
  to `sessionList` / `ignition`, as do the other `resource-ignition-task` suites.
- `plugin-client-sdk-floor` and `plugin-core-hardening-floor` carry the 2.76.0 rows.

### Client tests
- `utils/__tests__/sasDeepLink.test.js` — extended for the generalised reader (+2 tests).
- `OutsideBookingPage.sas-deep-link.test.jsx` (3 tests) — `?sas=arrival` opens the arrival dialog and clears the
  param, no param / `?sas=departure` leave it closed.
- `SettingsSection.ignition-reminder.test.jsx` (4 tests) — the field, its save with both settings, the refusal, reset.

### Manual UI verification
- Réglages › Notifications: both toggles listed, off for one user → no push for them.
- « Envoyer une notification de test » still reaches both phones.
- Outside-stay 09:00 session with 480 min: card the evening before on the planning, tick it, mobile check.

## 8. Out of scope

- Suppressing a push whose session already began or ended (a session entered after its start still pushes at the
  next pass, rule 13, lodging parity).
- An end-of-session push (not asked).
- A push to guests (memory: no guest push).
- Making 08:00 a setting (resource-ignition-task keeps it a constant).

## 9. Open questions

- None open. Resolved 2026-12-11 by Adrien: evening reminder at a settable time (default 20:00); outside-stay
  sessions covered by both pushes and the planning card; two separate toggles; code in the
  `hourly-resources` plugin; **Q1** the start push opens the outside visit's arrival SAS directly;
  **Q2** no catch-up after a restart (lodging parity); generic code — the lodging mechanism is reused, not
  copied.
