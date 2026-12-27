# Composed stays priced like single stays, and save refusals that can be forced

| Field | Value |
|---|---|
| **Status** | Implemented (2026-12-08) |
| **Branch** | `fix/composed-stay-parity` |
| **Created** | 2026-12-08 |
| **Author** | Adrien |
| **Related PR** | [#1265](https://github.com/adn-dev-adrien/guestFlow/pull/1265) |

Amends [domain-privatization](domain-privatization.md) rules 8bis and 13, [multi-property-stays](multi-property-stays.md)
rule 21 and [composed-stay-shared-options](composed-stay-shared-options.md) rules 3-4 (timed articles only).

## 1. Context

Four problems reported by Adrien on 2026-12-08 on composed fiches (privatization and multi), the latest being
Charlotte's privatization devis (2027-09-17 → 19, 13 adults, 9 children, 2 babies, 4 properties, the only composed
fiche in production that day):

1. **Extra guests.** A privatization prices each property for its `maxGuests`, whatever the number placed there
   (domain-privatization rule 13, decided 2026-11-28). The figure on the property's line is therefore not the one
   its own fiche would show for the same people: Charlotte's Granja holds 11 people and is billed for 13
   (3 × 25 € × 2 nights = 150 € instead of 1 × 25 € × 2 = 50 €). Adrien wants **exactly the single-stay calculation**
   in every mode. Replaying production's tariffs on a fresh quote gave the same surcharge alone and composed for the
   same count (Granja 13 → 150 €, Estiva 5 → 69 €); the gap comes from the count the property is priced for.
2. **« Le nombre de lits saisi dépasse la capacité configurée du logement. »** A composed save stores on the fiche
   the **sum** of the beds of all its properties (`save.js`, Charlotte: 7 doubles, 9 singles). On reload the fiche
   compares that sum to the beds of the **lead property only** (Granja: 5 doubles) and refuses every later save. The
   server already skips that check on a composed stay; the client and the devis conversion (`devisModel`, « Accepté »)
   do not.
3. **The refusal is a dead end.** It is an alert with only « Compris »: from « Enregistrer et quitter » the operator
   goes round in circles (save → refusal → Compris → leave → save…), with neither a way to save anyway nor a way to
   give up.
4. **Early arrival / late departure** are read once, on the lead property's night (domain-privatization rule 8bis,
   multi-property-stays rule 21, then « the highest price » of composed-stay-shared-options rule 4). Every occupied
   property is in fact entered early or left late.

## 2. Goal

- A property of a composed fiche costs **what its own fiche would cost** for the people placed in it: base,
  extra-guest surcharge, early arrival, late departure.
- The surcharge reads like a one-property devis's, property by property, on the fiche and in the PDF.
- The devis PDF and its e-mail are proven end to end on composed stays.
- A composed fiche saves as often as needed: no check against the lead property's beds.
- A save refusal always has a way out: « Forcer l'enregistrement » when the rule can be lifted, « Annuler » always.

## 3. Functional rules

### Price of a property (point 1)

1. **Each property of a composed fiche is priced for the people placed in it**, privatization included: the normal
   engine's price of the event's dates for that property with its placed adults and children — seasons,
   degressivity, night rules and its own extra-guest surcharge (unit, per-season price, tiers), exactly what its
   one-property fiche shows for the same people and dates. Replaces domain-privatization rule 13's « computed for
   its `maxGuests` ».
2. A property « Bloqué seulement » (nobody placed) is priced for nobody: its base price, no surcharge.
3. People on an extra bed (« Appoint ») stay priced by the extra bed (domain-privatization rule 14) and never count
   in a property's surcharge.
4. The tourist tax of a property is the one its own fiche computes for the people placed there; under a negotiated price its base is its share (domain-privatization rule 16bis). The extra-guest surcharge is never part of a percentage tax base, as on a one-property fiche. _(Amended 2026-12-27 (grouped-platform-listings rules 15-16): under a platform's pinned rent the shares are the properties' tariff prices in proportion, summing to the rent to the cent; `taxAfterStayDiscount(share, frozen, { taxBase })` re-quotes each percentage-mode property on its share of the accommodation the platform paid.)_
   _Amended 2026-12-09 (loop 2 finance-devis-b3 = privatization-b2, Adrien D-L2-1): that holds under a negotiated price too. A negotiated price replaces the NIGHTS, as a manual price does on a one-property fiche; the surcharges stay what they are. Each property's base is therefore its share of what the negotiated price holds beyond the surcharges (prorated on the properties' own nights, the extra beds weighing on their price), the stay discount's nights part follows the same proportion, and the composed tax equals the sum of the single fiches sold at those shares. Core: `touristTax.js` sets the surcharge aside under a manual price like it does without. Test: `composed-stay-negotiated-tax.unit.test.js`._
