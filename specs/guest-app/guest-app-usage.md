# Guest app — who opened it and what they looked at

| Field | Value |
|---|---|
| **Status** | Implemented |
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
   The app sends its identifier; the server stores the content's own one (a booklet page by its id: two lodgings share slugs), drops one
   that does not exist and keeps the view without it.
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

9. The guest is told by a mention in the terms and conditions of the site, and nowhere in the app: no notice and no
   refusal button (owner's decision, 2026-12-30). The version is installed without waiting for the mention, which joins the next
   change of the terms (owner's decision, 2026-12-30).
   > **Sans test** — a text of the site's terms and an absence in the app: no code of its own.
10. The views stay attached to the stay until 30 days after its end. Then the daily purge detaches them: the stay
    reference is replaced by a random one, the instant becomes the first day of the stay's arrival month, one row is kept per
    screen, content and phase, and the stay's number of visits is written on it (`visitCount`). The statistics keep counting them; nobody can be named.
    The detached rows take random ids, so their order gives no day away. While the bookings plugin is off, a bath's day cannot be read: its
    views wait, and are deleted 30 days after the last one.
11. The views of a stay deleted or cancelled are deleted at the next purge, and never enter a count.

### C. What the owner sees

12. The fiche and the link dialogs do not change: the page of rule 13 is the only place where the usage is read.
13. A page « Utilisation de l'appli » in the **Studio** (admin only, address `/studio/utilisation`), under « Statistiques » at the end of its
    navigation, over a chosen period. GuestFlow's own menu has no entry for it (owner's decision, 2026-12-31):
    - the stays that opened the app out of the stays of the period, and the median number of visits per stay;
    - the screens, each with the share of the opening stays that saw it, the unused ones included at 0 %;
    - the contents most opened, and those nobody opened;
    - the list of stays: guest, lodging, dates, visits, last visit, screens seen, « Jamais ouverte » included. A row unfolds
      the contents opened with their number of views, most viewed first, and carries a link to the fiche, opened in another tab. Detached stays are
      counted, not listed.
14. A period is made of whole calendar months — this month (default), the last 3 months, the last 12 months, the current one
    included — so a detached stay, which only knows its arrival month, is counted exactly. A stay counts by its arrival,
    from the first day of the period to today. The day of the first recorded view is kept once; the stays arrived before it are left out of every
    count (their views are deleted instead of detached), and the page says since when it measures. The stays of the period
    are those of the lodgings and baths the app shows.
15. Every count, ratio, label and sentence comes from the server.
    > **Sans test** — architectural: where the figures are computed; their values are covered by the tests of the rules that define them.

**Edge cases:**
- Past the 30 days, a stay opened by its link records nothing: its views are already detached, a new one would name it
  again and count it twice. The list of stays holds those still within the 30 days; older ones are counted, not listed.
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
| models | `server/src/plugins/guest-app/models/viewsModel.js` | C | Insert, reads per stay and per period, detach |
| rules | `server/src/plugins/guest-app/usage.js` | C | Closed list of screens, visits, ratios, French labels |
| controllers | `server/src/plugins/guest-app/controllers/usageController.js` | C | Guest write, staff read |
| routes | `server/src/plugins/guest-app/routes/public.js`, `server/src/plugins/guest-app/routes/admin.js` | T | The routes of §4.3 |
| limits | `server/src/plugins/guest-app/rateLimiters.js` | T | Views per session (300 per 15 minutes) |
| sessions | `server/src/plugins/guest-app/controllers/sessionController.js`, `server/src/plugins/guest-app/models/stayLinksModel.js` | T | A visitor session is reused for the same link only; the stay a link names |
| settings | `server/src/plugins/guest-app/settings.js` | T | `usageSince`, the day of the first recorded view (internal) |
| wiring | `server/src/plugins/guest-app/index.js` | T | The detach joins the existing daily `session-purge` job |

### 4.2 Client side

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| guest app | `server/src/plugins/guest-app/apps/guest/src/hooks/useUsage.js` | C | One view per screen shown, staff mark |
| guest app | `server/src/plugins/guest-app/apps/guest/src/App.jsx`, `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx`, `server/src/plugins/guest-app/apps/guest/src/pages/EstatePage.jsx`, `server/src/plugins/guest-app/apps/guest/src/pages/PlacesPage.jsx`, `server/src/plugins/guest-app/apps/guest/src/hooks/useActions.js`, `server/src/plugins/guest-app/apps/guest/src/pages/ShopPage.jsx`, `server/src/plugins/guest-app/apps/guest/src/pages/EntryPage.jsx`, `server/src/plugins/guest-app/apps/guest/src/components/AppShell.jsx`, `server/src/plugins/guest-app/apps/guest/src/components/DirectionsLink.jsx`, `server/src/plugins/guest-app/apps/guest/src/services/api.js` | T | Record the views that are not routes; the staff mark; the call outside the session handling |
| GuestFlow | `client/src/plugins/guest-app/AppLinkPanel.jsx` | T | « Ouvrir » marks the device (rule 6); nothing else changes |
| Studio | `server/src/plugins/guest-app/apps/studio/src/components/UsageScreen.jsx` | C | The page of rule 13 |
| Studio | `server/src/plugins/guest-app/apps/studio/src/App.jsx`, `server/src/plugins/guest-app/apps/studio/src/components/StudioShell.jsx`, `server/src/plugins/guest-app/apps/studio/src/utils/studioPaths.js`, `server/src/plugins/guest-app/apps/studio/src/services/api.js` | T | Route, « Statistiques » group, call |

**Component reuse:** consumes `PageActionBar`, `EmptyState`, `ErrorAlert`, `LoadingState`, `Panel`, `TableCard` and `StatusBadge` of GuestFlow's kit, and the Studio's `StudioPage`. No new
generic component; the bar list of the screens stays local to the page.

### 4.3 API contract

| Method | Endpoint | Request | Response | Notes |
|---|---|---|---|---|
| POST | `/public/v1/guest/views` | `{ screen, detail? }` | `{ recorded }` | Session cookie; unknown screen → 400; demo and poster → `recorded: false` |
| GET | `/api/guest-app/usage?months=1\|3\|12` | — | `{ since, summary, screens, contents, stays }` | Admin |

## 5. Data model

`guest_app_views`: `id`, `stayRef` (`reservation:<id>`, `resource-booking:<id>`, then `past:<random>`), `propertyId`, `resourceId`,
`phase` (`before` / `during` / `after`), `screen`, `detail`, `viewedAt`, `visitCount` (detached rows only). Indexes on `stayRef` and `viewedAt`.

New table, no existing row touched. Nothing is recorded backwards: the statistics start at the installation.

## 6. UI / UX

Interactive render: `docs/specs/guest-app-usage.html`.

- `PageActionBar` title « Utilisation de l'appli », no page action; the period sits at the top of the page.
- The screens and the contents side by side from `md`, one column below. The stays are a table from `lg`, cards below (the Studio's navigation
  takes 248 px from 900 px on).
- Empty: « Aucune visite sur cette période. » Loading and errors: the shared components.
- The render predates the decisions of §9: its fiche block and its « Refuser » line are not built, and the page is in the Studio.

## 7. Test plan

### Server unit tests
- [x] `guest-app-usage-recording.unit.test.js` — rules 1-6, 8: closed list, unknown content dropped, phases, demo and poster ignored
- [x] `guest-app-usage-privacy.unit.test.js` — rules 10-11: 30-day bound, moved and deleted stays, nothing left that names the stay
- [x] `guest-app-usage-report.unit.test.js` — rules 3, 12-14: visits, ratios, unused screens, fewer than 5 stays, first day of measure

### Client tests
- [x] Guest app: one view per screen, none after a staff opening, a failed call leaves the app untouched
- [x] Studio: `UsageScreen.report.test.jsx` — the page's states, a row unfolded, the fiche in another tab, the menu row even with no place
- [x] GuestFlow: « Ouvrir » carries the staff mark

### Manual UI verification
- [x] A test stay opened on a phone, then read on the page (phone and desktop widths)
- [x] « Ouvrir » from GuestFlow adds nothing

## 8. Out of scope

- Time spent on a screen, heat maps, scroll depth, live tracking.
- Alerts or messages triggered by what a guest looked at.
- Export, comparison between two periods.
- What guests read inside Soliomap or the gate app.

## 9. Open questions

None.

### Resolved (2026-12-30)

- Q1: how long do the views keep the guest's name? → 30 days after the departure.
- Q2: how fine is the detail? → the screen and the content opened.
- Q3: where is it read? → the page only; the fiche does not change. 2026-12-31: the page is in the Studio, not in GuestFlow's menu.
- Q4: how is the guest told? → a mention in the terms and conditions only.
