# Tariff recipes — and the Aventura Lodge 2026 recipe

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-tariff-recipes`: rules 1-6, 6bis, 7-9, 9bis, 9ter, 10, 11, 11bis, 12-15, 15bis, 15ter, 16, 16bis, 16c, 16d, 17-19, 16ter, 16quater, 19bis, 26-30, 34, 36, 41-46, 60, 61, 64, 65, 70 |
| **Approved** | 2026-08-11 |
| **Implemented** | 2026-08-12 |
| **Branch** | `feature/tariff-recipes` _(user-managed)_ |
| **Created** | 2026-08-11 |
| **Author** | Adrien |
| **Source document** | `tarifs_aventura_lodge_2026_2.md` (11 Aug 2026 revision) |
| **Companion files** | none — the architecture and plan files were folded into §4 on 2026-11-26 |
| **Amends** | [platform-price-from-commission.md](../platforms/platform-price-from-commission.md), [pricing-min-nights-per-range.md](pricing-min-nights-per-range.md), [per-property-default-options.md](../options/per-property-default-options.md) |
| **Related PR** | _(opened at the end of implementation)_ |

> **Reviewed 2026-11-26 (spec reorganization).** §4 now carries the current code map (the engine lives in `server/src/plugins/tariff-recipes/`) and the API contract, folded from the retired architecture/plan companions; rule 26's local directory corrected.

---

This spec has two halves.

- **Part A — the recipe engine** (§3.1 to §3.5): a generic, property-agnostic mechanism. A *recipe* is a
  declarative document describing an entire tariff model — seasons, how the year is carved into them,
  prices, discount curves, minimum stays, changeover days. Applying a recipe to a property configures
  it. Recipes are meant to be produced by an AI from a commercial tariff document.
- **Part B — the Aventura Lodge recipe** (§3.6 to §3.10): the first recipe, plus the engine changes its
  pricing model needs (per-night extra guest, whole-euro channel grid, tourist-tax deduction).

Part A is the durable work. Part B is the reason it exists, and its proof.

---

## 1. Context

**The tariff model changes, and every change is a manual re-parameterisation.** Aventura Lodge is
moving from a room-only rate with à-la-carte cleaning and linen supplements to an all-inclusive rate
with a new season shape, a new discount curve and a new extra-guest rule. Today that means: drawing
2026's seasons by hand on the tariff page, drawing 2027's next autumn, editing every price, and
remembering the rules that are not written anywhere in the app. The commercial reasoning lives in a
document; the app holds only its residue.

**The reasoning is regular enough to be declared.** The Lodge's calendar is "low season everywhere, a
shoulder week each side of a July–August core, public-holiday long weekends one level up". That is a
rule, not a list of dates — and a rule can be applied to 2027 without anyone deciding anything.

**GuestFlow already has most of the pieces**, which is what makes this tractable:

| Piece | Where |
|---|---|
| Seasons with date ranges, colours, progressive tiers | `pricing_rules` + [PropertyPricingSeasonsPage.jsx](../../client/src/pages/PropertyPricingSeasonsPage.jsx) |
| Minimum nights **per season and per date range** | [pricing-min-nights-per-range.md](pricing-min-nights-per-range.md), enforced at save with a force-override |
| French public holidays, computed | [frenchHolidays.js](../../server/src/domains/calendar/utils/frenchHolidays.js) |
| Per-property closures | [establishment-closures.md](establishment-closures.md) |
| Net-target → channel price gross-up | [platform-price-from-commission.md](../platforms/platform-price-from-commission.md) |
| « Comprise dans le tarif » option tagging | [pricing.js:1387](../../server/src/domains/pricing/utils/pricing.js#L1387) |

**What is missing.** Five gaps, four of them in the pricing engine and one structural:

1. **No way to declare a tariff model.** Seasons are painted, one year at a time, by hand.
2. **The extra-guest supplement is a per-stay flat fee.** [pricing.js:1155](../../server/src/domains/pricing/utils/pricing.js#L1155)
   computes `extraGuestCount × extraGuestPrice` — no nights multiplier, no length-of-stay discount.
3. **The platform grid rounds to the cent and excludes the direct channel**, and has no extra-guest
   column. The target rounds **up to the whole euro** — a price to display, not an amount to bill.
4. **Nothing deducts included services from the tourist-tax base.** With cleaning and linen folded into
   the nightly rate, the accommodation amount that
   [feeds the percentage-mode tourist tax](../../server/src/domains/pricing/utils/pricing.js#L1578) inflates, and so
   does what gets declared to the commune.
5. **No changeover-day constraint.** Nothing anywhere restricts arrivals or departures to a given
   weekday. Minimum nights exist; "Saturday to Saturday" does not.

A sixth, smaller gap: progressive tiers are editable up to **14 nights** in the UI; beyond that the
engine silently falls back to an unrelated legacy weekly formula
([`buildDefaultProgressiveTiers`](../../server/src/domains/pricing/utils/pricing.js#L151)), so a 20-night stay is not
priced by the configured curve.

**Deliberate departure from the source document.** It asks to *delete* the linen and cleaning
supplements. We keep them and mark them **included in the rate**: the laundry engine counts bed and
bath linen **only from the option ticked on the reservation**
([laundry-counts-explicit-option-only.md](https://github.com/adn-dev-adrien/guestflow-plugin-linen/blob/main/specs/linen/laundry-counts-explicit-option-only.md)), so deleting them
would silently drop the Lodge to zero sheets — and their reference value is exactly what we need to
deduct from the tourist-tax base.

## 2. Goal

Describe a property's whole tariff model — seasons, calendar rules, prices, discount curve, minimum
stays, changeover days — as a **recipe** that can be written once, reviewed, applied to a property, and
re-applied year after year without anyone redrawing a calendar. Then express Aventura Lodge's 2026
all-inclusive pricing as the first such recipe.

---

## 3. Functional rules

### 3.2 Applying a recipe
12bis. **A reservation is priced by the tariff it was sold under.** Changing a recipe never re-prices
    what is already stored, even when the reservation is opened and saved again. The nights and the
    option lines were already frozen per date and per line; the property-level tariff (included guests,
    extra-guest price and unit) is frozen too, in the reservation's `tariffSnapshot`, written when the
    reservation is created. _(Written down 2026-11-26: tests and rules 58 and 62 cited it since the
    extra-guest tiers shipped, but the line was missing from this section.)_
12ter. **The reservations sold before the snapshot existed are stamped once.** A one-shot migration in
    `database.js` writes each existing reservation's `tariffSnapshot` from its property's tariff at the
    time of the migration, so the next save after a recipe change does not re-price them. _(Written
    down 2026-11-26, like rule 12bis.)_

### 3.4 Minimum nights and changeover day

20. **Minimum nights already exist per season and per date range** and keep their current semantics: a
    range override wins over the season default, and the requirement over a stay is the maximum across
    the nights it touches ([pricing-min-nights-per-range.md](pricing-min-nights-per-range.md)). A
    recipe simply declares them.
20bis. **A season may cap the stay length.** `maxNights` is the exact mirror of the minimum: declared
    per season, overridable per date range, and **absent/NULL = unlimited**, which is what every
    existing property carries. Over a stay, the **most restrictive** ceiling among the nights touched
    wins (the minimum takes the maximum; the ceiling takes the minimum). A season without a ceiling
    never lifts a neighbour's. Enforced at save exactly like the minimum — same 409-with-code, same
    force-override, iCal never blocked.
21. **A changeover rule restricts the arrival weekday, the departure weekday, or both.** Declared per
    season and overridable per date range, exactly like minimum nights. `null` means unrestricted,
    which is what every existing property gets.
22. **The arrival rule is resolved on the first night, the departure rule on the last.** A stay
    spanning two seasons obeys the arrival rule of the season it starts in and the departure rule of
    the season its last night falls in — not the union of everything it touches.
23. **Changeover breaches behave exactly like minimum-nights breaches.** The quote returns
    `changeoverBreached` with the required weekdays; the save is refused with a machine code and a
    French message; and the same force-override that exists for minimum nights lets the operator save
    anyway. Same plumbing, same UI pattern, same escape hatch — nothing new to learn.
    *2026-10-27 audit:* the escape hatch is the back-office's alone. The website's public path
    refuses a maximum-stay or changeover breach like a minimum-stay one (`409 MAX_NIGHTS` /
    `CHANGEOVER`), its quote and calendar say so first, and its payment re-checks them —
    [public-api.md](../site/public-api.md) rule 12. It used to refuse the minimum only.
24. **iCal imports are never blocked by either rule.** A platform booking that violates the constraint
    is a fact to record, not a request to validate; it imports and is flagged, as today for minimum
    nights.
25bis. **Closed days are greyed on the tariff calendar** and lose their season colour: they cannot be
    sold, so showing a tariff on them is noise. The tooltip names the closure instead of the season,
    and the minimum-nights / changeover markers are suppressed there.
25ter. **Closed days are hidden from the seasons table — display only.** A season's ranges are shown
    minus the closures: a range straddling a boundary is trimmed, one entirely inside a closure
    disappears (the row reads « entièrement en fermeture »), one containing a whole closure shows as
    two pieces. **The stored ranges keep their full span**, so moving or removing a closure re-reveals
    the days with no re-application. Computed server-side (`dateRangesVisible`) so the page does no
    date maths.
25quater. **The seasons table is ordered by the earliest date each season actually covers**, computed
    from its ranges rather than the stored `startDate`, which can lag behind a multi-range season.
25. **Both constraints are visible on the tariff calendar.** The effective minimum shows on every day
    where it exceeds 1 — not only, as today, where a range overrides its season's default — and a day
    that is a valid arrival or departure carries a marker. A legend names every marker on the calendar.

### 3.6 The Aventura Lodge recipe — pricing model

31. **Displayed price = net grossed up by the channel commission, rounded UP to the whole euro:**
    `displayed = ceil(net / (1 − commission/100))`.
32. **The direct channel carries a fixed per-stay cost.** Direct bookings include a welcome pack
    costing 9,32 € (§3.9), financed by the displayed price:
    `displayed_direct = ceil((net + welcomePackCost) / (1 − 5/100))`. The 5 % is the Lodgify fee.
33. **The extra-guest supplement is grossed up the same way**, without the welcome-pack add-on — the
    pack is per stay, not per guest: `extra_displayed = ceil(25 / (1 − commission/100))`.
34bis. **The billed price and the net target are two stored numbers.** `pricing_rules.pricePerNight`
    stays what the engine bills (the **direct displayed price**, 179/216/247 €); the channel grid needs
    the **net target** (160/195/225 €), stored per season in `pricing_rules.netTargetPerNight`
    (`NULL` = legacy: the net *is* `pricePerNight`, today's behaviour for every existing property).
    Same split for the extra guest: `extraGuestPrice` is billed (27 €), `extraGuestNetTarget` is the
    grid pivot (25 €). The whole-euro formula is not invertible, so deriving one from the other at
    read time is not an option — both are declared by the recipe.
35. **GuestFlow prices direct bookings at the direct displayed price.** A reservation taken by phone,
    e-mail or the WordPress site is billed **179 / 216 / 247 €** and **27 €/night/extra guest** — one
    displayed price whatever the entry point, and the welcome pack financed on every direct stay.
    Reservations imported from a commissioned platform keep today's behaviour: the operator records the
    amount actually paid (`platformGrossAmount`); the engine does not re-price them.
37. **Past 7 nights, the 7th night's price repeats.** The document's « 7 et plus : 45 % » cannot be
    applied literally: a flat 45 % would make the 8th night cost 98,45 € against 76,97 € for the 7th,
    i.e. *dearer* — which rule 36's companion constraint (a further night is never more expensive
    than the one before it) forbids. Carrying the last tier forward keeps every declared value
    untouched and lets the discount keep deepening slightly beyond a week.

    Resulting marginal prices:

    | Season | N1 | N2 | N3 | N4 | N5 | N6 | N7 and beyond |
    |---|---|---|---|---|---|---|---|
    | LOW | 179,00 € | 93,08 € | 87,71 € | 84,13 € | 84,13 € | 84,13 € | 76,97 € |
    | MID | 216,00 € | 112,32 € | 105,84 € | 101,52 € | 101,52 € | 101,52 € | 92,88 € |
    | HIGH | 247,00 € | 128,44 € | 121,03 € | 116,09 € | 116,09 € | 116,09 € | 106,21 € |
38. **The discount applies to the extra-guest supplement too**, night by night, using that night's own
    ratio (`tier price ÷ season full price`). A `fixed`-mode season yields ratio 1, i.e. a plain
    per-night fee.
39. **The curve extends past the last configured tier.** Beyond the last night explicitly configured on
    a season, the last configured tier repeats. This replaces the fallback to the legacy weekly formula,
    which produced prices unrelated to the configured curve for stays over 14 nights.
    *(Reading of 2026-11-28, loop r1 C16.)* The curve covers every night a stay may have — **366**, the D7 cap
    (`MAX_STAY_NIGHTS`) — so night 366 carries the last tier like night 365, never the full base rate.
40. **Babies are not occupants for pricing.** The extra-guest count is
    `max(0, adults + teens + children − 2)`; babies in a travel cot are excluded, as today. Children and
    teens are billed as adults.

34ter. **The channel grid lists an own channel ONCE.** `Lodgify` is the Direct row — its « moteur
    Lodgify » caption says so and its commission IS the engine fee — so it is not listed again
    underneath. Hidden from the grid only: the platform row still carries reservations and their
    commissions. _(Owner's call, 2026-08-12.)_

### 3.8 Services included in the rate

47. **Cleaning and linen are included, not deleted.** They stay as options on the Lodge, configured as
    property defaults marked « offered », which the engine already tags `includedInRate` and the summary
    already renders « Comprise » at 0 € ([pricing.js:1387](../../server/src/domains/pricing/utils/pricing.js#L1387)).
    They are never billed on top of the nightly rate, on any channel.
48. ~~**Their reference value is deducted from the tourist-tax base.**~~ **Repealed 2026-08-20** by
    [tourist-tax-base-accommodation-only.md](../tourist-tax/tourist-tax-base-accommodation-only.md), then
    **reinstated in a new form 2026-08-22** — see 48ter. The original rule was scaled `per_person` for
    the linen lines, so the declared base shrank as the party grew, and it only applied once the
    operator had actually ticked the line: two identical stays could declare different amounts.
48ter. **Their reference value leaves the tourist-tax base, as a per-stay forfait**
    ([tourist-tax-included-services-deduction.md](../tourist-tax/tourist-tax-included-services-deduction.md)).
    Cleaning and linen are sold INSIDE the night rate, so the dry night the commune taxes is the
    accommodation charged minus what the rate already covers. Two guards make it stable, which is what
    48 lacked: the person factor is `basePriceIncludedGuests` (2 on the Lodge) and **never** the real
    party, and an included line can no longer be unticked on the fiche or dropped by a save. On the
    Lodge the deduction is a flat 60 € — Ménage 30 + Linge de lit 7 × 2 + Linge de toilette 8 × 2 — for
    a couple as for six.
48bis. **The tourist-tax configuration itself is never written by this work.** Rate, mode and
    departmental share are already set in production and correct (the Lodge is in
    `percentage_accommodation`). The recipe schema has no tourist-tax field and
    `configure-aventura-lodge-2026.mjs` does not list one in `PROPERTY_FIELDS`. Every price this spec
    quotes — nightly rates, net targets, the channel grid — is **exclusive of tourist tax**, which
    GuestFlow adds on top at quote time.
49. **A one-off commercial gesture is still not an inclusion.** Manually offering an option that is not
    a property default stays « Offert » rather than « Comprise ». The distinction drives the wording,
    the price lock **and, since 48ter, the tax again**: only a « Comprise » line leaves the base.
50. **The laundry contract is unaffected.** The options remain ticked on the reservation, so the bed-
    and bath-linen counters keep working exactly as today.

### 3.9 Welcome pack — own-channel bookings only

51. **Included by the unit, not by the line.** The pack is first-morning breakfast for 2 + a 1 L
    bottle of Pressoir du Pilat apple juice: **25 € of displayed value, 9,32 € of real cost**. It is
    not a « Pack accueil » option — it is `freeUnits` on two existing options (2 on « Petit
    déjeuner », 1 on « Jus de pomme 1L »), so the guest can order beyond it without the operator
    doing arithmetic.
52. **The rate covers the first N units; the guest orders as many as they want.** 5 guests × 2 nights
    = 10 breakfasts prepared, 2 covered (20 € struck through), 8 billed. `billedUnits` — what the
    Planning and SAS cards prepare — is deliberately untouched, so the kitchen still sees the full
    count. Applies to the planning-card branch too, which is the path every real breakfast takes.
52bis. **The Lodge charges 10 € a breakfast, the catalogue says 8 €.** A per-property price override
    carries it (the Gîte keeps 8 €). This is what makes the announced 25 € exact: 2 × 10 € + 5 €.
53. **Own-channel only — `direct` AND `Lodgify`.** Lodgify is the booking engine on the operator's own
    site: commercially a direct booking, its 5 % an engine fee rather than a marketplace commission,
    and the channel carrying the majority of real direct bookings. Gating on the string `direct`
    alone would deny the pack to most of the very bookings it exists for. Commissioned channels
    (Airbnb, Booking, Abracadaroom, Abritel, Greengo, GitesDeFrance) get nothing — the single
    deliberate difference between a direct and a platform booking. One helper,
    [`isDirectChannel`](../../server/src/domains/catalogue/utils/platformNameFormat.js), owns the list.

### 3.10 Reference totals

54. **Channel totals** —
    `total = round((displayed × nights + extraGuests × extra × nights) × (1 − discount[nights]))`.
    **All eight cases of the source document's §14 are reproduced exactly:**

    | # | Case | Expected | Source document §14 |
    |---|---|---|---|
    | 1 | Airbnb · 2 p · 1 n · LOW | 190 € | 190 € ✓ |
    | 2 | Airbnb · 2 p · 2 n · LOW | 289 € | 289 € ✓ |
    | 3 | Airbnb · 4 p · 3 n · HIGH | 657 € | 657 € ✓ |
    | 4 | Booking · 2 p · 1 n · HIGH | 265 € | 265 € ✓ |
    | 5 | Abracadaroom · 5 p · 7 n · HIGH | 1 455 € | 1 455 € ✓ |
    | 6 | Direct · 2 p · 1 n · LOW | 179 € | 179 € ✓ |
    | 7 | Direct · 2 p · 3 n · MID | 434 € | 434 € ✓ |
    | 8 | Abritel · 3 p · 2 n · MID | 386 € | 386 € ✓ |

55. **Engine totals** — what `calculateReservationQuote` must return for a **direct** reservation:

    | # | Case | Accommodation | Extra guests | Total |
    |---|---|---|---|---|
    | D1 | 2 p · 1 n · LOW | 179,00 € | — | 179,00 € |
    | D2 | 2 p · 2 n · LOW | 272,08 € | — | 272,08 € |
    | D3 | 2 p · 3 n · MID | 434,16 € | — | 434,16 € |
    | D4 | 4 p · 3 n · HIGH | 496,47 € | 108,54 € | 605,01 € |
    | D5 | 5 p · 7 n · HIGH | 950,95 € | 311,85 € | 1 262,80 € |
    | D6 | 3 p · 2 n · MID | 328,32 € | 41,04 € | 369,36 € |

    The engine works in cents; whole-euro rounding is a channel-configuration concern, not a billing one.

**Edge cases:**
- Recipe with two seasons at the same rank, or a period naming an unknown season → rejected at load with
  its own error; the other recipes still load.
- Recipe declaring a `between` anchor whose bounds resolve to an empty span → that period produces no
  range; the base season keeps those days.
- Applying a recipe to a property whose seasons are all manual → every one appears as « sera
  supprimée »; the operator sees the full extent before confirming.
- A recipe removed from `data/recipes/` while a property still references it → the property keeps its
  seasons; the tariff page shows « Recette introuvable » and offers to detach.
- A recipe updated to a new version → the property still shows the applied version; the diff on
  re-apply is what surfaces the change.
- Raised block straddling the closure boundary → only the open nights are raised (rule 17).
- Two holidays in one block (2027's Ascension and 8 May) → one merged range, never two overlapping.
- Holiday block straddling 31 December → each year's generation owns its own days: the nights of 29-31 December before a Monday / Tuesday 1 January are raised by the plan of the year that holds them, with the block's minimum (2026-12-17, `season-plan-new-year-bridge.unit.test.js`, 3).
- Stay spanning two seasons → each night takes its own season's tier; night 1 of the stay is the
  full-price night whichever season it falls in.
- Stay longer than the last configured tier → last tier repeats (rule 39).
- Occupancy ≤ 2 → no extra-guest line, unchanged.
- Extra-guest supplement offered → billed 0, real value in `extraGuestSurchargeOriginal`, unchanged.
- Included options worth more than the accommodation on a very short discounted stay → tax base floored
  at 0, never negative.
- Past reservation with a frozen tourist tax
  ([tourist-tax-freeze-past-with-refresh.md](../tourist-tax/tourist-tax-freeze-past-with-refresh.md)) → the frozen
  amount wins; the deduction does not rewrite an already-declared tax.
- Platform reservation with `platformGrossAmount` set → the pinned gross drives the tax base, minus the
  included-option deduction.
- Channel with commission ≥ 100 % → no price, existing `grossFromNet` contract, unchanged.
- Changeover rule on a 1-night stay → arrival and departure rules both apply and can be mutually
  impossible; the preview warns when a recipe declares such a combination.

### 3.11 Fixed at the 2026-10-27 audit

56. **A sold option keeps its value over every save, free units included.** A line stores its total
    net of the free units the rate includes (rule 52bis) while `billedUnits` stays gross. The replay
    adds back, at the stored unit price, the free units the tariff snapshot says were deducted, before
    merging the sold line, and deducts the free units once after it (`lockedLineGrossOfFreeUnits`).
    A row stored without a snapshot predates the free units and holds a gross total: nothing is added
    back (review of PR #803). Before: « Jus 6 € × 3, 1 offert » went 12 → 8 →
    5,34 → 3,56 over three saves, and a breakfast at 8 € per person per night with 2 free went
    32 → 21,32.
57. **The sold night prices are kept only while the arrival date is unchanged** (operator decision
    2026-10-27). A progressive tariff prices a night by its rank in the stay, so a locked night that
    changes rank means nothing any more:
    - same arrival, departure extended or shortened → every sold night keeps its price, a new night
      is priced at the current tariff with its real rank;
    - arrival moved (earlier, later, or the whole stay shifted) → the whole stay is repriced at the
      current tariff, and that becomes the new lock on save.
    Before, the lock was by date: arriving a day earlier on a 100 / 60 / 60 stay priced 100 + 100 +
    60 + 60 = 320 instead of the tariff's 280.
58. **The per-night extra-guest supplement replays the season it was sold under.** The tariff
    snapshot (rule 12bis) carries, per night, the season's full price (the ratio's denominator) and
    its extra-guest unit price (`extraGuestNights: { date: { base, unit } }`, per-night unit only).
    Every night whose price comes from the lock (rule 57) uses them; a night added later, and every
    reservation stored before the key existed, read the live season. Before: sold 20 €/night × 3 =
    60 €, re-saved after the season moved from 100 to 125 → 48 €, to 80 → 75 €.
59. **A night no season covers is named.** It keeps the historical 100 € fallback price (or, once
    saved, its locked price), but the quote lists it in `unpricedNights` whether or not it is locked:
    a stay saved on the default price keeps that price in its lock, and the fiche must keep saying no
    season covers it. The fiche warns under « Prix hébergement » (« Aucune saison tarifaire ne couvre
    la nuit du … ») and lets the operator decide. `pricing.hasUnpricedNights(quote)` is the core helper
    the public quote and booking paths use to refuse such a stay (website-booking plugin, lot 4 of
    the audit).
### 3.12 Display fixes (2026-10-27 audit)
62. **The tariff snapshot follows the nights it describes** (spec review 2026-10-27). Rule 12bis wrote
    `tariffSnapshot` at creation only, so the nights added later had no entry and a stay repriced
    because its arrival moved (rule 57) kept the old season bases: the next notes-only save moved the
    price (423,40 → 430,60 on a per-night supplement without tiers). Every save that rewrites the
    nights (not a past-locked fiche) now stores the snapshot the engine priced with — sold nights keep
    their entry, new and repriced nights carry the live season — so a save replays exactly what the
    previous one stored. The property-level half stays the one the reservation was sold under
    (`lockedTariff`), and a stored tier table is kept when the current party prices no tier. A legacy
    row with no snapshot gets one at its next save. _(Refined 2026-10-27 by rules 66-67: the snapshot a
    replay stores carries the sold tier table verbatim and the sold free-unit grants; nothing is merged
    by the model any more.)_

### 3.13 Clarified at the 2026-10-27 spec review

63. **The seasons table of « Gestion tarifaire » shows only what can still be sold**, the Tarifs tab of the
    logement shows the stored ranges. A season stored 01/01/2026 → 31/12/2026 therefore reads 29/10/2026 →
    31/12/2026 in « Gestion tarifaire » on 27/10/2026 when 27-28/10 are closed: its past dates are hidden
    (`upcomingRangesFrom`, ranges ending before today) and its closed days cut out (rule 25ter). Intended,
    not a bug; the stored range is unchanged and the Tarifs tab is where the full span is read.

### 3.14 Fixed at the adversarial review of the 2026-10-27 spec-review fixes

66. **The free units a stay was granted survive every save; « granted » and « consumed » are two maps.**
    Rule 62 made every save store the snapshot it priced with, and the snapshot's `freeUnitsByOption`
    was built from the units the current lines CONSUMED, while rule 12bis reads an option absent from
    it as « granted nothing ». Removing the welcome-pack option, lowering its quantity or moving the
    stay to a platform for one save erased the grant, and putting it back billed it (300 → 380 €). The
    snapshot now carries:
    - `grantedFreeUnitsByOption` — what the stay was granted, per option, `0` included (an explicit
      « nothing »). It is what `applyFreeUnitsToLine` replays. An option already in it keeps its sold
      grant whatever the catalogue says now, and stays in it when its line is removed, its quantity
      lowered, or the stay saved on a platform (the grant is the stay's; the channel only decides
      whether it applies, rule 53). An option absent from it was never on the stay: added later, it is
      granted today's catalogue, which is then stored.
    - `freeUnitsByOption` — what the stored lines are net of (consumed at the last save, `{}` on a
      platform). Only the add-back of a sold line reads it (rule 56).
    A snapshot written before this rule has the consumed map only: it stands in for the grant (an
    option in it keeps that value, an option already on the stay but absent from it was granted
    nothing, an option new to the stay gets the catalogue), its add-back applies on an own-channel save
    only, and the first save writes the granted map. A past-locked fiche whose mid-stay window rewrites
    its extras stores the snapshot too, since its lines changed (its nights come from the lock).
67. **A replay stores the tier table it replayed, verbatim.** Since the 2026-10-27 spec review the
    engine emitted `extraGuestTiers: tiers || []`, so a legacy `null` (stays sold before that review,
    replayed as « no tiers ») became `[]` at the first save — and `null` is how the operator finds the
    Lodge stays sold at ≤ 2 guests before the fix (PR #814). A quote built on a `lockedTariff` now
    stores `lockedTariff.extraGuestTiers` as it was (`null` stays `null`, `[]` stays `[]`, a table
    stays that table); only a fresh sale stores the season's table. This is the table the engine priced
    with: moving the arrival reprices the nights (rule 57) and the per-night seasons (rule 58), not the
    property-level half (rule 62), so it re-sells nothing here. `reservationsModel.refreshTariffSnapshot`
    no longer merges anything (its « keep stored tiers » branch was dead code).

---

68. **A tariff change alone never raises the fiche's stored-amounts switch** (2026-10-28,
    [reservation-payment-ledger.md](../payments/reservation-payment-ledger.md) rule 57). The snapshot of rule 12bis is
    replayed, so re-applying a recipe leaves `storedDrift` false; and a platform stay is compared with the
    « Prix plateformes » grid of its channel (rules 31-34bis), never with the direct tariff, so a recipe
    change that moves the grid moves the check only for the nights priced on today's seasons.
69. **An option save keeps the free units its rows hold** (audit R24-DB-1, 2026-11-05). `property_option_prices.freeUnits`
    (rule 51) was set once, by the setup script `configure-aventura-lodge-2026.mjs` (now in the private `solio-site` repository): applying
    a recipe does not write it, and the option editor, whose save replaces the per-property prices, neither shows nor sends it:
    each row it writes again keeps the free units it held. A save that would drop a row holding free units (its price blanked,
    the property no longer proposed, a price type with no per-property price) is refused 422 on `propertyPrices.<propertyId>`
    with « Prix requis : unités offertes », nothing written. `GET /api/options/:id` carries `propertyFreeUnits`
    (`{ [propertyId]: n }`, rows holding some), read by that check. *Why:* any « Enregistrer » on the apple juice, a description
    fix included, set its free unit to 0: 5 € more on every new direct stay of the Lodge and its welcome pack gone, with no way
    back in the app. Test: `option-free-units`.
    *Reading of 2026-11-05 (audit R24 verification DB-1):* with « Gratuit » or « Dégressif participants » the editor has no
    « Prix » column, so the refusal prints under the property's row in « Logements et prix »; otherwise under the row's
    « Prix » field (disabled when the property is no longer proposed). Test: client
    `OptionEditorPanel.free-units-refusal`.
    *Reading of 2026-11-06 (audit R25 F1, corrected the same day by verification N3):* the refusal names the only way out
    the app has: « Prix requis : unités offertes ici (0 € accepté) ». A price, 0 € included, keeps the row and its free
    units, and the save goes through. No screen and no route writes `freeUnits` (the « Recettes tarifaires » card only
    shows them), so taking the option off that property, or switching it to « Gratuit » or « Dégressif participants »,
    is not possible in the app while the row holds free units; that is Adrien's call, not a fix (the first wording, « à
    retirer par la recette tarifaire », pointed to a screen that cannot do it). Test: `option-free-units`.

## 4. Architecture

See the other half.

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

### Manual UI verification

**Audit 2026-10-27:** `tests/pricing-free-units-replay.unit.test.js` (4, rule 56),
`tests/pricing-night-lock-arrival.unit.test.js` (5, rule 57),
`tests/extra-guest-per-night-sold-season.unit.test.js` (5, rule 58),
`tests/pricing-unpriced-nights.unit.test.js` (3, rule 59),
`client/src/components/__tests__/PricingSummary.unpriced-nights.test.jsx` (3, rule 59);
`tests/tariff-frozen-on-sold-reservation.unit.test.js` now expects `extraGuestNights` in the snapshot.
- Spec review 2026-10-27 (rule 62): `server/src/tests/tariff-snapshot-refreshed-on-save.unit.test.js` (3 tests — no-op save after extension + arrival move keeps the price, sold tariff kept, stored tiers kept).
- Adversarial review of the 2026-10-27 fixes (rule 66): `server/src/tests/free-units-grant-survives-saves.unit.test.js` (6 tests — option removed then re-added, quantity lowered then raised, platform and back, catalogue widened after the sale vs option new to the stay, a sold « 0 » kept, legacy consumed-only snapshot converted); `tariff-frozen-on-sold-reservation` expects `grantedFreeUnitsByOption`, `tariff-snapshot-backfill` replays with the stay's stored line.
- Adversarial review of the 2026-10-27 fixes (rule 67): `server/src/tests/extra-guest-tiers-legacy-null-kept.unit.test.js` (2 tests — legacy `null` kept over two saves, `[]` and a sold table kept).

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.
