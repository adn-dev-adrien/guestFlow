# Domain privatization

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/domain-privatization` |
| **Created** | 2026-11-28 |
| **Author** | Adrien |
| **Related PR** | [#1276](https://github.com/adn-dev-adrien/guestFlow/pull/1276) |
| **Mock-up** | [`docs/specs/2026-11-28-domain-privatization.html`](../../docs/specs/2026-11-28-domain-privatization.html) |

---

## 1. Context

A reservation (and a devis, which is a `reservations` row with `kind='devis'`) covers exactly one property:
`reservations.propertyId` is `NOT NULL`, and every guard — `reservationsModel.validateAvailability`,
`utils/blockedDates.computeBlockedDates`, `icalModel.exportProperty`, `calendarModel`, the hourly-resource
occupancy — reasons one property at a time. There is no group, parent or bundle booking.

Some customers want the **whole domain** for an event (wedding, family gathering, seminar): every lodging and
every resource (bain nordique) is closed to anybody else for those dates. Today the operator would have to
create one fiche per lodging, sum the prices by hand, close the bath by hand and keep the site and the
platforms in step manually. The price of such a deal is built from the normal tariffs (seasons, degressivity,
extra guests), plus beds the domain does not normally rent (an extra room opened for the event), and the tourist
tax is owed only for the official lodgings.

## 2. Goal

The operator quotes and books a privatization of the whole domain as **one fiche**: one client, one devis and
PDF, one payment schedule, one guest app. Every lodging and every resource is blocked for everybody else for the
event's dates; the resources stay bookable from the event's guest app.

## 3. Functional rules

### Scope and plugin

1. The feature lives in a new plugin `domain-privatization` (opt-in, not seeded on existing databases). While it
   is off, nothing of this spec shows, and existing privatizations are left untouched: they keep their blocks
   (rule 9) only while the plugin is live — the removal matrix (`plugin-removal-resilience`) records this.
   **The plugin cannot be switched off while a privatization is to come** (Adrien, 2026-11-29, loop r5 R5-4): the holds are read
   only while the plugin is live, so turning it off would put every non-lead property of a booked privatization back on sale on
   every channel (iCal feeds, website, Google). The deactivation (and the uninstall) is refused `409 PRIVATIZATIONS_UPCOMING`
   « N privatisations à venir : leurs logements seraient remis en vente. » while a non-cancelled privatization reservation has
   `endDate >= today` (a devis holds nothing; a past or cancelled one does not count) — the same rule-8 blocker as the other
   plugins (`controllers/pluginsController.js` `blockerFor`, `models/pluginsModel.countUpcomingPrivatizations`).
   **Accepted limit:** on an operator-managed space the plan or licence can withdraw `allows('domain-privatization')`, which also makes
   the plugin not live with no deactivate call; the blocker cannot see that path, so those holds lapse until the entitlement returns.
   A self-managed install has no such path.
   **A stored privatization is never re-priced as a one-property stay.** While the plugin is off (registered, not live) and the
   fiche is one of its privatizations, the fiche keeps its stored figures and any save that would re-price it — devis or
   reservation, a party, a date, a sale — is refused `400 STAY_COMPOSITION_UNAVAILABLE` « Le module Privatisation est désactivé :
   cette fiche ne peut pas être modifiée. » (the sentence is the composer's `unavailableMessage`). Reading the fiche, its PDF and
   recording a payment are unaffected; turning the plugin back on lifts the refusal. Uninstalled with its data kept, the fiche is
   an ordinary stay again — the matrix records it.
2. A privatization is a fiche (devis or reservation) flagged by the plugin. It always **includes every property
   > **Amended 2026-11-29** by [`multi-property-stays.md`](multi-property-stays.md) rule 1: the privatization is entered from the « Logement » field of the fiche, no longer from the devis list.
   of the establishment** — the price covers them all (rule 13) and all are blocked (rule 9). There is no
   selection of the properties *included*; there is a selection of the properties *occupied* (rule 4).
3. The fiche's `propertyId` is the **largest occupied property** (`maxGuests`, ties by name — changed 2026-11-29 from « first
   by name » at the operator's request) (needed by the core's `NOT NULL` column and
   by the screens that show one property); the plugin's own table is the truth of the composition.

### Composition

4. _(amended 2026-12-07 by [composed-stay-party-per-property](composed-stay-party-per-property.md): once the operator changed a counter, the server no longer chooses or moves anything (party-per-property rule 7); « Répartir automatiquement » restores this rule.)_ Each property of the privatization is **Occupé** (guests sleep there: arrivals, departures, cleaning and
   planning rows) or **Bloqué seulement** (closed to others, nobody sleeps there, no cleaning row). At least one
   property is occupied. Default (V4, 2026-11-29): the server proposes **the fewest properties that sleep the
   party**, largest capacity first (ties by name); the others are blocked only. The operator flips a property with
   its switch; the placement follows.
5. _(amended 2026-12-07 by [composed-stay-party-per-property](composed-stay-party-per-property.md): the party is still typed once, and can then be split by hand per property from « Plan de couchage » (party-per-property rules 2, 7, 9).)_ The party is entered once for the event in three bands: **Adultes**, **Enfants (2–17 ans)**, **Bébés
   (< 2 ans)** — stored in the core's `adults`, `children` and `babies` (`teens` stays 0 on a privatization).
   The three counters are always visible (V4 arbitrage B3). It is then **placed automatically**, band by band: the
   server fills the occupied properties largest capacity first — adults and children up to each property's `maxGuests` (one bed each), babies up to its `maxBabies`
   (baby beds) — after the people the operator already put on extra beds. The placement is re-proposed whenever
   the party, the dates, the occupied set or the beds typed per property change. The operator has no per-property « Ajuster » any more
   (composed-stay-shared-options rule 22): the placement is always the server's, and the operator acts on it through the party, the Occupé switch, the extra beds,
   the beds typed in a property's card and « Répartir automatiquement ». A property never receives more adults + children than its places — `2 × doubles + singles`
   once its beds were typed, else `maxGuests` (composed-stay-shared-options rule 21) — nor more babies than its typed cots, else `maxBabies`; what does not fit is a gap that rule 26 answers.
6. **Extra beds** (« Couchages d'appoint ») are free lines added on the fiche, for rooms the domain does not
   normally rent: a label (« Chambre du haut »), the property it belongs to, a number of beds (≥ 1), the adults
   and children placed there (adults + children ≤ beds, refused on the line otherwise), a price per person per
   night (≥ 0, editable, may be 0). Babies are never placed on an extra bed. Extra beds owe no tourist tax; they
   show on their property's planning row (rule 22).
7. _(amended 2026-12-07 by [composed-stay-party-per-property](composed-stay-party-per-property.md): « Reste à placer » at the top of the plan reads the same per-band gaps (party-per-property rules 4-6); the save stays refused while it is not 0 (rule 12).)_ Every person of the party must sleep somewhere, **band by band**: placed adults = adults, placed children =
   children, placed babies = babies. Any gap refuses the save with its reason, per band: « 2 adultes sans
   couchage », « 1 enfant sans couchage », « 1 bébé sans lit bébé », or the opposite « 1 couchage adulte de
   trop » / « 1 lit bébé de trop ». Each gap comes with its remedy from the server (`placement.<band>.remedy`),
   which follows the direction of the gap: « Placer dans un logement occupé ou un couchage d'appoint. » (babies:
   « … avec lit bébé ») when people are unplaced, « Retirer d'un logement ou d'un couchage d'appoint. » when too
   many are placed.
8. Dates and times: one arrival and one departure for the whole event (default times = earliest default
   check-in / latest default check-out among the properties, editable). _(Amended 2026-12-08 by [composed-stay-solo-parity](composed-stay-solo-parity.md) rule 12: the default arrival is the LATEST default check-in and the default departure the EARLIEST default check-out of the included (occupied or chosen) properties, so the default times bill nothing on any of them)_
8bis. (2026-11-29, R5-5 / R5-6) **The event's clock is the domain's, and the timed options read the lead property's night.** The composed stay
   carries a `stayClock` of its own (`defaultCheckIn` = the earliest default check-in of the establishment, `defaultCheckOut` = the latest default
   check-out, rule 8), overlaid on the lead property's in `pricingInputModel` like the schedule: the event's default times bill nothing, whatever the
   lead property's own defaults. A real early arrival or late departure is billed from the **lead property's** night — the first night for the
   arrival, the night after the stay for the departure (Adrien, 2026-11-29: both, not the composed domain night) — through the option's own mode.
   _(Amended 2026-12-08 by [composed-stay-solo-parity](composed-stay-solo-parity.md) rule 10-12: every included property bills its own early arrival / late departure — its own article, default times, first night and night after the stay — and the stay's line is the sum, with the detail per property; the lead property is no longer the only reference)_
   Each part is quoted at its own default times, so no part carries a timed option into the base of its percentage tourist tax (rule 18).
   The fiche's price preview and the save read the same lead: the core normalizes the body's `propertyId` to the composer's lead (rule 3) before it prices.

### Blocking

9. From the moment a privatization is a **reservation** (`kind='reservation'`, devis accepted), and for its nights
   plus each property's cleaning window, every property is unavailable to anything else: fiche creation and
   update (`DATES_UNAVAILABLE` naming the privatization), devis conversion, the website (availability, quote,
   booking request), the Google Vacation Rentals feed, and the iCal export of every property (so the platforms
   close the dates at their next poll).
10. A privatization **devis** blocks nothing, like any devis. Its conversion (« Accepté ») is refused when any
    property is taken over the event (409 listing each taken property and the fiche holding it) or when any
    outside resource booking exists during the event (409 listing them) — the operator moves them first. « During
    the event » is rule 9's window: a session of the arrival day that ends by the check-in, or of the departure day
    that starts from the check-out, does not count (`bookingsIn` takes `fromTime` / `toTime`).
    « Taken » is judged for each property as the core judges a stay of its own (`validateAvailability`: overlap,
    check-in/check-out hours with the property's cleaning window, closures) — a departure on the arrival day whose
    check-out plus cleaning leaves no room for the arrival is a conflict. The same judgement (one function of the
    plugin) runs when a privatization **reservation** is created and when its dates or times move (rule 9).
    **Devis save guards over every property** (amended 2026-12-09, loop Dec r1): a composed devis is never saved on nights
    ANY property of its composition has closed (409 `CLOSED_DATES`) or holds a stay (409 `DATES_HELD`) — a privatization's
    every property, « Bloqué seulement » included, a multi stay's chosen ones — on creation, on a move of its dates or
    lead, and when an update ADDS a property; the plugin hands the core that list (`staySave.propertyIds`, read through
    `staySeams.propertyIdsOf`) and the core runs its one-property guards once per property. « Transformer en devis »
    of a composed reservation is judged the same way. A closure refusing the conversion is named « logement fermé »,
    never « pris par une autre réservation ».
11. During a privatization reservation, every resource (rule 9's window, opening hours unchanged) is **closed to
    everybody but the event**: the website's sessions, gift-voucher redemption, outside bookings from the back
    office and the guest app of any other stay show those slots as taken. The event's own guest app books them
    like any stay (« tarif logés », paid through the app or offered from the fiche); the back office still
    schedules sessions on the privatization fiche. The event's guest app is the one of the fiche's lead property
    (rule 3): that property must be enabled in « Mon séjour » for the link to be issued, like any stay.
12. Platform reservations imported by iCal that overlap a privatization are not refused (they come from outside):
    they get the existing `bookingConflictAt` flag and the dashboard's conflict alert, like any double booking.
    The held ranges join the stays the import judges (`bookingCover`, `otherStays`) and the iCal export's
    tombstones, so a platform stay over them is created **once** and flagged — never dropped (iCal rule 18 of
    `platforms/lodgify-decommission.md`) — and nothing ever imports the held range itself as a stay.
    *Implementation notes (phase 3):* a hold sits on every property of the privatization except the fiche's own
    lead property (the core already reads the fiche there); a blocked-only property keeps no cleaning window,
    an occupied one has its own `cleaningHours` on both sides. A resource hold runs from the fiche's check-in on
    the arrival day to its check-out on the departure day, one row per unit of the resource's `quantity`, for
    hourly (`per_hour`) resources only — a stock resource has no slot to close. The calendar draws a bar per
    held property that keeps the fiche's `id` (the bar opens the fiche) and carries its own `key`
    (`<id>-<propertyId>`) so one fiche's bars never collapse.

12bis. **Every conflict judgement sees the held properties** (loop r5 R5-2, R5-13, 2026-11-29). « The stays a property holds = its
    rows + `heldStays` »: approving an iCal date drift (`icalDateDriftModel.overlapsTakenNights`) and setting a copy aside
    (`supersededDuplicates.setAsideOne`, the keeper's flag) judge the held ranges as stays of the property, so a platform stay over
    a non-lead property is flagged `bookingConflictAt` and keeps its flag while it still sits on the privatization. The fiche's
    conflict hint (`GET /api/reservations?propertyId=…&view=occupancy`) appends the held stays of that property
    (`utils/heldOccupancyRows.js`), as the calendar draws them. **Accepted:** Google Vacation Rentals pushes availability for the
    lead property only after a privatization is booked or cancelled (`plugins/google-vacation-rentals/index.js`): the other
    properties follow at the next `nightly-full-resend` (at most 24 h), with no overbooking since a Google lead lands on the
    website, which refuses held nights; GVR is not enabled in prod.
    **The hint and the server agree on the cleaning window (R5-13 follow-up, 2026-11-29).** The held row carries `occupied`
    (added by `heldOccupancyRows`, outside `OCCUPANCY_FIELDS`, so an ordinary row keeps its exact field list). A « Bloqué seulement » property (`occupied: false`) has no cleaning window
    (rule 12): the fiche's turnover hint (`client/src/utils/reservationTimeConflict.js`) ignores such a row for the arrival and
    departure buffers, as `validateAvailability` does (`heldPrev` / `heldNext` read only occupied holds). An occupied hold keeps
    the buffer.

### Price

13. The accommodation price is the **sum, per property, of the normal engine price** of the event's dates for
   > **Amended 2026-11-29** by [`multi-property-stays.md`](multi-property-stays.md) rules 13 and 14: the sum of the properties is unchanged, and the mandatory « Forfait privatisation » option is added to it.
    that property — seasons, degressivity, night rules, the property's extra-guest surcharge — computed for
    its `maxGuests` (the domain is rented full), whatever the number placed there. Occupied and blocked-only
    properties are priced the same way: the domain is rented whole.
    _(Amended 2026-12-08 by [composed-stay-solo-parity](composed-stay-solo-parity.md) rule 1-2: each property is priced for the people placed there (its own fiche's price, surcharge included); a property « Bloqué seulement » is priced for nobody, its base price. « Computed for its `maxGuests` » no longer holds)_
14. Extra beds add `people × nights × price per person per night` each.
15. The property's minimum/maximum nights and changeover days are **not refused** on a privatization: they are
    shown as an information line per property (« Granja : 3 nuits minimum »); the save goes through.
16. The fiche shows one line per property (name, nights, amount, « Occupé » / « Bloqué seulement »), one per
   > **Amended 2026-11-29** by [`multi-property-stays.md`](multi-property-stays.md) rules 2, 3 and 15: the card sits under « Séjour », tiles draw no bed, and options are listed per property.
    extra bed, the accommodation subtotal, options and resources as on any fiche, the tourist tax, the total.
    The operator may set a negotiated accommodation price, like any fiche's manual price; the per-property
    detail stays visible, struck through, under the negotiated amount.
    _(Amended 2026-12-08 by [composed-stay-solo-parity](composed-stay-solo-parity.md) rule 5bis-5quater: the property's line carries its nights only; its extra-guest surcharge is a row of its own (« Surcoût voyageurs — Granja », one-property caption), per property, offerable, printed in the PDF — the « dont X € pers. sup. » mention is gone)_
16bis. With a negotiated price, each property's share of it (for a percentage tourist tax, rule 18) is the
    negotiated amount prorated on the per-property prices AND the extra beds' prices, the rounding remainder
    on the last line; the extra beds' share owes no tax. Without a negotiated price, the percentage base of a
    property is the price it is billed at (_amended 2026-12-08, solo-parity rule 4: the tax its own fiche computes for the people placed there, surcharge out of the base, instead of maxGuests_), never the price
    of the party placed in it.
    _Amended 2026-12-09 (loop 2 finance-devis-b3, D-L2-1): the shares a percentage tax reads are those of the NIGHTS — the negotiated price less the properties' extra-guest surcharges, prorated on their own nights and the beds (solo-parity rule 4); the surcharge is never a percentage base, with or without a negotiated price._
16ter. (2026-11-29, R5-1; amended 2026-12-09: the extra-guest surcharge rows are the exception, composed-stay-solo-parity rule 5ter) **A « Remise % » is taken off every row.** The core engine discounts the composed nights, so the devis PDF prints each
    row of the per-property table (extra beds included) after the discount, struck-through original and « Remise » badge as on a one-property
    devis, the rounding remainder on the last row: rows + tax = TOTAL = the stored price. The composer's `accommodationTotal` (and the quote route's
    `total`) is the accommodation after the fiche's discount, whatever its form, for a reservation and a devis alike (2026-11-29, loop r5; since 2026-12-17 a devis keeps its discount's target and fixed amount, `devis-extras-parity-and-price-lock` rule 19, so the quote of a `kind: 'devis'` body reads `discountTarget` / `discountAmountCents` too): « Remise % » or « Remise € » (the quote route now
    receives `discountAmountCents`, as the composer receives `discountFixedAmount`), on the nights or on everything (the engine's own `allocateDiscount`,
    exposed to plugins as `coreModule('pricing').allocateDiscount`); aimed at the extras it leaves the accommodation whole. A negotiated price is not
    discounted again. The quote knows no sold line, so a discount on everything is shown on the accommodation alone (the save also shares it over the
    options); for a stay without options the quote's total is exactly the stored price. The devis PDF's rows follow the « Remise % » only, like a
    one-property devis.
17. The devis locks its prices until `validUntil` exactly like any devis (`devis-extras-parity-and-price-lock`):
    each property keeps its own stored nights and tariff snapshot, extra beds keep their stored price. _(Amended 2026-12-08 by [composed-stay-solo-parity](composed-stay-solo-parity.md) rule 5: a locked fiche replays its stored nights and tariff; the surcharge follows the people placed at the time of the quote)_
17bis. (2026-11-29, R5-3) **The lead property is only the filing of the fiche.** Switching the largest property to « Bloqué seulement » changes the
    lead (rule 3), not what was sold: the price lock of rule 17 holds whatever the lead, for the devis (same dates) and for the reservation (the
    nights it already had), in the core's save, in the fiche's price preview and in `POST /api/privatizations/quote`, which reads the same lock
    as the save (a reservation: whatever the dates; a devis: its validity and same dates; « Actualiser les tarifs » drops it).
    The sold articles follow: a line of an article only the former lead offers is kept at its sold price after the flip (the options catalogue is the
    new lead's, but a composed stay restores the lines it sold, whatever the lead). The same holds for a composed **devis** (2026-11-29, loop r5): a plain
    devis follows its lodging's catalogue, a privatization devis keeps the lines it sold.

10bis. A privatization devis's online payment link is refused while rule 10 would refuse the conversion: the
    link is withdrawn when a conflicting stay or outside resource booking appears, and a payment attempt on it
    answers that the dates are no longer free. Unlike an ordinary paid devis, the money is never taken over a
    conflict. The withdrawal runs when a stay appears (as for any held dates) and at every pass of the link
    lifecycle, which is where an outside resource booking is noticed; a link already paid still converts (the money is in).

### Tourist tax

18. The tourist tax is computed **per occupied property, on the people placed there**, with that property's own
    tax mode and rate (the engine's `computeTouristTaxBreakdown`, ages and exemptions unchanged — minors owe
    none), on the property's share of the accommodation price when the mode is a percentage. Extra beds and
    blocked-only properties owe none. Each row reads « 10 adultes × 2 nuits × 1,20 € » (the engine's counts), or
    « Aucun adulte » for an occupied property with no taxable adult.
19. The tourist-tax report and declaration attribute each property's share to that property — never the whole
    amount to the fiche's `propertyId`: one report row per occupied property.
    The stay's amount (the engine's) is spread over the rows by each property's stored share, in whole cents, the rounding
    remainder on the last row; the property filter reads the expanded rows; a platform-remitted privatization expands the same way.
19bis. « Déclaré » is set **per property row**: declaring one property's row leaves the others undeclared. It is stored on
    `privatization_properties.touristTaxDeclaredAt` through the `touristTaxSplit` seam's optional `markDeclared(reservationId,
    propertyId, declared)`; the fiche-wide flag is left alone. `PATCH /api/finance/tourist-tax/:reservationId/declared` takes an
    optional `propertyId` (the row's `splitPropertyId`), and « Marquer {logement} déclaré » ticks only that property's row.
    _Amended 2026-12-10 (round 4, privatization-e1, D-L2-8; owner decision: fix at the split seam)_: a tick also keeps what it told the commune, per property —
    `privatization_properties.touristTaxDeclaredRow` (JSON: the part's share in cents, adults, children, babies, and what its complement tick told), written by `setDeclared`,
    kept through every save, returned by `touristTaxSplit` as `declared`. A ticked row whose share moved afterwards is printed at its DECLARED figures (never the new ones);
    when the share ROSE and the difference was collected since the tick (a complement or the end-of-stay one paid on or after the tick day, rule 11 of
    tourist-tax-declared-checkbox) the report lists one « Complément de taxe de séjour » row per property (`splitPropertyId`, listed in the month of that collection),
    reminded in declarations-due and tickable with `{ addedGuests: true, propertyId }` (409 « Aucun complément de taxe à déclarer. » while there is none); a fall shows
    no negative row and the declared row stays as it was; a rate change behaves the same; the change is never refused (parity with the single fiche, D-L2-1). A part
    ticked before the figures were kept reads as before. `markDeclared(reservationId, propertyId, declared, { added, toldCents })`. Test: `composed-stay-tax-declared-change`.

### Money and documents

20. One payment schedule for the fiche: deposit percent, deposit due days and balance days come from the _(Amended 2026-12-27 (grouped-platform-listings rule 18): on a platform channel the plugin's schedule is not applied — the platform's deposit toggle and payout rules decide.)_
    plugin's settings (defaults 30 %, 7 days, 30 days), not from one property.
20bis. **Accepted (loop r5 R5-16, 2026-11-29):** a privatization's auto-cancel delay (`cancelAfterBalanceDueDays`) is its lead
    property's: rule 20 overlays only the deposit percent, the deposit due days and the balance days.

    > **Sans test** — a recorded limit of the schedule overlay, not a behaviour to pin.
21. The devis PDF is the normal devis PDF with the per-property table of rule 16 and the title « Privatisation du
    domaine »; the e-mails use the normal templates with the stay named by the plugin (`display.stayName` « le domaine », `display.stayNameEn` « the estate »): in the mail the lead property is replaced by that name with the article « au », so `propertyWithArticle` reads « au domaine » _(amended 2026-12-09 by composed-stay-guest-lifecycle rule 2: the guest app and the staff's order notifications name the stay « Le domaine » too, and the display carries its `nameArticle`)_ (« the estate » in English) and the stay paragraphs (`propertyWith`, `propertyFrom`, `propertyName`) follow; the arrival facts (address, access, wifi) stay the lead property's, J-2 mail included (rule 7; Adrien's decision, 2026-11-29). In an English devis PDF (`pdfLanguage` « en ») the composer's words are the plugin's own English ones, supplied in its display and lines, never a map in core (loop r5, 2026-11-29): `display.documentTitleEn` « Estate privatization », `display.propertyLabelEn` « Entire estate », and `labelEn` « Extra bed » on an extra-bed line whose label the operator did not type (a typed label prints as typed); a label still equal to the plugin's default, whatever its apostrophe (the client's new-bed row « Couchage d'appoint », the `addExtraBed` suggestion, the legacy « Chambre d'appoint ») or empty, counts as not typed, and the French default word is the single `DEFAULT_BED_LABEL` of `placement.js`; the core picks the English side by `pdfLanguage` and falls back to the French word when the plugin gives none. The words were confirmed by Adrien on 2026-11-29, `display.stayNameEn` « the estate » included; property names and the detail lines (« Occupé », « Bloqué seulement », « N pers. × N nuits × … · sans taxe ») stay the composer's French words — accepted (2026-11-29). The PDF reads
    `quote.composition` (`lines`: `label`, `detail` or `status`, `nights`, `amount`; `display.documentTitle` as the table title,
    `display.propertyLabel` as the property pill); with a negotiated price one row at that amount carries the per-property detail.
    The tax prints as its total only (no single unit rate across properties), and TOTAL = the printed rows + the tax.

21bis. **The devis PDF prints no status above a property** (Adrien, 2026-12-09). The fiche's « Occupé » / « Bloqué seulement »
    (privatization) and « Choisi » (multi) are operator words: the guest reads the property's name and its detail, nothing above it.
    The « Appoint » badge of an extra bed stays, since it tells a bed from a property (Adrien, 2026-12-09). The fiche keeps its tags
    (rule 16): the PDF draws a line's `tag` only on a line that is not `kind: 'property'`.
21ter. **A blocked-only property is part of the « Forfait privatisation » on the PDF** (Adrien, 2026-12-09). A property
    « Bloqué seulement » is not a place the guest sleeps in; its price is what the estate costs to close. On the devis PDF its row
    is not drawn and its amount (after the fiche's « Remise % », as rule 16ter draws it) is added to the row of the forfait,
    which keeps its own name and prints no detail of what it holds. The total, the VAT and the schedule do not move (the rows still
    sum to the same amount, at one rate). The composer marks such a line `foldIntoOptionId` = the forfait's option id; the core
    folds a marked line into the billed row of that option when the fiche carries it, and draws it as an ordinary row otherwise
    (a privatization stored before the forfait existed: rule 13 keeps it without one, and the forfait cannot be archived, its
    `autoOptionType` making it an « Option système »). Under a negotiated price the one accommodation row no longer names the
    blocked-only properties in its designation (its amount already holds them). The fiche keeps its per-property lines (rule 16).

    > Tests: `domain-privatization-pdf-fold.unit.test.js`.

### Planning and lists

22. The planning shows, for each occupied property, the arrival, departure and cleaning rows of the event; each
    blocked-only property shows one row « Bloqué — privatisation <client> ». The calendar draws the event on
    every property's line. Cards carry `cardKey` (`<id>-<propertyId>`) and the placed numbers plus that property's extra beds; the
    closed-only rows come as `days[].blocked` (arrival day, `GET /api/planning/days` only — the home's `today` lists the cards). The
    cleaning alerts read every occupied property with its own hours. The planning reads the event through the composer's
    `displayOf` entry (`properties[]`), never the plugin's tables.
23. Devis and reservation lists show the fiche once, with « Domaine entier » as its property; so do the « Emails à envoyer » list, the e-mail history, the guest-sequence simulation (« Envois à venir », `simulate()`) and the reservation picker of the manual-compose dialog and the « Quand ? » example of the template editor (`emailTemplatesModel.nextStay`)
    (`withComposedPropertyLabel`, keyed on `reservationId`, `id` for the picker and the example; `domain-privatization-upcoming-sends.unit.test.js`).
24. **Sleeping counter.** While a privatization fiche is edited, a counter stays visible in a thin strip stuck
    under the `PageActionBar` (at `var(--gf-page-bar-bottom)`), at every width: **one sentence** (V4) — « 14
    personnes, toutes couchées · 2 logements occupés (+ 1 appoint) » with a success mark, or the first gap with an
    error mark « 3 personnes sans couchage · toucher pour régler » / « 1 bébé sans lit bébé ». Tapping it scrolls to
    the suggestion of rule 26 (or the placement card). The numbers come from
    the server's live quote (`placement` in the `POST /api/privatizations/quote` answer), never computed by the
    client. The bottom of the screen stays the fiche's existing `StickyTotalBar` (« Total du séjour », below lg),
    whose sheet shows the privatization's detail of rule 16.

25. Baby beds placed (rule 5) feed the fiche's usual baby-bed count and option: billed or offered exactly as on
    any reservation.
26. **Ready suggestion when beds are missing** (V4 arbitrage B2): when people are unplaced, the card shows one
    suggestion — « Il manque N couchages » — with up to two actions: « Ouvrir <logement> » (the largest blocked-only
    property, when one exists) and « Couchage d’appoint (N lits) », which adds an extra bed pre-filled by the server:
    label « Couchage d’appoint », property = the largest occupied one, beds = N, people placed = N, price per person
    per night = the plugin setting `extraBedPricePerPersonNight` (default 35 €, arbitrage B4). Nothing is added
    without the operator's click. Every pre-filled value stays editable on the line. Babies without a baby bed get
    « N bébé(s) sans lit bébé » with « Ouvrir <logement> » when a blocked-only property has one.
27. **Sleeping plan as tiles** (V4): each property is a tile — name, « 10 / 10 couchages · 1 bébé », the Occupé
    switch, its beds drawn (filled = taken, baby beds rounder);
    a blocked-only tile reads « Bloqué · personne, pas de ménage ». Extra beds are tiles too, with a dashed honey
    border and their price. Tiles sit one per row on xs, two per row from sm. The figures come from the server's
    placement answer.
28. **Order of every list** (operator request, 2026-11-29): wherever a privatization lists its properties — the
    sleeping-plan tiles, the price lines, the tourist-tax rows, the PDF table, the planning cards and rows, the
    stored composition — they come **the most people first** (`maxGuests`), ties by name. Extra beds follow their
    property's position, then their order of creation. The lead property (rule 3) is the first occupied one of
    that order.
29. **Every road to `kind='reservation'` judges every property** (loop r5, 2026-11-29). The fiche save (rules 9, 10) is not the only
    way a privatization becomes a reservation: a paid devis converted with `allowConflict` (rule 10bis — a link already paid still
    converts) and « Rétablir » of a copy set aside as a duplicate bring a stored composition to `kind='reservation'` without it. The
    core's own check there reads the lead property only, so the plugin's judgement (`devisConversion.refuse(row, { alsoExcludeId })` (the legacy-channel check is NOT part of it: `channelOnly`),
    reached through `staySeams.storedConflictOf`) also runs on the stored composition: a paid conversion over a stay of a non-lead
    property is flagged (`bookingConflictAt`, the operator notified, the guest's confirmation withheld) exactly as a core paid devis is,
    and « Rétablir » is refused `409 PRIVATIZATION_CONFLICTS` until that stay is moved or cancelled. The keeper a copy returns to
    (calendar-property-parity rule 32) is not a conflict. Known limit: for a privatization flagged only through a non-lead property, the
    « dates déjà prises » alert is sent (conflict) but does not name `takenBy`, since the held-overlap search reads the lead property only.
30. **The baby-bed stock is the establishment's** (loop r5, 2026-11-29; completes rule 25). A composed stay skips the lead property's
    capacity check (rule 4's placement is its own), not the « Lit bébé » stock: more baby beds placed than the stock leaves free over
    the dates is refused `400` (the cots message) at creation and when an update raises them or moves the dates.
    The stock is judged over the **composition**: the global « Lit bébé » stock plus the scoped stock of every occupied property of it
    (amended 2026-11-29, loop r5 pass 2: it was the lead property's alone, which refused one cot per property placed on two scoped stocks).
    The same composition judges the two paths that bring a stored row to a stay: **converting a devis** and **« Rétablir » of a copy set
    aside** (`reservationsModel.heldStockRefusal`, which asks the plugin for the stored composition's occupied properties through the
    `devisConversion.stockProperties` seam; loop r5 pass 3). The stock is pooled over the composition: 1 + 1 babies on two scoped stocks
    of 1 are accepted, 1 + 2 (three beds for two) are refused, and 0 + 2 is accepted too: the pool is shared by the composition, a
    cot is not tied to the property whose babies it holds (decided 2026-11-28, loop r5 pass 4; locked by `domain-privatization-pooled-cots.unit.test.js`).
    Known limit: the « lits bébé restants » hint of the fiche (`resourcesModel.getBabyBedAvailability`) is still computed for the lead
    property only; the save and the conversion are the authority.
31. **Stored rows follow every save** (loop r5, 2026-11-29; completes rules 3, 17). A save of a stored privatization that carries no
    `stayComposition` (see the edge case below) re-prices the fiche against the stored composition and re-stores its per-property rows,
    nights and tax with it, so they never stay on the dates or party the stay no longer has.
32. **Switching a property to Occupé is judged again** (loop r5, 2026-11-29; completes the « Event dates moved » edge case). A blocked-only
    hold has no cleaning window and an occupied one does, so a save that keeps its dates and times but turns a property from « Bloqué
    seulement » to « Occupé » judges that property (rule 10) like a new one: `409 PRIVATIZATION_CONFLICTS` when a neighbour's check-out
    plus the cleaning leaves no room for the arrival. Properties whose state did not change are still not re-judged.
    A property the stored composition does not hold (it joined the establishment after the booking) is not a state change: a save that
    names it has it stripped (the « Ajouté après la réservation : non inclus » edge case) — it is never stored, blocked or judged
    (loop r5 pass 2, 2026-11-29). That holds only when a composition is stored: a stay that never was a privatization stores none, so
    every property a save names (occupied or blocked-only) is new and is judged, even with the dates kept: a plain stay turned into a
    privatization over another stay of a second property is `409 PRIVATIZATION_CONFLICTS` (loop r5 pass 3, 2026-11-29).
33. **While the plugin is off, the plan gestures and the arrival SAS commit are refused too** (loop r5, schedule-r5-1, 2026-11-28).
    Rule 1's refusal covers every write that stores a figure quoted from the fiche, not only the fiche's own saves: creating,
    resizing or removing the installment plan, typing its dates or amounts or releasing an amount (`PUT` / `DELETE
    /api/reservations/:id/installments`), and the arrival SAS commit (which restates the complement) answer
    `400 STAY_COMPOSITION_UNAVAILABLE` before anything is written (`staySeams.writeRefusal`). Reads stay open, and a payment
    received (an installment ticked or a link paid) is still recorded — but it no longer restates the stored arrival complement
    from a one-property quote while the plugin is off. The SAS plan (the recap) still reads, showing the stored arithmetic.
34. **Deleting a converted devis judges its single-payment promise with the schedule of the stay it became** (loop r5,
    schedule-r5-3): the delay compared with the promise is the plugin's `balanceDaysBefore` (rule 20), the one the engine reads,
    never the lead property's.
35. **On a phone a composed stay pins one band** (owner, 2026-12-26, loop dec3 R3 eui-3). Below `sm`, the sleeping strip (rule 24) and the fiche's total bar scroll with the page (the strip right under the page bar, the total bar at the end of the page); only the page bar, which carries « Annuler » / « Enregistrer », stays pinned. Measured at 390 px on a composed devis: pinned bands 357 px of 844 (42 %) before, 191 px (23 %) after. From `sm` up nothing changes. A fiche that is not composed keeps its pinned total bar. Test: `client/src/components/__tests__/StickyTotalBar.pin-on-phone.test.jsx`.

**Edge cases:**
- A property added to the establishment after the privatization was booked → not part of it, not blocked
  (shown as information on the fiche: « Ajouté après la réservation : non inclus »).
- A property deleted while a privatization references it → refused like any property holding a reservation: a non-lead property of a privatization
  **reservation** is refused through the held ranges (`stayHolds`) — « Ce logement est bloqué par une réservation (Privatisation …) » — until the event is cancelled.
- Party edited after the placement → the server re-proposes a placement only for the difference; unplaced or
  over-placed people block the save (rule 7).
- A save of a saved privatization that carries no `stayComposition` is judged against the STORED composition: a party that is not
  the placed one is refused (rule 7), and the fiche stays filed under its lead property (rule 3) whatever `propertyId` it carries;
  what the body leaves out (party, times) is the stored fiche's.
- Cancellation → every block lifts at once (properties, iCal, resources); refunds as any fiche.
- Event dates moved → rule 10's checks run again on the new dates, then rules 9 and 11 follow: creating a privatization reservation
  and moving the dates or times of a saved one answer `409 PRIVATIZATION_CONFLICTS` (the same body as the conversion) when any
  non-lead property is taken; a save that keeps its dates and times is not re-judged, so a conflict that appeared after the
  booking never locks the fiche (except for a property newly switched to Occupé, rule 32). The seam is the optional `availability(body, existing)` member of `ctx.staySave`.
- Zero properties occupied → refused: « Au moins un logement occupé ».

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/manifest.json`, `server/src/plugins/domain-privatization/index.js` | C | Plugin declaration; registers settings, migrations, routes, the stay and resource holds, quote post-processor, reservation block |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/migrations.js` | C | Tables `privatizations`, `privatization_properties`, `privatization_extra_beds` |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/privatizationModel.js` | C | Reads/writes composition, placement and extra beds |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/privatizationController.js` | C | The two reads the fiche asks while edited: the live quote and the placement proposal; both answer `summary`, `suggestion`, `tiles` |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/settings.js` | C | Plugin settings: the payment schedule (rule 20) and `extraBedPricePerPersonNight` (rule 26, default 35, ≥ 0) |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/save.js` | C | `staySave`: normalize (lead property, party, times, baby beds placed — rules 3, 5, 8, 25), validate (rules 4–7), persist the composition the quote was built from (rules 3, 17); the `stayComposition` block of every fiche payload |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/conversion.js` | C | `devisConversion`: refuse (taken properties, outside resource bookings — rule 10; `refuse(row, { alsoExcludeId, channelOnly })` — `channelOnly` answers only the legacy-channel refusal of multi-property-stays rule 4, for `staySeams.conversionChannelRefusal` — and the `holdersOn` keeper exclusion, rule 29) and carry the composition to the new fiche id |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/placement.js` | C | Pure: chooses the fewest properties, proposes (with one adjustment) and validates a placement (rules 4, 5, 7) |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/placementView.js` | C | Pure: the strip sentence, the ready extra-bed suggestion and the tile data the fiche prints (rules 24, 26, 27) |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/pricing.js` | C | Pure orchestration over core `pricing`: per-property prices, extra beds, per-property tax (rules 13–18) |
| `server/src/plugins/domain-privatization/` | `server/src/plugins/domain-privatization/holds.js` | C | Stay holds (rule 9) and resource holds with the event exemption (rule 11) |
| `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/registry.js`, `server/src/plugins/sdk/coreServices.js`, `server/src/plugins/sdk/version.js` | — | T | SDK 2.41.0 (additive): `stayComposer` (composes a stay before the pure pricing pipeline), `stayHolds` (per-property held ranges), `staySave` (normalize/validate/persist inside the core fiche save), `touristTaxSplit` (per-property tax rows), `devisConversion` (refuse + carry plugin rows); resource holds gain `exemptReservationId` |
| `server/src/domains/catalogue/utils/stayComposers.js`, `server/src/domains/catalogue/utils/stayHolds.js`, `server/src/domains/reservations/utils/staySeams.js` | — | C | Core side of `stayComposer` / `stayHolds` (asked by the engine input and the availability consumers) and of `staySave`, `touristTaxSplit`, `devisConversion`; `staySeams.storedConflictOf` judges a stored composition (rule 29); `staySeams.conversionChannelRefusal` asks `devisConversion.refuse(row, { channelOnly: true })` for the manual conversion's channel check (multi-property-stays rule 4) |
| `server/src/domains/payments/utils/paymentEffectDeps.js` | — | T | `conflictCheckerFor` ORs in `staySeams.storedConflictOf`, so a paid conversion over a non-lead property's stay is flagged (rule 29) |
| `server/src/domains/reservations/models/pricingInputModel.js`, `server/src/domains/pricing/utils/pricing/steps/{loadStay,nights,extraGuests,touristTax}.js`, `server/src/domains/pricing/utils/pricing/compose.js` | — | T | A composed stay replaces nights, extra-guest surcharge and tourist tax; the quote gains a `composition` key only when composed |
| `server/src/domains/calendar/models/propertyIcalModel.js`, `server/src/domains/calendar/models/icalExportRangesModel.js` | — | T | Held ranges are known to the iCal import (no phantom stay from a platform's echo) and to the export tombstones |
| `server/src/domains/devis/models/devisModel.js`, `server/src/domains/reservations/controllers/reservationsController.js`, `server/src/domains/devis/controllers/devisController.js` | — | T | Run `staySave` (`staySeams.judge` before anything reads the body, `persist` inside the write transaction) and `devisConversion`; only the lead property's capacity is waived for a composed stay, the « Lit bébé » stock is still judged (rule 30); `restoreSuperseded` (« Rétablir ») also calls `staySeams.storedConflictOf` (rule 29); every fiche payload carries `pluginBlocks` |
| `server/src/domains/catalogue/utils/stayComposers.js`, `server/src/domains/payments/controllers/installmentsController.js`, `server/src/domains/emails/utils/emailContextBuilder.js` | — | T | `stayScheduleSettings(db, row, property)`: the payment schedule of a composed stay is its plugin's (rule 20), read by the devis schedule, its conversion, the instalment plan and the quote mail |
| `server/src/domains/reservations/utils/datesTaken.js`, `server/src/domains/payments/utils/publicDevisPaymentLink.js`, `server/src/domains/payments/utils/paymentLinkLifecycle.js` | — | T | Rule 10bis: a link is not minted nor paid over a conflict the plugin would refuse at the conversion, and the lifecycle pass withdraws the link of a devis in conflict |
| `server/src/plugins/hourly-resources/scheduler.js`, `server/src/plugins/hourly-resources/schedulingModel.js` | — | T | Pass `forReservationId` so the event's guest app and fiche are exempt (plugin version bump) |
| `server/src/plugins/hourly-resources/outsideOffer.js`, `server/src/plugins/hourly-resources/index.js` | — | T | `resourceBookingOffer.bookingsIn({ from, to })`: the outside bookings (no stay) of the event's days, which refuse the conversion (rule 10) |
| `server/src/domains/reservations/models/reservationsModel.js` | — | T | `validateAvailability` and occupied dates consult stay holds |
| `server/src/domains/reservations/utils/blockedDates.js`, `server/src/domains/reservations/utils/datesTaken.js` | — | T | Website/GVR blocked dates include stay holds |
| `server/src/domains/calendar/models/icalModel.js` | — | T | `exportProperty` exports stay holds as busy events |
| `server/src/domains/calendar/models/calendarModel.js`, `server/src/domains/calendar/controllers/planningController.js`, `server/src/domains/calendar/models/planningAlertsModel.js` | — | T | Draws held properties; one card per occupied property, one « Bloqué » row per blocked-only property (rule 22) |
| `server/src/domains/devis/models/devisModel.js` list, `server/src/domains/reservations/controllers/reservationsController.js` list/search | — | T | « Domaine entier » as property label (rule 23) |
| `server/src/plugins/hourly-resources/occupancyModel.js` | — | T | A hold with an exempt reservation does not block that reservation's guest app and fiche |
| `server/src/domains/finance/models/touristTaxReportModel.js` | — | T | Expands a split stay into one row per property, declared per row (rules 19, 19bis) |
| `server/src/domains/devis/utils/devisPdf.js` | — | T | Per-property table block when the fiche carries a privatization block |
| `server/src/domains/settings/utils/pluginCatalogue.js` | — | T | Catalogue order entry |
| `server/src/database.js` | — | — | (none — plugin migrations) |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/plugins/domain-privatization/index.js` | — | C | Contributions: `reservation.cards`, Devis page action, `settings.integrations` |
| `client/src/plugins/domain-privatization/CompositionCard.jsx` | — | C | The composition card on the fiche: properties, placement, extra beds, price detail |
| `client/src/plugins/domain-privatization/ExtraBedRow.jsx` | — | C | One extra-bed line with inline refusals |
| `client/src/plugins/domain-privatization/PrivatizationSleepingCounter.jsx` | — | C | The one-sentence strip under the page bar (rule 24) |
| ~~`client/src/plugins/domain-privatization/BedStrip.jsx`~~ | — | C | Presentational: the beds of a tile drawn, filled = taken, baby beds rounder (rule 27) |
| `client/src/plugins/domain-privatization/PrivatizationSettings.jsx` | — | C | Deposit/balance defaults |
| `client/src/pages/DevisPage.jsx` | — | T | Slot for « Nouvelle privatisation » |
| `client/src/pages/ReservationPage.jsx` | — | T | Property field reads « Domaine entier » when the privatization block is present; new `reservation.stickyStrip` slot under the page bar |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed** | `PageActionBar`, `Panel`, `QuantityField`, `ArithmeticTextField`, `StatusBadge`, `AttentionCard`, `ResponsiveTable`, `ClientPickerField`, `DateField` | No new look |
| **Created (generic)** | — | — |
| **Specific** | `PrivatizationCard`, `ExtraBedRow`, `BedStrip`, `PrivatizationSleepingCounter` | Tied to this plugin's composition model |

