# Hourly resource — the weekend window is a setting

| Field | Value |
|---|---|
| **Status** | Approved |
| **Branch** | `feature/hourly-weekend-window` |
| **Created** | 2026-12-07 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

Summary for the decision: `docs/specs/2026-12-07-hourly-weekend-window.html`.

---

## 1. Context

`specs/gift-vouchers/gift-voucher-week-weekend-and-print.md` rule 6 gave the outside customer of an
hourly resource a `week` and a `weekend` price grid, and fixed in code what the weekend is: Friday from
the resource's evening switch (`hourlyEveningStart`), all Saturday, all Sunday, all of a French public
holiday, and the eve of a public holiday from the evening switch.

On the nordic bath the evening switch is 20:00, so the weekend starts on Friday at 20:00. The owner
wants it to start on Friday at **17:00** and run to Sunday included — without moving the evening rate,
which must stay at 20:00. The two times are welded together in `periodOf` (`hourlyPricing.js`), so the
change cannot be made by a setting today; and the sentences that tell the customer what « week » and
« week-end » mean (resource editor, voucher hints FR/EN, plugin changelog) are written by hand from the
same assumption.

The owner also asked that this kind of rule be editable in GuestFlow, and that **sessions already
booked are not touched**.

## 2. Goal

- The weekend of an hourly resource is a **window of the week** set on the resource — start day and
  time, end day and time — plus a « jours fériés » switch. The nordic bath gets Friday 17:00 →
  Sunday 24:00, holidays on.
- The evening switch stays the evening switch: band (day / evening) and period (week / weekend) are
  two independent axes.
- Every session already booked, every order not yet paid and every voucher already sold keeps the
  weekend it was sold with, until the session is moved.
- Every sentence that describes the weekend is written by the server from the window.

## 3. Functional rules

### 3.A The window

1. **An hourly resource carries a weekend window**: `startDay` (0 = Sunday … 6 = Saturday),
   `startTime` (`HH:MM`), `endDay`, `endTime` (`HH:MM`, `24:00` allowed and meaning « end of that
   day »), `holidays` (boolean). The window may wrap over the end of the week (Saturday 12:00 →
   Monday 10:00 is valid).
2. **Validation** (server, authoritative): days are integers 0–6; times are `HH:MM` on the
   resource's slot step (30 min), `startTime` in `00:00`–`23:30`, `endTime` in `00:30`–`24:00`; the
   window is not empty and shorter than a full week (start ≠ end). Refusals, under the field:
   « Heure invalide : une demi-heure pleine est attendue (ex. 17:00). » · « Le week-end doit durer
   moins d’une semaine : le début et la fin sont identiques. »
3. **The period of a slice** (replaces rule 6 of the week-weekend spec for the outside grid): a slice
   starting at minute `t` of `date` is `weekend` when
   - its weekday-and-time position falls in `[start, end)` of the window, or
   - `holidays` is on and `date` is a French public holiday (all day), or
   - `holidays` is on, `date` is the day before a public holiday and `t ≥ startTime` — the eve is
     played like the window's first day. When `startTime` is `00:00` the eve is not concerned (the
     window then starts on a whole day, and its eve has no part of it).
   Otherwise `week`. The band of the slice is still decided by `hourlyEveningStart` alone.
