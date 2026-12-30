# Studio subject interface — one generic Studio, fed and governed by GuestFlow

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/studio-subject-interface` |
| **Created** | 2026-12-08 |
| **Author** | Adrien |
| **Related PR** | — |
| **Supersedes** | `guest-app-studio-bath-as-lodging.md` rules 1-8 (kept as history), `guest-app.md` rules 48-49 (amended) |
| **Amended by** | `guest-app-establishment-contacts-and-directions.md` (Draft) — the lodging and bath contacts become the establishment's, read-only in Infos |

---

## 1. Context

The Studio (`server/src/plugins/guest-app/apps/studio`) is the admin app that sets up what guests see in
« Mon séjour » and « Mon bain ». Every screen is written by hand for one kind of place:

- a lodging has `ModulesPage`, `LodgingInfoPage`, `BookletPage`, `ShopItemsPage`, `HomeAutomationPage` under
  `/:propertyId/…`; a nordic bath has its own `BathModulesPage`, `BathInfoPage`, `BathBookletPage` under
  `/bain/:resourceId/…`; the shared settings are four more hand-written pages under `/reglages/…`;
- the client holds business knowledge: module labels (`MODULES`, `BATH_MODULES` — already different from the
  server's words), which modules make a tile (`BATH_TILES`, `NOT_A_TILE`), the sample stay and sample session of
  the preview, the preview's tiles (which ignore the server's prerequisites and modes, so the phone can show a
  tile no guest will see), a Domotique label limit of 60 against the server's 24;
- two API families (`/lodgings/:id`, `/bath-spaces/:rid`) and two storages (`guest_app_lodgings`,
  `guest_app_bath_spaces`) say the same things twice; a bath's contacts are accepted by the server but no screen
  lets anyone enter them;
- 2026-12-08: the bath shipped a preview view of its own (`sessionHome`). A day-cached `preview.html` (fixed by
  #1262) did not know it, and the bath's phone stayed empty while the lodgings' drew. The duplication is what
  turned a cache slip into a broken screen.

Adrien, 2026-12-08: « Je veux avoir une vraie interface pour Studio. Chaque élément qui souhaite apparaître dans
Studio doit implémenter cette interface […] Studio est totalement générique et il prend ses informations de
GuestFlow, et c'est tout GuestFlow qui gère l'affichage et le paramétrage de Studio et ce qu'on peut afficher. »
And on the preview: « L'aperçu doit être construit côté Studio. GuestFlow doit juste fournir les informations.
Studio crée les visuels et toute la mécanique. »

## 2. Goal

Anything that should appear in the Studio — a lodging, a nordic bath, the establishment's shared settings, and
tomorrow a sauna or a meeting room — declares itself to GuestFlow through one **Studio subject interface**.
GuestFlow decides what the Studio shows (subjects, screens, sections, fields, labels, values, validation, preview
information); the Studio is a generic engine that draws typed fields, runs the editing mechanics and builds the
phone preview from the information GuestFlow returns. The Studio holds no subject-specific code.

## 3. Functional rules

### A. The interface and who implements it

1. **A Studio subject is declared through the plugin SDK**, `ctx.studioSubject(declaration)`, a keyed
   multi-declarer registry (the `suggestionContexts` pattern, `sdk/createContext.js`): a `type` is unique across
   plugins; a subject disappears from the Studio, with its screens, when its plugin is off, uninstalled or out of
   licence (`registry.isLive`). The core declares its own subjects through the same registration path at boot.
2. **The declaration** (validated at registration; a malformed one refuses the plugin's activation with the
   offending member named):

   | Member | Required | What it is |
   |---|---|---|
   | `type` | yes | stable key, `^[a-z][a-z0-9-]{1,30}$` (`lodging`, `bath`, `establishment`) |
   | `slug` | yes | the Studio's URL segment, French (`logement`, `bain`, `etablissement`) |
   | `label` | yes | `{ one, many }` French (« logement » / « Logements ») |
   | `icon` | yes | a name from the Studio's closed icon set (rule 14) |
   | `group` | yes | `places` (« Lieux » list) or `settings` (« Réglages ») |
   | `order` | yes | integer, the group's order (lodgings 10, baths 20, establishment 10) |
   | `singleton` | no | `true` → one instance, id `main`, no instance list (establishment) |
   | `instances()` | yes unless singleton | `[{ id, name }]` read live (lodgings from `properties`, baths from the hourly resources sold outside a stay) |
   | `facts(id)` | no | what the provider knows that guest-app needs: `{ gateAccess, soldItems, … }` — the inputs of the modules' prerequisites (rule 20) |
   | `card` | places only | `{ kind: 'stay' \| 'session', sample(id, lang) }` — the guest home's top card kind and a sample of its content, every label written by the provider |
   | `modules` | places only | `{ offered: [key…], locked: [key…], tiles: [key…] }` — which of guest-app's modules apply, which are always on, which make a tile |
   | `capabilities` | no | subset of `['booklet', 'shop', 'smartHome']` — the guest-app screens this subject gets beside Modules and Infos |
   | `screens` | no | the provider's own screens and sections (rule 6), e.g. the establishment's four screens, a bath's « Écran de fin de séance » |
   | `store` | no | `{ read(id), write(id, values) }` — only for a subject whose values live outside guest-app's generic store (the establishment's plugin settings, rule 26) |
   | `validate(id, values)` | no | cross-field checks beyond the field types' own (rule 11); returns `{ path: message }` |

3. **Three subjects ship with this spec:**
   - **lodging** — declared by the core (`server/src/studio/lodgingSubject.js`): instances = properties; card
     `stay`; modules offered = guest-app's lodging set, none locked, tiles = all but `orders`; capabilities
     `booklet, shop, smartHome`; Infos sections « Wifi » and « Contacts d'urgence » (**amended 2026-12-09, `guest-app-establishment-contacts-and-directions.md` rule 5:** « Contacts », read-only lines of the estate's list with « Modifier dans Réglages »; the module list gains « Venir au domaine », not a tile);
   - **bath** — declared by `hourly-resources`: instances = per-hour resources sold outside a stay; card
     `session`; modules offered = the bath set, `session` locked, tiles = gate, shop, booklet, contacts;
     capabilities `booklet`; Infos sections « Contacts » (new for a bath, rule 25) and « Écran de fin de séance »
     (gift and booking addresses); facts = gate access, sold items;
   - **establishment** — declared by `guest-app`, singleton, group `settings`: screens Service, Pratique,
     Application, Photos (rule 27), its own `store` over the plugin settings and tables.
4. **guest-app owns the engine, not the subjects.** It supplies to every place subject: the « Application »
   section (in the app or not, home photo) at the top of Infos, the Modules screen built from its module
   catalogue filtered by `modules.offered`, and the Livret / Boutique / Domotique screens named by
   `capabilities`. A subject never redefines these; it only opts in.
5. **Nothing about a subject is hard-coded outside its declaration.** Adding a subject (a sauna sold by the hour)
   is a declaration in its plugin: no change in the Studio, in guest-app's routes, or in its tables.

### B. Screens, sections, fields

6. **A screen** = `{ key, title, icon, save: 'bar' | 'immediate' | 'none', preview: 'home' | 'page' | 'shop' |
   'smartHome' | null, sections[] }`. **A section** = `{ key, title, description?, fields[] }`, optionally
   `toggle` (a switch field drawn in the section's header, as « Application « Mon bain » » today).
   **A field** = `{ key, type, label, help?, value, constraints?, readOnly?, link?, visibleWhen? }`, where
   `visibleWhen` names another field of the screen and the value(s) that show it (pickup place shown only for
   « À retirer »). Every word is French and comes from the server.
7. **The field types are a closed catalogue**, each with one Studio renderer and one server validator:

   | Type | Renderer (Studio) | Server checks |
   |---|---|---|
   | `switch` | MUI Switch with its label | boolean |
   | `text` | TextField, counter when `maxLength` | `required`, `maxLength`, `pattern` |
   | `bilingualText` | `BilingualField` FR/EN, « Non traduit » | FR `required`, `maxLength` each |
   | `url` | TextField | `https://` only, ≤ 300 |
   | `number` | TextField numeric + unit | `min`, `max`, `step`, `unit` |
   | `choice` | ToggleButtonGroup (≤ 3 options) or Select | value among `options` |
   | `checkboxes` | a row of checkboxes | values among `options` |
   | `bedPlan` | `BedPlanField`: floors → rooms → beds editor (specs/guest-app/guest-app-party-and-beds.md) | ≤ 6 floors, 12 rooms, 10 beds, 3 cots per room; stable ids |
   | `media` | `MediaPicker` with `ratio` | media exists |
   | `position` | position text field | lat,lng parse |
   | `readOnly` | value + optional link to GuestFlow (`link: { label, to }`) | never written |
   | `rows` | `RepeatedRows` of sub-fields, « Ajouter » up to `max` | each sub-field by its type, `max` |
   | `moduleList` | `SortableList` of `{ key, label, hint, icon, locked }`, a switch each, drag + « Monter »/« Descendre » | a permutation of the offered keys, locked keys on |
   | `weeklyHours` | 7 days × `RangesEditor` | ≤ `maxRanges`, HH:MM, no overlap |
   | `dateExceptions` | date + « Fermer ce jour » / « Horaires différents » | dates, ranges |
   | `bookletPages` | the booklet list, page editor and blocks (today's `PagesList`, `PageEditor`, `BlockEditor`) | today's booklet rules (`guest-app.md` 16-20) |
   | `shopItems` | today's item cards | today's item rules (22-24, 37bis, 39) |
   | `homeBlocks` | today's Domotique blocks and pickers | `validateHomeBlocks` |
   | `places` | today's places list and `PlaceDialog` | `validatePlace` |
   | `mediaLibrary` | today's photo grid, upload, alt texts | upload rules, alt ≤ 200 |
   | `demoLink` | today's `DemoLinkSection` | — |
   | `posters` | per lodging « Imprimer l'affiche » / « Régénérer » | — |
   | `action` | a button, optional confirmation dialog | per action (rule 13) |

   Adding a type is a change of this spec, the Studio and the server together — never a subject-local widget.
8. **Composite types keep their own operations** (booklet pages and blocks, shop items, places, media, home
   preview) behind one generic route: `POST /studio/subjects/:type/:id/fields/:field/ops/:op`. The field's type
   handler on the server routes the operation; the Studio never calls a subject-specific URL.
9. **Values come with the screen.** `GET` of a screen returns the descriptors with their current `value`s; the
   Studio keeps a draft of the screen's values and nothing else.
10. **Save `bar`**: the `PageActionBar` Save / Cancel, enabled only when the draft differs; Save sends the whole
    draft (`PUT`), the server validates every field then `validate()`, and writes all or nothing. **`immediate`**:
    each change is sent at once (booklet order, publish switches, places). **`none`**: read-only screen.
11. **Refusals name the field.** A refused save answers `422 { message, errors: { 'contacts.2.name': '…' } }`:
    the Studio draws each message under its field (path into `rows` and composite types included) and the first
    one in an alert; the draft stays. No message is ever written by the Studio (« Adresse en https:// » comes from
    the server), and the Studio never guesses which field a message belongs to.
12. **Dirty guard unchanged**: leaving a screen with an unsaved draft asks first, wherever one goes.
13. **Actions** (`Publier`, `Synchroniser`, `Régénérer le lien`, `Imprimer l'affiche`) are declared on the screen
    or the field: `{ key, label, icon, color, confirm?: { title, message, confirmLabel }, disabledWhenDirty? }`;
    the Studio draws them in the page bar (`actionsBefore`) or under their field and posts
    `POST …/actions/:action`. The answer may carry a fresh screen, a file to open, or a message.
14. **Icons and module glyphs** come from one closed set shared by the Studio and the guest app
    (`apps/guest/src/components/Icon` names): a subject names an icon, never ships one.

### C. Navigation

15. **Sidebar**, read from `GET /studio/subjects`: « Lieux » lists every instance of every `places` subject, by
    subject `order` then name (lodgings, then baths), greyed with its `stateLabel` when out of the app; under the
    selected instance, its screens; then « Réglages » with the `settings` subjects' screens. The first instance
    opens by default.
16. **URLs** are `/:slug/:id/:screen[/:sub]` (`/logement/2/modules`, `/bain/2/infos`,
    `/logement/2/livret/14`), and `/:slug/:screen` for a singleton (`/etablissement/service`). The former
    addresses redirect: `/:propertyId/:screen…` → `/logement/:propertyId/:screen…`, `/bain/…` unchanged,
    `/reglages/service|pratique|application|photos` → `/etablissement/…`, `/reglages/mon-bain` → the first bath.
17. **An unknown subject, instance or screen** shows the Studio's empty state with a way back, never a blank page.

### D. The preview

18. **The Studio builds the preview.** The phone frame, its iframe, the guest components it draws with
    (`HeroHeader`, `StayCard`, `SessionCard`, `HomeTiles`, `QuickTile`, `BlockList`, `ProductCard`,
    `SmartHomeBody`, the tab bar), the FR/EN and day/night toggles, the redraw on every change: all Studio.
    GuestFlow sends information, never markup or layout.
19. **The Studio sends the draft, GuestFlow answers the information.** On every change of a screen that has a
    `preview` (debounced 300 ms), the Studio posts the draft: `POST …/screens/:screen/preview { values, lang,
    focus? }`. The answer is one **preview model** per kind:
    - `home`: `{ appName, brand: { title, sub }, hero: { url }, eyebrow, greeting, card: { kind, …sample },
      tiles: [{ key, label, icon, external }], tabs: [{ key, label, icon }] }`;
    - `page`: `{ eyebrow, page (resolved blocks), nextTitle, tabs }`;
    - `shop`: `{ title, categories: [{ name, items: [{ title, priceLabel, priceUnitLabel, included, imageUrl, soldOut }] }], tabs }`;
    - `smartHome`: today's server payload, unchanged;
    - `bedPlan`: the guest's « Couchages » page on the draft's plan (`guest-app-party-and-beds.md` rule 39).
    The previous model stays drawn while the next one is computed; a refused draft keeps the last good model with
    the badge « Aperçu figé : corriger les champs signalés » (today's Domotique behaviour, now everywhere).
20. **The tiles are the guests' tiles.** The `home` model's tiles are computed by the same server functions as
    the real `/me` (`tileEntries` for a stay, `shownModules` for a session) on the draft's modules and the
    subject's `facts`: a module whose prerequisite is missing (no wifi configured, nothing sold, no contact, no
    published page) is not a tile in the preview either. The Modules screen says why next to the module
    (`hint` from the server: « Sans tuile tant qu'aucun article n'est en vente »).
21. **The sample card is the provider's.** `card.sample(id, lang)` writes the sample stay (« 6 → 9 nov. ·
    4 pers. · Jour 2 sur 3 ») in the preview's language, or states the facts of the sample session (rule 29); the greeting
    name (« Marie ») is guest-app's. Nothing in the Studio writes a sample.
