# The arrival moment is the check-in, not the calendar date

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `fix/arrival-moment-is-the-check-in` |
| **Created** | 2026-08-24 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

Reported on production, 2026-08-24: **adding an option by hand while the check-in is not done sends it
to the « complément de fin de séjour » instead of the « complément d'arrivée » — and the line then
shows twice, even though the total is right.**

The **duplicate** half was already fixed on master two days earlier, by PR #486
(`arrivalComplementDetailFromReservation` now deducts the share carved to the end-of-stay complement,
line by line). It is simply not released yet, so production still shows it. Nothing to do here.

The **routing** half is this spec. `arrivalExtrasBaselineIsDue` asks « has the stay started? » and
answers it with the **calendar**: `startDate <= today`. That is a different question from « is the
guest here? ». On the arrival day, before anyone has checked in,
`resolveArrivalExtrasBaseline` already **synthesizes** a baseline of the extras as they stand, and
`captureArrivalExtrasBaselineIfDue` **stores** it on the next save. From that instant anything added
stands « above the baseline » — i.e. sold *during* the stay — and
`specs/sas/mid-stay-extras-to-end-of-stay-complement.md` routes it, correctly, to the checkout complement.
**The routing is right; the premise is wrong.**

## 2. Goal

Nothing counts as « sold during the stay » before the guest has actually arrived.

## 3. Functional rules

1. **The arrival is an operator act, not a date.** The arrival-extras baseline is pinned when the
   check-in is marked (`checkInDone = 1`) **or** the arrival SAS is completed (`arrivalSasDoneAt` set).
   Both signals count: the two flows are used side by side (24 and 17 stays respectively on the
   operator's base) and either one means the guest is standing there. The calendar no longer plays any
   part — neither in the stored capture nor in the synthesized preview.
2. **The collected-complement valve is kept, untouched.** A collected arrival complement already pins
   the baseline (added by PR #486 on 2026-08-22, for the same money-losing reason: that amount is
   frozen, so a later sale can no longer join it, and without a baseline to stand above it would reach
   no bucket at all). Rule 1 replaces only the *other* branch of that predicate — the calendar one.
3. **Migration — clear the baselines pinned before any arrival.** Idempotent: `arrivalExtrasBaseline`
   is set to NULL on stays with no check-in, no arrival SAS, no collected complement (arrival or
   end-of-stay, cash or not) and no settled mid-stay note. Those stays are still pre-arrival, so a
   stale baseline is exactly what misfiles their extras. Money-safe by construction — every excluded
   condition is a case where something has already been collected against that baseline.
   > **Amended 2026-11-16** (stabilisation loop t4, D4-2, D4-3; [pricing-components.md](../pricing/pricing-components.md) rules 102 a and
   > 103 b). The repair runs on every boot, and since rule 102 a save made once the stay clock has started (the check-in hour
   > passed, nothing ticked yet) lays a baseline of the stay's own. Clearing it at a restart sent the departure part of a line
   > that grew above it out of every bucket (306 + 0 + 45 = 351 € on a final price of 363 €). So the repair now also requires
   > that the **stay clock has not started** at the boot's `now` (`stayClockModel.phaseForReservation`, the one clock) — before
   > the arrival day, or on it before the check-in hour — and it never clears a baseline that carved a line out to the departure
   > (a line stamped `collectAt = 'departure'`, rule 103 b): that baseline is the line's bucket. Written once in
   > `complementDataRepairs.clearPreArrivalBaselines(db, { now })`, called by `database.js`.
   > **Amended 2026-11-16** (stabilisation loop t5, D5-2, D5-3). The repair keeps the same three reasons as the untick of
   > pricing-components rule 103 b: something collected, a line carved out, **or an overridden arrival complement**
   > (`complementAmountOverride`) — before, a restart cleared what the untick had kept, and the next sale was refused or its
   > money moved to the balance. A stay whose stored dates the stay clock cannot read (`STAY_CLOCK_INVALID`) keeps its baseline
   > and is logged; the boot never fails on one row.

**Edge cases:**
- **Walk-in / stay recorded after the fact** (created while already running): no baseline until the
  check-in is marked, so extras added meanwhile join the arrival complement. That is the intended
  reading — the operator has not yet said the guest is in.
- **A stay in progress where the check-in was never marked**: extras keep landing in the arrival
  complement until either signal appears, or until a complement is collected (rule 2).
- **Re-opened arrival SAS**: `arrivalSasDoneAt` stays set, so the baseline stays pinned — a re-commit
  never re-opens the pre-arrival window.

> **Amendment 2026-11-12 — routing of new sales** ([pricing-components.md](../pricing/pricing-components.md) rules 19-20 and 45,
> PR B). Rule 1 above stays true for the arrival baseline; the **routing of a new sale** is decided by STAY CLOCK from
> the date and the check-in time (« started » = the arrival date reached **and** the check-in time passed,
> Europe/Paris), and by the `collectAt` the line is written with. A sale between the check-in time and a late
> check-in mark moves from the arrival to the departure complement; one after an early check-in mark but before the
> check-in time moves the other way. These are the listed differences 1 of PR B, owner-reviewed in `allowlist.json`.

---

## 4. Architecture

> **Fat backend.** Server-side only: one shared predicate and the branch of the baseline gate that
> reads it. The client renders the same payloads.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/reservations/utils/` | ~~`server/src/utils/arrivalMoment.js`~~ | C (deleted by PR C: no reader left, the display reads `checkInDone` / `arrivalSasDoneAt`) | `hasGuestArrived(row)` — check-in box or arrival SAS. Its own module because « is the guest here? » is asked from more than one layer and was answered differently in each; one place makes divergence impossible. |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | `arrivalExtrasBaselineIsDue`: its calendar branch becomes `hasGuestArrived(row)`; the collected-complement branch (PR #486) is untouched. `resolveArrivalExtrasBaseline` / `captureArrivalExtrasBaselineIfDue` lose their now-dead `todayIso` parameter and read the whole row, so a minimal test schema without the check-in columns degrades to « not arrived » instead of failing the query. |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | The three call sites drop the date argument. |
| `server/src/database.js` | `server/src/database.js` | T | The idempotent baseline cleanup of rule 3. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/midStayExtras.js` | — | (none) — the mid-stay split and the arrival-detail carving are PR #486's, reused as they are. |
| `server/src/tests/` | ~~`server/src/tests/arrival-moment-is-the-check-in.unit.test.js`~~ | C | The predicate alone: the date never counts, either signal suffices, a null row is safe. |
| `server/src/tests/` | `server/src/tests/settled-complement-closes-bucket.unit.test.js` | T | Where the baseline's lifecycle is already tested (PR #486): the « stay started » case becomes « guest arrived », plus the reported bug as a regression and the SAS-only signal. |
| `server/src/tests/` | `server/src/tests/reservations-mid-stay-sync.unit.test.js` | T | Fixture gains a `checkedIn` flag; its capture cases follow the same rule. |

### 4.2 Client side (`client/src/`)

No change.

### 4.3 API contract

Unchanged: same endpoints, same payload shape. Only *when* an added extra is treated as a mid-stay sale
changes.

---

## 5. Data model

No schema change. One idempotent data repair (rule 3) in `database.js`.

**Data impact:** clears `arrivalExtrasBaseline` on stays that have no arrival signal and nothing
collected. On the operator's base the cleanup matches 0 rows today (all 9 stored baselines are
legitimately due — 8 checked in, 1 with a collected complement); on production it is what un-sticks the
reservations already misfiled. Verified on a copy: a row forced into the polluted state is cleared and
logged, every legitimate baseline is kept.