### 4.3 API contract

| Method | Endpoint | Request body | Response | Notes |
|---|---|---|---|---|
| POST/PUT | core `/api/devis`, `/api/reservations` | the usual fiche body + `stayComposition: { plugin:'domain-privatization', properties:[{propertyId, occupied, adults, children, babies}], extraBeds:[{ id?, propertyId, label, beds, adults, children, pricePerPersonNight }] }` | the usual answer | One Save (PageActionBar). The plugin sets `propertyId` (the largest occupied property, ties by name), the party columns, `teens` 0, the default times and `babyBeds` (the babies placed). A refusal is a 400 `{ error, code, field, refusals:[{ field, code, message }] }` with `code ∈ OVER_CAPACITY, UNPLACED, OVER_PLACED, NONE_OCCUPIED, INVALID_EXTRA_BED`; a body naming a plugin that is not live is a 400 `STAY_COMPOSITION_UNAVAILABLE`. A save with no `stayComposition` leaves the stored composition as it is |
| GET | core `/api/devis/:id`, `/api/reservations/:id` | — | the usual fiche + `pluginBlocks['domain-privatization'] = { stayComposition }` (null on any other fiche) | `stayComposition` has the draft's shape above, extra beds with their `id`: the client starts its draft from it |
| POST | `/api/privatizations/quote` | same, unsaved | `{ lines, subtotal, customPrice, accommodationTotal, touristTax[], touristTaxTotal, total, info[], placement:{ adults, children, babies: { party, placed, gapText } }, summary:{ ok, text }, suggestion:{ missing, text, actions[] }|null, tiles:{ properties[], extraBeds[] }, refusals[] }` | Live preview while editing; feeds the counter. With `bookingId` of a saved fiche whose prices still hold (rule 17: an unexpired devis or a reservation, same dates, no `refreshPricingToCurrent`) it replays the stored nights; the past-dates guard only lifts for the dates that fiche already stores. Everything is ready to print. `lines` are `{ key, label, detail, amount, tag }` (`tag ∈ Occupé, Bloqué seulement, Appoint`; `detail` « 2 nuits · saison moyenne · dont 90,00 € pers. sup. » / « 3 pers. × 2 nuits × 35,00 € · sans taxe ») plus `kind`, `propertyId` (and for a property `nights`, `occupied`, `status`; for an extra bed `id`, `people`, `pricePerPersonNight`); `touristTax[]` are `{ propertyId, propertyName, adults, children, teens, babies, share, label, detail, amount }` (`label` « Taxe de séjour — Granja », `detail` « 10 adultes × 2 nuits × 1,20 € » or the percentage reading; `amount` = `share`); the same rows are `quote.composition.touristTax.perProperty` of the core quote; `total` = accommodation (negotiated or subtotal) + tax, options not included; `refusals[]` are `{ field, code, message }`, `field` ∈ `adults|children|babies` (party), `properties`, `properties.<propertyId>[.adults|.babies]`, `extraBeds.<index>` |
| POST | `/api/privatizations/placement` | `{ adults, children, babies, properties:[{ propertyId, occupied?, adults?, children?, babies? }], extraBeds, occupiedFixed?, resetBeds? }` | `{ placed:[{ propertyId, name, occupied, adults, children, babies, maxGuests, maxBabies }], placement, summary, suggestion, tiles, refusals[] }` | Rules 4, 5: unless `occupiedFixed` is true the server chooses which properties are occupied (the fewest that sleep the party, largest capacity first); with `occupiedFixed` a property left out is occupied. Each row may carry the beds typed in its card (`doubleBeds`, `singleBeds`, `babyBeds`; null = untyped): they bound what the property holds (composed-stay-shared-options rule 21); `resetBeds` (« Répartir automatiquement ») ignores them. The `override` (« Ajuster ») is removed (rule 22). The numbers already on the rows stay unless the party changed |
| — | devis convert | — | 409 `PRIVATIZATION_CONFLICTS` `{ error, code, properties:[{ propertyId, propertyName, reservationId, label, startDate, endDate }], resourceBookings:[{ bookingId, resourceId, resourceName, date, start, end, clientName }] }` | Rule 10: refused before the lead property is judged; skipped on the paid-link path (the money is in). Rule 10bis: while it would be refused, the devis' link is not minted (`DATES_UNAVAILABLE`), the public payment is refused, and the lifecycle pass withdraws an open link |
| PUT | `/api/plugins/domain-privatization/settings` | `{ depositPercent, depositDueDays, balanceDaysBefore, extraBedPricePerPersonNight }` | the settings | Rules 20, 26; defaults 30, 7, 30, 35 |

