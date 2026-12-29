# Guest app — « Le domaine »: a satellite map of the estate whose points open illustrated cards

| Field | Value |
|---|---|
| **Status** | Implemented (2026-12-29) |
| **Branch** | `feature/guest-app-estate-map` |
| **Created** | 2026-12-29 |
| **Author** | Adrien |
| **Related PR** | — |

---

## 1. Context

The guest app holds two maps: « Pratique » (shops around the estate, Leaflet + OpenStreetMap) and Soliomap
(activities). Nothing tells the estate itself: its animals, its bees, how the lodgings were built. The booklet has pages of
blocks but no place for them on the ground.

Inspiration: Google Earth (descent from the globe, turn and dive on a tapped place) and the map stories built with
MapLibre / Mapbox (one camera per chapter). Estate apps such as Biltmore's or Mount Vernon's use the same pattern of tappable
points opening a content card.

## 2. Goal

A guest explores the estate from the sky, touches a place, and reads its story with photos and videos. The operator creates any
such card in a few minutes in the Studio, or has it prepared by a Claude session.

## 3. Functional rules

Rules marked (Qn) come from the answers recorded in §9.

### 3.A The map (guest)

1. A module `estate`, tile « Le domaine » (EN « The estate »), on by default, shown once at least one card is online. One map
   and one set of cards for the whole establishment; each lodging and bath space keeps its own module switch.
2. Shown in the stay and pre-arrival modes, in visitor mode and in « Mon bain » (Q4), whose farewell screen opens it too. A card's button to a
   booklet page shows only where the booklet does.
3. Full-screen satellite view: IGN orthophotos (`data.geopf.fr`, layer `ORTHOIMAGERY.ORTHOPHOTOS`, no key, native up to zoom 19,
   the whole globe at low zooms), « © IGN » always visible. Relief from the public Terrarium elevation tiles, exaggeration
   1.25, only above zoom 13 (Q2).
4. First opening on a device: a descent from the globe to the estate, about 6 s, with « Passer » (Q1). Afterwards the map opens on
   the estate. The descent is remembered on the device.
5. The overview frames every online point, whatever the screen's shape; « Voir tout le domaine » returns to it.
6. A point is the card's round cover photo with its title below. A title that would cover another point or title is hidden at that zoom.
7. Touching a point turns, tilts and zooms the map to the card's view, the point centred in the part the sheet leaves free, then
   raises the sheet to half height. Every flight is interruptible by a gesture or another touch.
8. The sheet follows the finger: up to read everything, down to close; closing returns to the overview. « ‹ previous » and
   « next › » stay visible and fly from card to card, in the order set in the Studio.
9. A photo opens full screen, swiped sideways through its block, or turned with the arrow keys and, for a mouse, two buttons. The booklet's photos do the same. A portrait opens full screen with its name and text.
10. « Où suis-je » shows the device's position on the map; no request carries it (Q6).
11. `prefers-reduced-motion`: no descent, no flight; the map jumps.
12. Without WebGL or without network, the page shows the cards as a list; a card opens in the same sheet. Cards read once stay
    readable offline like the booklet; videos do not.

