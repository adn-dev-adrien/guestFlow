# Bath mat (tapis de bain) as a laundry option

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-linen`: rules 2, 4-10, 13 |
| **Branch** | `feature/laundry-bath-mat` _(user-managed)_ |
| **Created** | 2026-06-24 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

> **Reviewed 2026-11-26 (spec reorganization).** Code paths refreshed to the current plugin layout (linen/sas/hourly-resources plugins, .jsx files); no behaviour change found.

---

## 1. Context

The laundry ("blanchisserie") workflow tracks **six** linen types — bed sheets
(`single`, `double`, `baby`) and towels (`large`, `medium`, `small`) — across a fixed pipeline:

- Per-type stock in `app_settings` (`bedLinenStock*` / `towelStock*`), edited on the
  **Blanchisserie** settings page ([LinenStockPage.js](../../client/src/plugins/linen/LinenStockPage.jsx)).
- Demand is driven by two **auto-seeded linen options**: "Linge de lit" (`autoOptionType =
  'bed_linen'`, `countsAsBedLinen = 1`) and "Linge de toilette" (`autoOptionType =
  'bathroom_linen'`, `countsAsBathroomLinen = 1`), seeded by
  [bedLinenSeed.js](../../server/src/domains/catalogue/models/bedLinenSeed.js) /
  [bathroomLinenSeed.js](../../server/src/domains/catalogue/models/bathroomLinenSeed.js).
- A linen option is **active** on a reservation when it is either selected explicitly
  (`reservation_options`) **or** set as a property default (`property_option_defaults`, fallback).
- Each linen option supports — generically, for every option — a per-property **price**
  (`OptionPriceSection` → `property_option_prices`), a per-property **"inclus par défaut"**
  toggle (`OptionDefaultsSection` → `property_option_defaults`), and a read-only defaults mirror
  (`OptionPropertyDefaultsMirror`), all in [OptionsPage.js](../../client/src/pages/OptionsPage.jsx).
- Per-day drop-off/pick-up are aggregated in [laundryModel.js](../../server/src/plugins/linen/laundryModel.js),
  surfaced by [planningController.js](../../server/src/domains/calendar/controllers/planningController.js); stock is
  simulated by the pure engine [linenInventory.js](../../server/src/plugins/linen/linenInventory.js) and
  rendered by [LaundryDayCard.js](../../client/src/plugins/linen/LaundryDayCard.jsx).

Bath mats go to the wash with stays but have no type today: invisible in counts and stock.

## 2. Goal

Adrien can track **bath mats** as a 7th laundry item by managing a new **"Tapis de bain" option**
that behaves exactly like the existing linen options — per-property price, per-property "offered /
default", explicit selection — plus a per-property **quantity of bath mats per stay**. Bath mats
then appear in the drop-off / pick-up counts and in stock projection, and a bath-mat stock field is
added on the Blanchisserie page.

## 3. Functional rules

1. **New auto-seeded option "Tapis de bain"** (`autoOptionType = 'bath_mat'`, flag
   `countsAsBathMat = 1`, `priceType = 'per_stay'`, base price 0). Seeded + promoted idempotently
   on boot, strict mirror of the bathroom-linen seed (undeletable typed marker, title-alias
   promotion, EN title backfill).
3. **Same treatment as bed/bathroom linen.** The "Tapis de bain" option gets, for free via the
   generic OptionsPage sections: per-property price, per-property "inclus par défaut", explicit
   per-reservation selection, and the defaults mirror. No bespoke wiring for those.
11. **Client visibility toggle (generic).** Every option gains a `displayToClient` flag (default
    **on** — no behaviour change for existing options). A generic switch « Afficher côté client
    (fiches & emails) » in the option editor controls it. When **off**, the option is hidden from
    the **client-facing** surfaces — the reservation fiche extras, client emails (J-7 / J-2 /
    complément), the devis PDF, and the public booking catalog. What it keeps doing **internally**
    depends on the option's type (the switch's helper text adapts accordingly):
    - **Linen options** (`countsAsBedLinen` / `countsAsBathroomLinen` / `countsAsBathMat`): counted
      in the laundry cards + stock projection only. They are **not materialised** into
      `reservation_options` (the laundry/stock property-default fallback counts them), so they also
      stay off the planning/dashboard prep chips and the totals.
      **Load-bearing since 2026-08-11** ([laundry-counts-explicit-option-only.md](https://github.com/adn-dev-adrien/guestflow-plugin-linen/blob/main/specs/linen/laundry-counts-explicit-option-only.md)
      §3.1 rule 4): `displayToClient = 0` is now what *selects* the property-default counting path.
      Visible linen options are counted from their ticked row only; internal ones keep the default
      as their sole source. Flipping this switch on for a linen option therefore moves it from
      "counted via the property default" to "counted only when ticked on the reservation".
    - **Other options** (breakfast, « repas », …): still materialised, so they keep their
      **planning preparation card** and the operator prep chips — only the client display is
      suppressed. The laundry/stock framing does **not** apply to them.
12. **Bath mat defaults to internal.** The seeded « Tapis de bain » option ships with
    `displayToClient = 0` — bath mats are a logistics item, surfaced only on the laundry cards and
    the stock page by default. The operator can flip the switch on to expose it as a normal
    client-facing option.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/database.js` | `server/src/database.js` | T | Idempotent migrations: `options.countsAsBathMat` (INT def 0); `app_settings.towelStockBathMat` (INT def 0); new table `property_option_bath_mats (propertyId, optionId, quantity, PK(propertyId, optionId))`; call the new bath-mat seed at boot (next to `ensureDefaultBathroomLinenOption`). |
