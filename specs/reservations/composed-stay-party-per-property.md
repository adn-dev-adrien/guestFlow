# Composed stays — the party placed per property, by hand, from the sleeping plan

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/composed-stay-party-per-property` |
| **Created** | 2026-12-07 |
| **Author** | Adrien |
| **Related PR** | [#1233](https://github.com/adn-dev-adrien/guestFlow/pull/1233) |
| **Mock-up** | [`docs/specs/2026-12-07-composed-stay-party-per-property.html`](../../docs/specs/2026-12-07-composed-stay-party-per-property.html) |
| **Amends** | [`composed-stay-shared-options.md`](composed-stay-shared-options.md) rules 21, 22 · [`domain-privatization.md`](domain-privatization.md) rule 5 · [`multi-property-stays.md`](multi-property-stays.md) rules 3, 31 (rule numbers stay) |

---

## 1. Context

On a composed fiche (« Privatisation du domaine » or « Plusieurs logements »), the party is typed once in « Groupe » and the
server places it: largest property first, adults then children, babies on the baby beds. Since 2026-11-30 the operator has
no per-property control over who sleeps where (composed-stay-shared-options rule 22 removed « Ajuster » / « Personnes ici »):
the only levers are the switch, the beds typed in each property's « Linge de lit » line, and « Répartir automatiquement ».

In practice a group says how it splits itself (« les grands-parents et les petits dans le Lodge, les quatre couples à
l'Estiva »). Getting that split today means typing beds until the placement happens to match — indirect, and impossible
when two properties have the same number of places. The quote then prints the wrong number of people per property, and
everything that reads it follows (property cards, cleaning, linen suggestion, planning rows).

The tile's inventory line « 4 doubles · 5 simples · 2 lits bébé » is also read as « what is booked » when it is « what the
property can sleep ».

## 2. Goal

From « Plan de couchage », the operator sets how many adults, children and babies sleep in each property, sees at all
times how many people of the group are still to place, and the tile says plainly that its bed line is a capacity.

## 3. Functional rules

### Tile

1. **The inventory line reads as a capacity**: « Couchages possibles : 4 doubles · 5 simples · 2 lits bébé ». Same
   text in both modes, built by the server (`placementView.inventoryText`). A property without baby beds ends at the
   singles, as today.
2. **Each occupied (privatization) or included (multi) property tile carries three counters**: « Adultes »,
   « Enfants », « Bébés » (`QuantityField`, the fiche's steppers), showing the people placed there. A blocked-only or
   non-chosen property shows none: its tile keeps « Bloqué · personne, pas de ménage » / « Non choisi ». The « Bébés »
   counter is absent on a property with no baby bed.
3. The capacity line « 8 / 10 personnes · 1 / 2 bébés » stays: it is the sum of the counters over the property's places.

### Remaining to place

4. **« Reste à placer » sits at the top of « Plan de couchage »** (Adrien, 2026-12-07, C1), under its title, always visible while the plan is
   shown: the total and the split by band, « Reste à placer : 3 — 2 adultes · 1 enfant ». Bands at 0 are not listed.
   The people on extra beds count as placed.
5. **When everyone is placed** it reads « Tout le groupe est placé » (success badge). **When more people are placed
   than the group holds** (the group was lowered after a hand split) it reads « 1 adulte de trop » (error colour), with
   the band named.
6. The numbers are the server's (`summary.remaining` of the preview), never a client subtraction (CLAUDE.md §6.0).

### Placing by hand

7. **Changing a counter puts the whole placement by hand** (Adrien, 2026-12-07, A1). From the first change the server
   stops moving anyone: the other properties keep their numbers, and what is not placed goes to « Reste à placer ».
8. **Bounds: the property's beds only** (Adrien, 2026-12-07). A property holds at most its places in adults + children
   (`2 × doubles + singles` once its beds were typed, else `maxGuests` — composed-stay-shared-options rule 21) and at
   most its baby places in babies. At the bound the « + » is disabled and the helper reads « Plus de place ici »
   (« Plus de lit bébé ici » for babies); beyond it the operator adds an extra bed (privatization) or another property.
   The group does **not** bound a counter: placing more people than the group holds is allowed while editing and shows
   « 2 adultes de trop » (rule 5), which refuses the save (rule 12). The server refuses a body over the beds on the field
   (`properties.<id>.adults` …); the stepper's bound is ergonomic only.
9. **The group changes after a hand split** (Adrien, 2026-12-07, B1): a rise goes to « Reste à placer »; a drop takes
   people off the last properties of the fill order (smallest first), band by band, the others staying as typed.
10. **The beds follow the people**: a property whose beds were not typed suggests them for the people placed there
    (composed-stay-shared-options rule 13); its « Lits bébé » counter follows its babies (multi-property-stays rule 32).
    Beds typed lower than the people placed refuse the save: « Estiva : 5 personnes au plus (lits tapés) » (rule 21).
11. **« Répartir automatiquement » gives the placement back to the server**: it clears the hand split (and, as today,
    puts every property's beds back to the suggestion), then places the whole group.
12. **The save is refused while « Reste à placer » is not 0**, with the existing per-band gaps (domain-privatization
    rule 7: « 2 adultes sans couchage », « 1 adulte de trop »). The quote (devis) can still be previewed.
13. **The operator opens a property himself** (Adrien, 2026-12-07): the switch « Occupé » (privatization) or « Inclure »
    (multi) on a property gives it 0 everywhere and its counters at once; he raises them as he wants within its beds
    (rule 8), even when the whole group is already placed elsewhere — « Reste à placer » then shows the surplus until he
    lowers another property. Switching a property off sends its people to « Reste à placer ». In a privatization,
    touching the switch already hands the occupied set to the operator (domain-privatization rule 4).
14. **Stored hand split**: a saved fiche reopens with its split and its mode (hand or server); the server never
    re-places a hand split on its own, not even when the dates move.
15. The rest of the fiche reads the split with no change of its own: each property card « 6 personnes », its cleaning
    and linen lines, the per-property price (multi), the tourist tax per property, the PDF and the planning rows.
16. **By hand, « Il manque N couchages » speaks of capacity only** (review, 2026-12-07): people still to place while
    the occupied properties have free places are « Reste à placer », not a missing-beds suggestion; the suggestion
    (domain-privatization rule 26) shows only for the people no free place can take.
17. **A late placement answer never undoes an edit** (review, 2026-12-07): an answer is dropped when a newer placement
    was asked or a counter, a switch or « Répartir automatiquement » changed the draft while it was on its way.
    Changing a property's babies puts its typed « Lits bébé » back to the suggestion (rule 10), and the « Bébés »
    counter is bounded by the property's baby beds, never by the cots typed.

### Minors never alone (added 2026-12-07)

18. **The server's placement never leaves a child or a baby in a property without adults** (Adrien, 2026-12-07). The fill
    (adults first, then children) used to put the children in the place left: 13 adults + 3 children slept Granja 13
    adults and Estiva 3 children alone. After the fill, every occupied property holding children or babies is given
    **two adults** — one when the party cannot spare two (Adrien, 2026-12-07). Two passes: first one adult each, then a
    second. An adult comes from the property with the most adults that can spare one (it keeps one; in the second pass
    it keeps two when it holds minors itself). When the property is full, a child goes the other way so the counts stay
    within the places. 13 adults + 3 children → Granja 11 adults, Estiva 2 adults + 3 children.
    `placement.escortMinors`, in `propose()` (server mode only).
19. **By hand, a property with minors and no adult is a warning, not a refusal** (Adrien, 2026-12-07): the split stays
    as typed and the tile reads « Enfants sans adulte » (« Bébés sans adulte » when only babies), warning colour, under
    its counters (`tile.helpers.minors`, the server's). The save stays possible (a party of older teenagers is real).

### Edge cases

- A group of 0: no counters to raise, « Reste à placer » hidden.
- Babies only on a property with no baby bed: no « Bébés » counter there; they stay to place, and the suggestion
  « 1 bébé sans lit bébé » offers the next property with baby beds (rule 26 unchanged).
- Read-only fiche: counters shown disabled, « Reste à placer » still read.
- An old fiche (before this spec) opens in server mode: nothing changes until a counter is touched.

## 4. Architecture

### 4.1 Server side (`server/src/plugins/domain-privatization/`)

| File | Change | Responsibility |
|---|---|---|
| `server/src/plugins/domain-privatization/placement.js` | T | `escortMinors` (rule 18) after the fill; `propose()` takes `byHand`: rows keep their numbers (not clipped: a number over the beds is refused on save, rule 10); rule 9 trims a drop; `remaining(...)` per band (negative = surplus); `freePlaces(...)` |
| `server/src/plugins/domain-privatization/placementView.js` | T | `inventoryText` prefixed « Couchages possibles : »; occupied tile gains `bounds` `{ adults, children, babies }` (the property's places only, rule 8) and `helpers` `{ people, babies, minors }` (`minors`, rule 19); `summary.remaining` `{ total, adults, children, babies, text, tone }` (null for an empty group); the « Il manque N couchages » suggestion discounts the free places in by-hand mode |
| `server/src/plugins/domain-privatization/privatizationController.js` | T | quote / placement pass `byHand` (the answer echoes it); the save keeps validating the per-property bounds (rule 8) and gaps (rule 12) through `placement.check` |
| `server/src/plugins/domain-privatization/pricing.js`, `server/src/plugins/domain-privatization/save.js` | T | carry `byHand` from the composition body to the stored detail, and back into `pluginBlocks.stayComposition` |
| `server/src/plugins/domain-privatization/privatizationModel.js` | T | read / write `privatizations.placementByHand` |
| `server/src/plugins/domain-privatization/migrations.js` | T | `party_by_hand_v1`: `privatizations.placementByHand`, default 0 |
| `server/src/plugins/domain-privatization/manifest.json` | T | plugin version bump (minor) |

### 4.2 Client side (`client/src/plugins/domain-privatization/`)

| File | Change | Responsibility |
|---|---|---|
| `client/src/plugins/domain-privatization/CompositionCard.jsx` | T | `PropertyTile` renders the three `QuantityField`s from the tile's bounds and helpers, and `helpers.minors` in warning colour (rule 19); the draft carries `byHand`; a counter change writes the row and stops the automatic re-placement; « Répartir automatiquement » clears it |
| `client/src/plugins/domain-privatization/RemainingToPlace.jsx` | C (plugin-specific) | the « Reste à placer » line from `summary.remaining` with its `StatusBadge` — tied to the composition, not generic |
| `client/src/services/pricingApi.js` | T | `previewPrivatizationQuote` forwards `byHand` into `stayComposition` |

Consumes `QuantityField`, `StatusBadge`, `AttentionCard` (SDK). No new generic component.

### 4.3 API contract

- `POST /api/privatizations/quote` and `/placement`: body gains `byHand: boolean`; answer gains `summary.remaining` and, per tile, `bounds: { adults, children, babies }` + `helpers`.
- Save (`stayComposition`): same fields, stored. Backward compatible: missing = server mode.

## 5. Data model

`privatizations.placementByHand INTEGER NOT NULL DEFAULT 0`. The per-property `adults`, `children`, `babies`
already exist. Existing rows read 0 = server mode: no data change. `Migration` changelog note.

## 6. UI / UX

See the mock-up. Desktop: two tiles per row, the counters under the capacity line, on the party row's grid (they wrap when a 44 px stepper no longer fits: a tile is too narrow for three side by side). Mobile (390 px):
one tile per row, the counters wrap like the party row, « Reste à placer » wraps under the title and
stays above the tiles; « Répartir automatiquement » goes under it, full width.

## 7. Test plan

### Server unit tests (one file per subject)

- `composed-stay-party-by-hand.unit.test.js` (13 tests) — rules 7, 8, 9, 10, 11, 13, 14, 15 (fixed rows kept, bounds, drop trimming,
  reset, switch on/off, reopen without re-placement).
- `composed-stay-remaining-to-place.unit.test.js` (11 tests, with the inventory line, rule 1) — rules 1-6, 12 (remaining per band, extra beds counted,
  surplus text, save refused).
- `composed-stay-minors-escort.unit.test.js` (8 tests) — rules 18, 19 (two adults, one when short, full property swaps, babies, by hand kept + tile warning).
- Existing suites updated for the new inventory text, the `summary.remaining` key and the tile `bounds`.

### Client (Vitest)

- `CompositionCard.party-by-hand.test.jsx` (9 tests) — counters on occupied tiles only, « + » disabled with its helper, draft
  flag set on change and cleared by « Répartir automatiquement », « Reste à placer » rendered from the server text.

- `CompositionCard.minors-alone.test.jsx` (1 test) — rule 19 (the server's warning under the tile).

### E2E

- `domain-privatization.spec.js`: a privatization of 10 adults + 2 children split by hand across two properties, saved,
  reopened, the split intact.

### Manual UI verification

≤ 600, ~900, ≥ 1200: counters, disabled « + » helper, remaining line in its three states, PDF people per property.

## 8. Out of scope

- Per-property counters on a one-property fiche (the « Voyageurs » card is the party).
- Placing babies on extra beds (domain-privatization rule 6 unchanged).
- Naming who sleeps where (guest names per property).

## 9. Open questions

- Resolved 2026-12-07 (A): a hand change puts the whole placement by hand (rule 7).
- Resolved 2026-12-07 (B): after a hand split a rise goes to « Reste à placer », a drop is trimmed smallest property first (rule 9).
- Resolved 2026-12-07 (C): « Reste à placer » at the top of « Plan de couchage » (rule 4).
- Resolved 2026-12-07: the operator opens a property himself and raises its counters freely within its beds, the
  surplus shown « de trop » until he lowers elsewhere (rules 8, 13); the counters never exceed the property's beds.
