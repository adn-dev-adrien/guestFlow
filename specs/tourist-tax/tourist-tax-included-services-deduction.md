# Tourist tax — the dry night, net of the services included in the rate

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `fix/tourist-tax-included-services-deduction` |
| **Created** | 2026-08-22 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

Two days ago, [tourist-tax-base-accommodation-only.md](tourist-tax-base-accommodation-only.md)
(PR [#470](https://github.com/adn-dev-adrien/guestFlow/pull/470)) fixed a real bug: the tourist tax
moved whenever an extra was added, removed or re-routed to « Complément ». It did so by cutting
**both** levers that could move the base:

1. the platform brut back-solve (`brut − supplément − options hors Complément`) — correctly removed,
   and it stays removed;
2. the deduction of the **services included in the rate** (former rule 48 of
   [tariff-recipes/spec.md](../pricing/tariff-recipes.md)) — removed too, and that half went too far.

Lever 2 is not an extra polluting the base: it is the opposite. On the Lodge, Ménage (30 €/séjour),
Linge de lit (7 €/pers) and Linge de toilette (8 €/pers) are `property_option_defaults.offered = 1`.
They are **billed inside the nightly rate** — the guest pays them, invisibly, in the 359,79 € of a
3-night stay. The taxable base of a percentage-mode commune is the **accommodation**: the dry night.
A night rate that also buys cleaning and linen is not a dry night, and declaring it as such
over-declares the tax.

Since #470 the engine computes ([pricing.js:1973](../../server/src/domains/pricing/utils/pricing.js#L1973)):

```
base = customPrice ?? nights × (1 − remise)     →  ÷ nuits  ÷ 1,10 (TVA)  ÷ occupants  × 5 %  + 10 % dep
```

On the reference stay (Lodge, 3 nuits, 2 adultes, hébergement 359,79 €) that is **18,00 €**, where
the operator expects the tax on the *dry* night — 15,00 €.

#470 listed two genuine defects of the old deduction, and this spec must not re-import them:

- the linen lines were deducted `per_person`, so **the declared base shrank as the party grew**
  (2 pers → −60 €, 4 pers → −90 €) while the night price was going *up*;
- the deduction only applied **once the operator had ticked the line**, so two identical stays could
  declare different amounts depending on keystrokes.

## 2. Goal

On a percentage-mode property, the tourist tax is computed on the **dry night**: the accommodation
charged, minus the reference value of the services structurally included in the rate, divided by the
nights. That value is a fixed per-stay amount — it never depends on the size of the party — and the
included services can no longer be unticked on a reservation, so two identical stays always declare
the same amount.

## 3. Functional rules

1. **The base is the accommodation charged, net of the inclusions.**

   ```
   hébergement facturé = customPrice ?? (nuits du tarif × (1 − remise / 100))
   assiette             = max(0, hébergement facturé − Σ prestations comprises)
   prix de la nuit      = assiette ÷ nuits
   nuit HT              = prix de la nuit ÷ (1 + TVA / 100)
   taxe/adulte/nuit     = round(round(nuit HT ÷ occupants) × commune %) × (1 + dep % / 100)
   taxe                 = taxe/adulte/nuit × adultes × nuits
   ```

   Only the first line changes; everything downstream is untouched.

2. **« Prestation comprise » = a property default marked offered, and nothing else.** A line is
   deducted **iff** it carries the engine's `includedInRate` tag: an option that is a
   `property_option_defaults` row of this property with `offered = 1`, and is offered on this
   booking. A one-off commercial gesture (an option manually offered that is *not* a property
   default) is **not** deducted — rule 49 of `tariff-recipes/spec.md` stands, and a custom option is
   never deducted whatever its `offered` flag.

3. **The deducted value is a per-stay forfait, independent of the party.** For each included line the
   reference value is `unitPrice × quantity × multiplicateur(priceType)`, where the **person factor
   is the property's `basePriceIncludedGuests`** (the locked tariff's value when the reservation
   carries a snapshot — rule 12bis), **not** the real party. The night factor stays the real number
   of nights. On the Lodge (`basePriceIncludedGuests = 2`):

   | Prestation | Type | Valeur déduite |
   |---|---|---|
   | Ménage | `per_stay` 30 € | 30,00 € |
   | Linge de lit | `per_person` 7 € | 7 × 2 = 14,00 € |
   | Linge de toilette | `per_person` 8 € | 8 × 2 = 16,00 € |
   | **Total** | | **60,00 €** |

   — for 2 occupants as for 6. The `unitPrice` read is the **line's**, i.e. the per-property price
   override and, on a saved reservation, the frozen snapshot: changing an option's catalogue price
   never moves an existing declaration.

4. **The included services are mandatory on the fiche.** An option eligible to `includedInRate` — a
   current property default with `offered = 1` — renders with its Switch **checked and disabled**,
   captioned « Inclus », and cannot be unticked:
   - on a **new** reservation / devis: always (unchanged behaviour, widened from bed linen to every
     offered default);
   - on an **existing** reservation / devis: only when the reservation **already carries** the line.
     One that does not carry it keeps rendering as a normal off Switch and is never force-added —
     [reservation-option-immutability.md](../reservations/reservation-option-immutability.md) rules 3-4 stand.

5. **The server is the authority on rule 4.** Saving a reservation cannot drop an included line the
   stored reservation carries: on update, a property default with `offered = 1` present in the stored
   `reservation_options` and missing from the payload is re-injected before pricing. An option the
   stored reservation does **not** carry is still never added.

6. **The platform brut still does not feed the tax.** Rule 2 of
   `tourist-tax-base-accommodation-only.md` is unchanged: `platformGrossAmount` never derives the tax
   base, on any platform. The base is the tariff accommodation net of the inclusions, on a Lodgify
   booking as on a direct one.

7. **Every other extra stays inert.** Paid options, custom options, resources, auto-options, baby-bed
   supplements, mid-stay sales, end-of-stay complements and the `inComplement` routing have no effect
   on the base — whatever their state. Rule 4 of `tourist-tax-base-accommodation-only.md` stands, with
   the single documented exception of the `includedInRate` lines.

8. **The extra-guest surcharge stays out of the base.** Unchanged (decision of 2026-08-12,
   `tariff-recipes/spec.md` §9 Q2). It is neither added to the base nor deducted from it.

9. **The routing of the tax is untouched.** The three-way per-platform model (offered / reversed /
   collected on arrival), `touristTaxInComplement` and `touristTaxCollectedOnArrival` apply to the new
   amount exactly as before.

10. **Past stays stay frozen.** [tourist-tax-freeze-past-with-refresh.md](tourist-tax-freeze-past-with-refresh.md)
    takes precedence: a stay whose last night is before the 1st of the current month keeps its stored
    amount until the explicit refresh button is pressed. Nothing already declared to the commune moves
    on its own.

11. **Current and future stays re-price on their next save.** No migration, no backfill.

12. **`per_day_per_person` properties are untouched.** The Gîte's flat rate per adult per night is
    blind to every price, deduction included.

13. **The summary says the subtraction out loud.** `PricingSummary` renders again, under the tourist
    tax line and only when a deduction applies: « Base : 359,79 € − 60,00 € de prestations comprises ».
14. **The declaration declares what the fiche shows — to the cent (2026-08-22).** *Suivi financier →
    Taxe de séjour* does not read the stored tax: it re-prices the stay. It used to do so with **its
    own arithmetic** — accommodation after discount rebuilt from SQL, its own surcharge handling, its
    own base — and that arithmetic had drifted from the engine's: the same stay could be validated at
    13,05 € on its fiche and declared 14,85 € to the commune, and eight of the Lodge's eleven August
    stays differed by a few cents to a couple of euros for reasons that had nothing to do with this
    spec. The page now **replays the pricing engine** on each stay, from the persisted booking
    (`buildReservationEngineInput` → `calculateReservationQuote`), including the freeze of a past stay
    (`tourist-tax-freeze-past-with-refresh.md`): one stay, one amount, one engine. What remains the
    page's own business is **which** stays it lists (the attribution month, the payment gate, the
    platform mode) and the refunded-nights prorata. « Montant hébergement HT » follows: in percentage
    mode it is the taxable accommodation, net of the inclusions; elsewhere the accommodation charged,
    HT. `per_day_per_person` properties keep a 0 deduction — no price enters their tax.
