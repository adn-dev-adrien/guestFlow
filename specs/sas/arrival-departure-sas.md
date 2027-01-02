# Arrival & departure SAS (guided check-in / check-out wizard)

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-sas`: rules 1-5, 5bis, 6-10, 10bis, 10ter, 10quater, 11-14, 14bis, 14ter, 15-17, 30, 19bis, 20, 21, 21bis, 22, 24-28, 31-36 |
| **Branch** | `feature/arrival-departure-sas` _(user-managed)_ |
| **Created** | 2026-06-12 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

> **Reviewed 2026-11-26 (spec reorganization).** The SAS is now the `sas` plugin: routes and read side in `server/src/plugins/sas/` (`controller.js`, `arrivalRecap.js`, `departureRecap.js`, `sasAudit.js`), dialog in `client/src/plugins/sas/`; the commit stays in core (`reservationsModel.commitArrivalSas` / `commitDepartureSas`). Paths in §4 below are the original map.

## 1. Context

On the Planning, each arrival shows a `ReservationCard` and each departure a `DepartureMiniRow`. Today a
click navigates to the full reservation page. At check-in / check-out the operator has a mental checklist
(collect the caution, review options, check the bed linen, handle cleaning, collect the complement, return
the caution…). Nothing guides them through it, and the money to collect on arrival / departure is easy to
forget.

The operator wants a **SAS** ("airlock"): clicking a planning card opens a **sequence of single-purpose
popup pages**, each covering one thing to handle, with a **Quitter** button on every page to abort back to
the planning. Decisions are accumulated and **committed once at the final summary**.

## 2. Goal

From the Planning, the operator runs a guided **arrival SAS** (and a **departure SAS**) that walks through
every relevant step for that reservation, computes what's still to collect, and — on a single final
confirmation — records the caution status and the complement(s) on the reservation.

## 3. Functional rules

### 3.3 Complements
18. **End-of-stay complement** is a **separate, dedicated amount** (decision 2026-06-12), stored on the
    reservation (`endOfStayComplementAmount` + paid flag + detail). It does **not** touch the arrival
    `complementAmount`. The departure SAS sets it = **cleaning price** (ménage « Pas OK ») **+** the
    **missing linen/towels** selected at rule 14.ter. The **arrival** SAS can also add a line here — the
    **bath-linen deferred to check-out** (rule 10.bis, `source='arrivalBathLinen'`, specs/linen/sas-bath-linen-upsell.md).
    Such arrival-added lines are **displayed + counted + preserved** by the departure recap/commit (they are
    not silently dropped when the departure SAS rebuilds the detail).
18.bis **Deferred arrival complement (2026-08-03).** Choosing **« En fin de séjour »** on the arrival
    recap records `complementDeferredToCheckout = 1`. The two amounts stay separate in the DB, but every
    operator view then presents **one single « Complément de fin de séjour »** = arrival complement +
    end-of-stay complement, with one detail list, one total and one « payé » action (which settles both).
    See [defer-arrival-complement-to-checkout.md](defer-arrival-complement-to-checkout.md) §3.2.
19. Both complements round to 2 decimals and never go negative.
### 3.7 A SAS commit feeds the reservation history (2026-08-03)
29. **A linen element keeps its count** (fixed at the 2026-10-27 spec review). The arrival SAS writes
    a missing linen element as a custom line; the row stored the total only (« Taie d'oreiller »
    × 2 at 3,30 € = one 6,60 € row), so the planning card and every reader showed « ×1 ».
    `reservation_custom_options.quantity` (default 1) now keeps the count: the reservation payload
    gives such a line `quantity` / `billedUnits` = the count and `unitPrice` = amount ÷ count; a
    fiche save carries the count over with the SAS marker; a reopened SAS seeds its counters from it
    instead of dividing the amount by a price that may have changed. Existing SAS rows are backfilled
    once (`sas_custom_line_quantity_v1`) when their amount is an exact multiple of the priced item of
    the same label. Pinned by `tests/sas-custom-line-quantity.unit.test.js`.
## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/src/database.js` | `server/src/database.js` | T | Migrations: `linen_priced_items` table; `reservations.endOfStayComplementAmount` / `endOfStayComplementPaid` / `endOfStayComplementPaidDate` / `endOfStayComplementDetail` (idempotent ADD COLUMN). |
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/linenItemsModel.js` | C | CRUD for `linen_priced_items` (list / replace-all). |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/bookingLinesModel.js` | T | _(2026-10-27, rule 29)_ a fiche save carries a SAS line's count over with its marker. |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | Reuse `getByIdWithDetails`; add `commitArrivalSas` / `commitDepartureSas` (caution flags, insert custom options inComplement + re-price for arrival; set end-of-stay complement for departure). |
| `server/src/domains/catalogue/utils/` | `server/src/domains/catalogue/utils/bedLinenAdequacy.js` | REUSE | Same `bedLinenAlert` already used by the planning card. |
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/pricing.js` | REUSE | Re-price on arrival commit so `complementAmount` reflects the added inComplement items. |
| `server/src/domains/settings/controllers/` | `server/src/domains/settings/controllers/settingsController.js` + `server/src/domains/settings/models/settingsModel.js` | T | Add `portalCode` to the settings columns; wire the linen-items CRUD (dedicated route) for the Blanchisserie page. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `client/src/components/` | ~~`components/sas/*Page.js`~~ | C | One small component per page: `SasIntroPage`, `SasCautionPage`, `SasOptionsPage`, `SasLinenPage`, `SasLinenItemsPage`, `SasCleaningPage`, `SasRecapPage` (+ departure `SasDepartureCleaningPage`, `SasCautionReturnPage`, `SasDepartureRecapPage`). Kept feature-local under `client/src/components/sas/`. |
| `client/src/pages/` | `client/src/pages/PlanningPage.jsx` | T | Card/row click opens the SAS dialog (arrival vs departure) instead of navigating; refresh the planning row after commit. |
| `client/src/components/` | `client/src/components/ReservationCard.jsx`, `client/src/components/DepartureMiniRow.jsx` | T | `onOpen` now opens the SAS (handler swap in the parent). |
| `client/src/pages/` | `client/src/plugins/linen/LinenStockPage.jsx` | T | Renamed « Blanchisserie »; add the two priced-items editors (bed elements + towels), add/remove/reorder. |
| `client/src/pages/` | ~~`client/src/pages/SettingsPage.jsx`~~ | T | Add a **Code portail** field (general settings). |
| `client/src/App.jsx` | `client/src/App.jsx` | T | Menu label « Stock blanchisserie » → « Blanchisserie ». |
| `client/src/services/reservationsApi.js`, `client/src/services/settingsApi.js` | `client/src/services/reservationsApi.js`, `client/src/services/settingsApi.js` | T | `getReservationSas`, `commitArrivalSas`, `commitDepartureSas`, `getLinenItems`, `updateLinenItems`. |

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `FormDialog` patterns, MUI `Dialog`/`Stepper`/`Chip`, `ConfirmDialog` | Reused. |
| **Created (new generic-ish)** | `ReservationSasDialog` + per-page components under `client/src/components/sas/` | Feature-local; the dialog shell could later be generalised but is kept specific for now. |

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| GET | `/api/reservations/:id/sas?mode=arrival\|departure` | — | `{ mode, reservation:{…}, pages:[…], portalCode, caution:{amount,received,returned}, options:[…], bedLinenAlert, cleaning:{included, price}, existingComplement, endOfStayComplement, linenItems:[{id,label,price,category}] }` | Server decides which pages apply + supplies their data. |
| POST | `/api/reservations/:id/sas/arrival` | `{ cautionReceived:bool, complementItems:[{label, amount}] }` | `{ ok, complementAmount }` | Single commit: caution + custom options inComplement + re-price. |
| POST | `/api/reservations/:id/sas/departure` | `{ cautionReturned:bool, endOfStayComplementAmount, endOfStayComplementDetail }` | `{ ok }` | Single commit: caution-return + end-of-stay complement. |
| GET | `/api/settings/linen-items` | — | `[{ id, label, price, category, sortOrder }]` | Priced items (bed + towel). |
| PUT | `/api/settings/linen-items` | `[{ label, price, category }]` | `[…]` | Replace-all (both categories). |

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

## Amendment 2026-11-12 (manual trial of 4.0.0) — a focused note field clears what is above it

The note field of the check-in recap sits one step lower under the divider (`mt: 1`): its shrunk label overhangs the
field's top by half a line, and a focused field draws its label and outline on top of the line or title just above it.

> _Amended 2026-12-04 (arrival SAS rework):_ The caution page answers « Caution perçue », « En attente » (replaces « Reporter au départ »: same data, `cautionReceived = 0` and `cautionWaived = 0`, the guest brings it during the stay) and « Non » (rules 3-5 of `specs/sas/arrival-sas-rework.md`). The Mon séjour step has a new title, a purpose line, no validity line and no keypad fallback (rules 1-2). The breakfast and catering sale steps leave the property arrival SAS (rule 21).
