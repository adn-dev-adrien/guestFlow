# Option prices by moment — day / evening, week / weekend

- **Status:** Implemented
- **Date:** 2026-12-15
- **Domain:** options (amends `per-property-option-prices`, `option-planning-card`, `bathrobe-stay-option`, `gift-voucher-week-weekend-and-print`)
- **Summary for decision:** `docs/specs/option-day-evening-prices.html`

## 1. Context

The nordic bath is priced by moment: a day and an evening rate split at a switch time, and, for outside
customers, a week and a weekend grid bounded by a weekend window
(`server/src/plugins/hourly-resources/hourlyPricing.js`, `server/src/plugins/hourly-resources/weekendWindow.js`).
An option has one price (plus a per-property override). To charge a platter more in the evening, the
operator created a second article (« Plateau en soirée »): two catalogue rows, two lines to keep in step,
and the guest can pick the wrong one.

Separately, the option editor shows a « Peignoir » switch in « Général » on **every** option (drinks,
meals…), although one article at most can be the bathrobe (`specs/linen/bathrobe-stay-option.md` rule 1).

## 2. Goal

1. An option can carry **four prices** — Journée / Soirée × Semaine / Week-end — and the price charged
   follows the moment the option is consumed: the bath session it is sold with, or the serving time of its
   planning card on a stay.
2. The « Peignoir » switch leaves « Général » for a « Linge » section.

## 3. Functional rules

### 3.A Configuration

1. A switch « Prix selon le moment » in « Logements et prix ». Off (default, every existing option): nothing
   changes. On: a grid replaces « Prix de base » — rows « Journée » / « Soirée », columns « Semaine » /
   « Week-end ». Turning it on starts the four cells from the base price. Every cell is required, ≥ 0,
   comma accepted, cents shown on two digits; a refusal is drawn under its cell.
2. Offered only for the price types billed per unit or per person: « Prix fixe », « Par personne », and any
   option with a planning card (billed per occurrence). Not for « Par jour », « Par personne / jour »,
   « Dégressif participants », « % du montant du séjour », « Gratuit » (no single moment to read). The server
   refuses the switch on another type (422 on `momentPricing`); the client hides it.
3. **The clock (where evening and weekend start)** — *(A1, Adrien 2026-12-15)* the option follows
   the clock of one hourly resource chosen in a field « Horaires du » (default: the only hourly resource
   when there is one — what the field shows is what is saved): its evening switch (`hourlyEveningStart`) and its weekend window
   (`hourlyWeekendWindow`). One clock for the bath and its platter: an evening session never gets a day
   platter. The band follows the session's own rule: an evening only when the switch falls strictly inside
   the opening hours.
4. **Per-property prices** — *(A2, Adrien 2026-12-15)* with the switch on, the « Prix » column of the
   property table disappears; the four prices apply on every proposed property (« Proposée », « Inclus »,
   « Offert » stay). Stored per-property prices are kept, unused, and come back if the switch is turned off.

### 3.B Which price is charged

5. **Sold with a bath session** (site booking, gift voucher and its add-ons, « Mon bain », guest-app shop
   for a session, outside-booking SAS, an option of a stay attached to a session): the band of the
   **session's start** (day before the switch, evening from it) and the period of the session (the
   window stored on the booking/order — `resource_bookings.weekendWindow`,
   `resource_session_orders.weekendWindow` — so a moved window does not re-price a sold session).
6. **Planning card on a stay**: each occurrence is priced at its own date and time (an occurrence at 12:30 a
   Saturday = Journée · Week-end). A line with 2 lunches and 1 dinner reads « 2 × 12,00 € · 1 × 18,00 € ».
7. **Anything else** (a stay option without card or session, an occurrence not yet planned — « à
   planifier »): the « Journée · Semaine » price. The fiche says which moment was used
   (« Journée · semaine (à planifier) »); planning the occurrence re-prices it.
