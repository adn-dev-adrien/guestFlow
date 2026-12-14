# Baby-bed count — chosen freely, bounded by the cot stock only

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/baby-bed-count-independent` |
| **Created** | 2026-12-07 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Mock-up** | [docs/specs/2026-12-07-baby-bed-count-independent.html](../../docs/specs/2026-12-07-baby-bed-count-independent.html) |

---

## 1. Context

A cot is sold (5 € per cot for the stay, `specs/options/baby-bed-supplement.md`) and held from a shared
stock: the « Lit bébé » rows of the resources catalogue, global or scoped to properties, minus the cots
other bookings hold on the same nights (`resourcesModel.getBabyBedAvailability`, `utils/stockPeak.js`).
That stock check already runs on every save: one-property fiche, composed fiche (summed over its
properties), devis held-stock check on a site request (`reservationsModel.heldStockRefusal`).

On top of the stock, the number of cots is tied to the party in three places:

| Surface | Counter shown when | Bound today |
|---|---|---|
| One-property fiche, « Voyageurs » card ([ReservationPage.jsx](../../client/src/pages/ReservationPage.jsx) `maxBabyBedsByRule`, [GuestsBedsSection.jsx](../../client/src/components/reservation/GuestsBedsSection.jsx)) | `babies > 0` | `min(babies + children, free cots)` — server refuses above `babies + children` ([reservationsController.js](../../server/src/domains/reservations/controllers/reservationsController.js) `checkBabyBeds`) |
| Site widget ([view.js](../../integrations/wordpress/guestflow-booking/blocks/booking/view.js) `renderBabyBeds`) | `babies > 0` | `babies` — the public API clamps to `babies` ([publicInputValidation.js](../../server/src/plugins/website-booking/publicInputValidation.js)) |
| Composed fiche, per property ([placement.js](../../server/src/plugins/domain-privatization/placement.js) `cotBound`) | babies or children placed there | `min(maxBabies, babies + children placed there)` |

Adrien (2026-12-07): the operator must be able to **choose a number of cots**, not derive it from the
number of babies. The only ceiling is the number of cots the domain owns, all properties together —
which the stock check already enforces.

## 2. Goal

On the fiche and on the site, the operator or the visitor chooses how many cots they want, up to the
cots still free for the stay, as long as the party includes a baby or a child.

## 3. Functional rules

1. **The counter shows when the party has at least one baby or one child** (`babies + children > 0`)
   and the property has cot stock at all. Adrien, 2026-12-07. Same gate on the fiche, the composed fiche
   (per property: people placed there) and the site.
   *Review 2026-12-07:* the property must also accept babies (`maxBabies > 0`; 0 or unset means « no
   baby, no cot », `utils/capacity.js`) — the composed fiche already required it. A property with no
   baby allowance shows no counter on the fiche or the site, and the public API clamps its cots to 0.
   Before that, `babies > 0` kept such a property cot-free by construction. A widget facing a GuestFlow
   older than the cot's `stock` keeps the old `babies > 0` gate (its server still bounds by the babies).
2. **The number of babies and children no longer bounds it.** Two babies may take one cot, one child
   may take two — the count is a choice, not a derivation.
3. **The one bound is the cot stock free for the stay** — the existing
   `getBabyBedAvailability(property(ies), start, end, excludeId)`, unchanged: total of the « Lit bébé »
   resources reachable from the property (global rows are shared by every property), minus the peak held
   by other bookings on those nights.
4. **Server-side, authoritative.** `checkBabyBeds` drops its `babies + children` refusal and gains:
   `babyBeds > 0` with `babies + children = 0` → refused, « Un lit bébé demande au moins un bébé ou un
   enfant dans le groupe. » The stock refusal (`cotsRefusal`) is unchanged.
5. **Hidden means zero.** When the party drops to no baby and no child, the client puts the count back
   to 0 (fiche and site). It is the only party change that moves the count; a count above a new stock
   bound after a date change is kept and refused at save, as today
   (`specs/tech/reservations-backend-mvc.md` rule 17).
6. **Site — the widget's bound comes from the server.** The `/public/v1/quote` response gains
   `babyBeds: { available }` — the free cots for the requested property and dates. The widget's stepper
   is bounded by it once a quote has answered; before any date is chosen, by the property's cot stock
   exposed on the cot resource (`stock`, scoped like `getBabyBedAvailability`). No figure is computed in
   the plugin.
7. **Site — the API clamps instead of refusing.** `/quote` and `/booking-requests` clamp `babyBeds` to
   `available` (and to 0 when the party has no baby and no child), as they clamp to `babies` today: a
   visitor never meets a validation error the stepper did not let them make. The devis held-stock check
   at confirmation (`heldStockRefusal`) is unchanged.
8. **Composed fiche (privatization / multi).** The per-property bound becomes the free cots of the
   stay's pool (rule 3, across the fiche's properties) instead of `min(maxBabies, babies + children)`.
   The default stays « one cot per baby placed there » (multi-property-stays rule 32); a typed number
   replaces it. The summed `reservations.babyBeds` goes through the existing composed stock check.
   Unlike the one-property fiche (rule 5), a date change that leaves fewer free cots lowers a typed
   number at the next placement, with the existing « Ramené à N » note (multi-property-stays Q9) — the
   composed placement always reconciled its counts that way. The placement call sends the fiche's id,
   so a saved fiche's own cots count as free (review 2026-12-07).
9. **Billing unchanged.** The supplement bills `unitPrice × babyBeds` (baby-bed-supplement rule 3), so it
   follows the chosen count; grandfathering (rules 10-14) is untouched.
10. **Platform intakes unchanged.** Booking / Gîtes de France / Airbnb intakes keep proposing one cot per
    baby (`babyBeds: booking.babies`); the operator corrects it on the fiche.

    > **Sans test** — nothing changes: the intakes are operator skills that fill the fiche, not code.

**Edge cases:**
- 1 baby, 3 cots free → up to 3 cots (a sibling sleeping in one).
- 2 babies, 1 cot wanted → 1 cot, 5 €; the J-7 mail says « 1 lit bébé est prévu » (its rules key on
  `babies > 0` and `babyBeds`, unchanged).
- 0 baby, 1 child → counter shown; 1 cot allowed.
- 0 baby, 0 child, cots stored on an old fiche → refused at the next save exactly as today
  (`1 > 0 + 0` already refused); the fiche puts the count to 0 only when the party is edited.
- Stock 0 for the dates → counter shown, bound 0, helper « Dispo restante : 0 ».
- Property with no cot resource at all → no counter (unchanged).
- Site visitor raises the count, then changes dates to a period with fewer free cots → the next quote
  answers a lower `available`; the widget lowers the stepper to it, and the API clamps anyway.
- Bed-linen adequacy (`utils/bedLinenAdequacy.js`, `childrenInBabyBeds = max(0, babyBeds − babies)`)
  already tolerates any count: extra cots beyond the babies and children simply sleep nobody.

---

## 4. Architecture

> **Fat backend.** The bound (free cots) and the authoritative refusal are the server's. The fiche
> already receives `available` from `GET /api/resources/baby-bed-availability`; the site receives it in
> the quote. The clients only hide the counter on an empty party and clamp the stepper to a number they
> were given.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/catalogue/routes/` | — | — | (none) |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | `checkBabyBeds`: drop the `babies + children` cap, refuse cots on a party with no baby and no child (rule 4) |
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/resourcesModel.js` | — | (none — `getBabyBedAvailability` is the bound as is) |
| `server/src/domains/catalogue/utils/` | `server/src/domains/catalogue/utils/publicCatalogProjection.js` | T | The cot resource carries `stock` (its quantity for that property) — the widget's bound before dates (rule 6) |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/publicInputValidation.js` | T | Stops clamping to `babies`; clamps to 0 on a party with no baby and no child |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/controllers/publicQuoteController.js` | T | Computes `available` for the property + dates, clamps `babyBeds` to it, returns `babyBeds: { available }` |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/controllers/publicBookingRequestController.js` | T | Same clamp before the devis is written |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/manifest.json` | T | Version bump + French changelog line |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/placement.js` | T | `cotBound` = free cots of the pool (passed in) instead of `min(maxBabies, babies + children)`; `cotLimitText` says « N lits bébé libres » |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/placementView.js` / `server/src/plugins/domain-privatization/privatizationController.js` | T | Pass the pool's free cots to the placement |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/manifest.json` | T | Version bump + French changelog line |
| `server/src/middleware/` · `server/src/scheduledTasks.js` · `server/src/database.js` | — | — | (none — no schema change) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | `maxBabyBedsByRule` = free cots (no party term); the clamp effect puts the count to 0 when `babies + children` drops to 0 |
| `client/src/components/` | `client/src/components/reservation/GuestsBedsSection.jsx` | T | Gate the counter on `babies + children > 0` |
| `client/src/plugins/domain-privatization/` | `client/src/plugins/domain-privatization/CompositionCard.jsx` | — | (none — renders the bound and note the server sends) |

