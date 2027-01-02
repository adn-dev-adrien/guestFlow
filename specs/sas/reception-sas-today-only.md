# Reception role — only the day's SAS is editable

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-sas`: rules 3-5, 7, 8, 10, 11, 13-15 |
| **Branch** | `feature/reception-sas-lock-after-commit` |
| **Created** | 2026-08-04 |
| **Author** | Adrien |
| **Related PR** | [#374](https://github.com/adn-dev-adrien/guestFlow/pull/374) |
| **Extends** | [reception-role-checkin-only.md](reception-role-checkin-only.md), [reopen-completed-sas.md](https://github.com/adn-dev-adrien/guestflow-plugin-sas/blob/main/specs/sas/reopen-completed-sas.md), [arrival-departure-sas.md](arrival-departure-sas.md) |

---

## 1. Context

[reopen-completed-sas.md](https://github.com/adn-dev-adrien/guestflow-plugin-sas/blob/main/specs/sas/reopen-completed-sas.md) deliberately **unlocked** the completed SAS: once
`arrivalSasDoneAt` (resp. `departureSasDoneAt`) is set, the green ✓ on the planning card stays
clickable, the wizard reopens pre-filled, and re-validating **replaces** the previous outcome
(complement lines, caution flags, breakfast counts, handover note, extinguisher seal, end-of-stay
complement).

That re-edit power was designed for **Adrien (admin)**. Since
[reception-role-checkin-only.md](reception-role-checkin-only.md) shipped, the **« Accueil »** role
runs the same wizard from the same Planning cards — and the Planning shows a **whole week**, the
reduced Dashboard a **navigable date**. So a reception user could:

- reopen a check-in committed last month and silently overwrite the caution marker, the complement
  lines or the handover note;
- run the SAS of a **future** arrival (collecting a caution days early, on a stay that may still be
  cancelled or modified);
- run the SAS of a **past** arrival nobody handled at the time.

Server-side nothing stopped it: `enforceRoleAccess` allowlists
`POST /reservations/:id/sas/arrival|departure` unconditionally (a path allowlist cannot express a
state rule), and the commit handlers accepted whatever they received.

Adrien wants the reception account confined to **the work of the day**: run the check-in / check-out
that is happening today and has not been done yet — nothing else. Everything outside that window
stays an admin action.

## 2. Goal

A **reception-only** user can commit an arrival (resp. departure) SAS **only** when the reservation
arrives (resp. departs) **today** and the SAS has **never been committed**. A past, future or
already-committed SAS is inert in the UI and refused by the server. The same day-window governs the
operational status toggles. Admins are unaffected — they keep the full re-edit of
[reopen-completed-sas.md](https://github.com/adn-dev-adrien/guestflow-plugin-sas/blob/main/specs/sas/reopen-completed-sas.md).

## 3. Functional rules

### 3.1 The edit window
1. **Definition.** The SAS of a reservation dated `D` (the `startDate` for an arrival, the `endDate`
   for a departure) is editable by reception from **`D` 00:00** until **`D+1` 04:00**, server local
   time. Outside that window it is locked.
2. **Why the 04:00 tail** (decision 2026-08-04): a check-in at 23:00 is regularly validated after
   midnight, and early check-outs start before dawn. The tail keeps a late-night SAS workable
   without ever opening the *following* day's arrivals. It is a single constant
   (`SAS_WINDOW_END_HOUR = 4`) so the rule can be retuned in one place.
### 3.2 Server enforcement (authoritative)
6. **Status-toggle guard.** `PATCH /reservations/:id/payment` from a reception-only requester is
   refused with **403 `{ error: 'STATUS_LOCKED', reason }`** when it carries `checkInReady` /
   `checkInDone` and the **arrival date** is outside the window, or `checkOutDone` and the
   **departure date** is outside the window (decision 2026-08-04 — the toggles follow the same day
   rule as the SAS). The existing financial-field allowlist
   ([reception-role-checkin-only.md](reception-role-checkin-only.md) §3.5 rule 10) still runs first.
   **`done` is NOT a lock reason here:** a committed SAS leaves its status toggles editable for the
   rest of the window (fixing a mis-tick is not a re-edit of the SAS).
9. **The client never computes the window (fat backend).** The lock is resolved server-side and
   shipped in the payloads:
   - the **reception reservation view** (`GET /reservations`, `GET /reservations/:id`) gains
     `arrivalSasLock`, `departureSasLock` (reason or `null`), `checkInStatusEditable` and
     `checkOutStatusEditable` (booleans, rule 6);
   - `GET /reservations/:id/sas` gains `receptionLock: { arrival, departure }` (reasons), `null` for
     a non-reception requester.

   Admin / accountant payloads are untouched — the fields are simply absent, which every consumer
   reads as "no lock".

### 3.3 Client behaviour (reception-only)
12. **Status checkboxes.** « Prêt » / « Arrivé » (arrival window) and « Parti » (departure window)
    are **disabled** outside their window, tooltip « Statut modifiable uniquement le jour de
    l'arrivée » (resp. « … du départ »). Inside the window they behave exactly as today, committed
    SAS or not (rule 6).
### 3.4 Out of the lock (explicitly unchanged)
16. The Planning housekeeping cards (laundry, breakfast, linen inventory, option / resource « fait »
    toggles) are untouched — they are not per-reservation SAS work.
17. The reception Dashboard keeps its date navigator: browsing another day is allowed, only *acting*
    on it is not.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/sasEditWindow.js` | C | Pure window arithmetic: `SAS_WINDOW_END_HOUR`, `isWithinSasWindow(dateIso, now)` and `sasLockReason({ dateIso, doneAt, now })` → `null \| 'done' \| 'future' \| 'past'` (rules 1–3). Unit-tested. |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/receptionView.js` | T | `toReceptionReservationView(reservation, now)` also emits `arrivalSasLock`, `departureSasLock`, `checkInStatusEditable`, `checkOutStatusEditable` (rule 9). |
| `server/src/domains/settings/constants/` | `server/src/domains/settings/constants/roles.js` | T | Shared pure predicate `isReceptionOnly(user)` — was duplicated inline in `reservationsController`, `PlanningPage` and `Dashboard`. |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | `list` / `getById` keep calling the reception serializer (which defaults `now` to the server clock). `updatePayment`: 403 `STATUS_LOCKED` + reason on an out-of-window status write (rule 6). Uses the shared `isReceptionOnly`. |
| `server/src/middleware/` | `server/src/middleware/enforceRoleAccess.js` | T | No allowlist change — doc comment pointing at the controller guards (a state/date rule cannot live in a path allowlist). |
| `server/src/domains/reservations/models/` | — | — | (none) — `startDate` / `endDate` / the two `…SasDoneAt` markers already ship with every read. |
| `server/src/database.js` | — | — | (none) — no schema change. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/constants/` | `client/src/constants/receptionSasLock.js` | C | The French copy for each `(mode, reason)` pair: `sasLockTooltip()`, `sasLockTitle()`, `sasLockMessage()`, `statusLockTooltip()`. One source for the cards + the dialog (rules 10–14). |
| `client/src/constants/` | `client/src/constants/roles.js` | T | Mirror of the server `isReceptionOnly(user)`; replaces the two inline copies. |
| `client/src/components/` | `client/src/components/ReservationCard.jsx` | T | Reads `reservation.arrivalSasLock` → disabled ✓ + tooltip; `checkInStatusEditable === false` → disabled « Prêt » checkbox. |
| `client/src/components/` | `client/src/components/DepartureMiniRow.jsx` | T | Same with `departureSasLock` / `checkOutStatusEditable` (« Parti »). |
| `client/src/pages/` | `client/src/pages/PlanningPage.jsx` | T | Uses the shared role helper; no lock prop to pass any more (the payload carries it). |
| `client/src/pages/` | `client/src/pages/Dashboard.jsx` | T | Uses the shared role helper; disables the three status checkboxes per the payload flags. |
| `services/` / `client/src/services/reservationsApi.js` | — | — | (none) — no new endpoint, no new parameter. |

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `Tooltip`, `IconButton`, `Checkbox` (MUI), `useToast` | Nothing new needed for a disabled control. |
| **Created (new generic)** | — | The locked panel is a handful of lines inside `ReservationSasDialog`; the copy lives in `client/src/constants/receptionSasLock.js`, not in a component. |
| **Specific (kept feature-local)** | locked state inside `ReservationSasDialog` | Tied to the wizard's own state machine. |

