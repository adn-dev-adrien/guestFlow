# Recurring events + tiered extra-guest price

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-tariff-recipes`: rules 8-17, 17bis, 18-22 |
| **Branch** | `feature/tariff-recipes` — livré dans la PR #411, dont le moteur de recettes est un prérequis strict |
| **Created** | 2026-08-12 |
| **Author** | Adrien |
| **Related PR** | #411 |

> **Reviewed 2026-11-26 (spec reorganization).** §4 file paths repointed to the `tariff-recipes` plugin; architecture companion's rationale folded into §4.1. Recipe `aventura-lodge-2026` is now at 1.2.0 (rule 22's 1.1.0 is the version that introduced them).

---

## 1. Context

Two changes to the Aventura Lodge tariff model, both landing in the recipe engine shipped by
[`specs/tariff-recipes/`](tariff-recipes.md).

**1. The extra-guest supplement is re-priced.** It is 27 €/night/person today, flat across the three
seasons, and it follows the length-of-stay degressivity night by night. The owner now wants **15 €
per extra person for the first night, then 8 € per person per night** — a first-night premium
followed by a much lower running rate. The engine has no way to express that: `per_night` means "one
price, scaled by the season's discount curve".

**Answering the question raised with the request:** the extra-guest price was **not** seasonal. All
three seasons carry `extraGuestPrice: 27` / `extraGuestNetTarget: 25`. Per the instruction, the new
tiers stay flat across seasons — no inter-season percentage is applied.

**2. L'Ardéchoise.** The cyclosportive is based in Saint-Félicien, 12 km from the Lodge, and fills
the area every June. It brings a lot of bookings and the week has to be sold as high season, with a
single night allowed so the many one-night riders are not turned away.

Its dates are **not derivable**. The last three editions all ran Tuesday → the 2nd Saturday of June
(10–14 June 2025, 9–13 June 2026, 8–12 June 2027), but that is a three-year coincidence, not a
published rule; the organiser only announces the next edition when registrations open, in December.
A hardcoded « 2nd Saturday » would silently mis-price a whole week the year it moves. Hence the
owner's wording: a mechanism to **consult** the dates, not to guess them.

## 2. Goal

- Express an extra-guest supplement as a **per-night tier table** (night 1 → 15 €, nights 2+ → 8 €),
  declared in the recipe, flat across seasons, and **not** re-scaled by the stay degressivity.
- Give the recipe a notion of **recurring event**: a named period whose dates are declared per year,
  which repaints those nights with a season and its own minimum stay, overriding everything else.
- Make the missing years **visible and easy to fill**, so nobody discovers in May that next June is
  priced as low season.

## 3. Functional rules

### 3.1 The extra-guest tier table

1. **A recipe may declare `extraGuest.perNightTiers`** — an ordered list of `{ fromNight, price }`.
   `[{ fromNight: 1, price: 15 }, { fromNight: 2, price: 8 }]` reads « 15 € the first night, 8 € from
   the second ». The last tier carries forward: night 12 costs 8 € like night 2, exactly as
   `progressiveTiers` already carries forward for the nightly rate.
2. **The tiers replace the degressivity, they do not stack with it.** 15 → 8 *is* a degressivity;
   applying the season's curve on top would price night 2 at 8 × 0,52 = 4,16 €. When `perNightTiers`
   is present, `followsDiscount` is forced to `false` and the loader **rejects** a recipe that sets
   both `perNightTiers` and `followsDiscount: true` rather than silently picking one.
3. **The tiers are flat across seasons.** A night priced under a tier table is charged by the tiers, even
   when its season carries its own `extraGuestPrice`: the tiers beat the season price (amended 2026-12-17 to
   the code, `extraGuests.js`, and `extra-guest-tiers.unit.test.js` « the tiers beat a per-season single
   price »). A season whose rule has no tiers keeps the single-price behaviour; on the Aventura recipe no
   season overrides, so 15/8 applies all year.
4. **Nothing changes for a recipe without `perNightTiers`.** `per_stay` and single-price `per_night`
   keep their exact current arithmetic — this is the non-regression guarantee.
5. **The tier index is the night's rank in the stay**, 1-based, not a calendar date: a 3-night stay
   is 15 + 8 + 8 = 31 € per extra person, whatever the seasons it crosses.
6. **The displayed and net prices.** The tiers are the **direct/displayed** prices, the role
   `extraGuestPrice: 27` had. Their net counterpart is `extraGuest.netTiers`, same shape and — loader-
   enforced — the **same `fromNight` sequence**. The apply merges the two band-by-band into the
   stored rows (`[{ fromNight, price, netPrice }]`), and the channel grid grosses each band up from
   its `netPrice`, whole-euro, exactly as it does for the single price today. If `netTiers` is absent
   the displayed tiers are used as their own net, which is what a recipe with no channel ambition
   wants. `netPrice` never leaves the server: the quote payload strips it, so a margin target cannot
   reach a fiche or a public quote.
   _(Review note 2026-08-12: the first implementation validated `netTiers` but never persisted them —
   the grid grossed up the displayed 15/8 as if net, showing 16/9 on the direct row. The merged
   storage above is the fix, pinned by a grid unit test.)_

**Money impact, stated plainly** — the new model is materially cheaper, which is the owner's
decision to make, not a side effect to bury:

| Stay (high season, 3 extra guests) | Today (27 €/night × curve) | With 15/8 | Δ |
|---|---|---|---|
| 1 night | 81,00 € | 45,00 € | −36,00 € |
| 2 nights | 123,12 € | 69,00 € | −54,12 € |
| 7 nights | 311,85 € | 189,00 € | −122,85 € |

7. **Saved reservations are untouched.** Locked pricing snapshots keep the price they were sold at;
   only new quotes and re-quotes use the tiers.

### 3.3 Consulting the dates
15bis. **The event is named in the seasons table**, with its dates — not only on the calendar. The
    Saison cell reads « Haute saison · L'Ardéchoise » on that range, so the reason a June week is
    priced high is legible from the table alone, without cross-referencing the calendar.
### 3.5 Fixed at the 2026-10-27 spec review

23. **The tier table is stored with the sale even when nobody is billed.** A stay sold for the
    included guests (Lodge booked for 2) used to store `extraGuestTiers: null` in its tariff snapshot,
    because the tiers were only resolved when an extra guest existed; a teen added later then replayed
    « no tiers » and fell back to the property's single price (0 € on the Lodge) — never billed. The
    engine now resolves the season's tiers whatever the count, and the snapshot stores them, or an
    explicit `[]` when the season has none. A `null` left by an older snapshot still replays as « no
    tiers » (the rule-12ter backfill depends on it), so reservations sold for ≤ 2 before this fix keep
    the bug until their snapshot is rewritten; the operator can list them (see the PR).

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | Responsibility |
|---|---|---|
| utils | `server/src/domains/pricing/utils/pricing.js` | `computeExtraGuestSurcharge` gains the tier branch: when tiers are present, night N costs the tier price with no ratio applied. Everything else untouched. |
| utils | `server/src/domains/pricing/utils/pricing.js` (2026-10-27, rule 23) | The tiers are resolved even when no guest is billed, and the tariff snapshot stores them, or `[]` when the season has none. |
| utils | `server/src/domains/catalogue/utils/extraGuestTiers.js` _(new)_ | Pure resolution of `(tiers, nightIndex) → price`, with carry-forward. Isolated so it is unit-testable without a database. |
| models | `server/src/domains/catalogue/models/propertiesModel.js` | Per-season extra-guest columns keep working; the platform grid grosses up each tier (`extraGuestTiersByPlatform`). |
| database | `server/src/database.js` | `pricing_rules.extraGuestTiers` (TEXT, JSON, nullable) so a range can carry its tiers, mirroring `progressiveTiers`. |

### 4.2 Client side (`client/src/`)

| Layer | File | Responsibility |
|---|---|---|
| components | `client/src/components/PlatformPriceCard.jsx` | « Personne supp. » column shows the two tiers instead of one price. |
| pages | `client/src/pages/PropertyPricingSeasonsPage.jsx` | Event ranges are visually distinct in the calendar and named in the seasons table. |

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
