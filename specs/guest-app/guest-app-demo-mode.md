# Guest app — demo mode: a fictitious stay the operator can show, switch and order from, with no effect

| Field | Value |
|---|---|
| **Status** | Implemented — amendment 3.E-3.F (heating, « Mon bain ») **Implemented** 2026-12-08 |
| **Branch** | `feature/guest-app-demo-mode` |
| **Created** | 2026-11-27 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

Summary for review: `docs/specs/2026-11-27-guest-app-demo-mode.html` (interactive).
Amendment 2026-12-08 (heating and « Mon bain » in the demo): `docs/specs/2026-12-08-guest-app-demo-heating-bath.html` (interactive).

---

## 1. Context

The guest app (`guest-app.md`) opens only from a real stay: a stay link (`/s/<token>`, rule 1), the lodging
poster (`/l/<code>`, visitor mode only, rule 3) or the lookup (rule 6). The operator has no way to walk through the
full app on their own phone — to test a booklet change, or to show a prospective guest or a partner what the app
does — without borrowing a real reservation's link. Doing so has real effects:

- an order writes lines on that guest's fiche, may create a Qonto payment link, holds bath slots in the planning
  (and so schedules the heating, `guest-app-bath-home-scheduling.md`), and notifies the staff;
- the « Portail » tile hands the stay's real gate key (`gate.js`, rule 13);
- the « Domotique » page switches real lights in the lodging (`guest-app-home-automation.md` rules 17-22);
- the screen shows the guest's first name and dates.

The poster's visitor mode avoids all of that but shows almost nothing (no shop, no gate, no orders).

## 2. Goal

From the Studio, the operator gets one demo link. Opened on any phone, it shows the guest app exactly as a guest
sees it, on a fictitious stay, in any enabled lodging and at any moment of the stay (before arrival, during,
after departure), switchable in one tap. Everything can be tried — cart, bath slot, order, payment choice, gate,
lights — and nothing leaves the screen: no fiche, no payment, no planning, no house, no notification.

## 3. Functional rules

### 3.A The demo link

