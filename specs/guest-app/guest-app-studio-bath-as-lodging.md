# Studio — the bath is edited like a lodging

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/studio-bath-as-lodging` |
| **Created** | 2026-12-08 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Superseded by** | `guest-app-studio-subject-interface.md` (2026-12-09): the screens below are now declarations GuestFlow sends to a generic Studio; this text stays as history |

Summary for review: `docs/specs/2026-12-08-studio-bath-as-lodging.html`.

---

## 1. Context

`guest-app-bath-session-access.md` (rule 20) gave every hourly resource sold outside a stay a « Mon bain » space,
edited on one Studio screen, « Réglages › Mon bain »: a card per bath holding the on/off switch, the modules, the
home photo, the two website addresses and the booklet. That screen has no phone preview, and it sits among the
settings every lodging shares, while the bath is a place of its own, with its own guests.

Adrien (2026-12-08): « dans le studio de l'application séjour, je veux que le bain soit géré comme un logement,
c'est-à-dire avec son aperçu à droite et qu'il soit listé dans logements avec Granja et Estiva. Il faut peut-être
renommer le titre de cette liste. » Same rule as the operator side (`bain-comme-logement`): one way of working.

## 2. Goal

The bath appears in the Studio's first list, beside La Granja and L'Estiva, and opens the same kind of screens as a
lodging — each one with the phone preview on the right, drawn by the guest app's own « Mon bain » components.
Nothing changes for the guests: same data, same endpoints for saving, same app.

## 3. Functional rules

1. **One list for the places that have an app.** The Studio's first list holds the lodgings (GuestFlow's order),
   then every bath space (one per hourly resource sold outside a stay, by name) — after the
   lodgings, never mixed with them _(Q3, Adrien 2026-12-08)_. A bath row has
   the bath icon, its resource name, and the same state line as a lodging; switched off it is greyed
   « Hors application », as a lodging is.
2. **The list's title** is « Lieux » _(Q1, Adrien 2026-12-08)_. The shared settings keep « Réglages · tous les logements ».
3. **A bath opens its own screens**, under the list like a lodging's _(Q2, Adrien 2026-12-08: three screens)_:
   - **Modules** — the modules of rule 9 of the bath spec, reordered by drag like a lodging's (`SortableList`),
     « Ma séance » always on (its switch disabled, labelled « toujours affichée »). Saved with the page bar.
   - **Infos du bain** — « Dans l'application » switch (the space's `enabled`), the home photo, « Adresse des bons
     cadeaux », « Adresse de la réservation du bain ». An address that does not start with `https://` is refused
     by the server (unchanged) and shown under its field. Saved with the page bar.
   - **Livret** — the bath's own placements (Q3 of the bath spec): add an existing page, reorder, show/hide,
     remove, « Publier ». Same controls and wording as today.
   A bath has no Boutique (its items are the resource's « Options proposées », edited in GuestFlow) and no
   Domotique.
4. **Preview on the right, from 1200 px; under the screen below**, as `StudioPage` already does:
   - Modules and Infos du bain → the « Mon bain » home: hero (the chosen photo), the « Ma séance » card on a
     sample session (« Bain nordique · sam. 13 déc. · 19:00–21:00 · 4 pers. », state « À venir », « Dans 2 h 15 »),
     the tiles switched on, in their order. The draft is drawn, before « Enregistrer ».
   - Livret → the chosen page as the bath's guests read it (draft), like a lodging's booklet preview.
   - FR/EN and day/night toggles as on every preview.
5. **« Réglages › Mon bain » is removed.** Its old address `/reglages/mon-bain` sends to the first bath's Modules.
6. **The page bar** names the bath like a lodging: title = the screen, chip = the resource name.
7. **Dirty guard** unchanged: leaving a screen with unsaved changes asks first, wherever one goes.
8. **No bath sold outside a stay** → no bath row; nothing else changes.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | Change | Responsibility |
|---|---|---|---|
| plugin controller | `server/src/plugins/guest-app/controllers/studioSettingsController.js` | M | (where the list already lives) `GET /studio/lodgings` answers `{ lodgings, baths }`: `baths` = `{ resourceId, name, enabled, stateLabel }`, by name — the list is shaped on the server |
| plugin controller | `server/src/plugins/guest-app/controllers/bathAdminController.js` | M | `GET /studio/bath-spaces/:resourceId` — one space. The preview `GET /studio/bath-spaces/:resourceId/preview?lang=` already existed (same resolver as the lodging preview, `studioController.preview`) and is now covered by a test |
| model | `server/src/plugins/guest-app/models/bathSpacesModel.js` | M (if needed) | the state label of a space, the same words as a lodging's |
| tests | `server/src/plugins/guest-app/tests/guest-app-studio-bath-as-lodging.unit.test.js` | C | list order and fields, state label, preview of a placed page, 404 for an unknown resource |

### 4.2 Client side (Studio, `server/src/plugins/guest-app/apps/studio/src/`)

| Layer | File | Change | Responsibility |
|---|---|---|---|
| components | ~~`server/src/plugins/guest-app/apps/studio/src/components/LodgingSwitcher.jsx`~~ | M | renders lodgings then baths, the new title, the bath icon |
| components | `server/src/plugins/guest-app/apps/studio/src/components/StudioShell.jsx` | M | the place under the cursor is a lodging (`/:propertyId/…`) or a bath (`/bain/:resourceId/…`); the bath's screens; « Mon bain » leaves the shared settings |
| app | `server/src/plugins/guest-app/apps/studio/src/App.jsx` | M | routes `/bain/:resourceId/modules\|infos\|livret[/:pageId]`, redirect of `/reglages/mon-bain` |
| pages | ~~`server/src/plugins/guest-app/apps/studio/src/pages/BathModulesPage.jsx`~~ | C | the bath's modules, page bar, preview |
| pages | ~~`server/src/plugins/guest-app/apps/studio/src/pages/BathInfoPage.jsx`~~ | C | switch, photo, the two addresses, page bar, preview |
| pages | ~~`server/src/plugins/guest-app/apps/studio/src/pages/BathBookletPage.jsx`~~ | C | the bath's placements (code moved out of `BathSpacesPage`), page preview |
| pages | ~~`server/src/plugins/guest-app/apps/studio/src/pages/BathSpacesPage.jsx`~~ | D | replaced by the three screens |
| utils | ~~`server/src/plugins/guest-app/apps/studio/src/utils/previewViews.js`~~ | M | `sessionHomeView({ name, modules, heroMediaId, media, lang })` |
| preview | `server/src/plugins/guest-app/apps/studio/src/preview/PreviewApp.jsx` | M | view `sessionHome`: `HeroHeader` + the guest app's `SessionCard` (sample session) + `HomeTiles` |
| tests | ~~`server/src/plugins/guest-app/apps/studio/src/__tests__/BathScreens.studio.test.jsx`~~, ~~`server/src/plugins/guest-app/apps/studio/src/__tests__/PreviewApp.session-home.test.jsx`~~ | C | list with baths, routes, locked « Ma séance », refused address shown, preview view |

**Component reuse:** `StudioPage`, `PhonePreview`, `SortableList`, `Section`, `MediaPicker`, `PageActionBar`, the
guest app's `SessionCard`, `HomeTiles`, `QuickTile`, `HeroHeader`. No new generic component.

### 4.3 API contract

- `GET /api/guest-app/studio/lodgings` → `{ lodgings: [...unchanged], baths: [{ resourceId, name, enabled, stateLabel }] }` (addition).
- `GET /api/guest-app/studio/bath-spaces/:resourceId` → `{ space }` (the shape of one entry of `GET /bath-spaces`).
- `GET /api/guest-app/studio/bath-spaces/:resourceId/preview?lang=` → `{ pages: [{ id, title, cover, blocks }] }`, draft.
- Saving is unchanged: `PUT /bath-spaces/:resourceId`, `PUT …/booklet`, `POST …/publish`, placements.

## 5. Data model

None.

## 6. UI / UX

See the summary page (`docs/specs/2026-12-08-studio-bath-as-lodging.html`), interactive.

- Desktop ≥ 1200 px: navigation column (list of places, the chosen place's screens, shared settings), screen,
  phone preview on the right.
- 900–1200 px: preview under the screen.
- Phone (< 900 px): navigation in the drawer; the bath rows in the same list; preview under the screen.

## 7. Test plan

### Server unit tests
`guest-app-studio-bath-as-lodging.unit.test.js` — 5 cases (rule 1 list shape and order, state label, one space and its 404, preview of a
placed draft page, rule 8 no bath row).

### Client tests
`BathScreens.studio.test.jsx` — 10 cases (list title + bath row greyed when off, navigation to the three screens, old address
redirect, « Ma séance » switch disabled, server refusal of an address shown under its field, row updated after save, dirty guard, page bar) —
`PreviewApp.session-home.test.jsx` — 6 cases (tiles in order, photo, card drawn, FR/EN).

### Manual UI verification
1280 px: click the bath, edit each screen, watch the preview follow before saving; 900 px; 390 px (drawer, preview under).

## 8. Out of scope

- A Boutique screen for the bath (its items stay in GuestFlow's resource « Options proposées »).
- Anything the guest sees; the « Ma séance » card's states and the ended screen.
- A demo link for a bath session.

## 9. Open questions

None. Resolved 2026-12-08 (Adrien):
- **Q1** list title → « Lieux » (rule 2).
- **Q2** the bath's screens → three, like a lodging: Modules, Infos du bain, Livret (rule 3).
- **Q3** place in the list → after the lodgings (rule 1).

Implementation notes: the server's refusal of an address names no field, so the Studio shows it under the address(es) not starting with `https://`;
the old `BathSpacesPage` rendered a page title object (`{ fr, en }`) as text — the new Livret screen reads `title.fr`.
