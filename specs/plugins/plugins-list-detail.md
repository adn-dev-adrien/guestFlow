# Plugins — one page, list and detail

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/plugins-list-detail` |
| **Created** | 2026-12-19 |
| **Author** | Adrien |
| **Related PR** | — |
| **Summary for review** | [`docs/specs/2026-12-19-plugins-list-detail.html`](../../docs/specs/2026-12-19-plugins-list-detail.html) |
| **Builds on** | [`plugins-phase-0-foundation.md`](plugins-phase-0-foundation.md) rules 22–33 (the Plugins page), [`plugins-phase-1-sdk.md`](plugins-phase-1-sdk.md) rule 13 (slot `settings.integrations`), [`plugin-operator-provisioning.md`](plugin-operator-provisioning.md) rule 3 |
| **Replaces** | `integrations-tab-per-plugin.md` (deleted by the implementing PR, its surviving rules are restated here) |

---

## 1. Context

The ergonomics study of 2026-12-18 (`docs/rapports/2026-12-18-etude-ergonomie.html`) found three problems.

- A plugin lives on two pages: « Plugins » (`/parametres/plugins`) installs it, « Intégrations »
  (`/settings/integrations`) sets it up. After « Installer » nothing leads to the settings.
- « Intégrations » is a strip of up to thirteen tabs in an order that is neither thematic nor alphabetical.
  On a phone nothing says that tabs are off screen.
- What ties one property to a platform is split: the iCal feed is in the property sheet, the Booking
  establishment number, the Airbnb listing, the Gîtes de France gîte and the Google code are in « Intégrations ».

The owner chose (2026-12-19): one « Plugins » page in list and detail, and the per-property identifiers typed
in the property sheet, tab « Plateformes & iCal ».

## 2. Goal

One place per plugin: its state, its settings and where it shows in the application, reached from one list
grouped by theme. Installing a plugin opens that place.

## 3. Functional rules

### The page

1. **One page.** `/parametres/plugins` lists the installed plugins; `/parametres/plugins/<pluginId>` is the
   page of one plugin. From 1200 px (`lg`) the list (left, 300 px) and the plugin page (right) are side by side and the
   first plugin of the list is open when the URL names none. Below 1200 px the list is one screen and the plugin
   page another, with a back arrow to the list.
2. **The « Intégrations » page is gone.** Its menu entry is removed. `/settings/integrations`, with
   `?tab=<pluginId>`, `#plugin-<pluginId>` or the Google return `?google=…`, redirects to the matching plugin
   page and keeps the other query parameters. The settings search opens the plugin page of the keyword found.
3. **The list is grouped by theme**, in this order: « Canaux de vente », « Paiement et assurance »,
   « Séjour », « Calendrier et tarifs ». A plugin's group is the `group` field of its manifest; a manifest
   without one goes to a last group « Autres ». Inside a group the order is alphabetical on the name.
4. **Each line of the list** shows the plugin's icon, its name and one state: « À configurer » (amber),
   « Désactivé » (neutral) or nothing when it is active and set up (an update has its own place, `plugin-updates-signalled.md` rule 8). Only one state at a
   time, in that priority. A plugin with an unsaved draft shows the « modifié » dot in place of the state; one
   whose save was refused shows the « refusé » dot.
5. **Search** filters the list on the name and on the keywords the plugin declares. The filter « À configurer (n) »
   of the current page is kept above the list, shown only when n > 0.

### The plugin page

6. **Header:** icon, name, version, state chip, the switch « Actif », and the ⋯ menu (« Désinstaller », « Revenir à
   la version x » when offered). The description sits under it. What the server refuses (`blocker`,
   `actions.*.blockedBy`) is said next to the control before the click, as on the cards today.
7. **« À faire »** — shown only while `setup.needed`: the server's label of what is missing, at the top of the page.
8. **« Réglages »** — the plugin's contributions to the slot `settings.integrations`, in their `order`, drawn as
   they are today. A plugin whose settings live on a page of their own (online payment, gift vouchers, linen,
   promo codes, accounting plan, school holidays, tariff recipes, hourly resources) shows a link « Ouvrir les
   réglages » to that page; one that also contributes sections (hourly resources: outside-stay VAT, ignition
   reminder) shows them and the link beneath. A plugin with neither shows no « Réglages » block.
