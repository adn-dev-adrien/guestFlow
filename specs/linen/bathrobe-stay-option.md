# Bathrobe (peignoir) as a stay option and a laundry type

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/bathrobe-stay-option` |
| **Created** | 2026-12-03 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

Bath linen (`autoOptionType = 'bathroom_linen'`) is sold per person on a stay, offered at the arrival SAS,
named in the J-7 and J-2 emails, counted at the laundry and deducted from the stock. Adrien wants the
bathrobe to work the same way, everywhere bath linen is proposed.

A bathrobe already exists for the nordic bath: an article « Peignoir », priced per unit, is the
« équipement par personne » of the bath resource
([per-person-equipment.md](../resources/per-person-equipment.md)). That article cannot carry a
per-person price (rule 1 of that spec), hence a count of units; its stay lines follow the session counts by delta (rule 20), and
none of its bathrobes reaches the laundry or the stock.

## 2. Goal

A guest can take bathrobes for the stay wherever bath linen is offered, and every bathrobe handed out is
followed at the laundry and in the stock.

## 3. Functional rules

### 3.A One article, two prices

*(Decided by Adrien on 2026-12-03: one article and one stock for the stays and the nordic bath.)*

1. The bathrobe is **one catalogue article**, the one the bath already uses as its « équipement par
   personne ». It stays priced per unit (`per_stay`, family `fixed`): one unit = one bathrobe. It is typed
   by the operator's choice (`countsAsBathrobe = 1`, switch « Peignoir » in the « Linge » section of the option editor, listed for every option while the `linen` plugin is on — `specs/options/option-day-evening-prices.md` rule 11), never by
   its title. `autoOptionType = 'bathrobe'` follows the switch; one article at most carries it. An install
   without it has no bathrobe and nothing changes. No seed.
2. **Two prices, with the existing per-property price**: the price on the property (5 € on the gîte and on
   L'Estiva) is what a hosted guest pays, for the stay and for the bathrobes of their bath sessions; the
   article's base price, unchanged, is what an outside bath customer pays
   ([per-person-equipment.md](../resources/per-person-equipment.md) rule 3 is amended: a hosted guest pays
   the property's price).
3. The operator links the article to the gîte and L'Estiva; nothing shows elsewhere.

### 3.A bis The count

4. Taking the article pre-fills the count with **adults + teens** of the reservation: neither children nor
   babies. It can be lowered or raised, from 1 up to `max(party, property capacity)`; 0 is removing it. A
   party with no adult or teen pre-fills 1. The server computes the default (a line sent without a count).
5. **An untouched count follows the party**; a typed count stays as typed and, when the party changes, is
   flagged like any typed count (`typedCountAlerts`, 409 `TYPED_COUNTS_STALE`).
   `reservation_options.countFollowsParty` holds which. Never changed by itself: a line sold at arrival
   (its floor stands) or a locked fiche.
6. **Bath linen gets the same adjustable count**, with its default unchanged (adults + teens + children):
   `cardPersons`, already on the fiche
   ([non-card-option-served-persons.md](../options/non-card-option-served-persons.md)), is opened to the
   website, the guest app and the arrival SAS. Same bounds, same follow rule.
7. The count is editable on the reservation fiche (create, edit, quote, mid-stay note), in the arrival SAS,
   and in the guest app (the website: bath linen only, rule 20). Prices and bounds come from the server.
7bis. The fiche's row holds stay bathrobes + the sessions' managed bathrobes (per-person-equipment rule
   20). Rules 4-5 govern the stay part only; the field shows the stay part, with the sessions' part beside
   it (« + 3 pour le bain »). A session's counter still starts at 0, even if the stay has bathrobes.

### 3.B Where guests and the team see it

20. Website (booking drawer, quote), guest-app shop, reservation fiche, devis PDF, invoice and reports read
   the catalogue: the option appears once its properties are set (and « Vendu dans l’app » for the app).
   No code names the bathrobe there. Tests pin the site projection and the shop. **Exception (2026-12-18):
   the lodging tunnel of the website never offers the bathrobe** — it is sold with the bath, at the arrival SAS
   and in the guest app. `publicSelectableOptions` leaves out every `countsAsBathrobe` option: not listed by
   `GET /properties/:id/options`, refused by `POST /quote` and `POST /booking-requests` (422), absent from
   the quote's `optionCounts`.
8. **Arrival SAS** — the « Linge de toilette » step becomes « Linge de toilette et peignoirs » when both are
   offerable. One page, one row per article: price, add toggle and, once added, a − n + count; then
   « Continuer ». Only one offerable: that article alone, same row. None offerable: no step.
9. The bathrobe is offerable when the option is linked to the reservation's property, is not archived, is
   not on the fiche already, and its price for the stay is above 0. A row the SAS itself added stays
   offerable, so it can be undone.
10. The bathrobe is the third SAS upsell (`bathrobe`, next to `cleaning` and `bathLinen`): same tri-state
   answer (`bathrobeAdded`; absent = untouched) plus a count (`bathrobeCount`, `bathLinenPersons`), same « offert » reference, same routing to the arrival
   complement, the same recap, frozen-complement, reopen and history behaviour. The plugin `linen` off
   hides it, as it hides bath linen, and an existing SAS row is then left untouched.
11. **Departure SAS** — the missing-items list is operator-managed (`linen_priced_items`, family
    « Serviettes »). A « Peignoir » item is added there by the operator; the step reads
    « Serviettes, peignoirs et draps » and the family in Réglages « Serviettes et peignoirs ».
11bis. **Emails** (J-2 only, decided 2026-12-03) — new typed role `bathrobes`:
    - J-2: when booked, one confirmation line (`booked.bathrobes`), orderable with the others
      (`confirmationOrder`; absent from a stored order → at the end).
    - Included by default, or only on bath sessions: no line.
    - The text is editable on the texts page, FR and EN.

### 3.C Laundry and stock

12. `bathrobe` is the eighth linen type (towel family). Key `bathrobes` in the laundry blocks.
13. A stay contributes its stay bathrobes (row units minus the units managed by its sessions), dirty at
    departure. Offered units count. An internal default counts adults + teens. SQL windows and the stock
    engine give the same figure.
14. The bathrobe counts on « À apporter », « À récupérer », « Encore à la blanchisserie », the available
    stock line, manual additions and removals, extra trips (early pick-up, per-type quantities), skipped
    trips, and the shortage alert (« peignoirs »).
15. Stock « Peignoirs » (`towelStockBathrobe`, 0–999, 0 = not tracked) on the linen stock page, in the card
    renamed « Serviettes et peignoirs ».
16. On one line, the laundry reads « 3 grandes · 3 petites · 2 tapis · 4 peignoirs ».

### 3.D The bathrobes of bath sessions

17. Stays and sessions share one stock. Each live session of a resource whose equipment is the bathrobe
    article hands out its count (per-person-equipment rule 22: hosted = typed, outside = people): out on
    the session's date, dirty at the end of that day. No extra switch.
18. `hourly-resources` declares these counts through an SDK hook; `linen` reads it and names no resource.
    Plugin absent or off: no session bathrobe.
19. A bathrobe is counted once: the sessions' units of the fiche's row are never counted as stay bathrobes.
    Units sold at the arrival SAS on a session (rule 20) are session units. A bathrobe sold alone on a
    visit counts on the visit's date.

**Edge cases:**
- Plugin `linen` off → the option is still sold; the laundry, stock and SAS linen steps are absent.
- Existing reservations, trips and stocks → figures unchanged, bathrobe = 0.
- Stay with bathrobes that also books the bath → the session count stays typed by the operator (0 by default).
- Session cancelled or moved → its bathrobes leave or follow it.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/src/database.js` | `server/src/database.js`, `server/src/schema.sql` | T | `options.countsAsBathrobe`, `reservation_options.countFollowsParty` |
| `server/src/domains/pricing/utils/` | `server/src/domains/pricing/utils/pricing/steps/extras.js`, `server/src/domains/reservations/utils/sessionEquipment.js`, `server/src/domains/catalogue/utils/lineInputBounds.js`, `server/src/domains/reservations/utils/reservationEngineInput.js` | T | Default count, follow rule, stay part vs sessions part |
| `server/src/plugins/website-booking/`, `server/src/plugins/guest-app/` | input validation, projections, shop, order | T | Count of bathrobes and of bath-linen persons |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/stayContentContext.js`, `server/src/domains/reservations/utils/stayTextCatalogue.js` | T | Role `bathrobes`, the J-2 text |
| `server/src/domains/catalogue/models/` | `server/src/domains/catalogue/models/optionsModel.js` | T | CRUD of the two columns |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | Upsells generalised from two names to one list (`cleaning`, `bathLinen`, `bathrobe`) |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/bookingLinesModel.js`, `server/src/domains/calendar/models/propertyIcalModel.js` | T | The flag joins the linen option columns |
| `server/src/domains/emails/models/`, `server/src/domains/emails/controllers/` | `server/src/domains/emails/models/emailMentionsModel.js`, `server/src/domains/emails/controllers/emailMentionsController.js` | T | `bathrobes` in the confirmation order and preview |
| `server/src/plugins/sas/` | `server/src/plugins/sas/controller.js`, `server/src/plugins/sas/sasFlags.js`, `server/src/plugins/sas/sasAudit.js` | T | Offer, flag, offered reference, history |
| `server/src/plugins/linen/` | `server/src/plugins/linen/laundryModel.js`, `server/src/plugins/linen/laundryTripLedger.js`, `server/src/plugins/linen/linenInventory.js`, `server/src/plugins/linen/linenInventoryModel.js`, `server/src/plugins/linen/manualAdditionsModel.js`, `server/src/plugins/linen/extraTripsModel.js`, `server/src/plugins/linen/settings.js`, `server/src/plugins/linen/migrations.js`, `server/src/plugins/linen/shortageController.js`, `server/src/plugins/linen/planningController.js` | T | Eighth type, session source |
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/index.js`, `server/src/plugins/hourly-resources/equipment.js` | T | Hook « bathrobes handed out per day » |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/createContext.js` | T | Hook contract, SDK minor bump |

