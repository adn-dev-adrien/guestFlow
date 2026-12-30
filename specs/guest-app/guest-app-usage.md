# Guest app — who opened it and what they looked at

| Field | Value |
|---|---|
| **Status** | Draft |
| **Branch** | `feature/guest-app-usage` (GuestFlow: this spec) · same name in the `guest-app` plugin repository (the code) |
| **Created** | 2026-12-30 |
| **Author** | Adrien |
| **Related PR** | — |
| **HTML summary** | `docs/specs/guest-app-usage.html` |

---

## 1. Context

The owner wants to know whether a given guest went on the stay app and what they looked at, and to draw statistics from
it to improve the app. Today the only trace is `guest_sessions`: one row per device and phase, with its creation and
last-seen instants, purged 30 days after it expires. No screen of GuestFlow shows it, and nothing records the screens
opened.

The requests the app makes cannot stand in for the screens opened: the service worker and the idle preload read the
booklet, the places and the estate cards of guests who never open them, and an offline screen makes no request at all.

## 2. Goal

The owner sees, for a stay, if and when the guest opened the app and what they opened in it; and, over a period, which
parts of the app are used and which are ignored.

## 3. Functional rules

### A. What is recorded

1. The app records a **view** each time a screen is shown: home, booklet, shop, cart, bath planning, beds, party, orders
   and note, activities, « Pratique », « Le domaine », EV charging, home automation. A view is also recorded when a tile acts
   without a screen of its own: gate, wifi, contacts, Soliomap opened outside the app, directions.
2. A view carries the content opened when there is one: the booklet page, the estate card, the place, the shop article.
   The app sends its identifier; the server drops an identifier that does not exist and keeps the view without it.
3. Coming back to the app after 30 minutes or more records the current screen again. Views of one stay less than
   30 minutes apart form one **visit**.
4. A view is recorded with its phase: before, during or after the stay (or the bath session).
5. Recorded: stays opened by their link or by the lookup, their finished stays (the link still names the stay) and « Mon bain »
   sessions. Not recorded: demo sessions, and visitors of the lodging poster, who are nobody's stay.
6. **The staff's own visits do not count.** « Ouvrir » in GuestFlow's link panel opens the link with `?equipe=1`; the app keeps
   that mark on the device, which records nothing from then on, on any stay.
7. Recording never delays or breaks the app: a view that cannot be sent is lost, without a message or a retry.
   A view made offline is therefore not counted.
8. Never recorded: IP address, device model, position, text typed in the booklet search.

### B. Privacy

9. The guest is told: the app's home carries at its foot « Les écrans consultés sont enregistrés pour améliorer
   l'application. » with « Refuser ». Refusing stops the recording on that device and deletes the views of that stay.
10. The views stay attached to the stay until 30 days after its end. Then the daily purge detaches them: the stay
    reference is replaced by a random one, the instant is reduced to its month, and one row is kept per screen, content and
    phase. The statistics keep counting them; nobody can be named.
11. A stay deleted before that is detached at the next purge.

### C. What the owner sees

12. The stay's « QR Code de l'application » dialog (and the « Mon bain » one) says under the buttons « Pas encore ouverte », or
    « Ouverte 3 fois, la dernière le 29 décembre à 18 h 04 », then the contents opened, most viewed first. Past 30 days:
    « Détail effacé 30 jours après le départ ».
13. A page « Utilisation de l'appli » (admin only), under « Commandes clients » in the menu, over a chosen period:
    - the stays that opened the app out of the stays of the period, and the median number of visits per stay;
    - the screens, each with the share of the opening stays that saw it, the unused ones included at 0 %;
    - the contents most opened, and those nobody opened;
    - the list of stays: guest, lodging, dates, visits, last visit, screens seen, « Jamais ouverte » included. A row leads to
      the fiche. Detached stays are counted, not listed.
14. A period counts a stay by its arrival. The stays before the first recorded view are left out of every ratio, and the
    page says since when it measures.
15. Every count, ratio, label and sentence comes from the server.

**Edge cases:**
- Two phones on the same stay → one stay, both phones' views together (the link is shared by design).
- « Régénérer le lien » → the views stay with the stay.
- Dates of a stay moved → the 30 days follow the live end date.
- A booklet page or a card deleted since → « Contenu supprimé ».
- Fewer than 5 opening stays in the period → counts are shown (« 2 sur 3 »), no percentage.

## 4. Architecture

The feature belongs to the `guest-app` plugin: the code goes in its repository, laid under the paths below.

