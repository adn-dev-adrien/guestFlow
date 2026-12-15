# A composed stay through its life as a reservation: e-mails, caution and the guest app

| Field | Value |
|---|---|
| **Status** | Implemented (2026-12-09) |
| **Branch** | `fix/privatization-stay-lifecycle` |
| **Created** | 2026-12-09 |
| **Author** | Adrien |
| **Related PR** | [#1269](https://github.com/adn-dev-adrien/guestFlow/pull/1269) |

Follows [composed-stay-solo-parity](composed-stay-solo-parity.md); amends nothing of [domain-privatization](domain-privatization.md)
or [multi-property-stays](multi-property-stays.md) except where a rule below says so.

## 1. Context

Adrien, 2026-12-09: « corrige tous les problèmes qu'il pourrait y avoir si le devis de privatisation se transforme en résa,
avec tous les mails et aussi l'application séjour ». An audit (a privatization devis converted on a copy, every sequence
template sent to a mail outbox, the guest app code read end to end) found:

- **Guest app**: the stay already resolves to the lead property (`reservations.propertyId`, the largest one) for the house,
  wifi, booklet, heating, gate and catalogue. What breaks is the order path: a breakfast order is merged into the *first*
  breakfast line of the stay, which may belong to another property, and capped at that line's persons
  (`ORDER_PERSONS_EXCEEDED` for a whole party); lines the app sells carry neither `propertyId` nor `stayWide`, so a
  stay-wide article is sold at the lead's price outside the shared rules; the « N offerts avec votre séjour » labels read the
  free units under a key a composed stay never writes (`grantedFreeUnitsByOption["<optionId>"]` instead of
  `"<propertyId>:<optionId>"` / `"stay:<optionId>"`).
- **Caution**: the e-mails announce the lead property's caution (Granja's 500 € instead of the stay's 900 €), and marking
  the caution received (home « Reçue », arrival SAS commit) freezes the lead's amount; the fiche already uses the sum.
- **E-mails**: « Option(s) réservée(s) » lists « Ménage, Ménage » (one per property) and « Forfait privatisation » (the price
  of the privatization, French in an English mail); a multi stay is named « au La Granja et Estiva ».

## 2. Goal

A converted privatization or multi stay is lived like a reservation of its lead property in the guest app, named as the
stay everywhere, with its own caution and a clean option list in every e-mail.

## 3. Functional rules

### Guest app — the lead property's app, the stay's name

1. A composed stay's guest app is **the lead property's**: house facts, wifi, booklet, heating / home automation, gate,
   catalogue, prices and service hours are the lead's (today's behaviour, kept and now tested).
2. **Its name is the stay's** (Adrien, 2026-12-09: « le domaine » partout): wherever the app or a staff notification names
   the place (app header / lodging name, order notifications and labels, the arrival-time notification), a composed stay
   reads the composer's display name — « Le domaine » for a privatization (capitalised where it opens a line or a title),
   « La Granja et Estiva » for a multi stay. One-property stays are unchanged.
3. **Breakfast ordered in the app** is the party's (Adrien: « une seule ligne Granja »): the order merges
   into the stay-wide breakfast line when the stay has one, else into the lead property's line, else creates a line on the
   lead property; its persons are capped at the party (adults + children + teens), never at one line's persons; the mornings
   the shop shows are read from every breakfast line of the stay. **A morning is billed for the people the stay serves it to,
   whatever lines it sits on** (amended 2026-12-09, loop Dec r1; fourth pass): the persons a line serves are what the engine
   bills it for — its own `cardPersons`, else (a line scoped to a property) the people placed there, else (an unscoped or
   stay-wide line, on a privatization as on a multi stay) the whole party; the people already served on a morning are the
   **sum over every breakfast line holding it**, and the order bills only what is missing (asked − served), never lowers a
   line and never adds the people of one line a second time. A re-order of a morning (same count, fewer, a new hour) therefore
   bills nothing more and only changes the hour on every line holding it. Two shapes: **(a)** the line the order joins holds
   no morning outside the order, none prepared, and no ordered morning sits on another line → it is the party's line: it is
   raised to the persons asked when it serves fewer, and takes the new mornings — **only when the order asks at least the persons the line serves** (amended 2026-12-09, loop Dec r2 privatization-7: an order for 4 on a line serving 6 never bills its new mornings for 6, they take shape (b)); **(b)** otherwise the line is left exactly
   as it is (a lower one would be refused at arrival, and a raised one would re-bill its other mornings), and the missing people go to scoped lines
   (stay-wide or lead) of their own — a morning already served for 6 and asked for 10 on a new line of 4, a morning held
   nowhere on a line of 10 — joining the scoped line that serves exactly that count and holds none of those mornings
   instead of adding a line per order. E.g. a line yesterday + tomorrow for 6, an order tomorrow for 10: 6 × 9 × 2 + 4 × 9;
   ordering tomorrow again (10 at another hour, or 8) bills nothing more. A line that follows the party (no count, no
   property) on a privatization already serves all 10: an order for 10 adds nothing.