Plugins touched (`linen`, `sas`, `hourly-resources`, `website-booking`, `guest-app`, WordPress connector): version bump, French changelog, « Demande le SDK … ».

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `client/src/pages/options/` | `client/src/pages/options/OptionEditorPanel.jsx`, `client/src/pages/options/OptionSpecialSections.jsx`, `client/src/pages/options/optionForm.js` | T | Switch « Peignoir » (count UI in `client/src/components/reservation/OptionRow.jsx`) |
| `client/src/plugins/sas/` | `client/src/plugins/sas/ReservationSasDialog.jsx`, `client/src/plugins/sas/arrivalDraft.js`, `client/src/plugins/sas/SettingsBillableAmountsSection.jsx` | T | Rules 7, 9, 10 |
| `client/src/plugins/linen/` | `client/src/plugins/linen/LinenStockPage.jsx`, `client/src/plugins/linen/LaundryDayCard.jsx`, `client/src/plugins/linen/LaundryExtraTripDialog.jsx`, ~~`client/src/plugins/linen/LaundryManualAdditionsDialog.jsx`~~, `client/src/plugins/linen/LinenShortageAlert.jsx`, `client/src/plugins/linen/formatLinen.js` | T | Eighth type |
| `client/src/components/` | `client/src/components/EmailMentionsPanel.jsx` | T | Label of the new confirmation item |