22. **One preview vocabulary.** The `home` model is the same for every subject; the card `kind` selects
    `StayCard` or `SessionCard`. There is no view per subject: a new subject with a new card kind is a change of
    this spec (rule 7's discipline).
23. **The preview page is versioned with the Studio.** `preview.html` is revalidated on every load (#1262), and
    the Studio's message carries the Studio build's id: a frame from another build reloads itself before
    drawing. The id is the guest-app plugin's version (`STUDIO_BUILD_ID` overrides it), never the build time:
    the same sources must build the same package, or the release refuses the plugin as changed under an
    unchanged version (`plugins-phase-4-registry.md` rule 27). A changed Studio always ships under a new version,
    so two builds that differ never share an id.

### E. Storage and migration

24. **guest-app stores every place subject's values generically**: one row per `(type, instanceId)` in
    `guest_app_subject_values` with a JSON object keyed by field key, written only through the engine after
    validation. Composite types keep their own tables (booklet, items, places, media, home blocks, service hours):
    their field handler reads and writes them.
25. **The former columns.** *(The one-time copy of `guest_app_lodgings` and `guest_app_bath_spaces` into `guest_app_subject_values` has run in production and was deleted 2026-12-18; specs/tech/prune-run-migrations.md.)* The old columns are no longer read and are dropped one release later (`Migration` changelog entry); until then a save mirrors the values into them. `lodgingCode` and `bookletSeededAt` are not Studio values and stay in `guest_app_lodgings`. The booklet's `propertyId = -resourceId` scope of a bath is kept, derived by the engine from `(type, id)`.
26. **The establishment keeps its storage** (plugin settings `appName, guestHost, soliomapUrl, soliomapEmbed,
    maxOrderTotal, fulfilment, pickupPlace, estatePosition, arrival*`; tables of service hours, places, media,
    demo links) through its `store`: no data moves.
27. **Every reader of these values reads through one model** (`subjectValuesModel`): `lodgingsModel`,
    `bathSpacesModel`, the session and bath-session controllers, the booklet resolver and the demo keep their
    behaviour and their payloads to the guest app; only their source changes. `/me`, `/lodging` and every
    guest-facing payload are unchanged byte for byte for the same data (rule 9bis of the bath spec holds).
28. _(2026-12-09)_ **The Livret list fits a 390 px phone.** A page row's badges wrap (« Partagée avec Mon bain · Bain nordique »),
    « Monter » / « Descendre » drop under the title on `xs`, and a section that holds a single bare field clamps its grid to one
    `minmax(0,1fr)` track, so no Livret screen scrolls sideways. Test: `PagesList.phone-width.test.jsx`.
29. _(2026-12-09)_ **A session sample states facts, the app words them.** A `session` card's `sample(id)` returns
    `{ resourceName, date, start, end, people, state, countdownSeconds }`; guest-app words it with the functions « Ma séance »
    uses (`dayLabel`, `timeLabel`, the state words, `countdownLabel`): « sam. 12 déc. · 19 h–21 h · À venir · Dans 2 h 15 » /
    « Sat 12 Dec · 19:00–21:00 · Coming up · In 2 h 15 ». The preview never prints a label the real app does not. Test:
    `studio-preview-models.unit.test.js` (rule 21).
    _Amended 2026-12-09 (December loop):_ a sample with no `date` comes from an older provider that already carries its own
    words; guest-app passes it through unchanged, so the two plugins can be updated one at a time. The reverse pairing
    (hourly-resources ≥ 1.31.1 with guest-app ≤ 1.22.1) is not handled: the preview card then shows no day, time or state
    words, and crashes nothing. Test: `studio-preview-models.unit.test.js` (« older provider … unchanged »).
30. _(2026-12-09)_ **A bath space works only while its resource is sold outside a stay** — the rule the Studio's instance list
    already applies (`sellableExternally = 1`). `bathSpaces.findEnabled` / `listEnabled` apply it too: untick « vendu aux
    extérieurs » and the space's links, sessions and place in the demo stop at once; tick it again and the saved values are back
    (they are kept). Test: `bath-space-sold-outside.unit.test.js`.
31. _(2026-12-09)_ **A Studio tab left open across an update reloads once when a lazy chunk is gone** (`vite:preloadError`, the
    guest app's own second-miss reload); a second failure within 10 s is left to surface, never a loop. The current build has no
    dynamic import, so this is a guard for the day it has one. Test: `chunkReload.test.js`.
32. _(2026-12-09)_ **A read-only field never repeats its section's title** (audit studio-r2-3; « Contacts » was printed twice on the lodging
    and bath Infos screens). When a `readOnly` field's label equals the title of the section it sits in, the Studio does not print the
    label (it stays the accessible name of the list). Test: `ReadOnlyField.section-title.test.jsx`.
33. _(2026-12-09)_ **The establishment shows the app address, it does not take it** (decided by Adrien, studio-r2-2). The Application
    screen's « Adresse de l'app clients » is a `readOnly` field with the link « Modifier dans Paramètres › Intégrations » (target `/settings/integrations?tab=guest-app`, the guest-app tab); `guestHost` is no
    key of the establishment's save (a PUT carrying it answers « Champ inconnu. »), and the own-host refusal (plugins rule 58) lives only on
    `PUT /api/guest-app/studio/settings`, the route of the Intégrations card. Test: `studio-app-address.unit.test.js`.

**Edge cases:**
- A plugin declaring a subject is switched off → its instances leave « Lieux » at the next read; an open screen
  of it answers 404 `SUBJECT_UNAVAILABLE`, drawn as the empty state « Ce lieu n'est plus proposé dans le
  Studio » with « Retour ».
- Two plugins declare the same `type` → the second activation is refused (`STUDIO_SUBJECT_TAKEN`).
- A property is deleted in GuestFlow → its instance disappears; its stored values stay (like today's rows) and
  come back if the id comes back.
- A field type unknown to the Studio build (a newer server) → the field is drawn as `readOnly` with « Champ non
  pris en charge par cette version du Studio », never dropped silently; Save stays possible for the others.
- A draft is refused while the preview is open → rule 19's frozen badge; Save shows the field errors.
- Preview request fails (network) → the last model stays, a small « Aperçu hors ligne » caption under the phone.
34. _(2026-12-25, loop December 3, guest-shop-11)_ **The phone's top bar carries the screen's title.** The shared page bar leaves its title to the top bar on a phone; the Studio's top bar reads it _(2026-12-26, round 2)_ « A phone » is the page bar's own threshold (under `sm`, 600 px): from 600 px the page bar prints its title itself, so the top bar goes back to « Studio du livret » and the title is never printed twice.
    (`PageTitleProvider`) and shows it below 900 px, « Studio du livret » otherwise or when no screen is open. Test: `StudioShell.phone-title.test.jsx` (2).

---

## 4. Architecture

> Fat backend, thin frontend: every label, value, rule, prerequisite and sample is the server's. The Studio
> keeps only drafts, navigation, the dirty guard and drawing — including the preview's drawing, by Adrien's
> decision (rule 18).

### 4.1 Server side

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| sdk | `server/src/plugins/sdk/createContext.js` | T | `ctx.studioSubject(declaration)` — keyed registry, validation of the declaration (rule 2) |
| sdk | `server/src/plugins/sdk/studioSubjects.js` | C | Declaration schema, `type` uniqueness, `listLive()` / `get(type)` honouring `isLive`, core registration path |
| sdk | `server/src/plugins/sdk/version.js` | T | SDK MINOR bump (new member) |
| core | `server/src/studio/lodgingSubject.js` | C | The lodging declaration: instances from `properties`, `stay` card sample, modules offered, Wifi / Contacts sections, facts |
| core | `server/src/index.js` (or the plugin boot) | T | Registers the core's subjects |
| hourly-resources | `server/src/plugins/hourly-resources/studioSubject.js` | C | The bath declaration: instances, `session` card sample, bath modules, Contacts / Écran de fin sections, facts (gate access, sold items) |
| hourly-resources | `server/src/plugins/hourly-resources/index.js`, `server/src/plugins/hourly-resources/manifest.json` | T | Declares it; version bump, French changelog |
| guest-app | `server/src/plugins/guest-app/studio/engine.js` | C | Builds subjects list, screens and sections from declarations + guest-app's own screens (rule 4); dispatches save, preview, ops, actions |
| guest-app | `server/src/plugins/guest-app/studio/fieldTypes/*.js` | C | One module per type: descriptor shape, value read/write, validation, operations (composite types wrap today's controllers' logic) |
| guest-app | `server/src/plugins/guest-app/studio/previewModels.js` | C | The five preview models from a draft (rule 19), tiles through `tileEntries` / `shownModules` (rule 20) |
| guest-app | `server/src/plugins/guest-app/studio/establishmentSubject.js` | C | The establishment declaration and its `store` over settings and tables |
| guest-app | `server/src/plugins/guest-app/studio/placeScreens.js` | C | Modules, « Application » section, Livret, Boutique, Domotique screens offered to place subjects |
| guest-app | `server/src/plugins/guest-app/controllers/studioSubjectsController.js` | C | The generic routes (4.3), thin |
| guest-app | `server/src/plugins/guest-app/routes/admin.js` | T | Mounts the generic routes; removes the Studio-only routes replaced by them (`/studio/lodgings`, `/studio/bath-spaces/*`, `/lodgings/:id` PUT from the Studio, `/bath-spaces/*`, `/studio/settings`, …) — routes still used by GuestFlow's own client stay |
| guest-app | `server/src/plugins/guest-app/models/subjectValuesModel.js` | C | `guest_app_subject_values` read/write |
| guest-app | `server/src/plugins/guest-app/models/lodgingsModel.js`, `server/src/plugins/guest-app/models/bathSpacesModel.js` | T | Read values through `subjectValuesModel` (rule 27), same outputs |
| guest-app | `server/src/plugins/guest-app/migrations.js` | T | New table + copy (rule 25) |
| guest-app | `server/src/plugins/guest-app/modules.js`, `server/src/plugins/guest-app/bathModules.js` | T | Module catalogue = the single source of labels, hints, icons; prerequisite hints for the Modules screen |
| guest-app | `server/src/plugins/guest-app/controllers/lodgingsController.js`, `server/src/plugins/guest-app/controllers/bathAdminController.js`, `server/src/plugins/guest-app/controllers/studioSettingsController.js`, `server/src/plugins/guest-app/controllers/studioController.js`, `server/src/plugins/guest-app/controllers/itemsController.js`, `server/src/plugins/guest-app/controllers/placesController.js`, `server/src/plugins/guest-app/controllers/homeController.js`, `server/src/plugins/guest-app/controllers/serviceHoursController.js` | T | Their validation and writes move behind the field types; what GuestFlow's own client still calls stays |
| guest-app | `server/src/plugins/guest-app/manifest.json` | T | Version bump (Y), French changelog, SDK range |

### 4.2 Client side — the Studio (`apps/studio/src`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| App | `server/src/plugins/guest-app/apps/studio/src/App.jsx` | T | Generic routes `/:slug/:id/:screen/*`, redirects of rule 16 |
| components | `server/src/plugins/guest-app/apps/studio/src/components/StudioShell.jsx` | T | Sidebar from `GET /studio/subjects` (rule 15) |
| components | `server/src/plugins/guest-app/apps/studio/src/components/SubjectScreen.jsx` | C | Loads a screen, keeps the draft, bar/immediate/none save, dirty guard, errors by path, actions, preview wiring |
| components | `server/src/plugins/guest-app/apps/studio/src/components/FieldRenderer.jsx` | C | `type` → renderer; unknown type → read-only notice |
| components | `server/src/plugins/guest-app/apps/studio/src/components/fields/*.jsx` | C | One renderer per type of rule 7 (simple ones new; composite ones move today's `PagesList`, `PageEditor`, `BlockEditor`, item cards, `PlaceDialog`, media grid, `DemoLinkSection`, Domotique blocks into renderers fed by descriptors) |
| components | `server/src/plugins/guest-app/apps/studio/src/components/PhonePreview.jsx` | T | Posts the model + build id (rule 23) |
| preview | `server/src/plugins/guest-app/apps/studio/src/preview/PreviewApp.jsx` | T | One `home` / `page` / `shop` / `smartHome` / `bedPlan` drawing from the models; card slot by `card.kind`; no sample data |
| services | `server/src/plugins/guest-app/apps/studio/src/services/api.js` | T | Only the generic routes |
| hooks | `server/src/plugins/guest-app/apps/studio/src/hooks/useScreenDraft.js` | C | Draft, dirty, debounced preview post |
| components | `server/src/plugins/guest-app/apps/studio/src/components/PlaceList.jsx`, `server/src/plugins/guest-app/apps/studio/src/components/StudioIcon.jsx` | C | « Lieux » (rule 15) and the closed icon set (rule 14), by the names the server sends |
| components | `server/src/plugins/guest-app/apps/studio/src/components/PagesList.jsx`, `server/src/plugins/guest-app/apps/studio/src/components/PageEditor.jsx`, `server/src/plugins/guest-app/apps/studio/src/components/PlaceDialog.jsx`, `server/src/plugins/guest-app/apps/studio/src/components/MediaPicker.jsx`, `server/src/plugins/guest-app/apps/studio/src/components/MediaDialog.jsx`, `server/src/plugins/guest-app/apps/studio/src/components/BilingualField.jsx`, `blockEditors/*` | T | The former presentational components, fed by descriptor data: every word is the field's `props.texts` / `props.dialog`, the photos come from the screen (`MediaContext`) |
| utils | `server/src/plugins/guest-app/apps/studio/src/utils/screenValues.js`, `server/src/plugins/guest-app/apps/studio/src/utils/studioPaths.js`, `server/src/plugins/guest-app/apps/studio/src/utils/texts.js` | C | The draft's shape and the save's payload, the addresses of rule 16, the `{placeholder}` fill of the server's sentences |
| config | `server/src/plugins/guest-app/apps/studio/vite.config.js` | T | Defines the Studio build id (`__STUDIO_BUILD_ID__`, rule 23) |
| pages | `ModulesPage`, `PlaceInfoPage`/`LodgingInfoPage`, `BookletPage`, `ShopItemsPage`, `HomeAutomationPage`, `Bath*Page`, `ServicePage`, `PlacesPage`, `SettingsPage`, `MediaLibraryPage` | removed | Replaced by `SubjectScreen` + renderers |
| constants | `server/src/plugins/guest-app/apps/studio/src/constants/studio.js` | T | Loses `MODULES`, `BATH_MODULES`, `BATH_TILES`, `NOT_A_TILE`, `HOME_BLOCKS` texts, `GUESTFLOW_LINKS`; keeps only drawing constants |
| utils | ~~`server/src/plugins/guest-app/apps/studio/src/utils/previewViews.js`~~ | removed | Replaced by the server's preview models |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| Consumed | `PageActionBar`, `ErrorAlert`, `LoadingState`, `EmptyState`, `ConfirmDialog`, `StudioPage`, `Section`, `SortableList`, `BilingualField`, `MediaPicker`, `RangesEditor`, guest components of rule 18 | unchanged look |
| Created (generic) | `SubjectScreen`, `FieldRenderer`, one renderer per field type | the Studio's whole surface; any subject uses them |
| Specific | none | by construction — a subject-specific component is a review refusal |

### 4.3 API contract (admin session, `/api/guest-app`)

| Method | Endpoint | Body | Response |
|---|---|---|---|
| GET | `/studio/subjects` | — | `{ groups: [{ key: 'places'\|'settings', title, subjects: [{ type, slug, label, icon, singleton, instances: [{ id, name, enabled, stateLabel }], screens: [{ key, title, icon }] }] }] }` |
| GET | `/studio/subjects/:type/:id/screens/:screen` | — | `{ title, chip, save, preview, actions, sections }` (rule 6), values included |
| PUT | `/studio/subjects/:type/:id/screens/:screen` | `{ values }` | `200 { screen, instance: { enabled, stateLabel } }` · `422 { message, errors }` |
| POST | `/studio/subjects/:type/:id/screens/:screen/preview` | `{ values, lang, focus? }` | `200 { model }` · `422 { message, errors }` |
| POST | `/studio/subjects/:type/:id/screens/:screen/actions/:action` | `{ values? }` | `{ screen?, open?, message? }` |
| POST | `/studio/subjects/:type/:id/fields/:field/ops/:op` | per op | per op (composite types) |

`:id` is `main` for a singleton. Errors: `404 SUBJECT_UNAVAILABLE`, `404 SCREEN_NOT_FOUND`, `422` field errors,
`409` for an action refused by state (QR of a lodging out of the app).

---

## 5. Data model

- **New** `guest_app_subject_values (type TEXT, instanceId TEXT, valuesJson TEXT NOT NULL, updatedAt TEXT,
  PRIMARY KEY (type, instanceId))`.
- **Copied** from `guest_app_lodgings` and `guest_app_bath_spaces` (rule 25), idempotent (`INSERT OR IGNORE`),
  run once by migration id. No value changes; a bath gains nothing but the possibility to enter contacts.
- **Kept**: `guest_app_lodgings.lodgingCode`, `.bookletSeededAt`; every booklet, items, places, media, home
  blocks, service hours table; the plugin settings.
- **Dropped later**: the Studio columns of `guest_app_lodgings` and the table `guest_app_bath_spaces`, in the
  release after this one, once production has run the copy.

**Data impact:** none lost — a copy, then reads switch. Risk: a reader left on the old columns would show stale
values after an edit; rule 27's test pins every reader on the new model.

## 6. UI / UX

The Studio looks the same: same shell, same bar, same sections and fields, same preview frame. What changes
for the operator:

- the addresses (`/logement/2/modules`), with redirects;
- a bath's « Infos » gains a « Contacts » section (name, role, phone — like a lodging's emergency contacts);
- module labels and hints are the server's (EN « Guide » since 2026-12-25 — « Booklet » before —, « Urgences & contacts » — the client's « Guide » /
  « Urgences » disappear), and a module without its prerequisite says so;
- the preview shows only tiles a guest would see; the Domotique label limit shown is the real one (24);
- a refused field is marked under itself on every screen (today only Domotique and Pratique do it);
- « Réglages · tous les logements » becomes « Réglages », its four screens unchanged in content.

**Responsive:** unchanged — preview beside the screen from 1200 px, under it below; renderers reuse today's
controls, so xs behaviour (stacked rows, 44 px targets, full-screen dialogs) is preserved; the sidebar is the
drawer on phone as today.

**PageActionBar:** every screen: title = screen title, chip = instance name (none for a singleton), Save /
Cancel when `save: 'bar'`, declared actions in `actionsBefore`.

## 7. Test plan

### Server unit tests (`server/src/plugins/guest-app/tests/`, `server/src/tests/`)
- [x] `studio-subject-registry.unit.test.js` — rules 1, 2, 5: declaration validation, unique type, live/off plugin
- [x] `studio-subject-screens.unit.test.js` — rules 3, 4, 6, 9, 15: lodging / bath / establishment screens and sections
- [x] `studio-field-types.unit.test.js` — rule 7: each simple type's validation; composite ops routed (rule 8)
- [x] `studio-subject-save.unit.test.js` — rules 10, 11: all-or-nothing, error paths into rows
- [x] `studio-preview-models.unit.test.js` — rules 19-22: home/page/shop models; tiles equal `/me`'s for the same data; sample from the provider
- [x] `studio-subject-values-migration.unit.test.js` — rule 25: copy, idempotence, no value change
- [x] `studio-subject-readers.unit.test.js` — rule 27: `/me` and `/lodging` payloads identical before/after for a lodging and a bath
- [x] `hourly-resources` `studio-bath-subject.unit.test.js` — rule 3: the bath declaration
- [x] SDK floor tests updated (`sdk-v2-plugin-ranges`, `plugin-core-hardening-floor`)

### Studio (Vitest, `apps/studio/src/__tests__/`)
- [x] `FieldRenderer.types.test.jsx` — one case per type, unknown type (17 tests); `FieldRenderer.composites.test.jsx` — the composite types and what the former pages pinned (18)
- [x] `SubjectScreen.save.test.jsx` — bar / immediate / none, dirty guard, errors by path, actions with confirmation, frozen and offline preview (13)
- [x] `StudioShell.subjects.test.jsx` — sidebar groups, order, greyed instances (5)
- [x] `App.redirects.test.jsx` — rules 16-17 (14)
- [x] `PreviewApp.models.test.jsx` — StayCard / SessionCard by `card.kind`, build id reload (9); the frozen badge is `SubjectScreen.save.test.jsx`'s
- [x] kept or adapted: `PageEditor.blocks` (6), `PageEditor.save` (4), `ButtonEditor.places` (1), `api.refusals` (4), `api.plugin-inactive` (2), `richText` (3) — 96 Studio tests in all

### Regression guard — before / after (Adrien, 2026-12-08: « fais très attention de ne pas introduire de régression »)
The refactor rewrites every Studio screen; nothing covered the Studio in E2E. Three guards, all mandatory before
the PR:
- [x] **Reference captures, taken before any code** (done 2026-12-08, outside the repository:
  `guestflow-dev/studio-baseline/`): a frozen fixture DB, and 21 screens × 3 widths (1280, 900, 390) with each
  screen's page text, preview text and API requests. After the refactor, the same script on the same fixture
  produces `apres/`; a side-by-side HTML report lists, per screen and width, the two captures and the text
  differences. Every difference is either a change this spec names (§6) or a regression to fix.
- [x] **Characterization E2E, written first on the current code** (`e2e/specs/studio/*.spec.js`, 33 tests), green on
  master's Studio *before* the refactor, kept green after with no change but the addresses: per screen, load,
  edit, Save, reload, value kept; Cancel restores; dirty guard on leaving; a refused value shows its message
  under the field; preview redraws on a change (lodging and bath); booklet publish, share, new page; shop sell
  switch; service hours; places dialog; media alt texts.
- [x] **Guest payloads pinned** (rule 27): `/me`, `/lodging`, `/booklet` of a lodging stay, a bath session and
  the demo, recorded before and compared byte for byte after.

### Manual UI verification (desktop 1280, tablet 900, phone 390)
_Not run by the client phase: the after-capture and its side-by-side report are the reviewer's (§10, last note)._
- [ ] Every former screen of a lodging, the bath and the four settings: same content, same saves
- [ ] Bath contacts entered → « Contacts » tile appears in the preview and in a real « Mon bain »
- [ ] A module without prerequisite: absent from the preview, explained on Modules
- [ ] Refused URL on the bath's end screen: message under the field, preview frozen
- [ ] Old addresses redirect; a switched-off `hourly-resources` removes the bath from « Lieux »
- [x] E2E suite green (Studio specs: only `e2e/fixtures/studioRoutes.js` and three assertion lines changed, §10)

## 8. Out of scope

- Changing what guests see: every guest payload is unchanged (rule 27).
- New subjects (sauna, room): the interface allows them; none is declared here.
- Moving the booklet tables off the numeric `propertyId` scope (`-resourceId` for a bath).
- A visual redesign of the Studio.
- Letting a plugin ship its own Studio widget or preview layout (rules 7, 22 forbid it by design).

## 9. Open questions

_(none — resolved with Adrien on 2026-12-08: SDK declaration per plugin; typed sections and fields; preview
built by the Studio from information GuestFlow returns for the posted draft; generic storage in guest-app;
the shared settings as the singleton « Établissement »; one PR.)_

Resolved from the interactive summary (Adrien, 2026-12-08):
- Q1 — who declares the lodging subject? → **the GuestFlow core** (rule 3), through the same registration path
  as the plugins.
- Q2 — a module whose prerequisite is missing? → **absent from the preview, explained on Modules** (rule 20).
- Q3 — when are the old columns dropped? → **in the next release** (rule 25, §5).

---

## 10. Implementation notes — server phase (2026-12-08)

The server side of §3 (rules 1-27), §4.1, §4.3 and §5 is built; the Studio client is rewritten in the next phase, so the former routes stay and write to the same store (rule 27). Where
the build had to choose, it kept today's behaviour and recorded the choice here.

- **SDK 2.66.0.** `ctx.studioSubject(declaration)`, `STUDIO_SUBJECT_TAKEN`, `sdk.core.studioSubjects.{list, get, declared}`; the core registers the lodging with `studioSubjects.registerCore`
  (`server/src/index.js`, before the plugins boot). The closed icon set (rule 14) is the guest app's `Icon` names plus `modules`, `photos`, `application`, `service`, which the Studio's screens need.
- **Facts (rule 2).** guest-app computes the inputs of the prerequisites it owns — sold items, wifi, contacts, published places, Soliomap, Domotique readiness, published booklet pages — from the
  draft's values and its own tables, with the very functions `/me` and « Mon bain » use (`sessionController.factsOf`, `bathSessionController.factsOf`). The provider's `facts(id)` is merged over them
  (today: `gateAccess`, which only the gate plugin's liveness tells).
- **Two optional declaration members** for a place: `application` (the words of guest-app's « Application » section — title, `description` as a string or `{ on, off }`, `offNote`, `toggleLabel`
  with `{name}`, `nameLink`, `hero { label, ratio, help }`) and `label.infosTitle`. The lodging's and the bath's words differ today (« Application clients pour ce logement » /
  « Application « Mon bain » »), so they are the providers'; guest-app still draws the section (rule 4).
- **The module catalogue follows the card kind**: `stay` → `modules.js`, `session` → `bathModules.js`; each entry carries `hint`, `icon` and `unmet` (the prerequisite's warning, « Sans tuile tant
  qu'aucun article n'est en vente »). The Modules screen's `moduleList` value is `[{ key, on, label, labelEn, hint, icon, locked, tile, warning }]`.
- **Screens.** A subject's `screens` merge by key: `infos` sections are appended after guest-app's; any other key is a screen of its own. Field keys are unique within a subject (the operations route
  addresses a field by key); a dotted key (`wifi.network`) addresses a nested value. A field definition may carry `visibleWhen { field, equals }`, `transient` (judged, never stored: `hoursScope`,
  `hoursOwn`), `hidden`, `check(value, env)` and `read(env)`; a screen action is `{ key, label, icon, color, tooltip, disabled, confirm }`.
- **Booklet scope** (§4.1 « derived by the engine from `(type, id)` ») is a table in the engine: `lodging` +id, `bath` −id. A new place type has no booklet scope until it is added there.
- **Operations reuse the controllers.** A composite type's operation calls today's Express handler through an in-process request (`studio/util.js` `invoke`), so the validation is the controllers' own and
  is not copied; their refusals are re-shaped as `{ message, errors }`. Upload goes through `ops/upload` (multer parses the multipart body on the operations route).
- **Descriptor additions** the Studio needs and rule 6 did not list: screen `previewTitle`, `subject { type, id, slug }` and `media` (the photo library, on a screen holding a `media`, `shopItems` or
  `bookletPages` field); field `props` (type-specific words and limits), `hidden`, `options`; a `shopItems` value also carries each article's `subtitle`, `link`, `stockBadge` and `stockLine`.
- **Preview models** carry a `kind`, a `caption`, an `emptyLabel` and the `activeTab` beside rule 19's members; `smartHome` wraps today's payload as `data`; `page` adds `hiddenNote`. The tabs are the guest
  app's tabs for the modules a guest of the place is shown (the saved values, not the Studio's former fixed list). A page preview is `focus: { pageId }`; a shop preview reads `items` of the draft.
- **Where a screen differs from today's, on purpose** (all within §6): « Pratique » saves its two settings sections with the page bar, not with a button each; « Application » lists the QR codes as one
  section of items; « Publier » is the booklet's bar action for the bath too; the app name's limit is the server's 60, the Domotique label's the server's 24; the sell-switch refusal of an
  article is `items.<n>` with the article's title in the message.
- **Storage.** `lodgingsModel` and `bathSpacesModel` read and write `guest_app_subject_values`; the lodging's `lodgingCode` and `bookletSeededAt` stay in `guest_app_lodgings`. The wifi password is stored
  encrypted under `wifi.passwordEncrypted`. The plugin's data summary counts the lodgings from the new table. Two existing suites that asserted the old columns (`guest-app-lodging-config`,
  `guest-app-local-amenities`) now assert the new store; no behaviour they pin changed.
- **Tests (server).** `studio-subject-registry` (11 tests), `studio-subject-screens` (10), `studio-field-types` (19), `studio-subject-save` (12), `studio-preview-models` (14),
  `studio-subject-values-migration` (7), `studio-subject-readers` (5), `hourly-resources` `studio-bath-subject` (8); the SDK floor suites updated.

---

## 11. Implementation notes — client phase (2026-12-09)

The Studio (`apps/studio/src`) is rewritten as the generic engine of §3.B-D: `App.jsx` (routes of rule 16), `StudioShell` (rule 15), `SubjectScreen` (rules 6, 9-14, 17, 19), `FieldRenderer` and
one renderer per type in `components/fields/` (rule 7), `PhonePreview` and `PreviewApp` (rules 18-23). The hand-written pages, `utils/previewViews.js` and the business knowledge of
`constants/studio.js` are removed; what stays there is `WEEKDAYS` (the « Pratique » place dialog draws its hours with it). Where the spec was silent the build kept today's behaviour; each choice:

- **Reuse.** `PagesList`, `PageEditor`, `BlockEditor` + `blockEditors/*`, `PlaceDialog`, `RangesEditor`, `SortableList`, `MediaPicker`/`MediaDialog`, `BilingualField`, `Section`, `StudioPage` keep their look; their words
  now come from the field's `props.texts` / `props.dialog`. `ModuleIcon`, `LodgingSwitcher` and the old pages' tests are replaced (`StudioIcon`, `PlaceList`, `FieldRenderer.*` tests).
- **Cards.** A section holding only one composite type draws it whole (`bare`: rows, weeklyHours, places, bookletPages, shopItems, homeBlocks, mediaLibrary), so the booklet, the shop, the Domotique blocks and the hours
  keep the cards they had; the other fields are laid out by type — two to a row from 900 px for the short ones (a text under 150 characters, a number, a switch, a link, a photo), the others the whole width. One
  visible consequence: the bath's two end-screen addresses share a row on a wide screen (they were stacked).
- **The page bar belongs to the screen**, and a field may take it over: the booklet's page editor sets its own bar (`ctx.setBar`: « Enregistrer le brouillon », « Aperçu », « Publier », « Supprimer la page »), and the photo
  library adds « Envoyer une photo » to it (`ctx.setBarActions`). Declared actions go to `actionsBefore`; `disabled` is drawn as `ariaDisabled`, as « Publier » was.
- **Refusals** (rule 11). A sentence is drawn under its field and nowhere else: the alert carries the server's message only when no drawn field owns its path, otherwise « Corrigez les champs signalés. » (a sentence
  repeated twice on the page would also be twice in a screen reader's reading). An edit clears its field's refusal. The Domotique screen keeps showing the refusals as soon as the draft is refused
  (today's behaviour, pinned by the former tests): for a `smartHome` or `bedPlan` preview the preview's errors are drawn inline too; elsewhere a refused preview only freezes (« Aperçu figé : corriger les champs signalés »).
- **Saving.** The payload is the drafted fields of the screen (every type but the composites that write through their operations). The composite types that read another scope or refresh a list use the operations;
  after a save the hours go back to the scope that was being edited (`restoreAfterSave`), as the page stayed on it.
- **Photos.** The library comes with the screen (`media`); the upload is the `upload` operation of the first `media` / `mediaLibrary` field of the screen, else the `heroMediaId` field every place has (a field key is unique within a subject).
- **Server, small and in keeping with « same texts »:** a screen may carry `savedMessage` (« Enregistré. », « Réglages enregistrés. » — the success sentences of Service, Pratique and Application, which had no other source), a text constraint may carry
  `requiredMessage` (the wifi network and the contact name keep « Le nom du réseau est obligatoire quand le wifi est disponible. » / « Un contact est invalide. »), and the lodging's Livret keeps its sentence
  « L’ordre est propre à chaque logement. Glisser pour le changer. ».
- **Words written by the Studio** (no server source in the contract): « Enregistrer le brouillon » and « Aperçu » on the page editor's bar, « Corrigez les champs signalés. », « Retour » on the empty state, « Aperçu figé : corriger les champs
  signalés » and « Aperçu hors ligne » (rule 19 and the edge cases give them), « …, toujours affichée » on a locked module's switch, the titles « Écran introuvable » / « <Sujet> introuvable ».
- **Booklet sharing** from a lodging's page editor still offers lodgings only (`targets` also lists the baths; `duplicate` and `share` to a bath stay out of the lodging editor, as before).
- **Navigation icon.** A place's Infos screen draws the subject's own glyph (the home, the bath) as the former screens did; the server names it `info`. The bath's « Ma séance » module draws the `clock` glyph the catalogue names (it fell back to the booklet's before).
- **Routes.** The former Studio routes are NOT removed: the guest payload pins (`guest-payloads-studio-refactor`, which must stay unchanged), twenty server suites, the E2E seeding (`e2e/fixtures/studioSeed.js`, which the guard forbids to change)
  and GuestFlow's own client (`/studio/media`, `/studio/settings`, `/items`, `/stock`, `/orders`…) use them as their write path. Their removal is a separate change that moves those fixtures first.
- **E2E guard** (`e2e/specs/studio/`, 33 tests, all green): `studioRoutes.js` carries the new addresses; three assertion lines changed — the bath Livret's « Publier » is the bar's action named « Publier le livret de <bain> » (rule 13);
  « Pratique » saves the position with the page bar and says « Enregistré. » instead of « Position enregistrée. » (the per-section button is gone, §10 server phase).
- **Tests.** Studio Vitest: 96 tests in 12 files (§7). Server: `studio-field-types` +1 (`requiredMessage`), two assertions follow the kept sentences.
- **Still to do by the reviewer:** the after-capture (`studio-baseline/apres/`) and its comparison, and the manual checks of §7.

### 11.x Before / after comparison (2026-12-09)
The reference captures (21 screens × 3 widths, frozen fixture) were compared with the refactored Studio. Fixed after
the comparison: the sidebar heading of the selected place shows its name again (« Aventura lodge », not « Écrans de
Aventura lodge », which stays the list's accessible name); two short fields share a row from 900 px only when they are
consecutive (wifi network and password) — a lone short field and every `url` field take the whole row, as before.
Remaining layout differences, accepted: Application lays « Adresse de Soliomap » on its own row and « Intégrer dans
l'app » beside the order limit; the QR posters are one card; the demo link without a guest host shows its notice
without « Réessayer ».

### 11.z Release fix (2026-12-11)
- Rule 23: the build id was `Date.now()`, so every build of unchanged sources gave a different `guest-app`
  package and the 4.25.1 pre-flight refused 1.24.2 as changed under the same version. It is now the plugin's
  version; `studio-build-id.unit.test.js` (2) holds it.

### 11.y Review fixes (2026-12-09)
- Rule 23: the Studio posts the model on every « ready » of the frame (a counter, not a flag) — a frame of another build
  that reloads itself was left empty until the next edit.
- Rule 11: a save that does not name a required field still needs it once the draft shows it (« À retirer » with no
  pickup place stored, the wifi switched on with no network stored): the stored value is judged, as the former routes did.
- Rule 25: until the former columns are dropped, every save mirrors the values into `guest_app_lodgings` and
  `guest_app_bath_spaces` (password still encrypted), so going back to the previous release reads the same places.