8. **Gift voucher — exactly the bath's logic** *(A3, Adrien 2026-12-15: « il faut que ça suive exactement
   la même logique que la tarification du bain »)*. A voucher always has a band and a period. Its options
   and add-ons are valued at the voucher's band and period, like its session: that is part of the value it
   covers (`specs/gift-vouchers/gift-voucher-week-weekend-and-print.md` rule 14). At use, the options are
   priced at the slot's band and period and join the session in the one comparison of rules 15-17: the
   slot's total (session + options) against the voucher's reference gives the same tags (« Inclus »,
   « + x € », « Inclus · boisson offerte », « Inclus · 2 h + boisson offerte »), the same supplement line
   and cause (« Supplément soirée » / « week-end » / « soirée week-end », judged on the session and the
   options together), the same free drink and the same « Écart de créneau » trace. Never a second
   supplement line for the options.
9. Locked lines are never re-priced: a stored occurrence keeps its unit price; a stored outside line keeps
   `unitPrice` / `catalogueCents`; a frozen voucher keeps its lines. Changing the grid only affects new
   sales and occurrences added or moved afterwards.
10. Display *(A4, Adrien 2026-12-15)*: one line per option; when its occurrences differ in price, the
    detail under the line (fiche, devis PDF) groups them by price — GuestFlow issues no stay invoice and the
    guest app lists no sold stay line, so neither has a line to carry it:
    « 3 × 12,00 € · 1 × 18,00 € ».

10 bis. **A price shown before the moment is known** *(Adrien, 2026-12-15)*. A list of options offered
    before the slot is chosen (site booking, « Mon bain », guest-app shop) shows « dès <lowest of the four
    prices> » for a moment-priced option; once the slot is chosen, every figure shown is the exact price of
    that slot's band and period. A gift voucher campaign has its band and period: its options are shown at
    that band and period (a day voucher shows the Journée price, a weekend voucher the Week-end price), and
    follow the period the buyer picks when the campaign offers both. Never a figure the guest will not pay.

### 3.C The bathrobe switch