**Component reuse:** consumed only (`SidePanel`, `StatusBadge`, MUI fields). No new component except
`SasOfferRow` (generic: a priced offer with an add toggle, usable by any SAS upsell).

### 4.3 API contract

| Method | Endpoint | Change |
|---|---|---|
| GET/PUT | `/api/options` | + `countsAsBathrobe` |
| GET | arrival SAS payload | + `bathrobe` offer (same shape as `bathLinen`) |
| POST | arrival SAS preview/commit | + `bathrobeAdded`, offered `{ kind: 'upsell', key: 'bathrobe' }` |
| GET/PUT | `/api/plugins/linen/settings` | + `towelStockBathrobe` |
| GET/PUT | laundry endpoints | + `bathrobes` |
| POST | `/api/reservations` (create, update, price, mid-stay note), devis | + optional `stayCount` on a bathrobe option line: the stay part; the server adds the sessions' units (§10 « The preview is the save ») |
| POST | `/public/v1/**` quote, booking | + optional `persons` on an option line (bath linen); count omitted = server default. Additive: a connector that sends neither keeps today's result |

## 5. Data model

`options.countsAsBathrobe INTEGER DEFAULT 0`, `reservation_options.countFollowsParty INTEGER DEFAULT 0`;
`laundry_trip_manual_additions.bathrobes`, `laundry_extra_trips.bathrobes` (INTEGER DEFAULT 0, plugin
migration). Additive, existing
rows unchanged.

## 6. UI / UX

Interactive summary: `docs/specs/2026-12-03-bathrobe-stay-option.html`. SAS: rows stack on xs, « Continuer »
last and full width. Stock: fields stack on xs. No new page, no new `PageActionBar` action.

## 7. Test plan

