# Grouped platform listings — one platform listing that sells several properties, booked as a composed fiche

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/grouped-platform-listings` |
| **Created** | 2026-12-27 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary** | `docs/specs/grouped-platform-listings.html` |

---

## 1. Context

The owner publishes new listings on the platforms (Airbnb, Booking, …) that sell **several properties at once**: La Granja, its annexe and the billard, as one
listing for 14 to 16 guests. Each of these properties keeps its own listing.

GuestFlow ties every iCal calendar to **one** property (`ical_sources.propertyId`, unique per `(propertyId, platformKey)`), and the export link is per property:

- the grouped listing's iCal URL has nowhere to go (on La Granja it clashes with La Granja's own calendar of the same platform), and a stay imported from it would hold
  La Granja only;
- nothing publishes a calendar for the grouped listing: when only the annexe is booked, the grouped listing stays on sale.

A stay of several properties already exists: the **composed fiche** of the `domain-privatization` plugin (mode `multi`, `multi-property-stays`), which prices,
places, cleans and taxes each property and **holds** every other property through `ctx.stayHolds` — read by the iCal export of each property, the import's conflict
and Booking echo checks, the availability of the fiche and the site, the planning, dates taken and payment links. But a composed fiche is **direct only**
(`multi-property-stays` rule 4, amended 2026-12-09) because its money had no platform path. The code survey of 2026-12-27 lists what a platform composed fiche gets
wrong today: the per-property prices ignore the platform statement that pins the total, a percentage tourist tax is computed on tariff nights instead of the pinned
base, guests added after the statement are never charged, the deposit schedule becomes the plugin's, the intake plugins cannot change the party, Booking's teens are
lost, Airbnb's cleaning fee is counted twice, the statement's options adjustment ignores the property of a line, the fiche hides the « Plateforme » card, and the
composition preview prices as direct.

Owner decisions (2026-12-27): a grouped-listing booking is a **composed fiche** (price, options and tourist tax per property); a listing's properties cannot change
while a stay from it is upcoming; grouped listings are managed in **Paramètres › Plateformes**.

## 2. Goal

The operator declares a grouped listing once in Paramètres › Plateformes. A booking of it on a platform becomes a composed fiche of its properties, priced from the
platform statement and taxed property by property; it holds every one of these properties everywhere, and a booking of any of them closes the grouped listing on the
platforms.

## 3. Functional rules

### The grouped listing

1. A **grouped listing** (« annonce groupée ») groups **at least two** properties that platforms sell as one listing. It has a name (required, at most 80 characters,
   unique, case ignored), a **lead property** (one of its properties; it files the fiches) and its own iCal export link. A property may belong to several listings.
2. Its capacity is the sum of its properties' `maxGuests` (and `maxBabies`), shown for information only (`platform-stays-always-saveable`).
3. Grouped listings are managed in **Paramètres › Plateformes**, in a card « Annonces groupées » below the platform tables: create, rename, change the properties or the
   lead, delete, the export link (copy, regenerate), and one calendar line per platform. The « Plateformes & iCal » tab of each member property shows a read-only line
   « Fait partie de l'annonce groupée « <nom> » » linking to that card.
4. Per platform, a grouped listing has at most one iCal import URL. A listing calendar line has the same settings and actions as a property's calendar line: tourist-tax
   mode, « séjours en CLOSED », disable, stop, sync, remove, status line (`platforms-and-ical-rework`, `ical-import-hardening`, `lodgify-decommission` rule 16). A
   platform's global settings stay the platform's.
5. The **properties and the lead** cannot change, and the listing cannot be deleted, while a stay imported from one of its calendars is ongoing or upcoming
   (`kind = 'reservation'`, `endDate >= today`): 409 `LISTING_HAS_UPCOMING_STAYS` « Des séjours à venir viennent de cette annonce : ses logements ne peuvent plus
   changer. ». Its name and calendar URLs can always change. Once deleted, its past fiches stay as they are.
6. Validation, server side (400, field named): `LISTING_NAME_INVALID` (empty or over 80), `LISTING_NAME_TAKEN`, `LISTING_TOO_FEW_PROPERTIES` « Une annonce groupée
   réunit au moins deux logements. », `LISTING_PROPERTY_UNKNOWN`, `LISTING_LEAD_NOT_MEMBER`.
7. A listing calendar syncs only while the `domain-privatization` plugin is live; otherwise its sync answers, on its status line, « Le module Privatisation est
   désactivé : cette annonce ne peut pas être importée. » and imports nothing (an import that could not hold the other properties would sell them twice).

### Import: a booking of the grouped listing

8. A new event of a listing calendar creates a reservation through the existing sync engine (client, platform, number, mapping, notifications, the anti-overbooking
   contract `ical-anti-overbooking` in full), then **composes it** as a fiche of mode `multi` over every property of the listing, through the same core save as a fiche
   (`performUpdate` with a `stayComposition`, as the SDK's core services do), in the sync's transaction. Its `propertyId` is the listing's lead. The party of the feed
   (1 adult when the feed gives none) is placed automatically (`placement.propose`, `spread`). Each property's cleaning is carried as an offered line, the
   listing's price holding it (`grouped-listing-price-grid` rule 13).
9. Composing at import is not an operator edit: the stay stays pristine (`icalSyncLocked = 0`). A date change from the feed on a pristine composed stay re-runs the
   composition over the new dates; on a locked one it follows the drift paths (rule 13).
10. A new or moved event of a listing calendar is judged against **all the listing's properties**: their stays from any other origin, their holds (except those of this
    calendar's own stays) and their closures. An overlap creates the stay flagged in conflict (`bookingConflictAt`), never dropped (`ical-import-hardening` rule 3).
    An event entirely inside closures that the listing export publishes is the closure's echo and is skipped (`lodgify-decommission` rule 17). On a Booking listing
    calendar the echo cover also takes, over the listing's properties, the recent tombstones of the other owners (`lodgify-decommission` rules 6-8, 14).
11. Matching never pairs a listing calendar with a calendar outside that listing: the takeover (`lodgify-decommission` rules 1-3) and the cross-platform de-dup
    (`ical-import-hardening` rule 15) consider only stays of calendars of the same listing (or of none, for a property's own calendars). A stay sold both on the grouped
    listing and on La Granja alone stays two fiches, both flagged.
12. The composed fiche holds every other property of the listing (`domain-privatization` rule 9), so each property's export publishes it and closes the property's own
    listings; a stay imported on a member's own calendar over it is flagged in conflict, one typed on a fiche or the site is refused as any overlap.
13. A date change of a locked listing stay is applied by itself only when the new nights are free on **every** property of the listing (`ical-date-change-auto-approval`
    rule 1); otherwise it waits for approval as today. A cancellation follows `ical-cancellation-approval` unchanged.

### A composed fiche on a platform (amends `multi-property-stays` rule 4)

14. A composed **reservation** may carry a platform channel (any channel, counts-as-direct included). A composed **devis** stays direct (`DEVIS_DIRECT_ONLY`). Rule 4's
    refusal `COMPOSED_STAY_DIRECT_ONLY` now answers a devis only; the devis conversion keeps its own guard.
15. **Price.** On a platform, the platform statement pins the accommodation as on any platform stay (`platform-host-statement-and-commission-vat`). The pinned rent is
    **split over the properties in proportion to their tariff prices for the stay** (the composer's per-property prices), through the same path as a negotiated price
    (`negotiatedShares`): the per-property lines on the fiche and the PDF, the stored `privatization_properties.price` and the nights follow, and their sum is the pinned
    rent to the cent (rounding remainder on the last property). Before the statement is typed, the parts keep their tariff prices.
16. **Tourist tax.** The platform's tax mode applies to the whole stay (it is the platform's or the calendar's, `platformTaxMode`). Each property's tax is computed on
    the people placed there, and for a percentage mode on **its share of the pinned rent** (rule 15), never on its tariff nights. Withheld tax, the report split per
    property (`domain-privatization` rule 19, platform-remitted stays included) and the freeze work as today.
17. **Added guests.** Guests added after the statement (`platform-extra-guest-complement`) are charged on a composed stay too: the complement is, property by property,
    the surcharge of the live party less that of the party paid on the platform, summed; their tourist tax follows the platform mode. The composed-stay exclusions of
    the « sold party » and « held solde » paths are removed.
18. **Schedule.** A composed stay on a platform takes the platform's deposit and payout rules (`platform-deposit-toggle`, `platform-payout-due-date`), never the plugin's
    own schedule.
19. **Commission, finance, accounting.** Commission, payout, `sejourNetTotal` and the accounting export stay fiche-level, labelled with the lead, as for a direct composed
    stay.
20. **Statement options.** The options adjustment of the statement (`platformOptionsAdjustment`) matches a line by its `lineId` and `propertyId`; an option it adds is
    added on the lead property; ticking « offert » on one property's line leaves the same article on the other properties alone.
21. **Party changes without a composition.** A save of a composed fiche that changes the party but carries no `stayComposition` (an intake plugin, the SAS) re-places the
    party automatically on the stored properties, unless the placement is by hand (`placementByHand`), which keeps today's refusal. On a platform stay a property may
    have nobody placed (the feed often says 1 adult): it is still held and cleaned; the `EMPTY_PROPERTY` refusal stays for direct stays.
22. **Intake plugins.** Booking's teens are counted as children on a composed fiche. Airbnb's cleaning fee never adds a stay-level cleaning line on a composed fiche (each
    property already carries its own cleaning): it goes to the statement's options amount.
23. **The fiche.** A composed fiche on a platform shows the « Plateforme » card and the « Paiement plateforme » block like any platform stay; the composition preview prices
    with the fiche's channel. A fiche imported from a grouped listing shows under its title « Annonce groupée « <nom> » » (the server sends
    `icalListing: { id, name }`, null otherwise).

### Export: the grouped listing's calendar

24. The listing's export link (`GET /api/ical/export/:token`, same shape and privacy as a property's, `ical-export-guest-privacy`) publishes the listing as taken whenever
    **any** of its properties is taken: their stays, the holds on them (the listing's own fiches included) and their closures (`ical-export-closures`), one event per range.
25. Serving it refreshes the export snapshot of each of its properties, so a range that leaves the feed leaves a tombstone for the Booking echo filter
    (`lodgify-decommission` rule 7).

**Edge cases:**
- A listing calendar disabled or stopped → it no longer imports; its fiches keep their composition and holds.
- A listing fiche cancelled in GuestFlow → its holds go (plugin rule 10), the properties' and the listing's exports free the nights, tombstones follow.
- A member property deleted → its membership goes (`ON DELETE CASCADE`); under two properties the card says « Moins de deux logements : cette annonce ne bloque plus rien. »
  and its calendars stop importing; deleting the lead deletes the listing and its calendars (cascade), like a property's calendars.
- Two listings sharing La Granja → a fiche of one holds that one's properties; the other's export is busy through La Granja (rule 24).
- The operator edits a listing fiche (adds a property, changes the party by hand) → it is an ordinary composed fiche from then on (locked for the sync, `icalSyncLocked = 1`).

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| schema | `server/src/schema.sql` | T | Tables `ical_listings` (id, name, leadPropertyId → properties ON DELETE CASCADE, icalToken UNIQUE, timestamps) and `ical_listing_properties` (listingId, propertyId, PK both, cascades); `ical_sources.listingId` (NULL → ical_listings ON DELETE CASCADE); unique index `uniq_ical_sources_property_platform` on `(propertyId, platformKey, ifnull(listingId, 0))` |
| migration | `server/src/migrations/icalListingsMigration.js` | C | Idempotent boot migration: tables, column, index rebuild; existing rows keep `listingId = NULL` |
| db | `server/src/db/bootstrap.js` | T | Runs the migration; wires the listing reads into the reservations' calendar port |
| models | `server/src/domains/calendar/models/icalListingsModel.js` | C | Listing CRUD, validation, lock (rules 1-6), membership, token, `listingOfSource`, `ofReservation` (rule 23) |
| models | `server/src/domains/calendar/models/propertyIcalModel.js` | T | Listing calendar CRUD; property queries skip `listingId IS NOT NULL`; plugin-live guard (rule 7); compose after create / re-compose on a date change (rules 8-9); judge all members (rule 10); scoped takeover and cross de-dup (rule 11) |
| models | `server/src/domains/calendar/models/icalListingSyncModel.js` | C | What the sync asks of a listing's calendar: the properties it judges, the plugin-live refusal (rule 7), the composition of an imported stay through the core save (`autoPlace` in the body, only a placement request; `syncOwned`, an internal `performUpdate` option that also skips the plugin availability refusal — never a body field) |
| models | `server/src/domains/calendar/models/icalModel.js` | T | Token → property or listing; `exportListing` (rule 24) refreshing the members' snapshots (rule 25) |
| models | `server/src/domains/calendar/models/icalDateDriftModel.js` | T | `applyIfFree` judges every member of a listing stay (rule 13) |
| models | `server/src/domains/calendar/models/platformsModel.js`, `server/src/domains/calendar/models/catalogueCalendarReadsModel.js`, `server/src/domains/calendar/models/activeIcalSourcesModel.js`, `server/src/domains/calendar/models/readViews.js` | T | Per-property lists ignore listing calendars; auto-sync runs them; published views carry `listingId` and the new tables |
| controllers / routes | `server/src/domains/calendar/controllers/icalListingsController.js`, `server/src/domains/calendar/routes/icalListings.js`, `server/src/index.js` | C/T | `/api/ical-listings` endpoints (§4.3), `canManage` |
| controllers | `server/src/domains/calendar/controllers/icalController.js` | T | Export serves a listing token |
| ports | `server/src/domains/reservations/ports/calendar.js`, `server/src/domains/calendar/models/stayCalendarReadsModel.js` | T | `listingOfReservation(db, id)` |
| models | `server/src/domains/reservations/models/reservationsDetailsModel.js` | T | `icalListing` in the fiche payload (rule 23) |
| models | `server/src/domains/reservations/models/pricingInputModel.js` | T | Platform schedule kept on a composed stay (rule 18) |
| utils | `server/src/domains/pricing/utils/pricing/steps/extraGuests.js`, `server/src/domains/pricing/utils/pricing/steps/touristTax.js`, `server/src/domains/pricing/utils/pricing/steps/platformPrice.js` | T | Pinned rent handed to the composer as share base (rule 15); percentage base per share (rule 16); added guests per property (rule 17) |
| controllers / utils | `server/src/domains/reservations/controllers/reservationsUpdateController.js`, `server/src/domains/reservations/utils/staySeams.js`, `server/src/domains/devis/models/devisModel.js` | T | `performUpdate({ syncOwned })` keeps the stay pristine (rule 9); the seam passes the caller's `{ kind: 'devis' }` to the plugin so the channel refusal answers a devis only (rule 14) |
| utils | `server/src/domains/reservations/utils/platformOptionsAdjustment.js`, `server/src/domains/reservations/utils/platformStatementOptions.js`, `server/src/domains/reservations/utils/staySeams.js` | T | Options adjustment by line and property (rule 20); conversion guard kept for devis (rule 14) |
| plugin | `server/src/plugins/domain-privatization/save.js`, `server/src/plugins/domain-privatization/pricing.js`, `server/src/plugins/domain-privatization/placement.js`, `server/src/plugins/domain-privatization/conversion.js`, `server/src/plugins/domain-privatization/privatizationController.js` | T | Channel refusal for devis only (14); shares of the pinned rent and per-property surcharge of the paid party (15, 17); re-placement without composition, empty property allowed on a platform (21); lead kept on the listing's lead (8); preview priced with the channel (23) |
| plugin | `server/src/plugins/booking-intake/intakeService.js`, `server/src/plugins/airbnb-intake/intakeService.js` | T | Teens as children; no stay-level cleaning on a composed fiche (rule 22) |
| tests | see §7 | C/T | |

`docs/architecture/model.mjs`: the new files mapped; `ical_listings` and `ical_listing_properties` owned by the calendar domain. `versions.d/` fragments for
`domain-privatization`, `booking-intake`, `airbnb-intake` (and `sdk` if a seam changes). Changelog fragments `added` and `migration`.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| pages | `client/src/pages/settings/PlatformsSettingsPage.jsx` | T | Renders the « Annonces groupées » card |
| components | `client/src/components/GroupedListingsCard.jsx` | C | Listings: name, property chips, capacity, export link, calendar lines, actions; empty state |
| components | `client/src/components/GroupedListingDialog.jsx` | C | `FormDialog` create/edit: name, properties (checkboxes with capacity), lead; server refusals on their field |
| components | `client/src/components/PlatformCalendarLine.jsx` | C | The calendar line extracted from the property tab, shared with the listing card |
| components | `client/src/components/property/PropertyPlatformsTab.jsx` | T | Uses `PlatformCalendarLine`; read-only membership line (rule 3) |
| components | `client/src/components/reservation/StaySection.jsx` | T | « Plateforme » card shown on a composed fiche (rule 23); listing line |
| services | `client/src/services/calendarApi.js` | T | `/api/ical-listings` calls |

Mobile: one listing per block, actions at the bottom full width (thumb rule); dialog `fullScreen` under `sm`; the platform tables keep their cards on mobile.

### 4.3 API contract

- `GET /api/ical-listings` → `[{ id, name, leadPropertyId, properties: [{ id, name, maxGuests, maxBabies }], capacity: { guests, babies }, upcomingStays, exportUrl, sources: [<property calendar line shape>], addablePlatforms: [{ platformKey, platformLabel }] }]` — `sources` holds the listing's configured calendars only; `addablePlatforms` the platforms it may still add, own channels excluded (they have no feed).
- `POST /api/ical-listings` `{ name, leadPropertyId, propertyIds }` → 201 · `PUT /api/ical-listings/:id` · `DELETE /api/ical-listings/:id` → 204 / 409 (rule 5).
- `PUT /api/ical-listings/:id/sources/:platformKey` `{ url, touristTaxCollection, feedMarksStaysClosed, disabled }` · `DELETE …/sources/:platformKey` · `POST …/sources/:platformKey/sync` · `POST /api/ical-listings/:id/regenerate-token`.
- `GET /api/ical/export/:token` serves a property or a listing. `GET /api/properties/:id/ical-listings` → memberships for the property tab.

## 5. Data model

See §4.1. No existing row changes meaning (`listingId` NULL; the unique index keeps every existing pair distinct). The amended rule 4 changes no stored fiche.

## 6. UI / UX

Interactive summary: `docs/specs/grouped-platform-listings.html`. Card « Annonces groupées » (`sectionHeader`) in Paramètres › Plateformes: one block per listing
(name, property chips with « principal », « 16 personnes », export link, calendar lines), « Nouvelle annonce groupée » (outlined). Empty state « Aucune annonce
groupée. ». Composed fiche unchanged apart from the « Plateforme » card and the listing line.

## 7. Test plan

### Server unit tests (one file per subject)
- `grouped-listings-crud.unit.test.js` (8 tests) — rules 1-6: create, edit, refusals, lock, delete, cascades, unique index beside a property calendar, the boot migration of a database that predates the listings.
- `grouped-listings-import.unit.test.js` (5 tests) — rules 7-9, 12: plugin-off refusal; import composes a `multi` fiche on the lead, pristine, holds on members; date change re-composes.
- `grouped-listings-conflicts.unit.test.js` (5 tests) — rules 10, 11, 13: conflict on any member's stay, hold, closure; closure echo; Booking cover; no takeover nor cross de-dup with the lead's own calendar; auto-applied date change only when free everywhere.
- `grouped-listings-export.unit.test.js` (6 tests) — rules 24-25, 23: listing feed busy when any member is, privacy, one event per range, tombstones; each member's feed publishes the fiche; fiche payload `icalListing`.
- `composed-platform-pricing.unit.test.js` (plugin tests, 12 tests) — rules 14-19: platform channel accepted on a reservation, refused on a devis; pinned rent split by tariff shares to the cent; percentage tax per share; added-guest complement per property; platform schedule; commission and net total fiche-level.
- `composed-platform-intake.unit.test.js` (plugin tests, 8 tests) — rules 20-22: options adjustment by line and property; re-placement without composition (refused by hand); Booking teens; Airbnb and Gîtes de France cleaning. The empty property on a platform (rule 21) is covered by `grouped-listings-import.unit.test.js`.
- Updated: `composed-stay-direct-only.unit.test.js` (a composed reservation keeps a platform channel, a devis does not; 12 tests), `composed-stay-legacy-channel.unit.test.js` (unchanged: the devis conversion guard stays), `db-hygiene.unit.test.js` (the iCal source index now lives in `schema.sql` and the boot migration, not in the hygiene catalogue). `property-ical-sync.unit.test.js` and `property-ical-dedup.unit.test.js` pass unchanged.

### Client (Vitest)
- `GroupedListingsCard.test.jsx` (5 tests) — list, empty and under-two states, export link copy, create refusal on its field, 409 on delete; `PropertyPlatformsTab.listing-membership.test.jsx` (2) — the membership line; `StaySection.reading-mode.test.jsx` updated (« Plateforme » shown on a composed platform fiche); `CompositionCard.platform-channel.test.jsx` (2 tests) — the preview carries the fiche's channel and statement.

### Manual UI verification
- Paramètres › Plateformes at 390 px, 900 px, 1240 px: create « Granja & dépendances », add an Airbnb URL, sync a sample feed; open the fiche: composed, three properties, statement typed → per-property prices sum to the pinned rent; holds on the annexe and the billard in the planning.

## 8. Out of scope

- Creating the listings on the platforms and their tariffs (`platform-tariff-rollout`); channel manager or API push — iCal stays the only link, so two sales made
  within a platform's reading delay are flagged, not prevented.
- A grouped listing on the website.
- A privatization (mode `privatization`) imported from a platform: a listing composes mode `multi` only.

## 9. Open questions

### Resolved
- 2026-12-27 — Shape of a listing fiche: composed fiche (owner). Composition locked while upcoming stays: refused (owner). Management: Paramètres › Plateformes (owner). Split of the pinned rent: in proportion to the properties' tariff prices (owner, recommended option; rule 15).