| `server/src/domains/catalogue/utils/` | `server/src/domains/catalogue/models/bathMatSeed.js` | C | `ensureDefaultBathMatOption(db)` — strict mirror of `server/src/domains/catalogue/models/bathroomLinenSeed.js`: seed/promote "Tapis de bain" with `autoOptionType='bath_mat'`, `countsAsBathMat=1`, EN title "Bath mat". |
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/optionsModel.js` | T | Round-trip `countsAsBathMat`; read/write the per-property quantity map (`propertyBathMats`) through the option payload, mirroring the existing `propertyPrices` handling against `property_option_bath_mats`. |
| `server/src/domains/settings/models/` | `server/src/domains/settings/models/settingsModel.js` | T | Add `towelStockBathMat` to the persisted columns + defaults. |
| `server/src/domains/settings/utils/` | `server/src/domains/settings/utils/settingsResponse.js` | T | Surface `linenStock.towelBathMat`. |
| `server/src/domains/settings/controllers/` | `server/src/domains/settings/controllers/settingsController.js` | T | Map `linenStock.towelBathMat` → `towelStockBathMat` (reuse `validateLinenStockCount`). |

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/src/database.js` | `server/src/database.js` | T | Migration `options.displayToClient` (INT, def 1); bath mat seed sets 0. |
| `server/src/domains/catalogue/utils/` | `server/src/domains/catalogue/models/bathMatSeed.js` | T | Insert the seed with `displayToClient = 0`. |
| `server/src/domains/catalogue/utils/` | `server/src/domains/catalogue/utils/optionVisibility.js` | C | Tiny shared `isClientVisibleOption(o)` helper, reused by every filter site. |
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/optionsModel.js` | T | Round-trip `displayToClient`; expose it in list/get. |
| `server/src/domains/calendar/models/` | `server/src/domains/calendar/models/propertyIcalModel.js` | T | When materialising property defaults onto an iCal reservation, skip internal **linen** options only (non-linen internal options still materialise → keep their planning card). |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | Carry `displayToClient` on each `reservation.options` row (guarded SELECT) for the fiche; and never persist internal **linen** options to `reservation_options` in `insertOptions` (laundry/stock fallback counts them; keeps them off chips/totals). Non-linen internal options are still persisted so their planning card survives. |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailContextBuilder.js` | T | Drop internal options from `optionsList` / `reservedOptionsList` / complement breakdown. |
| `server/src/domains/devis/utils/` | `server/src/domains/devis/utils/devisPdf.js` | T | Skip internal options in the PDF line-item loop. |
| `server/src/domains/settings/controllers/` `server/src/domains/catalogue/utils/` | `server/src/plugins/website-booking/controllers/publicCatalogController.js` / `server/src/plugins/website-booking/publicProjections.js` | T | Exclude internal options from the public options catalog + quote lines. |
| `client/src/components/` | `client/src/components/reservation/ExtrasSection.jsx` | T | Hide internal options from the fiche's selectable extras list (`visiblePropertyOptions`). The dashboard/planning chips need no change — internal options are never in `reservation_options` (see `reservationsModel.insertOptions`). |
| `client/src/pages/` | `client/src/pages/OptionsPage.jsx` | T | Generic « Afficher côté client (fiches & emails) » switch on every option (default on; bath mat ships off). |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/OptionsPage.jsx` | T | New `BathMatPerPropertyField` block (per-property quantity, mirrors `OptionPriceSection`'s per-property UX), rendered when `form.countsAsBathMat`. `countsAsBathMat` stays hidden (seed-set), round-tripped via `fromItem`/`toPayload`. Add `propertyBathMats` to the form shape + payload. Price / defaults / mirror sections already render generically — no change. |
| `client/src/services/settingsApi.js` | `client/src/services/settingsApi.js` | T/— | `linenStock.towelBathMat` flows through existing `getSettings`/`updateSettings`; `propertyBathMats` flows through existing option create/update. |

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `OptionPriceSection`, `OptionDefaultsSection`, `OptionPropertyDefaultsMirror`, `FormDialog`/`DataPageScaffold`, `PageActionBar` | The whole "price / offered / default per property" treatment is reused as-is. |
| **Specific (kept feature-local)** | `BathMatPerPropertyField` | Bath-mat-specific per-property quantity editor inside the option form; mirrors `BathroomTowelCountsFields` (the per-person editor), kept local to OptionsPage like its siblings. |

### 4.3 API contract

| Method | Endpoint | Request body | Response | Notes |
|---|---|---|---|---|
| GET | `/api/options` | — | each option includes `countsAsBathMat`, `propertyBathMats: { [propertyId]: qty }` | Additive. |
| PUT/POST | `/api/options[/:id]` | `{ …, propertyBathMats: { [propertyId]: qty } }` | saved option | Persisted to `property_option_bath_mats`; quantities clamped ≥ 0. Mirrors `propertyPrices`. |
| GET | `/api/settings` | — | `linenStock: { …, towelBathMat }` | Additive. |
| PUT | `/api/settings` | `{ linenStock: { towelBathMat } }` | updated settings | Validated 0–999, like the other stock counts. |
| GET | `/api/planning/laundry` | `from`,`to` | each `dropOff`/`pickUp` block gains `bathMats` | Additive. |
| GET | `/api/planning/linen-inventory` | — | per-day `clean` snapshot gains `bathMat` | Additive. |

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