11. « Peignoir » leaves « Général ». A section « Linge » is listed for **every** option when the `linen`
    plugin is active (already listed for linen articles); it holds the switch « Peignoir » with its note.
    Without the linen plugin, the switch is not shown (the bathrobe is a linen article: no laundry, no
    stock, no meaning). Its rules (one article at most, per unit, no planning card) are unchanged.
    Amends `specs/linen/bathrobe-stay-option.md` rule 1 (« switch « Peignoir » in the option editor » →
    « in its « Linge » section »).

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | Responsibility |
|---|---|---|
| model | `server/src/domains/catalogue/models/optionsModel.js` | Read/write `momentPricing`, `momentPrices`, `momentClockResourceId` (the plain `price` follows the Journée · Semaine cell); per-property price ignored in `listForProperty`; `hourlyResourceIds()` for the validation. |
| model | `server/src/domains/reservations/models/settingsProviderModel.js`, `server/src/domains/reservations/models/stayFactsModel.js`, `server/src/domains/catalogue/models/propertiesModel.js` | Rule 4: the per-property price is read only while the switch is off (its free units stay). |
| port | `server/src/domains/reservations/ports/settingsProvider.js`, `server/src/domains/reservations/ports/catalogueProvider.js` | Same rule for the `articles` layer and `optionPriceOverride`. |
| util | `server/src/domains/catalogue/utils/optionValidation.js` | Rules 1-3: allowed price types, four cells required ≥ 0 with 2 decimals (comma accepted), known hourly resource; details on `momentPricing`, `momentPrices.<cell>`, `momentClockResourceId`. |
| util | `server/src/domains/catalogue/utils/optionMoment.js` | Pure: the cell of a moment, `momentPriceOf(row, moment)`, `momentOfOccurrence` (through the port), the French moment labels. |
| port | `server/src/domains/catalogue/ports/momentClockProvider.js` | The clock (evening switch, weekend window) as a port: declared by `hourly-resources` through `ctx.momentClock` (SDK 2.83.0), read by the catalogue and the pricing — below the plugin host. No clock (plugin off) → Journée · Semaine. |
| pricing | `server/src/domains/pricing/utils/pricing/articles/makeArticle.js` | The article's config carries the four prices and the clock's resource; its plain `price` is the Journée · Semaine one. |
| pricing | `server/src/domains/pricing/utils/pricing/articles/index.js` (`priceCard`) | Price each card occurrence at its own moment, store `unitPrice` per occurrence in `cardOccurrences` (the lock: an occurrence kept at the same date and time keeps it), free units taken on the first units, `priceDetail` / `priceMoment` on the line. |
| sale | `server/src/domains/payments/utils/standaloneSale.js` | `externalSale` lines take `moment: { band, period }`, set by the server that composes the line; the option is priced at that cell. |
| plugin | `server/src/plugins/hourly-resources/momentClock.js`, `server/src/plugins/hourly-resources/index.js` | The bath's clock (`momentOf`, `momentOfSession`) declared to the core; a stored session uses the window it was sold with. |
| plugin | `server/src/plugins/hourly-resources/publicSessionService.js`, `server/src/plugins/hourly-resources/visitModel.js`, `server/src/plugins/hourly-resources/sessionAccess.js`, `server/src/plugins/guest-app/controllers/bathSessionController.js` | Stamp the session's moment on the option lines (site order, fiche and mini SAS, « Mon bain »). |
| plugin | `server/src/plugins/hourly-resources/outsideOffer.js` | `quote` accepts the voucher's held options (`options: { referenceCents, slotCents, bandUp, periodUp }`) in the one reference / slot comparison. |
| plugin | `server/src/plugins/gift-vouchers/offerService.js`, `server/src/plugins/gift-vouchers/useService.js` | Voucher contents valued at the voucher's moment; at use, held options and add-ons priced at the slot's moment and joined to the comparison (rule 8); the campaign's add-on tables at its band, one per period it sells (`addOnsByPeriod`, rule 10 bis). |
| util | `server/src/shared/priceDetailText.js` | Rule 10: the one text of a `priceDetail` for every document. |
| util | `server/src/domains/payments/utils/addOnPricing.js`, `server/src/domains/emails/utils/suggestedArticles.js` | Rule 10 bis: `fromPrice` + lowest price before the slot; `{ moment }` for the exact cell. |
| util | `server/src/domains/devis/utils/devisPdf.js` | Rule 10: the detail after the option's name (FR / EN). |
| plugin | `server/src/plugins/guest-app/controllers/bathSessionController.js`, `server/src/plugins/guest-app/orderLabels.js` | Rule 10 bis: « Mon bain » shop at the session's price, « dès » words. |
| connector | `integrations/wordpress/guestflow-booking/assets/voucher-parts.js`, `integrations/wordpress/guestflow-booking/blocks/gift-voucher/view.js` | « dès » before a `fromPrice` add-on; the voucher's add-on table follows the period picked. |
| sdk | `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/version.js` | `ctx.momentClock(provider)`, SDK 2.83.0. |
| migration | `server/src/migrations/steps/sinceV4300.js`, `server/src/schema.sql` | Three columns, defaults off. |

Deviation from the first plan: the clock reaches the catalogue through the plugin SDK (`ctx.momentClock`) rather than a direct wiring by a composition root; no plugin file is imported by the core.

### 4.2 Client side (`client/src/`)

| Layer | File | Responsibility |
|---|---|---|
| page | `client/src/pages/options/OptionEditorPanel.jsx` | Switch « Prix selon le moment », grid, « Horaires du » field; « Peignoir » moved to the « Linge » section (listed for every option while `linen` is on). |
| page | `client/src/pages/options/optionForm.js` | Form fields, payload, mirrored checks, section of each error. |
| page | `client/src/pages/options/OptionPropertyTable.jsx` | Hide « Prix » when the switch is on (rule 4). |
| component | `client/src/components/MomentPriceGrid.jsx` | Generic 2 × 2 grid (rows Journée/Soirée, columns Semaine/Week-end), one cell per row on xs. Built alone: `HourlyPriceGrids` keeps its own layout (« 1re heure » / « Heures suivantes »), its cells are not shared. |
| component | `client/src/components/PricingSummary.jsx` | Print `priceDetail` and `priceMoment` of a line, as the server sends them (rules 7, 10). |

