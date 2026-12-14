# Airbnb — no checkout chores reminder

> **Generic since the 2026-10-27 `inte/plugins` sync (rules 8–9).** The rules below say « Airbnb » because
> that is the channel that asked for it; the code reads a platform setting, « Sans corvées de départ »
> (`platforms.forbidsGuestChores`), never the name. Read « Airbnb » in rules 1–7 as « a platform with
> that setting ticked ».

| Field | Value |
|---|---|
| **Status** | Implemented |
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

1. The SAS read (`GET /api/reservations/:id/sas`) serves `cleaning.guestReminder`: `true` when the
   cleaning is included **and** the reservation's channel is not Airbnb; `false` otherwise.
2. The channel test is `isChoreFreeChannel(platform)` (was `isAirbnbChannel` until rule 8) —
   case-insensitive, trimmed, on the recorded `platform` value. It applies to **every** Airbnb reservation, whatever its booking date (arbitrated by
   Adrien on 2026-10-26: the listings were rewritten the same day, a date cut would only keep a reminder
   the listing no longer announces).
3. The client shows the « vaisselle faite et rangée, poubelles vidées » reminder (ménage page and recap)
   only when `cleaning.guestReminder` is `true`. It no longer derives it from `cleaning.included`.
4. Every other channel (direct, Lodgify, Booking, Gîtes de France, GreenGo, Abracadaroom…) keeps the
   reminder exactly as today.
5. Nothing else in the SAS changes: an Airbnb stay with the cleaning included still hides the ménage
   page; an Airbnb stay without it still gets the ménage offer page.

### Added after review (2026-10-26)

6. **No written chore request to an Airbnb guest.** The e-mail context counts a free cleaning line
   (« Frais de ménage (Airbnb) », matched by `isCleaningOption` as the SAS does) as a booked ménage, so
   the J-2 says « le ménage est pour nous » / « vous avez choisi l'option ménage ». On an Airbnb stay
   without any cleaning line, the J-2 cleaning paragraph is empty and the J-1 `hasCleaningOption` flag is
   true, so neither mail says the ménage is « à votre charge ».
