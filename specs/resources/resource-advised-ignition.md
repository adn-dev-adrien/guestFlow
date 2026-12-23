# Hourly resources: an advised ignition lead apart from the minimum heat-up, durations in hours + minutes

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/resource-advised-ignition` |
| **Created** | 2026-12-23 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

One setting, « Montée en chauffe » (`resources.heatUpMinutes`, 300 in production for the nordic bath), decides
both **when a cold slot can be booked** (`hourly-resource-quantity-and-sas-scheduling` rule 11, `availability.js`)
and **when the operator is told to light it** (the « Allumer » push, `resource-ignition-and-session-push` rules
3-5, and the planning's ignition card, `resource-ignition-task` rules 1-2).

Adrien: the bath is comfortably hot after 8 h, but loaded with plenty of wood it is ready in 5 h. He wants the
reminder 8 h ahead for sessions booked in advance, while customers may still book 5 h ahead. Raising the heat-up
to 8 h would close last-minute bookings (and a guest arriving at 16:00 could not bathe before midnight); keeping
5 h sends the reminder too late. `bookingNoticeHours` (`hourly-resource-booking-notice`) only adds notice on top
of the heat-up, so it cannot help.

The thermal durations are also typed in raw minutes with no upper bound (300 reads badly; 30 000 is accepted).

Mock-up validated on 2026-12-23: `docs/specs/2026-12-23-resource-heat-durations-hours-minutes.html`.

## 2. Goal

The operator gets the « Allumer » reminder at a lead of his choosing (8 h), while customers keep booking a cold
slot as late as the minimum heat-up allows (5 h); the three thermal durations are typed in hours and minutes,
within bounds.

## 3. Functional rules

### 3.1 The advised ignition lead

1. **New per-resource setting `ignitionLeadMinutes`** — « Allumage conseillé »: minutes before a session's start
   at which the operator is told to light the resource. Nullable: **empty (NULL) means « same as
   `heatUpMinutes` »**, so every resource behaves exactly as today until it is set.
2. **It drives the reminder only:** the ignition push moment (`resource-ignition-and-session-push` rules 3 and 5:
   `start − lead`, the 08:00 / evening-before split applied to that moment, `lightAt` = that moment) and the
   planning's ignition card (`resource-ignition-task` rules 1-2: `ignitionMoment`). The effective lead is
   `ignitionLeadMinutes ?? heatUpMinutes`.
3. **`heatUpMinutes` stays the minimum** and keeps everything else: slot availability on every channel (site,
   vouchers, « Mon bain », guest app, SAS, staff screens), the `staff` check (`canIgnite` at `start − heatUp`),
   the move lock « Le bain est déjà en chauffe » (`server/src/domains/reservations/utils/sessionMoveLock.js`,
   unchanged — ticking « Démarrer » already locks a bath lit earlier), and « no ignition at all » when it is 0.
   `heatUpMinutes = 0` → no ignition push and no card, whatever the lead.
4. **Validation:** `ignitionLeadMinutes`, when set, is an integer of minutes in `[heatUpMinutes, 1440]`. Lower
   than the heat-up → refused, message « Au moins la montée en chauffe ».
5. **Still hot** (`resource-ignition-and-session-push` rule 4) is unchanged: `heatRetentionMinutes` against the
   session's start.

### 3.2 A reminder whose time has already passed

6. **Booked after the advised moment → the push leaves at the next pass.** A session whose ignition push moment
   (rule 2) is already past, but whose start is not, and that is not in `hourly_resource_push_log`, gets its push
   at the next pass — also when that moment fell on an earlier day (today the runner only sends a push whose date
   is today, so a session booked at 06:00 for 11:00 with an 8 h lead, push the evening before, got none). Rule 11
   of `resource-ignition-and-session-push` is unchanged: the first pass after a boot or a gap records without
   sending, nothing is caught up then.

### 3.3 Durations in hours + minutes

7. **« Montée en chauffe », « Allumage conseillé » and « Reste chaude »** are each typed as two numeric boxes,
   hours and minutes. Hours: integer 0-24. Minutes: integer 0-59. Total at most 24 h 00. An emptied box counts as
   0, except the two boxes of « Allumage conseillé » both empty, which means « same as the heat-up » (rule 1).
8. **Out of bounds → the field turns red with the reason, and the save is refused**; the value is never clamped
   silently. Reasons: « Nombre entier attendu », « 24 h au plus », « Minutes : 0 à 59 », « 24 h 00 au plus »,
   « Au moins la montée en chauffe ». The helper text of a valid field shows the reading
   (« … · 5 h 00 (300 min) »).
9. **The server is authoritative:** `heatUpMinutes`, `heatRetentionMinutes` and `ignitionLeadMinutes` outside
   integer `[0, 1440]` (lead: `[heatUpMinutes, 1440]` or null) are refused with 422 `details`, like every field of
   the resource form. Stored values stay minutes.

**Edge cases:**
- Lead empty → today's behaviour exactly (rule 1).
- Lead = heat-up → same as empty.
- Production values (300 / 90) are within bounds: nothing to migrate. A value stored out of bounds before this change shows its reason at once and blocks the save until corrected.
- A heat-up raised above the stored lead without sending the lead → refused « Au moins la montée en chauffe » (rule 4).
- A session booked between the minimum and the advised moment (13:00 for 18:00, lead 8 h, heat-up 5 h) → bookable,
  « Allumer Bain nordique à 10:00 » leaves at the next pass (rule 6).

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| schema | `server/src/schema.sql` | T | Rule 1: `resources.ignitionLeadMinutes INTEGER` (nullable). |
| boot migration | `server/src/db/bootstrap.js` (or a step of `server/src/migrations/`) | T | Rule 1: guarded `ALTER TABLE` adding the column to existing databases; the published read view `read_resources` exposes it if it lists columns. |
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/migrations.js` | T | Rule 1: the column joins the erasure's reset list (`HOURLY_COLUMN_RESETS`, reset to `NULL`). |
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/resourcesModel.js` | T | Rule 1: read/write `ignitionLeadMinutes` (thermal column group). |
| `server/src/domains/catalogue/controllers/` | `server/src/domains/catalogue/controllers/resourcesController.js` | T | Rules 4, 9: `validateResourcePayload` bounds the three durations to integer `[0, 1440]` and the lead to `[heatUpMinutes, 1440]` or null. |
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/sessionList.js` | T | Rule 2: each session carries `ignitionLeadMinutes` (the effective lead, `?? heatUpMinutes`). |
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/ignition.js` | T | Rules 2-3: `ignitionPushAt` takes the lead; nothing when `heatUpMinutes` is 0. |
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/planningCardsModel.js` | T | Rule 2: the ignition card uses the lead. |
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/sessionPushRunner.js` | T | Rules 2, 6: push moment from the lead; send when the absolute push moment ≤ now < start, whatever its day. |
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/availability.js`, `server/src/domains/reservations/utils/sessionMoveLock.js` | — | Rule 3: unchanged, still on `heatUpMinutes`. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/components/` | `client/src/components/DurationField.jsx` | C | Rule 7-8: generic hours + minutes field (label, value in minutes or null, `onChange(minutes | null, error)`, `allowEmpty`, `placeholderMinutes`, `max`, `helperText`, `error`; the « at least the heat-up » rule comes in through `error`); shows the reason in red. |
| `client/src/plugins/sdk/` | `client/src/plugins/sdk/index.js` | T | Exposes `DurationField` to plugins, like `TimeField`. |
| `client/src/plugins/hourly-resources/` | `client/src/plugins/hourly-resources/HourlyResourceFields.jsx` | T | The three thermal fields use `DurationField`; reports field errors so the form blocks the save. |
| `client/src/pages/options/` | `client/src/pages/options/resourceForm.js` | T | Default (null), load and payload of `ignitionLeadMinutes`; `durationErrors` (the reasons the fields report) and the lead-under-heat-up check feed `validateResourceForm`, which blocks the save. |
| `client/src/pages/options/` | `client/src/pages/options/ResourceEditorPanel.jsx` | T | Save disabled while a duration field is in error; a server 422 on one of them opens its section. |

`docs/architecture/model.mjs` maps the new `client/src/components/DurationField.jsx`.

**Component reuse declaration:** creates `DurationField` (kit), reuses MUI `TextField`.

### 4.3 API contract

| Method | Path | Body / Query | Response | Notes |
|---|---|---|---|---|
| POST/PUT | `/api/resources(/:id)` | `{ …, ignitionLeadMinutes: number | null }` | resource | Additive; 422 `{ details: [{ field, message }] }` on an out-of-bounds duration (rules 4, 9). |

---

## 5. Data model

```sql
ALTER TABLE resources ADD COLUMN ignitionLeadMinutes INTEGER; -- NULL = same as heatUpMinutes
```

Existing rows get NULL: nothing changes until the operator sets it.

---

## 6. UI / UX

Options › a resource › hourly settings, thermal block:
- Row 1: « Montée en chauffe » (helper « Minimum pour réserver à froid ») and « Allumage conseillé » (helper
  « Heure du rappel « Allumer » »; empty shows the heat-up as placeholder).
- Row 2: « Reste chaude » (helper « Utilisable sans réchauffer après un passage »).
- Each field: two small outlined numeric boxes with the unit inside (« h », « min »), `inputMode="numeric"`.
- Mobile (`xs`): the fields of a row stack; the hours and minutes boxes stay side by side.
- « Prévenance client (h) » and the other fields are unchanged.

---

## 7. Test plan

### Server unit tests (`server/src/plugins/hourly-resources/tests/resource-advised-ignition.unit.test.js`, 9 tests; validation and storage in `server/src/tests/resource-advised-ignition-form.unit.test.js`, 1 test)
- `ignitionPushAt` / `ignitionMoment` with a lead of 480 and a heat-up of 300: 17:00 session → push 09:00; lead
  null → 12:00; heat-up 0 → none.
- Runner: session booked after its push moment the same day → sent at the next pass; push moment the evening
  before → sent; first pass after boot → recorded, not sent; session started → nothing.
- Availability unchanged: a cold slot 5 h ahead is bookable with lead 480 / heat-up 300.
- Validation: lead < heat-up, > 1440, fractional, negative → 422; null accepted; durations > 1440 → 422.
- Model: read/write round trip of `ignitionLeadMinutes`, null preserved.

### Client tests
- `client/src/components/__tests__/DurationField.test.jsx` (10 tests): 300 shows 5 h / 0 min; a stored value already out of bounds is reported at once (save blocked); typing 25 h, 75 min, 24 h 10,
  a letter → error text; empty lead → null.
- `client/src/plugins/hourly-resources/__tests__/HourlyResourceFields.advised-ignition.test.jsx` (5 tests): lead below the
  heat-up → error; payload carries minutes.

### Manual UI verification
- Options › Bain nordique: set 5 h 00 / 8 h 00 / 1 h 30, save, reload: values kept; 25 h → red, save disabled.
- Mobile (≤ 600 px): fields stack, no horizontal scroll.

---

## 8. Out of scope

- The other durations (remise en état, prévenance, slot) keep their format.
- No change to how slots are computed or to the booking notice.
- No change to the session-start push.

## 9. Open questions

### Resolved
- 2026-12-23 — Separate the reminder from the minimum: new « Allumage conseillé » (Adrien).
- 2026-12-23 — Booked after the advised moment: push at once (Adrien).
- 2026-12-23 — Bounds: 0-24 h, minutes 0-59 free; « Reste chaude » takes the same format (Adrien).
- 2026-12-23 — Out of bounds: field in red, save refused, no silent clamp (Adrien).
- 2026-12-23 — The move lock stays on the minimum heat-up (Claude; « Démarrer » ticked already locks).
