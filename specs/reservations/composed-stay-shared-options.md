# Composed stays — stay-wide options, one card per property, beds per property, readable titles

| Field | Value |
|---|---|
| **Status** | Implemented (phase 1: rules 1–15, 17–20 · phase 2: rules 16, 21, 22; `fix/composed-stay-baby-beds` merged as #1160) |
| **Split with** | `guestflow-plugin-domain-privatization`: rules 3-16, 20-23 |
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

### Stay-wide articles
1. **A catalogue flag: « Commune à tout le séjour »** (`options.stayWide INTEGER NOT NULL DEFAULT 0`), a checkbox of the option form on the Options page, with the helper « Sur une fiche à plusieurs logements ou une privatisation, l'option n'apparaît qu'une fois, pour tout le groupe. »
   - It means nothing on a one-property fiche, which is unchanged.
   - A resource is always stay-wide already (multi-property-stays rule 15, « Séjour » group); the flag is on options only.
2. **Seeded once by a migration** (`option_stay_wide_v1`): ticked on every option filed in the category « Boissons », « Animations » or « Restauration » (exact text match on `options.category`, case and accents ignored), on every option of type `early_check_in` or `late_check_out`, and on the cancellation insurance (`isCancellationInsurance = 1`). Recorded, never re-run: an option the operator unticks stays unticked.
   - **Arrival and departure articles created later** (a new property gets its own « Arrivée anticipée » / « Départ tardif ») are created ticked.
   - **New option:** the checkbox starts ticked when the category typed already holds a stay-wide option, unticked otherwise. The server says which categories these are (`stayWideCategories` in the options list payload); the form does not derive it.
### Titles (whole application)
17. **`sectionHeader` = serif 600, 1.3 rem (1.2 rem on xs), line-height 1.25** — the `h2` of every card (Séjour, Client, a property, Options du séjour, Finance, Notes…) and of empty states (Adrien, Q5: everywhere).
18. **New variant `subsectionHeader` = Inter 600, 1 rem, line-height 1.35, ink** — the `h3` inside a card: « Options », « Paiements », « Options personnalisées », « Ressources », an option category's title. Mapped to `h3`.
19. **No local `fontSize` on a title.** The `sx={{ fontSize: … }}` overrides on `sectionHeader` in the reservation components go; a sub-title uses `subsectionHeader`. `DESIGN.md` § Typography records both variants and this rule.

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

### 4.3 API contract

| Method | Endpoint | Change |
|---|---|---|
| GET/POST/PUT | `/api/options` | `stayWide` (boolean) on an option; the list adds `stayWideCategories: string[]` |
| POST/PUT | `/api/devis`, `/api/reservations` (+ quote bodies) | an option line may carry `stayWide: true` (composed stays only; refused elsewhere, `OPTION_STAY_WIDE`); `stayComposition.properties[]` gains `doubleBeds`, `singleBeds` (null = suggested) |
| POST | `/api/privatizations/quote` | each property row gains `beds: { doubleBeds, singleBeds, suggested, maxDoubleBeds, maxSingleBeds, note? }`; `optionGroups` gains a `stay` group with the stay-wide lines (price, free units, quantity — the client sums nothing) |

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
