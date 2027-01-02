# Hourly resources: sold by the hour, scheduled in the arrival SAS

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-hourly-resources`: rules 2, 11-18, 18bis, 19, 20, 20bis, 21-27, 29, 29bis, 32, 36-39, 41, 43, 44 |
| **Branch** | `feature/hourly-resource-quantity-and-sas-scheduling` _(user-managed)_ |
| **Created** | 2026-08-17 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Amendment** | 2026-11-10 — rules 36-38 (`heatFrom`, free minutes at the day rate, an app order's evening supplement), for `guest-app.md` rules 78-84 — **Implemented** in pricing-components PR C (hourly-resources 1.8.0) |

> **Reviewed 2026-11-26 (spec reorganization).** Code paths refreshed to the current plugin layout (linen/sas/hourly-resources plugins, .jsx files); no behaviour change found.

---

## 1. Context

Reported 2026-08-17: on a new devis for the Lodge (platform `direct`), switching the **Bain nordique**
on shows the resource card with « Total: 0,00 € », but the **Résumé tarifaire contains no
« Bain nordique » line and the total ignores it**. Reproduced live (browser + API).

The platform is **not** involved: `isDirectChannel()` is consulted only for option free-units
([pricing.js:1301](../../server/src/domains/pricing/utils/pricing.js#L1301), `applyFreeUnitsToLine`); resources never read
it, and `platformGrossPin` is explicitly non-direct only. Four independent defects are in play.

**Defect 1 — an enabled hourly-scheduled resource with no session is silently erased.**
« Bain nordique » is `showsPlanningCard = 1` + `priceType = 'per_hour'`, so it takes the *scheduled*
branch of the engine:

```js
// server/src/domains/pricing/utils/pricing.js:1642-1656
if (hourlyScheduled && !(planningCardAsQuantity && sessions.length === 0)) {
  const priced = priceSessions(sessions, {...}, resourceForFlags.freeMinutes);
  if (priced.validSessions.length === 0) return null;   // ← the line disappears
```

Flipping the fiche Switch only sets `quantity: 1`
([ReservationPage.jsx:1480-1487](../../client/src/pages/ReservationPage.jsx#L1480-L1487)); it seeds no
session. `planningCardAsQuantity` is the **public/WordPress** escape hatch only
([devisModel.js:349](../../server/src/domains/devis/models/devisModel.js#L349)), so on an admin fiche the engine returns
`null`. The summary renders exclusively `quote.resourceLines`
([PricingSummary.jsx:467](../../client/src/components/PricingSummary.jsx#L467)) — no line, no money, no
warning. Measured on `POST /api/reservations/calculate-price` (Lodge, 11→14/09/2026, direct):

| Payload | `resourceLines` | Total |
|---|---|---|
| resource enabled, 0 session | `[]` | 359,79 € |
| resource enabled, 1 session 15:00–16:00 | 1 line, 30 € | 389,79 € |

**Defect 2 — on a blank « Nouveau devis » the Ressources block never renders at all.**
`loadPropertyContext` fills `availableResources` from `propDetails.resources`
([ReservationPage.jsx:280-285](../../client/src/pages/ReservationPage.jsx#L280-L285)), but
`GET /api/properties/:id` **has no `resources` key** — `propertiesModel.getByIdWithDetails` returns
`closureRanges, pricingRules, rateInclusions, documents, optionIds, options, optionGroups, icalSources`
and nothing else. That branch is dead code. The only real setter is `loadResourcesAvailability`
([ReservationPage.jsx:1030-1043](../../client/src/pages/ReservationPage.jsx#L1030-L1043)), which returns
early without both dates and is called from just four places (edit reservation, edit devis, init,
Logement select change) — **no effect re-runs it when the operator types the dates**. Verified in the
browser: `/reservations/new?mode=devis`, dates filled → still zero resources, and no availability
request fired. This contradicts
[devis-extras-parity-and-price-lock.md](../devis/devis-extras-parity-and-price-lock.md) §3 rule 1, marked
`Implemented`.

**Defect 3 — `recomputeDevisQuote` drops sessions.**
[devisQuote.js:36](../../server/src/domains/devis/utils/devisQuote.js#L36) rebuilds `selectedResources` **without**
`sessions`, unlike the PDF path ([devisController.js:119](../../server/src/domains/devis/controllers/devisController.js#L119)).
Any hourly-scheduled resource is erased again on that recompute.

**Defect 4 — the slot-conflict check ignores reservation sessions.**
`countConflicts` ([resourceBookingsModel.js:92-104](../../server/src/plugins/hourly-resources/bookingsModel.js#L92-L104))
queries `resource_bookings` only. Sessions stored on `reservation_resources.sessions` are invisible to
it, so a standalone booking can be created straight on top of a guest session. The planning view papers
over this by merging the two lists **client-side**
([ResourcePlanningPage.jsx:99-120](../../client/src/plugins/hourly-resources/ResourcePlanningPage.jsx#L99-L120)) — a
fat-backend violation, and no protection at write time.

**Product decision behind this spec.** Requiring the operator to schedule the sessions at quote time is
the wrong moment: when the devis is written, nobody knows which evening the guests will want the nordic
bath. So the resource is **sold by the hour** on the quote, and the **hours are placed with the guest
at check-in**, inside the arrival SAS — which is run on a phone, so the picker must be thumb-friendly.

**Thermal reality of the nordic bath (added 2026-08-17).** A nordic bath is not instantly available:
from cold it needs several hours to heat up, and once heated it **stays usable for roughly 8 hours**
after a use. GuestFlow models neither today — it only knows `turnoverMinutes` (the between-uses
reset). The consequence for scheduling is concrete and asymmetric:

- a slot with **no recent use before it** needs the full **montée en chauffe** and is simply not
  offerable that soon after check-in;
- a slot **shortly after another use** needs only the **remise en état** — so *packing bookings
  together is cheaper and faster*, and the operator must be able to see the neighbours to aim for it.

The SAS must therefore offer **only coherent slots**, computed from all of it, rather than a raw grid.

## 2. Goal

An hourly resource can be sold on a devis or a reservation **just by choosing a number of hours** — it
always appears in the summary and in the total. Those hours are then placed **with the guest during the
arrival SAS**, on a mobile-first picker that shows the resource's existing bookings over the stay and
offers **only slots that are genuinely bookable** — open, free, not in the past, and thermally ready.

## 3. Functional rules

### 3.1 Selling the hours (devis and reservation fiche)

1. **Quantity is the default sale unit for an hourly-scheduled resource.** When the operator enables a
   resource with `showsPlanningCard = 1` + `priceType = 'per_hour'` and **no session is scheduled**, the
   engine prices it from its **quantity in hours** over the day-rate grid, and returns a normal
   `resourceLine`. It is never dropped. This generalises the existing `planningCardAsQuantity` behaviour
   from the public flow to every caller; the flag is retired as a *condition* (see rule 3).
3. **`planningCardAsQuantity` becomes a no-op for resources.** The public/WordPress callers
   (`publicQuoteController`, `publicBookingRequestController`, `devisModel.computeQuote`) keep passing
   it harmlessly; the engine no longer branches on it for resources. Its option-side behaviour
   ([pricing.js:1429](../../server/src/domains/pricing/utils/pricing.js#L1429)) is untouched.
4. **The fiche shows an « Heures » field again for these resources.** `ExtrasSection` currently replaces
   it with an empty spacer when `isHourlyScheduled`
   ([ExtrasSection.jsx:327-342](../../client/src/components/reservation/ExtrasSection.jsx#L327-L342)). The
   quantity field comes back, with helper text « Heures vendues — planifiées au check-in ». The session
   editor stays available underneath for the operator who *does* know the slot.
5. **Unscheduled hours are flagged in the summary.** A resource line with hours sold and no session
   renders a « à planifier » chip next to its name in `PricingSummary`. A partially placed line reads
   « 1 h sur 3 planifiées ». Display only — no effect on the total.
6. **The free allowance is unchanged.** `freeMinutes` (per property, e.g. the Gîte's free first hour) is
   deducted once from `billedUnits` on the quantity path exactly as on the session path. A single free
   hour on the Gîte therefore still yields a 0 € line — which is now **visible**, with its existing
   « 1ère heure offerte pour ce logement » hint, instead of absent.
7. **Hours sold ≠ hours billed.** `quantity` is what the guest may use and what the SAS must place;
   `billedUnits` is what is charged after the free allowance. Both are stored on
   `reservation_resources`.

### 3.2 Making the resources reachable (defects 2 and 3)

8. **`GET /api/properties/:id` returns `resources`.** `propertiesModel.getByIdWithDetails` gains a
   `resources` array (the property-applicable catalogue with its resolved per-property `price` and
   `freeMinutes`), so `loadPropertyContext`'s existing branch finally has data and the Ressources block
   renders on a blank « Nouveau devis » / « Nouvelle réservation » — spec parity with
   [devis-extras-parity-and-price-lock.md](../devis/devis-extras-parity-and-price-lock.md) §3 rule 1.
9. **Availability refreshes when the stay range becomes complete.** A `useEffect` on
   `(selectedProp, form.startDate, form.endDate)` re-runs `loadResourcesAvailability` as soon as both
   dates are set, so « déjà réservée » and the remaining quantity are correct without touching the
   Logement select. Until then the catalogue from rule 8 is shown with its nominal quantity.
10. **`recomputeDevisQuote` passes `sessions`** ([devisQuote.js:36](../../server/src/domains/devis/utils/devisQuote.js#L36)),
    aligning it with the PDF path.

### 3.5 Conflict detection (defect 4)
28. **`countConflicts` also counts reservation sessions.** A new model helper unions
    `resource_bookings` and `reservation_resources.sessions` for a `(resourceId, date range)` and counts
    turnover-aware overlaps, so a standalone booking can no longer be created on top of a guest session
    — and vice versa. Both `resourceBookingsModel.createBooking/update` and the SAS commit go through it.
### 3.6 The evening is billed once (fix, 2026-10-05)

Found while mapping phase 3c of the plugins (`specs/plugins/plugins-phase-3c-hourly-resources.md` §1, defects
1–2). Three money defects, all from the same seam between the line and the supplement:

- **The evening was billed twice.** After the SAS placed an evening hour (supplement on the
  complement), the next fiche save re-sent the sessions and the engine re-priced the SOLD line at the
  evening rate — rule 22 says the quoted price is never re-played, and the sessions branch skipped the
  locked snapshot every other sold line goes through.
- **A re-opened SAS doubled the supplement.** The dialog kept the old supplement as a preserved custom
  line and sent it back; the server appended the fresh one.
- **A re-opened SAS deleted the hours already placed.** Rule 26 was never wired: the picker started
  empty and listed only the resources with hours left, so the commit — which replaces the sessions —
  kept only the new blocks. A later fiche save then shrank the sold hours to the hours placed.

30. **A sold line is never re-priced by its sessions.** While a resource line has a locked snapshot,
    its sessions only say when the hours are used: the engine prices it like any sold line — its hours
    through `mergeLineWithLockedSnapshot` — and carries `sessions` and `scheduledHours` for display. An
    unsold line (a new devis, « Utiliser les tarifs actuels ») is still priced from its sessions (rule 2).
    **The supplement subtracts what the line already bills for the evening**: per resource, the
    evening difference of the placed hours minus `max(0, line amount − day rate × billed units)` (an
    offered line counts `unitPrice × billedUnits`). A line sold with its evening already priced owes
    nothing more; a line sold at the day rate owes the full difference, as before.
31. **The hours sold never shrink to the hours placed.** On a sold line, `quantity` is the greater of the
    hours declared and the hours on a slot.
33. **A fiche save keeps the SAS's own lines its own.** A fiche save rewrites the custom lines (DELETE +
    INSERT) and dropped their `sasArrivalOrigin` marker: the old supplement became an ordinary line that
    a re-opened SAS could neither replace nor see, and the fresh supplement doubled it. The marker is
    now carried over by label, one row per stored SAS line, as it already was for the catalogue options
    the SAS sells. This also protects the linen lines.
    _Reading 2026-11-18 (pricing-components rule 79 reading, loop t17 D17-1):_ « by label » now means « on the line that
    takes the SAS line's row »: the writer gives each posted line the stored row `matchStoredCustomLines` chose (its id
    first, then its label case and spacing aside), and the marker, the plugin key and the count ride that row. A line
    the caller appends never takes a removed SAS line's marker; a re-cased SAS line, or one renamed under its id, keeps it.

**The recap shows the supplement the server bills.** `getSas` returns each resource's current
`supplement` and its `supplementLabel`; `GET /api/resources/:id/free-slots` returns the supplement of
the blocks on the picker. The recap lists « + <resource> — supplément soirée » from those amounts
(never offerable) and counts it in the total to collect — it used to show nothing on a first SAS and
the stale preserved line on a re-opened one.

Rule 26 is now wired: `getSas` returns each resource's placed sessions with their own supplement
badge, the dialog starts from them (`seedResourceBlocks`), and the step lists every sold resource, so
a placed block can be removed or moved. The dialog also clears its blocks when it opens on another stay.

**Edge cases:**
- Resource enabled, quantity 0 → no line (unchanged; the Switch always sets ≥ 1).
- Every session invalid after a resource reconfiguration → falls back to quantity pricing (rule 2)
  rather than vanishing. Applies to legacy rows like devis 22213 (`sessions = NULL`, quantity 1).
- Guest arrives at 16:00, bath cold, `heatUpMinutes = 240` → the arrival day offers nothing before
  20:00; days 2+ are unaffected (`notBefore + heatUp` is long past).
- Another client used the bath until 14:00, retention 8 h, turnover 15 min → the 16:00 slot is `free`
  **and** `warm` even though the guest only arrived at 16:00 — the cold path never applies.
- Prior use ends at 22:00 on day 1, retention 8 h, resource opens at 11:00 → the 11:00 slot on day 2 is
  **cold** (13 h gap), the montée en chauffe applies. Cross-midnight look-back must be exercised.
- `heatRetentionMinutes = 0` → every slot takes the cold path, whatever the neighbours.
- `heatUpMinutes = 0` → identical to today (rule 16).
- Stay entirely on `closedDays` / outside `openDays` → all slots `closed`; the step is skippable and
  the hours stay unplaced.
- Remaining hours smaller than `minimumUsageMinutes` (0,5 h left, minimum 1 h) → no block can be built;
  the card explains it and the step is skippable.
- Free-hour property (Gîte): the 0 € line is still placeable — the free hour occupies a real slot.
- A block that straddles `hourlyEveningStart` is billed pro-rata: only the minutes after the switch
  carry the supplement.
- `complementPaid = 1` already → the supplement is still recorded and the recap warns about the delta
  to collect, per §3 edge cases of the SAS spec.

### 3.7 The fiche save checks the other uses too (fix, 2026-10-27 spec review)

34. **« And vice versa », on the fiche as well.** Rule 28 stopped an external booking from being created
    over a guest session, and the SAS commit re-checks capacity, but a **fiche save**
    (`POST /api/reservations`, `PUT /api/reservations/:id`) only compared the stay's own sessions with
    each other (phase-3c rule 30): a session placed on an hour an external booking — or another stay's
    session — already held on a resource that exists once was saved (review F6: bath ×1, external booking
    07/11 19:00–21:00, a stay saved with 20:00–21:00 → 201, the bath booked twice). Each session the save
    brings is now counted against the external bookings (`resource_bookings`, bookings linked to this
    stay excepted) and the sessions of the **other** real reservations (devis hold no slot), with the
    resource's `turnoverMinutes` kept free on both sides, exactly like rule 28's write path. When the
    count reaches the resource's `quantity` the save is refused **409 `RESOURCE_SLOT_TAKEN`** with
    « Créneau déjà occupé le {date longue} à {HH:MM} : la ressource est réservée par ailleurs. » and the
    conflicting `{ resourceId, date, start, end }`. A session the stay **already stored unchanged** is
    not re-judged, so a fiche that carried such an overlap before this fix can still be saved for
    anything else; moving or adding a session is judged.
35. **The most uses at once, not every use of the slot** (adversarial review of the 2026-10-27 fixes,
    amends rule 34). Rule 34 counted every outside use touching a session: with a resource ×2, bookings
    17:00–18:30 and 19:30–21:00 refused a session 18:00–20:00 although one unit stays free throughout.
    `firstSessionConflict` now compares the **peak** of simultaneous uses during the session (a sweep
    over the stay's own overlapping sessions and the outside uses) with the quantity. Each outside use
    still keeps the resource for its `turnoverMinutes` after it, and the session for its own after it,
    so the pairwise rule of rule 34 is unchanged for a resource ×1; two uses one after the other, reset
    included, take one unit, not two.

### 3.8 The guest app books the bath ahead (Adrien, 2026-11-10; `guest-app.md` rules 78-84)
40. **The fiche save sees the plugin's own holds** _(added 2026-11-28, loop round 2 RR2-4)_. Rule 28's conflict check also counts
    the slot a site visitor or a « Mon bain » recipient holds for 15 minutes while paying (`resource_booking_holds`, active:
    not released, not expired). No plugin declares them through `resourceHolds`, so `resourceOtherUsesModel.occupiedOn` reads
    that table itself (guarded: absent without the plugin). A fiche session on a held slot is refused `409 RESOURCE_SLOT_TAKEN`
    on create and update; a stored session overlapping a later hold stays exempt (`storedOf`). Before, the bank paid and the
    outside booking then answered SLOT_TAKEN: the visitor was refunded and the sale lost.
    Test: `fiche-save-sees-plugin-holds.unit.test.js`.

42. **A bath being lit, or lit, is not moved** _(added 2026-11-29, Adrien; reads rules 21-27, 28)_. The SAS's commit (`validate`) and the fiche's save
    refuse to change the day or the start of a stored session once its ignition time has passed or its « Démarrer » is ticked: 409 `SESSION_MOVE_LOCKED`,
    « Le bain est déjà en chauffe : l'heure ne peut plus être changée. ». A block left where it is, a removal and a new block are not moves (but a locked session that disappears while the save brings any new block is a move, even if a free one is removed in the same save: two saves then); a session the
    SAS leaves where it is, or lengthens on the same start, keeps its « préparé » and « Démarrer » ticks. The recap names the refusal (« Le bain est déjà en chauffe… », `RECAP_REFUSALS`; sas 1.11.3). The rule, its pairing of removed and added sessions and its other paths are
    `specs/resources/resource-ignition-task.md` rule 9. Tests: `session-move-lock-sas.unit.test.js`, `session-move-lock-fiche.unit.test.js`.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/pricing.js` | T | Rules 1-3, 6-7: hourly-scheduled resources fall back to quantity pricing when no valid session; `planningCardAsQuantity` no longer gates it. |
| `server/src/domains/devis/utils/` | `server/src/domains/devis/utils/devisQuote.js` | T | Rule 10: pass `sessions` through `selectedResources`. |
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/resourcesModel.js` | T | Rule 11: read/write `heatUpMinutes` + `heatRetentionMinutes` (joins the existing `HOURLY_COLUMNS` guarded-column pattern). |
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/propertiesModel.js` | T | Rule 8: `getByIdWithDetails` returns `resources` (applicable catalogue + resolved `price` / `freeMinutes`). |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | Rule 24: `commitArrivalSas` persists the placed blocks into `reservation_resources.sessions` and folds the evening supplement into the arrival complement. |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/bookingLinesModel.js` | T | Rule 7: keep `quantity` (hours sold) alongside `billedUnits` on the scheduled path — today the scheduled branch overwrites `quantity` with the session count. |
| `server/src/domains/catalogue/controllers/` | `server/src/plugins/sas/controller.js` | T | Rules 17-19, 23, 27: assemble the new page payload (per-resource remaining hours + per-day classified slots + occupancy strip); accept, re-validate and commit the placed blocks. |
| `server/src/domains/catalogue/controllers/` | `server/src/domains/catalogue/controllers/resourcesController.js` | T | Rule 25: availability endpoint for the picker's live refresh. |
| `server/src/domains/catalogue/routes/` | `server/src/domains/catalogue/routes/resources.js` | T | `GET /api/resources/:id/free-slots`. |
| `server/src/database.js` | `server/src/database.js` | T | Rule 11: idempotent `ADD COLUMN` for `resources.heatUpMinutes` + `resources.heatRetentionMinutes` (both `INTEGER NOT NULL DEFAULT 0`). |
| `server/src/domains/catalogue/utils/` | `server/src/domains/catalogue/utils/resourceSessionConflicts.js` | T | (2026-10-27) Rule 34: `firstSessionConflict` also counts what `occupiedOn(resourceId, date)` returns, turnover-aware, skipping the sessions already stored unchanged; `conflictError` answers `RESOURCE_SLOT_TAKEN` for those. Rule 35: the peak of simultaneous uses (`peakConcurrency`), never their count. |
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/resourceOtherUsesModel.js` | C | (2026-10-27) Rule 34, core side: external bookings + other stays' sessions of a resource on a date, `turnoverOf`, the stay's stored sessions. Guarded: `resource_bookings` and `turnoverMinutes` exist only once the plugin is installed. |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | (2026-10-27) Rule 34: `refuseSessionConflict(res, resources, reservationId)` on create and update. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/components/` | `client/src/plugins/sas/ReservationSasDialog.jsx` | T | Registers the new step + its icon; carries the placed blocks into the commit payload. |
| `client/src/components/` | `client/src/components/SlotPickerGrid.jsx` | C | Generic, reusable: renders a day's server-classified slots as large tappable chips with their state, warmth and supplement badges. |
| `client/src/components/` | `client/src/components/reservation/ExtrasSection.jsx` | T | Rules 4-5: restore the « Heures » field for hourly-scheduled resources; keep the session editor below. |
| `client/src/components/` | `client/src/components/PricingSummary.jsx` | T | Rule 5: « à planifier » / « 1 h sur 3 planifiées » chip on a resource line. |
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | Rule 9: effect re-running `loadResourcesAvailability` when both dates are set. |
| `client/src/pages/` | `client/src/pages/ResourcesPage.jsx` | T | Rule 11: « Montée en chauffe (min) » + « Reste chaude (min) » fields for `per_hour` resources, wired through `resourceToPayload`. |
| `client/src/services/reservationsApi.js` | `client/src/services/reservationsApi.js` | T | `getResourceFreeSlots`; `commitArrivalSas` carries `resourceBlocks`. |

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