## 5. Data model

Plugin-owned tables (plugin migrations, nothing in `database.js`):
- `privatizations(reservationId PK → reservations.id ON DELETE CASCADE, createdAt)` — the negotiated price is the core `customPrice`
- `privatization_properties(reservationId, propertyId, occupied 0/1, adults, children, babies, price, touristTax, tariffSnapshot, touristTaxDeclaredAt NULL, touristTaxDeclaredRow NULL (JSON, rule 19bis), PRIMARY KEY(reservationId, propertyId))`
- `privatization_property_nights(reservationId, propertyId, date, seasonLabel, pricingMode, price)` — the per-property lock (rule 17)
- `privatization_extra_beds(id, reservationId, propertyId, label, beds, adults, children, pricePerPersonNight)`

**Data impact:** none on existing rows. No existing reservation changes.

## 6. UI / UX

> **Amended 2026-11-29**: the composition card, the tiles, the strip and the option groups are described in [`multi-property-stays.md`](multi-property-stays.md) §6; this section keeps the history.

See the interactive mock-up. Summary:
- Devis page: « Nouvelle privatisation » opens the normal fiche in devis mode with the property field set to
  « Domaine entier » and the `PrivatizationCard` in place of the single-property guest/bed block.
- `PrivatizationCard` (V4): the three party counters, then the suggestion box (rule 26) when beds are missing, then the
  sleeping plan as tiles (rule 27) — one per property (`Occupé` / `Bloqué seulement` switch, beds drawn; no « Ajuster » since
  composed-stay-shared-options rule 22) and one per extra bed (dashed honey border, « Appoint », price, « Modifier »
  opening the line's fields in place, « Retirer ») — then « Ajouter un couchage », then the price detail (rule 16).
  Tiles come from the live quote: without dates the card says « Les dates donnent le plan de couchage ».
  « Répartir automatiquement » hands the choice of the occupied set back to the server. On md+ the card keeps sharing
  the width with the « Résumé tarifaire » column, so the price stays visible beside the input (a full-width card was declined).
- Full-width « Ajouter un couchage » on xs; price detail as label/amount lines.
- The « Annuler le séjour » dialog names the stay « Domaine entier » (`composition.display.propertyLabel`).
- `PageActionBar` unchanged: Save (refused with the reason while rule 7 fails), Cancel, PDF.
- Sleeping strip (rule 24): `PrivatizationSleepingCounter`, one sentence with a success or error mark in a strip stuck
  under the page bar, contributed through the `reservation.stickyStrip` client slot; the whole strip is one ≥ 44 px tap
  target (it scrolls to the plan); the save refusal reason sits under the sentence. Bottom: the existing `StickyTotalBar`,
  unchanged, its sheet carrying the per-property detail.

## 7. Test plan

### Server unit tests
- [x] `domain-privatization-devis-guards-every-property.unit.test.js` — rule 10 (devis guards over every property incl. a « Bloqué seulement » non-lead: closure / held nights of a non-lead property on create and update, privatization and multi; the conversion names a closure; « Transformer en devis »)
- [x] `domain-privatization-pdf-discount.unit.test.js` — rule 16ter (R5-1: PDF rows and TOTAL after « Remise % », the quote route's total)
- [x] `domain-privatization-lead-flip-lock.unit.test.js` — rule 17bis (R5-3: lead flip keeps the lock on a devis and a reservation, preview = save)
- [x] `domain-privatization-timed-options.unit.test.js` — rule 8bis (R5-5, R5-6: event clock, tax base; amended 2026-12-08: each property's own night, summed)
- [x] `composed-stay-solo-parity.unit.test.js`, `composed-stay-surcharge-detail.unit.test.js`, `composed-stay-surcharge-offered-save.unit.test.js`, `composed-stay-beds-conversion.unit.test.js` — the 2026-12-08 amendments (see `composed-stay-solo-parity.md` §7)
- [x] `domain-privatization-placement.unit.test.js` — rules 5, 6, 7, 24 (per-band placement and gaps, babies only on baby beds)
- [x] `domain-privatization-simple-entry.unit.test.js` — rules 4, 5, 24, 26, 27 (fewest properties, babies forcing a property, adjustment, strip sentence, suggestion priced from the setting, tiles)
- [ ] `domain-privatization-pricing.unit.test.js` — rules 13–18 (seasons across the dates, extra beds, tax per property, no tax on extra beds or blocked-only)
- [x] `domain-privatization-holds.unit.test.js` — rules 9–12 (fiche refusal, website, iCal export and import, calendar, resource exemption; 16 tests)
- [x] `domain-privatization-tourist-tax-report.unit.test.js` — rules 19, 19bis
- [x] `composed-stay-tax-declared-change.unit.test.js` — rule 19bis (declared part kept, complement row per property, fall, rate change, Σ rows; 6 tests)
- [x] `domain-privatization-save.unit.test.js` — rules 3, 5–8, 17, 25 (columns, refusals per field, stored composition, fiche block)
- [x] `domain-privatization-conversion.unit.test.js` — rules 10, 10bis, 17
- [x] `domain-privatization-stored-conflict.unit.test.js` — rule 29 (paid conversion and « Rétablir » judge every property)
- [x] `domain-privatization-cot-stock.unit.test.js` — rule 30 (baby-bed stock)
- [x] `domain-privatization-scoped-cots.unit.test.js` — rule 30 (stock judged over the composition's scoped stocks)
- [x] `domain-privatization-pooled-cots.unit.test.js` — rule 30 (the cot stock is pooled over the composition: 0 + 2 babies on two stocks of 1)
- [x] `domain-privatization-held-stock.unit.test.js` — rule 30 (devis conversion and « Rétablir » judge the composition's cot stock)
- [x] `domain-privatization-plain-to-privatization.unit.test.js` — rule 32 (a plain stay turned into a privatization is judged on every property)
- [x] `domain-privatization-added-property.unit.test.js` — rule 32 (a property absent from the stored composition is stripped, not judged)
- [x] `domain-privatization-save-without-composition.unit.test.js` — rule 31 (stored rows follow a save without composition)
- [x] `domain-privatization-flip-occupied.unit.test.js` — rule 32 (blocked-only → Occupé judged again)
- [x] `domain-privatization-schedule.unit.test.js` — rules 20, 25
- [x] `domain-privatization-held-conflict-flags.unit.test.js`, `domain-privatization-occupancy-hint.unit.test.js` — rules 12, 12bis
- [x] core `plugins-privatization-deactivation-blocker.unit.test.js` — rule 1 (PRIVATIZATIONS_UPCOMING)
- [x] `domain-privatization-planning-lists.unit.test.js` — rules 21–23
- [x] `domain-privatization-mail-naming.unit.test.js` — rule 21 (mail naming FR/EN)
- [x] `domain-privatization-pdf-english.unit.test.js` — rule 21 (English devis PDF words supplied by the plugin)
- [x] `domain-privatization-pdf-fold.unit.test.js` — rules 21bis, 21ter (no status badge, blocked-only properties folded into the forfait, negotiated designation, no forfait on the fiche)
- [x] `domain-privatization-upcoming-sends.unit.test.js` — rule 23 (« Emails à envoyer », history, guest-sequence simulation, manual-compose picker, « Quand ? » example)
- [ ] core `stay-composer-pipeline.unit.test.js`, `stay-holds-consumers.unit.test.js` — the SDK seams with a fake plugin
- [ ] Vitest `PrivatizationCard.placement.test.jsx`, `PrivatizationSleepingCounter.sentence.test.jsx`
- [x] E2E `e2e/specs/plugins/domain-privatization.spec.js` — create, place, accept, website blocked, new fiche refused, cancel (runs in the serial `plugin-toggles` project: it closes every property)
  - 2026-12-17: every step behind the placement + preview round trip waits for what that answer brings (the bed field, the tile's counters, the counter's sentence) with one 20 s budget, never the 5 s default; and each test deletes, passed or failed, the stay it left confirmed on the shared window, so the file runs again on a reused base.

### Manual UI verification
- [ ] Create a privatization devis on phone (≤600) and desktop; placement refusals; PDF
- [ ] Accept it; check website availability, iCal export of a blocked-only property, bath slots from the site and from the event's guest app
- [ ] Cancel; every block lifts

## 8. Out of scope

- Linen counts per property for a privatization (later; the linen plugin keeps reading the fiche as today).
- A privatization of only part of the domain (that is a group booking, a different feature).
- Publishing privatizations on the website (requests come by phone/e-mail).
- Pushing closures to the platforms other than through iCal.

## 9. Open questions

None open.

- Resolved 2026-11-28 (A1): each property is priced at its `maxGuests` (rule 13).
- Resolved 2026-11-28 (A2): minimum nights and changeover are information only (rule 15).
- Resolved 2026-11-28 (A3): an extra bed belongs to a property (rule 6).
- Resolved 2026-11-28 (A4): one planning row per blocked-only property (rule 22).
- Resolved 2026-11-28: party in three bands (adults, children 2–17, babies < 2) and a sleeping counter (rules 5, 7, 24).
- Resolved 2026-11-29: baby beds billed as usual (rule 25); a paid link is refused over a conflict (rule 10bis); « Déclaré » per property row (rule 19bis); one core Save with `stayComposition`, no parallel create/update endpoints.
- Resolved 2026-11-28: the counter sits in a strip under the page bar; the bottom stays the existing « Total du séjour » bar, reused (rule 24).
- Resolved 2026-11-28: all properties are always included and blocked; selection = occupied or blocked only.
- Resolved 2026-11-28: extra beds are free lines per devis, not a catalogue.
- Resolved 2026-11-28: one fiche for the event.
- Resolved 2026-11-28: resources booked from the event's guest app like a normal stay.