9. **« Où le retrouver »** — the manifest's `surfaces`, as a list. A surface that names a route is a link. None names the plugin's own page; the four platform plugins say « Fiche du logement › Plateformes & iCal ». A plugin left with no surface shows no block.
10. **« Logements rattachés »** — for a plugin that holds a per-property identifier (rule 16): one line per
    property with the identifier, or « non renseigné », and a link to that property's tab « Plateformes & iCal ».
    Read-only.
11. **Dependencies and update** — « Nécessite » / « Utilisé par » and the chip « Mise à jour x.y.z » keep their
    current behaviour and dialogs; the update banner stays above the list.
12. **An inactive plugin** shows its header, description, « Où le retrouver » and the dependencies, and no
    settings: its client module contributes nothing while it is off.
    > **Sans test** — a plugin that is off contributes nothing through the plugin host, already tested (PluginGate); the page shows what the catalogue sends.

### Saving

13. **One Save for the page.** The action bar's Save writes every plugin page that holds a draft, in the list
    order, and stops on the first refusal, which opens its plugin page. Cancel drops every draft. Opening another
    plugin keeps the draft of the one left. Leaving the Plugins page with a draft asks, as every settings page does; moving inside it (a line of the list, the browser « Retour » between the list and a plugin, or between two plugins) never asks (`staysWithin` of `useDirtyFormGuard`).
14. **An action applied at once says so.** Buttons that act without Save (connect or disconnect Google, create or
    regenerate a secret, test a mailbox, push to Google, the switch « Actif ») are unchanged; a section whose
    every control acts at once carries the caption « Appliqué immédiatement ».
    > **Sans test** — wording only: a caption on sections whose behaviour does not change.

### Installing

15. **« Ajouter un plugin »** (button above the list) opens `/parametres/plugins/ajouter`: the available plugins as
    the current cards, with the search. « Installer » then opens the page of the installed plugin, where « À
    faire » says what is left — also when the install reloads the application or restarts the server (the reload goes to that page). The button and that route exist only where the administrator manages the plugins
    (`user.pluginsManageable`); on a managed space the list and the plugin pages remain, without the switch, the
    ⋯ menu, the update chip or « Ajouter un plugin ».

### Per-property identifiers

16. **They are typed in the property sheet**, tab « Plateformes & iCal », block « Identifiants des plateformes »:
    Booking establishment number (`booking-intake`), Airbnb listing (`airbnb-intake`), Gîtes de France gîte
    (`gites-de-france-intake`), Google code and website page (`google-vacation-rentals`). Each field is drawn by
    its plugin through the new slot `property.platforms`, is absent while its plugin is inactive, and saves on its
    own row like the iCal address of the same tab (« Enregistrer » while the text differs, a toast on success, the refusal under the field; the label is always shown above the box). The block is absent when no plugin contributes.
17. **They leave the plugin's settings card**, replaced by rule 10. The storage does not move: each plugin keeps
    its map in its own settings and its own validation.
18. **Google Vacation Rentals keeps its switch « Publier sur Google »**, the push and its state on the plugin
    page: they are an action of the plugin, not an identifier of the property.

### Access

