# Laundry quantities edited on the planning card

| Field | Value |
|---|---|
| **Status** | Approved |
| **Branch** | `feature/planning-laundry-inline-quantities` |
| **Created** | 2026-12-03 |
| **Author** | Adrien |
| **Mock-up** | [2026-12-03-laundry-inline-quantities.html](../../docs/specs/2026-12-03-laundry-inline-quantities.html) |
| **Amends** | [manual-laundry-additions.md](manual-laundry-additions.md), [laundry-manual-removals.md](laundry-manual-removals.md) |

---

## 1. Context

The « + » of a laundry card opens a dialog of seven signed differences. The operator counts bags, not
differences: to bring 5 sheets when the card says 3 he types +2, in a window that shows neither figure.

## 2. Goal

On the Planning, the operator reads the quantity of each item going to the laundry and changes that
figure itself, in place, with « − » and « + ».

## 3. Functional rules

1. **« À apporter » lists its items**, one line per linen type (label, quantity), no longer one sentence.
   « À récupérer », « Encore à la blanchisserie » and « Disponible après ce dépôt » stay computed and read-only.
2. **The « + » becomes a pencil** (« Modifier les quantités »). It switches the card to editing, where each
   line reads `− n +`; it then shows a check (« Terminer »). No dialog.
3. **Reading shows the non-zero types; editing shows all seven**, so a missing type can be added. Bath mats
   at stock 0 are left out, as they are untracked.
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
   under the finger at the last « − », with no way back.
10. A skipped trip is not editable (nothing leaves). Extra trips are. Roles and date window are unchanged.

**Edge cases:** when lines of earlier skipped trips already push the raw sum under 0, a target of 0 stores
no difference; a target above 0 compensates, so the card shows exactly the figure entered.

## 4. Architecture

### 4.1 Server side (`server/src/plugins/linen/`)

| File | C/T | Responsibility |
|---|---|---|
| `dropOffController.js` | C | Validates the targets, derives the differences, writes the manual line. |
| `manualAdditionsModel.js` | T | Merges a partial set of types in one transaction. |
| `laundryTripLedger.js` | T | Raw (unfloored) window sum, shared by the card and the derivation. |
| `planningController.js` | T | `dropOffComputed` on each card; a non-zero manual line keeps the card (rule 9). |
| `routes.js`, `index.js`, role allowlist | T | Wire the endpoint; same roles as the former PUT. |
| `manualAdditionsController.js` | T | PUT removed, replaced by the endpoint below. |
| `manifest.json` | T | 1.3.0 + French changelog. |

### 4.2 Client side (`client/src/plugins/linen/`)

| File | C/T | Responsibility |
|---|---|---|
| `DropOffLines.jsx` | C | The lines, reading and editing; linen-specific labels, shared `QuantityField` from the plugin SDK. |
| `LaundryDayCard.jsx` | T | Uses it; pencil / check button. |
| `PlanningLaundryCard.jsx` | T | Grouped save, rollback, reload. |
| `LaundryManualAdditionsDialog.jsx` | Removed | With its tests. |
| `client/src/api.js` | T | `setLaundryDropOff` replaces `setLaundryManualAddition`. |

### 4.3 API contract

- `PUT /api/laundry/drop-off/:date` — `{ counts: { doubleBeds: 5, largeTowels: null } }`: the totals to
  bring; `null` = back to the computed quantity; absent = untouched. 400 on an invalid date, type or count;
  409 when the date is not a trip or is skipped. Returns `{ dropOff, dropOffComputed, manualAddition }`.
- `GET /api/planning/laundry/days` — each card gains `dropOffComputed` (the drop-off without its own line).

## 5. Data model

No migration: the line stays in `laundry_trip_manual_additions`.

## 6. UI / UX

See the mock-up. Desktop: while editing, « À apporter » takes the full width, Draps and Serviettes in two
columns. Phone: one column, 44 px buttons, no horizontal scroll. The pencil is admin and reception, as today's « + ».

## 7. Test plan

### Server unit tests
- [ ] Derivation: more, less, 0, `null`, partial, earlier skipped line, later booking; refusals; merge.
- [ ] Planning: `dropOffComputed`; the card stays drawn with a manual line and both sides at 0.

### Client tests
- [ ] Lines in both modes, grouped save, rollback, revert, skipped trip.

### E2E and manual UI verification
- [ ] Change a quantity on the Planning, reload, figure kept; next trip's « À récupérer » follows. 390 / 900 / 1280 px.

## 8. Out of scope

Editing « À récupérer », stock corrections, per-property quantities.

## 9. Open questions

Resolved 2026-12-03, from the mock-up:
- **Steppers** → shown by the pencil, closed by the check (rejected: always visible).
- **Types at 0** → shown while editing only (rejected: always).
- **Stay booked after a change** → adds to the figure (rejected: the typed figure stays).
- **Lowered quantity** → washed outside the laundry, clean the same day (rejected: deferred to the next trip).
