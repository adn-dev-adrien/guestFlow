# Dashboard card — new reservations of the last 24 hours

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/dashboard-ical-new-reservations` (2026-06-08), `feature/dashboard-new-reservations-24h` (2026-10-06), `feature/dashboard-new-bath-sessions` (2026-12-01), `feature/dashboard-single-booking-notification` (2026-12-30) |
| **Created** | 2026-06-08 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Amended** | 2026-10-06 — rolling 24-hour window instead of the UTC day; every new reservation, not only iCal imports. 2026-12-01 — a session booked outside any stay (bain nordique…) is a new reservation too |

---

## 1. Context

iCal sync silently imports platform bookings (Airbnb, Booking, …) into the `reservations`
table as `sourceType='ical'` rows (anti-overbooking). Today there is **no signal** on the
dashboard when a new booking arrives via iCal — the operator only discovers it by scanning the
calendar. The dashboard already surfaces iCal-related alert cards (cancellations, date drifts)
with a consistent, self-contained pattern (`IcalCancellationAlert`, `IcalDateDriftAlert` →
`GET /api/dashboard/ical-*`). This feature adds a sibling **informational** card announcing the
iCal reservations imported during the current day, each clickable to open its reservation page.

**Amendment 2026-10-06.** Two shortcomings showed up in use:

- The window was the **UTC calendar day**. A booking imported at 23:50 UTC vanished ten minutes
  later; one imported at 01:00 local time (23:00 UTC the day before) was already gone at breakfast.
  How long a reservation stayed visible depended on the time it arrived, from a few minutes to 24 h.
- Only **iCal imports** were listed. Bookings paid on the website (a public devis converted into a
  reservation) and reservations entered in GuestFlow never appeared, although they are new bookings
  too.

**Amendment 2026-12-01.** A bain nordique session booked outside any stay — on the website or entered
in GuestFlow — never showed on the card, while a stay booked the same evening did. The card reads the
`reservations` table; the `hourly-resources` plugin stores such a session in its own
`resource_bookings` table (a *passage*, `/passages/:id`), which the core does not know. For the
operator both are new bookings and belong in the same list.

**Amendment 2026-12-30.** A devis paid by its guest is announced three times on the home: « Devis confirmés »,
« Nouvelles réservations » and « Paiements reçus ». None says what the booking brings in, and « À traiter » sits below the
day's events, off screen.

## 2. Goal

On the dashboard, the operator sees at a glance every reservation created during the **last 24
hours**, whatever its origin, and can click one to jump straight to its reservation page. Each
reservation stays visible for exactly 24 hours after its arrival.

## 3. Functional rules

1. The card lists every reservation with `kind = 'reservation'` whose `createdAt` is within the
   **last 24 hours**, whatever its `sourceType` (iCal import, website booking, reservation entered
   in GuestFlow). *(Amended 2026-10-06 — was: `sourceType = 'ical'` only.)*
2. The window is **rolling**: `datetime(createdAt) > datetime('now', '-24 hours')`, both sides in UTC
   as stored. A reservation leaves the card exactly 24 hours after its creation, whatever the time
   it arrived. No acknowledgement, no persistence, no new table. *(Amended 2026-10-06 — was: the
   UTC calendar day, `date(createdAt) = date('now')`.)*
3. Each entry shows: guest name, property name, its origin (rule 9), the stay dates
   (`startDate → endDate`), and a relative "arrived X ago" timestamp.
4. **Clicking an entry navigates to `/reservations/:id`** (the existing reservation page, which
   loads the reservation by id for review/edit).
5. The card is **read-only** — no approve/reject/dismiss actions (unlike the cancellation/drift
   cards). It is purely a notification; it clears itself the next day.
6. Entries are ordered **most-recently-imported first** (`createdAt DESC`).
7. When there are no qualifying reservations, the card **renders nothing** (returns `null`), same as
   the other dashboard alert cards.
8. The payload is **fully shaped server-side** (fat backend): the client renders ready fields
   (`clientName`, `propertyName`, `platformLabel`, `startDate`, `endDate`, `createdAt`,
   `reservationId`). No client-side date math beyond the shared relative-time/format helpers already
   used by the sibling cards.
9. *(Added 2026-10-06.)* `platformLabel` names the origin of the booking, computed server-side in
   this order:
   - an **iCal import** → the iCal source name, else `formatPlatformName(sourcePlatformKey)`
     (unchanged);
   - a reservation **converted from a website devis** (a devis with `requestOrigin = 'public'` whose
     `convertedReservationId` is this reservation) → `Site`;
   - otherwise → `platformDisplayName(platform)` (`utils/attributionChannel.js`, the label the
     « Canaux de réservation » card already uses: `Booking`, `Gîtes de France`, `GreenGo`…), except
     `direct`, stored lowercase for equality checks and shown as `Direct`; empty when none.
10. *(Added 2026-10-06.)* The card **refetches every 5 minutes** while the dashboard stays open, so a
    reservation leaves the card at the end of its 24 hours, and a new one appears, without a reload.

11. *(Added 2026-12-01.)* The card also lists the **outside-stay sessions** a plugin declares through
    `ctx.newBookings` (SDK 2.52.0): for `hourly-resources`, every `resource_bookings` row with
    `reservationId IS NULL` whose `createdAt` is within the same rolling 24 hours (rule 2). A session
    added to an existing stay (`reservationId` set) is **not** listed: it is not a new reservation, the
    stay's fiche and the planning already show it.
12. *(Added 2026-12-01.)* Stays and sessions form **one list**, in one card, ordered by rule 6 over both
    (`createdAt DESC`). Within the same second the stays come first, each source keeping its own order
    (newest id first), as before the amendment. The card's count is the length of that list.
13. *(Added 2026-12-01.)* A session row shows: client name, resource name (in place of the property),
    the session's day and slot, the number of people, its origin, and the « Arrivée il y a … » caption
    (rule 3). Origin: `Site` when a website order (`resource_session_orders`, state `booked`) produced
    it; else the channel the session's terms were accepted on (`terms_acceptances`, `subjectType =
    'outsideBooking'`): `site` → `Site`, `mon-bain` → `Mon bain` — a session booked online with a gift
    voucher has no website order; else `Direct`. *(Added 2026-12-25.)* What paid it in advance follows the
    origin, in the instrument's own label: « Source : Site · Bon cadeau ».
14. *(Added 2026-12-01.)* Clicking a session row opens its passage, `/passages/:bookingId`; a stay row
    still opens `/reservations/:id` (rule 4). The server writes the path of every row.
15. *(Added 2026-12-01.)* A plugin that is switched off contributes nothing: the card is then exactly the
    stays' card. A plugin contributor that throws is skipped and logged; the stays still show (a
    dashboard card must never break the page).

*(Rules 16-21 added 2026-12-30.)*

16. A booking is announced by **one** home row, in « Nouvelles réservations ». The subject « Devis confirmés »
    (`specs/payments/quote-full-or-installments.md` rule 20) is removed; its push and operator e-mail stay.
17. « Paiements reçus » (`specs/payments/online-payment-notices.md` rule 5) leaves out every payment made before the
    booking has been listed for its 24 hours, for good: the booking's own row said it. It only announces a payment on an
    older booking.
18. A stay row shows **what the booking brings in**: the fiche's « Total perçu » (`storedNetTotal`: platform commission
    deducted), read through the fiche's own function, never recomputed.
19. A stay row carries **one status**, written by the server from the stored buckets, first match wins:
    « Montant à saisir » (warning; no price recorded, whatever is due on site; no amount is shown) → « Remboursé » (neutral;
    everything given back; no amount) → « Payé » (success; nothing left to
    collect) → « Reste X € » (info; something collected) → « Versement plateforme à venir » (neutral; platform booking) →
    « À payer » (warning).
20. A plugin's row may carry the same optional `amountLabel` and `status`; without them it is drawn as before.
    `hourly-resources` fills them from the session's own price and payment, in its own repository.
21. On the home, the pinned subjects then « À traiter » come **right under the key figures**, above « Événements à venir »
    (amends `specs/planning/shell-and-home-day-first.md` rule 1). They do not wait for the day's lists, nor fail with them.

**Edge cases:**
- *(2026-12-30)* A payment read late, and made more than 24 h after its booking → listed in « Paiements reçus » (rule 17).
- A reservation imported today then deleted the same day → it disappears from the card (the query
  reads live `reservations`, joined, so a deleted row is simply absent).
- A reservation created 25 hours ago but whose stay is today → **not** shown (the card is about the
  *arrival* event, not the stay).
- A reservation created at 23:50 one evening → still shown until 23:50 the next evening.
- A reservation entered in GuestFlow → shown (amended 2026-10-06; it used to be excluded).
- A devis (`kind='devis'`) → never shown, even a website request; those have their own card
  (`DevisPublicRequestAlert`, specs/site/site-booking-notifications.md). Once paid and converted, the
  new reservation row appears here, its `createdAt` being the conversion time.
- *(2026-12-01)* A website session order still waiting for its payment (`held`, a
  `resource_booking_holds` row) → **not** shown: the `resource_bookings` row only exists once the bank
  confirmed. A lapsed order never creates one.
- *(2026-12-01)* A session deleted within the 24 h → absent (live read). A no-show session stays listed
  until its 24 h end (the card is about the booking event).
- *(2026-12-01, known limit)* A session added to a stay and that stay deleted within the 24 h: the
  foreign key sets its `reservationId` to NULL and it reads as a new `Direct` session. Rare, and the
  orphan already existed before this card; not filtered.
- Many imports in one day → all are listed (bounded in practice; a daily feed rarely imports more
  than a handful). No artificial cap in v1.

---

## 4. Architecture

> **Fat backend, thin frontend.** The server returns a ready-to-render list; the client only maps it
> to rows and handles the click navigation + the (shared) relative-time formatting.

The 2026-10-06 amendment renames the pieces that said "iCal" or "today", since neither is true any
more. Every rename is done in one go (client and server ship in one archive, §6.1 no-breaking-change
rule); the spec keeps its file name so existing links still resolve.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/src/domains/dashboard/routes/` | `server/src/domains/dashboard/routes/dashboard.js` | T | `GET /api/dashboard/new-reservations` → `dashboardController.newReservations` (replaces `/ical-new-today`). |
| `server/src/domains/dashboard/controllers/` | `server/src/domains/dashboard/controllers/dashboardController.js` | T | Thin handler `newReservations` (renamed from `icalNewReservationsToday`): calls the model, returns `{ alerts }`. |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | `listNewReservations()` (renamed from `listNewIcalReservationsToday`) — the single SQL query + row shaping (joins clients / properties / ical_sources / the originating devis; computes `clientName`, `platformLabel` per rule 9). |
| `server/src/domains/calendar/utils/` | `server/src/domains/catalogue/utils/platformNameFormat.js`, `server/src/shared/attributionChannel.js` | REUSE | `formatPlatformName` for the iCal platform key, `platformDisplayName` for the channel set on the reservation. |