1. **One demo link per GuestFlow.** A `demoToken` (128 random bits, base64url) stored encrypted with its SHA-256,
   like a stay link (`guest-app.md` rule 1). It is created the first time the Studio shows it; « Régénérer le lien »
   replaces it and every session opened from the old one dies at once. The link is `https://<guest host>/d/<demoToken>`.
   An unknown or revoked demo token answers like any unknown code (« Ce code n'est pas reconnu. », no oracle).
2. **Where it is given.** Studio → Réglages → card « Lien de démo »: the QR, « Copier le lien », « Ouvrir »,
   « Régénérer le lien », and one line: « Un séjour fictif, sans paiement ni effet réel. À montrer, pas à envoyer à
   un voyageur. » Admin only, like the rest of the Studio (rule 47).
3. **No lifetime.** The link stays valid until regenerated. A demo session lasts 24 h; the app keeps the demo link on
   the device and exchanges it again on `SESSION_EXPIRED`, like a stay link (rule 9), so the phone keeps working
   without being re-scanned.
4. **No lodging enabled** → the demo link opens « Aucun logement n'est ouvert dans l'application. » (no session).

### 3.B The fictitious stay

5. **The stay is built by the server, never stored.** `demoStay(lodging, moment, now)` returns the same shape as
   `staysModel.byId` with `id: null`, `demo: true`: first name « Camille », 2 adults, the guest language of the
   phone (rule 52 language detection), the lodging's own check-in / check-out times, and dates set from `moment`
   (Europe/Paris):
   - `preArrival` — arrival in 5 days, 3 nights;
   - `stay` — arrived yesterday, leaves in 2 days (3 nights, the second under way);
   - `ended` — left yesterday after 3 nights.
   No reservation row, no client row, no stay link is created. The window and the mode come from the real
   `stayWindow` / `currentStay` helpers applied to those dates, so the demo shows what a real stay would show at
   that moment (pre-arrival = shop and orders open, collected at the arrival, no gate — guest-app.md rule 65; ended = visitor mode + « Votre séjour est terminé »).
6. **Demo session.** `guest_sessions` row with `origin = 'demo'`, `reservationId` NULL, `propertyId` the lodging
   shown, `demoMoment` the moment, `stayLinkId` NULL and `demoLinkId` the demo link. The middleware recognises it
   and attaches `req.guest = { …, stay: demoStay(…), demo: true }`. A demo session never reads a reservation.
7. **Switching.** `POST /public/v1/guest/sessions/demo/switch { propertyId, moment }` on a demo session updates the
   row (lodging must be enabled, moment one of the three) and answers like `/me`. Any other session → 403. The app
   then reloads `/me`, `/lodging`, the booklet and the shop for the new lodging; the cart is emptied.
8. **What `/me` adds.** For a demo session only: `demo: { moment, lodgings: [{ propertyId, name }] }` — the enabled
   lodgings in the Studio's order. Absent for every other session.

### 3.C Nothing leaves the screen

9. **Reads are real.** Booklet, « Pratique », Soliomap, wifi, contacts, shop catalogue, prices (the real quote
   engine on the fictitious party), stock shown, bath slots and their availability, service hours, the Domotique
   readings: all read the live configuration, so the demo is the app as it is today.
10. **Orders are simulated.** On a demo session, `POST /orders` validates exactly like a real order (same quote, same
    refusals: past slot, closed hours, sold out, over `maxOrderTotal`…) and then, instead of committing, answers a
    confirmed order marked `demo: true`. It writes no `guest_orders` row, no fiche line, no resource session, no
    payment link, no stock count, no hold, no push, no e-mail. Both payment choices (« Payer maintenant » /
    « Ajouter à la note ») end on the confirmation; the card choice never reaches Qonto.
11. **The demo's orders live in memory.** The simulated orders are kept server-side in a bounded in-memory store
    keyed by the session (at most 20 per session, the oldest goes first; dropped when the session is found expired or revoked, when « Régénérer le lien » ends it, or at a server restart; the number of sessions held is bounded too, the least recently used going first), so « Mes commandes » and the
    order detail show them during the demonstration. `abandon` on one removes it. They never appear on the staff
    « Commandes clients » page, the planning or any statistic.
12. **The gate is fictitious.** On a demo `stay` session the « Portail » tile is active and opens an in-app sheet
    (« Ici, le voyageur ouvre le portail. Code du clavier : 1234 » + « Démo : aucun portail n'est ouvert. ») instead
    of the gate app. `gate.keyUrlOf` is never called for a demo session.
13. **Lights are simulated.** On a demo session, `POST /home/lights/:id` answers an accepted command, and
    `GET /home/commands/:id` reports it done after ~1 s with the switched state; the house is never called. The
    readings stay real (rule 9).
14. **Guest push.** A demo session cannot subscribe to push (403 `DEMO_SESSION`); the app hides the offer.
15. **The guard is on the server.** Every write path of the guest API checks `req.guest.demo` before any side
    effect; the app's « Démo » marks are information, never the protection.

### 3.D What the operator sees

16. **The demo bar.** On every screen of a demo session, a thin bar under the app bar: « Démo · La Granja · Pendant
    le séjour » with a chevron. Tapping it opens a bottom sheet: « Logement » (one row per enabled lodging, the
    current one checked) and « Moment » (Avant l'arrivée / Pendant le séjour / Après le départ). A choice applies at
    once (rule 7) and closes the sheet. The bar does not scroll away.
17. **Order confirmation.** The usual confirmation screen, with one line under the title: « Démo : rien n'a été
    commandé ni payé. » The order chip reads « Démo ».
18. **Language.** The demo bar and sheet follow the app's FR / EN switch like every other string.
19. **Same refusals, card included** _(added 2026-11-28, loop R24)_. A demo `payment: 'card'` on a non-free order is refused `409
    CARD_UNAVAILABLE` exactly when a real one is (no active card provider), before anything is simulated; the app never sends it
    (the shop answers `canPayCard: false` and hides the choice). Terms owed are judged like a real order and no acceptance is
    written (rule 10; `terms_acceptances` is in the test census of « nothing written »).
20. **The sheet's choices are toggle buttons** _(added 2026-11-28, loop R26)_: each lodging and moment is a plain button with
    `aria-pressed` inside a labelled `group`, one tab stop each (the sheet is not an ARIA radiogroup, which would owe arrow keys).

### 3.E Heating in the demo _(amendment 2026-12-08, Adrien: « simulé comme les lumières »)_

Found 2026-12-08: the demo showed the gîte's rooms as plain tiles. `guest-app-heating-control.md` shipped with the
demo switched off on purpose (`homeController.read` passes `heating: !req.guest.demo`, `switchHeating` refuses a demo
session) and its spec never said so. The demo is the real app with its effects stubbed on the server (rules 9-15); the
heating joins that pattern.

21. **The rooms with a heating are pilotable in a demo `stay` moment.** In « Pendant le séjour », every room the Studio
    gave a heating (heating rule 12) is shown pilotable — first in « Pièces », enriched tile, room page — whatever the
    house's `preheated` fact (heating rules 1-2): that fact belongs to the real stays, and the demo shows what a guest
    would get during a winter stay. « Avant l'arrivée » and « Après le départ » follow the real rule (no `stay` mode →
    plain tiles, heating rule 3).
22. **Readings are real, the heating state is the demo's own.** Temperature, humidity, min · max and the 10-hour
    curve are the house's (rule 9). The switch and the setpoint start where a guest finds them at arrival (heating
    rule 7: on, at the recipe's comfort temperature, 20 °C) and then follow only this session's simulated orders —
    never the house's current mode, the owner's pill or another stay's wish, so the demo is never locked by
    « Réglé par l'hôte » or « Fenêtre ouverte ». The state chip reads from the real temperature against the demo
    setpoint: « Hors gel » when off, « À température » when the reading is at or above the setpoint, else « Chauffe ».
23. **Orders are simulated like a light (rule 13).** `POST /home/heating/:roomId` on a demo session judges the body
    exactly like a real order — same `400` / `422` refusals (« Saisir un nombre », « Entre 17 et 22 °C », « Par pas de
    0,5 °C ») and the same 12-per-10-min budget, keyed on the demo session — then answers an accepted command that
    `GET /home/commands/:id` reports done after ~1 s; the page then shows the new mode and setpoint for this session.
    `homeData().queueCommand` is never called: nothing reaches Sowel. The app's debounce, « Envoi… » and
    « Consigne réglée à 20,5 °C » are unchanged.

### 3.F « Mon bain » in the demo _(amendment 2026-12-08, Adrien: « dans la feuille Démo »)_

24. **One link, one more choice.** The demo sheet (rule 16) lists, under « Logement », the enabled lodgings and,
    under a second heading « Bain hors séjour », every enabled « Mon bain » space (`guest-app-bath-session-access.md`
    rule 20) by its resource name. The « Moment » row reads « Avant la séance » / « Pendant la séance » / « Après la
    séance » when a bath space is chosen (stored as the same three values, `preArrival` / `stay` / `ended`). The bar
    reads « Démo · Bain nordique · Pendant la séance ». No bath space enabled → the heading is not shown.
25. **The session is built by the server, never stored** (as rule 5). `demoVisit(space, moment, now)` returns the
    shape of `resourceBookingOffer.sessionOf` with `bookingId: null`, `demo: true`: first name « Camille »,
    2 people, the space's resource, a 2-hour session placed around the current instant (Europe/Paris, half-hour grid):
    - `preArrival` — starts 4 h after the next half hour (the session window, −3 h, opens in about 1 h);
    - `stay` — started at the last half hour, under way (`arrivedAt` set → « En cours »);
    - `ended` — ended more than 2 h ago, so its window is closed (→ the thank-you screen).
    The window and the mode come from the real `windowOfSession` / `resolveVisit`, so « Mon bain » shows what a real
    session shows at that moment. No `resource_bookings` row, no client, no session link, no hold.
26. **Demo session row.** The demo `guest_sessions` row carries `demoResourceId` (the bath space shown) and
    `propertyId` NULL, or `propertyId` and `demoResourceId` NULL for a lodging — exactly one. The middleware attaches
    `req.guest = { kind: 'session', demo: true, booking: demoVisit(…), lodging: <the space>, window, mode }`. A bath
    space switched off while shown falls back to the first enabled lodging (rule 4 when none is left).
27. **Switching.** `POST /public/v1/guest/sessions/demo/switch` takes `{ propertyId, moment }` **or**
    `{ resourceId, moment }`, exactly one target (`400 INVALID_INPUT` otherwise). The app reloads like a lodging switch:
    home, cart emptied, every screen remounted. `/me`'s `demo` block gains `bathSpaces: [{ resourceId, name }]` and
    `target: { kind: 'lodging' | 'session', id }`.
28. **Reads are real** (rule 9): « Ma séance » (resource name, hours, state, countdown; the itinerary is the « Venir au domaine » card, `guest-app-bath-session-access.md` rule 10bis), « Infos
    pratiques » (the space's published booklet), contacts, the shop's items and prices (the real `priceLines`), the
    delivery times (the real session-bound picker on the fictitious hours and the real service hours — a demo opened
    outside the service hours honestly offers no time), the thank-you screen and its two website links.
29. **Orders are simulated** (rules 10-11, 17, 19): a demo « Mon bain » order is judged like a real one
    (`DELIVERY_OUTSIDE_SESSION`, closed orders, sold-out, `maxOrderTotal`, `CARD_UNAVAILABLE`) then answered from
    `demoOrders` with « Démo : rien n'a été commandé ni payé. ». « À régler sur place » and « Payer par carte » both end
    on the confirmation; no `guest_orders` row, no line on any document, no payment link, no staff push.
30. **« Prolonger d'une heure » is simulated on the real planning.** Offered and refused by the real rules — the
    hour after the fictitious end must be free on the resource's real planning and before its closing hour, and the
    request must come 15 min before the end (`NEXT_HOUR_TAKEN`, `CLOSED`, `TOO_LATE`). The price is the real quote
    (`extendQuote` given the fictitious session instead of a booking id). Confirmed, it writes nothing: the demo
    session remembers its new end in memory (with its simulated orders, rule 11), so the card reads « jusqu'à 22:00 »,
    the delivery times widen and the next hour can be asked again on the same terms.
31. **The gate is fictitious** (rule 12): in « Pendant la séance » the « Portail » tile opens the same in-app sheet
    (code 1234, « Démo : aucun portail n'est ouvert. »); « Avant la séance » shows the real « Votre accès se prépare »
    with the fictitious window's hours. `gate.keyUrlOf` is never called, no `session-<id>` key is listed for Sowel.
32. **The guard stays on the server** (rule 15): every write path of « Mon bain » (`bathSessionController`: orders,
    abandon, extension, card callback) checks `req.guest.demo` before any side effect; the census test of rule 15
    covers them.
33. _(2026-12-09, amended the same day: the first wording named the wrong place)_ **A missing app address is named where it is entered.**
    `guestHost` is typed in **Paramètres › Intégrations › « Application clients »** only (the Studio › Application screen shows it read-only with a link to `/settings/integrations?tab=guest-app`,
    with a link there; studio-subject-interface rule 33). Every refusal that cannot build a link or a QR for lack of it says
    « Il manque l'adresse de l'application (Paramètres › Intégrations). » (one shared constant: the demo link, the lodging QR poster,
    a stay link, a bath session link); on the Application screen itself the « Lien de démo » field says
    « Adresse de l'app clients à renseigner dans Paramètres › Intégrations. » **once**: the QR posters carry no warning badge of their own (the same information never twice on a screen; their print buttons are simply disabled), loop r3. Test: `studio-app-address.unit.test.js`.

**Edge cases:**
- A lodging disabled while shown → the next request falls back to the first enabled lodging; none left → rule 4.
- The demo link regenerated while a phone is on it → `SESSION_EXPIRED`, the stored old link answers
  `CODE_NOT_FOUND`, the app shows « Ce code n'est pas reconnu ».
- Two phones on the same demo link → two sessions, each with its own lodging, moment and simulated orders.
- A bath slot taken for real while it sits in a demo cart → the demo order is refused like a real one would be.
- `preArrival` / `ended` moment → the shop, orders and gate behave as the real rules say for that moment (no gate,
  shop and orders open before arrival and collected at the arrival, visitor mode after).
- _(2026-12-08)_ A demo « Pendant la séance » opened at 23:30 → the fictitious session crosses midnight; its date is the
  start's, the window helpers handle it as a real late session. « Prolonger » is then refused `CLOSED` by the real closing hour.
- _(2026-12-08)_ A demo heating room whose device is gone from the catalogue → plain tile, as a real stay.

---

## 4. Architecture

### 4.1 Server side (`server/src/plugins/guest-app/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/reservations/models/` | `server/src/plugins/guest-app/models/demoLinkModel.js` | C | The demo link: create on first need, read back for the Studio, regenerate (revoke + new), `isLive`, find by token hash |
| `server/src/domains/reservations/models/` | `server/src/plugins/guest-app/models/lodgingsModel.js` | T | `listEnabled` (the Studio's order), `checkTimes` (the lodging's own check-in / check-out) |
| `server/src/domains/reservations/models/` | `server/src/plugins/guest-app/models/sessionsModel.js` | T | `create` accepts `origin: 'demo'`, `demoLinkId`, `demoMoment`; `switchDemo(id, { propertyId, moment })`; `endDemoSessions(linkId)` |
| — | `server/src/plugins/guest-app/demoStay.js` | C | Pure: `demoStay(lodging, moment, now, lang)` → the fictitious stay (rule 5) |
| — | `server/src/plugins/guest-app/demoOrders.js` | C | Bounded in-memory store of simulated orders per session (rule 11) |
| — | `server/src/plugins/guest-app/demoCommands.js` | C | Bounded in-memory store of the simulated light commands per session (rule 13) |
| — | `server/src/plugins/guest-app/demoPricing.js` | C | Prices a demo cart with the core's own sale service: the fictitious stay is written inside a transaction that is always rolled back, the quote (or `collectionOf`) is asked of it there (rules 9, 10) |
| `server/src/middleware/` | `server/src/plugins/guest-app/middleware/guestSession.js` | T | `load` recognises a demo session (live demo link, enabled lodging, else fallback), attaches `demo: true` and the fictitious stay |
| `server/src/domains/reservations/controllers/` | `server/src/plugins/guest-app/controllers/sessionController.js` | T | `createDemoSession`, `switchDemo`, `/me` `demo` block (rule 8) |
| `server/src/domains/reservations/controllers/` | `server/src/plugins/guest-app/controllers/ordersController.js` | T | Demo branch after validation: answer from `demoOrders`, never commit (rule 10); `list` / `read` / `abandon` from the store |
| `server/src/domains/reservations/controllers/` | `server/src/plugins/guest-app/controllers/shopController.js` | T | Reads keep working with a stay of `id: null`: no stored lines, no own orders, the collection moment read on the transient stay |
| — | `server/src/plugins/guest-app/gate.js` | T | `gateState` returns `{ state: 'demo', code }` for a demo stay session (rule 12) |
| `server/src/domains/reservations/controllers/` | home controller (`server/src/plugins/guest-app/homeView.js` caller) | T | Simulated light commands for a demo session (rule 13) |
| `server/src/domains/reservations/controllers/` | `server/src/plugins/guest-app/controllers/studioSettingsController.js` | T | `GET /studio/demo-link`, `POST /studio/demo-link/regenerate` |
| `server/src/plugins/guest-app/routes/` | `server/src/plugins/guest-app/routes/public.js`, `server/src/plugins/guest-app/routes/admin.js` | T | The new routes; push subscription refuses a demo session (rule 14) |
| — | `server/src/plugins/guest-app/refusals.js` | T | `NO_LODGING`, `NOT_A_DEMO`, `INVALID_INPUT` (`invalidDemoChoice`) copies FR / EN |
| — | `server/src/plugins/guest-app/rateLimiters.js` | T | The per-stay budgets key a demo session on its own session id (`stay.id` is null) |
| — | `server/src/plugins/guest-app/qrPoster.js` | T | `demoLinkUrl(host, token)` |
| — | `server/src/plugins/guest-app/migrations.js` | T | Table `guest_demo_links`; columns `guest_sessions.demoLinkId`, `guest_sessions.demoMoment` |

| — | `server/src/plugins/guest-app/demoStay.js` | T | _(2026-12-08)_ `demoVisit(space, moment, now)` → the fictitious outside session (rule 25) |
| — | `server/src/plugins/guest-app/demoCommands.js` | T | _(2026-12-08)_ Heating commands `{ kind: 'heating', payload }` beside the lights; `settledHeating(sessionId)` → the demo mode / setpoint of each room (rules 22-23); a demo session's extended end (rule 30) |
| — | `server/src/plugins/guest-app/homeView.js` | T | _(2026-12-08)_ `demoHeating` input: in a demo `stay`, the rooms with a heating are pilotable with the demo's state, the chip read from the real temperature (rules 21-22) |
| `server/src/domains/reservations/controllers/` | `server/src/plugins/guest-app/controllers/homeController.js` | T | _(2026-12-08)_ `read` builds the heating for a demo session; `switchHeating` judges then simulates (rule 23) |
| `server/src/middleware/` | `server/src/plugins/guest-app/middleware/guestSession.js` | T | _(2026-12-08)_ `loadDemo` builds a session guest when `demoResourceId` is set (rule 26) |
| `server/src/domains/reservations/controllers/` | `server/src/plugins/guest-app/controllers/sessionController.js` | T | _(2026-12-08)_ switch with `resourceId`; `/me` `demo.bathSpaces`, `demo.target` (rule 27) |
| `server/src/domains/reservations/controllers/` | `server/src/plugins/guest-app/controllers/bathSessionController.js` | T | _(2026-12-08)_ Demo branches: orders and abandon from `demoOrders`, extension simulated on the real quote, gate sheet (rules 28-32) |
| `server/src/domains/reservations/models/` | `server/src/plugins/guest-app/models/sessionsModel.js`, `server/src/plugins/guest-app/models/bathSpacesModel.js` | T | _(2026-12-08)_ `switchDemo` with a resource; `listEnabled` of the bath spaces in the Studio's order |
| — | `server/src/plugins/guest-app/migrations.js` | T | _(2026-12-08)_ `guest_sessions.demoResourceId INTEGER NULL` (ADD COLUMN, idempotent) |
| `server/src/plugins/hourly-resources/` | `server/src/plugins/hourly-resources/sessionAccess.js` | T | _(2026-12-08)_ `extendQuote({ session, now })` accepts a fictitious session (no booking id, nothing excluded) — SDK optional member widened |

No core file is touched. No new dependency. _(2026-12-08)_ The `resourceBookingOffer.extendQuote` optional member is widened (SDK minor bump; `guest-app` and `hourly-resources` bump and ask for it).

### 4.2 Client side

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| guest `server/src/plugins/guest-app/apps/guest/src/App.jsx` | — | T | Route `/d/:token` → `EntryPage kind="demo"` |
| guest `server/src/plugins/guest-app/apps/guest/src/pages/EntryPage.jsx` | — | T | Exchanges a demo token, stores it like a stay link |
| guest `server/src/plugins/guest-app/apps/guest/src/components/DemoBar.jsx` | — | C | The bar + its sheet (rule 16), reusing `BottomSheet` |
| guest `server/src/plugins/guest-app/apps/guest/src/components/AppShell.jsx` | — | T | Renders `DemoBar` when `me.demo` is set |
| guest `server/src/plugins/guest-app/apps/guest/src/pages/OrdersPages.jsx`, `server/src/plugins/guest-app/apps/guest/src/components/OrderCard.jsx` | — | T | « Démo » chip and confirmation line (rule 17) |
| guest `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx` | — | T | Gate tile `state: 'demo'` opens the fictitious gate sheet (rule 12) |
| guest `i18n` | — | T | FR / EN strings |
| guest `server/src/plugins/guest-app/apps/guest/src/hooks/useSession.jsx`, `server/src/plugins/guest-app/apps/guest/src/services/api.js`, `server/src/plugins/guest-app/apps/guest/src/pages/GateScreens.jsx` | — | T | `openDemo` / `switchDemo`, the demo link kept on the device and exchanged again, the « Aucun logement… » screen |
| studio `server/src/plugins/guest-app/apps/studio/src/components/DemoLinkSection.jsx` | — | C | « Lien de démo » card: QR, copy, open, regenerate (rule 2); used once by ~~`client/src/pages/SettingsPage`~~ |

| guest `server/src/plugins/guest-app/apps/guest/src/components/DemoBar.jsx` | — | T | _(2026-12-08)_ « Bain hors séjour » heading, moment labels per kind, the bar's label (rule 24) |
| guest `server/src/plugins/guest-app/apps/guest/src/hooks/useSession.jsx`, `server/src/plugins/guest-app/apps/guest/src/services/api.js` | — | T | _(2026-12-08)_ `switchDemo({ resourceId, moment })` |
| guest `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx` (serves « Mon bain »), `server/src/plugins/guest-app/apps/guest/src/components/ExtendSheet.jsx`, `server/src/plugins/guest-app/apps/guest/src/pages/SessionOrdersPage.jsx` | — | T | _(2026-12-08)_ Gate sheet `state: 'demo'`, « Démo » chip and confirmation line on orders and extension (rules 29-31) |
| studio `server/src/plugins/guest-app/apps/studio/src/components/DemoLinkSection.jsx` | — | T | _(2026-12-08)_ Line: « Un séjour ou une séance de bain fictifs, sans paiement ni effet réel. À montrer, pas à envoyer à un voyageur. » |

The heating pages (`HomeAutomationPage`, `HeatingRoomPage`, `SetpointStepper`) are unchanged: the server shapes the demo.

**Component reuse:** `DemoBar` is specific to the demo (one use). It reuses the guest app's `BottomSheet`,
`StatusChip` and the Studio's existing link/QR card pattern (the lodging poster card).

### 4.3 API contract

| Method | Path | Auth | Body | Answer |
|---|---|---|---|---|
| POST | `/public/v1/guest/sessions/demo` | — | `{ demoToken }` | like `POST /sessions` (cookie + mode, lodging); 404 `CODE_NOT_FOUND` |
| POST | `/public/v1/guest/sessions/demo/switch` | demo session | `{ propertyId, moment }` | the `/me` payload; 403 `NOT_A_DEMO`; 400 on an unknown lodging / moment |
| GET | `/public/v1/guest/me` | session | — | + `demo: { moment, lodgings[] }` on a demo session |
| GET | `/public/v1/guest/gate` | session | — | + `{ state: 'demo', code: '1234' }` on a demo stay session (the gate tile of `/me` carries the same `state` and `code`) |
| GET | `/api/guest-app/studio/demo-link` | admin | — | `{ url, qrDataUri, createdAt }` (created on first call; 409 while the app has no address) |
| POST | `/api/guest-app/studio/demo-link/regenerate` | admin | — | `{ url, qrDataUri, createdAt }` |

| POST | `/public/v1/guest/sessions/demo/switch` _(2026-12-08)_ | demo session | `{ propertyId, moment }` or `{ resourceId, moment }` | the `/me` payload; 400 `INVALID_INPUT` with both or neither |
| POST | `/public/v1/guest/home/heating/:roomId` _(2026-12-08)_ | demo session | unchanged | `202` `{ id: 'demo-<n>' }`; the real `400` / `422` / `429` refusals |
| POST | `/public/v1/guest/session/extend` _(2026-12-08)_ | demo session | unchanged | the confirmation marked `demo: true`, nothing written |

Orders, quote, slots, home: unchanged contracts; demo answers carry `demo: true` (an order's `orderId` / `status: 'confirmed'`, the simulated orders of « Mes commandes »). `/me` of a demo session in the « ended » moment also carries `ended: true` (a real visitor session learns it from the exchange of its link). A demo light command answers `202` with an `id` of the form `demo-<n>`.

## 5. Data model

- `guest_demo_links(id, tokenEncrypted, tokenHash UNIQUE, createdAt, revokedAt)` — one live row at a time.
- `guest_sessions.demoLinkId INTEGER NULL`, `guest_sessions.demoMoment TEXT NULL` — set only when `origin = 'demo'`.
- _(2026-12-08)_ `guest_sessions.demoResourceId INTEGER NULL` — a demo session on a bath space (rule 26). A plain
  `ADD COLUMN`: `propertyId` is already nullable since the « Mon bain » rebuild; existing rows read NULL (a lodging demo).

Plugin tables only; existing rows untouched (NULL). Changelog `Migration` note. The origin CHECK of `guest_sessions` has to allow `demo` and SQLite cannot alter a CHECK in place: migration `guest_app_demo_mode_v7` rebuilds the table inside its transaction with every row copied (the pattern of `guest_orders_v3`), and is idempotent.

## 6. UI / UX

See the interactive summary. Domaine Solio identity (`guest-app.md` §6.1). The demo bar uses `chip` background,
`inkSoft` text, the ocre dot; 44 px tall touch target; on `xs` the lodging and moment truncate with an ellipsis
before the chevron. The sheet is the app's standard bottom sheet (full width on `xs`, centred 420 px from 900 px).

## 7. Test plan

Implemented: **46 server tests**, **16 guest app tests**, **4 studio tests** (below). Amendment 2026-12-08: **35 server tests** (`guest-app-demo-heating-bath.unit.test.js`) and **4** in `hourly-resources`, **12 guest app tests** (7 + 5); the studio card's copy test follows the new line.

### Server unit tests — `server/src/plugins/guest-app/tests/guest-app-demo-mode.unit.test.js`

- rule 1: unknown / revoked demo token → `CODE_NOT_FOUND`; regenerate kills the sessions of the old link.
- rule 5: `demoStay` dates for each moment around midnight and a DST change; mode derived = expected.
- rule 7: switch to another lodging / moment; switch from a stay session → 403; disabled lodging → 400.
- rule 10: a demo order leaves `guest_orders`, reservation lines, resource sessions, payment links, stock and push
  untouched (counted before / after); a refused order is refused with the real reason.
- rule 11: list / read / abandon from the store; cap at 20; another session sees none.
- rule 12: `keyUrlOf` never called for a demo session.
- rule 13: a light command never reaches the house channel.
- rule 14: the guest API holds no push subscription route (see « As built »); a demo order pushes nothing (rule 10).
- rule 15: the census of the write routes of the guest API, so a new one has to decide what a demo session does.
- §5: the migration keeps the session rows, accepts `demo`, runs twice without harm.
- loop rounds 1-2 (2026-11-28): rule 6 — a stay the window helpers cannot build opens no session (the row is taken back, a clean refusal, never a 500); rule 5 — « après le départ » is over at every hour, a late check-out whose window reaches past midnight included; rule 11 — an expired or revoked demo session drops its simulated orders, a live one keeps them; rule 10 — a demo quote, order and read reach nothing outside SQLite (no domain event, no fulfilment confirmed or released); rule 1 — the token stays encrypted with only its hash searchable, one that no longer decrypts is replaced.

### Client tests — `apps/guest/src/__tests__/DemoBar.demo-mode.test.jsx`

- bar shown only with `me.demo`; sheet switches lodging and moment and calls the switch endpoint; confirmation line; the gate sheet; the demo link kept on the device and exchanged again.

### Studio tests — `apps/studio/src/__tests__/DemoLinkSection.demo-mode.test.jsx`

- the card, « Copier le lien », « Ouvrir », « Régénérer le lien » after a confirmation, the missing address.

### Amendment 2026-12-08 — `server/src/plugins/guest-app/tests/guest-app-demo-heating-bath.unit.test.js`

- rule 21: demo `stay` → the rooms with a heating are pilotable with `preheated` false; `preArrival` / `ended` → plain tiles.
- rule 22: the readings are the house's; the switch starts on at 20 °C; a host pill or an open window of the house does not lock the demo; chip from the real temperature.
- rule 23: the three `422`, the `400`, the 12-per-10-min budget on a demo session; a valid order never calls `queueCommand`; `commands/:id` done after the settle delay; the next `/home` shows the new setpoint.
- rule 25: `demoVisit` for each moment at 10:00, 21:45 and 23:30, and across a DST change; mode derived = expected.
- rules 26-27: switch lodging → bath space → lodging; both targets or neither → 400; a space switched off → falls back.
- rule 29: a demo « Mon bain » order leaves `guest_orders`, the booking document, payment links and push untouched (counted before / after); `DELIVERY_OUTSIDE_SESSION` refused like a real one.
- rule 30: extension offered and refused by the real planning (a real booking on the next hour → `NEXT_HOUR_TAKEN`); confirmed → no write, the card's end and the delivery times move for this session only.
- rule 31: `keyUrlOf` never called; no `session-` key listed for a demo.
- rule 32: the census of rule 15 includes the « Mon bain » write routes.
- `hourly-resources`: `extendQuote({ session })` prices a fictitious session like a booking with the same hours.
- §5: the `demoResourceId` migration keeps every session row and runs twice without harm.

Client: `apps/guest/src/__tests__/DemoBar.demo-bath.test.jsx` (the second heading, moment labels per kind, switch with `resourceId`); `SessionHome.demo.test.jsx` (gate sheet, « Démo » line after an order and an extension).

### Manual UI verification

- Studio: card, copy, open, regenerate (old link → « Ce code n'est pas reconnu »).
- Phone (390 px) and desktop: switch both lodgings × three moments; order an option with each payment choice and a
  bath slot; check in GuestFlow that no fiche, planning, payment link or staff order moved; gate sheet; a light.
- _(2026-12-08)_ La Granja « Pendant le séjour »: open a heated room, switch off / on, set 21,5 °C, type 23 (refused);
  check in Sowel that nothing was received. « Bain nordique » × three moments at 390 px: order with each payment, extend
  an hour, gate sheet, thank-you screen; check that no fiche « Passage », planning or staff order moved.

## 8. Out of scope

- A demo of the GuestFlow back-office itself (`vitrine-guestflow-et-demo`).
- Choosing the fictitious party, name or dates by hand.
- Several demo links (one per person showing the app).
- Sending the demo link to guests or prospects by e-mail.

## As built — deviations and additions

- **Rule 14 has nothing to refuse today.** The guest API exposes no push subscription (the only push of the plugin is the staff's `guest-orders` channel, sent through the core). No route was invented to refuse; the census test of rule 15 fails the day one is added without a decision. A demo order pushes nothing (rule 10, tested).
- **The quote needs a stored stay.** The core sale service plays its quote on a reservation row; the fictitious stay has none. `demoPricing.js` writes it for the length of one call inside a transaction that is rolled back (a client, the reservation, its nights): the guest app's real quote engine prices the demo, nothing stays. The lodging's tariff recipe is therefore consulted for the fictitious dates; a lodging the engine cannot price for them would refuse the demo order like a real stay.
- **A demo stay the window helpers cannot build** (an unreadable check-in time) opens no session: the row is taken back and the answer is `404 NO_LODGING`.
- **« Après le départ » always lands after the window closes**: it leaves yesterday, or the day before when a late check-out (window = check-out + 2 h) would still be open at that hour.
- **A lookup by name and number replaces the demo link on the device**, like a stay link or a poster does.
- **The invariant `demoPricing.js` rests on** (the quote and `collectionOf` publish no event and confirm or release no fulfilment hold; the rollback only undoes SQLite) is pinned by a test that spies on the event bus and the fulfilment adapters.
- **The default lodging** a demo link opens is the first the Studio lists (its order is by name), the default moment is « Pendant le séjour ».
- **A demo session in the « Après le départ » moment is a visitor session** (no stay, no shop, no orders), like a real ended stay; `/me` carries `ended: true` for it.
- **The Studio card** also shows the QR (`qrDataUri` in the answer); the Studio's `SettingsPage` is unchanged but for the one component it renders.
- **The demo bar sends the app home** after a switch and empties the cart; the screens remount so every read starts again for the new lodging.
- **A demo light** shows its simulated state on the Domotique page for the session (the readings of the other sensors stay the house's).

### As built (2026-12-08) — the amendment

- **Without the bookings plugin** (`hourly-resources` off, so no `resourceBookingOffer`), no « Mon bain » session can exist: the demo lists no bath space and a demo session on one falls back to the first lodging, as a space switched off (rule 26; review fix 2026-12-08 — `/me` answered 500 and the phone lost its demo bar).

- **A session never crosses midnight** (rule 25). `windowOfSession` answers null for an end that does not follow its start on the same date, and a bath closes at 24:00, so the « placed around now, may cross midnight » of the edge case cannot be built as written. `demoVisit` ends the session at 24:00 instead: a `stay` or `ended` session starts earlier (22:00–24:00 at 23:30), a `preArrival` one is shorter. « Prolonger » is then refused `CLOSED` by the real closing hour, as the edge case wanted. The fall-back night (a wall clock the zone has twice reads back as its second occurrence) moves the session an hour away from « now » until its hours are unambiguous.
- **« Avant la séance » has no gate tile**, exactly as a real session before its window (`bathModules.js`: the gate belongs to the `session` phase, `/gate` answers `{ state: 'outside' }`). Rule 31's « Votre accès se prépare » is the interactive mock's wording; the real app has nothing to show there, and the demo shows what a real session shows.
- **The extension is remembered as a number of hours** (`demoCommands.extend` / `extraHours`, keyed on `resourceId:moment`), not as an absolute end: the fictitious session is re-anchored on the half-hour grid at every request, so a stored end would drift. Another choice (another space or moment) reads none; switching back to the same choice finds it again. It lives in `demoCommands` (dropped with the session), not in `demoOrders`.
- **`extendQuote({ session })` judges only the hour after the fictitious end** on the real planning (`countConflicts`), not the whole range from the session's start: the fictitious hours hold no place and may coincide with a real booking (a real group in the bath at that very moment must not make the demo say « L'heure suivante est déjà réservée »). Only real bookings ending after the fictitious end count, and the resource's turnover is applied after the new end only (review fix 2026-12-08: a real session ending at the fictitious end, on a resource with a turnover, made the demo refuse « Prolonger »). The closing hour, the 15-minute rule and `ENDED` are the real ones. SDK 2.64.0 (minor: an optional member widened); `guest-app` 1.19.0 and `hourly-resources` 1.28.0 ask for it.
- **`bathSpaces.listEnabled()` reads the spaces table, not `listAll`**: `listAll` filters on `resources.sellableExternally`, a column of `hourly-resources`, so the demo sheet would fail on a database where that plugin never ran.
- **A refused switch target** (`propertyId` and `resourceId` together, neither, an unknown or disabled one, a moment outside the three) is a `400 INVALID_INPUT` whose copy is the lodging switch's (« Choose a lodging and a moment of the stay. »).
- **A heating order in « Avant l'arrivée » / « Après le départ »** is refused `NOT_PILOTABLE` (the rooms stay plain there, rule 21); the `/home` page itself is gated by the modules of the mode, as for a real stay.
- **The fictitious gate sheet** is one shared component (`DemoGateSheet`), used by the stay's home and the home of « Mon bain ».
- **A demo extension lands on the order's confirmation** (`?confirmation=1`) so the line « Démo : rien n'a été commandé ni payé. » is read; a real extension still goes to the plain order page.

## 9. Open questions

None open.

### Resolved (2026-12-08, Adrien, in the dialog)

- Heating in the demo: simulated like the lights (rules 21-23).
- « Mon bain » in the demo: in the demo sheet, same link (rules 24-32).
- Summary page (2026-12-08): proposal approved; heating always pilotable in a demo stay, its own state from 20 °C (rule 21-22); the fictitious session placed around the current time (rule 25); « Prolonger » judged on the real planning and closing hour (rule 30).

### Resolved (2026-11-27, Adrien)

- Fictitious guest: « Camille », 2 adults (rule 5).
- Domotique in demo: real readings, simulated lights (rules 9, 13).
- Simulated orders: listed in « Mes commandes » for the session's life (rule 11).
- Demo link: in Studio → Réglages only (rule 2).

- Shop: the full journey is simulated (cart, slot, order, both payment choices), nothing written.
- Lodging switch: a demo bar inside the app, one link only.
- Moment switch: yes, in the same bar (before arrival / during / after departure).
- Gate: tile shown, fictitious code, no real key ever.
