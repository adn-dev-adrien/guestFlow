# Laundry quantities edited on the planning card

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/planning-laundry-inline-quantities` |
| **Created** | 2026-12-03 |
| **Author** | Adrien |
| **Mock-up** | [2026-12-03-laundry-inline-quantities.html](../../docs/specs/2026-12-03-laundry-inline-quantities.html) |
| **Amends** | [manual-laundry-additions.md](manual-laundry-additions.md), [laundry-manual-removals.md](laundry-manual-removals.md) |

---

## 1. Context

The « + » of a laundry card opens a dialog of signed differences. The operator counts bags, not
differences: to bring 5 sheets when the card says 3 he types +2, in a window that shows neither figure.

## 2. Goal

On the Planning, the operator reads the quantity of each item going to the laundry and changes that
figure itself, in place, with « − » and « + ».

## 3. Functional rules

1. **« À apporter » lists its items**, one line per linen type (label, quantity), no longer one sentence.
   « À récupérer », « Encore à la blanchisserie » and « Disponible après ce dépôt » stay computed and read-only.
2. **The « + » becomes a pencil** (« Modifier les quantités »). It switches the card to editing, where each
   line reads `− n +`; it then shows a check (« Terminer »). No dialog.
3. **Reading shows the non-zero types; editing shows all eight**, so a missing type can be added. Bath mats
   and bathrobes at stock 0 are left out, as they are untracked.
4. **The figure edited is the total**, an integer from 0 to 999, typed or stepped. The server derives and
   stores the difference in the existing signed manual line.
5. **Saved on its own** after a short pause; the figure moves at once. A failed save restores the server's
   figure and says so. Only the touched types are sent, so two operators on different types do not collide.
   A pending change is sent when the card is left.
6. **A changed line says the computed quantity** (« prévu : 3 ») and offers « Revenir au calcul ».
7. **A stay booked later still counts**: the difference is kept, 3 set to 5 becomes 7 when 2 more are
   booked.
8. **Less than computed keeps its meaning**: washed outside the laundry, back in the clean stock the same
   day. More: clean linen taken to be washed. Both captions stay.
9. **A card with a manual line stays drawn**, even when both blocks are at 0: otherwise it would vanish
   under the finger at the last « − », with no way back. A line brought back to its computed quantity leaves nothing to undo: a card empty by
   computation is then hidden, as any empty one.
10. A skipped trip is not editable (nothing leaves). Extra trips are. Roles and date window are unchanged.

**Edge cases:** when lines of earlier skipped trips already push the raw sum under 0, a target of 0 stores
no difference; a target above 0 compensates, so the card shows exactly the figure entered.

## 4. Architecture

### 4.1 Server side (`server/src/plugins/linen/`)

| File | C/T | Responsibility |
|---|---|---|
| `server/src/plugins/linen/dropOffController.js` | C | Validates the targets, derives the differences, writes the manual line. |
| `server/src/plugins/linen/manualAdditionsModel.js` | T | Merges a partial set of types in one transaction. |
| `server/src/plugins/linen/laundryTripLedger.js` | T | Raw (unfloored) window sum, shared by the card and the derivation. |
| `server/src/plugins/linen/planningController.js` | T | `dropOffComputed` and `editableTypes` on each card; a non-zero manual line keeps the card (rule 9). |
| `server/src/plugins/linen/routes.js`, `server/src/plugins/linen/index.js`, role allowlist | T | Wire the endpoint; same roles as the former PUT (admin and reception). |
| `server/src/plugins/linen/manualAdditionsController.js` | T | PUT removed, replaced by the endpoint below. |
| `server/src/plugins/linen/manifest.json`, `server/src/plugins/sdk/version.js` | T | Plugin 1.3.0 (`sdk ^2.54.0`) + French changelog; SDK 2.54.0 (plugins-phase-1-sdk rule 63). |

### 4.2 Client side (`client/src/plugins/linen/`)

| File | C/T | Responsibility |
|---|---|---|
| `client/src/plugins/linen/DropOffLines.jsx` | C | The lines, reading and editing; linen-specific labels, shared `QuantityField` from the plugin SDK. |
| `client/src/plugins/linen/LaundryDayCard.jsx` | T | Uses it; pencil / check button. |
| `client/src/plugins/linen/PlanningLaundryCard.jsx` | T | Grouped save, rollback, reload. |
| ~~`client/src/plugins/linen/LaundryManualAdditionsDialog.jsx`~~ | Removed | With its tests. |
| `client/src/services/pluginsApi.js` | T | `setLaundryDropOff` added. `setLaundryManualAddition` stays for the published linen 1.2.6 package, which brings its own PUT route.
| `client/src/components/QuantityField.jsx`, `client/src/hooks/usePlanningTimeline.js` | T | `commitUntouched={false}` (opt-in): an untouched draft commits nothing; the arrows keep their step; an older contribution reload is dropped. |

### 4.3 API contract

- `PUT /api/laundry/drop-off/:date` — `{ counts: { doubleBeds: 5, largeTowels: null } }`: the totals to
  bring; `null` = back to the computed quantity; absent = untouched. 400 on an invalid date, type or count;
  409 when the date is not a trip or is skipped. Returns `{ dropOff, dropOffComputed, manualAddition }`.
  Counts are plain integers 0..999 or `null`, types are the eight block keys (bathrobes included), `counts` is a non-empty plain object
  (400 `INVALID_COUNTS`); the date window is the manual-additions one (400 `INVALID_DATE` / `DATE_OUTSIDE_WINDOW`; a date
  with a stored line is edited whatever its day); 409 `NOT_A_LAUNDRY_TRIP` / `LAUNDRY_TRIP_SKIPPED`. Per type the stored
  line is `target − raw`, `raw` being the UNFLOORED window sum of the reservations and of the manual lines of the OTHER
  dates in `(prevTrip, date]`; target 0 stores `−max(0, raw)`, `null` stores 0, a target equal to the figure shown leaves
  the type untouched. The touched types are merged in one transaction; an all-zero line deletes the row.
- `GET /api/planning/laundry/days` — each card gains `dropOffComputed` (`max(0, raw)`, `null` on a skipped trip) and
  `editableTypes` (the eight types, `bathMats` and `bathrobes` only when tracked: stock above 0), ready to render.

## 5. Data model

No migration: the line stays in `laundry_trip_manual_additions`.

## 6. UI / UX

See the mock-up. Desktop: while editing, « À apporter » takes the full width, Draps and Serviettes in two
columns. Phone: one column, 44 px buttons, no horizontal scroll. The pencil is admin and reception, as today's « + ».

## 7. Test plan

### Server unit tests
- [x] Derivation: more, less, 0, `null`, partial, earlier skipped line, later booking; refusals; merge. `laundry-drop-off.unit.test.js` (11).
- [x] Planning: `dropOffComputed`, `editableTypes`; the card stays drawn with a manual line and both sides at 0. `planning-laundry-drop-off-computed.unit.test.js` (5).

### Client tests
- [x] Lines in both modes, grouped save, rollback, revert, skipped trip. `DropOffLines.test.jsx` (7), `PlanningLaundryCard.inline-quantities.test.jsx` (14); `LaundryDayCard.*` follow the lines.

### E2E and manual UI verification
- [x] Change a quantity on the Planning, reload, figure kept; next trip's « À récupérer » follows. `e2e/specs/linen/laundry-inline-quantities.spec.js` (desktop + 390 px); two-column editing measured at 900 and 1280 px, one column at 390.

## 8. Out of scope

Editing « À récupérer », stock corrections, per-property quantities.

## 9. Open questions

Resolved 2026-12-03, from the mock-up:
- **Steppers** → shown by the pencil, closed by the check (rejected: always visible).
- **Types at 0** → shown while editing only (rejected: always).
- **Stay booked after a change** → adds to the figure (rejected: the typed figure stays).
- **Lowered quantity** → washed outside the laundry, clean the same day (rejected: deferred to the next trip).

## 10. Implementation notes

- **Editing state** lives in `PlanningLaundryCard`: figures typed show at once (`shown`), pending types merge, one request at
  a time, ~500 ms pause, flush on « Terminer » and on unmount, failure restores the figures of that request, calls `showError` and reloads; the save's answer is shown until the
  reloaded card lands. A pending change is also sent when the page is hidden; a skip waits for it and stops if it is refused.
- **« Terminer » and the extra-trip pencil**: the quantities pencil is `Edit` / `Check`; the extra trip's « Modifier le voyage
  exceptionnel » takes the `EditCalendar` icon so both stay unambiguous.
- **Field bounds** come from `QuantityField` (clamps to 0..999; an unreadable or decimal entry returns to the last figure); the server
  refuses anything else.
- **Wording**: « Modifier les quantités », « Terminer », « prévu : N », « Revenir au calcul », « Enregistrement… » / « Enregistré ».
- **Test hook**: the card carries `data-testid="laundry-card-<date>"`.