19. **Who sees it.** The list and the plugin pages are for the administrator, as « Intégrations » was. The route
    condition `pluginsManageable` now guards only « Ajouter un plugin » and the management controls (rule 15).

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | Responsibility |
|---|---|---|
| Plugins | `server/src/plugins/*/manifest.json` (22) | `group` field; `surfaces` wording without « Paramètres › Intégrations » |
| Utils | `server/src/domains/settings/utils/pluginCatalogue.js` | Returns `group`, `groupLabel`, `groupOrder`; `settingsPath` for rule 8 (the plugin's own page, or null); `setup` is `{ needed, label, missing }`; the list comes already grouped and sorted |
| Controllers | `server/src/domains/settings/controllers/settingsSummaryController.js` | Search targets point to the plugin page |
| Plugins | `server/src/plugins/booking-intake/`, `server/src/plugins/airbnb-intake/`, `server/src/plugins/gites-de-france-intake/`, `server/src/plugins/google-vacation-rentals/` | A route `GET`/`PUT /api/<plugin>/properties/:propertyId/identifier` reading and writing one entry of the plugin's map, with the existing validation; the catalogue's per-property recap (rule 10) |
| Shared | `server/src/shared/pluginManifest.js` | `validateManifest` refuses a manifest whose `group` is not one of the four themes (absent: « Autres »); the catalogue, the package build and the registry validate through it |

No schema change. No change to what a plugin stores.

### 4.2 Client side (`client/src/`)

| Layer | File | Responsibility |
|---|---|---|
| Pages | `client/src/pages/PluginsPage.jsx` | List and detail, routes, the single Save (takes over the draft logic of the deleted Integrations page) |
| Pages | `client/src/pages/settings/IntegrationsRedirect.jsx` (new) | `/settings/integrations` leads to the plugin page (`?tab=`, `#plugin-<id>`, `?google=`) |
| Components | `client/src/components/PluginList.jsx` (new) | Grouped list, search, state per line |
| Components | `client/src/components/PluginDetail.jsx` (new) | Header, « À faire », « Réglages », « Où le retrouver », « Logements rattachés », dependencies |
| Components | `client/src/components/PluginAvailableList.jsx` (new) | « Ajouter un plugin »: search and the cards of the plugins not installed |
| Components | `client/src/components/PluginIcon.jsx` (new) | The icon of a plugin, by its manifest name |
| Components | `client/src/components/PluginCard.jsx` | Kept for « Ajouter un plugin » only; the installed-card branches move to `client/src/components/PluginDetail.jsx` |
| Components | `client/src/components/property/PropertyPlatformsTab.jsx` | Block « Identifiants des plateformes », slot `property.platforms` |
| SDK | `client/src/plugins/sdk/PropertyIdentifierInput.jsx` (new) | The identifier field of the property sheet, saved on its own row |
| Plugins | `client/src/plugins/booking-intake/PropertyIdentifierField.jsx`, `client/src/plugins/airbnb-intake/PropertyIdentifierField.jsx`, `client/src/plugins/gites-de-france-intake/PropertyIdentifierField.jsx`, `client/src/plugins/google-vacation-rentals/PropertyIdentifierField.jsx` (new) | One field each, contributed to `property.platforms`; the map leaves their settings card |
| Constants | `client/src/constants/settingsMenu.js`, `client/src/constants/roles.js` | One entry « Plugins »; route condition per rule 19 |
| App | `client/src/App.jsx` | One route `/parametres/plugins/:pluginId?` for the list, `ajouter` and a plugin (« ajouter » refused on a managed space); redirect of `/settings/integrations` |
| Components | `client/src/components/ErrorBoundary.jsx` | The route boundary remounts the page on every address except inside `/parametres/plugins`, so a draft survives from one plugin to the next |
| Hooks | `client/src/hooks/useDirtyFormGuard.js`, `client/src/hooks/useSettingsForm.js` | `staysWithin`: moves inside the Plugins page never ask |
| Services | `client/src/services/pluginsApi.js` | The identifier routes |

Reused as they are: `PageActionBar`, `SettingsFormPage`, `TabDot`, `Contribution`, `useSlot`, `ConfirmDialog`,
`StatusBadge`. `PageTabs` is not touched: the fifteen other pages that use it do not change.

### 4.3 API contract

- `GET /api/plugins` — each plugin gains `group`, `groupLabel`, `groupOrder`, `settingsPath` (string or null) and
  `propertyLinks` (`[{ propertyId, propertyName, value, path }]` or null).
- `GET /api/<plugin>/properties/:propertyId/identifier` → `{ value }`.
- `PUT /api/<plugin>/properties/:propertyId/identifier` `{ value }` → `{ value }`, or 400 with the plugin's message.

## 5. Data model

None. `group` is a manifest field.

## 6. UI / UX

Follows `DESIGN.md`. Summary and interactive mock-up: `docs/specs/2026-12-19-plugins-list-detail.html`.

- **Desktop (≥ 1200 px):** list 300 px, plugin page beside it, the list scrolls on its own under the action bar.
- **Phone:** the list fills the screen; a line opens the plugin page with a back arrow in the action bar. No
  horizontal scroll. Every line and control is at least 44 px high.
- **Motion:** the plugin page fades in over 160 ms, none with `prefers-reduced-motion`.
- **Empty states:** no plugin installed → « Aucun plugin installé » and « Ajouter un plugin »; a search without
  result → « Aucun plugin ne correspond ».

## 7. Test plan

- **Server** (`server/src/tests/plugins-list-themes.unit.test.js`, `server/src/tests/plugin-property-identifiers.unit.test.js`, `server/src/tests/plugin-manifest-group.unit.test.js`, `server/src/tests/plugin-surfaces-wording.unit.test.js`, and the host tests updated for the new paths):
  the four themes and their order, every shipped manifest names one, the sort, `settingsPath`, the managed
  answer's shape, the badge and its priority; the identifier routes (read, write, refusal, empty entry removes) for the plugins.
- **Client** (Vitest):
  - `client/src/pages/__tests__/PluginsPage.test.jsx` (list, install, switch, refusal, uninstall, search, unknown id, managed space);
  - `client/src/pages/__tests__/PluginsPage.single-save.test.jsx` (one Save across plugin pages, the refusal that opens its page, draft kept, dots, Cancel);
  - `client/src/plugins/neat/__tests__/PluginsPage.neat-save.test.jsx` (the Neat page through the bar);
  - `client/src/components/__tests__/PluginDetail.lifecycle.test.jsx` (switch, blockers, dependencies, uninstall and erasure);
  - `client/src/pages/__tests__/PluginsPage.registry.test.jsx` and its siblings (updates, rollback, restart wait, stale confirmation, to-configure);
  - `client/src/__tests__/App.plugins-routes-one-page.test.jsx` (a draft survives the three routes), `client/src/hooks/__tests__/useDirtyFormGuard.stays-within.test.jsx`, `client/src/components/__tests__/PluginDetail.settings-shown.test.jsx` (no contributed section hidden), `client/src/pages/__tests__/PluginsPage.install-landing.test.jsx`, `client/src/pages/__tests__/PluginsPage.phone-list.test.jsx`;
  - `client/src/pages/settings/__tests__/IntegrationsRedirect.test.jsx` (the three old forms and the bare address);
  - `client/src/plugins/sdk/__tests__/PropertyIdentifierInput.test.jsx`, `client/src/plugins/booking-intake/__tests__/PropertyIdentifierField.test.jsx`, `client/src/components/property/__tests__/PropertyPlatformsTab.identifiers.test.jsx` (the property sheet block, absent without a contributing plugin);
  - roles, settings menu, App route and settings-home search tests updated.
- **E2E:** `e2e/specs/plugins/plugins-page.spec.js` (list, switch, uninstall and install back onto the plugin page, redirects, phone) and `e2e/specs/plugins/booking-intake.spec.js` (a Booking number set in the property sheet, read on the plugin page); `e2e/bare/bare-install.spec.js`, `e2e/specs/plugins/neat.spec.js`, `e2e/specs/auth/sidebar-navigation.spec.js`, `e2e/specs/mobile/top-bar-action.spec.js` adapted.
- **Manual:** Chromium and WebKit at 1280, 1100, 900 and 390 px on a copy of real data (amended 2026-12-25, loop dec3 platforms-2: with the side menu and the 300 px list, a plugin page between 900 and 1100 px was 224 px wide; `SummaryItem` stacks its label over its value under 400 px of its own width).

### Implementation notes (2026-12-19)

- The managed list carries no `state` (the hidden-surface guard forbids the word): a plugin with none reads as active.
- The server answers a `badge` (`{ tone, label }`, one state at a time: « Erreur », « À configurer », « Désactivé ») which the list and the page draw.
- Surfaces of the manifests no longer name the plugin's own page; the changelog history of each manifest is untouched.
- `ctx.propertyIdentifier` is declared last in each plugin's `register`, so the plugin's own mount stays its first.
- Other plugin cards (Neat, Meetch, website, Google Agenda, gate access, weather, guest app, domain privatization) still draw their own title under the page's header: to look at in a browser.
- Rule 18 (Google Vacation Rentals): a `properties` PUT from the plugin page may overwrite a code or slug edited in another tab (accepted).

## 8. Out of scope

- Merging the settings of plugins that have their own page into the plugin page (rule 8 links to them).
- The Neat and Meetch settings themselves (kept as they are, owner's choice of 2026-12-19).
- The thirteen settings simplifications of the study (next lot).
- The start assistant's « Plugins » step.

## 9. Open questions

None.

### Resolved (2026-12-19, owner's choices)

1. Rule 8 — plugins with their own settings page → **a link to that page**.
2. Rule 13 — saving → **one Save for every modified plugin**.
3. Rule 3 — order of the list → **four themes**.
4. Rule 18 — Google Vacation Rentals → **the code and the website page move to the property sheet, « Publier » stays in the plugin**.