15. **The declaration reports the assiette, not just the amount.** A new column **« Nuit HT /
    occupant »** carries the figure the commune's percentage form asks for — the cost of one night
    per occupant, HT — i.e. the fiche's own `(132,26 € HT/nuit ÷ 5 occupants)` divided out. It reads
    « — » on a `per_day_per_person` property, where no price enters the tax.
16. **A baby is an occupant (2026-08-22).** The tourist tax divides the night by the **occupants** —
    adults + children + teens + **babies**. `create` and `update` always passed `babies` to the
    engine; the live-preview path did not, neither in the fiche's payload nor in
    `reservationsController.calculatePrice`. A stay with a cot therefore displayed a tax computed on
    one head too few and stored another: Lodge #22275 showed **16,38 €** and declared **13,05 €**.
    Both ends now forward it, so the preview, the save and the declaration agree.

**Edge cases:**
- `basePriceIncludedGuests = 0` (a property where every guest is an extra) → the person factor falls
  back to the **real party size**, otherwise a `per_person` inclusion would be worth 0 €.
- Σ inclusions ≥ accommodation → base floored at 0 → tax 0. No negative tax is representable.
- Reservation predating the default (does not carry the line) → no deduction, and the line is not
  force-added (rule 4).
- Reservation imported by iCal with no price → base 0 → tax 0, as today.
- Platform that offers the tax (Airbnb) → the amount is still zeroed in our books; only the
  pass-through figure in `touristTaxOriginalTotal` changes.
