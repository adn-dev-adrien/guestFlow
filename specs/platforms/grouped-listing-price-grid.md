# Grouped listing price grid — the prices to type on the platforms for a grouped listing, derived from its properties' tariffs

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/grouped-listing-price-grid` |
| **Created** | 2026-12-27 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary** | `docs/specs/grouped-listing-price-grid.html` |

---

## 1. Context

A grouped listing (`grouped-platform-listings`) sells several properties as one platform listing: « La Granja XXL » is La Granja at full capacity (13 guests, 3 above
the 10 included) plus its annexe (2 guests), for 15 guests. Its booking becomes a composed fiche priced property by property, so GuestFlow needs no tariff of its own
for the listing. But the operator still has to type a price on each platform, and nothing computes it: the « Prix plateformes » grid exists per property only.

The listing's price is a **composition**: La Granja is degressive (recipe `gite-2027`, the week is worth four nights), its extra-guest supplement follows that
degressivity, the annexe has a flat tariff (130 € then 90 € a night) and each property has its own cleaning (80 € + 30 €). A separate tariff recipe for the listing
would copy La Granja's prices and drift the day La Granja's recipe changes — the owner's stated concern (2026-12-27).

Owner decisions (2026-12-27): no recipe for the listing, the grid is derived in GuestFlow and flags what must be typed again on the platforms; the platform price of
each property starts from its net floor (`netTargetPerNight`), as on the property's own grid; the extra guests follow the degressivity, as the engine bills them;
**the grid keeps the recipe's logic on every row, the direct one included** (internal net, then the channel's rate); the annexe follows it too: its 130 € / 90 € is
its displayed direct price, its net is that price less the 5 % of the direct channel, and Airbnb guests cost it 30 minutes of chores.

## 2. Goal

Each grouped listing shows the nightly price and the length-of-stay discounts to type on every platform, recomputed from its properties' live tariffs, and tells the
operator when they have changed since the prices were last typed.

## 3. Functional rules

### What is priced

1. The grid prices the listing **at full capacity**: every property with its `maxGuests`, so the guests above its included count carry its extra-guest supplement.
2. The net of a stay of `n` nights in a season is the sum, over the properties, of their nights and their supplement, plus the cleaning of every property:
   - a night `k` of a property is worth `COALESCE(netTargetPerNight, pricePerNight) × ratio(k)`, where `ratio(k)` is the billed price of the season's `k`-th night
     divided by its full price (1 for a fixed-mode season) — the engine's own degressivity (`tariff-recipes` rules 37-38);
   - the supplement of that night is `extra guests × COALESCE(extraGuestNetTarget, season extraGuestPrice, property extraGuestPrice) × ratio(k)` for a per-night
     supplement without tiers, the tier's `COALESCE(netPrice, price)` when the season declares tiers, and `extra guests × price` once for a per-stay supplement;
   - the cleaning is the property's price of the live cleaning option (`autoOptionType = 'cleaning'`, not archived), once per stay and per property. It is **inside**
     the price: the grid shows no separate cleaning fee.
3. On a channel for which a property stores a platform cleaning fee (`properties.platformCleaningFees`, `tariff-recipe-platform-cleaning-fee`), that property's
   `choresNet` is added to the stay's net for that channel only (Airbnb forbids asking the guest for chores on the grouped listing too).
4. The columns are the **lead property's seasons**. Every other property must have exactly one season (a year-round tariff); otherwise the grid is not computed and
   the listing shows « Grille non calculée : <logement> a plusieurs saisons. ». A property without a season is refused the same way (« <logement> n'a pas de tarif. »).

### What is shown

5. The base length `B` is the smallest `minNights` of the lead's seasons (at least 1). The **nightly price** of a channel in a season is the stay's net for `B`
   nights, divided by `B`, grossed up with the channel's commission read now, rounded up to the euro (`grossFromNet`, as the property grid).
6. One **discount table** serves every channel and season, for `B + 1` to 7 nights. For each length it is the **smallest** saving `1 − net(n) ÷ (n × net(B) ÷ B)`
   among the lead's degressive seasons (all its seasons when none is degressive), **rounded down to the whole percent**: no stay in a degressive season falls under
   its net, the others land slightly above it. (Review of 2026-12-27: the cheapest season alone does not guarantee it — the saving depends on the weight of the flat
   parts, not on the price.)
7. Rows: exactly those of the property grid (`tariff-recipes` rules 31-34) — the « Direct » row first, grossed up from the same net with the direct channel's
   commission and, as a fixed cost per night, the sum of the properties' `welcomePackCost`; its caption names the own channels; then one row per commissioned
   platform. The direct row is the price the recipe logic gives, not a devis: a composed devis bills the supplement and the cleaning at face value.
8. Under the grid: « Pour <N> personnes, ménage compris (<somme> €) », the discount line « 3 nuits −18 % · 4 nuits −27 % · … » and, per season, the minimum stay of
   the lead.

### Keeping the platforms in step

9. « Marquer comme reporté » stores the grid as shown (prices by season and channel, discounts) with the date. The grid carries a `stamp` of its figures, sent back
   with the report: when they moved since they were shown, the report is refused (409 `LISTING_PRICES_MOVED` « Les prix ont changé depuis leur affichage : grille
   rechargée. ») and the grid reloads. From then on, a cell whose value differs from the stored one shows the stored value struck through beside the new one (read
   « avant … maintenant … » by a screen reader), and the listing carries the notice « Prix modifiés depuis le report du <date> : à saisir sur les plateformes. ».
   Before the first report there is no notice. Seasons are matched by their id, so two seasons of the same label stay apart.
10. The comparison is on the displayed values, so any cause is caught: a recipe applied on a property, a season edited by hand, a commission, a cleaning price, the
    capacity.
11. The « Prix plateformes » card of a member property says « Ces prix entrent dans l'annonce groupée « <nom> ». » (one line per listing) with a link to the listing.

### The annexe's recipe

12. The annexe gets a tariff recipe `annexe-granja` (bundled): one season « Tarif annuel » (the label its manual season already bears, so the first apply adopts
    it), 130 € the first night then 90 € (`progressiveTiers`), net target 123,50 € (130 × 0,95), minimum 1 night, a 3-year horizon (the manual season it adopts runs to the end of 2028), no closure, no welcome pack, and a `cleaning` block
    (net cost 30 €, 25 € an hour, Airbnb: 30 minutes of chores, i.e. 12,50 € net). Applying it is the operator's click, as for any recipe; until then the annexe
    enters the grid with its displayed price as its net and no chores.

### The cleaning on the fiche

13. The listing's price holds the cleaning of every property (rule 2), so a fiche imported from a grouped listing carries **each property's cleaning line as
    offered** (« compris »): nothing is billed on top of the platform's rent, the Airbnb intake finds no options gap, and the fiche says the cleaning is due. A
    re-composition after a date change keeps the lines as they are, never doubles them. (Second review, 2026-12-27: without it the fiche carried no cleaning line,
    and one added by hand as billed was counted twice or refused against an Airbnb statement of 0 € of options. Owner decision the same day: cleaning included.)

**Edge cases:**
- A season whose dates are all past is ignored (it would add a dead column, or refuse a member for « plusieurs saisons »).
- A property's cleaning is the cleaning option attached to it (`property_options`); none → 0 €.
- The grid reloads whenever anything is saved in the app (`DATA_CHANGED_EVENT`): a commission changed on the same page never leaves stale prices on screen.
- A listing under two properties → no grid (the listing blocks nothing either).
- A fixed-mode season (Noël, Nouvel An) → the same formula; the platform discounts will under-price a long stay that contains such a night, as on the property's own
  listing today. Not solved here.
- A commission of 100 % or more → the cell is empty, as on the property grid.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| schema | `server/src/schema.sql` | T | `ical_listings.reportedPrices TEXT` (JSON: date, prices, discounts), NULL by default |
| migration | `server/src/migrations/icalListingReportedPricesMigration.js` | C | Idempotent boot migration adding the column |
| db | `server/src/migrations/steps/sinceInstalledRelease.js` | T | Runs the migration (the step `server/src/db/bootstrap.js` replays) |
| recipes | `server/src/plugins/tariff-recipes/recipes/annexe-granja.json` | C | The annexe's recipe (rule 12) |
| utils | `server/src/domains/catalogue/utils/platformGridChannels.js` | C | The property grid's channel rows (direct first, `directVia`), stored cleaning fees and net pivots, shared with `listingPriceGrid` and `propertiesModel.platformPrices` so the two grids keep one logic |
| utils | `server/src/domains/pricing/utils/listingPriceGrid.js` | C | Pure: members (capacity, included guests, supplement, seasons with tiers, cleaning, chores per channel) + channels → nightly prices, discounts, refusal reasons (rules 1-8) |
| models | `server/src/domains/calendar/models/icalListingPriceGridModel.js` | C | Reads the members through the published read views, calls the util, compares with `reportedPrices`, stores the report (rules 9-10) |
| models | `server/src/domains/catalogue/models/propertiesModel.js` | T | `platformPrices` reads its channels and pivots from `platformGridChannels` (behaviour unchanged) |
| models | `server/src/domains/calendar/models/icalListingSyncModel.js` | T | The offered cleaning line of each property when a listing stay is composed (rule 13) |
| controllers / routes | `server/src/domains/calendar/controllers/icalListingsController.js`, `server/src/domains/calendar/routes/icalListings.js` | T | The two endpoints of §4.3; like the listing's other writes, the role gate is the app's own (no per-route guard) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| components | `client/src/components/GroupedListingPriceGrid.jsx` | C | « Prix à saisir » of one listing: grid (`TableCard`, sticky channel column), discount line, notice, « Marquer comme reporté »; renders the server's values only |
| components | `client/src/components/GroupedListingsCard.jsx` | T | Mounts the grid in each listing block |
| components | `client/src/components/PlatformPriceCard.jsx` | T | The membership line (rule 11), from the property's existing listing membership read |
| services | `client/src/services/calendarApi.js` | T | `getListingPriceGrid`, `markListingPricesReported` |

Consumes `TableCard`, `LoadingState`, `ErrorAlert`; creates `GroupedListingPriceGrid`.

### 4.3 API contract

- `GET /api/ical-listings/:id/price-grid` → `{ computable, reason, guests, cleaningTotal, baseNights, channels: [{ id, name, commissionPercent, isDirect }],
  seasons: [{ id, label, minNights, byChannel: { <id>: price }, reportedByChannel: { <id>: price } | null }], discounts: [{ nights, percent, reportedPercent }],
  reportedAt, changed, notice, stamp }` — `reportedByChannel` and `reportedPercent` carry the stored value only where it differs from the current one (null otherwise);
  `notice` is the sentence of rule 9 (null when nothing changed or before the first report); `channels[]` also carries `directVia`. A grid that is not computable is
  `{ computable: false, reason }`.
- `POST /api/ical-listings/:id/price-grid/reported` `{ stamp }` → the same payload, `changed: false`.

## 5. Data model

`ical_listings.reportedPrices TEXT NULL` — the grid last typed on the platforms. No data to migrate.

## 6. UI / UX

In Paramètres › Plateformes, each « Annonces groupées » block gains a section « Prix à saisir », below the calendar lines: the grid (channels in rows, the lead's
seasons in columns, whole euros, tabular figures), the discount line, the capacity and cleaning caption, and « Marquer comme reporté » (outlined; enabled before the
first report, then disabled while nothing has changed since the report). A changed cell shows the stored value struck through, then the new one; the notice of rule 9 sits above the grid in the warning tone.

Mobile: the grid scrolls sideways inside its card with the channel column sticky, as « Prix plateformes »; the button is full width.

## 7. Test plan

### Server unit tests

`server/src/tests/listing-price-grid.unit.test.js` (9 tests) — the La Granja XXL control case with the annexe's recipe applied (Très basse: net 1 045 € for 2 nights; Direct 566 € a
night; Airbnb 640 € a night with the chores of both properties, 35,42 € net; Booking 626 €; discounts 18 / 27 / 33 / 37 / 39 %), a fixed-mode season, a tiered supplement, a per-stay supplement, a second multi-season member refused, chores on
one channel only, the report and its comparison.

### Manual UI verification

Desktop and mobile (≤ 600 px): the grid of a listing, a season price changed on the lead → struck values and notice, « Marquer comme reporté » clears them; the
membership line on the member's tariff page.

### Client tests

`client/src/components/__tests__/GroupedListingPriceGrid.test.jsx` (6 tests: the grid and its discount line, the first report, a changed cell struck with the notice, the disabled
button, the refusal reason) and `client/src/components/__tests__/PlatformPriceCard.listing-membership.test.jsx` (2 tests: rule 11).

`server/src/plugins/tariff-recipes/tests/annexe-recipe-end-to-end.unit.test.js` (2 tests) — the recipe loads, its single season covers the year, 1 night = 130 €, 3 nights =
310 €, the grid's direct row gives back 130 €, the stored Airbnb chores are 12,50 €. `tariff-recipe-bundled-to-local` and `architecture-boundaries-bootstrap` follow the third bundled
recipe and the new column.

`server/src/tests/grouped-listings-cleaning-included.unit.test.js` (2 tests) — rule 13: one offered cleaning line per property, nothing to collect, no doubling
after a date change. `server/src/tests/grouped-listings-mixed-bookings.unit.test.js` (5 tests) — the house sold alone and inside the listing: who is taken in
each case, and double sales kept and flagged.

## 8. Out of scope

- No tariff recipe for a listing, and no write to any platform.
- The tourist tax of the grouped listing (its classification is the owner's to settle).
- A member other than the lead with several seasons (rule 4).
- Fixed-mode nights inside a long platform stay (edge case above).

## 9. Open questions

None.

**Resolved (2026-12-27, owner):** discounts rounded down to the whole percent; the direct row is kept and follows the recipe logic (rule 7); the Airbnb chores of
every property enter the Airbnb price (rule 3), 30 minutes for the annexe; the annexe's 130 € / 90 € is its displayed direct price (rule 12).
