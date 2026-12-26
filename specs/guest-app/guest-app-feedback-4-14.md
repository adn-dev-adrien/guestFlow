# Guest app — operator feedback on 4.14.0 (and the missing arrival on the dashboard)

| | |
|---|---|
| **Status** | Implemented (2026-12-04) |
| **Date** | 2026-12-04 |
| **Amends** | `guest-app.md` rules 5, 10–11bis, 15bis, 51 · `guest-app-bath-home-scheduling.md` rules 9–11 · `guest-app-local-amenities.md` rule 10 · `guest-app-arrival-time.md` rule 3 · `resources/outside-booking-fiche-page.md` rule 21 |
| **Summary for review** | `docs/specs/2026-12-04-guest-app-feedback.html` |

## 1. Context

The operator used 4.14.0 on an arrival day and reported nine problems:

1. **The dashboard hides today's arrivals.** Since #1182, `Dashboard.jsx` treats any row that has a `kind` as a
   plugin item (an outside bath session). Every reservation row carries `kind = 'reservation'` (the devis/
   reservation discriminator, `database.js:605`), so `pluginArrival` finds no plugin for it and draws nothing.
   Departures are not affected.
2. On the bath page, the guest cannot see the session they already booked: the grid only sends free slots,
   the booked day is not marked, and the calendar opens on the first bookable day, not on today.
3. Tiles that appear on arrival day (Domotique, Portail…) appear silently: nothing tells the guest they are new.
4. Livret, Boutique and Commandes have no back arrow; the other back arrows go to a fixed path, not to where
   the guest came from.
5. The tab bar never offers Portail or Domotique, the two things a guest uses most during the stay.
6. On the Pratique map, a station that offers charging shows a fuel pump.
7. The « À faire pendant votre séjour » card has no photo, although the Soliomap activity has one.
8. On arrival day before the window opens, the home says « le portail et la boutique s'ouvriront à 16 h » in a
   sentence, while the tiles themselves are absent.
9. « À quelle heure arrivez-vous ? » reads as if the guest must commit; the operator wants an estimate.

## 2. Goal

Fix the dashboard, and make the guest app show what the guest has and what is coming, where they look for it:
their own bath session in the calendar, the tiles that are not open yet, the new tiles, a way back from every
screen, and the stay's two daily tools in the tab bar.

## 3. Functional rules

### 3.A Dashboard

1. A row of the dashboard's arrival list is drawn by a plugin when it carries a `pluginId` (set by
   `utils/dayArrivals.js`), never because it carries a `kind`. A reservation is always drawn as a stay row.

### 3.B Bath page — the guest's own sessions

2. Every day of the bath grid lists the guest's own sessions for that day alongside the free slots, marked
   « Votre séance ». They come from the server with the slots, not from a second read on the client. In « À la suite »
   mode, when no day has N free hours in a row any more, the days holding an own session are still listed above the
   « Aucun jour n'a N h libres » message (`anyStart: false`).
3. A day chip on which the guest has a session carries a mark (ocre dot) and the word « Réservé » under the date.
4. Tapping one's own session opens the same move sheet as the home bath card
   (`guest-bath-session-move.md`); when the session can no longer be moved, the slot is drawn but not tappable.
5. The calendar opens on **today** when today is a day of the stay, otherwise on the stay's first day — even
   when today has nothing left to book: the day then shows its reason, as any unavailable day does.
   Applies to both bath pages (Boutique → Bain nordique, and « Programmer » from the home card).

### 3.C Tiles that open later

6. Before the stay window opens (pre-arrival mode, from the booking to check-in − 3 h (Amended 2026-12-23 by specs/emails/stay-app-from-booking.md), see `guest-app.md` rule 5), the tiles of
   stay-only modules whose prerequisites are met (today Portail and Domotique) are shown **locked**: same
   place as when open, icon dimmed, a small padlock. *(A — decided 2026-12-04: from J-7; from the booking since 2026-12-23.)*
7. Tapping a locked tile shows a short toast saying when it opens, built by the server:
   « Encore un peu de patience : disponible aujourd'hui dès 16 h. » / « … samedi 6 décembre dès 16 h. »
   *(B — decided 2026-12-04.)* EN: « Almost there: available today from 4 pm. » / « … on Saturday 6 December from 4 pm. »