**Query (model):**
```sql
SELECT r.id AS reservationId, r.startDate, r.endDate, r.createdAt,
       r.sourceType, r.sourcePlatformKey, r.platform, s.name AS sourceName,
       d.id AS siteDevisId,
       c.firstName, c.lastName, p.name AS propertyName
  FROM reservations r
  LEFT JOIN clients c        ON c.id = r.clientId
  LEFT JOIN properties p     ON p.id = r.propertyId
  LEFT JOIN ical_sources s   ON s.id = r.sourceIcalSourceId
  LEFT JOIN reservations d   ON d.kind = 'devis'
                            AND d.convertedReservationId = r.id
                            AND d.requestOrigin = 'public'
 WHERE r.kind = 'reservation'
   AND datetime(r.createdAt) > datetime('now', '-24 hours')
 ORDER BY datetime(r.createdAt) DESC, r.id DESC
```
Row shaping: `clientName = "${firstName} ${lastName}".trim() || '#'+reservationId`;
`platformLabel` = iCal → `sourceName || formatPlatformName(sourcePlatformKey)`; else `siteDevisId` →
`'Site'`; else `platformDisplayName(platform)`, with `'direct'` shown as `'Direct'`, or `''`
(helper `newReservationOriginLabel` in the model file).

**Response:** `{ "alerts": [ { reservationId, clientName, propertyName, platformLabel, startDate, endDate, createdAt } ] }`
(shape unchanged).