- `percent_of_stay` inclusion (an insurance configured as an offered default) → deducted at its
  computed amount like any other line; it is a theoretical case, not a Lodge one.
- A booking whose included line was configured as a default **after** it was issued → the declaration
  deducts nothing for it (it does not carry the line), exactly like the fiche.
- A stay declared in a month whose tax was already remitted → untouched; rule 14 changes what the
  page computes, never which stays it lists (`tourist-tax-declaration-month-stay-end.md` still owns
  the attribution).

### Fixed at the 2026-10-27 spec review

17. **On a pinned brut the caption starts from the paid base.** `touristTaxBaseBeforeDeduction` was
    always the tariff accommodation, so a Booking stay entered at 450 € (4 adults, 62 € of supplement
    in the brut) read « Base : 359,79 € − 60,00 € de prestations comprises » while the tax was computed
    on 450 − 62 − 60. With a brut it is now `brut − extras − taxe retenue − supplément in the brut`
    (388 €), so « X − Y » is the base the tax used. Without a brut nothing changes.

---

## 4. Architecture

> **Fat backend, thin frontend.** The deduction, its party-independent factor and the re-injection of
> a carried default all live on the server. The client only disables a Switch and renders a caption
> the server already priced.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/reservations/routes/` | — | — | (none) |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | Rule 5 — on update, re-injects into `selectedOptions` / `offeredOptionIds` a property default `offered = 1` that the stored reservation carries and the payload dropped. Rule 16 — `calculatePrice` forwards `babies` to the engine |
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/pricing.js` | T | 2026-10-27 (rule 17) — `touristTaxBaseBeforeDeduction` is the paid base (brut − extras − taxe retenue − supplément) when a brut is pinned. |
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/financeModel.js`, `server/src/domains/finance/models/financeTouristTaxModel.js` | T | Rules 14-15 — `getTouristTaxExtraction` drops its own pricing arithmetic and replays the engine per stay (freeze included); exposes `nightPricePerOccupantHt` + `includedServicesDeduction` |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/reservationEngineInput.js` | C | `buildReservationEngineInput` — the persisted booking in the shape the engine expects. Moved out of `server/src/domains/payments/utils/forceItemContribsCapture.js`, which now imports it: two callers, one replay |
| `server/src/domains/finance/utils/` | `server/src/domains/finance/utils/financeCalcs.js` | T | `computeAccommodationAmountAfterDiscount` **removed** — the declaration was its only caller and it is the arithmetic rule 14 replaces (CLAUDE.md §7, no dead code) |
| `server/src/middleware/` | — | — | (none) |
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/pricing.js` | T | Rules 1-3 — `sumIncludedServicesDeduction` (exported, shared with `financeModel` per rule 14) computes the forfait; `taxBaseAccommodation` = the accommodation charged minus it; re-exposes `touristTaxBaseBeforeDeduction` |
| `server/src/scheduledTasks.js` | — | — | (none) |
| `server/src/database.js` | — | — | (none) |

**Notes:**
- The whole pricing change sits in the block at
  [pricing.js:1966-1980](../../server/src/domains/pricing/utils/pricing.js#L1966): `taxBaseBeforeDeduction` (the
  accommodation charged, as today) → `touristTaxIncludedInRateDeduction` → `taxBaseAccommodation =
  max(0, before − deduction)`. The deduction reads `finalOptionLines` (already tagged
  `includedInRate` at [pricing.js:1755](../../server/src/domains/pricing/utils/pricing.js#L1755)) and the existing
  `includedGuests` const ([pricing.js:1420](../../server/src/domains/pricing/utils/pricing.js#L1420)), which already
  resolves the locked tariff.
- The per-line reference value reuses the engine's own `getTypeMultiplier(priceType, persons,
  nights)` with `persons = includedGuests || realPersons` — no second pricing formula is written.
- No circular dependency is re-introduced: the deduction depends on the option lines, which are
  priced before the tax; the brut back-solve stays out (rule 6).
- `reservationsController` re-injection is a **merge on update only**; the create path already merges
  the property defaults.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | Computes the set of options locked ON (offered property defaults; in edit mode, restricted to those the reservation carries) and passes it through the form context. Rule 16 — sends `babies` in the live-quote payload and in its memo signature |
| `client/src/pages/` | `client/src/pages/TouristTaxPage.jsx` | T | Rule 15 — new « Nuit HT / occupant » column (table + mobile card), `minWidth` 980 → 1080 |
| `client/src/components/` | `client/src/components/reservation/OptionRow.jsx` | T | Disables the Switch + shows « Inclus » for a locked-included option (today: bed-linen defaults on creation only) |
| `client/src/components/` | `client/src/components/PricingSummary.jsx` | T | Rule 13 — renders the « Base : X − Y de prestations comprises » caption again |
| `client/src/hooks/` | — | — | (none) |
| `services/` | — | — | (none) |
| `client/src/utils/` | — | — | (none) |
| `client/src/constants/` | — | — | (none) |
| `styles/` | — | — | (none) |
| `client/src/services/financeApi.js` | — | — | (none) |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | — | No new UI surface: an existing Switch changes state, an existing caption returns. |
| **Created (new generic)** | — | None. |
| **Specific (kept feature-local)** | `OptionRow`, `PricingSummary` | Pre-existing, reservation-specific by nature. |

### 4.3 API contract

No endpoint signature changes. The quote payload returned by every pricing route
(`POST /api/reservations/quote`, devis and public projections) regains two fields:

| Field | After |
|---|---|
| `touristTaxBaseAccommodation` | the accommodation charged **net of the inclusions** — the amount actually divided by the nights |
| `touristTaxBaseBeforeDeduction` | **restored** — the accommodation charged, before the deduction |
| `touristTaxIncludedInRateDeduction` | **restored** — Σ of the included lines' reference values |

`GET /api/finance/tourist-tax` — each reservation row gains two fields (rules 14-15):

| Field | Meaning |
|---|---|
| `nightPricePerOccupantHt` | the cost of one night per occupant, HT — `null` outside percentage mode |
| `includedServicesDeduction` | what the rate already covers, deducted from the declared base (0 outside percentage mode) |

`accommodationAmount` keeps its name and, in percentage mode, becomes the **taxable** accommodation
HT (net of the inclusions) — which is what `specs/payments/reservation-refunds.md` §6 already called it.
`accommodationRawAmount` and `reductionAmount` are **removed**: they were artefacts of the SQL
arithmetic rule 14 deletes, and no client or export read them. `taxRate` stays, now derived as
`taxe ÷ (adultes × nuits)` — a frozen stay pins the engine's `touristTaxUnitAmount` to the stored
`touristTaxRate`, which on a percentage property holds the percentage (5), not a rate in euros.

Both restored fields are consumed by `PricingSummary` only. They are surfaced separately (rather than
re-added client-side) because the base is floored at 0: `before − deduction` is not always the base.

---

## 5. Data model

No schema change, no migration, no backfill.

**Data impact.** Stored `touristTaxTotal` / `touristTaxRate` are rewritten **only when a booking is
saved**; past stays are protected by the freeze (rule 10). Measured on the Lodge's 11 non-frozen
bookings (dev copy of production, 2026-08-22) — only the three that actually carry an included line
move:

| Résa | Plateforme | Séjour | Déduction | Taxe avant | Taxe après | Δ |
|---|---|---|---|---|---|---|
| 22275 | Abracadaroom | 19→22/08 | 60,00 € | 14,85 € | 13,05 € | −1,80 € |
| 22211 | Abracadaroom | 10→11/10 | 54,00 € | 4,30 € | 2,92 € | −1,38 € |
| 22212 | Airbnb | 11→13/08 | 14,00 € | 2,50 € | 2,38 € | −0,12 € (taxe offerte : seul `touristTaxOriginalTotal` bouge) |
| 8 autres | Lodgify / Booking / Abracadaroom | — | 0 € | — | inchangée | 0 |

Net effect on what we actually declare: **−3,18 €** across two bookings, neither of them already
declared to the commune. The reference stay of §1 (3 nuits, 2 adultes, 359,79 €) goes from 18,00 € to
15,00 €.

## 6. UI / UX

- **Fiche réservation / fiche devis — carte Options.** Ménage, Linge de lit and Linge de toilette (and
  any other offered default) show a **checked, disabled** Switch with the caption « Inclus » under it —
  the exact rendering bed-linen defaults already have on creation. Their price line keeps reading
  « Comprise — incluse dans le tarif » at 0,00 € in the summary.
- **Récapitulatif tarifaire.** Under « Taxe de séjour », a third caption returns after the
  « Base : 2,50 € × 2 adultes × 3 nuits » line:
  « Base : 359,79 € − 60,00 € de prestations comprises ». Hidden when the deduction is 0.
- **Suivi financier → Taxe de séjour (rule 15).** A new right-aligned column **« Nuit HT / occupant »**
  sits between « Enfants » and « Taxe séjour (client) », so the row reads left to right as the
  calculation does: nuits, adultes, enfants, **assiette**, taxe, hébergement. A
  `per_day_per_person` property prints « — ». On mobile the `ResponsiveTable` card gains one
  « Nuit HT / occupant » line, hidden when there is nothing to show; the table's `minWidth` goes
  980 → 1080 px so the extra column scrolls inside its container rather than widening the page.
- **Récapitulatif tarifaire — pack de bienvenue (feedback 2026-08-22).** On a welcome-pack line, the
  value of the units the rate covers moves **out of the left column** (where it sat inline after
  « dont 1 inclus dans le tarif », under the « + compl. » chip, reading as a label rather than a
  price) **into the amount column**: `variant="caption"`, `text.secondary`, struck through, directly
  above the `0,00 €` it explains. The count stays on the left. Detailed in
  [welcome-pack-auto-options.md](../options/welcome-pack-auto-options.md) §6.
- **Copy:** « Inclus » (existing string), « Base : {X} − {Y} de prestations comprises » (the string
  removed by #470, restored verbatim).
- **Responsive:** nothing moves. One caption more in a `flexDirection: column` stack that already
  wraps identically on `xs`, `md` and `lg`; the Switch is the same 44×44 touch target, only disabled.
- **Sticky action bar:** untouched — no page-level action is added or removed.

## 7. Test plan

### Server unit tests

- `tourist-tax-deduction-caption-brut.unit.test.js` (2, rule 17) — brut booking names the paid base;
  without a brut the tariff stays.
- [x] `tests/tourist-tax-included-services-deduction.unit.test.js` (**new**) — 11 tests: the deduction
      is applied (18,00 € → 15,00 € on the reference stay); it is **identical for 2 and for 6
      occupants** (rule 3); a manually-offered non-default option is not deducted (rule 2); a custom
      offered option is not deducted; a paid option and a resource still move nothing (rule 7);
      `basePriceIncludedGuests = 0` falls back to the real party (edge case); the extra-guest surcharge
      stays out (rule 8); `customPrice` and `discountPercent` drive the base before the deduction
      (rule 1); the platform brut still does not (rule 6); `per_day_per_person` is inert (rule 12); a
      frozen past tax is untouched (rule 10).
- [x] `tests/tourist-tax-base-accommodation-only.unit.test.js` (**amended**, 9 tests) — the cases
      asserting that an `includedInRate` line left the tax unchanged now assert the deduction (165,91 €
      base, identical in and out of Complément) and the floor at 0; the platform brut, the paid extras,
      `customPrice`, the discount and the freeze pass unchanged.
- [x] `tests/reservations-controller-property-defaults.unit.test.js` (**amended**) — rule 5 on the
      fiche: a payload that drops a carried offered default is corrected; one the reservation never
      carried is not added; a *billed* default stays removable.
- [x] `tests/devis-model-property-defaults.unit.test.js` (**amended**) — the same three cases through
      `devisModel.update`, so both surfaces share the contract.
- [x] `tests/devis-pdf-quote-parity.unit.test.js` — the « drops offeredOptionIds » regression asserts
      again that the lost deduction inflates the tax (it is the bug the file describes).
- [x] `tests/tourist-tax-declaration-included-services.unit.test.js` (**new**) — 6 tests on
      `getTouristTaxExtraction`: the deduction lands (18,00 € → 15,00 €); `nightPricePerOccupantHt` is
      45,43 € and « Montant hébergement HT » 272,55 €, so the operator can re-derive one from the
      other; the forfait does not follow the party (linen sold for four, deducted for two); a one-off
      gesture is not deducted; a `per_day_per_person` property keeps its 7,20 €, a 0 deduction and a
      `null` night price; and a **past** stay declares its frozen stored amount, like its fiche.
- [x] `tests/reservations-controller-property-defaults.unit.test.js` — rule 16: `calculatePrice`
      forwards `babies` to the engine, like `create` and `update`.
- [x] `cd server && npm test` → **3517 passed, 0 failed**.

### Client tests
- [x] `PricingSummary.included-in-rate.test.jsx` — the deduction caption renders when
      `touristTaxIncludedInRateDeduction > 0` and is absent at 0; the welcome-pack covered value sits
      in the amount column, struck through, above the 0,00 €.
- [x] `ExtrasSection.included-services.test.jsx` (**new**) — an included service renders `role=switch`
      checked + disabled with « Inclus »; an ordinary option stays editable and still calls
      `setOptionEnabled`.
- [x] `TouristTaxPage.test.jsx` — the « Nuit HT / occupant » column renders the percentage-mode base
      and « — » without one.
- [x] `cd client && npx vitest run` → **1098 passed / 140 files**.

### E2E
- [x] `npm run test:e2e` → **65 passed, 1 skipped**.

### Manual UI verification (dev server, Lodge, 10→13/09/2026, 2 adultes, hébergement 359,79 €)
- [x] Direct booking, inclusions cochées → taxe **15,00 €** (18,00 € avant), captions
      « (90.85EUR HT/nuit ÷ 2 occupants) x 5.00% + 10.00% dep = 2.50EUR/adulte/nuit »,
      « Base: 2,50 € x 2 adultes x 3 nuits », « Base : 359,79 € − 60,00 € de prestations comprises ».
- [x] Same stay with 2 enfants (4 occupants) → deduction still **60,00 €**, base still 299,79 € ; only
      the occupant division moves the amount (7,50 €). The linen lines are still SOLD for four.
- [x] Ménage / Linge de lit / Linge de toilette: Switch coché + désactivé + « Inclus ». The billed
      defaults (Jus de pomme, Petit déjeuner) stay editable.
- [x] Option payante ajoutée (assurance annulation) → taxe inchangée à 15,00 €.
- [x] Lodgify + brut 450 € → taxe inchangée à 15,00 €, caption toujours « 359,79 € − 60,00 € ».
- [ ] Gîte (`per_day_per_person`) — not replayed in the browser; covered by the unit test
      « flat per-adult-per-night mode ignores the inclusions entirely ».
- [ ] Mobile 390 px — not replayed; no layout change beyond one extra caption in a column stack that
      already wraps, and one Switch that renders disabled.

### Manual verification — Suivi financier → Taxe de séjour (rules 14-16)
- [x] Août 2026, Lodge: la ligne Jade Marchand (#22275, 19→22/08, 3 adultes + 1 enfant + 1 bébé) lit
      **26,45 € de nuit HT/occupant, 13,05 € de taxe, 396,78 € d'hébergement HT**.
- [x] La fiche de cette même réservation lit **13,05 €** et
      « (132.26EUR HT/nuit ÷ 5 occupants) x 5.00% + 10.00% dep = 1.45EUR/adulte/nuit ». Avant le
      correctif de la règle 16 elle affichait 16,38 € et « ÷ 4 occupants ».
- [x] **Parité fiche ↔ suivi, relevée dans le navigateur** après le passage au moteur :

      | Résa | Fiche | Suivi | Cas |
      |---|---|---|---|
      | 22275 | 13,05 € | 13,05 € | mois courant, avec 60 € de prestations comprises |
      | 22209 | 12,56 € | 12,56 € | mois courant, sans prestation comprise |
      | 22269 | 20,40 € | 20,40 € | mois courant, 5 adultes |
      | 22229 | 5,40 € | 5,40 € | juillet — séjour **gelé**, montant stocké des deux côtés |

- [x] Juillet 2026: l'arithmétique se relit dans le tableau (24,43 € × 5 % + 10 % dep × 2 adultes ×
      2 nuits = 5,40 €).

### Spec sync (CLAUDE.md §4.1)
- [x] `specs/tourist-tax/tourist-tax-base-accommodation-only.md` — rules 3 and 4 amended (the deduction returns, in
      its party-independent form), §4.3, §6 and §9 updated.
- [x] `specs/pricing/tariff-recipes.md` — rule 48 reinstated as **48ter** with the forfait formulation;
      rule 49 gets its tax effect back; the §9 note amended with the 2026-08-22 decision.
- [x] `specs/reservations/reservation-option-immutability.md` — rules 3 and 4 amended: the forced/disabled display
      and the server-side restore now also apply in edit mode to a *carried* offered default, never to
      one the reservation lacks.
- [x] `specs/options/per-property-default-options.md` — new rule 10, « Comprise » is mandatory.
- [x] `specs/devis/devis-pdf-total-parity.md` — the `offeredOptionIds` row states the tax effect again.
- [x] `specs/options/welcome-pack-auto-options.md` §6 — where the covered value reads (feedback 2026-08-22).
- [x] `changelog.d/fixed--tourist-tax-included-services-deduction.md`,
      `changelog.d/changed--welcome-pack-covered-value-placement.md` and
      `changelog.d/added--tourist-tax-night-base-column.md`.

## 8. Out of scope

- The Gîte and every `per_day_per_person` property.
- The platform brut back-solve — it stays removed (rule 6).
- Any change to the tax routing, to the freeze, or to the *Suivi taxe de séjour* declaration page.
- Rewriting already-stored amounts: no migration, no bulk recompute.
- Whether the extra-guest surcharge belongs in the base (settled 2026-08-12: it does not).
- Making the *price* of an inclusion editable per reservation.
- The accounting treatment of the tax (46710000 pass-through) — amounts change, the plumbing does not.

## 9. Open questions

**Resolved 2026-08-22 (Adrien):**
- Q: Which lines are deducted from the accommodation before the division by the nights?
  - A: **Only the options recognised as included** — the property defaults marked « offerte », tagged
    `includedInRate`. Not a one-off commercial gesture.
- Q: Should the operator be able to untick an included option on the fiche?
  - A: **No.** They are included and mandatory; the Switch is locked ON (rule 4).
- Q: How is a `per_person` inclusion (linge 7 €/pers, 8 €/pers) valued?
  - A: **A per-stay forfait, independent of the party** — computed on the guests included in the base
    rate (2 at the Lodge), so the declared base no longer shrinks as the party grows. This answers the
    main objection #470 raised against the former rule 48.

**Resolved 2026-08-22 (Adrien), second round — the declaration page:**
- Q: Which figure should the declaration table carry?
  - A: **The night cost per occupant, HT** — the assiette the commune's percentage form asks for, not
    the whole-night price.
- Q: The « Suivi taxe de séjour » page recomputes its own tax and ignored the deduction (14,85 €
  against the fiche's 13,05 €). Fix it, or only add the column?
  - A: **Align the declaration on the fiche.** One stay, one amount; what is declared to the commune
    changes accordingly.
- Q (raised by the verification, not asked): the fiche's live preview divided by the occupants
  *without the babies*, so a stay with a cot showed a tax its own save contradicted.
  - A: Fixed as rule 16 — the preview forwards `babies` like `create` and `update` always did. Not a
    scope choice: it is the same « one stay, one amount » invariant, one layer up.