No price is computed on the client: the grid is edited, the server prices.
`docs/architecture/model.mjs` needs no entry: its component globs cover the new files.

### 4.3 API contract

- `GET/POST/PUT /api/options[/:id]`: `momentPricing` (bool), `momentPrices`
  (`{ weekDay, weekEvening, weekendDay, weekendEvening }`, euros), `momentClockResourceId` (int | null).
  422 details on `momentPricing`, `momentPrices.<cell>`, `momentClockResourceId`.
- Quote / sale lines: an option line may carry `moment: { band, period }` (outside) — set by the server
  from the session, never trusted from a public client.
- Option line payload: `priceDetail: [{ label, count, unitPrice }]` when occurrences differ (`count` in billed units); `priceMoment` (« Journée · semaine (à planifier) ») while the card is not planned. The words come from one server helper, `server/src/shared/priceDetailText.js` (`priceDetailText(priceDetail, formatMoney)` → « 3 × 12,00 € · 1 × 18,00 € »): the fiche prints the payload as it is, the devis PDF (French and English) appends the text after the option's name from the quote's `optionLines` (`server/src/domains/devis/utils/devisPdf.js`). The invoices GuestFlow issues (a bath session, a gift voucher — `hourly-resources/invoicing.js`, `gift-vouchers/invoicing.js`) and the guest app (shop, orders, « Mon bain ») only carry lines charged at one price (one session moment, one order): they have no grouped detail to print, and no stay invoice is rendered by GuestFlow. A surface that one day lists a stay's planning-card lines reads this same helper.
- Lists offered before a slot (rule 10 bis): `suggestedArticles.resolve` and `addOnPricing.addOn` flag a moment-priced option `fromPrice: true` with its lowest price (`unitCents` / `prices[].cents`); the site's session list (`resources()` of `server/src/plugins/hourly-resources/publicSessionService.js`, `addOns[]`) carries it, the WordPress connector prints « dès » before the figure. `addOnPricing.addOn(ref, maxQty, { moment })` answers the exact cell once the moment is known (the site's `/sessions/quote` already prices the extras at the session's moment). A voucher campaign's `addOns` are priced at its band and the cheapest period, `addOnsByPeriod: { week, weekend }` at each period it sells; `offer/price` takes the `period` and answers the same figure. The guest-app shop (`GET /shop` of « Mon bain ») lists each option at the engine's price for the session's slot; `priceLabel` reads « dès 22 € » / « from €22 » (`fromPrice: true`) only when no session can be read (demo).

## 5. Data model

- `options.momentPricing INTEGER NOT NULL DEFAULT 0`
- `options.momentPrices TEXT` (JSON, four cells, euros)
- `options.momentClockResourceId INTEGER` (→ `resources.id`, null when no hourly resource)
- `reservation_options.cardOccurrences` items gain `unitPrice` (stored at pricing, frozen when locked).
  `reservation_options.unitPrice` keeps the price when all occurrences share it, else the average of
  the units rounded to the cent (the readers that value a 0 € line as unit × units read its worth, and the
  figure does not follow a later grid change); `totalPrice` stays authoritative. The fiche echoes that
  stored unit back as a lock: on a line whose occurrences carry their price, the echo is not a typed price
  and does not flatten them.
- Boot migration: add the columns; existing rows off — no price changes. CHANGELOG `Migration` note.

## 6. UI / UX

See the summary. Desktop: the grid sits where « Prix de base » was, two columns; on xs each cell has its
own row with its caption (like `HourlyPriceGrids`). « Linge » is the last section before plugin sections.

## 7. Test plan

### Server unit tests (64)
- `server/src/tests/option-moment-pricing.unit.test.js` (20): the grid by cell; validation (types, cells, comma, clock, a save that
  does not send the switch); card occurrences priced each at its moment, grouped detail, per-person covers, free units on the first
  units; unplanned → Journée · Semaine with its note; lock keeps occurrence prices after a grid change (a moved occurrence is new);
  switch off → byte-identical figures (card and non-card).