**Amendment 2026-12-01 — server pieces:**

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| plugin SDK | `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/registry.js`, `server/src/plugins/sdk/version.js` | T | New entry point `ctx.newBookings(list)` — `list({ since })` returns the plugin's bookings made outside any stay since `since` (UTC `YYYY-MM-DD HH:MM:SS`), already shaped as `NewBookingRow` (§4.3). One per plugin. SDK **2.52.0** (MINOR: an added entry point). |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/newBookings.js` | C | Reads the contributors of every **live** plugin (`registry.isLive`, as `server/src/domains/payments/utils/standaloneSales.js` does), catches and logs a throwing one (rule 15). |
| `server/src/domains/dashboard/controllers/` | `server/src/domains/dashboard/controllers/dashboardController.js` | T | `newReservations` merges the stays (`reservationsModel.listNewReservations`) and the plugin rows, sorts them (rule 12), returns `{ alerts }`. |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | Each stay row gains `kind: 'stay'`, `key: 'reservation:<id>'`, `to: '/reservations/<id>'`. |
| plugin | `server/src/plugins/hourly-resources/newBookings.js` | C | The query of rule 11 (joins `resources` for the name, `clients` / `clientName` for the client, `resource_session_orders` for `Site`), shaped as `NewBookingRow`. |
| plugin | `server/src/plugins/hourly-resources/index.js`, `server/src/plugins/hourly-resources/manifest.json` | T | Declares `ctx.newBookings`; plugin **1.18.0**, `sdk: ^2.52.0`, French changelog line. |

