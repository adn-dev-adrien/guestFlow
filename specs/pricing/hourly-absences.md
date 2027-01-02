# Hourly absences: nobody on site to deliver an order or light the bath

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-hourly-resources`: rules 5-12, 12bis, 12ter, 13-15, 17 |
| **Branch** | `claude/dreamy-ride-o895x3` |
| **Created** | 2026-12-24 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

Adrien is away for part of a day (25 December, 11:00-22:00) while guests occupy the lodgings. Meanwhile nobody can
deliver an order nor light the nordic bath. Unlike a closure, the lodgings stay occupied and bookable.

Nothing covers this today:

- `establishment_closures` (`establishment-closures`) closes whole nights of the lodgings. It is read by the
  calendars, the iCal export, the prices and the finance occupancy: an evening away must touch none of them.
- Those closures do not block the bath on the website, the gift vouchers or « Mon bain »: `outsideOffer.js` never
  reads them. In the guest app they only close the service hours, hence the ignition of a cold bath.
- « Horaires du service » exceptions (`guest-app` rule 40) have the same limit, and leave a warm slot, a slot lit
  before the absence and an article sold without staff on sale.
- « Jours d'ouverture » of the resource closes a weekday of every week.

## 2. Goal

The operator enters an absence with a start and an end, date and hour, next to the closures. Customers can no longer
take a bath session the absence makes impossible. The stay shop stays open and tells guests from when their articles
can be delivered. Everything goes back to normal by itself.

## 3. Functional rules

### The absence
1. An absence has a label (default « Absence »), a start and an end, each a date and an hour (Europe/Paris wall clock).
   It may run over midnight or several days. The end is after the start and in the future.
2. It concerns the whole establishment. It closes no night: calendars, iCal, prices and occupancy do not read it.
3. Two absences may not overlap (409).
4. Changing or deleting an absence takes effect at once. A past absence blocks nothing and stays listed.

### Before saving
16. The dialog lists the sessions already booked that rules 5-6 would refuse, and the orders to deliver during the
    absence, the mornings of ordered breakfasts included. It warns and never blocks the save.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| schema | `server/src/schema.sql` | T | Table `operator_absences` (the schema replay at boot creates it; no migration). |
| utils | `server/src/domains/calendar/utils/operatorAbsenceRules.js` | C | Rule 1: moment shape, refusals, period label. |
| ports | `server/src/domains/calendar/ports/absenceImpact.js` | C | Rule 16: asks the plugins what is booked; empty lists without them. |
| routes | `server/src/domains/calendar/routes/operatorAbsences.js` | C | The endpoints of §4.3. |
| controllers | `server/src/domains/calendar/controllers/operatorAbsencesController.js` | C | Rules 1, 3, 16: validation, refusals, warnings. |
| models | `server/src/domains/calendar/models/operatorAbsencesModel.js` | C | Only access to the table; `blockingRanges({ from, to })` = absences and closures of every lodging (rule 15). |
| plugin SDK | `server/src/plugins/sdk/index.js` | T | `models.absences(db)`, beside `models.closures(db)`. |
| plugin SDK | `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/registry.js`, `server/src/plugins/sdk/coreServices.js` | T | `ctx.absenceImpact(provider)`, merged over the live plugins and wired to the port. |
| utils | `server/src/domains/settings/utils/supportLogLabels.js` | T | French name of the absences in the support log. |
| composition | `server/src/index.js` | T | Mounts the route. |
| guest-app | `server/src/plugins/guest-app/absenceImpact.js` | C | Rule 16: the orders to deliver inside the absence. |
| guest-app | `server/src/plugins/guest-app/index.js`, `server/src/plugins/guest-app/models/ordersModel.js`, `server/src/plugins/guest-app/models/serviceHoursModel.js` | T | Declares it; reads the orders to deliver; the schedule carries the absences. |
| guest-app | `server/src/plugins/guest-app/serviceHours.js` | T | Rules 12-13: the reopening, the notice (none before the arrival or the session when the absence is over by then), delivery times outside the absences. Rule 12ter: the closed state. |
| guest-app | `server/src/plugins/guest-app/controllers/shopController.js`, `server/src/plugins/guest-app/refusals.js` | T | Rule 12ter: articles marked closed (baths untouched), the refusal's wording. |
| guest-app | `server/src/plugins/guest-app/apps/guest/src/components/BreakfastSheet.jsx` | T | Rule 12ter: a closed breakfast says why instead of its form. |
| guest-app | `server/src/plugins/guest-app/apps/guest/src/components/CartBody.jsx` | T | Rule 12bis: the notice in a cart that asks no delivery time. |
| guest-app | `server/src/plugins/guest-app/controllers/ordersController.js` | T | Rules 11, 12ter: a slot refused for an absence reads as taken; the quote and order of an article are refused. |
| guest-app | `server/src/plugins/guest-app/controllers/bathSessionController.js` | T | Rules 12bis, 12ter, 13 in « Mon bain ». |
| guest-app | `server/src/plugins/guest-app/controllers/arrivalTimeController.js` | T | Rule 7: a session the guest moves. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| pages | `client/src/pages/OperatorAbsencesPage.jsx` | C | The « Absences » section: list and dialog (`closures-absences-split`, which replaced the shared closures list and the « Journées entières / À l'heure » choice). |
| components | `client/src/components/AbsenceFields.jsx` | C | Departure and return, date and hour, the effect lines and the warnings of rule 16. |
| services | `client/src/services/calendarApi.js` | T | The calls of §4.3. |

### 4.3 API contract

| Method | Endpoint | Request body | Response | Notes |
|---|---|---|---|---|
| GET | `/api/absences` | — | `[{ id, label, startAt, endAt, periodLabel, past }]` | |
| GET | `/api/absences/conflicts?startAt&endAt` | — | `{ sessions: [], orders: [] }` | Rule 16, read-only. |
| POST | `/api/absences` | `{ label, startAt, endAt }` | `{ id }` | 400 `INVALID_RANGE`, 409 `ABSENCE_OVERLAP` |
| PUT | `/api/absences/:id` | same | `{ ok: true }` | 404 when unknown |
| DELETE | `/api/absences/:id` | — | `{ ok: true }` | |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

### Server unit tests
- [x] `server/src/tests/operator-absences-model.unit.test.js` (9): rules 1, 3, 4, 15, 16.
- [x] `server/src/plugins/guest-app/tests/absence-guest-moves.unit.test.js` (1): rules 7, 9 on a move in « Mon séjour ».
- [x] `server/src/plugins/guest-app/tests/absence-shop.unit.test.js` (12): rules 12-14 and every shop edge case, French and English, and rule 16 (orders).
- [x] `server/src/tests/absence-leaves-nights-open.unit.test.js` (1): rule 2, on the iCal export and a lodging's closures.

- [x] `server/src/plugins/guest-app/tests/absence-breakfast-and-lookahead.unit.test.js`: rules 12ter, 13, 14 and 16 — breakfasts, a reopening after a long closure, « Dès que possible ».

### Client test
- [x] `client/src/pages/__tests__/EstablishmentClosuresPage.hourly-absence.test.jsx` (7): both dialog modes, warnings, save, delete.
- [x] `server/src/plugins/guest-app/apps/guest/src/__tests__/CartPage.absence-notice.test.jsx` (1): rule 12bis in the cart.
- [x] `server/src/plugins/guest-app/apps/guest/src/__tests__/BreakfastSheet.absence-closed.test.jsx` (1): rule 12ter on a breakfast.

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.