12a. **Cards kept for the arrival** (Adrien, 2026-12-29). Each card is visible « tout de suite » or « à partir du jour d'arrivée ». The second
    kind opens at 00:00 Europe/Paris on the stay's arrival date; for « Mon bain », on the session's date; in visitor mode (the
    lodging's own poster, read on the spot) and once the stay has started or ended it is open. The demo follows its fictitious stay.
12b. Before that instant the point is on the map in a distinct look (dulled photo, sand ring, padlock) and its accessible name says it is not
    open yet. Touching it moves nothing and shows the card's title with « Un peu de patience, on en garde pour le jour de l'arrivée au
    domaine. » (EN « A little patience: we are saving some for the day you arrive. »).
12c. The server decides: a locked card carries its title, cover and position only, never its teaser nor its blocks. « ‹ previous » and
    « next › » skip locked cards. The page reads the cards again at the opening instant and when it comes back to the front.

### 3.B The cards

13. A card: title (≤ 80), teaser (≤ 120), cover photo, position, view (zoom, bearing, tilt), order, online or draft, visible at once or from the arrival day (default: at once), and a list
    of blocks. No category: the photo and the title say what it is.
14. Blocks: those of the booklet that make sense here (`text`, `image`, `gallery`, `callout`, `faq`, `button`) and four new types:
    - `portraits`: 1 to 60 entries, photo, name, short line, text (the sheep one by one);
    - `timeline`: 1 to 40 steps, free date text (« Avant », « Printemps 2022 »), title, text, 0 to 12 photos;
    - `beforeAfter`: two photos compared by a slider, usable with the keyboard (Q5);
    - `video`: one video of the library with its poster and caption (Q3).
15. The new types are available to the booklet's pages too: one closed list, one editor, one renderer.
16. Every text is bilingual, French required, English falling back to French.
17. A card needs a title, a cover and a position to go online. A video never starts by itself.

### 3.C The Studio

18. Screen « Le domaine » under Établissement: the list, the map, the open card. The list puts « À placer » (no position) first.
19. « Ajouter » offers four starting models which only pre-fill blocks: Animaux (text, portraits, callout), Histoire d'un lieu
    (text, timeline, before / after), À découvrir (text, gallery), Page blanche. Then one touch on the map places the card. A card
    « À placer » can also be dragged by its handle and dropped on the map: the card under the pointer lands there, written at once, or
    kept in the draft when it is the open card. A drop elsewhere or Escape writes nothing; without a map there is no dragging. Near the top or bottom of the screen the page
    scrolls, to reach the map from the list on a phone.
20. A point is moved by dragging it. The view has a sensible default (zoom 18.4, tilt 56°); « Régler la vue » lets the operator turn and
    zoom the map, then « Garder cette vue ».
21. Dropping several photos on `portraits` creates one entry per photo; on `gallery` or a timeline step, adds them all.
22. The browser reduces each photo to 2 400 px before sending it; an iPhone HEIC is converted when the browser can read it
    (Safari), else the refusal names the accepted formats. No cover chosen: the first photo of the card becomes it.
23. A new card is a draft of the screen until « Enregistrer »; blocks left empty are not saved. « Enregistrer » is the bar's; saving an online card changes it for the guests at once. The phone preview shows the draft.
24. Removing a card asks for confirmation. Its photos stay in the library.

### 3.D Videos (Q3)

25. An MP4 or MOV file in H.264, 100 MB at most, written straight to disk, served with byte ranges. Another codec (iPhone HEVC) is
    refused with the way out: export in H.264, or let Claude convert it.
26. The Studio takes the poster from the video's first second, once the file is stored; it can be replaced by a photo.
27. The off-device backup hard-links the uploads unchanged since the previous backup (`rsync --link-dest`): a video is stored once, not once
    per backup. Production's proxy (Caddy) sets no body limit; checked 2026-12-29.
    > **Sans test** — a shell script run by hand against production; the hard links were checked with macOS's rsync on local folders.

### 3.E Cards prepared by Claude (Q7)

28. A card travels as a recipe: a `.zip` with `card.json` (`format: estate-map-card`, `version: 1`) and `images/`, `videos/`. Same
    all-or-nothing import as a gift voucher campaign: every refusal is reported at its field (an unknown field or a damaged file included), nothing is written unless all pass.
29. « Importer » in the Studio and a Claude session use the same endpoint; Claude signs in with an ordinary administrator account.
30. An import always lands as a draft, never replaces a card and never goes online. A missing position is accepted: the card waits
    in « À placer ».
31. A card exports to the same recipe, so Claude can start from an existing one.
32. A project skill `estate-map-card` holds the method: ask for the facts, never invent a name, date or story; list what is missing;
    sort, convert and lighten photos and videos; write French and English; import; report.
    > **Sans test** — a working method for Claude, no code.

**Edge cases:**
- Two points at the same place → both stay reachable by « next » and by the list.
- A card taken offline while a guest reads it → the open sheet stays, the next read drops it.
- A photo of the library deleted → the block skips it; a card without its cover shows its title on a plain disc.
- Tiles refused by IGN → the lower-zoom picture stays, the points and cards work.
- A position more than 5 km from the establishment is refused.

---

## 4. Architecture

Everything lives in the `guest-app` plugin. `docs/architecture/model.mjs` maps the new files.

### 4.1 Server side

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| plugin | `server/src/plugins/guest-app/migrations.js` | T | Table `guest_estate_cards`, columns of `guest_media` (§5) |
| plugin | `server/src/plugins/guest-app/bookletBlocks.js` | T | The four new shapes, `mediaIdsOf` |
| plugin | `server/src/plugins/guest-app/estateCards.js` | C | Pure: card validation, default view, guest payload, order |
| plugin | `server/src/plugins/guest-app/estateCardRecipe.js` | C | Zip read, checked, written; export (`fflate`, already installed) |
| plugin | `server/src/plugins/guest-app/media.js` | T | Video stored on disk, codec check |
| plugin | `server/src/plugins/guest-app/modules.js` | T | Module `estate`, prerequisite `onlineEstateCards > 0` |
| plugin | `server/src/plugins/guest-app/bathModules.js` | T | The module for « Mon bain » |
| script | `scripts/backup-from-pi.sh` | T | Uploads hard-linked to the previous backup (rule 27) |
| plugin | `server/src/plugins/guest-app/appHosting.js` | T | CSP `connect-src`: the IGN and elevation origins |
| models | `server/src/plugins/guest-app/models/estateCardsModel.js` | C | Prepared statements |
| models | `server/src/plugins/guest-app/models/mediaModel.js`, `server/src/plugins/guest-app/models/itemsModel.js` | T | A media is a photo or a video, and a slot takes its own kind only |
| controllers | `server/src/plugins/guest-app/controllers/studioController.js`, `server/src/plugins/guest-app/controllers/bookletController.js`, `server/src/plugins/guest-app/controllers/sessionController.js`, `server/src/plugins/guest-app/controllers/bathSessionController.js` | T | Video upload, the buttons a card's reader can follow, the module's prerequisite |
| subjects | `server/src/studio/lodgingSubject.js`, `server/src/plugins/hourly-resources/studioSubject.js` | T | Both offer the module `estate` |
| controllers | `server/src/plugins/guest-app/controllers/estateCardsController.js` | C | Guest read, Studio operations, import, export |
| studio | `server/src/plugins/guest-app/studio/fieldTypes/estateMap.js` | C | Field type `estateMap`: value, words, operations |
| studio | `server/src/plugins/guest-app/studio/establishmentSubject.js` | T | Screen « Le domaine » |
| routes | `server/src/plugins/guest-app/routes/public.js`, `server/src/plugins/guest-app/routes/admin.js` | T | §4.3 |
| tests | `server/src/plugins/guest-app/tests/guest-app-estate-map.unit.test.js` | C | §7 |

### 4.2 Client side

| App | File | T/C | Responsibility |
|---|---|---|---|
| guest | `server/src/plugins/guest-app/apps/guest/src/pages/EstatePage.jsx` | C | Map or list, sheet, navigation between cards |
| guest | `server/src/plugins/guest-app/apps/guest/src/components/EstateMap.jsx` | C | One imperative MapLibre map: sources, points, flights; used by the Studio too |
| guest | `server/src/plugins/guest-app/apps/guest/src/components/EstateSheet.jsx` | C | Two-height sheet over a live map (the modal `BottomSheet` hides what is behind and has one height) |
| guest | `server/src/plugins/guest-app/apps/guest/src/components/BlockRenderer.jsx` | T | The four new blocks |
| guest | `server/src/plugins/guest-app/apps/guest/src/chunks.js`, `server/src/plugins/guest-app/apps/guest/public/sw.js` | T | Lazy chunk, offline read of the cards |
| guest | `server/src/plugins/guest-app/apps/guest/src/components/PhotoViewer.jsx` | C | Full-screen photos (rule 9) |
| guest | `server/src/plugins/guest-app/apps/guest/src/estateMap.css` | C | The map's own rules, shared with the Studio |
| guest | `server/src/plugins/guest-app/apps/guest/src/pages/onDemandPages.js` | C | Bed plan, party and bedroom heating fetched when opened: the first load stays under its budget |
| guest | `server/src/plugins/guest-app/apps/guest/package.json` | T | `maplibre-gl` 6 (BSD-3) |
| studio | `server/src/plugins/guest-app/apps/studio/src/components/fields/EstateMapField.jsx`, `server/src/plugins/guest-app/apps/studio/src/components/fields/estate/` | C | List, map, card editor |
| studio | `server/src/plugins/guest-app/apps/studio/src/utils/estateCard.js`, `server/src/plugins/guest-app/apps/studio/src/utils/media.js`, `server/src/plugins/guest-app/apps/studio/src/hooks/useUploads.js` | C | Draft of a card, photo reduction and video poster, uploads one by one |
| studio | `server/src/plugins/guest-app/apps/studio/src/components/PhotoDrop.jsx`, `server/src/plugins/guest-app/apps/studio/src/components/UploadStatus.jsx` | C | Drop zone, progress and refusals |
| studio | `server/src/plugins/guest-app/apps/studio/src/preview/PreviewApp.jsx` | T | The card as its sheet shows it |
| studio | `server/src/plugins/guest-app/apps/studio/src/components/BlockEditor.jsx` | T | The four new editors |
| studio | `server/src/plugins/guest-app/apps/studio/src/components/MediaDialog.jsx` | T | Several files at once, reduction, videos |

**Why a new dependency:** Leaflet, already there for « Pratique », neither rotates nor tilts. MapLibre weighs about 415 kB gzip with
its worker, loaded only when the page opens: the 200 kB first-load budget is untouched. « Pratique » keeps Leaflet.

**Components:** consumed `BlockRenderer`, `Photo`, `SortableList`, `BilingualField`, `Section`, `ConfirmDialog`; created generic: none; specific:
`EstateMap`, `EstateSheet`, `EstateMapField`.

### 4.3 API contract

| Method | Endpoint | Response | Notes |
|---|---|---|---|
| GET | `/public/v1/guest/estate` | `{ center, cards: [{ id, title, teaser, cover, lat, lng, view, blocks }] }` | Session or visitor, module guard, online cards only |
| POST | `/api/guest-app/studio/subjects/:type/:id/fields/estateMap/ops/:op` | fresh value | `create`, `update`, `move`, `order`, `publish`, `remove`, `preview` (the draft as a guest reads it, nothing written), `upload`, `uploadVideo` |
| POST | `/api/guest-app/estate-cards/import` | `201 { card }` / `422 { errors: [{ field, message }] }` | Admin; always a draft |
| GET | `/api/guest-app/estate-cards/:id/recipe` | `.zip` | Admin |

Guest payload, the one contract between the server and the app:

```json
{ "center": { "lat": 45.16, "lng": 4.62 },
  "cards": [
    { "id": 5, "title": "Les brebis", "lat": 45.16, "lng": 4.63, "cover": { "url": "…", "sizes": {}, "alt": "" }, "locked": false,
      "teaser": "…", "view": { "zoom": 18.1, "bearing": 15, "pitch": 55 }, "blocks": [ { "type": "portraits", "items": [] } ] },
    { "id": 7, "title": "Les chèvres", "lat": 45.16, "lng": 4.62, "cover": {}, "locked": true, "opensAt": "2027-02-12T00:00:00+01:00" } ] }
```
Blocks are resolved exactly as `/booklet/pages/:slug` resolves them (language applied, media ids replaced by the media view). Resolved shapes of the new
types: `portraits` `{ items: [{ image, name, line, text }] }`; `timeline` `{ steps: [{ date, title, text, images: [] }] }`; `beforeAfter`
`{ before, after, caption }`; `video` `{ url, poster, caption }`. Stored shapes are the same with `mediaId`, `mediaIds`, `beforeId`, `afterId`, `posterId` and
bilingual texts (`name` is plain text, the animal's name).

## 5. Data model

`guest_estate_cards`: `id`, `title` and `teaser` (bilingual JSON), `coverMediaId`, `lat`, `lng` (both nullable), `zoom`, `bearing`, `pitch`, `blocks` (JSON),
`sortOrder`, `published` (default 0), `fromArrival` (default 0), `createdAt`, `updatedAt`. `guest_media` gains `kind` (default `image`) and `posterMediaId`. Additive and
idempotent; no existing row changes. The table joins the list erased with the plugin's data.

## 6. UI / UX

Interactive mock-up (real imagery, relief and photos; sample texts): a 13 MB page kept out of git, published as a private artifact for the decision.
Guest: phone first; from 900 px the sheet becomes a 420 px side panel. Studio: three columns from 1 200 px; below, map, list, then
editor stacked, two fingers to move the map (Ctrl or ⌘ with the wheel), the opened card brought to the screen. With no card open the map takes the third column. Colours and type are the guest app's and « Maison »'s. Empty state in the Studio: « Aucune fiche »
with « Ajouter ».

## 7. Test plan

- Server: a card kept for the arrival at 23:59 the eve and 00:00 the day (Paris, summer and winter time), its payload without teaser nor blocks, bath, visitor and demo; shapes and limits of the four blocks; online refused without title, cover or position; order; module prerequisite; CSP;
  import all-or-nothing, draft, missing position, oversized or hostile archive; export then import gives the same card; codec refusal.
- Guest: locked point, its message, skipped by next / previous; list without WebGL, reduced motion, sheet heights and close, next / previous, before / after by keyboard.
- Studio: model pre-fill, several photos → several portraits, « À placer », view kept, a card dragged onto the map (drop outside or
  on the page bar, Escape, second finger, lost pointer, open draft kept even when the dropped card is gone, page scroll, no map).
- E2E: one journey, card created and placed in the Studio, then read by a guest (tiles stubbed); one card « À placer » dragged onto
  the map.
- By hand: a recent iPhone and an older Android (fluidity, battery, 4G weight), Safari desktop.

## 8. Out of scope

- The map on the public website; walking routes or drawn areas; a treasure hunt; categories and filters.
- The estate's own drone orthophoto instead of IGN's. It would be sharper and up to date; the recorded flight has no full vertical coverage.
- Moving « Pratique » to MapLibre.

## 9. Open questions

None.

### Resolved (2026-12-29, Adrien, on the mock-up)

- **Q1** First opening: descent from the globe.
- **Q2** 3D relief: yes.
- **Q3** Videos: files uploaded in the Studio.
- **Q4** Audience: stay, pre-arrival and bath guests; some cards kept for the arrival day, shown but locked (rules 12a-12c).
- **Q5** Before / after block: yes.
- **Q6** « Où suis-je »: yes.
- **Q7** Claude's cards: imported directly, as drafts.
