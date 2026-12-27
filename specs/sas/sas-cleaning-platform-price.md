# Cleaning priced at the guest's platform fee, sold in the guest app when the stay lacks it

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/sas-cleaning-platform-price` |
| **Created** | 2026-12-26 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

Since 2026-10-26 the Gîte's Airbnb listing bills a cleaning fee of **122 €** (80 € ménage + 22.92 € for the
checkout chores an Airbnb guest no longer does, grossed up by Airbnb's 15.5 % host fee —
`specs/platforms/airbnb-no-checkout-chores.md` §1). The recipe stores it per property, as a net, in
`properties.platformCleaningFees` (`specs/pricing/tariff-recipe-platform-cleaning-fee.md`); the « Plateformes »
grid grosses it up with the commission read at that moment (`propertiesModel.platformPrices`).

Airbnb stays booked **before** that date carry no cleaning. Their guest can only buy it on site, and every place
that sells it prices the core's cleaning option at the lodging's catalogue price — **80 €** at the Gîte, the price
of every other channel — so an Airbnb guest of the old policy pays 42 € less than one who booked after the change
(found on 2026-12-26, reservation HMN2HQHJAQ, booked 2026-10-24):
- the arrival SAS offer (`getSasUpsellOptions().cleaning`);
- the guest app's shop, which can already sell it once per stay (`specs/guest-app/guest-app.md` rule 115) but
  does not: the cleaning option has no « Vendu dans l'app » row (`guest_app_items`), so the guest never sees it.

Rule 115 also only knows a cleaning carried as the catalogue option: a stay whose cleaning is a custom line
(« Frais de ménage (Airbnb) », written by the Airbnb intake) or included by the lodging's default would be offered
a second one.

## 2. Goal

A guest whose stay does not include the cleaning can buy it in the guest app, and wherever it is bought (app,
arrival SAS, fiche) a guest of a platform that bills a cleaning fee pays that platform's price (122 € for an
Airbnb guest at the Gîte).

## 3. Functional rules

### Price

1. **The platform's cleaning fee prices the stay's cleaning option.** When the reservation's `platform` matches
   an entry of its property's `platformCleaningFees` (case-insensitive, trimmed — the match `platformPrices`
   already uses) whose `cleaningNet` is above 0, the core's cleaning option (`autoOptionType = 'cleaning'`) is
   priced for that stay at that entry's gross: the `cleaningFee` the « Plateformes » grid shows
   (`grossFromNet(net, commission)`, whole euro up, the commission read now). Gîte + Airbnb today: 122 €.
2. **Otherwise the catalogue price stays**: no entry for the platform, an entry with `cleaningNet` 0 (L'Estiva
   on Airbnb only bills chores, its ménage is in the nightly price), a direct stay or any other channel →
   per-property override, then the option's price, as today.
3. **One resolution, read everywhere.** The engine's pricing input of a stay applies rule 1, so the shop's quote
   and order (core sale service), the arrival SAS offer and commit, and a cleaning added on the fiche all carry
   the same price. The shop card shows it too.
4. **Generic, never a platform name in the code**: the rule reads the stored fees, so any channel the recipe
   gives a cleaning fee follows it.
5. A line already written keeps its price (frozen lines, `guest-app.md` rule 74).

### Guest app shop

6. **The cleaning is sold in the shop**: the operator switches « Vendu dans l'app » on for the cleaning option
   in Studio (data, no code — rule 115). Done by Adrien after the merge (or by Claude on his go).
7. **Hidden when the stay already has it** (amends rule 115, which greyed it): the shop does not list the
   cleaning when the stay already has a cleaning — `isCleaningSoldForReservation` (a catalogue cleaning line, a
   custom line named « ménage », the lodging's default offered cleaning) or an order of it that stands. A quote or
   an order of it then still answers `unavailable` « Déjà prévu pour votre séjour » (409 `ITEM_UNAVAILABLE`), so a
   stale screen never sells a second one.
8. Nothing else moves: one cleaning per order (`quantityBoundOf` = 1), the departure SAS still never bills a ménage
   on a chore-free channel (`airbnb-no-checkout-chores` rule 7), the e-mails are unchanged.

**Edge cases:**
- Malformed `platformCleaningFees` JSON → catalogue price (as `platformPrices` treats it).
- Platform with a fee but a 0 % commission → gross = net, whole euro up.
- Reservation with no platform (direct) → catalogue price.
- Demo stay of the guest app → catalogue price (no platform).

---

## 4. Architecture

### 4.1 Server side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `models/` | `server/src/domains/reservations/models/pricingInputModel.js` | T | The stay's catalogue prices the cleaning option at the platform's gross fee (rule 1) |
| `models/` | `server/src/domains/reservations/models/reservationsSasOffersModel.js` | T | `getSasUpsellOptions().cleaning` reads the same resolved price; `getStayCleaningPrice(reservationId)` serves it (null = catalogue); `getCleaningPriceForProperty(propertyId, platform)` — the SAS page's « Tarif ménage » and the departure bill — prefers it |
| `utils/` | `server/src/domains/reservations/utils/platformCleaningPrice.js` | C | Pure: `{ platform, platformCleaningFees, commissionPercentOf }` → the gross cleaning fee, or null = catalogue price (rules 1, 2, 4) |
| `models/` | `server/src/domains/reservations/models/platformCleaningPriceModel.js` | C | Reads the property's fees (`read_properties`) and the commission (pricing settings provider), calls the util: the one read of the engine input and the SAS offer (rule 3) |
| plugin | `server/src/plugins/guest-app/sellable.js` | T | Rule 7: a stay that has the cleaning does not list it |
| plugin | `server/src/plugins/guest-app/controllers/shopController.js` | T | Feeds « has the cleaning » (`isCleaningSoldForReservation`) and the stay's cleaning price (`getStayCleaningPrice`, applied to every cleaning article of the lodging, as the engine does) to the shop; the shop read drops the taken cleaning |
| plugin | `server/src/plugins/sas/controller.js` | T | `GET /sas` serves `cleaning.price` at the platform price, so the page shows what the commit bills |
| plugin | `server/src/plugins/guest-app/index.js` | T | The reminder e-mails do not announce the shop for a cleaning the stay already has |
| SDK | `server/src/plugins/sdk/coreModules.json` | T | Publishes `reservationsModel.getStayCleaningPrice` (history `next`, `sdk--added` fragment) |
| tests | `server/src/tests/platformCleaningPrice.unit.test.js` | C | Rules 1, 2, 4 and edge cases (5 tests) |
| tests | `server/src/tests/sas-cleaning-platform-price.unit.test.js` | C | The SAS offer: 122 €, other channels, commission read now, a written line (5 tests) |
| plugin tests | `server/src/plugins/guest-app/tests/guest-app-cleaning-once-per-stay.unit.test.js` | T | Rule 7 (custom line, default offered, hidden) and the 122 € quote, a retired cleaning article listed first (7 tests) |

The commission is read through the existing pricing settings provider (`platformPrice` commissionRate), as
`propertiesModel.platformPrices` does. One new SDK read, `reservationsModel.getStayCleaningPrice` (fragments `sdk--added` and `guest-app--changed`). `docs/architecture/model.mjs` maps the new util.

### 4.2 Client side

None: the shop and the SAS render the price and the items they are served.

### 4.3 API

`GET /api/reservations/:id/sas`, the guest app shop read and `POST /orders/quote` — same shapes, the cleaning at
the platform price; the shop read omits the cleaning when the stay already has it.

## 5. Data model

Unchanged. One data action (rule 6): `guest_app_items` row `option:<cleaning id>`, `sold = 1`, via Studio.

## 6. UI / UX

The shop shows the existing article card « Ménage » (122 € for an Airbnb guest at the Gîte, 80 € otherwise at the
Gîte, 30 € at L'Estiva), only while the stay has no cleaning; no new component. The SAS ménage page shows the
same price. Same on mobile (the app is mobile-first) and desktop.

## 7. Test plan

Server unit: Airbnb at a property with a cleaning fee → 122 € in the engine, the SAS offer and the shop quote;
chores-only entry → catalogue price; direct / Booking → catalogue price; case and spaces in the platform name;
malformed JSON → catalogue price; a written line keeps its price. Shop: cleaning hidden with a catalogue line, a
« Frais de ménage (Airbnb) » custom line, a default offered cleaning, a standing order; ordering it then → 409.

Manual: on a copy of the production base, the guest app of an old Airbnb stay at the Gîte lists « Ménage » at
122 €; a Booking stay at 80 €; a stay with the cleaning does not list it; the arrival SAS shows 122 €; at 375 px.

## 8. Out of scope

- Repricing a cleaning line already on a fiche.
- A per-platform price on other options.

## 9. Open questions

### Resolved
- 2026-12-26 — Price offered to an Airbnb guest without cleaning: the Airbnb gross (122 €), not the net
  (103 €) nor a hand-typed amount (Adrien).
- 2026-12-26 — The cleaning is sold in the guest app shop when the stay neither took it nor includes it
  (Adrien); hidden, not greyed, when it does.