### 4.3 WordPress plugin (`integrations/wordpress/guestflow-booking/`)

| File | T/C | Responsibility |
|---|---|---|
| `integrations/wordpress/guestflow-booking/blocks/booking/view.js` | T | Stepper shown when `babies + children > 0`; bound = last quote's `babyBeds.available`, else the cot's `stock`; reset to 0 when the party empties; lowered when a quote answers below the current count |
| `integrations/wordpress/guestflow-booking/guestflow-booking.php` · `integrations/wordpress/guestflow-booking/readme.txt` | T | Version 1.34.0 + French changelog |

**Component reuse:** consumes `QuantityField` (fiche) and the widget's existing `stepper`. Creates nothing.

### 4.4 API contract

`POST /public/v1/quote` response — additive:

```json
{ "babyBeds": { "available": 2 } }
```

Public resource payload — additive, on the cot only: `"stock": 3`. Backward compatible: an older widget
ignores both and keeps its own (`babies`) bound, which the API no longer enforces but never exceeds.

---

## 5. Data model

No schema change. `reservations.babyBeds` and `privatization_properties.babyBeds` keep their meaning.

## 6. UI / UX

See the interactive mock-up. Fiche « Voyageurs »: « Lits bébé » appears beside « Bébés » as soon as a
baby **or a child** is entered; its helper stays « Dispo restante : N · 5,00 € / lit ». Site: the
« Lits bébé » row appears under the party as soon as a baby or a child is counted; « + » stops at the
free cots. Mobile: unchanged layout (counters stack as today).

