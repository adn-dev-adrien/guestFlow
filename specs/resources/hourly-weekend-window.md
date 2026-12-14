# Hourly resource — the weekend window is a setting

| Field | Value |
|---|---|
| **Status** | Implemented |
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
2. **Validation** (server, authoritative): days are integers 0–6; times are `HH:MM` on a whole
   half hour (owner, 2026-12-07 — whatever the resource's slot length), `startTime` in `00:00`–`23:30`, `endTime` in `00:30`–`24:00`; the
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
   snapshot of rule 1). It is written when the booking is made, and replaced only when its
   **date or start** changes. A save that changes only the end, the offered minutes, the lodging or
   the party re-prices the booking (as week-weekend rule 29 says) but keeps its window. It is read
   whenever the booking is priced again: preview, save, invoice, and the « what is it worth now »
   reads of the fiche and the SAS (the visit document's session line). The window is an internal
   argument of the booking model, never read from a request body.
7. **A moved session takes the window in force** at the time of the move, like the rest of its price
   path. The SAS and the fiche show the new price as they do today.
8. **An order not yet paid** (`resource_session_orders`) keeps the price it was shown: the order
   itself carries the snapshot (`resource_session_orders.weekendWindow`, written when it is made),
   the payment prices and books it with it, and the booking it creates carries the same snapshot as
   rule 6. (The slot hold is a table of its own with no price: the order is what the payment reads.)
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
      lundi au vendredi avant 17:00, hors jours fériés et leur veille. Utilisable le week-end avec un
      supplément. » (the eve is named in the day hint when the window starts inside the day band);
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
| database | `server/src/database.js` | Adds `hourlyWeekendWindow TEXT` to `resources`, next to the weekend rate columns (rule 1). |
| plugin migrations | `server/src/plugins/hourly-resources/migrations.js` | v20 `hourly_weekend_window_v20`: fills each hourly resource's window from its evening switch, adds `resource_bookings.weekendWindow` and `resource_session_orders.weekendWindow` and fills the existing rows (rule 10). |
| plugin migrations | `server/src/plugins/gift-vouchers/migrations.js` | v8 `gift_vouchers_weekend_window_v8`: writes the legacy window into `contents.resource` of every sold resource voucher and order (rule 10). |
| plugin pure module (new) | `server/src/plugins/hourly-resources/weekendWindow.js` | `normalizeWindow`, `validateWindow`, `legacyWindow(eveningStart)`, `windowOf(resource)`, `periodOf(date, t, window)`, `weekendWindowText(window, { lang, band, period, eveningStart })`, `describeWindow` / `describeRequest` (the editor's call) — rules 1–3, 12. Holds the French public holidays helpers (`isPublicHoliday`, `isEveOfPublicHoliday`) moved from `server/src/plugins/hourly-resources/hourlyPricing.js`, which re-reads them from here. |
| plugin pricing | `server/src/plugins/hourly-resources/hourlyPricing.js` | `normalizeConfig` takes `weekendWindow` (none → the legacy window of the evening switch); `gridAt` calls the new `periodOf`; an off-grid session is also cut at the window's start and end. The old `periodOf` is gone. |
| plugin pricing | `server/src/plugins/hourly-resources/bookingPricing.js`, `server/src/plugins/hourly-resources/sessionQuote.js`, `server/src/plugins/hourly-resources/outsideOffer.js` | `rateConfigOf` hands the resource's window (`windowOf`) to the engine; `quoteSession` prices a session carrying `weekendWindow`; `outsideOffer.quote` / `bookOutside` take the voucher's or order's `weekendWindow`, and the offer answers `weekendWindow({ resourceId })` / `weekendText({ resourceId, band, period, lang })` (optional members, no SDK change). |
| plugin model | `server/src/plugins/hourly-resources/bookingsModel.js` | Writes `weekendWindow` when a booking is made or moved (same moment as `engineRated`), reads it in `breakdownOf` (rules 6–8). |
| plugin model | `server/src/plugins/hourly-resources/sessionOrdersModel.js`, `server/src/plugins/hourly-resources/publicSessionService.js` | The order stores the window it was priced with; `paid()` re-composes and books with it (rule 8). |
| plugin validation | `server/src/plugins/hourly-resources/resourceRates.js` | Validates the window a save carries (rule 2), error pinned on `hourlyWeekendWindow`. |
| plugin route | `server/src/plugins/hourly-resources/index.js` | `POST /api/resources/weekend-window` (read-only): the sentence and the refusal of a window, as the editor is typed in (rules 11–12). |
| plugin vouchers | `server/src/plugins/gift-vouchers/offerService.js`, `server/src/plugins/gift-vouchers/useService.js`, `server/src/plugins/gift-vouchers/publicTextsEn.js` | Snapshot at sale; use with the voucher's window; hints from the offer's `weekendText` (FR in `hint`, EN riding non-enumerably on the period for `localize`) — rules 9, 12. |
| model | `server/src/domains/catalogue/models/resourcesModel.js` | Reads/writes `hourlyWeekendWindow` (JSON ⇄ object) in its own guarded group. |
| manifest | `server/src/plugins/hourly-resources/manifest.json` (1.23.0), `server/src/plugins/gift-vouchers/manifest.json` (1.17.0) | Version bumps, French changelog, required SDK unchanged. |

### 4.2 Client side (`client/src/`)

| Layer | File | Responsibility |
|---|---|---|
| plugin component (new, generic) | `client/src/plugins/hourly-resources/WeekendWindowField.jsx` | Day selects + time fields + holidays checkbox + server sentence + note (rules 11, 13). Generic within the plugin: any hourly resource. |
| plugin component | `client/src/plugins/hourly-resources/HourlyPriceGrids.jsx` | Drops `WEEKEND_RULE`, renders `WeekendWindowField` under the outside grid. |
| plugin form | `client/src/plugins/hourly-resources/hourlyPriceForm.js` | Carries `hourlyWeekendWindow` through `fromItem` / `payload` (sent only once the editor holds one). |
| service | `client/src/services/catalogueApi.js` | `describeResourceWeekendWindow(body)` → `POST /api/resources/weekend-window`. |

Uses no new SDK export (`api`, `FieldNote` are already there). No business rule on the client: the
sentence and the refusal come from the server on every change.

### 4.3 API contract

- `GET/PUT /api/resources/:id`: `hourlyWeekendWindow: { startDay, startTime, endDay, endTime, holidays }`
  (`null` on a resource that has none stored; the server then reads the legacy window of its evening
  switch). A refused window → the resource save's usual 400 with a detail on the field
  `hourlyWeekendWindow`.
- `POST /api/resources/weekend-window` (read-only; body `{ hourlyWeekendWindow?, hourlyEveningStart? }`)
  → `{ window, text, error }`: the window in force (the legacy one when none is given), its sentence
  (rule 12) and the refusal sentence of rule 2, or `null`. A body of the wrong shape → 400.
  *Deviation from the first draft:* the sentence is not a `weekendText` member of the resource GET —
  the editor needs it for a draft that is not saved yet, so one call answers both.
- Public offer / voucher endpoints: unchanged shapes, `hint` now generated.

## 5. Data model

- `resources.hourlyWeekendWindow TEXT` (JSON, rule 1) — filled by migration v20 for every resource
  that existed then. A resource made hourly later stores none until its window is saved from the
  editor; meanwhile it reads `legacyWindow(hourlyEveningStart)` (the editor shows that window).
- `resource_bookings.weekendWindow TEXT` (JSON snapshot) — filled for every existing row of an hourly
  resource; written on make/move.
- `resource_session_orders.weekendWindow TEXT` (JSON snapshot) — written when the order is made (rule 8).
- `gift_vouchers.contents` → `resource.weekendWindow` added to sold resource vouchers.
- **Migration note** for the changelog: no price changes on update; the bath's 17:00 is set afterwards.

## 6. UI / UX

See rule 11–13 and the interactive summary. From `sm`: two lines, « Du [vendredi ▾] [17:00] » then
« au [dimanche ▾] [24:00] » (the resource editor is a side drawer: one row overflowed it at 1280 and
900 px), checkbox, sentence, note. Phone: every control stacked at full width.

## 7. Test plan

### Server unit tests — 21 new
`server/src/tests/hourly-weekend-window.unit.test.js` (17; the suites that read a plugin folder live in that plugin's `tests/`, so the voucher and order cases are in two sibling files):
- `periodOf`: Friday 16:30 week / 17:00 weekend; Sunday 23:30 weekend; Monday 00:00 week; window
  wrapping Saturday 12:00 → Monday 10:00; holiday all day; eve from `startTime`; eve not concerned
  when `startTime` is 00:00; holidays off; an unreadable date or window is week.
- Band and period independent: Friday 17:00–20:00 = weekend day rate, 20:00+ = weekend evening rate;
  an off-grid session is cut where the window starts.
- `legacyWindow` reproduces the old `periodOf` over every half hour of a year for five evening
  switches (property test against a frozen copy of the old function), and the legacy window of a resource.
- Validation refusals (rule 2), and the resource save's check; the editor's call (`describeWindow`,
  `describeRequest`: 400 on a body of the wrong shape).
- Migration v20 idempotent, fills resources, bookings and orders, never rewrites a snapshot.
- `weekendWindowText` FR/EN for the bath window, the legacy window, a wrapping window; the voucher hints per band and period.

`server/src/plugins/gift-vouchers/tests/hourly-weekend-window.vouchers.unit.test.js` (2):
- A booking and a voucher sold under the legacy window keep it after the window changes (Friday 18:00,
  no weekend supplement, the booking a voucher creates carries the voucher's window); a new voucher
  gets the supplement; a moved booking takes the new window; the offer's hints, FR and EN, follow the
  window and the answer's shape is unchanged.
- The vouchers migration fills sold vouchers and orders, once.

`server/src/plugins/hourly-resources/tests/hourly-weekend-window.orders.unit.test.js` (2):
- An order keeps its window and its price until it is paid; an order made after the change takes the new window.

Existing suites updated: `hourly-weekend-rates`, `hourly-booking-pricing-invariants` (`periodOf` takes a window),
`gift-voucher-period-hint-holidays`, `gift-voucher-period-redemption`, `gift-voucher-campaign-orders`,
`gift-voucher-campaign-migration`, `phase-3c-hourly`, `resource-booking-holds`, the route census; the
gift-voucher fixture now hands the shop the resource plugin's own offer.

### Client tests — 4 new
`client/src/plugins/hourly-resources/__tests__/WeekendWindowField.test.jsx`: the stored window fills
the lines, the sentence and the note; no window yet → the server's; typing hands the whole window back
with nothing computed; the server's refusal and the save's refusal. `HourlyPriceGrids.test.jsx` and
`HourlyPriceGrids.layout.test.jsx` read the week-end line from the server's answer.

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
