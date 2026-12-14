# Establishment contacts and directions — entered once in GuestFlow, shown by every place

| Field | Value |
|---|---|
| **Status** | Implemented (2026-12-09) |
| **Branch** | `feature/studio-shared-contacts-directions` |
| **Created** | 2026-12-09 |
| **Author** | Adrien |
| **Related PR** | — |
| **Summary for decision** | [`docs/specs/2026-12-09-guest-app-establishment-contacts-and-directions.html`](../../docs/specs/2026-12-09-guest-app-establishment-contacts-and-directions.html) |
| **Amends** | `guest-app-studio-subject-interface.md` rule 3 (the lodging's « Contacts d'urgence » and the bath's « Contacts » sections), `guest-app-come-to-estate.md` rule 8 (where the destination is entered), `guest-app-local-amenities.md` (the estate position, pending Q3), `guest-app.md` rule 10 (module catalogue) |

---

## 1. Context

Since 4.23.0 (#1264) the Studio is one generic engine fed by subjects: `lodging` (core), `bath` (`hourly-resources`),
`establishment` (`guest-app`). Three facts about the estate are still entered in the wrong place, or twice:

- **Contacts.** Each lodging has its own « Contacts d'urgence » list (Studio › lodging › Infos, `rows` field `contacts`,
  stored per lodging in `guest_app_subject_values` type `lodging`), and each bath has its own, separate « Contacts »
  list (type `bath`, empty until someone types it again). The guest app reads them through `lodgingsModel` /
  `bathSpacesModel` (`/lodging`.contacts, « Mon bain » contacts, the booklet's `contact` block with source `lodging`,
  the `contactCount` fact of the « Urgences & contacts » tile). GuestFlow itself has no contact list: only
  `companyPhone` and `companyEmail` (Réglages › Établissement, devis and e-mails).
- **Directions.** GuestFlow already holds the house's address and GPS position: `app_settings.companyAddress` and
  `companyPosition` (Réglages › Établissement › « Informations sur l'activité », « Position GPS », accepting « lat, lng »
  or a Google Maps link, stored as « lat, lng »). They feed the calendar invitations' pin and the route link of the
  outside-stay e-mails (`outsideMailTemplates.routeUrlOf`). The guest app ignores them and keeps its own copies in
  the guest-app plugin settings, edited in Studio › Établissement › Pratique: `arrivalName`, `arrivalPosition`,
  `arrivalGooglePlaceId` (section « Venir au domaine ») and `estatePosition` (section « Position du domaine », the
  centre of the Pratique map and of its 15 km radius, default `45.16369, 4.63184`). Two positions for one house,
  edited in two applications.
- **The « Venir au domaine » card** (`comeToEstate.js`; `/me`.comeToEstate for a stay, « Ma séance » for a bath,
  the J-2 e-mail's `hasStayAppRoute` line) has no switch of its own: it shows whenever a name and a position are set.
  The server does not read the `places` (« Pratique ») module, but the only place that governs the card is a section
  of the Pratique screen, and the only way to stop it is to blank the destination — which also kills the J-2 line.
  The operator cannot say « the card, yes; the Pratique map, no » for a lodging or a bath.

Adrien, 2026-12-09: the bath's contacts are the lodgings' contacts, one source of truth in GuestFlow; the directions
come from GuestFlow, which already has the GPS position, and leave the Studio; the « Venir au domaine » card can be
switched on even when « Pratique » is off.

## 2. Goal

The operator types the estate's contacts and its destination once, in Réglages › Établissement. « Mon séjour » and
« Mon bain » show the same contacts and the same route; the Studio shows them read-only with a link to where they
change; each lodging and each bath switches the « Venir au domaine » card on or off on its own, whatever its
« Pratique » tile does.

## 3. Functional rules

### A. One source

1. **The estate's guest-facing facts are GuestFlow's.** Contacts, destination name, GPS position and Google place id
   live in the core settings (`app_settings`) and are edited only in Réglages › Établissement. Every Studio subject
   and every guest payload reads them there; the Studio never writes them.

### B. Contacts

2. **One list, `guestContacts`**, ordered, 0 to 20 rows `{ name, role?, phone?, whatsapp?, email? }`: name required
   ≤ 80, role ≤ 80, phone and WhatsApp ≤ 30, e-mail ≤ 120 and a valid address. A refusal names its row and field
   (`guestContacts.2.name`) and is drawn under that field. Card « Contacts des clients » of Réglages › Établissement.
   *(Amended 2026-12-10, loop dec2 round 3 studio-d3: phone and WhatsApp must be a number — digits, spaces and `+ . - ( ) /` only, 2 to 15 digits (« 15 », « 112 » kept) — else « Un numéro de téléphone est attendu. » under the field; the guest's « Appeler » / WhatsApp links are built from the digits, so free text dialled a wrong number. Test: `settings-guest-contacts.unit.test.js`.)*
3. **Every place shows that list**: `/public/v1/guest/lodging`.contacts, the « Mon bain » contacts, the booklet's
   `contact` block with source `lodging`, the `contactCount` fact. Payload shapes are unchanged but for rule 19's links; the source
   moves (`lodgingsModel` and `bathSpacesModel` return the shared list as `contacts`).
4. **The tile stays a choice of each place.** The `contacts` module (« Urgences & contacts ») keeps its switch in each
   lodging's and each bath's Modules; its prerequisite is « the shared list is not empty ». Hint: « Les contacts de
   Paramètres › Établissement. »; unmet: « Sans tuile tant qu'aucun contact n'est saisi dans Paramètres › Établissement. »
   *(Amended 2026-12-09, loop dec2 studio-b1: « Réglages » is the Studio's own sidebar group — Service / Pratique / Application / Photos —
   and the app address already says « Paramètres › Intégrations »; every hint that points at a GuestFlow page names GuestFlow's « Paramètres ». Test: `studio-guestflow-pages-wording.unit.test.js`.)*
5. **No contact of its own** (pending Q2). The lodging's « Contacts d'urgence » and the bath's « Contacts » sections
   leave the Infos screens and become one `readOnly` field « Contacts »: one line per contact (« Nom · Rôle ·
   Téléphone »), « — » when empty, link « Modifier dans Paramètres » → `/settings/etablissement` *(wording amended 2026-12-09, see rule 4)*. The field's label « Contacts » is not printed a second time under the section of the same title (studio-subject-interface rule 32).
6. **No route writes contacts any more** except the core settings: `contacts` leaves the keys accepted by
   `lodgingsController` and `bathAdminController` (« Champ inconnu. »), and the `contacts` field leaves the lodging and
   bath declarations' writable values.

### C. Directions

7. **The destination is three core settings**: `arrivalName` (new, ≤ 120, « Nom dans la navigation »),
   `companyPosition` (existing, « Position GPS »), `arrivalGooglePlaceId` (new, optional,
   `/^[A-Za-z0-9_-]{10,200}$/`, « Identifiant Google (facultatif) »). Edited in a card « Venir au domaine » of
   Réglages › Établissement; « Position GPS » moves there from « Informations sur l'activité » (shown once).
   `companyAddress` stays where it is (devis). *(Reading of 2026-12-09: the settings boundary keys its refusals by column — a refused Google place id comes
   back as `arrivalGooglePlaceId` — and the form maps that key to its `googlePlaceId` field; test `settings-arrival-place-id-error-key.unit.test.js`.)*
8. **`comeToEstate.destinationOf` reads the core settings.** No name or no position → no card and no J-2 route line,
   as today. The card's window (come-to-estate rules 2-5, bath-session-access rule 10bis), its words and its links
   (`namedDirectionsLinks`) do not change. Calendar invitations and outside e-mails keep reading `companyPosition`,
   now the same point as the app's.
9. **The arrival point is gone from the Studio** (operator, 2026-12-09: « il faut vraiment retirer le point d'arrivée
   de Studio et ne l'avoir que dans GuestFlow »). Studio › Établissement › Pratique has no « Venir au domaine »
   section at all — no input and no read-only line: the destination exists only in Réglages › Établissement.
   `arrivalName`, `arrivalPosition`, `arrivalGooglePlaceId` leave the establishment subject's keys; a save naming
   them is refused as an unknown field. The phone preview does not show the card (§8: its sample is mid-stay, past the card's window).
10. **The estate position is the GPS position** (Q3, decided 2026-12-09). The Pratique map and its 15 km radius centre on
    `companyPosition`, else on `DEFAULT_ESTATE`; the section « Position du domaine » leaves the Studio. A place
    already saved stays saved even if the new centre puts it beyond 15 km; the check applies at its next edit.

### D. The « Venir au domaine » card has its own switch

11. **A module `comeToEstate` « Venir au domaine »** joins the lodging catalogue (`modules.js`) and the bath
    catalogue (`bathModules.js`): not a tile (`NOT_A_TILE`), **on by default** (today's behaviour), offered by both
    declarations (`lodgingSubject.js`, `hourly-resources/studioSubject.js`). Hint: « Une carte sur l'accueil, de deux
    jours avant l'arrivée jusqu'à l'arrivée. Pas de tuile. »; unmet: « Sans carte tant que le nom et la position
    manquent (Paramètres › Établissement). » *(wording amended 2026-12-09, see rule 4)*; prerequisite fact `destination`.
12. **The card shows when, and only when,** the place's `comeToEstate` module is on, the destination is complete, and
    the window rules of rule 8 say so. It never reads `places`, published places or the Pratique screen: the four
    combinations (Pratique on/off × Venir au domaine on/off) are pinned by a test.
13. **The J-2 e-mail follows the lodging's switch**: `hasStayAppRoute` also requires the stay's lodging to have
    `comeToEstate` on — the mail never links to a card the app would not show.
14. A demo session follows the module of the place it shows.

### E. Storage and migration

15. **Core columns** (`database.js`, `tryAddAppSettingsCol`): `guestContactsJson TEXT NOT NULL DEFAULT '[]'`,
    `arrivalName TEXT NOT NULL DEFAULT ''`, `arrivalGooglePlaceId TEXT NOT NULL DEFAULT ''`. Nothing secret, no
    encryption.
16. **Copy, one-shot** — guest-app migration `establishment_shared_facts_v1`, recorded by id, through
    `sdk.coreModule('settingsModel')`, **filling only an empty target** (an operator who typed in Réglages first is
    never overwritten):
    - contacts: every `lodging` instance's `contacts` (properties in their display order), then every `bath`
      instance's, read from `guest_app_subject_values`; duplicates (same trimmed lower-case name and same phone
      digits, a French number compared by its international digits (phoneDigits.internationalDigits), rule 20) collapse into the first, whose empty fields take the later ones' values; more than 20 distinct → the
      first 20, the rest named in the update log;
    - `arrivalName`, `arrivalGooglePlaceId` copied as they are;
    - position: `arrivalPosition`, normalised to « lat, lng », goes to `companyPosition` when that is empty; when both
      are set and differ, **the arrival point wins** (pending Q4) and the former `companyPosition` is written to the
      update log;
    - modules: nothing to write — `readModules` inserts `comeToEstate`, on, after its nearest neighbour.
17. **Nothing is deleted.** The `contacts` key of the subject values and the plugin settings `arrival*` and
    `estatePosition` stay, unread: going back to 4.23.x reads exactly what it read. They are removed by a later
    release, on their own line of the changelog.
18. **Independent of the drop of subject-interface rule 25.** This spec reads only `guest_app_subject_values`, never
    `guest_app_lodgings.contactsJson` or `guest_app_bath_spaces`; the release that drops those can ship before, with
    or after this one. Rule 25's save mirror no longer carries contacts the Studio no longer writes: the mirror keeps
    the stored `contactsJson` as it is.

19. **The sheet offers every way to reach a contact** (operator, 2026-12-09). The « Urgences & contacts » sheet of « Mon séjour »
    and « Mon bain » shows « Appeler », « WhatsApp » and « E-mail » for each contact that has the field, not only the call
    button. The links are built **on the server**, once, in `establishmentFacts.guestContactsOf` through the booklet's
    `contactView` (same shapes as the booklet's `contact` block): `telUrl` (`tel:` + digits), `whatsappUrl`
    (`https://wa.me/<international digits>`: _loop December R2, 2026-12-09_ — `+` and `00` dropped, a 10-digit number starting with 0 read as French → `33` + the 9 digits, `+44 …` kept; _loop r3, 2026-12-09_ — a bracketed trunk 0 (« +33 (0)6 12 34 56 78 ») is dropped before the digits are read, only behind a country prefix (« (0)6 12 34 56 78 » stays French → 33612345678), so it gives the same `wa.me/33612345678` and the same duplicate key as « 06 12 34 56 78 »; one helper, `phoneDigits.internationalDigits`, shared with rule 20's duplicate key), `mailto` (`mailto:<address>`), each absent when its field is empty. The guest app builds
    no URL: `LodgingContacts` hands the list to `ContactBlock` as it is. The pinned guest payloads
    (`guest-payloads-studio-refactor`) were recorded again for exactly this (a contact gains its links), and nothing else.
20. **The migration copies only what Réglages would accept.** Each copied row goes through `validateGuestContacts`: a
    refused field (e-mail that is not an address, a value over its limit) is emptied; a row whose name is refused is not
    copied; both are counted in the migration's log line. A phone stored as a number is kept, as its string. When the
    core columns are missing the migration **throws** instead of returning: the runner then does not record it and the copy
    runs again at the next start (the plugin stays off until then, as for any failed migration).
21. **One helper for every `tel:` and `wa.me` link of the guest app** _(2026-12-09, loop December 2, guest-app-stay-b1 / -b4, maps-sw-b0; extends rule 19)_.
    `phoneDigits.telDigits` builds the `tel:` link of a contact (`booklet.contactView`) and of a Pratique place (`places`): `+` and digits as typed, the trunk 0
    dropped behind a country code, bracketed (« +33 (0)6 … », « 0033 (0)6 … ») or not (« +33 06 … », « 0033 06 … » — a French number: `33` then 0 then 9 digits),
    a bare « (0)6 … » read as national, a short number (« 15 », « 112 ») left as it is (never turned into `tel:+15`). `internationalDigits` (the `wa.me` link and rule 20's
    duplicate key) applies the same unbracketed rule, so « +33 06 12 34 56 78 » opens `wa.me/33612345678`. Tests: `guest-app-phone-links.unit.test.js` (5).
22. **The « appelez-nous » sheets are not the tile** _(owner decision, 2026-12-09, loop December 2, guest-app-stay-b3; refines rule 4)_. The arrival-hour and bath-move sheets
    say « appelez-nous » and open « Nous contacter »: `GET /lodging` carries the shared contacts list for a **stay or pre-arrival session** whatever the lodging's
    « Urgences & contacts » switch says (the tile itself stays gated by the switch and the list's prerequisite, rule 4; a visitor or a bath session keeps the
    gated list). The client's `CallUsButton` draws nothing when the list is empty (no dead tap). Tests: `guest-app-sheet-contacts.unit.test.js` (2),
    `ArrivalTimeSheet.no-contacts.test.jsx` (2).

**Edge cases:**
- Shared list empty → no « Urgences & contacts » tile anywhere, no booklet contact block, Studio shows « — » + link.
- Destination incomplete (name without position, or the reverse) → no card, no J-2 line; the
  `comeToEstate` module shows its unmet hint.
- Position typed as a Google Maps link → stored « lat, lng » (existing `geoPosition.normalise`).
- `guest-app` switched off → the two Réglages cards stay (GuestFlow data; the position still serves the
  invitations); nothing else reads the contacts.
- A Studio built before this change (cached tab) sends `contacts` or `arrival*` → refused field by field, the rest
  of the draft is not written (rule 10 of the subject interface: all or nothing), the reload shows the new screen.

---

## 4. Architecture

> Fat backend: the list, the destination, the module's prerequisite and every Studio line are the server's. The
> Studio draws `readOnly` fields it already knows; Réglages renders the core settings it already loads.

### 4.1 Server side

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| database | `server/src/database.js` | T | Rule 15's three columns |
| models | `server/src/domains/settings/models/settingsModel.js` | T | `guestContactsJson`, `arrivalName`, `arrivalGooglePlaceId` in `COLUMNS`; `guestContacts()` parsed list; `destination()` `{ name, position, placeId }` |
| utils | `server/src/domains/settings/utils/settingsValidation.js` | T | `validateGuestContacts` (rule 2, per-row paths), `validateArrivalName`, `validateGooglePlaceId` |
| controllers | `server/src/domains/settings/controllers/settingsController.js` | T | `COMPANY_FIELDS` gains `arrivalName`, `googlePlaceId`, `guestContacts`; 400 with `errors` keyed by path |
| utils | `server/src/domains/settings/utils/settingsResponse.js` | T | `company.arrivalName`, `company.googlePlaceId`, `company.guestContacts` |
| core studio | `server/src/studio/lodgingSubject.js` | T | « Contacts d'urgence » section → `readOnly` « Contacts » with link (rule 5); offers `comeToEstate` (rule 11) |
| hourly-resources | `server/src/plugins/hourly-resources/studioSubject.js` | T | Same for the bath's « Contacts »; offers `comeToEstate` |
| hourly-resources | `server/src/plugins/hourly-resources/manifest.json` | T | MINOR bump (1.34.0), French changelog, « Demande le SDK 2.70.0 de GuestFlow. » |
| guest-app | `server/src/plugins/guest-app/comeToEstate.js` | T | `destinationOf` fed by the core settings (rule 8) |
| guest-app | `server/src/plugins/guest-app/index.js`, `server/src/plugins/guest-app/controllers/sessionController.js`, `server/src/plugins/guest-app/controllers/bathSessionController.js` | T | Card gated by the place's `comeToEstate` module (rule 12); `estateHasDestination` → per lodging for the J-2 flag (rule 13) |
| guest-app | `server/src/plugins/guest-app/emailContext.js` | T | `hasStayAppRoute` reads the lodging's module (rule 13) |
| guest-app | `server/src/plugins/guest-app/modules.js`, `server/src/plugins/guest-app/bathModules.js` | T | `comeToEstate` entry, `NOT_A_TILE`, prerequisite `destination`; `contacts` hint and unmet (rule 4) |
| guest-app | `server/src/plugins/guest-app/establishmentFacts.js`, `server/src/plugins/guest-app/booklet.js` | T | `guestContactsOf` returns each contact through `contactView` (rule 19); `server/src/plugins/guest-app/booklet.js` exports `contactView` |
| guest-app | `server/src/plugins/guest-app/models/lodgingsModel.js`, `server/src/plugins/guest-app/models/bathSpacesModel.js` | T | `contacts` = the shared list (rule 3); saves no longer touch it (rule 18) |
| guest-app | `server/src/plugins/guest-app/controllers/lodgingsController.js`, `server/src/plugins/guest-app/controllers/bathAdminController.js` | T | `contacts` refused (rule 6) |
| guest-app | `server/src/plugins/guest-app/studio/establishmentSubject.js`, `server/src/plugins/guest-app/controllers/studioSettingsController.js` | T | Pratique: no « Venir au domaine » section; `estatePosition` / `arrival*` out of `KEYS` (rules 9-10) |
| guest-app | `server/src/plugins/guest-app/controllers/placesController.js`, `server/src/plugins/guest-app/places.js` | T | Centre = `companyPosition`, else `DEFAULT_ESTATE` (rule 10) |
| guest-app | `server/src/plugins/guest-app/migrations.js` | T | `establishment_shared_facts_v1` (rules 16-17, 20): validation, French phone key, throws without the core columns |
| guest-app | `server/src/plugins/guest-app/manifest.json` | T | MINOR bump (1.23.0), French changelog, « Demande le SDK 2.70.0 de GuestFlow. » |
| sdk | `server/src/plugins/sdk/coreModules.json`, `server/src/plugins/sdk/coreModuleHistory.json` | T | `settingsValidation#validateGuestContacts` joins the contract (rule 20, the migration calls it): an added name is an SDK MINOR, SDK 2.70.0 (`server/src/plugins/sdk/version.js`) |

### 4.2 Client side

GuestFlow (`client/src`):

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| pages | `client/src/pages/settings/EstablishmentSettingsPage.jsx` | T | Two new cards under « Informations sur l'activité » |
| components | `client/src/components/SettingsCompanySection.jsx` | T | « Position GPS » leaves it (rule 7) |
| components | `client/src/components/SettingsArrivalSection.jsx` | C | Card « Venir au domaine »: Nom dans la navigation, Position GPS, Identifiant Google |
| components | `client/src/components/RepeatedRowsField.jsx` | C | Generic ordered rows editor (add, remove, move, per-row errors by path), extracted from the pattern of `SocialLinksField`; first users: contacts, later any list setting |
| components | `client/src/components/SettingsGuestContactsSection.jsx` | C | Card « Contacts des clients » over `RepeatedRowsField` |
| hooks | `client/src/hooks/useSettingsForm.js` | T | Carries the three keys and the path-keyed errors |

Studio (`server/src/plugins/guest-app/apps/studio/src`): `server/src/plugins/guest-app/apps/studio/src/components/fields/ReadOnlyField.jsx` (T) — a value given
as an array of lines is drawn one line each (contacts). Nothing else: the screens follow the server's descriptors.

Guest app: `server/src/plugins/guest-app/apps/guest/src/components/LodgingContacts.jsx` (T) renders the contacts as the server sends them, `telUrl`, `whatsappUrl` and `mailto` included (rule 19); its own `withTel` is removed.

**Component reuse:**

| Category | Components | Notes |
|---|---|---|
| Consumed | `SettingsFormPage`, `HelpedTextField`, `FieldNote`, `PageActionBar` (through the page), Studio `ReadOnlyField` | |
| Created (generic) | `RepeatedRowsField` | Any ordered list of small records in a settings form; `SocialLinksField` can move onto it later |
| Specific | `SettingsArrivalSection`, `SettingsGuestContactsSection` | Thin cards binding three keys / one list to generic fields, like the other `Settings*Section` |

### 4.3 API contract

| Method | Endpoint | Change |
|---|---|---|
| GET | `/api/settings` | `company` gains `arrivalName`, `googlePlaceId`, `guestContacts: [{ name, role, phone, whatsapp, email }]` |
| PUT | `/api/settings` | Accepts them; `400 { code: 'SETTINGS_INVALID', errors: { 'guestContacts.2.name': '…', arrivalName: '…' } }` |
| GET/PUT | `/api/guest-app/studio/subjects/...` | Same routes; descriptors change (rules 5, 9, 10, 11); `contacts`, `arrival*`, `estatePosition` refused on save |
| PUT | `/api/guest-app/lodgings/:id`, `/bath-spaces/:rid` | `contacts` refused (« Champ inconnu. ») |
| GET | `/public/v1/guest/*` | Unchanged shape; `comeToEstate` absent when the place's module is off |

---

## 5. Data model

- New core columns: rule 15. Copy: rule 16, one-shot, fill-empty-only, idempotent (a second run finds its id and
  does nothing; a first run on an already-filled target writes nothing there).
- Kept, unread: subject values' `contacts`, plugin settings `arrival*` and `estatePosition` (rule 17).
- `Migration` changelog fragment: « Contacts et itinéraire de l'appli lus dans Réglages › Établissement ; copiés
  une fois depuis le Studio. »

**Data impact:** nothing lost. Visible changes: a lodging whose contacts differed from another's now shows the union
(rule 16); if the two positions differed, the calendar invitations' pin moves to the arrival point (Q4) and the Pratique
map's centre moves to it (Q3, about 270 m on Solio's values).

## 6. UI / UX

The interactive summary is the reference: [`docs/specs/2026-12-09-guest-app-establishment-contacts-and-directions.html`](../../docs/specs/2026-12-09-guest-app-establishment-contacts-and-directions.html).

**Réglages › Établissement** (bar unchanged: Save / Cancel of `SettingsFormPage`):
- « Informations sur l'activité » loses « Position GPS ».
- Card « Venir au domaine », description « L'itinéraire proposé aux clients dans l'application. »: « Nom dans la
  navigation » (helper « Tel qu'il apparaît dans Google Maps. »), « Position GPS » (helper « Latitude et longitude,
  ou un lien Google Maps. »), « Identifiant Google (facultatif) » (helper « Commence par ChIJ. »).
- Card « Contacts des clients », description « Affichés dans Mon séjour et Mon bain. »: rows Nom, Rôle, Téléphone,
  WhatsApp, E-mail; « Ajouter un contact » (text button), per row « Retirer ce contact » (icon button, tooltip) and
  « Monter » / « Descendre »; empty: `EmptyState`-like line « Aucun contact. ». Refusal under its field.
- Responsive: xs — fields stacked full width, row actions in a row at the row's foot (44 px); md — Nom + Rôle on
  one line, Téléphone + WhatsApp + E-mail on the next; lg — same within the 900 px form width.

**Studio:**
- Établissement › Pratique: no « Venir au domaine » section (rule 9) and no « Position du domaine » (rule 10);
  « Lieux autour du domaine » unchanged.
- Logement / Bain › Infos: « Contacts » = read-only lines + « Modifier dans Paramètres ».
- Logement / Bain › Modules: new row « Venir au domaine » with its switch and hint, independent of « Pratique ».

## 7. Test plan

### Server unit tests (one file per subject) — 46 new, all green
- [x] `server/src/tests/settings-guest-contacts.unit.test.js` (10) — rule 2 (limits, required name, e-mail, a phone or WhatsApp that is not a number is refused, path-keyed refusals, 20 at most), rule 7 (name, place id), the PUT stores the list and refuses by path, the response
- [x] `server/src/plugins/guest-app/tests/guest-app-shared-contacts.unit.test.js` (9) — rules 3-6: models, lodging and bath payloads, the tile and its prerequisite, the booklet block, saves that write no contact, routes that refuse `contacts`
- [x] `server/src/plugins/guest-app/tests/guest-app-directions-from-settings.unit.test.js` (7) — rules 8-10: destination from the core, Pratique without the section, refused keys, the former settings route, map centre and the 15 km check
- [x] `server/src/plugins/guest-app/tests/guest-app-come-to-estate-module.unit.test.js` (7) — rules 11-14: the four Pratique × card combinations for a stay and for a bath session, the catalogues, an old stored list, the J-2 flag, the demo
- [x] `server/src/plugins/guest-app/tests/establishment-shared-facts.migration.unit.test.js` (13) — rules 16-18, 20: union + dedupe (French numbers) + order, validation of every row, cap 20, fill-empty-only, position conflict, second run no-op, old keys kept, former columns never read, throws without the core columns
- [x] `guest-payloads-studio-refactor.unit.test.js` — pins recorded again on purpose for rule 19 (a contact gains `telUrl` / `whatsappUrl` / `mailto`), nothing else moved
- [x] `server/src/plugins/guest-app/tests/guest-app-contact-links.unit.test.js` (2) — rule 19: links built on the server, none for an empty field, same list for a lodging and a bath
- [x] `server/src/plugins/guest-app/tests/studio-guestflow-pages-wording.unit.test.js` (3) — rules 4, 5, 11 and home-automation rule 15: hints name « Paramètres › … », never « Réglages »; the Domotique channel link per state
- [x] `server/src/plugins/guest-app/tests/guest-app-phone-links.unit.test.js` (5) — rule 21: one `tel:` / `wa.me` helper, trunk 0 dropped, short numbers kept, places too
- [x] `server/src/plugins/guest-app/tests/guest-app-sheet-contacts.unit.test.js` (2) and guest `ArrivalTimeSheet.no-contacts.test.jsx` (2) — rule 22: contacts reach the call-us sheets whatever the tile switch; no button without a contact
- Suites that followed the new source (data arranged through `setEstate`, assertions on the removed Studio fields replaced): `guest-app-booklet`, `guest-app-lodging-config`, `guest-app-come-to-estate`, `guest-session-come-to-estate`, `guest-app-local-amenities` (rule 12), `studio-subject-save`, `studio-subject-screens`, `studio-subject-readers`, `studio-subject-values-migration`, `studio-preview-models`, `guest-session-booklet`, hourly-resources `studio-bath-subject`. `guest-app-come-to-estate.settings.unit.test.js` is removed: its subject, the Studio's three destination settings, no longer exists (its validators are covered by `settings-guest-contacts` and `guest-app-directions-from-settings`).
- Full server suite: 18 091 tests, all green.

### Client (Vitest) — 16 new, plus 3 in the Studio app
- [x] `client/src/components/__tests__/RepeatedRowsField.rows.test.jsx` (7) — add, remove (focus), move, error under its row, limit, empty message
- [x] `client/src/components/__tests__/SettingsArrivalSection.fields.test.jsx` (4) — three fields and their words, typing, server refusal shown
- [x] `client/src/components/__tests__/SettingsGuestContactsSection.contacts.test.jsx` (4) — card, five fields, add, refusal under the e-mail, the limit
- [x] Guest app `__tests__/LodgingContacts.links.test.jsx` (1) — rule 19: the sheet draws Appeler / WhatsApp / E-mail from the server's links, none for a missing one
- [x] Studio `__tests__/ReadOnlyField.lines.test.jsx` (3) — array value, « — », link, the status line kept
- `SettingsCompanySection.gps-position.test.jsx` is removed (the field moved to `SettingsArrivalSection`, covered above).

### E2E
- [x] `e2e/specs/studio/studio-settings.spec.js` — Pratique has no destination, no position, no input of it
- [x] `e2e/specs/studio/studio-lodging.spec.js`, `studio-bath.spec.js` — read-only contacts and their link, the Emergency tile from the estate's list, the « Venir au domaine » module (kept off after a reload, « Pratique » untouched)

### Manual (390, 900, 1280)
- [x] Réglages › Établissement: add, remove, reorder a contact, an invalid e-mail refused under its field, the destination; Studio Pratique without the section, Logement Infos with read-only contacts and the link, Modules with the independent switch, the phone preview
- [ ] Type two contacts in Réglages → same list in a real « Mon séjour » and « Mon bain » (production data: after installation)
- [ ] Pratique off, Venir au domaine on, at J-2 → card shown, no Pratique tile; the reverse → no card (pinned by the unit suite; to see on a real stay)
- [ ] Production copy: after installation, Réglages shows the contacts and the destination that were in the Studio

## 7bis. Deviations and decisions of the implementation

Written here because they were not in the spec above (2026-12-09):

- **The `comeToEstate` module is never an entry of the payloads' `modules` list.** Rule 11 says « not a tile »; to keep `/lodging`.`modules` and « Mon bain »'s lists byte-identical (the pinned payloads), the catalogue entry exists for the Studio (switch, hint, unmet, `destination` prerequisite) and for `cardOn(stored)`, but `shownModules` / `tileEntries` skip it (`CARD_ONLY`). The card's gate is `cardOn(lodging.modules)` (default on) plus the destination.
- **The shared list reaches the guests with its empty optional fields left out** (`establishmentFacts.guestContactsOf`): a contact typed with only a name, a role and a phone gives `{ name, role, phone }` as it did from the Studio, so a payload keeps its shape. `GET /api/settings` keeps the five fields as text.
- **The Studio engine refuses an unknown key on save** (rule 9's « refused as an unknown field », generic): a draft naming a key that is not a saveable field of the screen — `contacts`, `arrival*`, `estatePosition` from a Studio built before — answers `422 { errors: { <key>: 'Champ inconnu.' } }` and writes nothing. The former `PUT /studio/settings` answers `400 « Réglage inconnu. »` for the same keys.
- **The migration reads the plugin settings and the subject values straight from the database it is given** and writes through `settingsModel.create(db).upsert`; it throws on a database that lacks the core columns (rule 20), so it is not recorded and runs again. The copy of `estatePosition` is not made (the spec copies the arrival point only): a custom `estatePosition` stays in the plugin settings, unread.
- **The bath's « Venir au domaine » entry sits after « Boutique »** in `bathModules.js` (a stored list written before it gets it, on, at the end).
- **SDK 2.70.0** (2026-12-09, review): guest-app 1.23.0 calls the new core methods `settingsModel.guestContacts()` / `.destination()` and `settingsValidation.validateGuestContacts`, so guest-app and hourly-resources (1.34.0) both declare `sdk: ^2.70.0`; a guest-app from the registry can no longer load on a 4.23.x core that lacks them.
- **A row's remove button uses the `Close` glyph** (like `SocialLinksField`), its tooltip « Retirer ce contact »; its accessible name adds the row (`Retirer ce contact · Contact 2 : Sophie`).
- **No E2E spec was added for the two Réglages cards**: they are covered by the Vitest suites and the browser check; the Studio specs above cover what the Studio shows.
- The Studio's `rows` field type stays in the catalogue (no subject uses it any more); removing it is left to the release that drops the old keys.

## 8. Out of scope

- Per-lodging arrival facts (`property_arrival_facts`: address, map link, access text of the J-2) — per lodging by
  design, untouched.
- `companyAddress`, `companyPhone`, `companyEmail` as automatic contacts.
- Using the Google place id in the outside e-mails' route link (`routeUrlOf`).
- Showing the card in the Studio preview (its sample is mid-stay, past the card's window).
- Removing the now-unread keys (rule 17) and the old columns of subject-interface rule 25.

## 9. Open questions

None. Resolved on 2026-12-09 by the operator, every one on the recommended option:

- **Q1 — where are the contacts entered?** **Réglages › Établissement**, beside the GPS position.
- **Q2 — may a lodging or a bath add contacts of its own?** **No, one list for every place.**
- **Q3 — the Pratique map's centre?** **The same GPS position** (one position for the house).
- **Q4 — the copy finds two different positions?** **The Studio's arrival point wins** (chosen on 2026-12-03 for
  navigation; the invitations' pin moves with it).
- **Q5 — the card's switch?** **A « Venir au domaine » module per lodging and per bath**, in Modules.
- **Remark** — the arrival point leaves the Studio entirely, not even read-only (rule 9).