**Amendment 2026-12-30 — server pieces:**

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| controllers | `server/src/domains/dashboard/controllers/dashboardController.js` | T | `newReservations` adds `amountLabel` and `status` to each stay (rules 18-19); `devisConfirmed` removed. |
| utils | `server/src/domains/payments/utils/paymentsReceived.js` | T | `listReceived` leaves out the payments a new booking's row said (rule 17). |
| utils | `server/src/domains/dashboard/utils/newBookingStatus.js` | C | Pure: stored row + its headline → `{ amountLabel, status: { tone, label } }`. |
| controllers | `server/src/domains/reservations/controllers/reservationsSupport.js` | T | `storedHeadlineOf(row, refunded?)`, the fiche's figure; takes refunds already read in a batch. |
| models | `server/src/domains/reservations/models/reservationsListsModel.js`, `server/src/domains/finance/models/refundsModel.js` | T / REUSE | `getRows(ids)` and `totalsByReservationIds(ids)`: one statement each, so the home's statements do not grow with the bookings. |
| utils | `server/src/domains/pricing/utils/reservationSettlement.js` | REUSE | `remainingToPay(row)`. |
| routes, utils | `server/src/domains/dashboard/routes/dashboard.js`, `server/src/domains/dashboard/utils/dashboardAttention.js` | T | Subject and endpoint `devis-confirmed` removed. |
| utils, models | `server/src/domains/devis/utils/devisPaymentsHome.js`, `server/src/domains/devis/models/devisPaymentEventsModel.js` | T | `confirmedCard` and `listConfirmed` removed; the event is still recorded. |

**Client pieces:** `client/src/components/NewReservationsAlert.jsx` (T: amount at the end of the first line, `StatusBadge`),
`client/src/pages/Dashboard.jsx` (T: rule 21), `client/src/components/DevisConfirmedAlert.jsx` (removed, with its entries in
`client/src/components/attentionSubjects.js` and `client/src/services/dashboardApi.js`).

