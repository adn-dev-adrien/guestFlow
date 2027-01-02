# iCal sync — apply a platform's date change by itself when the new nights are free

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/ical-date-change-auto-approval` |
| **Created** | 2026-11-30 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Decision page** | [docs/specs/2026-11-30-ical-date-change-auto-approval.html](../../docs/specs/2026-11-30-ical-date-change-auto-approval.html) |
| **Amends** | [ical-sync-override-locked-dates.md](ical-sync-override-locked-dates.md) (rules 1, 4, 8), [booking-extranet-intake.md](https://github.com/adn-dev-adrien/guestflow-plugin-booking-intake/blob/main/specs/platforms/booking-extranet-intake.md) (rule 17, §8), [airbnb-mail-intake.md](airbnb-mail-intake.md) |

---

## 1. Context

On 2026-11-30 a Booking guest booked La Granja for 11/06 → 12/06, the fiche was filled from the
extranet, then the guest added the night of 12/06 → 13/06 on Booking. The iCal feed carried the new
departure; GuestFlow did not apply it but raised the orange « dates modifiées » alert of the Dashboard
and waited for a click.

That is the date-drift flow of [ical-sync-override-locked-dates.md](ical-sync-override-locked-dates.md):
a fiche the operator (or the Booking intake) has saved is `icalSyncLocked`, and a locked fiche never
takes new dates without an explicit « Approuver ». The approval exists to catch a change that lands on
taken nights. But when the new nights are free, the platform is the authority on its own guest's dates,
the operator has nothing to decide, and the click only delays the calendar: until it is made, the
added night shows as free on the planning, on the site and in the exported feeds — an overbooking window.

Approving already checks the new nights against the property's other stays, its closures and the
privatization holds (`overlapsTakenNights`, rule 11 of the drift spec). Everything needed to decide
automatically is there.

The Booking amounts are the second half of the problem. A longer stay costs more; the « Paiement
plateforme » block still holds the old Montant total, taxe and virement. The Booking intake script
([booking-extranet-intake.md](https://github.com/adn-dev-adrien/guestflow-plugin-booking-intake/blob/main/specs/platforms/booking-extranet-intake.md)) can read the new figures, but:

- it finds the fiche by **same arrival and departure** (rule 13) — while the drift is pending, the
  fiche still holds the old dates and the script answers « Aucune fiche du 11/06 au 13/06 »;
- once the dates match, a filled fiche gets a **proposal** (rule 17) listing Montant total, Taxe de
  séjour retenue and Virement reçu old → new, applied with « Appliquer » — that part already works;
- nothing reminds the operator to rerun it: « À compléter » (rule 21) only lists fiches whose
  « Paiement plateforme » is empty.

Every other platform is in the same place or worse: no plugin reads a modification today (the
Gîtes de France and Airbnb mail intakes leave modification mails out of scope), so after a date change
the platform amounts of **any** platform stay are stale until someone types them again — and nothing
says so.

The exported iCal feeds cannot help either way: iCal is pull-only. A platform reads GuestFlow's export
feed when it decides to; GuestFlow cannot push a change to it. Applying the change sooner on GuestFlow's
side only shortens the window during which the export still shows the old nights.

## 2. Goal

When a platform moves, lengthens or shortens a stay onto free nights, GuestFlow applies the new dates
by itself. Whether applied by itself or approved by hand, a date change on a platform stay tells the
operator that the stay's amounts must be updated, with a link that opens the reservation on the
platform when GuestFlow knows it (Booking, Airbnb), and stays flagged « Montants à mettre à jour » until
they are. A change that lands on taken nights still waits for the operator, exactly as today.

## 3. Functional rules

### 3.1 Applying by itself

1. **When the sync applies a date change by itself.** During `syncSource()`, on the locked path where a
   date drift is detected today (drift spec rule 1), the change is applied without asking when **all**
   of these hold:
   - the reservation is a live stay (`kind = 'reservation'`, not cancelled);
   - the stay has not started: its **current** arrival and the **new** arrival are both strictly after
     today (server-local `getTodayIsoDate()`);
   - the new dates pass `stayDatesRefusal` (same window as a manual edit);
   - the new nights are free: `overlapsTakenNights(reservation, newStart, newEnd)` is `false` (other stays
     of the property, privatization holds, closures);
   - the stay's stock is still there on the new nights: `heldStockRefusal` (its cots and its non-hourly stock lines,
     the stay itself left out of the peak) refuses nothing;
   - no dated line is left behind: no option occurrence or hourly session of the stay lies on a day outside
     `[newStart, newEnd]` (departure morning included) — such a line would stay on the old dates, a slot held or a bath
     heated for a guest who is no longer there (loop-dec finance-devis-4).

   Every kind of change qualifies — lengthened, shortened, moved. Any condition that fails → the
   pending drift is recorded and the Dashboard alert raised, unchanged from today (drift spec rules 2–3).
2. **What applying does is exactly what « Approuver » does** (drift spec rules 6, 7, 11): only
   `startDate`, `endDate`, `updatedAt` are written, plus the payout deadline of a platform stay
   (`balanceDueDate`), the withdrawal of payment links on the newly held nights, and the
   `bookingConflictAt` flag cleared if the stay moved off every taken night. Prices, party, beds,
   options, resources, payment fields and `icalSyncLocked` stay untouched. The approve transaction is
   shared, not duplicated.
3. **Trace.** The drift row is written and closed in the same transaction, with
   `outcome = 'auto_approved'` (alongside `approved` / `rejected`). The history entry is the one of an
   approval, with origin « Dates modifiées par <plateforme>, appliquées automatiquement ».
4. **A pending drift is superseded.** If the reservation already had a pending drift (raised earlier on
   a conflict) and a new change now qualifies under rule 1, the new change is applied and the pending
   row is closed `auto_approved` with the dates actually applied — the operator is not left with an
   alert about dates that are no longer proposed.
5. **After commit**, the same side effects as a manual approval: the plugin event
   `reservation.updated`, the Google Calendar push of the reservation, and the notification of rule 9.
   None of them can undo the committed change (plugins rule 9).

### 3.2 Amounts to update after a date change

6. **Every applied date change opens an « amounts to update ».** A drift closed `auto_approved` **or**
   `approved` (manual « Approuver ») on a platform stay (not a direct channel, `isDirectChannel`) leaves
   its row with `amountsUpdatedAt = NULL`: the stay's amounts are to update. A rejected drift opens
   nothing (the dates did not change).
7. **Platform link.** A plugin may declare, for its platform, how to open one reservation there:
   `ctx.platformLinks.provide(platformKey, (reservation) => url | null)`. The core asks the provider of
   the stay's platform; no provider, or `null` → no link.
   - `booking-intake`: the reservation page
     `https://admin.booking.com/hotel/hoteladmin/extranet_ng/manage/booking.html?hotel_id=<id>&res_id=<n°>`
     when the fiche has been read from the extranet (its latest Booking intake gives the booking number; the
     hotel id is the one the property is mapped to, else the intake's); otherwise the extranet search on the
     arrival date (today's « À compléter » link) when the property is mapped to an establishment (rule 12);
     otherwise no link.
   - `airbnb-intake`: the `airbnbUrl` of the stay's intake, when there is one.

   The platform key of a stay is its platform name lowercased, without a trailing « com » (`Booking.com` →
   `booking`). A link is only accepted when it starts with `https://`; a provider that throws gives no link;
   a platform key has one provider. The provider may also give `actionLabel`, the sentence that ends the push
   when the link exists (Booking: « Ouvrir la réservation et relancer la saisie »; default « Ouvrir la
   réservation »), so the core names no platform.
8. **A platform that updates its amounts by itself opens nothing.** The provider may also declare
   `updatesAmountsItself: true`; the change then closes its own « amounts to update »
   (`amountsUpdatedAt` = the change time) and the notification says only that the dates changed. No
   provider declares it today.
9. **Notification « Montants à mettre à jour ».** A new `notifyIcalDateChange(reservationId, {
   previousStart, previousEnd, auto })` in `notificationService`, once per applied change:
   - **push** — title « Dates modifiées · <plateforme> — montants à mettre à jour »; body « <client> ·
     <logement> — du 11/06 au 12/06 → du 11/06 au 13/06 (1 nuit de plus) »; the link is the platform
     link of rule 7 when there is one, otherwise the fiche. With a link the body ends
     with the provider's `actionLabel` (Booking: « Ouvrir la réservation et relancer la saisie »); without a
     link it ends « À mettre à jour à la main dans la fiche ». A stay whose platform updates its amounts
     itself, or a direct channel, gets only « Dates modifiées · <plateforme> » and the dates;
   - **e-mail** — same switch, recipient and gating as the new iCal reservation e-mail
     (`icalReservationEnabled`), carrying both links (platform, fiche);
   - sent for a manual approval as well as an automatic one (`auto` only changes the first line:
     « appliquées automatiquement » / « approuvées »).
10. **The push opens a platform page in a new window.** The service worker
    ([client/public/sw.js](../../client/public/sw.js)) navigates an open GuestFlow tab only for a
    GuestFlow URL; an external URL is opened with `clients.openWindow`, so the GuestFlow tab stays.
11. **Dashboard alert « Montants à mettre à jour ».** Lists every open « amounts to update » of a stay
    whose departure is today or later: client · logement, old → new dates, « Ouvrir sur <plateforme> »
    (when a link exists), « Voir la fiche », and « Montants à jour » which closes it by hand.
12. **What closes it by itself.** `amountsUpdatedAt` is set when, after the change:
    - one of the fiche's platform amounts (`platformGrossAmount`, `platformPayoutAmount`,
      `platformTouristTaxAmount`, `platformCommissionAmount`) is saved with a new value — by hand, or by
      « Appliquer » on an intake proposal;
    - the Booking script reads the page and finds it identical (`same`, « Déjà à jour »): the plugin
      calls `ctx.core.reservations.platformAmountsChecked(reservationId)`;
    - « Appliquer » on a Booking intake proposal, even when its differences are not amounts: the page was
      read and accepted, amounts included (review 2026-11-30).
    The platform link is resolved for the **reservation**, never the drift row (review 2026-11-30: the
    provider was handed the drift's id).
    A later date change opens a new one (new drift row); a stay cancelled or past drops out of the alert.
13. **Booking « À compléter » is unchanged.** It keeps listing fiches never filled (intake rule 21); a
    filled fiche whose dates changed is in « Montants à mettre à jour » instead — one alert per need.
    Rerunning the script still gives a proposal with the differing amounts, applied by the operator
    (intake rules 14, 17 unchanged).
14. **Nothing is sent to the guest.** Applying a date change never triggers a guest e-mail
    (`no-automatic-email-without-approval.md`).

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/src/domains/calendar/models/` | [models/icalDateDriftModel.js](../../server/src/domains/calendar/models/icalDateDriftModel.js) | T | New `applyIfFree({ reservationId, newStart, newEnd, today? })` → `{ applied, reservationId, previousStart, previousEnd }`: checks rule 1 on the stored reservation, then runs the approve transaction body (`applyDrift`, shared by `approve` and `applyIfFree`) with `outcome = 'auto_approved'`; rewrites and closes any pending row (rule 4). `approve` now also returns `previousStart` / `previousEnd` for the notification. New `listAmountsToUpdate()` (rule 11), `markAmountsUpdated(reservationId)` (rule 11), and the standalone `closeAmountsEntry(database, reservationId)` the reservation save calls (rule 12). |
| `server/src/domains/calendar/models/` | [models/propertyIcalModel.js](../../server/src/domains/calendar/models/propertyIcalModel.js) | T | Locked drift path: `applyIfFree` first, `recordPending` only when not applied. Applied ids are collected so the post-sync hooks (plugin event, Google push, notification) run after the sync transaction. |
| `server/src/domains/reservations/models/` | [models/reservationsModel.js](../../server/src/domains/reservations/models/reservationsModel.js) `updateReservation` | T | Rule 12: a save that changes one of the four platform amounts calls `closeAmountsEntry`. |
| `server/src/domains/emails/utils/` | [utils/notificationService.js](../../server/src/domains/emails/utils/notificationService.js) | T | `notifyIcalDateChange` (rule 9), link from rule 7. |
| `server/src/domains/calendar/utils/` | new `server/src/domains/catalogue/utils/platformLinks.js` | C | Reads the providers the live plugins declared (`record.platformLinks` of the SDK registry, so a switched-off plugin provides nothing): `linkFor(reservation)`, `updatesAmountsItself(platform)`, `actionLabelFor(platform)`, `platformKeyOf(platform)`. Platform keys only, no platform hard-coded in the core. |
| `server/src/domains/dashboard/controllers/` | [controllers/dashboardController.js](../../server/src/domains/dashboard/controllers/dashboardController.js) | T | `approveIcalDateDrift` also notifies (rule 9, `auto: false`). New `amountsToUpdate` / `markAmountsToUpdateDone`. |
| `server/src/domains/dashboard/routes/` | [routes/dashboard.js](../../server/src/domains/dashboard/routes/dashboard.js) | T | `GET /amounts-to-update`, `POST /amounts-to-update/:reservationId/done`. |
| `server/src/domains/dashboard/utils/` | [utils/dashboardAttention.js](../../server/src/domains/dashboard/utils/dashboardAttention.js) | T | New core subject `amounts-to-update` (count + title « Montants à mettre à jour »), next to `ical-date-drift`. |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/registry.js`, `server/src/plugins/sdk/coreServices.js`, `server/src/plugins/sdk/version.js` | T | `ctx.platformLinks.provide(platformKey, resolve, { updatesAmountsItself?, actionLabel? })` (rule 7), `ctx.core.reservations.platformAmountsChecked(reservationId)` (rule 12). SDK 2.50.0. |
| `server/src/plugins/booking-intake/` | `server/src/plugins/booking-intake/index.js`, `server/src/plugins/booking-intake/intakeService.js`, `server/src/plugins/booking-intake/pendingFiches.js`, `server/src/plugins/booking-intake/manifest.json` | T | Provides the Booking link (rule 7); calls `platformAmountsChecked` on `same` (rule 12). 1.4.0, French changelog, « Demande le SDK 2.50.0 de GuestFlow. ». |
| `server/src/plugins/airbnb-intake/` | `server/src/plugins/airbnb-intake/index.js`, `server/src/plugins/airbnb-intake/manifest.json` | T | Provides the Airbnb link (rule 7). 1.2.0, French changelog, « Demande le SDK 2.50.0 de GuestFlow. ». |
| `server/src/database.js` / `server/src/schema.sql` | — | T | `ical_date_drift_alerts.amountsUpdatedAt TEXT` (§5). |
| `server/src/domains/calendar/models/` | [models/propertyIcalModel.js](../../server/src/domains/calendar/models/propertyIcalModel.js) (sync result) | T | The sync result carries `autoAppliedDates`; an applied change counts as « mis à jour », not « verrouillé ». |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `client/src/components/` | new `client/src/components/AmountsToUpdateAlert.jsx` | C | Content of the `amounts-to-update` subject of « À traiter », drawn with `AttentionCard` + `ReservationLinkLine` like `client/src/components/IcalDateDriftAlert.jsx` (feature-specific, no logic). |
| `client/src/components/` | [components/attentionSubjects.js](../../client/src/components/attentionSubjects.js) | T | Registers `amounts-to-update`. |
| `client/src/services/dashboardApi.js` | [api.js](../../client/src/services/dashboardApi.js) | T | `getAmountsToUpdate()`, `markAmountsToUpdateDone(reservationId)`. |
| `client/public/` | [public/sw.js](../../client/public/sw.js) | T | Rule 10: external URL → `openWindow`. |
| `client/src/components/` | `client/src/components/IcalDateDriftAlert.jsx` | — | Unchanged: it only shows the drifts that still need a decision. |

**Component reuse:** `AttentionCard`, `ReservationLinkLine` (existing generic). No new generic component.

### 4.3 API contract

| Method | Endpoint | Request | Response |
|---|---|---|---|
| GET | `/api/dashboard/amounts-to-update` | — | `{ items: [{ reservationId, clientName, propertyName, platform, previousStartDate, previousEndDate, startDate, endDate, changedAt, auto, platformUrl \| null, platformLabel }] }`, sorted by arrival. |
| POST | `/api/dashboard/amounts-to-update/:reservationId/done` | — | `{ ok: true }`; 404 when nothing is open for it. |
| GET/POST | `/api/dashboard/ical-date-drift*` | — | Unchanged. Auto-applied drifts are acknowledged, so never listed. |

## 5. Data model

`ical_date_drift_alerts` gains `amountsUpdatedAt TEXT` (idempotent `ADD COLUMN`). **Existing rows are
backfilled** with `acknowledgedAt` so past approvals do not flood the new alert; only changes applied
after the release open one. `outcome` gains the value `auto_approved`. No other table changes.

## 6. UI / UX

- **Dashboard, orange « dates modifiées » alert**: only for changes that need a decision (conflict,
  stay started, refused dates). No visual change.
- **« À traiter », new subject « Montants à mettre à jour »** (rule 11): one row per stay — « Dupont · La
  Granja — 11/06 → 12/06 devient 11/06 → 13/06 », buttons « Ouvrir sur Booking » (when a link exists),
  « Voir la fiche », « Montants à jour ». Mobile: buttons stack full width under the line.
- **Fiche history**: « Dates modifiées par Booking, appliquées automatiquement » with old → new dates.
- **Push / e-mail**: rule 9; tapping the push opens the Booking reservation directly.

## 7. Test plan

### Server unit tests

`server/src/tests/ical-date-change-auto-approval.unit.test.js`:
- lengthened onto free nights → applied, drift row `auto_approved`, price/party/beds untouched,
  `balanceDueDate` moved, no pending alert;
- shortened and moved onto free nights → applied;
- new nights overlap another stay / a closure / a privatization hold → not applied, pending drift as today;
- stay already started, or new arrival ≤ today → pending drift, not applied;
- pending conflicting drift, then a new free change → applied, earlier row closed `auto_approved`;
- unlocked reservation → today's full update path, no drift row (regression).

`server/src/tests/ical-date-change-amounts-to-update.unit.test.js`:
- auto and manual approval of a platform stay → listed; rejection, direct stay → not listed;
- provider link used when present, `null` otherwise; `updatesAmountsItself` → closed at once;
- saving a new platform amount closes it; saving another field does not; « Montants à jour » closes it;
- a second date change reopens; cancelled or past stay drops out; backfilled rows not listed;
- notification once per applied change (auto and manual), push URL = platform link or fiche;
- a link that is not `https://`, or a provider that throws, gives no link; a platform key has one provider.

Written: 14 + 20 server tests in the two files above, 7 plugin tests (Booking) + 3 (Airbnb), 4 + 3 client tests.

Plugins: `server/src/plugins/booking-intake/tests/platform-link.unit.test.js` (reservation page with
`res_id`, search fallback without; `same` calls `platformAmountsChecked`; « À compléter » unchanged),
`server/src/plugins/airbnb-intake/tests/platform-link.unit.test.js`, and the plugin suites with the SDK bump.

Client: `client/src/components/__tests__/AmountsToUpdateAlert.test.jsx` (rows, platform button only with a link,
« Montants à jour »), `client/src/__tests__/sw.external-push-link.test.js` (rule 10).

### Manual UI verification

- Dev DB: lock a Booking fiche, change its departure in the test feed, sync → planning shows the new
  night, no orange alert, push received and opens the Booking reservation, « Montants à mettre à jour »
  lists it; userscript on a test page → proposal → « Appliquer » → the row leaves the alert.
- A Gîtes de France stay: same, no platform button, « Montants à jour » by hand.
- A conflicting change → orange alert as today; after « Approuver », the stay appears in « Montants à
  mettre à jour ».
- Mobile (≤ 600 px): the new alert, and the push link opening outside the GuestFlow tab.

## 8. Out of scope

- Applying the new Booking amounts without the operator's « Appliquer » (intake rule 14 stands).
- Pushing changes to the platforms: iCal is pull-only, each platform reads the export feed on its own schedule.
- Reading modification mails (Gîtes de France, Airbnb): they would be the way to `updatesAmountsItself`.
- Fetching the extranet page from GuestFlow.
- A platform that sends the change under a **new UID** (drift spec §3 edge case): unchanged.
- Changes of party size carried by the feed: the locked path still ignores them.
- Stays already started: still approved by hand.

## 9. Open questions

_None._ Resolved on 2026-11-30 by Adrien: every change onto free nights is applied (lengthened,
shortened, moved); after a change the operator is notified that the amounts must be updated, with a
direct link to the reservation on the platform (Booking especially); a platform that updates its amounts
by itself needs no signal, any other is flagged for a manual update.

Resolved on 2026-11-30 by Adrien on the decision page:
- the push opens the reservation on the platform when its link is known, otherwise the fiche (rules 9–10);
- a manual « Approuver » opens « Montants à mettre à jour » too (rule 6);
- the entry closes by itself when a platform amount is saved or the script answers « Déjà à jour », or
  with « Montants à jour » (rule 12).
