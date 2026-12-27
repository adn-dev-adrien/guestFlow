# Composed stays — stay-wide options, one card per property, beds per property, readable titles

| Field | Value |
|---|---|
| **Status** | Implemented (phase 1: rules 1–15, 17–20 · phase 2: rules 16, 21, 22; `fix/composed-stay-baby-beds` merged as #1160) |
| **Branch** | `feature/composed-stay-shared-options` |
| **Created** | 2026-11-30 |
| **Author** | Adrien |
| **Related PR** | [#1162](https://github.com/adn-dev-adrien/guestFlow/pull/1162) |
| **Mock-up** | [`docs/specs/2026-11-30-composed-stay-shared-options.html`](../../docs/specs/2026-11-30-composed-stay-shared-options.html) |
| **Amends** | [`multi-property-stays.md`](multi-property-stays.md) rules 4, 15–17, 21 and §8 (« Linen counts per property » leaves Out of scope) · [`DESIGN.md`](../../DESIGN.md) § Typography |
| **Depends on** | `fix/composed-stay-baby-beds` (multi-property-stays rule 32, another session). Implementation starts from `master` **after** that branch is merged: both touch the plugin's migrations and the property tile. |

---

## 1. Context

Operator feedback (Adrien, 2026-11-30) on the 4.10.1 composed fiche (« Plusieurs logements », « Privatisation du domaine »):

- Every property group repeats its whole catalogue. Drinks (« Boissons »), activities (« Animations »), food (« Restauration »), « Arrivée anticipée », « Départ tardif » and « Assurance annulation » are read once per property: three properties, three beer lists. These articles are bought for the party, not for a house.
- The property groups are plain headings inside one « Options et ressources » card: nothing shows where one property ends.
- The fiche's titles are barely larger than the text: a card title (`sectionHeader`) is 1.05 rem, a property name inside the card is 1.05 rem too, « Options » 0.95 rem.
- A composed fiche hides the linen card's single/double bed inputs (multi-property-stays rule 4) and the save never sets `reservations.singleBeds / doubleBeds`. **The laundry counts no sheet for a composed stay.**

## 2. Goal

On a composed fiche the operator reads each property in its own card, with only what belongs to that house. They read the party's own articles once, in a last card « Options du séjour », and type the beds of each property where they type them on a one-property fiche. The fiche's titles stand out.

## 3. Functional rules

Numbered rules keep their numbers. This spec's rules are cited as « composed-stay-shared-options rule N ».

### Stay-wide articles

1. **A catalogue flag: « Commune à tout le séjour »** (`options.stayWide INTEGER NOT NULL DEFAULT 0`), a checkbox of the option form on the Options page, with the helper « Sur une fiche à plusieurs logements ou une privatisation, l'option n'apparaît qu'une fois, pour tout le groupe. »
   - It means nothing on a one-property fiche, which is unchanged.
   - A resource is always stay-wide already (multi-property-stays rule 15, « Séjour » group); the flag is on options only.
2. **Seeded once by a migration** (`option_stay_wide_v1`): ticked on every option filed in the category « Boissons », « Animations » or « Restauration » (exact text match on `options.category`, case and accents ignored), on every option of type `early_check_in` or `late_check_out`, and on the cancellation insurance (`isCancellationInsurance = 1`). Recorded, never re-run: an option the operator unticks stays unticked.
   - **Arrival and departure articles created later** (a new property gets its own « Arrivée anticipée » / « Départ tardif ») are created ticked.
   - **New option:** the checkbox starts ticked when the category typed already holds a stay-wide option, unticked otherwise. The server says which categories these are (`stayWideCategories` in the options list payload); the form does not derive it.
3. **On a composed fiche, a stay-wide article is one line for the whole stay.** It is never shown in a property's card; it shows once in the « Options du séjour » card (rule 9), whichever included properties offer it. _(Amended 2026-12-08 by [composed-stay-solo-parity](composed-stay-solo-parity.md) rule 11: for « Arrivée anticipée » / « Départ tardif » the single line is the SUM of each included property's own amount, with `perProperty` detail (« Granja 111,33 € · Estiva 59,67 € »))_
   - It is offered when **at least one included property** offers it (its `property_options` link). A property that does not offer it brings neither its price, nor its free units, nor its « Comprise ».
   - **The arrival and departure articles are matched by type**, not by id: each property has its own « Arrivée anticipée » / « Départ tardif » option (`autoOptionType` `early_check_in` / `late_check_out`). The common line is the lead property's option (multi-property-stays rule 22) when the lead offers one, else the first included property's (largest first). This replaces multi-property-stays rule 21's « from the lead's night »: the price follows rule 4.
4. **Price = the highest of the included properties that offer it** (Adrien, Q2): for each such property, its `property_option_prices` override, else the option's catalogue price; the line takes the maximum. For matched-by-type articles (rule 3), the highest among the properties' own options of that type. _(Amended 2026-12-08 by [composed-stay-solo-parity](composed-stay-solo-parity.md) rule 10-11: not for the timed articles « Arrivée anticipée » / « Départ tardif »: each property bills its own and the line is their sum; every other stay-wide article keeps the highest price)_
   - A percentage price (`percent_of_stay`, e.g. the insurance) applies to **the whole stay**, as it already does: the rate is the highest rate. _(Amended 2026-12-09, loop Dec r2 privatization-8: a `percent_of_stay` line **scoped to a property** — the insurance not ticked « Commune » — is a percentage of THAT property's own accommodation (its nights after the discount plus the surcharge it bills; under a manual price or a « Remise € » on the nights — loop Dec r2 round 2, privatization-c1 — the base less the surcharges is spread on the properties' nights, extra beds weighing in, and each property's own surcharge is added back, so the line equals the one its own fiche bills at that nights share, to the cent), what its own one-property fiche bills, never of the whole stay: a line on each property bills what the stay-wide line bills, `composed-stay-insurance-property-line`, `composed-stay-insurance-negotiated`. Amended 2026-12-10, loop Dec r2 round 3, privatization-d2: when the base is below the sum of the surcharges (a negotiated price of 200 / 100 / 0 € against 225 € of surcharge), the base is spread on the surcharges alone and the nights get nothing, so the lines still add up to the stay-wide line — 8,00 / 4,00 / 0 at 4 %.)_
   - The price is locked once sold (devis-extras-parity-and-price-lock): a stored line keeps its sold unit price when the properties or their prices change.
5. **Quantity counts the whole party.** A per-person article counts every person placed on the stay (all properties), a per-person-per-night article that times the nights, a per-night article the nights. A per-stay article is one unit, or the typed quantity.
6. **Free units (welcome pack) = the sum of the free units of the included properties that offer it** (Adrien, Q3), in multi. A privatization grants none of the catalogue's free units (multi-property-stays rule 17); its « Comprise » still counts (rule 7). The ledger of a stay-wide line is keyed `stay:<optionId>`.
7. **« Comprise » at a property becomes free units for the people placed there** (Adrien, 2026-11-30). In multi and in a privatization (2026-12-07), when an included property's default marks a stay-wide article offered (`property_option_defaults.offered`), that property contributes, on top of rule 6, as many free units as its own share of the quantity: the people placed there (× nights for a per-person-per-night article), or 1 for a per-stay or per-night article (per-night: × nights). The line is pre-selected. The rest is paid at the rule-4 price.
   - Example: breakfast per person per night, 8 € at La Granja (6 people), « Comprise » at Aventura Lodge (4 people), 3 nights → 30 units, 12 free, 18 × 8 € = 144 €.
   - The included-service guard (multi-property-stays rule 28) applies to the common line: a save that drops a line pre-selected by a « Comprise » puts it back, as on a one-property fiche.
   - A privatization offers nothing (unchanged).
8. **Pre-selection in multi:** a stay-wide article is pre-selected when any included property's defaults pre-select it (`property_option_defaults`), once. « Offrir » on the summary offers the whole common line.

### Layout of a composed fiche

9. **One card per included property, then « Options du séjour », then « Finance »** (Adrien, Q4). The « Options et ressources » card of a composed fiche is replaced by sibling cards, at the level of « Client » and « Finance » (DESIGN.md: never a card in a card). Order: Séjour → composition card → Client → one card per included property (largest first, the lead first) → **« Options du séjour »** (Adrien, Q8) → Finance → Notes.
   - **A property card** (`h2` = the property name) shows a muted line « 6 personnes · logement principal » (the lead) or « 4 personnes », then « Options » (`h3`) and that property's non-stay-wide articles: Ménage, Linge de lit, Linge de toilette, Lit bébé, and any article it sells that is not stay-wide.
   - **« Options du séjour »** (`h2`) shows the muted line « 10 personnes · 2 logements », then the « Forfait privatisation » (privatization, unchanged rule 13), the uncategorised stay-wide articles (Arrivée anticipée, Départ tardif, Assurance annulation, in the catalogue order), the stay-wide categories as today's collapsible sections, then « Options personnalisées » and « Ressources ».
   - A property that sells nothing but stay-wide articles still gets its card (its name and people), with « Aucune option propre à ce logement. » (`EmptyState` not used: a single muted line).
   - Mobile: same order, one column, the same cards.
10. **The stored lines keep their place.** A line a stored composed fiche sold on a property (`propertyId` set, not stay-wide) stays in that property's card at its sold price, even when its article has become stay-wide since. A new line of that article goes to « Options du séjour ». The PDF and the invoice print stay-wide lines with the other options, under « Séjour » (multi-property-stays §4.1, `devisPdf` « Séjour » group last).
11. **The summary (`PricingSummary`)** labels a stay-wide line without a property suffix; a property line keeps its suffix (multi-property-stays rule 15).

### Beds per property

12. **Doubles and singles are typed per property, in that property's « Linge de lit » line** (Adrien, Q6), exactly as on a one-property fiche (bed-config-in-linen-card rules 2, 3): the « Lits doubles » / « Lits simples » counters show under the line. The line is mandatory on a composed stay (rule 20), so they always show for a property that offers bed linen; a property whose catalogue has no linen option shows them on its card under « Options », and counts 0 sheets.
    - Each counter shows the property's inventory as helper: « 4 dans le logement ».
    - **Bounds, the server's:** `0 ≤ doubles ≤ properties.doubleBeds`, `0 ≤ singles ≤ properties.singleBeds`. Above it the save is refused on the field (`properties.<id>.doubleBeds` / `.singleBeds`, « 4 au plus : 4 lits doubles dans ce logement. »). The stepper's own bound is ergonomic only.
    - Too few beds for the party is no longer a per-property warning: from phase 2 the beds decide the placement (rule 21), and a person left without a bed is the composition's refusal « 2 personnes sans lit ».
13. **Starting values: the server's suggestion** _(amended 2026-12-07 by [composed-stay-party-per-property](composed-stay-party-per-property.md): the people placed in a property can now be typed per property from its tile (party-per-property rules 7, 10); the beds still follow them, and a hand split is never re-placed by the server.)_ (Adrien, Q7): `suggestBedDistribution` for the people placed in that property, within its inventory — the same calculation as « Suggérer les lits ». The helper reads « Suggéré pour 6 personnes ». While the operator has not typed them, they follow the placement; a typed number is kept (« Tapé à la main ») and lowered to the inventory when it exceeds it. « Répartir automatiquement » puts every property back to the suggestion.
14. **Storage:** `privatization_properties.doubleBeds INTEGER NULL`, `singleBeds INTEGER NULL` (plugin migration `linen_beds_v1`, after the other session's `baby_beds_v1`). NULL = the suggestion, so every stored row reads the suggestion.
15. **The fiche's own counts are the sum.** The save sets `reservations.doubleBeds / singleBeds` = the sum over the included properties **whose bed-linen line is on**. The laundry (`laundryModel`, explicit-option rule) then counts a composed stay with no change of its own. The bed-config invariant (no linen line → 0) keeps holding.
16. **Baby beds join the same line — phase 2, after the other session's merge** (Adrien, 2026-11-30). The « Lits bébé » counter of multi-property-stays rule 32 leaves the property tile for that property's card:
    - under the doubles and singles of the property's « Linge de lit » line, as the third counter (the line is mandatory, rule 20);
    - for a property whose catalogue has no linen option, with the doubles and singles on that property's card, under its options (rule 12): one place for the three counters. The cot stays billed and counted in the stock without linen (bed-config follow-up #6).
    - The cot price is still computed only for the occupied properties that have cots (`cotPrice`, the E2E time budget of #1160).
    - Rule 32's bounds, defaults, notes and storage are unchanged: only the place of the counter moves.
    - Phase 2 is a second commit on this branch if the other session has merged by then, else a follow-up PR.

### Mandatory lines and placement from the beds (Adrien, 2026-11-30)

20. **« Ménage » and « Linge de lit » are mandatory for every included property** that offers them, in multi and in a privatization. The server adds them when the body leaves them out and ignores a body that turns them off; their switch is locked ON with the badge « Obligatoire ». A « Comprise » default stays offered, in multi and in a privatization. **Which article:** the property's live one at its own price (`property_option_prices`), the one its defaults name first; never an archived article the property is still linked to (2026-12-07: L'Estiva, still linked to a retired « Ménage », got a second, billed cleaning line). **A stored reservation** without one of these lines never gets it (as the forfait, multi-property-stays rule 13); **a stored devis** is re-quoted and gets the line of an included property that carries no line of that family (no second cleaning beside one it already holds, even a retired article) (2026-12-07: Billard and Annexe, whose « Ménage » was linked after the devis was saved). This replaces multi-property-stays Q1 (cleaning could be unticked per property). *(Phase 1.)*
21. **The beds decide how many people sleep in each property** *(phase 2, implemented)* _(amended 2026-12-07 by [composed-stay-party-per-property](composed-stay-party-per-property.md): the beds still bound a property alone: party-per-property rule 8 reads the same places as the bound of the tile counters, the group does not bound them.)_. A double counts 2 places, a single 1, a cot 1 baby.
    - A property whose beds were typed holds at most `2 × doubles + singles` people and as many babies as its typed cots; a property with untyped beds holds up to its `maxGuests` / `maxBabies`, as today.
    - The server places the party largest property first, adults then children, within those places (privatization rule 5 with the typed places as the bound), then multi-property-stays rule 31's spread among the properties with untyped beds.
    - Untyped beds are then the suggestion for the people placed (rule 13). Typing a bed count re-places the party.
    - « Typed » is per counter: once one of a property's doubles / singles is typed, the other counter counts only what it holds (an untyped one counts none); each typed counter is lowered to the inventory. The server's own refusal of a body that holds more people than the places reads « Estiva : 5 personnes au plus (lits tapés) ».
    - Typed cots bound the babies of the property (an untyped one keeps `maxBabies`); a typed 0 holds no baby.
    - A person left without a place is refused at save and named in the strip, « 2 personnes sans lit » (privatization rule 7). More places than people is accepted: the laundry counts the beds typed.
22. **« Ajuster » / « Personnes ici » leave the property tiles** *(phase 2, implemented)* _(amended 2026-12-07 by [composed-stay-party-per-property](composed-stay-party-per-property.md): the tiles now carry « Adultes / Enfants / Bébés » counters (party-per-property rules 2, 7): the first change puts the whole placement by hand, and « Répartir automatiquement » gives it back to the server.)_. The placement is always the server's. The operator acts on it through the party, the « Occupé / Bloqué seulement » switch, the extra beds, the beds of rule 21, and « Répartir automatiquement » (which puts every property's beds back to the suggestion and re-places). The `override` of `/api/privatizations/placement` and `propose()` is removed. domain-privatization rule 5 and multi-property-stays rules 3, 8 and 31 are amended (the rule numbers stay).

23. **A processor's insurance price is shared out** *(2026-12-26, loop dec3 insurance-5)*: the price an insurance processor sets covers the whole stay; a line sold on one
    property carries that property's share of it (`its base / the sum of the bases of the properties that carry an insurance line`; a single line on one of several occupied properties carries the whole price), so lines on every property add up to the stay-wide price instead of billing it twice. The shares add up to the stay-wide price to the cent (largest remainder), and the net insured line total (`cancellationInsuredLineTotal`) sums every property's line.

### Titles (whole application)

17. **`sectionHeader` = serif 600, 1.3 rem (1.2 rem on xs), line-height 1.25** — the `h2` of every card (Séjour, Client, a property, Options du séjour, Finance, Notes…) and of empty states (Adrien, Q5: everywhere).
18. **New variant `subsectionHeader` = Inter 600, 1 rem, line-height 1.35, ink** — the `h3` inside a card: « Options », « Paiements », « Options personnalisées », « Ressources », an option category's title. Mapped to `h3`.
19. **No local `fontSize` on a title.** The `sx={{ fontSize: … }}` overrides on `sectionHeader` in the reservation components go; a sub-title uses `subsectionHeader`. `DESIGN.md` § Typography records both variants and this rule.

### Edge cases

- **One included property** (a multi fiche reduced to one): one property card, then « Options du séjour ».
- **A stay-wide article offered by no included property:** not shown (as any unoffered article).
- **Party change:** a stay-wide quantity follows the whole party; the free units of rule 7 follow the people placed per property.
- **A property unticked after a stay-wide line was sold:** the line keeps its sold unit price (price lock); its free units are recomputed from the remaining properties.
- **Stored composed fiches:** no stay-wide line yet; their lines stay per property (rule 10). No data is rewritten.
- **A stored arrival or departure line** (engine-derived, `stayWide = 0`): at the next save it moves to « Options du séjour » **at its sold unit price** (the stored snapshot is read when the stay has none); only its card changes.
- **Server-side re-saves** (extra sale, guest-app order, stored-figures migration) re-send a stored composed stay without its composition: its stay-wide lines are accepted because the stored fiche is composed.
- **Plugin off:** no composed fiche, so nothing of rules 3–16 shows. The Options page checkbox stays (rule 1).

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/database.js` | — | T | `options.stayWide INTEGER NOT NULL DEFAULT 0`; `reservation_options.stayWide INTEGER NOT NULL DEFAULT 0` (existing rows 0 = a property line); one-shot `option_stay_wide_v1` seed (rule 2) |
| `server/src/domains/catalogue/models/optionsModel.js` (or the options model in place) | — | T | Read/write `stayWide`; `stayWideCategories` in the list payload (rule 2) |
| `server/src/domains/reservations/models/pricingInputModel.js` | — | T | `composedStayOptions` builds the stay-wide catalogue: offering properties, max price (rule 4), type matching for early/late (rule 3), summed free units + « Comprise » free units (rules 6, 7), stay-wide pre-selection (rule 8) |
| `server/src/domains/pricing/utils/pricing/steps/extras.js`, `server/src/domains/pricing/utils/pricing/allowances.js` | — | T | A stay-wide line counts the whole party (rule 5); its ledger is `stay:<optionId>` (rule 6) |
| `server/src/domains/reservations/utils/composedIncludedServices.js` | — | T | The included-service guard restores a stay-wide line pre-selected by a « Comprise » (rule 7) |
| `server/src/domains/catalogue/utils/lineInputBounds.js` | — | T | A line is (article, property or stay): one stay-wide line per article |
| `server/src/domains/reservations/models/reservationsModel.js`, `server/src/domains/devis/models/devisModel.js` | — | T | Store `stayWide` on option lines; a new line of a stay-wide article on a composed stay is stored stay-wide (rule 10) |
| `server/src/plugins/domain-privatization/migrations.js` | — | T | `linen_beds_v1`: `privatization_properties.doubleBeds / singleBeds INTEGER NULL` (rule 14) |
| `server/src/plugins/domain-privatization/pricing.js`, `server/src/plugins/domain-privatization/placement.js` | — | T | Per-property bed suggestion via `suggestBedDistribution`, typed numbers kept / lowered / reset (rule 13), bounds and refusals (rule 12); the composition preview answers `beds: { doubleBeds, singleBeds, suggested, maxDoubleBeds, maxSingleBeds }` per property |
| `server/src/plugins/domain-privatization/save.js` | — | T | `reservations.doubleBeds / singleBeds` = sum over properties whose linen line is on (rule 15) |
| `server/src/domains/devis/utils/devisPdf.js` | — | T | Stay-wide lines in the « Séjour » group (rule 10) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/theme.js` | — | T | `sectionHeader` 1.3 / 1.2 rem; new `subsectionHeader` mapped to `h3` (rules 17, 18) |
| `client/src/components/reservation/ExtrasSection.jsx` | — | T | On a composed fiche, renders sibling cards: `PropertyOptionsCard` per property, then `StayOptionsCard`; drops the inline property headings and local title sizes (rules 9, 19) |
| `client/src/components/reservation/OptionRow.jsx` | — | T | The linen line of a property card shows the doubles/singles counters bound to that property (rule 12); the cot counter as third counter, or on the « Lit bébé » row of a property with no linen option (rule 16) |
| `client/src/components/reservation/OptionCategorySection.jsx`, `client/src/components/reservation/FinanceSection.jsx`, other reservation cards | — | T | Sub-titles → `subsectionHeader`; no local `fontSize` (rule 19) |
| `client/src/components/PricingSummary.jsx` | — | T | Stay-wide line without property suffix (rule 11) |
| `pages/options/…` (the option form) | — | T | « Commune à tout le séjour » checkbox, default from `stayWideCategories` (rules 1, 2) |
| `client/src/plugins/domain-privatization/CompositionCard.jsx` | — | T | The tile loses its cot counter (rule 16) and « Ajuster » / « Personnes ici » (rule 22); the typed beds re-place the party (rule 21), « Répartir automatiquement » sends `resetBeds` |

**Component reuse:** consumes `QuantityField`/the steppers in place, `OptionRow`, `OptionCategorySection`, `StatusBadge`. `PropertyOptionsCard` and `StayOptionsCard` stay inside `client/src/components/reservation/ExtrasSection.jsx` (specific to the fiche). No new generic component.

### 4.3 API contract

| Method | Endpoint | Change |
|---|---|---|
| GET/POST/PUT | `/api/options` | `stayWide` (boolean) on an option; the list adds `stayWideCategories: string[]` |
| POST/PUT | `/api/devis`, `/api/reservations` (+ quote bodies) | an option line may carry `stayWide: true` (composed stays only; refused elsewhere, `OPTION_STAY_WIDE`); `stayComposition.properties[]` gains `doubleBeds`, `singleBeds` (null = suggested) |
| POST | `/api/privatizations/quote` | each property row gains `beds: { doubleBeds, singleBeds, suggested, maxDoubleBeds, maxSingleBeds, note? }`; `optionGroups` gains a `stay` group with the stay-wide lines (price, free units, quantity — the client sums nothing) |

## 5. Data model

- `options.stayWide INTEGER NOT NULL DEFAULT 0` + one-shot seed (rule 2).
- `reservation_options.stayWide INTEGER NOT NULL DEFAULT 0`. Existing rows 0: every stored line keeps its meaning.
- `privatization_properties.doubleBeds INTEGER NULL`, `singleBeds INTEGER NULL`. NULL = suggestion.

**Data impact:** no stored line, price or quantity changes. The seed only ticks the catalogue flag. `reservations.singleBeds / doubleBeds` of a stored composed stay are set at its next save (laundry counts it from then on). `Migration` note in the changelog fragment.

## 6. UI / UX

See the mock-up (tab « Maquette de la fiche »). Desktop and mobile share the same column of cards; on xs the bed counters stack one per row, the cards pad `xs 1.5`. A property card's sub-line and the « Options du séjour » sub-line are muted, `tabular-nums`.

## 7. Test plan

### Server unit tests (one file per subject)
- [x] `plugins/domain-privatization/tests/composed-stay-insurance-processor-price.unit.test.js` (3) — rule 23: lines on every property add up exactly to the processor's stay-wide price, the net line total counts them all, one line on one of two occupied properties carries it whole
- [x] `composed-stay-shared-options-pricing.unit.test.js` — rules 3–8 (offered by any property, max price, early/late by type, whole-party quantities for each price type, percent of stay, free-unit sum, « Comprise » free units, none in privatization, price lock)
- [x] `composed-stay-shared-options-storage.unit.test.js` — rules 2, 10 (seed once and never re-run, `stayWideCategories`, stored property lines kept, new line stay-wide, refused on a one-property fiche, included-service guard)
- [x] `composed-stay-beds-placement.unit.test.js` — rules 21, 22 (typed places bound a property, overflow to the next, unplaced refused, untyped follows `maxGuests`, cots bound babies, spread skips typed properties, route re-places and `resetBeds`, `override` ignored)
- [x] `composed-stay-cleaning-choice.unit.test.js` — rules 7, 20 (2026-12-07: the live « Ménage » at each property's price, never a retired one still linked; « Comprise » offered in multi and in a privatization; a stored devis gets a missing cleaning but never a second one, a stored reservation does not)
- [x] `composed-stay-insurance-negotiated.unit.test.js` — rule 4 amended (loop Dec r2 round 2, privatization-c1: a property-scoped insurance line under a negotiated price or a « Remise € » equals its own fiche's at the nights share, to the cent; round 3, privatization-d2: below the surcharges the lines add up to the stay-wide line, 200 / 100 / 0 € rows; 22 cases)
- [x] `composed-stay-linen-beds.unit.test.js` — rules 12–15 (suggestion, typed kept/lowered/reset, bounds refusals, sum over linen-on properties, laundry counts a composed stay)

### Client (Vitest)
- [x] `ExtrasSection.composed-cards.test.jsx` — rule 9 (one card per property, « Options du séjour » last, no stay-wide article in a property card)
- [x] `OptionRow.composed-linen-beds.test.jsx` — rules 12–13
- [x] `OptionRow.composed-cots.test.jsx` — rule 16 (third counter, typing goes to the property, no counter where the server gave none, `Lit bébé` row without linen)
- [x] `CompositionCard.baby-beds.test.jsx`, `CompositionCard.placement.test.jsx` — rules 16, 21, 22 (no counter and no « Ajuster » on the tile, typed beds re-place, reset, note on the draft row)
- [x] `OptionsPage.stay-wide.test.jsx` — rules 1–2

### E2E
- [ ] Multi of two properties: breakfast once in « Options du séjour », priced at the highest, Aventura's free units; beds typed per property land in the laundry of the week.

### Manual UI verification
- [x] ≤ 600, ~900, ≥ 1200 (2026-11-30, Chromium on a copy of the dev database): a multi of two properties (one card each, « Options du séjour », breakfast at the highest price, mandatory linen/cleaning, bed counters, typed beds re-place the party: 2 doubles + 2 singles → 6 / 6 and 4 / 5) and a privatization (forfait, cards of the occupied property only); no horizontal scroll; card titles 20.8 px.
- [ ] The new title sizes on Réglages, Finance and a report page: not checked visually (only the fiche).

## 8. Out of scope

- One-property fiches (only the titles change for them).
- Rewriting stored composed lines into stay-wide lines.
- Per-property linen in the PDF.

## 9. Open questions

None open.

- Resolved 2026-11-30 (Q1): stay-wide is a per-option catalogue checkbox, seeded on Boissons, Animations, Restauration, early arrival, late departure, cancellation insurance.
- Resolved 2026-11-30 (Q2): a stay-wide article is priced at the highest price of the included properties that offer it.
- Resolved 2026-11-30 (Q3): free units = sum of the included properties' (multi), none in a privatization.
- Resolved 2026-11-30 (Q4): one card per property, at the level of Finance.
- Resolved 2026-11-30 (Q5): the title sizes change everywhere (`sectionHeader` + new `subsectionHeader`).
- Resolved 2026-11-30 (Q6): doubles and singles in each property's « Linge de lit » line; baby beds follow there once the other session has merged (rule 16).
- Resolved 2026-11-30 (Q7): beds start at the server's suggestion.
- Resolved 2026-11-30 (Q8): the common card is titled « Options du séjour ».
- Resolved 2026-11-30: a « Comprise » at one property gives free units for the people placed there (rule 7).
- Resolved 2026-11-30: with linen off, the cot counter sits on the property's « Lit bébé » row (rule 16); superseded the same day by rule 20 (linen mandatory), kept for a property with no linen option.
- Resolved 2026-11-30: cleaning and bed linen are mandatory per property on a composed stay (rule 20).
- Resolved 2026-12-07: the mandatory cleaning is the property's live article, never an archived one; a stored devis gets a missing mandatory line, a stored reservation does not (rule 20).
- Resolved 2026-11-30: the beds typed decide the placement, double = 2, single = 1, cot = 1 baby (rule 21); « Ajuster » is removed (rule 22).
