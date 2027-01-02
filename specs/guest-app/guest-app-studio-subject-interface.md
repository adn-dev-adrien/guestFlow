# Studio subject interface — one generic Studio, fed and governed by GuestFlow

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Split with** | `guestflow-plugin-guest-app`: rules 4-34 |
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
## 4. Architecture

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

### 4.2 Client side — the Studio (`apps/studio/src`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| pages | `ModulesPage`, `PlaceInfoPage`/`LodgingInfoPage`, `BookletPage`, `ShopItemsPage`, `HomeAutomationPage`, `Bath*Page`, `ServicePage`, `PlacesPage`, `SettingsPage`, `MediaLibraryPage` | removed | Replaced by `SubjectScreen` + renderers |

| Category | Components | Notes |
|---|---|---|
| Consumed | `PageActionBar`, `ErrorAlert`, `LoadingState`, `EmptyState`, `ConfirmDialog`, `StudioPage`, `Section`, `SortableList`, `BilingualField`, `MediaPicker`, `RangesEditor`, guest components of rule 18 | unchanged look |
| Created (generic) | `SubjectScreen`, `FieldRenderer`, one renderer per field type | the Studio's whole surface; any subject uses them |

### 4.3 API contract (admin session, `/api/guest-app`)

| Method | Endpoint | Body | Response |
|---|---|---|---|
| GET | `/studio/subjects` | — | `{ groups: [{ key: 'places'\|'settings', title, subjects: [{ type, slug, label, icon, singleton, instances: [{ id, name, enabled, stateLabel }], screens: [{ key, title, icon }] }] }] }` |
| GET | `/studio/subjects/:type/:id/screens/:screen` | — | `{ title, chip, save, preview, actions, sections }` (rule 6), values included |
| PUT | `/studio/subjects/:type/:id/screens/:screen` | `{ values }` | `200 { screen, instance: { enabled, stateLabel } }` · `422 { message, errors }` |
| POST | `/studio/subjects/:type/:id/screens/:screen/preview` | `{ values, lang, focus? }` | `200 { model }` · `422 { message, errors }` |
| POST | `/studio/subjects/:type/:id/screens/:screen/actions/:action` | `{ values? }` | `{ screen?, open?, message? }` |
| POST | `/studio/subjects/:type/:id/fields/:field/ops/:op` | per op | per op (composite types) |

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
