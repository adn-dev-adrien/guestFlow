# Option prices by moment — day / evening, week / weekend

- **Status:** Approved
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
   « Week-end ». Every cell is required, ≥ 0, comma accepted; a refusal is drawn under its cell.
2. Offered only for the price types billed per unit or per person: « Prix fixe », « Par personne », and any
   option with a planning card (billed per occurrence). Not for « Par jour », « Par personne / jour »,
   « Dégressif participants », « % du montant du séjour », « Gratuit » (no single moment to read). The server
   refuses the switch on another type (422 on `momentPricing`); the client hides it.
3. **The clock (where evening and weekend start)** — *(A1, Adrien 2026-12-15)* the option follows
   the clock of one hourly resource chosen in a field « Horaires du » (default: the only hourly resource
   when there is one): its evening switch (`hourlyEveningStart`) and its weekend window
   (`hourlyWeekendWindow`). One clock for the bath and its platter: an evening session never gets a day
   platter.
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
    detail under the line (fiche, devis PDF, invoice, guest app) groups them by price:
    « 3 × 12,00 € · 1 × 18,00 € ».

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
| model | `server/src/domains/catalogue/models/optionsModel.js` | Read/write `momentPricing`, `momentPrices`, `momentClockResourceId`; expose them on the option payload. |
| util | `server/src/domains/catalogue/utils/optionValidation.js` | Rule 1-2: four cells required ≥ 0, allowed price types, known hourly resource. |
| util | `server/src/domains/catalogue/utils/optionMoment.js` (planned) | Pure: `momentOf({ date, time }, clock)` → `{ band, period }`; `momentPrice(option, moment)`. Reuses `periodOf` (`server/src/plugins/hourly-resources/weekendWindow.js`) through a port, never an import from a plugin. |
| port | `server/src/domains/catalogue/ports/` (planned `momentClockProvider.js`) | The clock (switch, window) of a resource, wired by `hourly-resources` (catalogue sits below the plugin host). |
| pricing | `server/src/domains/pricing/articles/makeArticle.js`, `server/src/domains/pricing/articles/index.js` (`priceCard`) | Price each card occurrence at its moment; store the unit price per occurrence. |
| pricing | `server/src/domains/pricing/articles/lineSnapshot.js` | Lock per occurrence (`lockedUnitPriceOr` per occurrence key). |
| pricing | `server/src/domains/pricing/steps/extras.js` | Pass occurrences / session moment to the article; fallback rule 7. |
| sale | `server/src/domains/payments/utils/standaloneSale.js` | `externalSale` accepts an optional `moment` per line and prices a moment option from it. |
| plugin | `server/src/plugins/hourly-resources/publicSessionService.js`, `server/src/plugins/hourly-resources/addOnPricing.js`, `server/src/plugins/hourly-resources/sessionAccess.js`, `server/src/plugins/hourly-resources/visitModel.js` | Pass the session's moment to option lines. |
| plugin | `server/src/plugins/gift-vouchers/offerService.js`, `server/src/plugins/gift-vouchers/useService.js`, `server/src/plugins/gift-vouchers/extrasPricing.js` | Same for voucher contents and add-ons (rule 8). |
| migration | `server/src/migrations/` (planned) + `server/src/db/bootstrap.js` | Three columns, defaults off. |

### 4.2 Client side (`client/src/`)

| Layer | File | Responsibility |
|---|---|---|
| page | `client/src/pages/options/OptionEditorPanel.jsx` | Switch « Prix selon le moment », grid, « Horaires du » field; « Peignoir » moved to « Linge ». |
| page | `client/src/pages/options/optionForm.js` | Form fields, payload, section of each error. |
| page | `client/src/pages/options/OptionPropertyTable.jsx` | Hide « Prix » when the switch is on (rule 4). |
| component | `client/src/components/MomentPriceGrid.jsx` (planned) | 2 × 2 price grid (rows Journée/Soirée, columns Semaine/Week-end), one row per field on xs; extracted from the cells of `client/src/plugins/hourly-resources/HourlyPriceGrids.jsx`, which reuses it. |
| component | `client/src/components/PricingSummary.jsx` | Show the per-price detail of a line (rule 10) from the server's payload. |

No price is computed on the client: the grid is edited, the server prices.
`docs/architecture/model.mjs` is updated for the new files.

### 4.3 API contract

- `GET/POST/PUT /api/options[/:id]`: `momentPricing` (bool), `momentPrices`
  (`{ weekDay, weekEvening, weekendDay, weekendEvening }`, euros), `momentClockResourceId` (int | null).
  422 details on `momentPricing`, `momentPrices.<cell>`, `momentClockResourceId`.
- Quote / sale lines: an option line may carry `moment: { band, period }` (outside) — set by the server
  from the session, never trusted from a public client.
- Option line payload: `priceDetail: [{ label, count, unitPrice }]` when occurrences differ.

## 5. Data model

- `options.momentPricing INTEGER NOT NULL DEFAULT 0`
- `options.momentPrices TEXT` (JSON, four cells, euros)
- `options.momentClockResourceId INTEGER` (→ `resources.id`, null when no hourly resource)
- `reservation_options.cardOccurrences` items gain `unitPrice` (stored at pricing, frozen when locked).
  `reservation_options.unitPrice` keeps the price when all occurrences share it, else the
  Journée · Semaine price; `totalPrice` stays authoritative.
- Boot migration: add the columns; existing rows off — no price changes. CHANGELOG `Migration` note.

## 6. UI / UX

See the summary. Desktop: the grid sits where « Prix de base » was, two columns; on xs each cell has its
own row with its caption (like `HourlyPriceGrids`). « Linge » is the last section before plugin sections.

## 7. Test plan

### Server unit tests
- `option-moment-pricing.unit.test.js`: validation (types, cells, clock); `momentOf` at the switch minute,
  window edges, public holiday; card occurrences priced each at its moment; unplanned → Journée · Semaine;
  lock keeps occurrence prices after a grid change; outside sale with an evening weekend session;
  voucher with no band → Soirée; switch off → unchanged prices (regression).
- `bathrobe-switch` tests stay green (rule 11 changes the place, not the rules).

### Client
- `OptionEditorPanel.moment-prices.test.jsx`: switch shows the grid, hides « Prix de base » and the « Prix »
  column; server refusal under its cell. `OptionEditorPanel.bathrobe-switch.test.jsx` follows the switch
  to « Linge ».

### Manual UI verification
- Desktop and phone (≤600): edit a platter with four prices; book a Saturday evening bath on the site with
  it; a stay with a meal card at 12:30 and 19:30; the fiche, devis PDF and invoice show the detail.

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