Server, one file per subject: default count and follow rule, bounds, two prices (hosted stay, hosted session, outside), stay part vs sessions part never counted twice,
options CRUD, SAS offer / commit / offered / reopen / frozen complement, laundry windows, stock engine =
laundry figure, manual additions, extra trips, session source, emails, site projection, shop. Client: SAS
step (both, one, none), stock page, laundry card, option editor. Full suites, E2E, then the app at 390,
900 and 1280 px.

## 8. Out of scope

Sizes of bathrobes; free session bathrobes for a stay that already has some; any change to bath prices.

## 9. Open questions

None. Resolved 2026-12-03 by Adrien: one article, one stock, two prices (a hosted guest always pays the property's
price, the bath's base price stays as is); sessions counted at the laundry; J-2 only; 5 € on the gîte and L'Estiva
(L'Estiva is the new name of the Lodge); counts adjustable, bath linen too; session counter stays at 0.

## 10. Server details settled during implementation (2026-12-03)

- **The switch.** `countsAsBathrobe` is refused (422 `VALIDATION_FAILED`, field `countsAsBathrobe`) when another article already holds it (« « X » est déjà le peignoir : un seul article peut l’être. »), when the article has another system type, or when its price reads the stay (« Le peignoir se vend à l’unité : prix par séjour. »: `per_stay` only). `autoOptionType = 'bathrobe'` is written and cleared by the model with the switch; the article is then « Option système » (not archivable) until the switch is off.
- **The count.** The bathrobe line's `quantity` is units: stay part + the sessions' managed part. `countFollowsParty` sent `true` = untouched (the stay part is the default, the quantity sent is not read); `false` = typed; absent = the quantity decides (equal to the default = follows, else typed; no quantity = default). A typed stay part is clamped to 1..`max(party, capacity)`, 0 removes it; a row that only holds the sessions' units keeps stay part 0 and is never moved to the default. A line sold at arrival (SAS-origin row or `source` `sas` / `shop`) never follows the party. The quote line carries `countFollowsParty`, `stayCount`, `sessionsCount`, `countDefault`, `countMax`; `typedCountAlerts` carries `applyCount` and `applyLabel` for a typed bathrobe the party left behind (`kind: 'persons'`). Sessions' counts are read from the stay's resources (`input.equipmentSessions`, loaded by `pricingInputModel`).
- **SAS.** `bathrobeAdded` (tri-state), `bathrobeCount`, `bathLinenPersons`; offered by `{ kind: 'upsell', key: 'bathrobe' }`; payload `bathrobe` next to `bathLinen`, both with `defaultCount`, `maxCount`, `count`. The bath linen stores the people served in `cardPersons` (NULL = the whole party). Counts are whole numbers from 1 to 999 or 400 `INVALID_QUANTITY`; above the capacity they are clamped by the offer.
- **Price (rule 2).** The stay's row is priced by the engine at the property's price; the session editor's `GET /api/resources/:id/equipment-price` takes `propertyId` for the same figure; an outside customer's line is the base price.
- **Laundry.** A stay's bathrobes = its rows minus the units its sessions manage (the hook's hosted rows name the stay), or adults + teens for an internal property default; a session is out on its date and dirty at its end, so it reaches the laundry window of the next day. Windows and the engine read the same code (`plugins/linen/bathrobeUnits.js`). With the hourly-resources plugin off, the sessions' units are read from the stored sessions (core module `sessionEquipment.storedTotal`), so a row's session units are still not the stay's.
- **Emails.** The row is not confirmed when its units are all the sessions' (`facts.bathrobeSessionUnits`).
- **Site and app.** Public option line: optional `persons` (1..999, else 422 on `options[i].persons`); the bathrobe is refused on the site (rule 20). The quote answers `optionCounts: [{ optionId, kind: 'persons', selected, default, min, max }]` (`bathrobes` only in the guest app). The guest shop item carries `count: { kind, default, min, max }`; the order's `quantity` is that count.
- **Connector 1.31.0 (the drawer).** The booking drawer shows a « Nombre de peignoirs » / « Nombre de personnes servies » − / + under a taken option the quote announces in `optionCounts` (default, min and max read from the quote). An untouched count sends no `persons`; a touched one sends `persons`, and what the server clamps comes back as `selected` and replaces the typed value. Removing the option forgets the count. On a counted option the row's own stepper is a 0/1 toggle (the quote's `quantity` is the count there, not the « taken » flag). Against a GuestFlow with no `optionCounts` the row stays a plain option. The PHP proxy forwards the body whole, so `persons` passes. Strings `countBathrobes`, `countPersons` (FR, EN).
- **Guest app 1.11.0 (the shop).** An item with `count` adds its default on « + », its sheet opens on the default (or the cart's count) with − / + from `min` to `max` (and the stock left), and replaces the cart line instead of adding to it. The order's `quantity` is that count; a per-person item (bath linen) sold by count is billed for that many persons, never count × party (`guest-app-order-counts.unit.test.js`).
- **Mid-stay note.** The note's bathrobe field is the fiche's `TypedCountField`: a stale typed count is flagged by `typedCountAlerts` with the arrows applying the default, and « Revenir à N » puts a typed count back on the party.
- **SDK 2.56.0.** `ctx.equipmentHandouts(({ from, to }) => [{ date, units, optionId, reservationId }])`, core modules `equipmentHandouts` and `siteOptionLines`, `reservationsModel.getBathrobeOfferForReservation`.
- **One article, two kinds of units (rule 19).** A SAS-origin row of the equipment article may hold the **stay's** bathrobes (the `bathrobe` upsell) or the **sessions'** units (the « Planifier » step's `soldOptions`); one SAS run can sell both. They are two rows, never one: `reservation_options.sasSessionUnits INTEGER` (additive, nullable) says how many units of the row belong to the sessions — `0` on the upsell's row, the units on the sessions' row, **NULL = all of them**, which is what every such row meant before the upsell existed (no backfill). Consequences, all in `utils/sessionEquipment.js`:
  - `sasSoldUnits` is the session units of the SAS rows only; the managed row follows `Σ session counts − sasSoldUnits`, so 3 stay bathrobes sold at arrival no longer swallow a session of 2. The engine gives a row its session units by its marker (the SAS row's own; the managed row the rest), `resolveBathrobeCount` unchanged.
  - **Arrival floor.** The sessions cannot go below the session units sold at arrival, the stay's bathrobes are not part of it: `floor = max(0, Σ session counts − max(0, units held now − units sold at arrival))` (units sold at arrival = the baseline's `opt:<id>` money over the unit price of the first paying line). The units added after arrival are the only ones that can come back out; a stay holding 4 stay bathrobes and a bath at 0 has no floor on the sessions.
  - **Writers.** The upsell writes/removes only the row that is not the sessions' (`sasStayRowOf`); the sold-options writer replaces only the row that is not the stay's (`sasSoldRowOf`) and stores the units as the marker for an equipment article; a fiche save carries the marker (`bookingLinesModel` carries every column it does not write) and keeps the SAS origin on the row it names by `lineId`, so the managed units appended next to a SAS row are the fiche's. `sasKeyOf` (frozen-complement routing) tells the two rows apart; the arrival history lists the sessions' row of the upsell article as a sale. A quote conversion or a duplication copies no SAS origin, hence no marker.
  - **Laundry.** Rows − the stay's sessions' counts, whichever row holds them: each bathrobe counts once, the stay's at departure, the sessions' on their date. Tests: `server/src/tests/session-equipment-stay-units.unit.test.js`.
- **The preview is the save (2026-12-03, H1).** The bathrobe line of the fiche carries `stayCount`, the stay part, beside the row's `quantity`. When it is sent, the stay part is `stayCount` and the quantity is not read: the server adds the sessions' units itself, on the quote (the sessions as they stand in the body) and on the save (`sessionEquipment.managedLines` writes stay part + managed units, absolute, never a delta on an echoed quantity). A quantity sent **without** `stayCount` (a stored row not quoted yet, the API, the SAS and guest-app writers) is measured against the units the **stored** row holds for the sessions (`equipmentSessions.previous`: Σ stored counts − session units sold at arrival); a stay not stored yet has none, so the whole quantity is the stay part, as before. The quote answers `stayCount` on its line and the fiche sends it back with every quote and save, so a repeated quote, the save made on a quote and the save made without one all give the same row (stay 2 + a session of 3 = 5; session-only row 2 → 3 = 3; session removed or resource removed = the stay part). A session-only row (sessions but no stored line) is quoted before it exists, as the save will write it. `stayCount` is refused when it is not a number (400 `INVALID_QUANTITY`, field `stayCount`). A save with no change of the sessions leaves the quantity as sent.
- **A stored count nobody changed is kept as stored (M1).** When the line has a stored row, is not following the party, and its stay part equals the stored one, the engine returns the stored quantity unchanged: no bound to the capacity or the party, no floor, no session minimum (8 units on a capacity of 5 stay 8; 1 unit under 3 session units stays 1; a decimal stored earlier stays). With the sessions moved, the stay part alone is kept and the new session units are added. Only a newly typed stay part is bounded (1..`max(party, capacity)`, 0 removes it). So an unrelated edit, the arrival SAS with nothing answered, and an article that became the bathrobe after rows were sold leave the row — and the complement computed from it — as they were.
- **A property default follows the party (M2).** `propertyOptionDefaultsModel.listForProperty` flags a bathrobe default (`countsAsBathrobe`); every place that turns a default into a line (`mergePropertyDefaultsIntoPayload` — devis, public quote, GVR feed —, a new reservation, a composed stay's per-property defaults, the iCal import and its re-pricing, the fiche's new form) adds it with `countFollowsParty: 1`, so its count is adults + teens and not a typed 1. The iCal import stores that the row follows.
- **A composed stay counts property by property (M6).** The line of a property takes the adults and teens placed there (`composedStay.optionProperties[].adults`; teens are 0 on a placement) and is bounded by that property's own capacity (`maxGuests` of the entry, read from the property by `pricingInputModel` when the plugin gives none), never the whole stay's party or the lead's capacity. A line for the whole stay and a one-property stay are unchanged.
- **After arrival nothing follows the party (M7).** Once the arrival baseline (`arrivalExtrasBaseline`) exists, a bathrobe line that has a stored row is no longer read as following: it keeps its stored units and is answered `countFollowsParty: 0`, so the stale alert (`typedCountAlerts`) tells the operator when the party moved. « Revenir à N » / « Appliquer N » then sends the default as a typed count (`stayCount` = `countDefault`), which the server bounds like any typed count. A line the stay does not store yet still starts at the default. Before arrival nothing changes.

### Review follow-ups (2026-12-03)

- **The guest shop's bound (H2).** A counted item (bath linen priced per person, the bathrobe) is bounded by its count's own maximum, `max(party, capacity)`, never by the item's `maxQuantity` (10): a party of 13 orders its own default, in the shop and in the arrival SAS's order amendment (`shop.quantityBoundOf`). An item with no count keeps `maxQuantity`; the stock still applies.
- **The bath screen's price (M3).** `equipmentFor` takes the stay's `propertyId`: a hosted line is priced at the property's price of the article (an outside customer's, or a call with no property, at the base price); the guest app's bath screen asks with the stay's property, and the session editor's endpoint reads the same figure. What the fiche bills is unchanged — the stay's row was already at the property's price.
- **Rule 19, a bathrobe sold alone on a visit (M4).** The `equipmentHandouts` hook of `hourly-resources` also emits the units of the equipment article sold on an outside visit's sale (any bucket: arrival, end), on the visit's date; the `…:equipment` line the people already cover is left out, offered lines count, cancelled lines, a cancelled sale and a visit marked absent do not. The departure dialog of a *stay* sells through the stay's rows, which the laundry already reads.
- **Connector (M5).** A stepper raised before the quote announced the count is reset to 1 the moment the id is announced in `optionCounts` (and the stay re-quoted); server-side, a bath-linen line that sends `persons` is a line of quantity 1 whatever the quantity sent. A connector that sends no `persons` keeps today's figure. No version bump: the branch already moves the connector to 1.31.0.
- **Counts only where they mean something (LOW a).** The count is offered on a bath linen only when it is priced per person (it is the people served) and on the bathrobe: the quote's `optionCounts`, the site line, the shop's `count` and the arrival SAS (`maxCount` 0 hides the field, `persons` is then not read) say none otherwise.
- **The switch (LOW b).** `countsAsBathrobe` is also refused on an article that shows a planning card, and a save that does not send the switch but moves a flagged article to another price type or onto the planning is refused on the same field (« Le peignoir ne s’affiche pas sur le planning. »).
- **The J-2 with `hourly-resources` off (LOW c).** The facts' `bathrobeSessionUnits` read the stored sessions when no plugin declares handouts, as the laundry does, so a sessions-only row is not confirmed.
- **Internal default (LOW d).** An internal property default counts adults + teens unless the rows hold stay bathrobes of their own: a row holding only the sessions' units no longer cancels it.
- **Ledger (LOW e).** The laundry ledger reads the sessions' handouts and the stays' units once per request (`bathrobeUnits.scope()`), not once per window.
- **E2E (LOW f).** `sas-bathrobe-offer` sells the bathrobe at the door with a changed count and checks the fiche (quantity and money).
- **iCal re-pricing (LOW g).** Re-pricing a pristine imported stay keeps a stored bathrobe row that does not follow the party at its own count; a row that follows still follows.