### 4.3 API contract

| Method | Endpoint | Request body | Response | Notes |
|---|---|---|---|---|
| GET | `/api/reservations` | — | + `arrivalSasLock`, `departureSasLock`, `checkInStatusEditable`, `checkOutStatusEditable` | Reception view only; absent for admin / accountant. |
| GET | `/api/reservations/:id` | — | idem | idem. |
| GET | `/api/reservations/:id/sas` | — | + `receptionLock: { arrival, departure }` | `null` for a non-reception requester. Allowed even when locked. |
| POST | `/api/reservations/:id/sas/arrival` | unchanged | `200 { ok, complementAmount }` / **`403 { error: 'SAS_LOCKED', reason }`** | `reason ∈ done \| past \| future`. Reception-only. |
| POST | `/api/reservations/:id/sas/departure` | unchanged | `200 { ok }` / **`403 { error: 'SAS_LOCKED', reason }`** | idem. |
| PATCH | `/api/reservations/:id/payment` | unchanged | `200` / **`403 { error: 'STATUS_LOCKED', reason }`** | Reception-only, out-of-window status write. `reason ∈ past \| future`. |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

### E2E (Playwright)

New infrastructure, reusable by any future reception spec: `server/scripts/seed-e2e.js` also seeds an
**« Accueil »** account, `e2e/global-setup.js` captures a second storage state
(`e2e/.auth/reception.json`), and `e2e/fixtures/authState.js` exposes both paths so a spec opts in
with `test.use({ storageState: RECEPTION_STORAGE_STATE })`. The API seed helpers keep using the admin
session — reception may not create anything.

## 8. Out of scope

See the other half.

## 8bis. The outside visit's mini SAS (amended 2026-12-01)

`resources/outside-booking-fiche-page.md` rules 15-18, 20: the lock of this spec now also covers the mini SAS of an outside visit (a booking of an hourly resource with no stay). The same
`sasEditWindow.sasLockReason` decides — `D 00:00 → D+1 04:00` Europe/Paris, `D` the session's day, `done` winning over the date reasons — and the reception's booking payloads carry
`arrivalSasDone` and `arrivalSasLock` (absent from an administrator's, as for a stay). A reception commit outside the window, or on a visit already arrived, is `403 SAS_LOCKED` with the reason; the
administrator is never locked. The planning card's icon and the Accueil row share the tooltips of `constants/receptionSasLock.js`, worded for a session.

## 9. Open questions

See the other half.