- `server/src/tests/option-moment-pricing-clock.unit.test.js` (9): the switch minute, the weekend window edges, public holiday and
  its eve, the window a session was sold with, no evening band, a switch at or outside the opening hours, the default clock, the port with no / dead / throwing provider.
- `server/src/tests/option-moment-pricing-sales.unit.test.js` (9): API shape and the plain price following Journée · Semaine,
  422 details, per-property price ignored / kept / free units kept, an outside sale at the moment the server names (and a malformed
  moment ignored), switch off unchanged, the boot migration.
- `server/src/plugins/gift-vouchers/tests/gift-voucher-option-moments.unit.test.js` (6): one supplement for session + options,
  cause judged on both, free drink, options at the slot's moment, no moment option → session only.
- `server/src/tests/option-moment-lock-roundtrip.unit.test.js` (4): rule 9 through the real store — written, read back by the pricing
  snapshot loader, re-priced after a raised grid, after the switch is turned off and with the fiche echoing the stored unit as a lock: the occurrences keep their prices.
- `server/src/tests/option-moment-documents.unit.test.js` (4): the detail text (French formatter, devis formatter, nothing to say), the devis PDF
  prints it in French and in English, an option at one price prints none.
- `server/src/tests/option-moment-from-price.unit.test.js` (4): « dès » + lowest price per quantity before a slot, the exact cell once the moment is named
  (four cells), the lowest whichever cell holds it, the suggested list's `fromPrice`.
- `server/src/plugins/gift-vouchers/tests/gift-voucher-option-moment-display.unit.test.js` (5): add-ons at the campaign's band and the period (week / weekend,
  day / evening), no « dès », one period alone, the price request answers the same figure.
- `server/src/plugins/guest-app/tests/guest-app-option-moment-shop.unit.test.js` (3): the « dès » words, « Mon bain » shop at the session's price, the quote reads the same unit price.
- `bathrobe-switch` tests stay green (rule 11 changes the place, not the rules).

### Client (15)
- `client/src/pages/options/__tests__/OptionEditorPanel.moment-prices.test.jsx` (9): switch shows the grid, hides « Prix de base »
  and the « Prix » column, « Horaires du »; blank cell refused, four prices sent with the comma accepted; server refusal under its
  cell; not offered on a percentage, a free option, a price per day; offered on a planning card; « Linge » holds « Peignoir ».
- `client/src/pages/options/__tests__/OptionEditorPanel.moment-start.test.jsx` (3): the four cells start from the base price, the clock shown is
  the clock saved, cents read on two digits.
- `client/src/components/__tests__/PricingSummary.moment-detail.test.jsx` (3): the grouped detail and the moment note.
- `OptionEditorPanel.bathrobe-switch.test.jsx` follows the switch to « Linge » (the sections / plugin-fields suites list it).

### Manual UI verification
- Desktop and phone (≤600): edit a platter with four prices; book a Saturday evening bath on the site with
  it; a stay with a meal card at 12:30 and 19:30; the fiche and the devis PDF show the detail; the site's add-on list reads « dès » before the slot and the exact price after; a two-period voucher's add-ons follow the period picked.

## 8. Out of scope

- First hour / following hours for options (an option is per unit, not per hour).
- Per-property four-price grids (rule 4).
- Merging the existing « Plateau en soirée » into « Plateau »: the operator does it by hand once shipped.

## 9. Open questions

None open.

### Resolved (Adrien, 2026-12-15, from the interactive summary)

- **A1** Clock → the bath's (field « Horaires du »), rule 3.
- **A2** Per-property prices with the switch on → none, the four prices everywhere, rule 4.
- **A3** Vouchers → exactly the bath's reference / slot comparison, rule 8 (the premise « a voucher with
  no band » was wrong: every voucher has a band and a period).
- **A4** Several prices on one line → one line, the detail beneath, rule 10.
