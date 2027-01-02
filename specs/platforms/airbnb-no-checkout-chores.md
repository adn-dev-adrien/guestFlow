# Airbnb — no checkout chores reminder

> **Generic since the 2026-10-27 `inte/plugins` sync (rules 8–9).** The rules below say « Airbnb » because
> that is the channel that asked for it; the code reads a platform setting, « Sans corvées de départ »
> (`platforms.forbidsGuestChores`), never the name. Read « Airbnb » in rules 1–7 as « a platform with
> that setting ticked ».

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-sas`: rules 1, 3-5, 7 |
| **Branch** | `feature/airbnb-no-checkout-chores` |
| **Created** | 2026-10-26 |
| **Author** | Adrien |
| **Related PR** | [#786](https://github.com/adn-dev-adrien/guestFlow/pull/786) |

---

## 1. Context

Airbnb announced on 2026-10-21 a house-rules policy that applies to every booking **made on or after
2026-11-20**: a host may no longer require a guest to wash and put away the dishes, strip the beds,
start a laundry or take the trash off-site, may not fine a guest for a chore left undone, and may not
add a request after the booking — by message, by a sign in the accommodation or orally at arrival.
What stays allowed: leaving used dishes in the sink, gathering the towels, sorting the trash into the
indoor bins, locking up.

Done outside the code on 2026-10-26, in the Airbnb host console:
- **Cleaning fee** — Gîte 0 € → **122 €** ((80 € ménage + 22.92 € for the dishes, trash and beds the
  guest no longer does, 55 min at 25 €/h) ÷ 0.845, Airbnb's 15.5 % host fee being taken on the cleaning
  fee too — a first 108 € forgot that); L'Estiva 0 € → **13 €** (its ménage is already in the nightly
  price). Proved on public quotes. The recipe carries these from
  [tariff-recipe-platform-cleaning-fee.md](../pricing/tariff-recipe-platform-cleaning-fee.md).
- **« Avant le départ » requests** reworded the same day to mention neither the dishes nor the trash
  (Adrien: guests who know do it anyway, the others stay free).
- The Gîte's « départ après 10 h facturé une demi-nuit » (a penalty) removed from its requests.

What is left in GuestFlow: when the cleaning is included, the **arrival SAS** tells the operator to
« Rappeler au client : la vaisselle doit être faite et rangée, et les poubelles vidées » — on the hidden
ménage page and on the recap (`specs/sas/sas-hide-settled-steps.md` §3 rule 4). Said to an Airbnb guest,
that is exactly the oral request at arrival the policy forbids.

The Airbnb mail intake (`server/src/plugins/airbnb-intake/intakeService.js`) already turns the Airbnb
cleaning fee into a cleaning line on the fiche — the catalogue option when the amount matches its price,
a custom « Frais de ménage (Airbnb) » line otherwise (the 122 € case). The SAS recognises both
(`isCleaningSoldForReservation`); the e-mails only read catalogue options and told that guest the ménage
was « à votre charge » — fixed by rule 6, found in review. The departure SAS could also bill an Airbnb
guest a ménage left undone — rule 7.

## 2. Goal

The arrival SAS never asks the operator to give an Airbnb guest a checkout chore.

## 3. Functional rules

2. The channel test is `isChoreFreeChannel(platform)` (was `isAirbnbChannel` until rule 8) —
   case-insensitive, trimmed, on the recorded `platform` value. It applies to **every** Airbnb reservation, whatever its booking date (arbitrated by
   Adrien on 2026-10-26: the listings were rewritten the same day, a date cut would only keep a reminder
   the listing no longer announces).
### Added after review (2026-10-26)

6. **No written chore request to an Airbnb guest.** The e-mail context counts a free cleaning line
   (« Frais de ménage (Airbnb) », matched by `isCleaningOption` as the SAS does) as a booked ménage, so
   the J-2 says « le ménage est pour nous » / « vous avez choisi l'option ménage ». On an Airbnb stay
   without any cleaning line, the J-2 cleaning paragraph is empty and the J-1 `hasCleaningOption` flag is
   true, so neither mail says the ménage is « à votre charge ».
### Added at the `inte/plugins` sync (2026-10-27)

8. **A platform setting, not a platform name.** GuestFlow is sold to other operators
   (`specs/plugins/plugins-phase-p-productisation.md`): no channel is recognised by its name in the code. Each
   platform carries `forbidsGuestChores` (« Sans corvées de départ », Paramètres › Plateformes, a switch
   per row, saved with the page). `isChoreFreeChannel(platform)` reads the set of ticked platforms,
   cached like `isDirectChannel` and re-read at boot and after every save of that page. An own channel
   (`direct`, or a platform « Compté comme vente directe ») shows no switch (`null` in the API) and never
   counts, whatever it stored. A new database has no platform ticked.
9. **Migration `chore_free_channels_v1`, once.** On the first boot after this change, every existing
   platform row the code used to recognise as Airbnb (slugged name starting with `airbnb`, so
   `AirbnbTente` too) is ticked; then the migration is recorded and never runs again, so a platform the
   operator unticks stays unticked. The column itself is added on every boot when missing. The boot
   de-duplication of platform rows (`platformSlugDedupMigration.js`) merges the switch like
   `countsAsDirect`: ticked on any duplicate means ticked on the row it keeps.
10. *(Fixed at the 2026-10-27 spec review.)* The « Plateformes » save judges a row's own-channel status on
    the state **after** the save: a row ticked « Compté comme vente directe » in the same batch takes no
    platform rule — `forbidsGuestChores`, the relay address, the review wording and the payout delay are not
    written — and a row unticked in the same batch takes them. Before, the check read the state before the
    save and stored a hidden « Sans corvées » flag that would wake up the day the row stopped counting as
    direct. Test: `tests/platform-settings-post-save-own-channel.unit.test.js`.

**Edge cases:**
- Airbnb stay, cleaning not included (booking made before the fee existed) → ménage offer page as
  today; no reminder anywhere (there was none in that branch already).
- `platform` null or empty → treated as direct (same rule as `isDirectChannel`) → reminder kept.
- An iCal source labelled « Airbnb Tente » is stored `AirbnbTente`, a platform row of its own: the
  migration ticks it (rule 9), but a NEW Airbnb-named row created later is not ticked until the operator
  switches it on — the code no longer knows the name.
- An Airbnb stay still recorded as `Lodgify` (booked through Lodgify before 2026-10-15 and never
  relabelled, `specs/platforms/lodgify-decommission.md`) keeps the reminder: those bookings predate the policy.
- The « ✅ Le ménage est inclus » variant of the arrival ménage page is unreachable today (the step is
  dropped when the cleaning is included); its reminder is gated anyway, so it cannot come back unguarded.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/calendar/utils/` | `server/src/domains/catalogue/utils/platformNameFormat.js` | T | `isChoreFreeChannel` / `setChoreFreeChannels` / `refreshChoreFreeChannels`, next to `isDirectChannel` (rules 2, 8). |
