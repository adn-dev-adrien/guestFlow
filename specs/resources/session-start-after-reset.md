# Hourly resource — a session can sit right against another one's reset, on every channel

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/session-slot-after-reset` |
| **Created** | 2026-12-08 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

Summary for the decision: `docs/specs/2026-12-08-session-start-after-reset.html`.

---

## 1. Context

An hourly resource has a reset time between two uses (`resources.turnoverMinutes`, « remise en état »,
15 min on the nordic bath today). `specs/resources/hourly-resource-quantity-and-sas-scheduling.md`
rule 20.bis already offers **the moment a reset ends** as a start of its own: a bath used until 16:00
is free again at 16:15, so 16:15 is offered next to the whole hours. The operator's picker (SAS,
planning) and the stay sessions (`scheduler.slotsForStay`, guest app) offer it.

The outside channels do not. Every channel that sells a session to someone without a stay goes through
`outsideOffer.freeSlots` — the site's « Réserver une séance » (`/public/v1/sessions/slots`), the use of
a gift voucher (`/public/v1/gift-vouchers/use/slots`), « Mon bain », the guest app shop, the
privatisation conversion — and `freeSlots` drops these starts (`.filter((slot) => !slot.afterReset)`,
added by #1055). The filter is not an oversight: the outside quote (`sessionQuote.quoteSession`)
prices on the slot grid only and refuses any other start with `SESSION_OFF_GRID`, while the price of the
booking once stored (`bookingPricing`, engine path) already accepts any start and cuts the session
where its price changes (`anyStart`).

Measured on the current code with the bath's settings (open 11:00–22:00, 60-min step, 15-min reset),
one session booked 14:00–16:00: the site offers **17:00** as the first start after it; the operator's
picker offers **16:15**. Three quarters of an hour of a hot bath are lost on every outside sale that
follows another session. The owner wants the next start offered at the end of the reset, **whatever the
reset is set to** — it is 15 minutes today and will change.

## 2. Goal

A visitor booking a session on the site, with a gift voucher or from the guest app can start it the
moment the previous session's reset ends — or end it so that its reset finishes exactly when the next
session starts — at the same price the booking will carry once stored. The operator's picker gets the
« before » start too.

## 3. Functional rules

1. **Two chained starts, on every channel.** Next to the grid starts, the engine offers, for each use
   of the day:
   - the **after** start: `end of the use + turnoverMinutes` (rule 20.bis);
   - the **before** start: `start of the use − turnoverMinutes − session length`, so that the session
     and its reset end exactly when the use starts (decision 2026-12-08, Q3).

   `outsideOffer.freeSlots` returns both for every caller: site, gift voucher use, « Mon bain », guest
   app shop, privatisation conversion. The operator's picker and the stay sessions (`buildDays`) get the
   before start as well (they already have the after start). No channel is left with whole hours only.
2. **The reset is read, never assumed.** The start is computed from the resource's
   `turnoverMinutes` at each request: changing the setting (15 → 20 min) moves the offered start at the
   next read (16:15 → 16:20; before a 14:00 session, 12:45 → 12:40 for one hour), with no code or data
   change. With a reset of 0 the chained starts are the previous end and `next start − length`
   themselves, which only add something when off the grid (on the grid they are already grid starts).
3. **The before start depends on the length asked.** A « use » is anything that occupies the
   resource: a stored booking, a stay's session, another visitor's hold. Before a 14:00 use with a
   15-min reset, the before start is 12:45 for one hour and 11:45 for two. The picker of a stay
   (`buildDays`) computes it for the resource's minimum length; `freeSlots` for the `minutes` asked.
4. **Offered only when it can be booked for the length asked.** The start is judged for the
   requested `minutes` (opening, capacity with reset, heating, horizon). When it cannot be booked it is
   left out — never shown as « Complet »: a greyed grid start explains the day, an odd greyed time
   explains nothing (rule 20.bis).
5. **It chains, both ways.** A session booked at 16:15–17:15 makes 17:30 the next after start; one
   booked at 12:45–13:45 makes 11:30 the next before start (for one hour).
6. **Its price is the stored booking's price.** The outside quote of an off-grid start is cut where
   its price changes — evening switch, weekend window, rank of the hour — exactly as the stored booking
   is priced (`bookingPricing` engine path, `anyStart`). Quote and stored figure stay equal
   (`specs/gift-vouchers/gift-voucher-week-weekend-and-print.md` rule 29). Example (evening from 20:00):
   19:15–20:15 = 45 min at the day rate + 15 min at the evening rate. The voucher tags (« Inclus »,
   « + x € soirée ») follow from that figure with no rule of their own.
7. **The step and the minimum do not change.** A session still lasts a multiple of `slotDuration`
   and at least `minimumUsageMinutes`; only its start moves. At commit a block is legitimate when its
   start is on the grid, **or** its start is a use's end + reset, **or** its end + reset is a use's
   start. Any other off-grid block stays refused (`SESSION_OFF_GRID` at quote, `reason: 'duration'` at
   commit).
8. **The visitor keeps the time they hold.** The hold, the confirmation and the booking at payment
   re-judge the block. An off-grid start is accepted there when it is still a reset-end, **or** when it
   is exactly the block of the visitor's own hold: if the session it followed (or preceded) is
   cancelled while the visitor pays, the visitor keeps 16:15 rather than being refused after payment
   (decision 2026-12-08, Q4).
9. **Stored bookings are never re-judged.** Changing `turnoverMinutes` affects the starts offered
   from then on; a booking already stored at 16:15 stays where it is.
10. **No badge on the outside channels** (decision 2026-12-08, Q1). The start is a slot like the
    others, in time order (« 16:15 – 17:15 »). The operator's picker keeps its « enchaîne » label, for
    both chained starts; the flag is renamed `afterReset` → `chained` since it no longer means « after »
    only. The outside payloads do not carry it.
11. **The stay engine prices the chained starts** (2026-12-09, loop Dec r1 hourly-resources-1). The stay's resource line (fiche, guest app order, SAS, session move) prices a session off the grid like the outside quote
    of the same block (rule 6) and stores it exactly; no stay write drops a chained after or before start for its step or its opening (resource-hourly-scheduling rule 19).

**Edge cases:**
- Reset ends after the last start that fits before closing (a use ending 21:00, reset 15, 60-min
  session, closing 22:00) → not offered.
- Two uses on the same day → each one's reset-end is a candidate; duplicates and grid times collapse.
- Chained start equal to a grid start (a use ending 15:45, reset 15) → the grid slot, not a second one.
- A gap that holds exactly one session (16:00 end, 18:30 start, reset 15, one hour) → 16:15 and
  17:15 are both offered; a gap too short for the length → neither.
- A before start that is cold (nothing warm before it) is judged like any cold slot (heating, who
  lights it) and left out when it cannot be booked (rule 4).
- The evening filter of a voucher (`band`) judges the reset-end start by its start time, like any slot.
- Holds of other visitors open a reset-end start; when such a hold expires, the start disappears from
  the next read (and the visitor who already holds it keeps it, rule 8).

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin | `server/src/plugins/hourly-resources/availability.js` | T | `candidateStarts` takes the session length and adds the before start of each use next to the after start (rules 1-3); `buildDays` takes an optional `sessionMinutes` (default the resource's minimum) used for the candidates and the classification; the slot flag `afterReset` becomes `chained`. `validateBlock` accepts a block whose end + reset is a use's start (rule 7), also a use given as `neighbours` (another block of the same request, not counted against capacity) and takes `heldStart` (boolean): the caller vouches the block is the buyer's own hold, so the chained-or-grid test is skipped (rule 8). |
| plugin | `server/src/plugins/hourly-resources/outsideOffer.js` | T | `freeSlots` passes `minutes` to `buildDays` as `sessionMinutes` and drops the chained-start filter; a chained start that cannot be booked for that length is dropped, never returned `taken` (rule 4); `chained` is not in the payload (rule 10). `blockRefusal` and `quote` treat a block as the buyer's own hold only when `holdRef`'s live hold is on the same resource with the same date, start and end (`isOwnHold`, rule 8). |
| plugin | `server/src/plugins/hourly-resources/sessionQuote.js` | T | `quoteSession` prices a placed off-grid start with `anyStart: true` — same slicing as `bookingPricing` — instead of refusing `SESSION_OFF_GRID`; `unsoldSliceOf` judges it with `anyStart: true` too (rules 6-7). |
| plugin | `server/src/plugins/sdk/createContext.js` | T | Comment of `resourceBookingOffer().freeSlots`: starts are the grid plus reset-ends. |
| plugin | `server/src/plugins/hourly-resources/publicSessionService.js` | T | `compose` takes the order's `holdRef` and passes it to `quote` as `excludeHoldRef`; `paid` hands it in while the order is still held, so the payment's re-pricing recognises the visitor's own hold (rule 8). |
| plugin | `server/src/plugins/hourly-resources/scheduler.js`, `server/src/plugins/hourly-resources/schedulingModel.js` | T | `validateSessions` (stay sessions) and `validateBlocks` (SAS) pass the request's other blocks as `neighbours`: a before start chained to a later block of the same request is legitimate whatever the order they are judged in (rule 7). |
| — | `server/src/plugins/gift-vouchers/useService.js`, `server/src/plugins/guest-app/controllers/shopController.js` | — | No change: they consume `freeSlots` and `quote` (the voucher payment already passes its hold). Covered by their suites. |
| `server/src/database.js` / migrations | — | — | None. |

### 4.2 Client side

`client/src/components/SlotPickerGrid.jsx` (T): reads `slot.chained` instead of `slot.afterReset` for its
« enchaîne » label (rule 10). Nothing else. The WordPress block (`integrations/wordpress/guestflow-booking/blocks/session-booking/view.js`), « Mon bain » and the guest app shop
render `start – end` as the server sends it; the time order is the server's. No plugin version bump.

**Component reuse declaration:** nothing consumed or created.

### 4.3 API contract

Unchanged shapes. `POST /public/v1/sessions/slots`, `/public/v1/gift-vouchers/use/slots` and the SDK
`freeSlots` may now return starts off the whole hour (`"16:15"`); `quote`, `hold` and `confirm`
accept them. A client that assumed `:00` starts has none in this repository.

---

## 5. Data model

None. `resources.turnoverMinutes` exists and is already edited in the resource form.

**Data impact:** none on stored rows (rule 9).

## 6. UI / UX

The site's slot list gains, after a session, the start at the end of its reset, in time order, with
the same chip and the same price line as any slot (« 16:15 – 17:15 · 40 € »). Nothing else changes on
any screen. Mobile and desktop: the existing auto-fill grid places it like any chip.

## 7. Test plan

### Server unit tests — `server/src/tests/session-start-after-reset.unit.test.js`
- [x] rule 1 — `freeSlots` after a 14:00–16:00 booking, reset 15: `16:15` listed between `12:00` and `17:00`, for 60 and 120 min.
- [x] rule 2 — same day with reset 20 → `16:20`; reset 0 after a 15:30 end → `15:30`; reset 0 after a 16:00 end → no duplicate.
- [x] rule 3 — before a 14:00 use, reset 15: `12:45` for 60 min, `11:45` for 120 min; `buildDays` of a stay offers `12:45` flagged `chained`.
- [x] rule 4 — a reset-end that cannot hold 120 min is absent with `includeTaken: true`, never `taken`.
- [x] rule 5 — chaining: booking 16:15–17:15 makes `17:30` appear; booking 12:45–13:45 makes `11:30` appear; a gap holding exactly one session offers both ends, a shorter gap neither.
- [x] rule 6 — quote of 16:15–17:15 = day rate; 19:15–20:15 = 45 min day + 15 min evening; quote total = stored booking total (`bookingPricing`) for the same block; a voucher slot at 19:15 carries the evening supplement.
- [x] rule 7 — `16:10` (neither grid nor chained) refused at quote and at hold; `12:45–13:45` before a 14:00 use accepted at commit; a 90-min session on a 60-min step refused.
- [x] rule 8 — on the site's real path (`confirm` → booking cancelled → `paid`), the order holding 16:15 ends `booked`, not `refund_owed`; the hold counts as the visitor's own only on its resource and for its exact block (same ref on another resource, or a longer block, is judged on its own).
- [x] rule 7 — stay sessions `[12:45–13:45, 14:00–15:00]` accepted in either order; 12:45 alone refused.
- [x] rule 10 — no `chained` / `afterReset` key in `freeSlots` / public slots payload; `buildDays` slots carry `chained`, never `afterReset`. Existing `resource-availability` assertions on `afterReset` are renamed, not dropped.
- [x] Regression: the existing suites of `availability`, `outsideOffer`, `publicSessionService`, gift voucher use, week-weekend invariants pass unchanged.

### Manual verification
- [ ] Local site block (`/public/v1/sessions/slots` through the WP proxy or a direct call): a booking 14:00–16:00 in the planning → 16:15 offered, priced, held and paid (test mode).
- [ ] Change the bath's reset to 20 in the resource form → 16:20 offered at the next read.
- [ ] Mobile width: the chip list wraps with the extra chip, no horizontal scroll.

**Implementation notes (2026-12-08):** `outsideOffer.quote` refuses an off-grid start that is neither chained to a use
nor the buyer's own hold (`excludeHoldRef`) with `SESSION_OFF_GRID` — `quoteSession` alone has no occupancy, so it prices any
placed start; the judgement lives where the occupancy is. Tests: `server/src/tests/session-start-after-reset.unit.test.js` (12).
The `resource-availability` non-regression expectation gains `12:45:free` (the before start of a 14:00 use).

## 8. Out of scope

- Showing the reset to the visitor, or a badge on the outside channels.
- Re-judging stored bookings when the reset changes.
- Any other change to the operator's picker or the stay sessions than the before start and the flag rename.

## 9. Open questions

Resolved 2026-12-08 by the owner:
- Q1 — Badge on the outside channels? **No** (rule 10).
- Q2 — Price of an off-grid start that straddles the evening switch? **Cut at the minute**, as the stored booking (rule 6).
- Q3 — Also offer the start that ends just before the next session's reset? **Yes, before and after**, on every channel (rules 1, 3).
- Q4 — The visitor's hold survives the cancellation of the use it was chained to? **Yes** (rule 8).

**Amendments at implementation:** `hourly-resource-quantity-and-sas-scheduling.md` rule 20.bis (before
start, all channels, no badge outside, flag `chained`; its « no other off-grid time » line now reads
« no other than the two chained starts »), `specs/site/site-outside-resource-booking.md` (slots),
`specs/gift-vouchers/gift-voucher-campaigns.md` rule 25 (« grid plus reset-ends »).