4. **Every line the app sells on a composed stay is scoped**: `stayWide = 1` when the article is stay-wide
   (composed-stay-shared-options rule 3), else `propertyId` = the lead property — so the engine prices it like the fiche does
   (stay-wide: highest price and pooled free units; otherwise the lead's own price and free units). A property-scoped line is
   **bounded by the whole party**, not by the property's capacity (the engine's ceiling for such a line is the party; the persons
   it follows by default stay the ones placed there): « 10 sheets » bill 10 on a party of 10 whatever the lead's 8 places. The
   shop and the quote show a stay-wide article at that same stay-wide price (`arrivalTimeChange.stayWidePrices`), so the price
   shown, quoted and billed agree; the lines an arrival-time change adds (`withRequests`) are scoped the same way.
5. **Free units shown by the app** read the composed snapshot keys: the lead's `"<leadId>:<optionId>"` and the stay's
   `"stay:<optionId>"`; only the lead's and the stay-wide lines count as consumed. A privatization grants no catalogue free
   unit (domain-privatization rule 6) and the app never shows one.

### Caution

6. **Every e-mail announces the stay's caution**: on a composed stay, the caution not yet received is the sum the composer
   gives (`stayComposers.cautionDefaultOf`, multi-property-stays rule 19), not the lead property's default.
7. **Marking the caution received** (home « Reçue », arrival SAS commit) stores that same sum on a composed stay.

### E-mail option lists

8. « Option(s) réservée(s) » and the other option lists of an e-mail name **each article once**, whatever the number of
   properties holding it (« Ménage », not « Ménage, Ménage »). The complement detail keeps its per-line amounts.
9. The privatization fee (`autoOptionType = 'privatization_fee'`) is **never listed** as an option in an e-mail: it is the
   price of the stay; it stays in the amounts and in the devis PDF.

### Naming