8. The arrival-day sentence « Votre séjour commence aujourd'hui à … — le portail et la boutique s'ouvriront à … »
   is removed; the stay card keeps its ordinary status line.
9. A tile that opened during the current day (Portail and Domotique on arrival day; any later module the
   server marks the same way) carries a « Nouveau » mark until the guest taps it once or the day ends,
   whichever comes first. The server says until when a tile is new (`newUntil`); the device only remembers which
   tiles were tapped. A guest who opens the app for the first time on arrival evening still sees the mark.
   *(C — decided 2026-12-04: a « Nouveau » pill and an ocre border.)*

### 3.C2 When each tile opens and closes

9a. Each tile that opens later has its own opening instant (`opensAt`), the one rules 6–7 announce and rule 9 marks:
   - **Portail**: the start of the stay's Sowel gate key (`startsAt` of the key row, `gate-access/keys.js`), as Sowel
     holds it. Unchanged: today the stay window's start (check-in − 3 h).
   - **Domotique**: 12:00 Europe/Paris on the arrival day, or, when the same lodging has a departure that day, the
     closing of that departing stay (its window end) if later. Two stays never drive the same lodging's devices
     at once. From that instant the tile is open even though the rest of the app is still in pre-arrival mode.
   - **Any other stay-only module**: the stay window's start, as today.
