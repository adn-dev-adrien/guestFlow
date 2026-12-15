# Hourly resources: a customer's booking notice, separate from the heat-up

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/hourly-resource-booking-notice` |
| **Created** | 2026-12-12 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

A cold hourly resource (the nordic bath) cannot start before it has heated up: a slot `S` is `heating` while
`S < heatFrom + heatUpMinutes` (`hourly-resource-quantity-and-sas-scheduling` rule 11, §3.8). That one setting,
« Montée en chauffe », therefore also decides how long in advance a customer must book a cold bath, and it moves
the ignition push and the « allumage » card with it (`resource-ignition-and-session-push`,
`resource-ignition-task`).

Adrien wants to set the notice a customer must give (« temps de prévenance ») on its own, without touching the
ignition times: today 5 h, and adjustable later. The heat-up itself is set to 5 h (300 min) by Adrien in
Options › Bain nordique, a data change that needs no code.

## 2. Goal

The operator sets, per hourly resource, the minimum notice a customer must give to book it cold; the operator's
own screens are not bound by it.

## 3. Functional rules

1. **Setting.** An hourly resource carries `bookingNoticeHours`, a whole number of hours from 0 to 48, default 0 (Adrien, 2026-12-12: the operator thinks in hours). 0 keeps today's
   behaviour on every channel.
2. **Customer channels only.** The notice applies where a customer chooses a slot: the website (sessions and
   orders), gift-voucher redemption, « Mon bain », and the guest app (shop, orders, held hours, extras sold from
   the shop). The SAS, the reservation fiche, the planning, the outside-booking dialog and every operator route
   ignore it (Adrien, 2026-12-12).
3. **Cold slots only.** A slot that is warm — kept warm by a use within `heatRetentionMinutes`, or reached right
   after a use's reset (`session-start-after-reset`) — ignores the notice (Adrien, 2026-12-12).
4. **The gate.** On a customer channel, a cold slot starting at `S` is `heating` while `S < now + bookingNoticeHours × 60`,
   in addition to the existing `S < heatFrom + heatUpMinutes`. The stricter of the two wins; neither replaces
   the other.
5. **Same refusal as the heat-up.** A slot held by the notice reads exactly like one held by the heat-up (state
   `heating`): no new state, no new wording on any channel.
6. **What the notice never undoes.** A block already held or paid (`judgeHeat` false, `heldStart`), a session
   whose resource is already heating (`alreadyHeating`), and a stored session moved by a shift of the arrival
   time are never refused by the notice.
7. **The ignition is untouched.** The ignition push, the « allumage » card and the staff check
   (`canIgnite(start − heatUpMinutes)`) keep reading `heatUpMinutes` only.
8. **Validation.** The server refuses a negative, fractional, non-numeric or > 48 value with a French message;
   the server alone converts the hours to minutes.

**Edge cases:**
- `bookingNoticeHours = 5`, `heatUpMinutes = 300`, now 10:00, bath cold → first customer slot 15:00; the
  operator can still place 11:00 in the SAS if someone can light it.
- `bookingNoticeHours = 5`, `heatUpMinutes = 480`, now 10:00, cold → 18:00 (heat-up stricter).
- `bookingNoticeHours = 5`, a session ends at 11:00, retention 480, now 10:00 → 12:00 offered to the
  customer after the reset (warm, rule 3).
- Guest app, arrival in a week → the notice is counted from now, so the arrival day is unaffected.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/migrations.js` | T | Rule 1: `bookingNoticeHours` joins the erasure's reset list (`HOURLY_COLUMN_RESETS`). |
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/resourcesModel.js` | T | Rule 1: read/write `bookingNoticeHours` (own guarded column group; clamped 0-48 on write). |
| `server/src/domains/catalogue/controllers/` | `server/src/domains/catalogue/controllers/resourcesController.js` | T | Rule 8: `validateResourcePayload` refuses a negative, fractional, non-numeric or > 48 value (422 `details`, like every field of the form). |
| `server/src/database.js` | | T | Rule 1: guarded `ALTER TABLE` adding the column on startup. |
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/availability.js` | T | Rules 3-5: `normalizeResource` reads the notice and turns it into minutes; `classifyBlock`/`buildDays`/`validateBlock` take an optional `noticeFrom` (absolute minutes); a cold block before `noticeFrom + notice` is `heating`; a `heldStart` block drops it. Absent `noticeFrom` → no notice. |
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/scheduler.js` | T | Rules 2, 6: `slotsForStay` / `validateSessions` take `customerChannel: true` (the opt-in) and set `noticeFrom` to now; `alreadyHeating` drops it. The guest app's shop and order checks and `extraSale` (when its caller says so, through `bathFulfilment`) pass it; the arrival-time controller and the order's payment check (`sessionsStillFree`) do not. |
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/outsideOffer.js` | T | Rules 2, 6: `freeSlots`, `quote`, `hold` and `bookOutside` take `customerChannel: true` (opt-in, default false) from the site, vouchers and « Mon bain »; none when `judgeHeat` is false (a payment's reading) or for the buyer's own hold. |
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/publicSessionService.js` | T | Rule 2: the website and « Mon bain » call the offer as a customer. |
| `server/src/plugins/gift-vouchers/` | `server/src/plugins/gift-vouchers/useService.js` | T | Rule 2: voucher redemption calls the offer as a customer. |
| `server/src/plugins/guest-app/controllers/` | `server/src/plugins/guest-app/controllers/shopController.js`, `server/src/plugins/guest-app/controllers/ordersController.js` | T | Rule 2: guest-app slot reads and order checks pass the customer flag. |
| `server/src/plugins/guest-app/controllers/` | `server/src/plugins/guest-app/controllers/arrivalTimeController.js` | — | Rule 6: unchanged (shifts are never refused by the notice). |
| `server/src/domains/pricing/utils/` | `server/src/domains/reservations/utils/extraSale.js` | T | Rules 2, 6: `quote`/`sell` take an explicit `customerChannel` (default false), passed only by the guest's own cart quote and order (`guest-app/ordersController`); never by the staff's amend of an order nor applied to a paid sale. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/plugins/hourly-resources/` | `client/src/plugins/hourly-resources/HourlyResourceFields.jsx` | T | « Prévenance client (h) », full width, right under the « Montée en chauffe » / « Reste chaude » row. |
| `client/src/pages/options/` | `client/src/pages/options/resourceForm.js` | T | Default 0, payload and load of `bookingNoticeHours`. |

**Component reuse declaration:** reuses the existing MUI `TextField` row of the thermal settings; no new component.

### 4.3 API contract

| Method | Path | Body / Query | Response | Notes |
|---|---|---|---|---|
| PUT/POST | `/api/resources/:id` | `{ …, bookingNoticeHours }` | resource | Additive; 422 `{ details: [{ field, message }] }` on an invalid value (rule 8), as for every other field. |

---

## 5. Data model

```sql
ALTER TABLE resources ADD COLUMN bookingNoticeHours INTEGER NOT NULL DEFAULT 0;
```

Existing rows get 0: nothing changes until the operator sets a value.

---

## 6. UI / UX

Options › a resource › hourly settings: « Prévenance client (h) » (helper: « Délai minimum pour réserver en
ligne un créneau à froid ») is a full-width field of its own, right under the thermal row « Montée en chauffe
(min) » / « Reste chaude (min) » — a third field in that row truncated its labels in the editor drawer
(2026-12-12 review). Same `TextField` size, step 1, min 0, max 48.

No customer-facing wording changes (rule 5).

---

## 7. Test plan

### Server — new unit tests (`server/src/tests/hourly-resource-booking-notice.unit.test.js`)

- [x] Notice 0 → slots identical to today on every channel.
- [x] Customer, cold, notice 5 h > heat-up 0 → slots before now + 5 h are `heating`.
- [x] Customer, cold, heat-up 480 min > notice 5 h → heat-up wins.
- [x] Customer, warm slot (retention, or after a reset) → offered despite the notice.
- [x] Operator (SAS / outside-booking dialog) → notice ignored.
- [x] Held/paid block (`judgeHeat` false) and `alreadyHeating` → never refused by the notice.
- [x] Ignition moment and staff check unchanged by the notice.
- [x] Resource save refuses −1, 2.5, 49, « abc »; accepts 0 and 5.

### Server — the sale service (`server/src/tests/hourly-resource-booking-notice-sale.unit.test.js`, 2026-12-12 review)

- [x] The guest's quote and order (`customerChannel`) are held within the notice; the staff's re-sale of an order (`source: 'shop'`, no flag) is not.
- [x] A paid sale is never refused by the notice, even with the flag.

### Client — new test (`client/src/plugins/hourly-resources/__tests__/HourlyResourceFields.booking-notice.test.jsx`)

- [x] The field reads and patches the hours (min 0, max 48, step 1); the form defaults to 0, loads and sends the value.

### Manual

- [x] Options › Bain nordique: set 5, save, reload → 5 kept; 49 refused (desktop and mobile ≤ 600 px, 2026-12-12).
- [ ] Site: a cold day's first slot is ≥ now + 5 h; SAS on the same day still offers earlier slots.

---

## 8. Out of scope

- A notice on warm slots or on operator screens (rules 2-3).
- Changing the heat-up value in production (Adrien, in Options).

## 9. Open questions

_None._

### Resolved

- 2026-12-12 — Who is bound: customers only (Adrien).
- 2026-12-12 — Warm slots: the notice applies only to a cold slot (Adrien).
- 2026-12-12 — Unit: whole hours, not minutes like its neighbours (Adrien).