| `server/src/database.js` | — | T | Runs the column + migration after the productisation block, then fills the cache. |
| `server/src/domains/calendar/models/` | `server/src/domains/calendar/models/platformsModel.js` | T | `choreFreeIds`, `setForbidsGuestChores`, `refreshChoreFreeChannels`; `listSettings` serves `forbidsGuestChores`. |
| `server/src/domains/calendar/controllers/` | `server/src/domains/calendar/controllers/platformsController.js` | T | `PUT /api/platforms/settings` accepts `forbidsGuestChores` (never on an own channel) and refreshes the cache. |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | `planDepartureSas` drops the « Ménage de fin de séjour » line on a chore-free channel (rule 7). |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailContextBuilder.js`, `server/src/domains/emails/utils/stayContentContext.js` | T | A free cleaning line counts as booked; no « à votre charge » on a chore-free channel (rule 6). |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/coreModules.json` | T | Exposes the new names of `platformNameFormat` and `platformsModel`. |
| `server/src/tests/` | `server/src/tests/airbnb-no-checkout-chores.unit.test.js` | C | Rules 2, 6, 7 (commit), 8, 9. |
| `server/src/tests/` | `server/src/tests/platform-chore-free-setting.unit.test.js` | C | Rule 8 through the settings controller. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/settings/` | `client/src/pages/settings/PlatformsSettingsPage.jsx` | T | « Sans corvées » column (table) / « Sans corvées de départ » switch (cards), « — » on an own channel (rule 8). |
| `client/src/pages/settings/__tests__/` | `client/src/pages/settings/__tests__/PlatformsSettingsPage.chore-free.test.jsx` | C | The switch reads, saves, and is absent on `direct`. |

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