**API:** a row gains `amountLabel?: string` and `status?: { tone, label }`; `GET /api/dashboard/devis-confirmed` is removed.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `client/src/components/` | `client/src/components/NewReservationsAlert.jsx` | T (renamed from `IcalNewReservationsAlert.jsx`) | Self-contained card: fetches `api.getNewReservations()` on mount and every 5 minutes (rule 10), renders an `info` `<Alert>` with one clickable row per reservation, navigates to `/reservations/:id`. Returns `null` when empty. New title and caption (§6). |
| `client/src/pages/` | `client/src/pages/Dashboard.jsx` | T | Imports the renamed component, same place in the alert stack. |
| `services/` | `client/src/services/dashboardApi.js` | T | `getNewReservations: () => request('/dashboard/new-reservations')` (replaces `getIcalNewReservationsToday`). |
| comments | `client/src/components/UpdateAvailableAlert.jsx`, `client/src/plugins/tariff-recipes/TariffRecipeRunsAlert.jsx` | T | Their header comments cite the card by name; follow the rename. |

*(Amendment 2026-12-01.)* `client/src/components/NewReservationsAlert.jsx` (T) keys rows by `key`, links each
through `ReservationLinkLine`'s `to` prop (the server's path), and draws the second line of a
`kind: 'session'` row as « {day} · {start} → {end} · {n} pers. · Source : {platformLabel} » (rule 13).
No new component.

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing)** | MUI `Alert`/`AlertTitle`/`Stack`/`Box`/`Typography`/`Divider`, `useNavigate`, `displayDateShort` | Same primitives as the sibling cards. |
| **Created (new)** | none | The amendment changes an existing feature-specific card; nothing new is generic. |

### 4.3 API contract

| Method | Endpoint | Scope | Auth | Response |
|---|---|---|---|---|
| GET | `/api/dashboard/new-reservations` | internal (admin) | session (existing `/api` guard) | `{ alerts: [PublicAlertRow] }` |

`PublicAlertRow = { reservationId:number, clientName:string, propertyName:string, platformLabel:string, startDate:string, endDate:string, createdAt:string }`.

*(Amendment 2026-12-01.)* Every row also carries `kind`, `key` and `to`; the list mixes two shapes:

- stay: `PublicAlertRow & { kind: 'stay', key: 'reservation:<id>', to: '/reservations/<id>' }`
- session (`NewBookingRow`, what a plugin's `ctx.newBookings` returns):
  `{ kind: 'session', key: '<pluginId>:<id>', to: string, clientName: string, propertyName: string /* the resource */, date: 'YYYY-MM-DD', startTime: 'HH:MM', endTime: 'HH:MM', people: number|null, platformLabel: string, createdAt: string }`

Internal `/api` route, its only consumer ships in the same archive: no compatibility shim.

`/api/dashboard/ical-new-today` is removed (2026-10-06). It is an internal `/api` route; the only
consumer is this card, which ships in the same archive.

Example:
```json
{ "alerts": [
  { "reservationId": 22312, "clientName": "Claire Martin", "propertyName": "L'Estiva",
    "platformLabel": "Site", "startDate": "2026-10-24", "endDate": "2026-10-26",
    "createdAt": "2026-10-06 07:41:09" },
  { "reservationId": 22309, "clientName": "Jean Dupont", "propertyName": "Gite",
    "platformLabel": "Airbnb", "startDate": "2026-11-10", "endDate": "2026-11-13",
    "createdAt": "2026-10-05 21:52:30" }
] }
```

---

## 5. Data model

**No schema change.** The card is a derived query over existing `reservations` columns
(`kind`, `sourceType`, `createdAt`, `sourceIcalSourceId`, `sourcePlatformKey`, `platform`,
`requestOrigin`, `convertedReservationId`) + joins. No new table, no migration. **Data impact:** none
(read-only).

## 6. UI / UX

*(Amendment 2026-12-30.)* Line 1: client · logement, the amount at the right end in tabular figures. Line 2: dates and
source, unchanged. Line 3: the status chip, then « Arrivée il y a … ». Same on `xs`, where the name wraps and the amount
does not. Interactive mock-up: `docs/specs/2026-12-30-dashboard-single-booking-notification.html`.

*(Amendment 2026-12-01.)* A session row: `{clientName} · {resource}` (bold), then « **mer. 2 déc.** ·
**18:00 → 20:00** · 2 pers. · Source : **Site** », then « Arrivée il y a … ». Rows of both kinds are
mixed in one list (rule 12). Interactive mock-up with the three choices Adrien made:
`docs/specs/2026-12-01-dashboard-new-bath-sessions.html`.

A dashboard alert card, consistent with the other dashboard cards but **informational** (`severity="info"`):

- **Title:** « Nouvelles réservations — N sur les dernières 24 h ». *(Amended 2026-10-06 — was
  « Nouvelles réservations iCal — N importée(s) aujourd'hui ».)*
- **Per row:** `{clientName} · {propertyName}` (bold), then « Du **{startDate}** au **{endDate}**{ · Source : **{platformLabel}**} », then a caption « Arrivée {il y a X} ». *(Caption amended 2026-10-06 — was « Importée … », wrong for a website or manual booking.)*
- **Whole row is clickable** (cursor pointer + hover) → navigates to `/reservations/:reservationId`. A trailing « ouvrir » chevron/icon hints at the click affordance.
- **Empty state:** the card is not rendered at all (no "rien aujourd'hui" message).
- **Responsive:** rows stack naturally; on `xs` the date/source line wraps; touch target ≥44px per row. Same container styling as `IcalCancellationAlert` (outlined Alert, `mb: 3`).
- **Loading/error:** on fetch error, render nothing (same defensive behavior as the sibling cards — a dashboard card must never break the page).

This is a standalone dashboard card, not a `PageActionBar` page — `PageActionBar` does not apply here.

Interactive mock-up of the amended card: `docs/specs/2026-10-06-dashboard-new-reservations-24h.html`.

## 7. Test plan

### Server unit tests
- [x] *(2026-06-08)* `tests/dashboard-ical-new-reservations.unit.test.js` — **7 tests** on the UTC-day, iCal-only version.
- [x] *(2026-12-01)* the stay row of the existing server and client tests gains `kind` / `key` / `to`.
- [x] *(2026-10-06)* the file is renamed `tests/dashboard-new-reservations.unit.test.js` and rewritten for the amended rules (**10 tests**):
  - returns a reservation created 23 h 59 ago, excludes one created 24 h 01 ago (rule 2);
  - returns iCal, website and manual reservations; excludes devis (rule 1);
  - `platformLabel`: iCal source name, then `formatPlatformName(sourcePlatformKey)`; `Site` for a converted public devis; `platformDisplayName(platform)` otherwise, `direct` → `Direct`; empty when nothing is known (rule 9);
  - a converted devis that was **not** public does not yield `Site`;
  - ordering is `createdAt DESC`;
  - controller wraps the list as `{ alerts }`.

- [x] *(2026-12-01)* `server/src/tests/dashboard-new-bookings.unit.test.js` (**8 tests**) — the contributor
  utility (live plugins only, a throwing contributor skipped, rule 15) and the merged, sorted list with
  its `kind` / `key` / `to` (rules 12, 14); `server/src/plugins/hourly-resources/tests/new-bookings.unit.test.js`
  (**7 tests**) — the plugin query: outside-stay session in the window listed, one attached to a stay excluded, one
  older than 24 h excluded, `Site` for a booked website order, the terms channel for a voucher session
  (`Site`, `Mon bain`), else `Direct` (rules 11, 13).

- [x] *(2026-12-30)* `server/src/tests/dashboard-single-booking-notification.unit.test.js` (**5 tests**) — each status of rule 19; the
  amount equals the fiche's « Total perçu », direct and platform; a payment on a new booking is left out of
  « Paiements reçus », one on an older booking stays; the `devis-confirmed` subject is gone (`devis-payment-home-subjects.unit.test.js`).

### Client unit tests
- [x] *(2026-12-30)* `NewReservationsAlert.amount.test.jsx` (**1 test**: amount and status drawn; a row without them unchanged) and
  `Dashboard.attention-position.test.jsx` (**3 tests**: rule 21, including when the day's lists wait or fail).
- [x] *(2026-06-08)* `IcalNewReservationsAlert.test.jsx` — **5 tests**.
- [x] *(2026-10-06)* renamed `NewReservationsAlert.test.jsx` (**6 tests**): the 5 existing cases on the new title / caption, plus one that advances fake timers by 5 minutes and checks the refetch (rule 10). `Dashboard.test.jsx` follows the rename in its `vi.mock`.

- [x] *(2026-12-01)* `NewReservationsAlert.sessions.test.jsx` (**4 tests**) — a session row draws its day, slot,
  people and source, and links to `/passages/:id`; mixed list keeps the server's order.

### Manual UI verification
Done on 2026-10-06 on a copy of the dev database, served by the branch build:
- [x] A reservation entered in GuestFlow → listed with « Source : Direct »; clicking it opens `/reservations/14`.
- [x] Two converted website devis → « Source : Site »; an iCal import of 19:50 UTC the previous day, 12 h old → still listed (the former card had dropped it at midnight UTC).
- [x] A reservation created 24 h 01 ago → absent. The 5-minute refetch is covered by the client test, not watched live.
- [x] Mobile (390 px): rows wrap, no horizontal scroll.
- [x] E2E suite: 83 passed, 1 skipped; `settings/fiscal-year-roundtrip` failed once in the full run and passed alone (unrelated flake).

## 8. Out of scope

- Any acknowledge/dismiss/persistence mechanism (the card empties itself 24 h after each arrival).
  If a "seen" state is later wanted, it would need a new table — deferred.
- Push/email notification of new bookings (specs/site/site-booking-notifications.md covers the emails).
- Surfacing iCal *updates* (changed dates of an existing booking) — date drifts already have their
  own card.
- A window other than 24 hours, or one the operator can configure.
- Pending website **devis** — they have their own card until converted.
- *(2026-12-01)* Sessions added to an existing stay; other lists of the home (today's arrivals, next
  arrival) — unchanged.

## 9. Open questions

### Resolved (2026-06-08)
- **Q1 — Timezone → UTC.** "Today" = `date(createdAt) = date('now')` in UTC, consistent with the
  whole app. No local-TZ convention introduced. *Superseded on 2026-10-06 by Q3: the rolling window
  makes the timezone irrelevant.*
- **Q2 — Severity / placement → `info`, after the cancellation/drift cards.** Blue informational
  card, rendered in the alert stack below the actionable (orange) iCal cards.

### Resolved (2026-10-06)
- **Q3 — Window → rolling 24 hours.** Adrien: "lorsqu'une réservation arrive il faut la laisser
  affichée sur le dashboard 24 h". Each reservation stays exactly 24 h after its `createdAt`.
- **Q4 — Scope → every new reservation.** iCal imports, website bookings and reservations entered
  in GuestFlow (Adrien's choice among: all / iCal + site / iCal only).

### Resolved (2026-12-01)
- **Q5 — Sessions in the same card or their own → the same card.** One list, newest first.
- **Q6 — Which sessions → only the ones outside any stay.** A session added to a stay is not a new
  reservation.
- **Q7 — What the session line says → day, slot, people and source.**

### Resolved (2026-12-30)
- **Q8 — Payments on an older booking → « Paiements reçus » is kept for them alone.**
- **Q9 — How long a booking stays listed → 24 hours**, unchanged (rule 2).
- **Q10 — The amount → the fiche's « Total perçu »**, tourist tax included on a direct stay.