### 4.1 Server side

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| migrations | `server/src/plugins/guest-app/migrations.js` | T | Table `guest_app_views` |
| models | `server/src/plugins/guest-app/models/viewsModel.js` (planned) | C | Insert, reads per stay and per period, detach |
| rules | `server/src/plugins/guest-app/usage.js` (planned) | C | Closed list of screens, visits, ratios, French labels |
| controllers | `server/src/plugins/guest-app/controllers/usageController.js` (planned) | C | Guest write, refusal, staff reads |
| routes | `server/src/plugins/guest-app/routes/public.js`, `server/src/plugins/guest-app/routes/admin.js` | T | The routes of §4.3 |
| limits | `server/src/plugins/guest-app/rateLimiters.js` | T | Views per session |
| wiring | `server/src/plugins/guest-app/index.js` | T | The detach joins the existing daily `session-purge` job |

### 4.2 Client side

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| guest app | `server/src/plugins/guest-app/apps/guest/src/hooks/useUsage.js` (planned) | C | One view per screen shown, staff and refusal marks |
| guest app | `server/src/plugins/guest-app/apps/guest/src/App.jsx`, `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx`, `server/src/plugins/guest-app/apps/guest/src/pages/EstatePage.jsx`, `server/src/plugins/guest-app/apps/guest/src/pages/PlacesPage.jsx`, `server/src/plugins/guest-app/apps/guest/src/hooks/useActions.js`, `server/src/plugins/guest-app/apps/guest/src/pages/EntryPage.jsx` | T | Record the views that are not routes; the notice of rule 9; the staff mark |
| GuestFlow | `client/src/plugins/guest-app/AppLinkPanel.jsx` | T | The block of rule 12; « Ouvrir » marks the device |
| GuestFlow | `client/src/plugins/guest-app/UsagePage.jsx` (planned) | C | The page of rule 13 |
| GuestFlow | `client/src/plugins/guest-app/index.js`, `client/src/plugins/guest-app/guestAppApi.js` | T | Route, menu row, calls |

**Component reuse:** consumes `PageActionBar`, `EmptyState`, `ErrorAlert`, `LoadingState` and `StatusBadge` from the plugin SDK. No new
generic component; the bar list of the screens stays local to the page.

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| POST | `/public/v1/guest/views` | `{ screen, detail? }` | `{ recorded }` | Session cookie; unknown screen → 400; demo and poster → `recorded: false` |
| POST | `/public/v1/guest/views/refuse` | — | `{ refused: true }` | Deletes the stay's views (rule 9) |
| GET | `/api/guest-app/reservations/:id/usage` | — | `{ sentence, contents }` | Staff |
| GET | `/api/guest-app/resource-bookings/:id/usage` | — | same | Staff |
| GET | `/api/guest-app/usage?from&to` | — | `{ since, summary, screens, contents, stays }` | Admin |

## 5. Data model

`guest_app_views`: `id`, `stayRef` (`reservation:<id>`, `resource-booking:<id>`, then `past:<random>`), `propertyId`, `resourceId`,
`phase` (`before` / `during` / `after`), `screen`, `detail`, `viewedAt`. Indexes on `stayRef` and `viewedAt`.

New table, no existing row touched. Nothing is recorded backwards: the statistics start at the installation.

## 6. UI / UX

Interactive render: `docs/specs/guest-app-usage.html`.

- `PageActionBar` title « Utilisation de l'appli », no page action; the period sits at the top of the page.
- `lg` / `md`: the screens and the contents side by side, the stays in a table. `xs`: one column, the stays as cards.
- Empty: « Aucune visite sur cette période. » Loading and errors: the shared components.
- The link dialog keeps its layout; the block goes under « Envoyer par e-mail ».

## 7. Test plan

### Server unit tests
- [ ] `guest-app-usage-recording.unit.test.js` — rules 1-6, 8: closed list, unknown content dropped, phases, demo and poster ignored
- [ ] `guest-app-usage-privacy.unit.test.js` — rules 9-11: refusal, 30-day bound, moved and deleted stays, nothing left that names the stay
- [ ] `guest-app-usage-report.unit.test.js` — rules 3, 12-14: visits, ratios, unused screens, fewer than 5 stays, first day of measure

### Client tests
- [ ] Guest app: one view per screen, none after a refusal or a staff opening, a failed call leaves the app untouched
- [ ] GuestFlow: the page's states; the block of the link dialog

### Manual UI verification
- [ ] A test stay opened on a phone, then read on its dialog and on the page (phone and desktop widths)
- [ ] « Ouvrir » from GuestFlow adds nothing

## 8. Out of scope

- Time spent on a screen, heat maps, scroll depth, live tracking.
- Alerts or messages triggered by what a guest looked at.
- Export, comparison between two periods.
- What guests read inside Soliomap or the gate app.

## 9. Open questions

- Q1: how long do the views keep the guest's name? Proposed: 30 days after the departure.
- Q2: how fine is the detail? Proposed: the screen and the content opened.
- Q3: where is it read? Proposed: a page and the stay's link dialog.
- Q4: how is the guest told? Proposed: a line in the app with « Refuser ».