4. **Guests are untouched** (week-weekend rule 7 stands): the window applies to the outside grid only.
5. **A dateless quote** (campaign preview, giver's price) still receives an explicit `period`
   (week-weekend rule 8); the window plays no part in it.

### 3.B Nothing already sold moves

6. **A booking carries the window it was priced with** (`resource_bookings.weekendWindow`, a JSON
   snapshot of rule 1). It is written when the booking is made or moved (a new date or start), at
   the same moment as `engineRated` (week-weekend rule 29), and read whenever the booking is priced
   again (preview, save that does not move it, invoice, fiche, SAS). A save that does not move the
   session never rewrites it.
7. **A moved session takes the window in force** at the time of the move, like the rest of its price
   path. The SAS and the fiche show the new price as they do today.
8. **An order not yet paid** (`resource_session_orders`) keeps the price it was shown: its hold
   booking carries the snapshot of rule 6.
9. **A voucher carries the window it was sold with** (`contents.resource.weekendWindow`). Using it
   (slots, supplement tag and amount, booking) judges the period of the chosen slot with that window;
   the booking it creates carries the same snapshot. A week voucher sold before the change therefore
   books Friday 17:00–20:00 without the weekend supplement.
10. **Migration — nothing changes on the day of the update.**
    - Each hourly resource gets the window that reproduces rule 6 of the week-weekend spec: Friday
      at its `hourlyEveningStart` → Sunday 24:00, holidays on; a resource with no evening switch gets
      Saturday 00:00 → Sunday 24:00, holidays on.
    - Every existing `resource_bookings` row of an hourly resource gets that same window as its
      snapshot; every sold voucher of a resource campaign gets it in `contents.resource`.
    - Moving the bath to Friday 17:00 is a setting change made **after** installation (rule 11): it
      then applies to every new booking, order and voucher only.

### 3.C The setting and the words

11. **« Week-end » in the resource editor**, under the « Prix pour les extérieurs » grid (shown when
    the resource is « vendable hors séjour »): « Du » [day select] [time] « au » [day select]
    [time], and a checkbox « Jours fériés et leur veille ». Under it, the server's sentence
    (rule 12). Saved with the resource's other prices (`PageActionBar` Save / Cancel). A note:
    « Les séances déjà réservées et les bons déjà vendus gardent la règle avec laquelle ils ont été
    vendus. »
12. **The server writes every sentence about the window**, FR and EN, from one function
    (`weekendWindowText`):
    - editor line, e.g. « Week-end : du vendredi 17:00 au dimanche soir, et les jours fériés (dès
      17:00 la veille). »;
    - the voucher period hints (week-weekend rule 11), per band, e.g. day band week: « Semaine : du
      lundi au vendredi avant 17:00, hors jours fériés. Utilisable le week-end avec un supplément. »;
      evening band week: « Semaine : du lundi au jeudi en soirée, hors jours fériés et leur veille.
      Utilisable le week-end avec un supplément. »;
    - the hints follow the **current** window: they describe what a new voucher buys.
    `HourlyPriceGrids`' hardcoded `WEEKEND_RULE` and `offerService`/`publicTextsEn` `PERIOD_HINTS`
    are removed.
13. **Mobile**: the two « Du » / « au » lines stack, each a full-width day select and a time field
    (16 px font, no zoom); the checkbox and the sentence follow.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | Responsibility |
|---|---|---|
| database | `database.js` | Adds `hourlyWeekendWindow TEXT` to `resources`, next to the weekend rate columns (rule 1). |
| plugin migrations | `plugins/hourly-resources/migrations.js` | v20: fills each hourly resource's window from its evening switch, adds `resource_bookings.weekendWindow` and fills existing rows (rule 10). |
| plugin migrations | `plugins/gift-vouchers/migrations.js` | Writes the legacy window into `contents.resource` of every sold resource voucher (rule 10). |
| plugin pure module (new) | `plugins/hourly-resources/weekendWindow.js` | `normalizeWindow`, `validateWindow`, `legacyWindow(eveningStart)`, `periodOf(date, t, window)`, `weekendWindowText(window, { lang, band })` — rules 1–3, 12. Uses `utils` French public holidays. |
| plugin pricing | `plugins/hourly-resources/hourlyPricing.js` | `normalizeConfig` takes `weekendWindow` instead of the evening clock for the period; `gridAt` calls the new `periodOf`. Old `periodOf`/`isEveOfPublicHoliday` move into `weekendWindow.js`. |
| plugin pricing | `plugins/hourly-resources/bookingPricing.js`, `sessionQuote.js`, `outsideOffer.js` | Pass the window to the engine: the booking's snapshot when it has one (rule 6), the voucher's (rule 9), the resource's otherwise. |
| plugin model | `plugins/hourly-resources/bookingsModel.js` | Writes `weekendWindow` when a booking is made or moved, reads it in `breakdownOf` (rules 6–8). |
| plugin validation | `plugins/hourly-resources/index.js` | Validates the window in the resource's price check (rule 2). |
| plugin vouchers | `plugins/gift-vouchers/offerService.js`, `useService.js`, `publicTextsEn.js` | Snapshot at sale; use with the voucher's window; hints from `weekendWindowText` (rules 9, 12). |
| model | `models/resourcesModel.js` | Reads/writes `hourlyWeekendWindow` in the guarded weekend group. |
| manifest | `plugins/hourly-resources/manifest.json`, `plugins/gift-vouchers/manifest.json` | Version bumps, French changelog, required SDK. |

### 4.2 Client side (`client/src/`)

| Layer | File | Responsibility |
|---|---|---|
| plugin component (new, generic) | `plugins/hourly-resources/WeekendWindowField.jsx` | Day selects + time fields + holidays checkbox + server sentence + note (rules 11, 13). Generic within the plugin: any hourly resource. |
| plugin component | `plugins/hourly-resources/HourlyPriceGrids.jsx` | Drops `WEEKEND_RULE`, renders `WeekendWindowField` under the outside grid. |

Consumes `FieldNote` (SDK). No business rule on the client: the sentence comes from the server
(`weekendText` in the resource payload, recomputed by the existing price preview call).

### 4.3 API contract

- `GET/PUT /api/resources/:id`: `hourlyWeekendWindow: { startDay, startTime, endDay, endTime, holidays }`;
  the GET adds read-only `weekendText` (rule 12). A refused window → 400 with `{ errors: { hourlyWeekendWindow: "…" } }`.
- Public offer / voucher endpoints: unchanged shapes, `hint` now generated.

## 5. Data model

- `resources.hourlyWeekendWindow TEXT` (JSON, rule 1) — filled by migration v20, never empty for an
  hourly resource afterwards.
- `resource_bookings.weekendWindow TEXT` (JSON snapshot) — filled for every existing row of an hourly
  resource; written on make/move.
- `gift_vouchers.contents` → `resource.weekendWindow` added to sold resource vouchers.
- **Migration note** for the changelog: no price changes on update; the bath's 17:00 is set afterwards.

## 6. UI / UX

See rule 11–13 and the interactive summary. Desktop: one row « Du [vendredi ▾] [17:00] au
[dimanche ▾] [24:00] », checkbox, sentence, note. Phone: stacked.

## 7. Test plan

### Server unit tests (`server/src/tests/hourly-weekend-window.unit.test.js`)
- `periodOf`: Friday 16:30 week / 17:00 weekend; Sunday 23:30 weekend; Monday 00:00 week; window
  wrapping Saturday 12:00 → Monday 10:00; holiday all day; eve from `startTime`; eve not concerned
  when `startTime` is 00:00; holidays off.
- Band and period independent: Friday 17:00–20:00 = weekend day rate, 20:00+ = weekend evening rate.
- `legacyWindow` reproduces the old `periodOf` over every slot of a year (property test against a
  frozen copy of the old function).
- Validation refusals (rule 2).
- A booking with a snapshot keeps its price after the resource's window changes; moved → new window.
- A voucher sold under the legacy window books Friday 18:00 with no weekend supplement; a new one gets it.
- Migration v20 idempotent; fills resources, bookings and vouchers.
- `weekendWindowText` FR/EN for the bath window, the legacy window, a wrapping window.

### Manual UI verification
- Resource editor at 1280 / 900 / 390: set Friday 17:00, see the sentence; refusal on start = end.
- Site bath page: a Friday 17:30 slot shows the weekend price; voucher hints read the new window.
- An existing booking on a coming Friday 18:00 keeps its price on the fiche.

## 8. Out of scope

- Guests' prices (one price every day, unchanged).
- Several windows per week, or seasonal windows.
- Changing the evening switch or any rate.

## 9. Open questions

- Resolved 2026-12-07 (owner): setting on the resource; start and end day+time editable; holidays
  kept, the eve from the window's start time; bookings, orders and vouchers frozen until moved.
- Resolved 2026-12-07 (owner): times on the full half hour (rule 2), like the bath's slots.
- Resolved 2026-12-07 (owner): the bath is set to Friday 17:00 → Sunday 24:00, holidays on, by
  Claude through the API right after the release is installed (release queue), not by the
  migration (rule 10).