5. A saved composed fiche whose prices are locked (domain-privatization rule 17) replays its stored nights and
   tariff snapshot; the surcharge follows the people placed at the time of the quote, as on a one-property fiche.

### Detail of the surcharge (Adrien, 2026-12-08)

5bis. **The surcharge is shown as on a one-property devis, one per property.** The property's line carries its
    nights only (« Granja — 2 nuits · saison Moyenne »); right under it, when the property bills extra guests, a
    « Surcoût voyageurs — Granja » row with the same caption as a one-property fiche: « 1 pers. au-delà de 10
    incluses × 25,00 €/nuit × 2 nuits », or the tier phrase « 3 pers. au-delà de 2 incluses — 15,00 € la 1ʳᵉ nuit,
    puis 8,00 €/nuit ». The « dont X € pers. sup. » mention disappears. The words come from the server.
5ter. **The devis PDF prints the same rows**: after each property's row, « Surcoût voyageurs (N pers. au-delà du
    tarif de base) — Granja » (English: « Extra-guest supplement (N guests above the base rate) — Granja »), quantity
    N. **Rewritten 2026-12-09 (Adrien, loop Dec r1 privatization-4)**: « Remise % » is **not** taken off these rows — they are drawn
    whole, with no struck-through amount and no « Remise » badge, exactly like the surcharge of a one-property devis (rule 1,
    DD2). The discount takes the property rows and the extra beds only. The core receives the surcharge inside the composed nights
    with `composedStay.undiscountedNights` (the sum of the properties' own surcharges, offered ones excluded) and every nights
    discount — « Remise % », « Remise € » on the nights, the share of a discount aimed at everything, the cancellation-insurance
    base — leaves that part whole (`pricing/discounts.js nightsAfterDiscount`); a negotiated price replaces everything as before.
    The composed stay then costs exactly what its properties' own fiches cost with the same discount, tourist tax unchanged.
    Under a negotiated price the rows stay in the struck detail, as today.
5quater. The surcharge can be offered **per property** like on a one-property fiche (A3, 2026-12-08: yes, stored per property in `privatization_properties.extraGuestSurchargeOffered`); an
    offered surcharge prints in the PDF's « Offert » block with its property name.

### Beds (point 2)

6. **A composed fiche is never judged against the lead property's beds**, on the fiche (inline warning and save) as
   on the devis conversion. Its beds are judged property by property by the composer (composed-stay-shared-options
   rule 21), against each property's own inventory.

### Save refusals (point 3)

7. **A refusal that can be lifted is a confirmation**: « Forcer l'enregistrement » (saves anyway) and « Annuler »
   (closes, nothing saved). The beds above a one-property fiche's inventory join that family, like the capacity:
   forcing lifts the beds guard too, on the server. A devis saved with forced beds converts with them.
8. **A refusal that cannot be lifted** (dates missing, no client, a date in the past, nights already held, a resource
   no longer free) keeps a single « Annuler ».
9. **Reached from « Enregistrer et quitter »**: « Forcer l'enregistrement » saves then leaves; « Annuler » closes
   the refusal and leaves the operator on the fiche, edits kept, without asking « Modifications non enregistrées »
   again. A refusal that cannot be lifted offers « Annuler » (stay) and « Quitter sans enregistrer » there (A2, 2026-12-08).

### Early arrival and late departure (point 4)

10. **Every occupied property** (privatization) or chosen property (multi) computes its early arrival and its late
    departure as on its own fiche: its own « Arrivée anticipée » / « Départ tardif » article (price mode, full-night
    threshold), its own default times, its own reference night (first night for the arrival, the night after the
    stay for the departure). A property « Bloqué seulement » bills neither.
11. « Options du séjour » keeps **one** line per article (composed-stay-shared-options rule 3) whose amount is the
    **sum** of the properties' amounts, with the detail per property (« Granja 111,33 € · Estiva 59,67 € … »).
    Replaces rule 4's « highest price » for these two articles only; other stay-wide articles keep it.
    **One merged line per type** on a composed stay (the stay-wide article if one reaches the engine, else the lead's): two
    articles of the same type never bill twice. The stored line holds the SUM, so a replay never reads it as one
    property's fixed price: each property reads its own article's price (a row stored per article before the flag keeps its sold price).
    **The devis PDF** prints « Arrivée anticipée — Granja 111,33 € · Estiva 59,67 € » (English « Early arrival — … ») instead of a single « (N h suppl.) » suffix, which
    would read the lead property's default times.
12. The composed fiche's default times (A1, 2026-12-08): arrival = the **latest** default check-in of the
    included properties, departure = the **earliest** default check-out, so the default times bill nothing on any
    property. Replaces domain-privatization rule 8's « earliest check-in / latest check-out ».
    **On the fiche** (amended 2026-12-09, loop Dec r1): a date change and the « Heure d'arrivée / de départ (défaut …) » labels read these defaults from the quote (`defaultCheckIn` / `defaultCheckOut`) on a composed fiche, the lead property's only on a plain one (`ReservationPage.composed-default-times`).
13. **The stay discount lowers a composed stay's percentage tourist tax exactly like each property's own fiche** (Adrien, 2026-12-09; loop Dec r2 privatization-6 / finance-devis-12; completes rule 4). The core's TOURIST TAX step judges the stay discount on the composed accommodation (devis-discount-line rule 2), takes the **nights' part** of its accommodation share (the surcharge of the properties, `undiscountedNights`, is never discounted and never in the base; nothing is set aside under a manual price) and hands it to the composer (`composedStay.taxAfterStayDiscount(cents)`). The composer spreads it over EVERY priced property pro rata of its nights — a blocked (priced, unoccupied) property and the extra beds weigh in the proration and owe no tax, their shares are dropped, never handed to the occupied properties; under a **negotiated price** every priced part (the beds too) weighs its **negotiated share** of it — what its own fiche takes the discount on — not its nights (loop Dec r3 pricing-r3-1: a privatization with one occupied property under a 50 % discount keeps Granja's own fiche tax) and re-quotes each **percentage-mode** property on its lowered base (`customPrice` = its nights after the legacy « Remise % » less its share, as the negotiated-price path already does); a per-person property is the same figure. The stored `touristTaxTotal`, the per-property rows (`composition.touristTax.perProperty`, the devis PDF's « Taxe de séjour — X »), the saved parts (`privatization_properties.touristTax`, the declaration split) and the card all carry the lowered figures, multi and privatization alike. Also once the tax is frozen (solde paid): the total stays the frozen one and the rows and saved parts are scaled to it, largest remainder to the cent, so rows = parts = total whatever the discount became after the freeze (pricing-r3-2). The same rule holds for a « % du séjour » line scoped to a property under a manual price / fixed amount: the base is spread over every priced property and the line takes the occupied property's slice (rule 1; a line on each occupied property = the stay-wide line only when every property is occupied). The cancellation-insurance base is never lowered. Example: 5 %, 3 nights, 5 + 4 adults, surcharge 25 €/night above 3: none 27,33 €, 50 % 13,59 €, 150 € 22,26 € (the singles with the 150 € shared by their price). `POST /api/privatizations/quote` takes `stayDiscountMode` / `stayDiscountValue` and prices them through the core engine, so its `accommodationTotal`, `touristTax` and `total` equal what the save stores (tests: `composed-stay-discount-tourist-tax`). _Amended 2026-12-10 (round 4, privatization-e2 = finance-devis-e1, D-L2-6): the legacy « Remise € » (`discountAmountCents`) on the nights, and the accommodation share of one aimed at Tout, join the nights share handed to `taxAfterStayDiscount` (the amount capped at the nights), so the percentage tax of a composed stay is the sum of its single fiches' for the legacy amount too (27,33 → 24,93 € for 50 € in the example above); a legacy percentage already reaches each property's quote (its Tout share is NOT added, or it would apply twice; tests cover 10 % / 30 % on Tout and Nuits); the body is never refused; when a legacy percentage AND a legacy amount are both stored, the amount wins and the percentage is ignored, on the composed stay as on a single fiche (the parts are quoted with percent 0; 10 % + 50 € gives the 50 € figure, 24,93 €). Test: `composed-stay-legacy-amount-tax-base`._
    _Amended 2026-12-09 (loop 2 finance-devis-b3, Adrien D-L2-1; completes rule 4's amendment): two sentences above are superseded. (a) « nothing is set aside under a manual price » no longer holds: `touristTax.js` `composedAside` is taken under a manual / negotiated price too, on what the price holds beyond the surcharges. (b) « under a negotiated price every priced part weighs its negotiated share » no longer holds for the TAX: the weights are the NIGHTS shares (negotiated price less the properties' surcharges, prorated on their own nights and the beds), so the discount follows the same proportion as the base it lowers. The worked example (5 %, 3 nights, 5 + 4 adults, surcharge 25 €/night above 3) is a list-price stay and stays true: none 27,33, 50 % 13,59, 150 € 22,26. Under a negotiated 705 €: none 21,87, 150 € 17,19, 300 € 12,54, one blocked property at 750 € 13,65 (test: `composed-stay-negotiated-tax.unit.test.js`)._

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin | `server/src/plugins/domain-privatization/pricing.js` | T | Rule 1-2: a part is quoted for its placed party in both modes; rule 10: each part is quoted with the fiche's times and its timed lines are handed to the core; rule 12: default times; rule 13: `taxAfterStayDiscount` re-quotes the percentage-mode parts under a stay discount |
| `server/src/domains/pricing/utils/pricing/steps/` | `server/src/domains/pricing/utils/pricing/steps/touristTax.js` | T | Rule 13: the nights' part of the stay discount's share (surcharge set aside on a composed stay) is handed to the composer; `composedTax` carries the re-quoted composition to the quote |
| plugin | `server/src/plugins/domain-privatization/placement.js` | — | Unchanged (already judges beds per property) |
| `server/src/domains/devis/models/` | `server/src/domains/devis/models/devisModel.js` | T | Rule 6: no lead-property bed check on a composed devis; rule 7: a stored forced bed count converts |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/pricingInputModel.js` | T | Rule 10: `timedPropertiesOf` hands each included property's own timed article, nights, tariff rules and default times to the extras step |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | Rule 7: `forceCapacity` lifts the beds guard too |
| `server/src/domains/pricing/utils/pricing/steps/` | `server/src/domains/pricing/utils/pricing/steps/extras.js` | T | Rules 10-11: `perPropertyTimedLine` bills each property's own early / late article and builds the single merged line (sum + `perProperty`), one per type; replay never reads the sum as a property's price |
| plugin | `server/src/plugins/domain-privatization/pricing.js` (tax) | T | Rule 4: the tax of a property is its part quote's own `touristTaxTotal`; re-quoted on its share only under a negotiated price |
| `server/src/tests/` | `server/src/plugins/domain-privatization/tests/composed-stay-solo-parity.unit.test.js` | C | Rules 1-6, 10-12 |
| plugin | `server/src/plugins/domain-privatization/pricing.js` (lines) | T | Rules 5bis-5quater: a `kind: 'extraGuests'` line per property (count, included, unit, unit kind, nights, tiers label, caption, amount, offered) |
| `server/src/domains/devis/utils/` | `server/src/domains/devis/utils/devisPdf.js`, `server/src/domains/devis/utils/devisPdfLabels.js` | T | Rule 5ter: the per-property surcharge rows, French and English; rule 11: the early / late row lists each property's amount when the quote line carries `perProperty` (no « N h suppl. » suffix) |
| plugin | `server/src/plugins/domain-privatization/migrations.js`, `server/src/plugins/domain-privatization/privatizationModel.js` | T | Rule 5quater: `privatization_properties.extraGuestSurchargeOffered INTEGER NOT NULL DEFAULT 0` (idempotent migration), read and written with the parts |
| `server/src/tests/` | `server/src/tests/save-refusal-force-beds.unit.test.js` | C | Rule 7 server side |
| `server/src/tests/` | `server/src/plugins/domain-privatization/tests/composed-stay-surcharge-detail.unit.test.js` | C | Rules 5bis-5quater, PDF rows FR/EN |
| `server/src/tests/` | `server/src/plugins/domain-privatization/tests/composed-stay-timed-replay.unit.test.js` | C | Rules 10-11: fixed price replayed without doubling, one line per type |
| `server/src/tests/` | `server/src/plugins/domain-privatization/tests/composed-stay-timed-pdf.unit.test.js` | C | Rule 11: PDF row of the timed line, FR / EN, one-property suffix kept |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | Rule 6: bed limits skipped on a composed fiche; rules 7-9: bed refusal becomes a confirm; rule 9 via `leaveActionRef` / `refuseSave` / `handleSaveAndLeave` (a failed « Enregistrer et quitter » keeps the operator on the fiche without re-asking); rule 7: « Accepté » refused BEDS_OVER_CAPACITY offers « Forcer » and converts again with `forceCapacity` |
| `client/src/pages/` | `client/src/pages/DevisPage.jsx` | T | Rule 7: the same confirm and retry on « Confirmer en réservation » |
| root | `client/src/services/devisApi.js` | T | Rule 7: `convertDevisToReservation(id, { forceCapacity })` posts `{ forceCapacity: true }` |
| `client/src/components/` | `client/src/components/PricingSummary.jsx` / `client/src/components/reservation/CompositionLines.jsx` | T | Rule 11: per-property detail of the timed line; rules 5bis/5quater: the per-property « Surcoût voyageurs » row (uses `ExtraGuestRow`, its « Offrir » toggle) |
| `client/src/components/` | `client/src/components/ExtraGuestRow.jsx` | C | Rules 5bis/5quater: one extra-guest supplement row (label, caption, chip, « Offrir » toggle, struck amount) |

Components: consumes `useAppDialogs().confirm` (existing « Forcer l'enregistrement » pattern) and
`UnsavedChangesDialog`. **Created (new generic): `client/src/components/ExtraGuestRow.jsx`** — generic because the same row serves the one-property fiche's « Surcoût voyageurs »
and each property's row of a composed stay (and any future per-guest supplement), driven by props only, with no composition knowledge.

### 4.3 API contract

| Method | Endpoint | Change |
|---|---|---|
| POST/PUT | `/api/reservations`, `/api/devis` | `forceCapacity: true` also lifts the beds guard (rule 7) |
| POST | `/api/pricing/calculate` | On a composed stay, the timed lines carry `perProperty: [{ propertyId, propertyName, amount }]` (rule 11) |

## 5. Data model

One column: `privatization_properties.extraGuestSurchargeOffered INTEGER NOT NULL DEFAULT 0` (rule 5quater), existing rows read 0 (nothing offered, today's behaviour). Charlotte's devis (the only composed fiche in production) is re-priced at its next save: Granja
818 € → 718 € (11 people placed instead of 13), the other properties unchanged.

**Stored times are not migrated** (Adrien, 2026-12-09). A composed fiche saved under the old rule 8 keeps its stored
arrival / departure; at Solio Charlotte's devis stores 15:00, which rule 10 now reads as 1 h of early arrival on Granja
and Estiva (both 16:00). Adrien corrects that fiche's time by hand after the install.

**Known limit.** A merged timed line stored under a non-stay-wide article (`stayWide = 0`) with a **fixed** price on
two or more properties would read its stored sum as that article's own price on replay. No such article exists in
production on 2026-12-09 (the eight early/late articles are proportional and stay-wide); a proportional price never
reads the lock.

## 6. UI / UX

See the summary `docs/specs/2026-12-08-composed-stay-solo-parity.html`: the refusal dialogs (forceable / not,
from the bar or from the leave dialog), the per-property early/late line, Charlotte's prices before/after.
Mobile: the refusal is a `confirm` (full-screen on xs, buttons stacked, primary last).

## 7. Test plan

Implemented (2026-12-08) — 31 server tests in seven new files, 19 client tests in seven new files, and the existing suites amended where this spec changes the behaviour
(maxGuests pricing, « dont X € pers. sup. », lead-only early/late, highest price of the timed articles, earliest check-in clock).

- Server unit, `plugins/domain-privatization/tests/composed-stay-solo-parity.unit.test.js` (10): rules 1-4 (multi and privatization priced for the people placed, 4 placed in a
  6-place property owe nothing, « Bloqué seulement » at its base price, extra-bed people never counted, percentage tax equal to the one-property fiche's: 13,65 € on 5 adults, 4 included, 5 %, 25 €/night, 3 nights, surcharge out of the base) and 10-12 (each property's own early arrival and
  late departure summed with `perProperty`, a blocked-only property bills neither, default times = latest check-in / earliest check-out).
- `composed-stay-negotiated-tax.unit.test.js` (8): rule 4 amended 2026-12-09 — a negotiated price on a multi and a privatization stay taxes each property as its own fiche at a manual price on its nights share (surcharge left out), with the percentage tax and the stay discount.
- `composed-stay-timed-replay.unit.test.js` (3: fixed 30 € early arrival of two properties is 60 € at the first quote and still 60 € replayed twice, with one article or two; two timed articles
  of the same type bill one line), `composed-stay-timed-pdf.unit.test.js` (3: rule 11 PDF row FR, EN, and the one-property suffix kept).
- `composed-stay-discount-parity.unit.test.js` (5): rule 1 / 5ter amended 2026-12-09 — 10 % on a multi and on a privatization stay (surcharge per night and per stay) equals the sum of the properties' own fiches, the tax shares unchanged, a fixed « Remise € » leaves the surcharge whole.
- `composed-stay-surcharge-detail.unit.test.js` (8): rules 5bis (caption, tier phrase, nights-only line), 5ter (PDF rows French and English, quantity N, drawn whole under a discount, offered
  → « Offert » group), 5quater (offered per property, idempotent migration, flag stored and carried by a conversion).
- `composed-stay-surcharge-offered-save.unit.test.js` (2: offered flag stored and read back; rule 5, a locked fiche replays its stored nights), `composed-stay-beds-conversion.unit.test.js` (1, rule 6), `tests/save-refusal-force-beds.unit.test.js` (4, rule 7:
  create, update, a moving stored excess, conversion).
- Client unit (19): `ReservationPage.bed-refusal-confirm` (4: confirm and its two answers, no refusal on a composed fiche), `ReservationPage.save-refusal-leave` (4: alert from the
  bar, « Annuler » / « Quitter sans enregistrer » from the leave dialog, no second « Modifications non enregistrées »), `ReservationPage.composed-surcharge-offered` (1), `ReservationPage.composed-default-times` (2),
  `PricingSummary.composed-surcharge` (4: rows, toggle per property, struck detail under a negotiated price, per-property timed detail), `ReservationPage.convert-beds-force` (2) and
  `DevisPage.convert-beds-force` (2): rule 7, « Forcer » retries the conversion with `forceCapacity`, declining converts nothing.
- Manual (≤ 600, ~900, ≥ 1200): Charlotte's devis on a copy saves twice in a row; early arrival per property; the per-property surcharge rows on the fiche.
- **PDF and e-mail, end to end on a local server** (Adrien, 2026-12-08), to run before the release: a privatization devis and a multi devis (French and English) →
  « Télécharger PDF » opens a PDF whose rows (properties, surcharges, extra beds, early / late, options per property, tourist tax per property) add up to the fiche's total,
  checked visually on the rendered page; « Envoyer le devis » sends through a local SMTP capture: the mail names the stay (« au domaine », « à La Granja et l'Estiva »),
  carries the PDF attached, and its amounts match the fiche. Existing suites green on 2026-12-08: `domain-privatization-pdf-discount` (10), `-pdf-english` (6),
  `-mail-naming` (2), `-upcoming-sends` (5), `multi-property-stays-naming` (6).

### Implementation notes (decisions the spec left open)

- Rule 10: the per-property reading applies to a composed stay's early / late article whether or not it is flagged « Commune à tout le séjour » (flagged: the stay's line;
  not flagged: the lead's line carrying the same sum). A fixed-price article keeps the price each property's own article was sold at (rule 74).
- Rule 7: the devis save never judged beds; the conversion refuses beds above the lead property's inventory unless `forceCapacity` is sent (`POST /api/devis/:id/convert-to-reservation`
  body, sent by « Accepté » and « Confirmer en réservation » after the « Forcer l'enregistrement » confirm) or the devis is composed (rule 6).
- Rule 9: the refusal reached from « Enregistrer et quitter » is a confirm whose confirm button is « Quitter sans enregistrer » and cancel button « Annuler »; the guard's
  own dialog is closed before the save, so « Annuler » never re-opens it.

## 8. Out of scope

- Moving people between properties automatically to lower the price.
- Forcing a refusal of the nights already held (overbooking stays impossible).

## 9. Open questions

None.

Resolved 2026-12-08 (Adrien):
- A1 — default times of a composed fiche: arrival = the latest default check-in of the included properties (16:00 at Solio), departure = the earliest default check-out (10:00): the default times bill nothing (rule 12).
- A2 — a non-forceable refusal reached from « Enregistrer et quitter » offers « Annuler » (stay on the fiche) and « Quitter sans enregistrer » (rule 9).
- A3 — the surcharge of each property can be offered, one « Offert » box per property as on a one-property fiche (rule 5quater).
- Point 1 — each property priced for the people placed in it, in privatization as in multi (rule 1).
- Point 4 — early arrival / late departure computed on every included property, privatization and multi (rule 10).
- D-L2-1 (2026-12-09, loop 2) — under a negotiated price, a composed stay's percentage tourist tax keeps only the nights of each property's negotiated share, like a one-property fiche at a manual price (rule 4).