## 7. Test plan

**Server** — `server/src/tests/baby-bed-count-independent.unit.test.js` (items 1-3, 7; 5 tests),
`server/src/plugins/website-booking/tests/baby-bed-count-independent.public.unit.test.js` (items 4-5, mocked
quote controller; 4 tests), `…/baby-bed-count-independent.catalog.unit.test.js` (rule 6 `stock` summed over
global + scoped cots, rule 1 `maxBabies = 0` → 0; 3 tests, real database), item 6 in
`domain-privatization/tests/multi-property-stays-typed-baby-beds.unit.test.js`:
1. `checkBabyBeds`: 1 baby, 3 cots, 3 free → accepted; 4 → stock refusal.
2. 0 baby, 1 child, 1 cot → accepted.
3. 0 baby, 0 child, 1 cot → refused with the rule-4 message.
4. Public validation: `babyBeds` above `babies` kept; party without baby/child → 0.
5. Public quote: `babyBeds.available` served for the dates; a request above it clamped to it.
6. Placement: per-property bound = pool free cots; 1 baby there may type 2.
7. Supplement bills the chosen count (2 cots, 1 baby → 10 €).

**Client (Vitest):** `GuestsBedsSection.baby-bed-count.test.jsx` (5 tests) — shown with a child only;
hidden on a property with no baby allowance or no cot; bound = availability, not the party.
`ReservationPage.baby-bed-count.test.jsx` (2 tests) — reset to 0 when the party empties; a count above the
babies is kept. `CompositionCard.placement.test.jsx` — the placement call carries the fiche's id.
Updated to the new rule: `ReservationPage.baby-bed-dates.test.jsx`, `public-resource-baby-bed-flag`, the
public-API mocks and the composed placement tests.

**E2E / manual:** fiche at 390 px and 1280 px; widget on the local WordPress: 1 baby → 2 cots, quote
shows 10 €, request stores 2.

## 8. Out of scope

- Changing the J-7 mail wording or the platform intakes' default (rule 10).
- Showing the counter to a party with no baby and no child.
- A per-property cot stock in a different shape than the resources catalogue.

## 9. Open questions

Resolved 2026-12-07 (Adrien, mock-up arbitrages):
1. Site bound → the cots **free on the chosen dates** (rule 6), the property's stock before any date.
2. Composed fiche (privatization / multi) → **same rule** (rule 8).
3. Platform intakes → keep **one cot per baby** as the proposal (rule 10).
