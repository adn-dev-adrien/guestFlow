# Multi-property stays — privatization in the fiche, several properties on one fiche, departure from the minimum stay

| Field | Value |
|---|---|
| **Status** | Implemented — amendment of rules 16 and 32 (baby beds typed per property, 2026-11-30): Approved |
| **Branch** | `feature/multi-property-stays` |
| **Created** | 2026-11-29 |
| **Author** | Adrien |
| **Related PR** | [#1151](https://github.com/adn-dev-adrien/guestFlow/pull/1151) |
| **Mock-up** | [`docs/specs/2026-11-29-multi-property-stays.html`](../../docs/specs/2026-11-29-multi-property-stays.html) · baby beds per property: [`docs/specs/2026-11-30-composed-stay-baby-beds.html`](../../docs/specs/2026-11-30-composed-stay-baby-beds.html) |
| **Amends** | [`domain-privatization.md`](domain-privatization.md) (entry, page layout, price, options, cleaning, caution) |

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

Rules are numbered here and keep their numbers. When this spec is implemented, `domain-privatization.md` is amended: its rules 2, 13 and 16 and its §6 point here.

### Entry and layout

1. **One entry: the « Logement » field** (`StaySection`), on a devis and on a reservation. Its list reads: the properties (largest first, as today), a separator, then « Plusieurs logements » and « Privatisation du domaine » when the `domain-privatization` plugin is live. Picking one of these two makes the fiche composed. Picking a property back makes it a one-property fiche again, after the usual confirmation of a property change.
   - The question « Changer de logement » (the options of the previous choice are replaced) is asked only on a stored fiche or devis that holds options. A new fiche holds only the defaults its first choice put in, since « Logement » is its first field: they are swapped without a question (2026-11-29, visual check).
   - The « Nouvelle privatisation » action of the devis list (`devis.actions` slot, `NewPrivatizationButton`) is removed.
   - The URL `?composition=domain-privatization` still opens a privatization, so existing links keep working.
2. **The composition sits at the top.** On a composed fiche the card comes right after « Séjour » (property and dates), before « Client ». It takes the place of « Voyageurs » (`GuestsBedsSection`). It holds:
   - the party in three bands (Adultes, Enfants 2–17 ans, Bébés < 2 ans), unchanged;
   - the ready suggestion when beds are missing (privatization rule 26, and its multi form in rule 9 below);
   - one tile per property, then the extra-bed tiles (privatization only);

   It is rendered through a new client slot `reservation.compositionCard`. The `reservation.cards` slot (bottom of the page) is no longer used by the plugin.
3. **Tiles show no drawn beds.** _(amended 2026-12-07 by [composed-stay-party-per-property](composed-stay-party-per-property.md): the inventory line reads « Couchages possibles : 4 doubles · 5 simples · 2 lits bébé » and an included tile carries the three counters (party-per-property rules 1, 2).)_ `BedStrip` is deleted. A tile reads the name, « 8 / 10 personnes · 1 / 2 bébé », the property's inventory « 4 doubles · 5 simples · 2 lits bébé », and its switch or checkbox. « Ajuster » is gone (composed-stay-shared-options rule 22).
4. **What a composed fiche hides:** _(amended 2026-11-30 by [composed-stay-shared-options](composed-stay-shared-options.md) rule 12: the linen card's single/double bed inputs are no longer hidden — they move into each property's « Linge de lit » line, typed per property.)_
   - « Voyageurs » (as today);
   - the single/double bed inputs of the linen card (`OptionRow`'s bed configuration), for each property group;
   - the « Plateforme » card. A composed fiche is a direct stay, and its channel is the own-channel default. _(Amended 2026-12-09, loop Dec r2 round 2, privatization-c2: the SERVER refuses what the client no longer offers — any composed save, reservation or devis, create or update, whose channel is not `direct` (a counts-as-direct platform included) answers 400 `COMPOSED_STAY_DIRECT_ONLY` « Un séjour de plusieurs logements se réserve en direct. », and so does the conversion of a composed devis stored on a platform before this rule; `composed-stay-direct-only`. Amended 2026-12-10, round 3, privatization-d1: that refusal lives in the devis conversion itself (`devisModel` convert, beside the dates guard), never in the plugin's `refuse` read by the payment-link readers: a channel is never read as « dates taken » (`datesTakenRefusal` and `payRefusal` answer null); `composed-stay-legacy-channel`. Amended 2026-12-10, round 3 second pass: the refusal answers the MANUAL conversion only — the paid-link path (`allowConflict`, devis-accept-to-reservation rules 9-10) converts such a devis, the money being in, and never ends `convert-failed`; and « Rétablir » of such a copy is no longer refused for its channel (`storedConflictOf` judges dates and holds only). **Amended 2026-12-27 by [grouped-platform-listings](../platforms/grouped-platform-listings.md) rule 14: a composed RESERVATION may carry a platform channel (any channel, counts-as-direct included; the booking of a grouped listing is one) — the « Plateforme » card is shown again (rule 23 of that spec); only a composed DEVIS stays direct, and `COMPOSED_STAY_DIRECT_ONLY` answers a devis alone. The devis conversion keeps its own guard. A party changed with no `stayComposition` is placed afresh on the stored properties unless placed by hand (rule 21); teens count as children (rule 22).**)_
5. **The banner at the top.** The sleeping strip under the page bar (privatization rule 24) serves both modes, stays visible at every width and carries two things.
   - **Its sentence.** In multi it reads « 9 personnes, toutes couchées · 2 logements choisis »; the privatization sentence is unchanged.
   - **A bed recap** (Adrien, 2026-11-29): « Lits des logements occupés : 5 doubles · 8 simples · 3 lits bébé ». It is the **full inventory** of the occupied properties (privatization) or the chosen ones (multi): the sum of each property's `doubleBeds`, `singleBeds` and `maxBabies`, whether the beds are used or not. Extra beds add a separate « 2 couchages d'appoint » (the sum of their `beds`).
   - The server answers the recap in the composition preview (`bedInventory: { doubleBeds, singleBeds, babyBeds, extraBeds }`). The client never adds it up.
   - Layout: on xs the recap is a second line under the sentence; from md it sits on the same line. Each count is a muted `StatusBadge`, and the extra beds use the honey one.

### Several properties (« Plusieurs logements »)

6. A multi fiche is **several ordinary rentals gathered on one fiche**: one client, one devis/PDF, one payment schedule, one arrival and one departure. Each chosen property behaves as if it had its own fiche, for its price, its options, its offered or included lines, its cleaning, its caution and its tourist tax.
7. **Choice of properties.** Every property is a tile with an « Inclure » checkbox.
   - A property taken over the dates is greyed and its checkbox disabled. The tile says why: « Pris par Martin du 14 au 17 mai ».
   - The server judges availability as for a one-property stay (`validateAvailability`: overlap, cleaning window, closures), and answers it in the composition preview.
   - Without dates, every property can be ticked.
   - At least one property must be chosen: « Choisir au moins un logement ».
8. **Placement** follows privatization rule 5 inside the chosen properties: largest first, adults and children up to the property's places (its typed beds, else `maxGuests`), babies up to its typed cots (else `maxBabies`), « Répartir automatiquement » to put the beds back to the suggestion (composed-stay-shared-options rules 21, 22).
   - Every person must sleep somewhere (privatization rule 7).
   - **Every chosen property must host at least one person.** Otherwise the property is refused on its tile and in the strip: « Aventura Lodge : personne n'y dort ». A rental with nobody in it is a property to untick, not a price to pay.
9. **No extra beds in multi.** When people are unplaced, the suggestion offers « Ajouter <logement> » for the largest free property, and nothing else.
10. **Price per property** = the normal engine price of that property for the people placed there: seasons, degressivity, night rules and the property's extra-guest surcharge (`basePriceIncludedGuests` / `extraGuestPrice`). This is the price its own one-property fiche would show, before options.
11. **Blocking.** Only the chosen properties are blocked: the iCal export, the website, GVR and the fiche conflicts all follow, through the stay holds of privatization rule 9, restricted to the chosen set. The other properties and every resource stay on sale. A multi **devis** blocks nothing. Its conversion is refused when a chosen property is taken (409 `PRIVATIZATION_CONFLICTS`, the same body). Resource bookings never refuse a multi conversion.
12. **Minimum stay in multi** (Q5): a multi fiche refuses a stay under the strictest chosen property's minimum, with « Forcer », as a one-property fiche does, and the message names that property.

### Privatization price

13. **« Forfait privatisation » is a mandatory option** (Adrien, 2026-11-29).
    - **Installing the plugin creates the option** in the catalogue: title « Forfait privatisation » (EN « Privatization fee » through the CSV catalogue), price type per night, price 0, tagged `autoOptionType = 'privatization_fee'`.
      - **It is created once.** The install creates it; so does the first boot or activation after an upgrade from a database that never had it. That creation is recorded (the plugin's internal setting `feeOptionRecordedAt`), so an option the operator deleted, or whose tag they removed, is **never recreated** at a later boot or activation. An archived option is found by its tag and left archived.
      - The creation is idempotent: the option is found by its tag, never duplicated by a reinstall, and left untouched by an uninstall (it may sit on stored fiches).
      - It is linked to no property: it is a stay-level article.
    - **Its price is set on the Options page**, like any article. It is not editable on the fiche: no price field, no « Offrir », no quantity. Réglages → Privatisation gains no field.
    - **Every new privatization carries it, pre-added:** the line sits in the « Séjour » group, with its switch locked on and the badge « Obligatoire ». Amount = nights × the option's price.
      - The save re-adds it when a body leaves it out, **on a privatization not stored yet or whose stored lines already hold it.** A stored privatization without it (booked before the option existed, or whose line was removed) **never gets it**, even on a re-save: the client re-sends the composition on every load, which is no reason to add a charge to a fiche already sold.
      - **The line is the server's, whatever the body says:** never offered (the body's `offered` and the page-wide offered set are ignored), one unit of the option (a body's `quantity`, `cardNights`, `cardPersons` are ignored: a per-night option counts the nights), and it names no property.
      - A multi fiche or a one-property fiche never carries it, and the line cannot be added there by hand (not in their lists).
    - **It is an option, not accommodation.**
      - It follows the option rules: price lock (devis-extras-parity-and-price-lock), « Remise % » only when aimed at everything, no tourist tax, outside the base of a percentage tourist tax.
      - A negotiated accommodation price does not replace it.
      - It prints with the options in the PDF and the invoice.
    - **The option is archived or its tag removed:** a new privatization has no forfait line, and the fiche shows nothing else. Stored lines keep their sold price.
    - If the plugin is installed on a database that already has an option titled « Forfait privatisation » without the tag, a second option is created; the operator merges them by hand (accepted).
    - The per-season choice (Q4) is moot: one price, the option's.
14. The sum of the properties is unchanged (privatization rule 13: each property at its `maxGuests`).

### Options, cleaning and charges per property (both modes)

**Option state is keyed by (property, option), never by option alone.** One article (« Ménage ») can be linked to two properties with their own prices, defaults and free units: on a composed fiche that is two lines, each with its own « offered », its own free units, its own stored snapshot, its own cot. The server owns this (it reads each line against its property's catalogue); the client only sends each line's property.

15. **Options are sold per property.** On a composed fiche, « Options et ressources » shows one group per property included: chosen properties in multi, occupied properties in a privatization, never the blocked-only ones (Q2: nobody sleeps there; switch the property to « Occupé » to sell it something). A last group, « Séjour », holds the resources and the custom options. _(Amended 2026-11-30 by [composed-stay-shared-options](composed-stay-shared-options.md) rule 9: the groups are sibling cards, one per property, then « Options du séjour » which also holds the articles bought for the whole stay.)_
    - A group lists **that property's catalogue only**: its `property_options` links and its `property_option_prices` overrides.
    - Each selected line is stored with its `propertyId`.
    - An option is never applied to a property that does not offer it.
16. **Quantities per property.** A per-person article counts the people placed in that property, and a per-person-per-night article counts them times the nights. A baby-bed line counts the **cots of that property** (rule 32: typed on its tile, one per baby placed there until then), at that property's price **and from that property's own cot option**: a property with no cot option bills none, whatever the other does, and a stored cot line keeps the unit price it was sold at (the price lock of the plain path). Extra beds (privatization) are counted in their property's group.
17. **Defaults:**
    - **Multi:** each property's `property_option_defaults` apply to its own group, exactly as on its own fiche. An option offered there (« Comprise ») is offered in that group only.
    - **Privatization:** an occupied property's « Comprise » defaults (`property_option_defaults.offered`) stay offered and pre-selected, exactly as in multi: what its rate includes is included whatever the mode (Adrien, 2026-12-07 — L'Estiva's cleaning showed billed). Nothing else is pre-selected, except the cleaning of each occupied property, billed unless « Comprise » (mandatory since [composed-stay-shared-options](composed-stay-shared-options.md) rule 20). _(Amended 2026-12-07; before: nothing offered in a privatization.)_
    - **« Offered » is per line (property, option).** On a composed stay the server reads a line's own `offered` when it carries one (new or stored), else that property's default (`property_option_defaults.offered`), and never the body's page-wide `offeredOptionIds`: an article offered at La Granja is paid at Aventura. The engine-derived cot line follows its property's default. « Offrir » of the summary and the group defaults act on one line; a privatization offers only its properties' « Comprise » defaults. A one-property fiche keeps reading `offeredOptionIds`, exactly as before. **The stay's early check-in / late check-out is no line of the fiche** (the engine derives one stay-wide line, `stayWide`, the sum of the properties' own): it is offered through the page-wide `offeredOptionIds`, like on a one-property fiche, and a stored offered line rehydrates into that set. _(Amended 2026-12-09, bug: « Offrir » on the late check-out of a privatization devis did nothing — the click flagged a copy of the line the form keeps and the next quote read it back as billed.)_
    - **The welcome pack (`freeUnits`) is per property:** in multi each property's line gets that property's own free units (its `property_option_prices.freeUnits`), spent from a ledger of its own (the snapshot keys are `<propertyId>:<optionId>`); in a privatization no free unit is granted at all. The client pre-adds each multi property's pack (one request per property, for the people placed there) and none in a privatization.
18. **Cleaning = the sum of the properties' cleanings.** Each included property contributes its own « Ménage » line (its own price). The summary shows one « Ménage » line whose detail reads « La Granja 90,00 € + Aventura Lodge 60,00 € ». The PDF and the invoice keep one line per property. **The merge is the server's:** the quote carries `composedCleaning: { total, lines: [{ optionId, propertyId, propertyName, totalPrice }] }` (two cleanings or more, cleaning judged by `isCleaningOption`, the same test as everywhere); the client renders it and sums nothing.
19. **Caution** = the sum of the `defaultCautionAmount` of the chosen (multi) or occupied (privatization) properties, editable on the fiche as today (Q3). _(Amended 2026-12-09 by composed-stay-guest-lifecycle rules 6, 7: the e-mails announce this sum and marking the caution received — home « Reçue », arrival SAS — stores it.)_
20. **Tourist tax** stays per occupied or chosen property, on the people placed there (privatization rules 18 and 19). Multi uses the same per-property rows and the same report split.
21. **Early arrival and late departure** (Q6): billed once, from the lead property's night, as privatization rule 8bis already does. _(Amended 2026-11-30 by [composed-stay-shared-options](composed-stay-shared-options.md) rules 3-4: the common line is matched by type across the properties and priced at the highest of them.)_ The fiche's default clock in multi is the chosen properties' own (earliest check-in, latest check-out of the chosen rows), at the save as in the composer. _(Amended 2026-12-08 by [composed-stay-solo-parity](composed-stay-solo-parity.md) rule 10-12: every chosen property bills its own early arrival / late departure from its own night and the line is the sum, with the detail per property; the default clock becomes the LATEST check-in and the EARLIEST check-out of the chosen rows, so the default times bill nothing)_
22. **The lead property** (filing, guest app, arrival facts in the mails) is the largest included one in both modes. The client follows the server's lead as soon as the composition preview answers. It never shows the defaults or the caution of `props[0]`.
23. **Naming:** a privatization is « le domaine » / « Domaine entier » (unchanged). A multi fiche is named by its properties, « La Granja et Aventura Lodge » (« La Granja, Estiva et Aventura Lodge »). This applies to the lists, the PDF title (« Plusieurs logements ») and the mails (Q7). The address, access and wifi in the mails stay the lead property's. _(Amended 2026-12-09 by composed-stay-guest-lifecycle rule 10: a multi stay reads « à La Granja et Estiva », never « au La Granja et Estiva ».)_

### Departure from the minimum stay (every fiche)

24. **When the arrival is set or changed**, the fiche sets the departure to arrival + the minimum nights of the arrival's season, **when the departure is empty or shorter than that minimum**. A longer stay already entered is kept.
    - The helper under the dates says why: « Départ posé à 3 nuits : minimum La Granja en haute saison. »
    - Changing the property, ticking a property in multi or switching to a privatization re-applies the rule when the stay has become too short.
25. **The minimum is the strictest of the stay's properties:** the fiche's property; in multi the chosen ones; in a privatization every property of the establishment. A property's minimum at an arrival date is `effectiveMinNightsForDate` of its pricing rules (`utils/pricing/nights.js`).
26. The minimum comes from the server: a new endpoint `GET /api/properties/min-nights?arrival=YYYY-MM-DD&propertyIds=1,2` answers `{ minNights, propertyId, propertyName, seasonLabel }`. The client never reads pricing rules.
27. Nothing else changes: the « Séjour trop court » check after the quote, and « Forcer » on save, stay as they are. A privatization still only informs (privatization rule 15).
34. **A new devis opens on today's arrival** (Adrien, 2026-12-07). « Nouveau devis » used to open without dates, and a privatization or a multi fiche shows no sleeping plan and no price until they are set. Its arrival is now today (the server's date, `useServerToday`), and rule 24 sets the departure once the fiche is loaded, then again when the operator picks « Privatisation du domaine » or « Plusieurs logements » (rule 24's re-application). Dates the entry point carries (the planning, `?startDate=`, a duplicated devis) are kept; a lone `?startDate=` gets its departure from rule 24 too. A new reservation still opens without dates.
35. **An arrival past the departure carries the stay along** (Adrien, 2026-12-07). Since rule 34 a new devis already has a departure, and the arrival field was bounded by it: moving a 1–3 September stay to October was refused. The arrival field has no upper bound any more. An arrival picked **on or after** the departure moves the departure to keep the number of nights the stay had (1–3 September → arrival 1 October → departure 3 October). An arrival still before the departure leaves it where it is. The number of nights is read **once, when the arrival field starts being edited** and kept until the field is left (a native date input fires a change per typed segment, so « 10 » then « 2027 » must not measure a stay already shortened or lengthened by the first segment; loop r1 reservations-calendar-sas-1, 2026-12-09); editing the departure ends it too. The departure the fiche had at that moment is kept as well: an arrival brought back **before** that departure leaves that departure, whatever intermediate value (Safari's segment-by-segment pick, arrow keys) carried it meanwhile (loop r2 reservations-calendar-sas-r2-1). Rule 24 then applies as usual: a carried stay shorter than the new arrival's minimum is lengthened. The planning strip (a click resets the stay to one night) is unchanged.

### Per-property option state (added after the review of 2026-11-29)

28. **An included service cannot be dropped, per property.** On a multi fiche the server puts back a line that is included in its property's rate (that property's default marked « offerte ») when a save drops it, exactly as on a one-property fiche (tourist-tax-included-services-deduction rules 4-5). It reads each line's own property (a line naming none is the lead's), so an article included at La Granja and paid at Aventura is restored at La Granja only. Nothing is added that the fiche did not already carry. A privatization restores its properties' « Comprise » lines the same way (2026-12-07, rule 17).
29. **One article, two properties, one save.** The line validation counts a line as (article, line, property): the same article on two properties is accepted, the same article twice on one property is still refused.
30. **Sold lines are kept per property.** A line a stored composed fiche sold on a property keeps its sold price when that property no longer offers the article (the sold-article fallback applies to each property's catalogue, not to the lead's alone); a new line of it is still refused.
31. **« Répartir automatiquement » fills every chosen property (multi).** _(amended 2026-12-07 by [composed-stay-party-per-property](composed-stay-party-per-property.md): the spread only applies while the server places; a hand split is left as typed (party-per-property rule 7).)_ The operator chose the properties, so the automatic placement leaves none of them empty when the party allows it: once the party is placed largest property first, an empty chosen property takes one person (an adult first, else a child) from the property holding the most, as long as that one keeps at least one. A property whose beds were typed neither gives nor takes (composed-stay-shared-options rule 21). A party smaller than the chosen set still leaves a property empty, and rule 8 refuses it. A privatization keeps the largest-first fill (2026-11-29, visual check: 7 adults on Gite + Aventura went all to Gite, then « personne n'y dort »).

32. **Baby beds are typed per property** _(amended 2026-12-07 by [composed-stay-party-per-property](composed-stay-party-per-property.md): the « Lits bébé » counter follows the babies the operator places by hand on the tile (party-per-property rule 10).)_ (Adrien, 2026-11-30). On a composed fiche the « Voyageurs » card and its « Lits bébé » counter are gone, and the cots used to follow the babies placed, one each, with no way to change it.
    - Each occupied (privatization) or chosen (multi) property that has cots (`maxBabies > 0`) shows a « Lits bébé » counter when people its cots could serve are placed there (Q8) — in that property's card, as the third counter of its « Linge de lit » line, or on its « Lit bébé » row when its catalogue has no linen option (composed-stay-shared-options rule 16; it sat on the tile before).
    - The counter starts at one cot per baby placed there. A number the operator types replaces it and drives everything downstream: the cot line of rule 16, the fiche's `reservations.babyBeds` (sum of the properties), the cot stock check, the laundry and the mails.
    - Bounds, the server's: `0 ≤ cots ≤ min(maxBabies, babies + children placed there)` — the one-property fiche's rule (babies + children) bounded by that property's cots. Above it the save is refused on the property (`properties.<id>.babyBeds`, shown at the tile's foot, « 2 au plus : 2 lits bébé dans ce logement. »); the stepper's own bound is ergonomic only.
    - *Amended 2026-12-07 (specs/options/baby-bed-count-independent.md): the bound is the cots free for the stay across the fiche's properties (`placement.cotBound`, `cotsFree`), not `min(maxBabies, babies + children placed there)`; the counter still needs a baby or a child placed there, and the summed total goes through the composed stock check. Limit text « N lits bébé libres ».*
    - When the party or the placement changes, a typed number is kept and lowered to the new bound when it exceeds it, with a note under the counter (Q9). « Répartir automatiquement » puts every property back to one cot per baby (Q10).
    - The helper says the price: « Un par bébé · 5,00 € / lit », « 5,00 € / lit · tapé à la main ».
    - Stored composed fiches carry no typed number (`babyBeds` NULL): they keep reading one cot per baby placed, so nothing they sold moves.
    - A one-property fiche is unchanged: its « Lits bébé » counter in « Voyageurs » already lets the operator type the number.

33. **Typing a bed number never moves the page** (Adrien, 2026-12-07, Safari). A number typed in a property's beds re-places the party (composed-stay-shared-options rule 21), and the live preview used to answer the draft in between — new beds, old placement — with a refusal of that instant only (« Gite : 4 personnes au plus (lits tapés) ») under the property's tile, above the counters: the page went down by its height, then back up ~350 ms later, and the « + » / « − » under the cursor moved with it. The preview now waits while a re-placement is scheduled or on its way: the last answer stays on screen (marked pending), and the preview is asked once, for the placed draft. A refusal the placed draft still deserves is shown, and stays.
    - Content the placed draft rightly adds above the counters (since the per-property party counters of 2026-12-07: lowering a property's beds can open another property, whose tile then shows its « Adultes / Enfants / Bébés » counters, and « Plus de place ici » under the first one) must not move the counter either. Chrome compensates with CSS scroll anchoring, Safari does not: after a commit, the composed fiche's steppers (« Groupe », a tile's counters, a property's « Lits doubles / Lits simples / Lits bébé ») keep their place on screen — the page scrolls by the distance the field moved, until the layout has been quiet for 1.5 s (6 s at most). The operator's own scroll, or a press anywhere, ends it at once. Generic: `QuantityField`'s `keepInPlace` prop, through the `useKeepInPlace` hook. Measured in WebKit at 390 and 1280 px: the « − » stays within 1 px while the second property opens above it (it used to move 176 px at 390 px).

36. **The preview never takes a property from the stay it previews** (loop December 2026 r1, privatization-b1, 2026-12-09). The card's preview request (`POST /api/privatizations/quote`) carries the `bookingId` of the stored fiche or devis, so the server excludes that stay's own properties and baby beds from « pris par »: a saved multi stay never reads « pris par <son client> » and an unticked property can be ticked again. A new stay sends `null`. (rule 7 unchanged; `CompositionCard.preview-booking-id.test.jsx`)
37. **One caution rule for every occupied property** (Adrien, 2026-12-09, privatization-b3). As soon as ONE occupied property of a composed stay still has its caution « à compléter » (`pendingFacts` « caution »), the stay's caution is unsaid: `cautionOf` answers 0 — the lead property or any other — and the e-mails announce no caution, instead of the sum of the others. None pending: the sum of rule 19. (`composed-stay-caution-pending.unit.test.js`) _(Amended 2026-12-09, loop Dec r2 round 2, privatization-c4: that « unsaid » is what the E-MAILS announce, and only that. The fiche, the arrival SAS and « Caution reçue » read and freeze the sum of rule 19 whatever a property's pending facts say — exactly what a one-property stay does with its property's amount while its caution is « à compléter »: a pending caution never freezes 0. `cautionOf(db, id, { announced })` is the sum, `announced: true` the e-mail reading; `composed-stay-caution-receipt-pending.unit.test.js`.)_

38. **A quote or a fiche being created shows each property's options card on one line** (Adrien, 2026-12-26, loop dec3 hourly-gift-9: 11 400 px on a phone for four properties). The card reads « <Property> », « 13 personnes [· logement principal] · <options taken> » and « Modifier » (« Replier » once open); only the lead property's card is open at once. A card with no option of its own, or whose catalogue is still loading, is never folded. A stored reservation keeps the fold of reservation-fiche-declutter rule 8 (no « Modifier »). The one-line summary names what is taken and gives no total: the sum is the summary's. Test: `ExtrasSection.property-card-one-line.test.jsx`.

### Edge cases

- **Stored privatizations (before this change):** their options are stored on the fiche without a `propertyId`. They are read as belonging to the lead property, keep their sold prices and are never re-priced. They have no forfait line: the option is **never added to a stored privatization that lacks it**, whether the composition is re-sent on load or the fiche is re-saved (rule 13). It is pre-added only to a privatization not stored yet, or to one whose stored lines already hold it.
- **Switching between multi and privatization keeps the party and the dates.** Options are reset to the new mode's defaults, after the property-change confirmation.
- **A property ticked in multi that becomes taken** before the save is refused on its tile (409 at save, named property).
- **A multi fiche reduced to one property** stays a multi fiche of one property. The operator picks the property in « Logement » to make it an ordinary fiche.
- **Plugin off:** privatization rule 1 applies to multi fiches too. Its blocker counts upcoming multi reservations as well, with the message « N séjours multi-logements ou privatisations à venir ».

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/migrations.js` | T | `privatizations.mode TEXT NOT NULL DEFAULT 'privatization'` (`'multi'`); `privatization_properties.included` is implied by the row (multi stores chosen rows only) |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/index.js`, `server/src/plugins/domain-privatization/feeOption.js` | T / C | Install hook: create the « Forfait privatisation » option, tagged `privatization_fee`, idempotent (rule 13) |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/pricing.js` | T | Mode-aware composer: multi prices each chosen property for its placed people; privatization keeps `maxGuests`; per-property option lines (rules 15–18) priced from each property's catalogue |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/placement.js`, `server/src/plugins/domain-privatization/placementView.js` | T | Multi placement inside the chosen set, the « personne n'y dort » refusal, the multi suggestion (no extra bed), tiles with each property's bed inventory, the strip's `bedInventory` (rule 5) |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/placement.js` | T | Rule 32: `cotsQualify` / `cotBound` / `cotsOf` (typed number, else one per baby placed), the `properties.<id>.babyBeds` refusal in `check`, `reconcileCots` (keep, lower with a note, drop, reset) |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/placementView.js` | T | Rule 32: the counter's `cots` `{ value, max, typed, price, helper }` (`cotsOf`, exported) — its bound and texts are the server's; it rides each option group's `beds` (composed-stay-shared-options rule 16), no longer the tile |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/privatizationController.js` | T | `POST /placement` takes each row's `babyBeds` and `resetBabyBeds`, answers the reconciled `babyBeds` and `babyBedsNote` per placed row (rule 32) |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/privatizationModel.js`, `server/src/plugins/domain-privatization/migrations.js` (`baby_beds_v1`) | T | `privatization_properties.babyBeds INTEGER NULL`: written by `replace`, copied by `carry` (conversion), read by `stored` |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/pricing.js`, `server/src/plugins/domain-privatization/save.js` | T | Rule 32: rows carry the typed cots and the property's cot price; `optionProperties[].babyBeds` drives the cot line; `reservations.babyBeds` is the sum; the fiche block returns `babyBeds` only when typed |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/holds.js`, `server/src/plugins/domain-privatization/conversion.js` | T | Multi holds = chosen properties only, no resource holds; conversion judges the chosen set only |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/save.js` | T | Normalizes mode, the mandatory forfait line (re-added when missing, refused on a multi/one-property fiche), per-property option lines, caution sum (rule 19), lead (rule 22) |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/display.js` | T | Multi naming (rule 23), « Plusieurs logements » PDF title, EN words |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/availabilityPreview.js` | C | Per-property availability over the dates for the tiles (rule 7), via the core's `validateAvailability` |
| `server/src/domains/reservations/models/pricingInputModel.js`, `server/src/domains/pricing/utils/pricing/steps/extras.js` | — | T | A composed stay hands the extras step per-property catalogues (sold articles kept per property) and per-property defaults; a line carries `propertyId`; « offered », free units, locked lines and cots are read per (property, option); the mandatory forfait is forced (never offered, one unit); `includedInRate` read per property |
| `server/src/domains/reservations/models/pricingInputModel.js`, `server/src/domains/pricing/utils/pricing/steps/extras.js` | — | T | Rule 32: a property's cot line counts its entry's `babyBeds` (typed, else babies placed); typed cots open that property's gate whatever the stay's total says |
| `server/src/domains/pricing/utils/pricing/allowances.js`, `server/src/domains/pricing/utils/pricing/compose.js` | — | T | `createFreeUnitsLedger({ scope })`: one ledger per property of a composed stay, snapshot keys `<propertyId>:<optionId>` |
| `server/src/domains/pricing/utils/composedCleaning.js` | — | C | `cleaningSummaryOf`: the merged « Ménage » of the summary (rule 18), through `isCleaningOption` |
| `server/src/domains/reservations/utils/composedIncludedServices.js` | — | C | `carriedIncludedServicesToRestore`: the included-service guard per property (rule 28), used by the reservation and devis updates |
| `server/src/domains/catalogue/utils/lineInputBounds.js` | — | T | A line is (article, line, property): one article on two properties is not a repeat (rule 29) |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/settings.js`, `server/src/plugins/domain-privatization/index.js` | T | The internal `feeOptionRecordedAt` setting: the forfait option is created once (rule 13) |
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
| `client/src/plugins/domain-privatization/index.js` | — | T | Contributes `reservation.propertyChoices` and `reservation.compositionCard`; drops `devis.actions` and `reservation.cards` |
| `client/src/plugins/domain-privatization/CompositionCard.jsx` | — | T | Becomes `client/src/plugins/domain-privatization/CompositionCard.jsx`: both modes, checkbox tiles in multi, no `BedStrip` |
| `client/src/plugins/domain-privatization/CompositionCard.jsx` | — | T | Rule 32: the typed cots ride the draft row `babyBeds` and re-place the party; the « Ramené à N » note is written on the row (`babyBedsNote`); `resetBeds` on « Répartir automatiquement ». The counter itself moved to the property's card (`client/src/components/reservation/OptionRow.jsx`, composed-stay-shared-options rule 16) |
| `client/src/plugins/domain-privatization/CompositionCard.jsx`, `client/src/plugins/domain-privatization/useCompositionPreview.js` | — | T | Rule 33: the preview is held (`hold`) while a re-placement is scheduled or in flight; the steppers carry `keepInPlace` |
| `client/src/components/QuantityField.jsx` | — | T | Rule 33: generic `keepInPlace` prop — after a commit the field keeps its place on screen |
| `client/src/hooks/useKeepInPlace.js` | — | C | Rule 33: generic hook — scrolls the page by the distance an element moved until the layout is quiet; the operator's scroll ends it |
| ~~`client/src/plugins/domain-privatization/BedStrip.jsx`~~, ~~`client/src/plugins/domain-privatization/NewPrivatizationButton.jsx`~~ | — | D | Deleted |

**Component reuse:** consumes `QuantityField`, `ArithmeticTextField`, `StatusBadge`, `AttentionCard`, `DateField`, existing `OptionRow`. No new generic component. `CompositionCard` is plugin-specific.

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| GET | `/api/properties/min-nights` | `arrival`, `propertyIds` (comma list) | `{ minNights, propertyId, propertyName, seasonLabel }` | Rule 26; `minNights` 1 when no rule |
| POST/PUT | `/api/devis`, `/api/reservations` | `stayComposition` gains `mode: 'privatization'\|'multi'`; option lines gain `propertyId` | unchanged | Refusal codes add `EMPTY_PROPERTY`, `NONE_CHOSEN`, `PROPERTY_TAKEN` |
| POST | `/api/devis`, `/api/reservations` quote bodies | an option line of a composed stay may carry its own `offered` | option lines carry `propertyId` and their own `offered`; the quote adds `composedCleaning: { total, lines[] }` (rule 18); the tariff snapshot keys a composed line's free units by `<propertyId>:<optionId>` | Rule 17 |
| POST | `/api/privatizations/placement` | each `properties[]` row may carry `babyBeds` (null/absent = one per baby); `resetBabyBeds: true` for « Répartir automatiquement » | `placed[]` rows gain `babyBeds` (null = untyped) and `babyBedsNote` | Rule 32 |
| POST | `/api/privatizations/quote` | same + `mode`; rows may carry `babyBeds` | each `optionGroups[].beds` gains `cots: { value, max, typed, price, helper } \| null`; a typed number above its bound adds the refusal `properties.<id>.babyBeds` | adds `availability:[{ propertyId, taken:{ label, startDate, endDate }\|null }]`, `bedInventory:{ doubleBeds, singleBeds, babyBeds, extraBeds }`, `optionGroups:[{ propertyId, name, lines[] }]`, `fee:{ perNight, amount }` | Live preview |

## 5. Data model

- `privatizations.mode TEXT NOT NULL DEFAULT 'privatization'` (plugin migration).
- One catalogue row created by the plugin's install: the « Forfait privatisation » option (`autoOptionType = 'privatization_fee'`, per night, price 0).
- `privatization_properties.babyBeds INTEGER NULL` (plugin migration, rule 32). NULL = one cot per baby placed there, which is how every stored row reads.
- `reservation_options.propertyId INTEGER NULL` (core migration in `database.js`). NULL = the fiche's own property, so every existing row keeps its meaning.

**Data impact:** none on existing rows. Existing privatizations read as mode `privatization` without a forfait line, and their options attach to the lead.

## 6. UI / UX

See the mock-up. Desktop: the composition card sits under « Séjour », with the « Résumé tarifaire » column beside it. Mobile (≤ 600): the tiles are one per row, the party steppers are stacked, the strip stays under the page bar, and « Total du séjour » stays at the bottom. The option groups are stacked, one heading per property.

## 7. Test plan

### Server unit tests (one file per subject)
- [x] `multi-property-stays-pricing.unit.test.js` — rules 10, 15–20 (price per placed people, per-property catalogue and defaults, offered only where offered, cleaning sum, caution sum, tax rows)
- [x] `multi-property-stays-placement.unit.test.js` — rules 5, 7–9, 31 (bed inventory of the occupied/chosen set plus extra beds, taken property refused, empty chosen property refused, suggestion without extra bed, « Répartir automatiquement » spreads over the chosen properties)
- [x] `multi-property-stays-holds.unit.test.js` — rule 11 (chosen properties held, others and resources free, conversion)
- [x] `domain-privatization-fee-option.unit.test.js` — rule 13 (install creates the option once, line pre-added and re-added on save, nights × option price, refused on multi, archived option, no tax, not replaced by a negotiated price)
- [x] `domain-privatization-no-defaults.unit.test.js` — rule 17 (nothing offered or pre-selected, cleaning per Q1)
- [x] `min-nights-endpoint.unit.test.js` — rules 25–26 (strictest property, season, range override)
- [x] `option-lines-property-migration.unit.test.js` — data model (NULL = fiche property; legacy privatization options on the lead)

- [x] `composed-stay-direct-only.unit.test.js` (12) — rule 4 amended 2026-12-27 (a composed reservation, created or moved, keeps a platform channel; a devis, create / update and conversion, is refused on every platform mode with COMPOSED_STAY_DIRECT_ONLY; « direct » accepted)
- [x] `composed-stay-legacy-channel.unit.test.js` (3) — rule 4 amended (round 3, privatization-d1: the manual conversion refuses a legacy composed devis on a channel; a paid link converts it with `justConverted`; `datesTakenRefusal` / `payRefusal` answer null)
- [x] `composed-stay-caution-pending.unit.test.js` (2) — rule 37 (the e-mails announce no caution while an occupied property's caution is pending)
- [x] `composed-stay-caution-receipt-pending.unit.test.js` (7) — rule 37 amended (the fiche reads and « Caution reçue » freezes the sum 900 with a lead, non-lead or both properties pending, like a one-property stay)
- [x] `multi-property-stays-naming.unit.test.js` — rules 6, 14, 21, 22, 23, 27 (added; the multi clock of rule 21 at the save)
- [x] `multi-property-stays-shared-option.unit.test.js` — rules 13, 16, 17, 18, 30 with ONE option shared by two properties (« offered » per line, free units per property, none in a privatization, cots per property and price-locked, sold line kept, the forfait forced, the merged cleaning)
- [x] `multi-property-stays-included-services.unit.test.js` — rules 15, 17, 28, 29 (the included-service guard per property on a devis and a reservation, a privatization's « Comprise » restored too since 2026-12-07, one article on two properties accepted)
- [x] `domain-privatization-fee-created-once.unit.test.js` — rule 13 (created once, never recreated after a deletion or an untagging, archived kept)
- [x] `domain-privatization-fee-option.unit.test.js` — rule 13 (a stored privatization without the forfait never gets it, one that holds it keeps it)
- [x] `multi-property-stays-typed-baby-beds.unit.test.js` — rule 32 (11 cases: default one per baby and the tile's counter, shown only where someone can use a cot, a typed number on a property that no longer qualifies dropped instead of refused, typed shown, typed lower and higher priced per property, refusal above the bound, fiche `babyBeds` = sum, stored NULL unchanged and a reopened fiche, conversion keeps it, lowered with a note / dropped on a placement change, auto placement resets)
- [x] `server/src/plugins/domain-privatization/tests/composed-stay-timed-line-offered.unit.test.js` (3 cases) and `composed-stay-timed-line-offered-save.unit.test.js` (1 case) — rule 17 (the stay-wide late check-out follows the page-wide `offeredOptionIds` in a privatization and a multi, bills again without it, replayed line stays offered; stored offered and read back)

### Client (Vitest)
- [x] `CompositionCard.preview-booking-id.test.jsx` (2) — rule 36 (the preview request carries the stored `bookingId`, so the stay's own properties are never « pris par »)
- [x] `StaySection.departure-from-min-nights.test.jsx` — rule 24 (empty, too short, longer kept)
- [x] `ReservationPage.new-devis-default-arrival.test.jsx` — rule 34 (a new devis opens on today with its departure at the minimum; a new reservation stays empty; the dates of the entry point are kept)
- [x] `CompositionCard.multi.test.jsx` — rules 7, 8 (greyed taken tile, empty-property refusal)
- [x] `useKeepInPlace.test.jsx` — rule 33 (content appearing above a stepper scrolls the page by the same distance, the hold outlasts the server's answer and ends when quiet, the operator's scroll ends it, no scroll without `keepInPlace`)
- [x] `CompositionCard.preview-waits-placement.test.jsx` — rule 33 (no preview asked for the draft in between; one preview for the placed draft)
- [x] `ReservationPage.composed-timed-offered.test.jsx` — rule 17 (« Offrir » on the stay-wide late check-out sends its id in `offeredOptionIds` of the next quote and of the save)
- [x] `CompositionCard.baby-beds.test.jsx` — rule 32 (7 cases: counter and helper from the tile, typing goes into the draft and the quote, refusal under the counter, the « Ramené à » note, auto placement resets, closing a property drops the number)
- [x] `ExtrasSection.property-groups.test.jsx` — rules 15, 17
- [x] `PricingSummary.property-cleaning.test.jsx` — rules 15, 17, 18 (the merged cleaning is the server's, « Offrir » names its property, two unsaved lines of one article on two properties are two rows with distinct keys)
- [x] `composedLines.shared-option.test.js` — rule 17 (per-line « offered » in the body, the hydration and the quote echo; the pack per (property, option))
- [x] `useComposedOptionDefaults.offered.test.jsx`, `useComposedWelcomePack.test.jsx` — rule 17

### E2E
- [x] Multi devis of two properties → accept → the third property is still bookable; iCal of a chosen property is busy.
- [x] Privatization from « Logement », with the forfait on the PDF.

### Manual UI verification
- [x] ≤ 600, ~900, ≥ 1200: composition at the top, no bed drawing, option groups, strip, total bar. 2026-11-29, Chromium at 390, 900 and 1280 px on a copy of the dev database: privatization (Gite occupied, Aventura « Bloqué seulement »: one « Ménage — Gite », the « Forfait privatisation » line « Obligatoire », the strip « Lits des logements occupés ») and multi (7 adults spread 6 + 1 by rule 31, one option group per property). No horizontal scroll at 390. Found and fixed during the check: rule 31, the question of rule 1 on a new fiche, a duplicate React key for one article on two properties. Left as polish (P3): the strip wraps to three lines at 390 px, and the band label « Bébés · moins de 2 ans » is cut at 390 px.
- [ ] Safari on macOS: the date fields keep a whole calendar pick (see `specs/planning/datepicker-close-on-select.md`, reading of 2026-11-29).

## 8. Out of scope

- Extra beds in multi.
- Different arrival/departure times per property.
- Multi or privatization from a platform (iCal) or from the website.
- ~~Linen counts per property for the laundry.~~ _(In scope since 2026-11-30: [composed-stay-shared-options](composed-stay-shared-options.md) rules 12-15.)_

## 8bis. Implementation notes (2026-11-29)

- The « Forfait privatisation » option is created ONCE (rule 13): at install, or by the first boot or activation after an upgrade from a database that never had it (found by its tag, so never twice); the creation is recorded, so a deleted option is never recreated.
- Rule 15 is carried by `reservation_options.propertyId`; the engine prices a line from its property's catalogue and counts the people placed there. The save refuses a line sold on a property the stay does not include (`OPTION_PROPERTY`) and the forfait on a multi fiche (`FEE_NOT_OFFERED`).
- The client asks for a confirmation when a fiche that already has options switches to or from a composed choice (rule 1).
- Known limits: a chosen property that becomes taken can still be unticked (only an unchosen taken property has its checkbox disabled); the engine-derived cot line of a composed stay follows its property's default « offered » (no « Offrir » on it); the included-service guard (rule 28) reads the mode the save's body carries, so a multi fiche saved with no composition body is not guarded. The « sold before the supplement » verdict of a cot line (baby-bed-supplement §3.3) is still read on the fiche's total cots and per cot option, not per property: with one cot option per property (not the case today — the seeded « Lit bébé » is one option linked to every property), a cot typed on a property whose option has no stored line, on a fiche that already stores cots elsewhere, would bill nothing (2026-11-30 review).

## 9. Open questions

None open.

- Resolved 2026-11-30 (Q8): a property's « Lits bébé » counter shows as soon as a baby or a child is placed there (bound: babies + children placed, within its cots).
- Resolved 2026-11-30 (Q9): a typed number survives a change of the party or of the placement; it is lowered to the new bound when it exceeds it, with a note under the counter.
  *Amended 2026-12-07 (specs/options/baby-bed-count-independent.md): the typed number is no longer lowered by a party change, only when the cots free for the stay no longer cover it (note « Ramené à N : N lits bébé libres. »).*
- Resolved 2026-11-30 (Q10): « Répartir automatiquement » puts every property back to one cot per baby placed.
- Resolved 2026-11-29 (Q1): cleaning is pre-selected per occupied property in a privatization.
- Resolved 2026-12-07: in a privatization, an occupied property's « Comprise » defaults stay offered (rule 17), as in multi.
- Resolved 2026-11-29 (Q2): a blocked-only property gets neither options nor cleaning.
- Resolved 2026-11-29 (Q3): caution = sum of the chosen (multi) or occupied (privatization) properties.
- Resolved 2026-11-29 (Q4, then superseded): the forfait is a mandatory catalogue option created by the plugin's install, priced per night on the Options page, not editable on the fiche.
- Resolved 2026-11-29 (Q5): multi under the minimum stay is refused with « Forcer ».
- Resolved 2026-11-29 (Q6): early/late in multi billed once, on the lead property.
- Resolved 2026-11-29 (Q7): a multi stay is named by its properties.
- Resolved 2026-11-29: privatization price = sum of properties + the mandatory « Forfait privatisation » option.
- Resolved 2026-11-29: multi prices each property at the normal tariff for the people placed there.
- Resolved 2026-11-29: a privatization offers and pre-selects nothing; a multi fiche keeps each property's own defaults, strictly per property.
- Resolved 2026-11-29: the departure is set when empty or shorter than the minimum; a longer stay is kept.
- Resolved 2026-11-29: the top banner recaps the full bed inventory (doubles, singles, baby beds) of the occupied or chosen properties, plus the extra beds.
