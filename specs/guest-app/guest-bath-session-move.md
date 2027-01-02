# Guest app — the guest moves a bath session

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-guest-app`: rules 1-7, 9-14 |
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
8. **The staff is warned, never refused** _(Adrien, 2026-12-03; replaces the refusal of `resource-ignition-task.md` rule 9)_. On the fiche, the SAS and an
   outside booking (dialog, fiche, planning), moving a session that heats or is lit answers 409 `SESSION_MOVE_LOCKED` with « Le bain est déjà en
   chauffe. » ; the screen shows it in the existing confirmation dialog (« Déplacer quand même » / « Annuler »), and the confirmed save carries
   `confirmHeatingMove: true`, which passes. The flag lifts only this lock: every other judgement stands. Nothing is written before the confirmation.
   A session moved the same day keeps « Démarrer »; moved to another day, its tick is cleared (the bath must be lit again). Never read from a guest's request.
   The guest's heating shift passes the same lock from its own controller, for the exact session and target judged under rule 2.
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
| plugins/hourly-resources | `server/src/plugins/hourly-resources/scheduler.js`, `server/src/plugins/hourly-resources/manifest.json` | T | `slotsForStay({ ignoreSessions })`; `validateSessions` without heat-up for a session already heating |
| utils | `server/src/domains/reservations/utils/arrivalTimeChange.js`, `server/src/domains/reservations/utils/sessionMoveLock.js`, `server/src/domains/reservations/controllers/reservationsController.js` | T | `sessionMoves` with a target day; the exemption of rule 8; a lowered uncollected price |
| database | `server/src/database.js`, `server/src/schema.sql`, `server/src/domains/catalogue/models/propertiesModel.js`, `server/src/domains/catalogue/utils/propertyValidation.js` | T | Rule 15 |
| plugins/hourly-resources, controllers | `server/src/plugins/hourly-resources/schedulingModel.js`, `server/src/plugins/hourly-resources/sasStep.js`, `server/src/plugins/hourly-resources/bookingsModel.js`, `server/src/plugins/hourly-resources/controller.js` | T | Rule 8: the confirmed move |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

See the other half.

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.