9b. Everything closes with the stay window, at check-out + 2 h, Domotique included. Unchanged.
9c. Once the window has closed, the home reads « Merci pour votre séjour au {name}. Revenez quand vous voulez,
   nous serons ravis de vous retrouver. » followed by « Le livret reste disponible. »
   (EN « Thank you for staying at {name}. Come back whenever you like, we will be delighted to see you
   again. » + « The guide is still available. »). _(Amended 2026-12-25, loop December 3, guest-stay-5/genericity-2: `{name}` is the establishment's name from the server, rule 120(g), no longer « Domaine Solio » in the text; EN « Guide » replaces « Booklet ».)_ It replaces « Votre séjour est terminé. … Bon retour chez vous ! ».
9d. Behind that message, the screen keeps a still picture of the stay's home: the hero photo, the stay card and
   the tiles as they last were, dimmed and blurred, inert (nothing in it can be tapped). The message sits on a card
   above it, with one action, « Ouvrir le livret » / « Open the guide » (_loop December 3, 2026-12-25, guest-stay-5_: back to the words of the original rule, one key `home.endedAction` shared with « Mon bain »'s farewell; « Infos pratiques » of loop R2, 2026-12-09, is retired — the module is named « Livret » / « Guide »). The tab bar is gone. *(Asked 2026-12-04.)*

### 3.D Navigation

10. Every screen but the home has a back arrow in its app bar, Livret, Boutique and Commandes included.
11. The back arrow returns to the previous screen of the app when there is one; when the screen was opened
    directly (link from an e-mail, reload), it goes to the screen's parent (for a tab root: the home).
    *(D — decided 2026-12-04.)*
12. The tab bar shows, in this order: Accueil · Portail · Domotique · Livret · Boutique · Commandes, each only
    when its module is usable now (Portail: gate state `active` or `demo`; Domotique: open per rule 9a).
    A locked tile never has a tab. Portail opens the gate page exactly as its home tile does.
    *(E — decided 2026-12-04: up to six tabs; tab labels at 10 px when six.)*

### 3.E Pratique map

13. A station that offers charging shows the charging glyph, in the map marker, the place sheet and the list.
    The glyph is Lucide `PlugZap`, for a charging-only station **and** a station selling fuel and charging; a
    fuel-only station keeps `Fuel`, and so does the category chip « Carburant et recharge ».
    *(F — decided 2026-12-04.)*

### 3.F Suggestion card

14. The « À faire pendant votre séjour » card shows the first photo of the Soliomap activity
    (`photos[0]`, made absolute on the Soliomap address, over https only, as the guest CSP admits). Without a photo,
    or with an http Soliomap address, the current drawn ground stays.

### 3.G Wording

15. The arrival-time question reads « À quelle heure pensez-vous arriver ? » (EN « What time do you expect to
    arrive? »). The sheet title « Heure d'arrivée » does not change.

## 4. Architecture

### 4.1 Server (`server/src/`)

| Layer | File | Change |
|---|---|---|
| plugin controller | `server/src/plugins/guest-app/controllers/shopController.js` (`slots`, `blocks`) | each day gains `own: [{ id, start, end, label, movable }]` from `bathPlan.upcomingSessions` (rules 2–4) |
| plugin util | `server/src/plugins/guest-app/bathPlan.js` | expose the guest's sessions per day, with `movable` from the move rules |
| plugin util | `server/src/plugins/guest-app/modules.js` | in pre-arrival mode, return stay-only modules whose prerequisites hold as `locked` with `opensAt`; `home` open from its own `opensAt` (rules 6, 9a) |
| plugin util | `server/src/plugins/guest-app/tileOpenings.js` (new) | pure: `opensAt` per tile — gate key start, Domotique noon / departing stay's window end, window start otherwise (rule 9a) |
| plugin util | `server/src/plugins/gate-access` (read only, through the SDK) | the stay key's `startsAt` |
| plugin util | `server/src/plugins/guest-app/homeHighlight.js` | `openingLine` removed; new `lockedMessage(opensAt, now, lang)` (rule 7) |
| plugin controller | `server/src/plugins/guest-app/controllers/sessionController.js` | tiles carry `locked`, `lockedMessage`, `newUntil`; `/me.openingLine` removed (rules 6–9) |
| plugin util | `server/src/plugins/guest-app/soliomapFeed.js` (`pickSuggestion`) | `imageUrl` from `photos[0]` (rule 14) |
| plugin util | `server/src/plugins/guest-app/appHosting.js` (`guestCsp`) | `img-src` admits the Soliomap origin when a Soliomap address is set (rule 14) |
| plugin util | `server/src/plugins/guest-app/places.js` | the charging glyph for every station offering charging, per arbitrage F (rule 13) |
| plugin util | `server/src/plugins/guest-app/arrivalTime.js` | new question wording FR/EN (rule 15) |

### 4.2 Client

| Layer | File | Change |
|---|---|---|
| page | `client/src/pages/Dashboard.jsx` | `r.pluginId` instead of `r.kind` (rule 1) |
| guest page | `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx` (ended branch) | the still home behind the farewell card (rules 9c–9d) |
| guest component | `server/src/plugins/guest-app/apps/guest/src/components/SlotGrid.jsx` | own sessions drawn as « Votre séance », booked-day chip mark, opening day (rules 2–5) |
| guest pages | `server/src/plugins/guest-app/apps/guest/src/pages/SlotPickerPage.jsx`, `server/src/plugins/guest-app/apps/guest/src/pages/BathPlanPage.jsx` | opening day = today within the stay; own-session tap opens the move sheet |
| guest component | `server/src/plugins/guest-app/apps/guest/src/components/QuickTile.jsx` | `locked` state (padlock, tap → toast) and `isNew` mark (rules 6–9) |
| guest page | `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx` | renders locked/new tiles; drops `openingLine` |
| guest service | `server/src/plugins/guest-app/apps/guest/src/services/device.js` | `tappedTiles` (tile key + `newUntil`) |
| guest component | `server/src/plugins/guest-app/apps/guest/src/components/AppBar.jsx` + every page | back arrow everywhere but home; history-aware (rules 10–11) |
| guest component | `server/src/plugins/guest-app/apps/guest/src/components/AppShell.jsx` | Portail and Domotique tabs (rule 12) |
| guest constants | `server/src/plugins/guest-app/apps/guest/src/constants/placeCategories.js` | charging glyph per arbitrage F |
| guest i18n | `server/src/plugins/guest-app/apps/guest/src/i18n/fr.json`, `server/src/plugins/guest-app/apps/guest/src/i18n/en.json` | `nav.gate`, `nav.home`, `tile.new`; `home.ended` rewritten (rule 9c) |

No new generic component: the locked and new states are variants of `QuickTile`; the toast is the existing `Toast`.

### 4.3 API contract

- `GET …/shop/resources/:id/slots` and `…/blocks`: each day gains `own: [{ id, start, end, label, movable }]`;
  `…/blocks` also answers `anyStart` (false when no day has a block left).
- `GET /api/guest/me`: `tiles[]` gain optional `locked: true`, `lockedMessage: string`, `newUntil: ISO`;
  `openingLine` is removed (the client stops reading it in the same change).
- `me.suggestion` gains optional `imageUrl`.

## 5. Data model

No schema change.

## 6. UI / UX

See the interactive summary `docs/specs/2026-12-04-guest-app-feedback.html`. Mobile first (the guest app is a
phone app); on the wide layout the tabs live in the rail, same order, same conditions.

## 7. Test plan

- Server: dashboard `today` payload with a reservation and a visit, client test that both rows draw (rule 1);
  `slots` with own sessions and `movable` (2–4); `modules` locked in pre-arrival with prerequisites met / not met (6);
  `lockedMessage` today / another day / EN (7); `newUntil` on arrival day only (9); `tileOpenings` — gate key start,
  Domotique noon, Domotique after a same-day departure ending later than noon, no departure (9a); `pickSuggestion` with and
  without photos, CSP with Soliomap (14); charging glyph (13); arrival wording (15).
- Client (Vitest, one file per subject): `SlotGrid.own-sessions`, `HomePage.locked-tiles`, `HomePage.new-tiles`,
  `AppShell.stay-tabs`, `AppBar.back-history`, `Dashboard.stay-arrivals`.
- E2E: guest app arrival day before and after the window (locked → open + « Nouveau » → tapped).
- Manual: 390 px and 1280 px.

## 8. Out of scope

- The operator's back office beyond the dashboard fix.
- Push notifications for new tiles.
- Changing when the window opens (check-in − 3 h).

## 9. Open questions

None. Resolved 2026-12-04 in the review page and the dialogue: A from J-7 · B « Encore un peu de patience … » ·
C « Nouveau » pill + ocre border · D previous screen, else parent · E up to six tabs · F `PlugZap`, mixed stations
too · Domotique opens at noon or after the departing stay closes · the whole app keeps closing at check-out + 2 h ·
farewell wording as rule 9c.

## 10. Implementation progress

All rules are built; rule 1 (dashboard) ships in its own PR (#1200).

- **Server** — `tileOpenings.js` (rule 9a, pure), `modules.js` (`tileEntries`, locked state), `homeHighlight.lockedMessage` (rule 7), `sessionController` (tiles carry `locked`, `lockedMessage`, `opensAt`, `newUntil`; `openingLine` removed; `/me.opensAt` stays, it is the end of the pre-arrival phase), `gate.keyStartOf` + `gate-access/emailContext.js` (the key's `startsAt`, read through the e-mail context the plugin already declares), `staysModel.departingOn`, `bathPlan.ownByDay` / `openingDay` and `shopController` (`own`, `openOn`), `places.js`, `soliomapFeed.pickSuggestion`, `appHosting.guestCsp({ imageOrigin })`, `arrivalTime.js`.
- **Guest app** — `SlotGrid` (own sessions, « Réservé »), `useOwnSessionMove` (rule 4), `QuickTile` (locked, new), `device.tappedTiles`, `EndedHome`, `AppBar` + `useInAppHistory` (rules 10-11), `AppShell.tabsOf` (rule 12), `PlugZap` glyph, i18n.
- **Decisions made while building** — (a) `GET …/blocks` lists the days holding an own session even with no start left, and always the opening day when some block exists; (b) the Portail key start earlier than the window start opens the gate with the window (a pre-arrival session cannot reach the gate sooner); (c) in a stay session only Domotique waits for its instant, the gate keeps « Accès en préparation » (rule 13 of the app's spec); (d) the farewell's still picture is drawn from what a visitor session holds (hero, lodging name, the visitor's tiles), never from the stay; (e) the Domotique tab key is `nav.smartHome` (`nav.home` already reads « Accueil »); (f) a demo session's Portail tab opens the keypad sheet on the home.
- **Tests** — server: `guest-app-feedback-4-14.unit.test.js` (21), `guest-app-feedback-4-14.bath-own.unit.test.js` (3); client: `SlotGrid.own-sessions`, `HomePage.locked-tiles`, `HomePage.new-tiles`, `HomePage.ended`, `AppShell.stay-tabs`, `AppBar.back-history`; `Dashboard.stay-arrivals` is the dashboard PR's.
