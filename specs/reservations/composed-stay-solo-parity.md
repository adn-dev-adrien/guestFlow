# Composed stays priced like single stays, and save refusals that can be forced

| Field | Value |
|---|---|
| **Status** | Implemented (2026-12-08) |
| **Split with** | `guestflow-plugin-domain-privatization`: rules 1-5, 5bis, 5ter, 5quater, 6, 10-13 |
| **Branch** | `fix/composed-stay-parity` |
| **Created** | 2026-12-08 |
| **Author** | Adrien |
| **Related PR** | [#1265](https://github.com/adn-dev-adrien/guestFlow/pull/1265) |

Amends [domain-privatization](https://github.com/adn-dev-adrien/guestflow-plugin-domain-privatization/blob/main/specs/reservations/domain-privatization.md) rules 8bis and 13, [multi-property-stays](multi-property-stays.md)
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

### Save refusals (point 3)
7. **A refusal that can be lifted is a confirmation**: « Forcer l'enregistrement » (saves anyway) and « Annuler »
   (closes, nothing saved). The beds above a one-property fiche's inventory join that family, like the capacity:
   forcing lifts the beds guard too, on the server. A devis saved with forced beds converts with them.
8. **A refusal that cannot be lifted** (dates missing, no client, a date in the past, nights already held, a resource
   no longer free) keeps a single « Annuler ».
9. **Reached from « Enregistrer et quitter »**: « Forcer l'enregistrement » saves then leaves; « Annuler » closes
   the refusal and leaves the operator on the fiche, edits kept, without asking « Modifications non enregistrées »
   again. A refusal that cannot be lifted offers « Annuler » (stay) and « Quitter sans enregistrer » there (A2, 2026-12-08).

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/pricing/utils/pricing/steps/` | `server/src/domains/pricing/utils/pricing/steps/touristTax.js` | T | Rule 13: the nights' part of the stay discount's share (surcharge set aside on a composed stay) is handed to the composer; `composedTax` carries the re-quoted composition to the quote |
| `server/src/domains/devis/models/` | `server/src/domains/devis/models/devisModel.js` | T | Rule 6: no lead-property bed check on a composed devis; rule 7: a stored forced bed count converts |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/pricingInputModel.js` | T | Rule 10: `timedPropertiesOf` hands each included property's own timed article, nights, tariff rules and default times to the extras step |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js` | T | Rule 7: `forceCapacity` lifts the beds guard too |
| `server/src/domains/pricing/utils/pricing/steps/` | `server/src/domains/pricing/utils/pricing/steps/extras.js` | T | Rules 10-11: `perPropertyTimedLine` bills each property's own early / late article and builds the single merged line (sum + `perProperty`), one per type; replay never reads the sum as a property's price |
| `server/src/domains/devis/utils/` | `server/src/domains/devis/utils/devisPdf.js`, `server/src/domains/devis/utils/devisPdfLabels.js` | T | Rule 5ter: the per-property surcharge rows, French and English; rule 11: the early / late row lists each property's amount when the quote line carries `perProperty` (no « N h suppl. » suffix) |
| `server/src/tests/` | `server/src/tests/save-refusal-force-beds.unit.test.js` | C | Rule 7 server side |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | Rule 6: bed limits skipped on a composed fiche; rules 7-9: bed refusal becomes a confirm; rule 9 via `leaveActionRef` / `refuseSave` / `handleSaveAndLeave` (a failed « Enregistrer et quitter » keeps the operator on the fiche without re-asking); rule 7: « Accepté » refused BEDS_OVER_CAPACITY offers « Forcer » and converts again with `forceCapacity` |
| `client/src/pages/` | `client/src/pages/DevisPage.jsx` | T | Rule 7: the same confirm and retry on « Confirmer en réservation » |
| root | `client/src/services/devisApi.js` | T | Rule 7: `convertDevisToReservation(id, { forceCapacity })` posts `{ forceCapacity: true }` |
| `client/src/components/` | `client/src/components/PricingSummary.jsx` / `client/src/components/reservation/CompositionLines.jsx` | T | Rule 11: per-property detail of the timed line; rules 5bis/5quater: the per-property « Surcoût voyageurs » row (uses `ExtraGuestRow`, its « Offrir » toggle) |
| `client/src/components/` | `client/src/components/ExtraGuestRow.jsx` | C | Rules 5bis/5quater: one extra-guest supplement row (label, caption, chip, « Offrir » toggle, struck amount) |

### 4.3 API contract

| Method | Endpoint | Change |
|---|---|---|
| POST/PUT | `/api/reservations`, `/api/devis` | `forceCapacity: true` also lifts the beds guard (rule 7) |
| POST | `/api/pricing/calculate` | On a composed stay, the timed lines carry `perProperty: [{ propertyId, propertyName, amount }]` (rule 11) |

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
