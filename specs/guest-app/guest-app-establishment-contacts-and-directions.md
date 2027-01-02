# Establishment contacts and directions — entered once in GuestFlow, shown by every place

| Field | Value |
|---|---|
| **Status** | Implemented (2026-12-09) |
| **Split with** | `guestflow-plugin-guest-app`: rules 3-6, 8-14, 18-22 |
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
   *(Amended 2026-12-19, settings-fewer-fields rule 6: the card is on the page of the plugin « Application clients » (Paramètres › Plugins), only this plugin reads the list; the value stays in the core settings and is saved through them.)*
   *(Amended 2026-12-10, loop dec2 round 3 studio-d3: phone and WhatsApp must be a number — digits, spaces and `+ . - ( ) /` only, 2 to 15 digits (« 15 », « 112 » kept) — else « Un numéro de téléphone est attendu. » under the field; the guest's « Appeler » / WhatsApp links are built from the digits, so free text dialled a wrong number. Test: `settings-guest-contacts.unit.test.js`.)*
### C. Directions
7. **The destination is three core settings**: `arrivalName` (new, ≤ 120, « Nom dans la navigation »),
   `companyPosition` (existing, « Position GPS »), `arrivalGooglePlaceId` (new, optional,
   `/^[A-Za-z0-9_-]{10,200}$/`, « Identifiant Google (facultatif) »). Edited in a card « Venir au domaine » of
   Réglages › Établissement; « Position GPS » moves there from « Informations sur l'activité » (shown once).
   *(Amended 2026-12-19, settings-fewer-fields rule 6: « Nom dans la navigation » alone moved to a card « Venir au domaine » on the plugin page « Application clients » — only the plugin reads it; « Position GPS » and « Identifiant Google » stay in Établissement, in a card « Position sur la carte », because the calendar invitations, the outside e-mails and the Google review link read them with the plugin off.)*
   `companyAddress` stays where it is (devis). *(Reading of 2026-12-09: the settings boundary keys its refusals by column — a refused Google place id comes
   back as `arrivalGooglePlaceId` — and the form maps that key to its `googlePlaceId` field; test `settings-arrival-place-id-error-key.unit.test.js`.)*
### E. Storage and migration
15. **Core columns** (`database.js`, `tryAddAppSettingsCol`): `guestContactsJson TEXT NOT NULL DEFAULT '[]'`,
    `arrivalName TEXT NOT NULL DEFAULT ''`, `arrivalGooglePlaceId TEXT NOT NULL DEFAULT ''`. Nothing secret, no
    encryption.
16. *(Retired 2026-12-18 — the one-shot copy `establishment_shared_facts_v1` has run in production and was deleted; specs/tech/prune-run-migrations.md.)*
    > **Sans test** — retired rule
17. *(Retired 2026-12-18 — it described what that copy left in place; the copy is gone; specs/tech/prune-run-migrations.md.)*
    > **Sans test** — retired rule
## 4. Architecture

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
| sdk | `server/src/plugins/sdk/coreModules.json`, `server/src/plugins/sdk/coreModuleHistory.json` | T | `settingsValidation#validateGuestContacts` joins the contract (rule 20, the migration calls it): an added name is an SDK MINOR, SDK 2.70.0 (`server/src/plugins/sdk/version.js`) |

### 4.2 Client side

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| pages | `client/src/pages/settings/EstablishmentSettingsPage.jsx` | T | Two new cards under « Informations sur l'activité » |
| components | `client/src/components/SettingsCompanySection.jsx` | T | « Position GPS » leaves it (rule 7) |
| components | `client/src/components/SettingsArrivalSection.jsx` | C | Card « Venir au domaine »: Nom dans la navigation, Position GPS, Identifiant Google |
| components | `client/src/components/RepeatedRowsField.jsx` | C | Generic ordered rows editor (add, remove, move, per-row errors by path), extracted from the pattern of `SocialLinksField`; first users: contacts, later any list setting |
| hooks | `client/src/hooks/useSettingsForm.js` | T | Carries the three keys and the path-keyed errors |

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

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

### Server unit tests (one file per subject) — 46 new, all green
- [x] `server/src/tests/settings-guest-contacts.unit.test.js` (10) — rule 2 (limits, required name, e-mail, a phone or WhatsApp that is not a number is refused, path-keyed refusals, 20 at most), rule 7 (name, place id), the PUT stores the list and refuses by path, the response

### Client (Vitest) — 16 new, plus 3 in the Studio app
- [x] `client/src/components/__tests__/RepeatedRowsField.rows.test.jsx` (7) — add, remove (focus), move, error under its row, limit, empty message
- [x] `client/src/components/__tests__/SettingsArrivalSection.fields.test.jsx` (4) — three fields and their words, typing, server refusal shown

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

See the other half.

## 9. Open questions

See the other half.
