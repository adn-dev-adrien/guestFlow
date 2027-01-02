# Guest app — operator feedback on 4.14.0 (and the missing arrival on the dashboard)

| | |
|---|---|
| **Status** | Implemented (2026-12-04) |
| **Split with** | `guestflow-plugin-guest-app`: rules 2-9, 9a, 9b, 9c, 9d, 10-15 |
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

## 4. Architecture

### 4.1 Server (`server/src/`)

| Layer | File | Change |
|---|---|---|
| plugin util | `server/src/plugins/gate-access` (read only, through the SDK) | the stay key's `startsAt` |

### 4.2 Client

| Layer | File | Change |
|---|---|---|
| page | `client/src/pages/Dashboard.jsx` | `r.pluginId` instead of `r.kind` (rule 1) |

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

## 10. Implementation progress

All rules are built; rule 1 (dashboard) ships in its own PR (#1200).

- **Server** — `tileOpenings.js` (rule 9a, pure), `modules.js` (`tileEntries`, locked state), `homeHighlight.lockedMessage` (rule 7), `sessionController` (tiles carry `locked`, `lockedMessage`, `opensAt`, `newUntil`; `openingLine` removed; `/me.opensAt` stays, it is the end of the pre-arrival phase), `gate.keyStartOf` + `gate-access/emailContext.js` (the key's `startsAt`, read through the e-mail context the plugin already declares), `staysModel.departingOn`, `bathPlan.ownByDay` / `openingDay` and `shopController` (`own`, `openOn`), `places.js`, `soliomapFeed.pickSuggestion`, `appHosting.guestCsp({ imageOrigin })`, `arrivalTime.js`.
- **Guest app** — `SlotGrid` (own sessions, « Réservé »), `useOwnSessionMove` (rule 4), `QuickTile` (locked, new), `device.tappedTiles`, `EndedHome`, `AppBar` + `useInAppHistory` (rules 10-11), `AppShell.tabsOf` (rule 12), `PlugZap` glyph, i18n.
- **Decisions made while building** — (a) `GET …/blocks` lists the days holding an own session even with no start left, and always the opening day when some block exists; (b) the Portail key start earlier than the window start opens the gate with the window (a pre-arrival session cannot reach the gate sooner); (c) in a stay session only Domotique waits for its instant, the gate keeps « Accès en préparation » (rule 13 of the app's spec); (d) the farewell's still picture is drawn from what a visitor session holds (hero, lodging name, the visitor's tiles), never from the stay; (e) the Domotique tab key is `nav.smartHome` (`nav.home` already reads « Accueil »); (f) a demo session's Portail tab opens the keypad sheet on the home.
- **Tests** — server: `guest-app-feedback-4-14.unit.test.js` (21), `guest-app-feedback-4-14.bath-own.unit.test.js` (3); client: `SlotGrid.own-sessions`, `HomePage.locked-tiles`, `HomePage.new-tiles`, `HomePage.ended`, `AppShell.stay-tabs`, `AppBar.back-history`; `Dashboard.stay-arrivals` is the dashboard PR's.
