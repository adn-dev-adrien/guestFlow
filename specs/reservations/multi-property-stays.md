# Multi-property stays — privatization in the fiche, several properties on one fiche, departure from the minimum stay

| Field | Value |
|---|---|
| **Status** | Implemented — amendment of rules 16 and 32 (baby beds typed per property, 2026-11-30): Approved |
| **Split with** | `guestflow-plugin-domain-privatization`: rules 1-23, 28-33, 36-38 |
| **Branch** | `feature/multi-property-stays` |
| **Created** | 2026-11-29 |
| **Author** | Adrien |
| **Related PR** | [#1151](https://github.com/adn-dev-adrien/guestFlow/pull/1151) |
| **Mock-up** | [`docs/specs/2026-11-29-multi-property-stays.html`](../../docs/specs/2026-11-29-multi-property-stays.html) · baby beds per property: [`docs/specs/2026-11-30-composed-stay-baby-beds.html`](../../docs/specs/2026-11-30-composed-stay-baby-beds.html) |
| **Amends** | [`domain-privatization.md`](https://github.com/adn-dev-adrien/guestflow-plugin-domain-privatization/blob/main/specs/reservations/domain-privatization.md) (entry, page layout, price, options, cleaning, caution) |

---

## 1. Context

`domain-privatization` (4.10.0) privatizes the whole domain from one fiche. Operator feedback (Adrien, 2026-11-29):

- The privatization has its own entry (« Nouvelle privatisation » on the devis list) instead of the fiche's « Logement » field.
- Its card renders **at the bottom** of the fiche (`reservation.cards` slot, after Finance). The usual « Voyageurs » block is hidden, but the linen card's single/double bed inputs still render, and they mean nothing for the whole domain.
- The sleeping-plan tiles draw beds as green dots and rectangles (`BedStrip`). These add nothing to « 8 / 10 personnes ».
- The fiche has no price of the privatization itself: the price is only the sum of the properties.
- There is no way to rent **some** properties on one fiche (« location multiple »).
- The departure date is never proposed. The minimum stay is only discovered after the quote, when the field turns red.

The code survey found these gaps in how a composed stay handles options and charges:

- **Options come from the lead property only.** `pricingInputModel` loads `optionsById` for the fiche's `propertyId`. An option linked only to another property cannot be sold, and cleaning is one line: the lead's « Ménage ».
- **The client and the server disagree on the lead.** A new composed fiche loads `props[0]`, the first property by name (`ReservationPage.jsx` `initialPropId`), while the server files the stay under the largest occupied property. The defaults, the caution and the catalogue shown are therefore another property's.
- The baby-bed supplement is priced from the lead's catalogue.
- The caution is a single property's `defaultCautionAmount`.

## 2. Goal

From the fiche's « Logement » field, the operator picks one property, **several properties**, or **the whole domain**. The composition is entered at the top of the fiche, and each property brings its own price, options, cleaning, caution and tourist tax. On every fiche, setting the arrival proposes the departure at the season's minimum stay.

## 3. Functional rules

### Departure from the minimum stay (every fiche)
24. **When the arrival is set or changed**, the fiche sets the departure to arrival + the minimum nights of the arrival's season, **when the departure is empty or shorter than that minimum**. A longer stay already entered is kept.
    - The helper under the dates says why: « Départ posé à 3 nuits : minimum La Granja en haute saison. »
    - Changing the property, ticking a property in multi or switching to a privatization re-applies the rule when the stay has become too short.
25. **The minimum is the strictest of the stay's properties:** the fiche's property; in multi the chosen ones; in a privatization every property of the establishment. A property's minimum at an arrival date is `effectiveMinNightsForDate` of its pricing rules (`utils/pricing/nights.js`).
26. The minimum comes from the server: a new endpoint `GET /api/properties/min-nights?arrival=YYYY-MM-DD&propertyIds=1,2` answers `{ minNights, propertyId, propertyName, seasonLabel }`. The client never reads pricing rules.
27. Nothing else changes: the « Séjour trop court » check after the quote, and « Forcer » on save, stay as they are. A privatization still only informs (privatization rule 15).
34. **A new devis opens on today's arrival** (Adrien, 2026-12-07). « Nouveau devis » used to open without dates, and a privatization or a multi fiche shows no sleeping plan and no price until they are set. Its arrival is now today (the server's date, `useServerToday`), and rule 24 sets the departure once the fiche is loaded, then again when the operator picks « Privatisation du domaine » or « Plusieurs logements » (rule 24's re-application). Dates the entry point carries (the planning, `?startDate=`, a duplicated devis) are kept; a lone `?startDate=` gets its departure from rule 24 too. A new reservation still opens without dates.
35. **An arrival past the departure carries the stay along** (Adrien, 2026-12-07). Since rule 34 a new devis already has a departure, and the arrival field was bounded by it: moving a 1–3 September stay to October was refused. The arrival field has no upper bound any more. An arrival picked **on or after** the departure moves the departure to keep the number of nights the stay had (1–3 September → arrival 1 October → departure 3 October). An arrival still before the departure leaves it where it is. The number of nights is read **once, when the arrival field starts being edited** and kept until the field is left (a native date input fires a change per typed segment, so « 10 » then « 2027 » must not measure a stay already shortened or lengthened by the first segment; loop r1 reservations-calendar-sas-1, 2026-12-09); editing the departure ends it too. The departure the fiche had at that moment is kept as well: an arrival brought back **before** that departure leaves that departure, whatever intermediate value (Safari's segment-by-segment pick, arrow keys) carried it meanwhile (loop r2 reservations-calendar-sas-r2-1). Rule 24 then applies as usual: a carried stay shorter than the new arrival's minimum is lengthened. The planning strip (a click resets the stay to one night) is unchanged.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/reservations/models/pricingInputModel.js`, `server/src/domains/pricing/utils/pricing/steps/extras.js` | — | T | A composed stay hands the extras step per-property catalogues (sold articles kept per property) and per-property defaults; a line carries `propertyId`; « offered », free units, locked lines and cots are read per (property, option); the mandatory forfait is forced (never offered, one unit); `includedInRate` read per property |
| `server/src/domains/reservations/models/pricingInputModel.js`, `server/src/domains/pricing/utils/pricing/steps/extras.js` | — | T | Rule 32: a property's cot line counts its entry's `babyBeds` (typed, else babies placed); typed cots open that property's gate whatever the stay's total says |
| `server/src/domains/pricing/utils/pricing/allowances.js`, `server/src/domains/pricing/utils/pricing/compose.js` | — | T | `createFreeUnitsLedger({ scope })`: one ledger per property of a composed stay, snapshot keys `<propertyId>:<optionId>` |
| `server/src/domains/pricing/utils/composedCleaning.js` | — | C | `cleaningSummaryOf`: the merged « Ménage » of the summary (rule 18), through `isCleaningOption` |
| `server/src/domains/reservations/utils/composedIncludedServices.js` | — | C | `carriedIncludedServicesToRestore`: the included-service guard per property (rule 28), used by the reservation and devis updates |
| `server/src/domains/catalogue/utils/lineInputBounds.js` | — | T | A line is (article, line, property): one article on two properties is not a repeat (rule 29) |
| `server/src/domains/reservations/models/reservationsModel.js`, `server/src/domains/devis/models/devisModel.js` | — | T | Store `propertyId` on option lines (`reservation_options.propertyId NULL`); merge defaults per property for multi, none for privatization |
| `server/src/domains/catalogue/utils/propertyDefaultOptions.js` | — | T | `mergePropertyDefaultsIntoPayload` takes a property list and tags lines with `propertyId` |
| `server/src/database.js` | — | T | Migration: `reservation_options.propertyId INTEGER NULL` (existing rows NULL = the fiche's property) |
| `server/src/domains/catalogue/routes/properties.js`, `server/src/domains/catalogue/controllers/propertiesController.js` | — | T | `GET /api/properties/min-nights` (rule 26) |
| `server/src/domains/pricing/utils/pricing/nights.js` | — | T | Export a `minNightsAt(rules, date)` helper used by the endpoint (no behaviour change) |
| `server/src/domains/devis/utils/devisPdf.js` | — | T | Option rows grouped per property on a composed fiche, the « Séjour » group last |
| `server/src/plugins/hostSupport/pluginsController.js`, `server/src/domains/settings/models/pluginsModel.js` | — | T | Blocker counts multi fiches (edge case) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/components/reservation/StaySection.jsx` | — | T | « Logement » list gains the plugin's entries (from a new `reservation.propertyChoices` slot); helper line of rule 24 |
| `client/src/pages/ReservationPage.jsx` | — | T | Renders `reservation.compositionCard` right after `StaySection`; hides the Plateforme card and the linen bed inputs on a composed fiche; arrival → departure rule 24 via the endpoint; a new devis opens on today (rule 34); an arrival past the departure keeps the nights (rule 35); syncs `selectedProp` to the server's lead |
| `client/src/components/reservation/ExtrasSection.jsx`, `client/src/components/reservation/OptionRow.jsx` | — | T | Groups per property when the quote carries `composition.optionGroups`; « Séjour » group; bed inputs hidden when composed; a line the quote marks `mandatory` shows its switch locked on with « Obligatoire » and no « Offrir » (rule 13) |
| `client/src/components/PricingSummary.jsx` | — | T | One « Ménage » line rendered from the server's `composedCleaning`; option lines suffixed with their property on a composed fiche; « Offrir » acts on one (property, option) line |
| `client/src/hooks/useComposedWelcomePack.js`, `client/src/utils/welcomePackApply.js` | — | T / C | The multi welcome pack, one request per property; pack lines are keyed by (property, option) |
| `client/src/hooks/useComposedOptionDefaults.js`, `client/src/utils/ficheQuoteBody.js`, `client/src/utils/applyQuoteToForm.js`, `client/src/utils/bookingFormHydration.js` | — | T | A composed line carries its own `offered` (defaults, quote body, quote echo, hydration); the page-wide offered set is for a one-property fiche |
| `client/src/services/catalogueApi.js` | — | T | `getMinNights(arrival, propertyIds)` |
| `client/src/components/QuantityField.jsx` | — | T | Rule 33: generic `keepInPlace` prop — after a commit the field keeps its place on screen |
| `client/src/hooks/useKeepInPlace.js` | — | C | Rule 33: generic hook — scrolls the page by the distance an element moved until the layout is quiet; the operator's scroll ends it |

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| GET | `/api/properties/min-nights` | `arrival`, `propertyIds` (comma list) | `{ minNights, propertyId, propertyName, seasonLabel }` | Rule 26; `minNights` 1 when no rule |
| POST/PUT | `/api/devis`, `/api/reservations` | `stayComposition` gains `mode: 'privatization'\|'multi'`; option lines gain `propertyId` | unchanged | Refusal codes add `EMPTY_PROPERTY`, `NONE_CHOSEN`, `PROPERTY_TAKEN` |
| POST | `/api/devis`, `/api/reservations` quote bodies | an option line of a composed stay may carry its own `offered` | option lines carry `propertyId` and their own `offered`; the quote adds `composedCleaning: { total, lines[] }` (rule 18); the tariff snapshot keys a composed line's free units by `<propertyId>:<optionId>` | Rule 17 |
| POST | `/api/privatizations/placement` | each `properties[]` row may carry `babyBeds` (null/absent = one per baby); `resetBabyBeds: true` for « Répartir automatiquement » | `placed[]` rows gain `babyBeds` (null = untyped) and `babyBedsNote` | Rule 32 |
| POST | `/api/privatizations/quote` | same + `mode`; rows may carry `babyBeds` | each `optionGroups[].beds` gains `cots: { value, max, typed, price, helper } \| null`; a typed number above its bound adds the refusal `properties.<id>.babyBeds` | adds `availability:[{ propertyId, taken:{ label, startDate, endDate }\|null }]`, `bedInventory:{ doubleBeds, singleBeds, babyBeds, extraBeds }`, `optionGroups:[{ propertyId, name, lines[] }]`, `fee:{ perNight, amount }` | Live preview |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

See the other half.

## 8. Out of scope

See the other half.

## 8bis. Implementation notes (2026-11-29)

- The « Forfait privatisation » option is created ONCE (rule 13): at install, or by the first boot or activation after an upgrade from a database that never had it (found by its tag, so never twice); the creation is recorded, so a deleted option is never recreated.
- Rule 15 is carried by `reservation_options.propertyId`; the engine prices a line from its property's catalogue and counts the people placed there. The save refuses a line sold on a property the stay does not include (`OPTION_PROPERTY`) and the forfait on a multi fiche (`FEE_NOT_OFFERED`).
- The client asks for a confirmation when a fiche that already has options switches to or from a composed choice (rule 1).
- Known limits: a chosen property that becomes taken can still be unticked (only an unchosen taken property has its checkbox disabled); the engine-derived cot line of a composed stay follows its property's default « offered » (no « Offrir » on it); the included-service guard (rule 28) reads the mode the save's body carries, so a multi fiche saved with no composition body is not guarded. The « sold before the supplement » verdict of a cot line (baby-bed-supplement §3.3) is still read on the fiche's total cots and per cot option, not per property: with one cot option per property (not the case today — the seeded « Lit bébé » is one option linked to every property), a cot typed on a property whose option has no stored line, on a fiche that already stores cots elsewhere, would bill nothing (2026-11-30 review).

## 9. Open questions

See the other half.