10. A multi stay's `propertyWithArticle` is « à » followed by its names as they are: « à La Granja et Estiva », never
    « au La Granja et Estiva ». A privatization keeps « au domaine » / « the estate ».

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailContextBuilder.js` | T | Rule 6: the caution not yet received is `cautionOfStay` on a composed stay; rules 8-9: the option lists skip the fee (`isListedInEmail`); rule 10: the article comes from the composer's `nameArticle` |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/stayContentContext.js` | T | Rules 8-9: `bookedTitles` (« Option(s) réservée(s) » of the sequence templates, the path the captured mail took) de-duplicated by title, the fee left out |
| `server/src/domains/catalogue/utils/` | `server/src/domains/catalogue/utils/optionVisibility.js` | T | `isListedInEmail`: client-visible and not the privatization fee |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/stayComposers.js` | T | `cautionOfStay(reservationId)` (the e-mail context holds no database); comment fix: the event clock is the LATEST default check-in |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/arrivalTimeChange.js` | T | `composedStayName(id, lang)` → `{ name, to }` (rule 2); `stayName` now capitalised (« Le domaine »); `stayWidePrices(id)` → `{ optionId: price }` of the engine's stay-wide catalogue (rule 4); `withRequests` scoped (rule 4) |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/stayOrderLines.js`, `server/src/domains/reservations/utils/extraSale.js` | T | Rules 3-4: `composedScope`, scoped lines (`stayWide` / lead `propertyId`), the breakfast line of a composed stay (stay-wide, else lead, else new), its persons cap at the party, its billed persons raised to the order, its mornings held by one line |
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/pricing/steps/extras.js` | T | Rules 3-4: a property-scoped line's person ceiling is the whole party (`stayOf`) |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | Rule 7: `settleCaution` and `commitArrivalSas` freeze `cautionDefaultOf` (the composed sum) before the lead's default |
| plugin domain-privatization | `server/src/plugins/domain-privatization/pricing.js` (`displayFor`) | T | Rule 10: the display carries `nameArticle` (« au » for the estate, « à » for a multi stay) |
| plugin guest-app | `server/src/plugins/guest-app/stayNaming.js` | C | `composedNameOf`, `stayLodgingName`: the stay's name where the lodging's would be printed |
| plugin guest-app | `server/src/plugins/guest-app/controllers/sessionController.js`, `server/src/plugins/guest-app/controllers/ordersController.js`, `server/src/plugins/guest-app/controllers/ordersAdminController.js`, `server/src/plugins/guest-app/orderLabels.js` | T | Rule 2: header, `/me`, `/lodging`, staff notification and list, delivery promise (« Livrée au domaine ») |
| plugin guest-app | `server/src/plugins/guest-app/sellable.js`, `server/src/plugins/guest-app/controllers/shopController.js`, `server/src/plugins/guest-app/models/stayLinesModel.js` | T | Rules 3, 4, 5: the shop and the quote read the stay-wide price; mornings from every breakfast line; free units read `<leadId>:<optionId>` / `stay:<optionId>`, only the lead's and the stay-wide lines are spent |
| plugin guest-app, domain-privatization | `server/src/plugins/guest-app/manifest.json`, `server/src/plugins/domain-privatization/manifest.json` | T | Versions 1.22.1 (SDK ^2.67.0) and 1.6.1 (French operator changelog); `server/src/plugins/sdk/version.js` 2.67.0, `server/src/plugins/sdk/coreModules.json` lists `composedStayName` and `stayWidePrices` |

## 5. Data model

None.

## 6. UI / UX

Guest app of a privatization: the header reads « Le domaine »; everything else is the Granja's. Breakfast sheet unchanged
for the guest, it simply accepts the whole party. Mobile only (the guest app).

## 7. Test plan

Server (`plugins/domain-privatization/tests/`, 5 new files, 32 tests, plus the shared non-test fixture `composedStayGuestFixture.js`):

- [x] `composed-stay-guest-app-orders.unit.test.js` (14) — rules 1, 3, 4, 5: a breakfast for the party merges into the lead's line (not the first one) and is not refused, and is billed for the party (10 persons, 90 EUR, not the lead's 8 places / 72 EUR) as a new line or on a line following the party (the earlier morning stays at the lead's 6, the order's own line serves the party); a morning other lines already serve between them (4 + 6) is billed once and left untouched, a morning another property's line serves for 4 is completed for the 6 missing on the lead's line; a per-person article sold for 10 bills 50 EUR; the shop, the quote and the order show 80 for a stay-wide article (lead 30); the arrival-time change's lines are scoped; the stay-wide line takes it when the stay has one and the shop reads the mornings of both; a stay with no breakfast gets one on the lead; lines the app sells are scoped (lead price / stay-wide highest price); free units read the composed keys and none on a privatization; a one-property stay unchanged (unscoped lines, line persons kept).
- [x] `composed-stay-guest-app-name.unit.test.js` (5) — rule 2: `composedStayName` FR/EN, `/me` and `/lodging` « Le domaine » with the lead's house, multi « La Granja and L'Estiva » in English, the staff push opens with the stay's name, the promise « Livrée au domaine » / « Delivered to the estate »; one-property stay unchanged.
- [x] `composed-stay-email-caution-options.unit.test.js` (7) — rules 6, 8, 9, 10: caution sum (and frozen amount once received), each article once and no fee in FR and EN (the sequence templates' label and the list variables), a fee-only stay lists nothing, multi « à … », privatization « au domaine » / « the estate ».
- [x] `composed-stay-breakfast-keeps-persons.unit.test.js` (10) — rule 3: a null line on a privatization serves the whole party (an order for 10 adds nothing), re-ordering a morning that got an extra-people line (same count at a new hour, fewer people) bills nothing more and lowers nothing, in privatization and multi; two app orders (6 then 10) bill 54 + 90 = 144, a line holding two mornings for 6 plus one ordered for 10 bills 198, an order on the line's own mornings still raises it, a line held with yesterday + tomorrow for 6 and an order tomorrow for 10 bills 6×9×2 + 4×9 (nothing lowered), whole-party orders join the line serving that count.
- [x] `composed-stay-caution-receipt.unit.test.js` (3) — rule 7: home « Reçue » and SAS commit store the sum; one-property stay the property's own.

Manual (to run on a copy before release): the guest app of a converted privatization (header, shop, breakfast for 16), every sequence e-mail to the outbox.

## 8. Out of scope

- A per-property breakfast split (Adrien chose one line).
- The house facts of non-lead properties in the app (wifi, devices): the app is the lead's.
- The J-7 subject wording (template text, editable by Adrien).

## 9. Open questions

None. Resolved 2026-12-09 (Adrien): breakfast on one lead / stay-wide line; « le domaine » as the name everywhere in the
app and notifications; the fee out of e-mail option lists; each article once.