## 6. UI / UX

No new screen, no new string. One visible consequence: an option added before the check-in appears
under **Complément d'arrivée** instead of « fin de séjour ». Responsive behaviour unchanged (no layout
touched).

## 7. Test plan

### Server unit tests
- [x] `arrival-moment-is-the-check-in.unit.test.js` (2, new) — the date never means arrival (including a
      long-past `startDate`); the check-in box and the arrival SAS each suffice on their own.
- [x] `settled-complement-closes-bucket.unit.test.js` (13) — **the reported bug as a regression**:
      arrival day reached, check-in not done → still no baseline, neither resolved nor captured. Plus
      « client arrivé → la base existe comme avant » and the SAS-only signal. The collected-complement
      valve and the arrival-detail carving keep their PR #486 tests, green and untouched.
- [x] `reservations-mid-stay-sync.unit.test.js` (20) — capture cases realigned on the arrival signal.
- [x] Full server suite green: **3636 pass**.
- [x] `arrival-baseline-boot-repair-clock.unit.test.js` (8, new 2026-11-16, loop t4 D4-2/D4-3, t5 D5-2/D5-3) — rule 3 as amended: a stay not
      started loses its baseline; one that carved a line out to the departure (or holds a departure charge stamped there)
      keeps it; on the arrival day the baseline is cleared before the check-in hour and kept after; a clock-started stay
      whose plan line grew keeps every euro in a bucket across a restart; a kept false start with an overridden complement
      keeps its baseline across a restart; an unreadable stored date keeps that baseline and the others are still cleared.

### Migration
- [x] Replayed on a copy of the operator's base: 0 legitimate baseline touched; a row forced into the
      polluted state is cleared and logged.

### Manual UI verification
- [ ] On a stay whose arrival day has come with the check-in not done: add an option → it lands in
      « Complément d'arrivée ». _(to run on the dev server with a stay in that state; covered meanwhile
      by the unit regressions above.)_

## 8. Out of scope

- The routing itself (`specs/sas/mid-stay-extras-to-end-of-stay-complement.md`): what a real mid-stay sale
  does is unchanged and correct — only *when* the window opens moves.
- The duplicated line the operator also reported: already fixed on master by PR #486, awaiting release.
- The « Complément d'arrivée » remainder line and the adjusted-complement ventilation: untouched.
- Rebuilding `endOfStayComplementDetail` for stays already misfiled — the cleared baseline makes the
  next save recompute it. A stay whose end-of-stay complement is already collected keeps its lines
  (rule 3 excludes it).

## 9. Open questions

None.
