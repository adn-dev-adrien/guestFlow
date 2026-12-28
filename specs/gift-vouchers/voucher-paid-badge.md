# « Bon cadeau » badge on the fiche and the new-bookings card

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/voucher-paid-badge` |
| **Created** | 2026-12-27 |
| **Author** | Adrien |
| **Related PR** | — |

---

## 1. Context

A stay or a nordic bath session can be paid, in whole or in part, with a gift voucher (`specs/gift-vouchers/gift-vouchers.md`
rules 36-40). Today the operator learns it only in some places:

- **Bath session**: the planning card and the dashboard's day tile carry a « Bon cadeau » badge (`booking.badges`); the
  « Nouvelles réservations » card writes it inside the source text (« Source : Site · Bon cadeau »); the session fiche shows it
  only as a payment line, low on the page.
- **Stay**: the fiche shows a « Bon cadeau » payment line and the « Bon cadeau » card, both low on the page; the
  « Nouvelles réservations » card says nothing.

Adrien (2026-12-27): « que ce soit bain nordique ou séjour il faut que je puisse le voir facilement si ça a été payé par un bon
cadeau, dans la fiche résa ainsi que sur le dashboard lorsque la réservation arrive dans les notifications ».

## 2. Goal

Opening a fiche (stay or bath session) or reading a « Nouvelles réservations » row, the operator sees at a glance that a gift
voucher paid it, and for how much.

## 3. Functional rules

1. A stay or a bath session that received money from a prepaid instrument (a tender of method `prepaid`) carries one badge per
   instrument label: « <label> · <amount> » — « Bon cadeau · 120 € ». The amount is the sum of that label's prepaid tenders still
   recorded (an undone voucher payment, rule 40 of `gift-vouchers.md`, no longer counts). Several labels → several badges.
   Written by the server, French amount format (`frenchEuros`).
2. **Stay fiche**: the badge sits in the `PageActionBar` subtitle, beside the existing chips (cancelled, tarifs actuels, devis
   validity, dates taken, conflict). Not shown on a quote (a quote holds a voucher, it has not been paid by it).
3. **Bath session fiche**: the badge sits in the `PageActionBar` subtitle, beside the card state / invoiced / SAS chips.
4. **« Nouvelles réservations »** (dashboard): each row — stay or session — carries the badge after the dates line. The
   session row's source text loses its « · Bon cadeau » suffix (rule 1 replaces it: never the same information twice).
5. Unchanged: the planning card and the day tile of a session keep their « Bon cadeau » badge without amount; a stay gets no
   badge on the planning or the day tile (Adrien, 2026-12-27).
6. The badge is read-only (no click). Tone `success` — it reads « paid » (Adrien, 2026-12-27); the planning's « Bon cadeau » badge keeps its `info` tone.

**Edge cases:**
- Voucher payment undone → the badge disappears on the next read.
- Cancelled stay → no badge: « Recréditer le bon » only writes a `refund` on the voucher and leaves the stay's prepaid tender, so the ledger drops the badge for any cancelled stay; the « Annulée » chip says the rest. The new-bookings card lists confirmed stays only.
- Stay paid partly by voucher, partly by card → the badge shows the voucher part only.
- Reception role (no finance read) → the stay fiche's ledger is not served; no badge, no error.
- Narrow screen (xs) → the subtitle wraps under the title as the other chips do; the badge never truncates its amount.

---

## 4. Architecture

> Fat backend: the label, the sum and the text are the server's; the client renders `text` in a `StatusBadge`.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| utils | `server/src/domains/pricing/utils/paymentTenders.js` | T | `prepaidBadges(tenders)` → `[{ label, amountCents, text }]`, prepaid tenders grouped by label, pure |
| utils | `server/src/domains/reservations/utils/reservationLedger.js` | T | The ledger payload gains `prepaid: prepaidBadges(<every settlement's tenders>)` (rules 1-2) |
| controllers | `server/src/domains/dashboard/controllers/dashboardController.js` | T | `newReservations` adds `prepaid` to each stay alert (composition root; one statement for all listed stays, the heavy-endpoints budget forbids a read per stay) |
| models | `server/src/domains/payments/models/paymentSettlementsModel.js` | T | `prepaidTendersOf(reservationIds)`: the prepaid tenders still recorded, per stay, in one statement |
| models | `server/src/plugins/hourly-resources/bookingsModel.js` | T | `preparationOf`: a new `prepaid` list with `label`, `amountCents`, `text` (rule 1); `badges` stays label-only for the planning and the reception (no amount) |
| utils | `server/src/plugins/hourly-resources/newBookings.js` | T | `platformLabel` without the badges; a `prepaid` field (the badges with `text`) instead (rule 4) |
| utils | `server/src/plugins/hourly-resources/prepaidBadges.js` | C | `prepaidBadgesOf(paidBy, frenchEuros)`: the sale's prepaid payments grouped by label, shared by the booking read and the fiche |
| plugin | `server/src/plugins/hourly-resources/ficheModel.js` | T | The session fiche payload carries `prepaid` (the booking's badges) |

No schema change, no new route, no SDK change.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| components | `client/src/components/PrepaidBadges.jsx` | C | Renders `prepaid[]` as `StatusBadge`s (tone `success`), nothing when empty; used by the three places below |
| pages | `client/src/pages/ReservationPage.jsx` | T | Subtitle shows `<PrepaidBadges>` from `ledger.prepaid`, not on a quote |
| plugin | `client/src/plugins/hourly-resources/OutsideBookingPage.jsx` | T | Subtitle shows a success `StatusBadge` per `fiche.prepaid` entry (the plugin SDK exposes `StatusBadge`, not `PrepaidBadges`: no SDK change) |
| components | `client/src/components/NewReservationsAlert.jsx` | T | Each row shows `<PrepaidBadges>` under the dates line |

`docs/architecture/model.mjs` maps `client/src/components/PrepaidBadges.jsx` to the client kit.

### 4.3 API contract

- Stay ledger (fiche finance payload): `prepaid: [{ label, amountCents, text }]`, `[]` when none.
- Session fiche payload: `prepaid: [{ label, amountCents, text }]`.
- `GET /api/dashboard/new-reservations`: every alert gains `prepaid: [...]`; a session alert's `platformLabel` is the origin only.

## 5. Data model

None.

## 6. UI / UX

- Fiche header: `[<] Modifier la réservation  (Bon cadeau · 120 €)` — same for « Modifier la séance ».
- « Nouvelles réservations » row: name · place / dates · source / **badge** / « Arrivée il y a … ».
- Mobile (xs): the subtitle chips wrap below the title, the row's badge on its own line; no horizontal scroll.
- Mock-up: `docs/specs/voucher-paid-badge.html`.

## 7. Test plan

### Server unit tests
- [x] `server/src/tests/prepaidBadges.unit.test.js` — grouping by label, sum, text, other methods ignored, no prepaid → `[]`, label fallback, the ledger's badge on a confirmed stay and none on a cancelled one (8 tests).
- [x] `server/src/tests/newReservationsPrepaid.unit.test.js` — stay alert carries `prepaid`; session alert keeps its own; the model reads the tenders in one statement; the ledger of a devis has none (4 tests). The hourly-resources suite pins the session: `voucher-paid-badge.unit.test.js` (fiche `prepaid`, planning badge label-only, 2 tests), `dashboard-voucher-badge` and `new-bookings` (the row: `platformLabel` without the voucher, `prepaid` set).

### Client
- [x] `client/src/components/__tests__/PrepaidBadges.render.test.jsx` — renders each `text`, nothing when empty (3 tests).

### E2E
- [x] `e2e/specs/plugins/voucher-paid-badge.spec.js` — a stay paid 120 € by a voucher shows « Bon cadeau · 120,00 € » in its fiche header and on its « Nouvelles réservations » row, no horizontal scroll, at 1280 px and 390 px (2 tests, serial `plugin-toggles` project).

### Manual UI verification
- [x] Stay paid by voucher → fiche header badge + « Nouvelles réservations » badge, 390 px and 1280 px (2026-12-27, screenshots of the E2E run).
- [ ] Bath session paid by voucher → session fiche header + new-bookings row, source text without « Bon cadeau ».
- [ ] Undo the voucher payment on the stay fiche → badge gone.

## 8. Out of scope

- A badge on the stay's planning card or day tile (rule 5).
- Showing the voucher code or opening the voucher from the badge.
- The push notification and the operator e-mail of a new booking.

## 9. Open questions

None.

**Resolved:**
- 2026-12-27 — content « Bon cadeau · <amount> »; no badge on a stay's planning card or day tile; tone `success` (Adrien).
