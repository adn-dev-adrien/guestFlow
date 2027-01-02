# Guest app — the guest sets the arrival time

| Field | Value |
|---|---|
| **Status** | Implemented 2026-12-03 (server lots 1-5, 7; guest app lot 6); rules 1-3, 5, 8, 16 and §8 amended 2026-12-23 |
| **Split with** | `guestflow-plugin-guest-app`: rules 1-5, 5bis, 7-9, 11-19, 21-29, 29bis, 30-45, 47 |
| **Branch** | `feature/guest-app-arrival-time` |
| **Created** | 2026-12-03 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary for decision** | [`docs/specs/2026-12-03-guest-app-arrival-time.html`](../../docs/specs/2026-12-03-guest-app-arrival-time.html) — interactive mock-up and the choices of §9 |

---

## 1. Context

- The J-2 e-mail asks « Pouvez-vous nous dire vers quelle heure vous pensez arriver ? Un simple mot en réponse à ce mail
  suffit. » (`guestEmailSequenceTemplates.js` `J2_BODY`). The operator reads the reply and types the hour on the fiche.
- `reservations.checkInTime` is the planned arrival: the planning, its alerts, Google Calendar, the gate key (3 h before,
  `stayWindow.js`), the fiche lock (`hasStayStarted`) and the guest app's own phases all read it.
- An hour earlier than the lodging's `defaultCheckIn` adds the automatic option `early_check_in`, priced by the engine
  (`timedOptions.js`); at 10:00 or before, the stay also takes the previous night (`occupancy.js`).
- The shop refuses to sell that option (`sellable.js` `AUTO_TIMED_REFUSAL`): nothing lets a guest change the hour.

## 2. Goal

From two days before the arrival until they are welcomed, the guests say and change their arrival time in the app, know the
surcharge of an early arrival before accepting it, and pay it as they pay a shop order; the operator is told on their phone.

## 3. Functional rules

### 3.B The times offered
6. **Latest arrival**: GuestFlow has no such setting today (checked 2026-12-03: `defaultCheckIn`, `defaultCheckOut`, `cleaningHours` and the
   timed options only). A field « Arrivée au plus tard » is added to each lodging, beside its default times (`properties.latestCheckIn`,
   17:00 by default — the lodging's default arrival when that is later, _amended 2026-12-03, `guest-bath-session-move.md` rule 15_). Later, the sheet says to call, with the contacts.
### 3.D Effects of the hour
20. **The gate and the shop never open later because of an announced late hour** : the window's start reads the earlier of
    `checkInTime` and the lodging's `defaultCheckIn`, less 3 h. An early hour opens them earlier, as today.
### 3.H The nordic bath placed before the arrival
46. **Properties**: « Arrivée au plus tard » absent or blank in a save keeps the stored value, and a default arrival moved past it lifts it (it is not refused as an unsent field).
## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| plugins/domain-privatization | `server/src/plugins/domain-privatization/save.js`, `server/src/plugins/domain-privatization/pricing.js`, `server/src/plugins/domain-privatization/manifest.json` | T | Rule 9 if the composed save needs it; bump |
| database, models, controllers | `server/src/database.js`, properties model/controller | T | `properties.latestCheckIn` (rule 6) |
| utils | `server/src/domains/reservations/utils/arrivalTimeChange.js` | C | Core: `options` / `quote` / `apply` of an hour change on a stored stay, on `performUpdate` and the sale pipeline |
| plugins/sdk | `server/src/plugins/sdk/createContext.js`, its version | T | Exposes it to a plugin |
| utils | `server/src/domains/reservations/utils/stayWindow.js` + its readers' selects | T | Rule 20 |
| utils | `server/src/domains/emails/utils/guestEmailSequenceTemplates.js`, `server/src/domains/reservations/utils/stayTextCatalogue.js`, `server/src/domains/emails/utils/stayContentContext.js`, `server/src/domains/emails/utils/templateTokens.js` | T | Rules 27-28 |

### 4.2 Client side

| File | T/C | Responsibility |
|---|---|---|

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