7. **No ménage billed at an Airbnb departure.** The SAS read serves `cleaning.billableAtDeparture`
   (`false` on Airbnb, or when the cleaning is included); the departure SAS drops its « Le ménage a-t-il
   été fait correctement ? » page and its « Ménage de fin de séjour » line then. The departure commit
   drops that line server-side on an Airbnb stay whatever the client sends — Airbnb forbids fining a
   guest for a chore.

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
| `server/src/domains/calendar/utils/` | `server/src/domains/calendar/utils/platformNameFormat.js` | T | `isChoreFreeChannel` / `setChoreFreeChannels` / `refreshChoreFreeChannels`, next to `isDirectChannel` (rules 2, 8). |
| `server/src/domains/emails/utils/` | `server/src/migrations/platformSlugDedupMigration.js` | T | Merges `countsAsDirect` and `forbidsGuestChores` across duplicates (rule 9). |
| `server/src/domains/emails/utils/` | `server/src/migrations/choreFreeChannelsMigration.js` | C | The column on every boot; the one-shot `chore_free_channels_v1` (rule 9). |
| `server/src/database.js` | — | T | Runs the column + migration after the productisation block, then fills the cache. |
| `server/src/domains/calendar/models/` | `server/src/domains/calendar/models/platformsModel.js` | T | `choreFreeIds`, `setForbidsGuestChores`, `refreshChoreFreeChannels`; `listSettings` serves `forbidsGuestChores`. |
| `server/src/domains/calendar/controllers/` | `server/src/domains/calendar/controllers/platformsController.js` | T | `PUT /api/platforms/settings` accepts `forbidsGuestChores` (never on an own channel) and refreshes the cache. |
| `server/src/plugins/sas/` | `server/src/plugins/sas/controller.js` | T | `getSas` serves `cleaning.guestReminder` (rule 1) and `cleaning.billableAtDeparture` (rule 7). |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | `planDepartureSas` drops the « Ménage de fin de séjour » line on a chore-free channel (rule 7). |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailContextBuilder.js`, `server/src/domains/emails/utils/stayContentContext.js` | T | A free cleaning line counts as booked; no « à votre charge » on a chore-free channel (rule 6). |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/coreModules.json` | T | Exposes the new names of `platformNameFormat` and `platformsModel`. |
| `server/src/tests/` | `server/src/tests/airbnb-no-checkout-chores.unit.test.js` | C | Rules 2, 6, 7 (commit), 8, 9. |
| `server/src/tests/` | `server/src/tests/platform-chore-free-setting.unit.test.js` | C | Rule 8 through the settings controller. |
| `server/src/plugins/sas/tests/` | `server/src/plugins/sas/tests/sas-chore-free-channel.unit.test.js` | C | Rules 1, 4, 5, 7 (read) and the null-platform edge case. |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/plugins/sas/` | `client/src/plugins/sas/ReservationSasDialog.jsx` | T | Reminder gated on `data.cleaning.guestReminder` (rule 3); departure ménage page gated on `billableAtDeparture` (rule 7 — the departure recap lines are priced by the server). |
| `client/src/plugins/sas/__tests__/` | `client/src/plugins/sas/__tests__/ReservationSasDialog.airbnb-chores.test.jsx` | C | Chore-free recap without reminder, other channel with it, departure without the ménage page. |
| `client/src/plugins/sas/__tests__/` | `client/src/plugins/sas/__tests__/ReservationSasDialog.arrival.test.jsx` | T | The reopen case that expects the reminder now serves `guestReminder: true`. |
| `client/src/pages/settings/` | `client/src/pages/settings/PlatformsSettingsPage.jsx` | T | « Sans corvées » column (table) / « Sans corvées de départ » switch (cards), « — » on an own channel (rule 8). |
| `client/src/pages/settings/__tests__/` | `client/src/pages/settings/__tests__/PlatformsSettingsPage.chore-free.test.jsx` | C | The switch reads, saves, and is absent on `direct`. |

**Component reuse declaration:** no component created or consumed beyond the existing SAS dialog.

### 4.3 API contract

| Method | Endpoint | Response change |
|---|---|---|
| GET | `/api/reservations/:id/sas` | `cleaning` gains `guestReminder` and `billableAtDeparture` (booleans). Additive. |
| GET / PUT | `/api/platforms/settings` | each row gains `forbidsGuestChores` (boolean; `null` on an own channel). Additive. |

---

## 5. Data model

- `platforms.forbidsGuestChores INTEGER NOT NULL DEFAULT 0` (rule 8), added on boot when missing.
- `migrations` row `chore_free_channels_v1` (rule 9): ticks the existing Airbnb rows once. No data lost;
  a new database ticks nothing.

## 6. UI / UX

Arrival SAS, recap page, cleaning included:
- **Airbnb** → the line « Ménage inclus — rappeler au client : la vaisselle doit être faite et rangée, et
  les poubelles vidées. » is gone. Nothing replaces it.
- **Any other channel** → unchanged.

Same rule on the ménage page's « ✅ Le ménage est inclus. » variant. Text removal only: identical on
`xs`, `md` and `lg`. No `PageActionBar` (the SAS is a dialog).

Paramètres › Plateformes (rule 8): a last column « Sans corvées » with a switch per platform, « — » on
`direct` and on the platforms counted as a direct sale. On `xs`/tablet cards, a « Sans corvées de
départ » switch under « Compté comme vente directe », absent on an own channel. Saved with the page's
`PageActionBar`, like every other column.

## 7. Test plan

### Server unit tests
- [x] `airbnb-no-checkout-chores.unit.test.js` (6 tests; the 6th: the boot de-duplication keeps both switches) — `isChoreFreeChannel` case/whitespace
  (rules 2, 8), nothing forbidden when nobody ticked (rule 8), migration once (rule 9), e-mails (rule 6),
  departure commit guard (rule 7).
- [x] `platform-chore-free-setting.unit.test.js` (4 tests) — rule 8 end to end: `listSettings` (`null` on
  `direct`), a save ticks and the cache follows, a save on `direct` is ignored, a ticked platform later
  counted as a direct sale is no longer chore-free and is not written.
- [x] `plugins/sas/tests/sas-chore-free-channel.unit.test.js` (5 tests) — chore-free + included →
  `guestReminder: false`; Booking + included → `true`; chore-free + not included → `false`; null
  platform + included → `true`; departure `billableAtDeparture` (rule 7).

### Client unit tests
- [x] `ReservationSasDialog.airbnb-chores.test.jsx` (3 tests) — Airbnb departure skips the ménage page (rule 7), plus — recap with `guestReminder: false` shows no
  reminder; with `true` shows it.
- [x] Existing `ReservationSasDialog.arrival.test.jsx` stays green.
- [x] `PlatformsSettingsPage.chore-free.test.jsx` (1 test) — rule 8.

Full suites on 2026-10-26 after review: server 4 983/4 983, client 1 481/1 481.

### Manual UI verification
- [x] Arrival SAS on an Airbnb Gîte stay with « Frais de ménage (Airbnb) » 108 € → `guestReminder: false`,
  recap without the reminder (dev copy, 2026-10-26; the live fee is now 122 €, same custom-line path).
- [x] Arrival SAS on a Booking stay with the ménage → recap with the reminder.
- [x] Mobile width (390px): recap without the reminder, no horizontal scroll.

## 8. Out of scope

- The **sign inside the Gîte** (« petite affiche » the J-2 e-mail mentions for stays without the
  ménage): physical, Adrien's to rewrite.
- Prices: the Airbnb cleaning fees are set in the Airbnb console, not by GuestFlow.

## 9. Open questions

- Q: For an Airbnb stay with the cleaning included, which reminder at the SAS — the allowed list, or
  none?
  - A (2026-10-26, Adrien): **none** for Airbnb; the other channels keep today's reminder.
