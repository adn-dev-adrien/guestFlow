# Guest app — « Venir au domaine »

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/guest-app-come-to-estate` (and one in the `solio-site` repository for §3.D) |
| **Created** | 2026-12-03 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Summary for decision** | [`docs/specs/2026-12-03-guest-app-come-to-estate.html`](../../docs/specs/2026-12-03-guest-app-come-to-estate.html) |
| **Amended by** | `guest-app-establishment-contacts-and-directions.md` (Implemented 2026-12-09) — the destination moves to Réglages › Établissement; the card gets its own module |

---

## 1. Context

- The guest app has directions for local places (`DirectionsLink`, `directions.js`), none for the estate itself. Its « Position du domaine »
  (`estatePosition`, default `45.16369, 4.63184`) is the centre of the « Pratique » map, about 270 m from the point the site sends drivers to.
- The site's contact page (`gf-contact.php`) sends to the bare coordinates `45.1615892,4.6299588`. Without a name, a navigation app shows
  what is nearby. Checked 2026-12-03: Google and Plans still hold a « Computingify » listing at 205-215 côte de Japperenard, beside the estate
  (Google: 45.1617978, 4.6303637, about 40 m from that point).
- Google's « Domaine Solio » listing: place id `ChIJQ54WMBRt9UcR9apn9d21DnM`, pin 45.161975, 4.630667 (about 70 m from that point). Plans finds
  « Domaine Solio, Satillieu » as two listings: 45.161324, 4.628928 and 205 côte de Japperenard, 45.161639, 4.631279.
- `feature/guest-app-arrival-time` (Approved, in progress in another session) adds a home card in the same files.

## 2. Goal

From two days before the arrival, one tap in the app opens the phone's navigation with the route to « Domaine Solio »; the card
leaves two hours after the arrival SAS. The site's contact page names the estate too. The J-2 e-mail carries a link that opens the app on that card.

## 3. Functional rules

### 3.A The card

1. The « notification » is a home card, as for the bath and the arrival time. No web push to guests exists.
2. It shows from **J-2 00:00** Europe/Paris, for a `preArrival` or `stay` session of a live stay, when rule 8 has a destination.
3. It goes **2 h after the arrival SAS was first validated** (`arrivalSasDoneAt`, or its first `sas_arrival` history entry of the stay when older; SQLite UTC text `YYYY-MM-DD HH:MM:SS`, read as UTC; a real duration: DST-safe). At exactly T+2 h it is gone.
4. Check-in ticked without a SAS (`checkInDone`, no `arrivalSasDoneAt`): no instant is stored, so the card goes at once.
5. Arrival never validated: it goes on the day after `startDate` at 12:00, so a guest lost in the night still has it. This bound also
   holds over rule 3: a SAS re-opened later (which re-stamps `arrivalSasDoneAt`) never brings the card back (rule 3's first validation).
6. The server decides; `/me` carries the card or not. `useSession.jsx` reads it again when the app comes back to the foreground,
   at most once a minute (the app did not re-read `/me` before).
7. Place on the home: under the arrival-time card, above the bath card.
7bis. _(2026-12-08)_ « Mon bain » shows the same card for a bath session, with the window read on the session — `guest-app-bath-session-access.md` rule 10bis.

### 3.B The route

8. The destination is three plugin settings, never a constant of the code: `arrivalName` (at most 120 characters), `arrivalPosition` (the places
   parser: « lat, lng » or a Google Maps link), `arrivalGooglePlaceId` (optional, `/^[A-Za-z0-9_-]{10,200}$/`). They default to empty. No name or no position → no card. Edited in the Studio, « Pratique » page, section « Venir au domaine ».
   `estatePosition` keeps its meaning.
   **Amended 2026-12-09 by `guest-app-establishment-contacts-and-directions.md` (rules 7-10, 11-13):** the destination is entered in **Réglages › Établissement** (core settings `arrivalName`, `companyPosition` — « Position GPS » —, `arrivalGooglePlaceId`), no longer in the Studio, which holds none of it; and the card has its own « Venir au domaine » module per lodging and per bath (on by default), which the J-2 e-mail's route line follows.
9. `directions.js` gains a named destination (`namedDirectionsLinks`). With a Google place id, the Google web URL carries the encoded name and
   `destination_place_id`, and the Google Maps scheme carries the encoded name (it takes no place id). Without a place id, both carry the position,
   since a name alone may be ambiguous. Plans gets the position (`arrivalPosition`), never the name, until its listing is reliable. Links of the
   local places do not change.
10. The tap is `DirectionsLink`, unchanged: Google Maps or the default app on Android, and on Apple Google Maps, then Plans, then the web.
    It works offline from the cached `/me`.

### 3.C Demo

11. A demo session shows the card in its before-arrival moment (the demo « stay » moment is already past the arrival), with the real route, whatever the J-2 window says of
    its dates. Nothing is written.

### 3.D The site (repository `solio-site`)

12. `gf-contact.php` sends the « Adresse » card to the « Domaine Solio » listing with the same links, in French and English. The link written in
    the page content (no JavaScript) is aligned. The printed GPS coordinates stay as they are. The links: Android and desktop open the Google URL with the
    name « Domaine Solio, Satillieu » and `destination_place_id`; iOS opens the Apple URL on the coordinates, unchanged. The page content itself lives in
    WordPress, not in the repository: the script's override covers it, and the content is aligned at deployment.

    > **Sans test** — code of the `solio-site` repository; its own `node --test` suite covers it (`gf-contact.php`).
13. Deploying it stays a separate, backed-up step.

    > **Sans test** — a procedure, not code.

### 3.E The J-2 e-mail link

14. The guest app's e-mail context (`emailContext.js`) adds the token `stayAppRouteUrl` — the stay's own link plus `?ouvrir=venir` — and the flag `hasStayAppRoute`, scope j7 and j2 like the other stay link variables.
    Both are set only when the link is the app's own (never the gate key's) **and** rule 8 has a destination; otherwise the token is `''` and the flag false.
15. The J-2 gets one line in « Votre arrivée », just under the address block: `routeAppParagraph`, editable on « Textes des emails » (« Arrivée — itinéraire, dans l'application »), with the flag `hasRouteAppParagraph`
    (empty while `hasStayAppRoute` is off, and then the mail is exactly what it was: no blank line). French: « - Pour venir, l'itinéraire GPS s'ouvre aussi depuis l'application de votre séjour : {{stayAppRouteUrl}} »;
    English: « - To find your way, the GPS route also opens from your stay's app: {{stayAppRouteUrl}} ». The URL ends its line so that mail clients link it whole. The default J-2 templates (FR and EN) carry the block right after the address block.
16. **Migration** `j2_route_line_v1`: in the stored `arrival_reminder_1d`, FR and EN judged independently, the block `{{#if hasRouteAppParagraph}}{{routeAppParagraph}}\n{{/if}}` goes right after the exact address block
    `{{#if hasAddressParagraph}}{{addressParagraph}}\n{{/if}}`; if that is absent, right after the first « - » line naming the GPS (an address written by hand, the operator's case); else right before the arrival-time block of `j2_arrival_time_line_v1`; if none is there, the column is left alone. Never twice.
    Any other character is untouched; `updatedAt` moves only when a column changed. It runs after the arrival-time line migration.
17. It is a one-shot recorded in `migrations`: a block the operator deletes later is **not** put back. A J-2 already prepared or sent is not rewritten.
18. `/s/:token?ouvrir=venir` opens the session as `/s/:token` does, then goes home with the router state `open: 'venir'`; the home scrolls the « Venir au domaine » card into view (smooth, `auto` under `prefers-reduced-motion`),
    puts the focus on its link and highlights it for about two seconds (a still ring, no animation, under reduced motion). Only the value `venir` is honoured. The address bar ends at `/`: token and query are gone.
19. The request is served once, when the card shows, then forgotten from the history state, so a later read of `/me` never replays it. A card absent from `/me` (no destination, outside the window, not a stay): a plain home, no error.
    The offline « Réessayer » of the entry page keeps the request for a link the device does NOT hold; a link the device already OPENED — not merely stored: `enter` stores every link before its exchange, so a failed try would count as held on the retry — (the device's `openedLink` marker, `<kind>:<token>`, written only after a successful exchange or lookup, equals the one opened), reopened without network, reads the session from the worker's cache and goes home (with the card open for `?ouvrir=venir`) — loop December 2 round 2, guest-app-maps-sw-c2, amended round 3, guest-app-maps-sw-d1; if nothing is cached either, « Réessayer » stays. A link whose exchange failed for lack of network is kept in a `pendingLink` marker (written by `enter` only for a link the device did not hold); `load()` exchanges exactly that link before `/me` is read once online (cleared on success or when the server no longer knows it — then the session the device still holds is read as usual, never « unknown » on that account, round 4, guest-app-maps-sw-e3), and it is never answered from the cached `/me` of the stay opened before. A device that stores several links at once (a stay and a poster) is not a failed try: opening a poster online exchanges only the poster and keeps the visitor mode (rule 3 of `guest-app.md`), and a lookup opens a session that is none of the stored links: it writes a marker no link equals (`openedLink = 'lookup'`) and clears any pending link, so a stored stay link reopened offline afterwards keeps « Réessayer » and never shows the other stay's home (round 4, guest-app-maps-sw-e2). A device from before the markers existed (flag `linkMarkers` absent, no pending link) opened the link it stores: the app marks it once, at start, so that link and the home-screen icon keep working offline (round 4, guest-app-maps-sw-e1). A held link reopened offline goes home even while another link is pending: `load()` skips the pending exchange for that read (the pending link is dropped, so the guest's last choice wins as it does online), and an exchange answered « ended » (stay, « Mon bain », demo) is remembered as ended. Test: `EntryPage.held-link-offline.test.jsx` (15). Nothing else opens by itself — the GPS is not launched.

**Out of the code**: removing or merging the Google and Apple listings is done from Adrien's accounts.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| plugins/guest-app | `server/src/plugins/guest-app/comeToEstate.js` | C | Pure: shown or not at an instant (rules 2-5), the FR/EN words, the links |
| plugins/guest-app | `server/src/plugins/guest-app/directions.js` | T | Named destination (rule 9) |
| plugins/guest-app | `server/src/plugins/guest-app/models/staysModel.js` | T | `arrivalMarks(id)`: `arrivalSasDoneAt`, `checkInDone` |
| plugins/guest-app | `server/src/plugins/guest-app/controllers/sessionController.js` | T | `/me` answers `comeToEstate` |
| plugins/guest-app | `server/src/plugins/guest-app/settings.js`, `server/src/plugins/guest-app/controllers/studioSettingsController.js` | T | The three settings and their checks |
| plugins/guest-app | `server/src/plugins/guest-app/manifest.json` | T | Minor version bump, after the arrival-time one (then 1.12.0 for §3.E) |
| plugins/guest-app | `server/src/plugins/guest-app/emailContext.js`, `server/src/plugins/guest-app/index.js` | T | `stayAppRouteUrl` / `hasStayAppRoute` (rule 14), fed by `estateHasDestination` |
| utils | `server/src/domains/reservations/utils/stayTextCatalogue.js`, `server/src/domains/emails/utils/stayContentContext.js`, `server/src/domains/emails/utils/templateTokens.js`, `server/src/domains/emails/utils/emailContextBuilder.js`, `server/src/domains/emails/utils/guestEmailSequenceTemplates.js` | T | `routeAppParagraph` and `hasRouteAppParagraph` (rule 15), default J-2 FR/EN |
| utils | `server/src/migrations/migrateJ2RouteLine.js` (C), `server/src/database.js` (T) | | `j2_route_line_v1` (rules 16-17) |

### 4.2 Client side

Guest app: `server/src/plugins/guest-app/apps/guest/src/components/ComeToEstateCard.jsx` (C, specific: wording over `DirectionsLink`; `reveal` for rules 18-19), `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx`, `server/src/plugins/guest-app/apps/guest/src/pages/EntryPage.jsx` (reads `ouvrir`), `server/src/plugins/guest-app/apps/guest/src/styles.css` (T).
Studio: ~~`server/src/plugins/guest-app/apps/studio/src/pages/PlacesPage.jsx`~~ (T), section « Venir au domaine » (`Section` reused: Nom, Position, Identifiant Google facultatif, one save, the server's refusal
under its field — the settings PUT answers `{ error, field }`), `server/src/plugins/guest-app/apps/studio/src/services/api.js` (T, keeps `field`).

### 4.3 API contract

```
GET /public/v1/guest/me → { …, comeToEstate?: { eyebrow, title, detail, action, links: { google, googleApp, appleApp } } }
```

### 4.4 Working beside the arrival-time branch

New files wherever possible. The shared ones (`server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx`, `server/src/plugins/guest-app/controllers/sessionController.js`, `server/src/plugins/guest-app/models/staysModel.js`, `server/src/plugins/guest-app/manifest.json`) get a few lines.
**The code starts from `master` once the arrival-time PR is merged**; its worktree is never written to.

## 5. Data model

No schema change: three plugin settings.

## 6. UI / UX

The mock-up is the reference. Card in the bath card's form, on a forest ground, one full-width button of 48 px. Wide layout: same column as
the bath card. Same card day and night, FR and EN.

## 7. Test plan

Implemented as: server `guest-app-come-to-estate.unit.test.js` (16), `guest-app-come-to-estate.settings.unit.test.js` (4), `guest-app-directions.named-destination.unit.test.js` (4);
guest app `ComeToEstateCard.test.jsx` (2), `HomePage.come-to-estate.test.jsx` (2), `EntryPage.held-link-offline.test.jsx` (15, rule 19 — a link the device already opened, offline); studio `PlacesPage.come-to-estate.test.jsx` (2).

Server: `guest-app-come-to-estate.unit.test.js` (rules 2-5 around each bound, DST, SAS re-opened, ticked without SAS, settings
missing, demo, visitor), `guest-app-directions` (named destination, encoding; place links unchanged).
Guest app (Vitest): `ComeToEstateCard.test.jsx`, `HomePage.come-to-estate.test.jsx` (order, absent). Studio: `PlacesPage.come-to-estate.test.jsx`.
§3.E: server `guest-app-j2-route-email.unit.test.js` (rule 14), `j2-route-line.unit.test.js` (rules 14-15), `j2-route-line.migration.unit.test.js` (rules 16-17); guest app `EntryPage.open-route-card.test.jsx` (rules 18-19).
Site: `node --test` and `php -l`. Manual: 390 px and 1280 px, a real iPhone with and without Google Maps, an Android phone.

## 8. Out of scope

Web push to the guests; a route with a departure point or travel time; launching the GPS from the link (it only shows the card).

## 9. Open questions

None blocking. Once Apple has validated one « Domaine Solio » listing, Plans may be sent to its name (a later change).

### Resolved (2026-12-03, Adrien)

- Google Maps: the « Domaine Solio » listing.
- Plans: on Adrien's iPhone there is no « Domaine Solio » point, although MapKit on the Mac finds two. The listing is created in Apple's
  business portal from Adrien's account; the app and the site send Plans to 45.1615892, 4.6299588 meanwhile.
- Arrival never validated: the card goes the next day at 12:00.
- The site is corrected in the same delivery.
