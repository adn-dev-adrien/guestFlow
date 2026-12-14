# Guest app — guests drive the bedroom heating, once the house has pre-heated

| Field | Value |
|---|---|
| **Status** | Implemented (2026-12-05) |
| **Branch** | `feature/guest-heating-control` |
| **Created** | 2026-12-05 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Interactive summary** | [`docs/specs/2026-12-05-guest-app-heating-control.html`](../../docs/specs/2026-12-05-guest-app-heating-control.html) — the Domotique page and the room page in every state, the Studio names, the decisions of 2026-12-05 |
| **Amendment 2026-12-08** | **Approved** (2026-12-08) — the curve gets a vertical axis and a finger reading, the state line stops repeating the setpoint (rules 16, 19, 21, 22; `CurveChart` replaces `TemperatureCurve`). Interactive summary: [`docs/specs/2026-12-08-guest-app-heating-curve-inspect.html`](../../docs/specs/2026-12-08-guest-app-heating-curve-inspect.html). |
| **Amends** | [`guest-app-home-automation.md`](guest-app-home-automation.md) rules 3 (the catalogue gains heating), 8-9 (a second command kind), 12 and 14 (a room may carry a heating), 18 (the room payload) |
| **Sowel half** | `sowel-recipe-heater-cap` (guest order, pre-heat seen), `sowel-recipe-guest-home` (slot « Chauffages confiés aux voyageurs », heating orders, 10-hour series), `sowel-plugin-guestflow` (one « Thermostat voyageur » device per heated room). Each repository carries its own spec; §4.4 is the contract they share. |

---

## 1. Context

The gîte's rooms are heated by the Sowel recipe « Chauffage intelligent » (`heater-cap`, one instance per room): it
drives on/off relays from a room sensor, pre-heats each room so it reaches its comfort temperature (20 °C) at the
guest's arrival, lowers it at night, and drops to frost protection (7 °C) after departure. The guest has no say: the
radiator's own knob can only lower a room, never raise it above the recipe's comfort.

The guest app's « Domotique » page (`guest-app-home-automation.md`) already shows each room's temperature and lets
guests switch the lights the owner entrusted to them, through a channel where the house pulls orders and checks them
in its own code. Heating is the next thing guests ask for — but only when heating makes sense: a guest must never be
able to turn the radiators on in July.

## 2. Goal

During a stay where the house had to pre-heat, a guest can switch each bedroom and the attic between comfort and
frost protection, and set its temperature between 17 and 22 °C, from the « Domotique » page.

## 3. Functional rules

Decisions of 2026-12-05 (Adrien, interactive summary): Q1 a, Q2 a, Q3 a, Q4 a, Q5 a, Q6 a, Q7 a; Sowel bridge = one
device per room; 20 °C day and night by default; presence detection does not lower a room the guest drives.

### 3.A When guests may drive the heating

_Demo mode (`guest-app-demo-mode.md` rules 21-23, 2026-12-08)_: a demo stay in the « stay » moment shows every room with a heating pilotable, whatever the pre-heat, with a state of its own (on at 20 °C) and simulated orders — judged by rules 8-10 below, never queued for the house.

1. A room is **pilotable** when all hold: Studio gave it a heating (rule 12); the lodging is in `stay` mode
   (`guest-app.md` rule 2); and **at least one heating of the lodging was pre-heated for the current stay** (rule 2).
   The opening is lodging-wide and lasts **until departure**: a warm spell mid-stay does not close it (Q1 a).
2. « Pre-heated for the current stay » is a fact written by `heater-cap` on its room's « Thermostat voyageur » device
   (`preheated`, §4.4): true once the recipe **closed a relay to heat** that room between **48 h before the
   arrival** and the departure, false otherwise, reset at departure. A pre-heat that starts with the room
   already warm closes no relay and does not count: `heater-cap` creates such pre-heats in summer too (found
   2026-12-05). The 48 h look-back (Adrien, 2026-12-05) opens back-to-back winter stays where the previous guest
   left the rooms warm.
3. Without a pilotable room, the page is exactly today's: room tiles with temperature and humidity, no heating word,
   no « hors saison » mention (Q2 a).
4. The boundary lives in Sowel's code, as for the lights (`guest-app-home-automation.md` rule 9). Whatever GuestFlow
   sends, a heating order is executed only when all hold — code in the recipes, not settings:
   - `guest-home`: the device is on its « Chauffages confiés aux voyageurs » slot; the property is occupied now (the
     plugin's stays); at least one entrusted heating of **the same property** reads `preheated: true`; the setpoint
     is a number in [17, 22] on a 0.5 step; issued less than 60 s ago; at most 20 orders per room per hour; id not
     handled in the last hour.
   - `heater-cap`: it honours the guest's mode and setpoint only while its stays source reads occupied, only in
     `auto` mode (an owner's pill — Confort, Absent, Pause — wins), clamps the setpoint to [17, 22] and to its own
     ceiling `maxTemp`, and drops the guest's order at departure.
5. **Worst case, to accept with this spec:** an attacker who fully controls GuestFlow, during a winter stay in which
   the house pre-heated, can hold every entrusted room at 22 °C day and night until departure, or drop them to frost
   protection. Nothing else in the house, no other season and no other value can be reached.

> **Sans test** — a statement of accepted risk, not a behaviour; the bounds it rests on are rule 4's checks, tested in
> `sowel-recipe-heater-cap` (spec 005) and `sowel-recipe-guest-home` (plugin spec 003).

### 3.B What a guest does

6. **Switch** — « Chauffage » on = **comfort** at the room's setpoint (switching on again after « Hors gel » resumes
   at the recipe's comfort temperature, 20 °C: the house keeps no setpoint while in frost protection), **day and
   night** (Q4 a); off = **frost
   protection** (the recipe's `frostTemp`, 7 °C in the gîte). Presence detection (`idleAfter`) does not lower a room
   the guest drives; the open-window cut-off and `maxTemp` still apply.
7. **At arrival**, every entrusted room that had to heat itself (rule 2) is **on, at the recipe's comfort
   temperature** (20 °C in the gîte); a room of an opened lodging that did not have to heat follows the recipe's
   plan until its guest touches it, and its tile shows the device's live `target` as its setpoint. Rooms that had to heat therefore hold 20 °C at night too, not the recipe's night temperature (Q7 a, decided
   2026-12-05).
8. **Setpoint** — shown only while the switch is on. Buttons − / + by **0.5 °C** (Q5 a), disabled at 17 and 22; a tap
   on the value opens a decimal field. Refused on the field, nothing sent: « Saisir un nombre », « Entre 17 et 22 °C »,
   « Par pas de 0,5 °C ». The server applies the same three refusals (`422`).
9. The new setpoint is sent **1 s after the last press** (Q6 a), one order for a burst of taps; while it travels the
   line under the control reads « Envoi… », then « Consigne réglée à 20,5 °C », or the previous value comes back with
   « La maison ne répond pas. Réessayer dans un instant. ». The switch behaves as a light switch
   (`guest-app-home-automation.md` rule 22): it moves on press, « Allumage… » / « Extinction… », confirmed or
   returned with the reason.
10. GuestFlow's own limit, before the house's: **12 heating orders per stay per 10 min** (« Trop de demandes.
    Réessayer dans quelques minutes. »), separate from the lights' 6. The same order twice within 2 s is one order.
11. The state shown always comes from the house (the device's readings), whoever changed it: guest, owner or recipe.
    A wish stamped for another stay (`guestStay` ≠ the current stay's arrival) is no wish. Until the next reading, the
    last heating command the house **confirmed** after the reading's `measuredAt` gives the mode and setpoint shown —
    the heating's equivalent of home automation rule 23, so the switch and the setpoint never jump back after « done ».
    Heating readings follow the same freshness as every reading (home automation rule 27): a stale `preheated`
    opens nothing.

### 3.C Studio — naming and entrusting

12. In the « Pièces » block, each room `{ label, equipmentId }` gains an optional **« Chauffage »** picker listing the
    catalogue's « Thermostat voyageur » devices that Sowel entrusted (`guestHeatable: true`). The room's **« Nom
    affiché »** — already there — names both its temperature and its heating: « Chambre Nord » in Sowel is shown
    « Chambre Marron » to guests.
13. Validation, refused on save with the field in error: the same heating on two rooms; a heating whose catalogue entry
    is not `guestHeatable` (picker entry disabled, « Non confié aux voyageurs dans Sowel »). Existing rules 13-14 of
    the home automation spec stand (label 1-24 characters, 8 rooms…).
14. The preview shows the heating tiles with the latest real readings, as the guest would see them.

### 3.D The guest page

15. **Domotique** — in « Pièces », pilotable rooms come **first**, their tile enriched and tappable (Q3 a): label,
    current temperature, « Consigne 20,0° » (or « Consigne hors gel »), and a state chip: « Chauffe » (relay on),
    « À température », « Hors gel », « Fenêtre ouverte » (the recipe's window cut), « Réglé par l'hôte » (the owner's
    pill is not `auto`). Other rooms keep today's tile.
16. **Room page** (`/domotique/:roomId`) — app bar with the room's label and the back button; a dark header with
    « EN DIRECT · 18:42 », the current temperature large, « min · max · humidité » of the last 10 hours, and **the
    room's temperature over the last 10 hours drawn behind it**, the setpoint as a dashed line, « il y a 10 h » /
    « maintenant » under it (amended 2026-12-08: « consigne 20,0° » no longer sits between them — the « Consigne »
    card below shows it, and one screen never shows the same information twice); then the « Chauffage » row with its
    switch and state line — amended 2026-12-08 for the same reason: the state line says the state only, the chip's
    words (« Chauffe », « À température », « Hors gel », « Fenêtre ouverte », « Réglé par l'hôte »), never the
    setpoint; then, if on, the « Consigne » card (rules 8-9).
17. « Réglé par l'hôte » and « Fenêtre ouverte » rooms open their page with the switch and the setpoint disabled and
    the reason as the state line; the server refuses their orders too (`403 NOT_EDITABLE`). Offline: values of the last read, controls disabled, banner « Hors connexion : le
    chauffage se commande de nouveau dès le retour du réseau. »
18. A room that stops being pilotable while its page is open (departure, rule 4 refusal) goes back to the Domotique
    page: a `403` or a refusal by the house re-reads `/home` at once.
20. A setpoint still waiting for its 1 s is sent when the guest leaves the page; while it waits, the switch is
    disabled, so a setpoint and a switch order never travel together.
19. The curve: the **10 last hourly means** of the room's temperature from Sowel's own history
    (`ctx.helpers.history`, sowel-core spec 211, which aggregates by hour or day only), plus the current reading as
    the last point, drawn smoothed (decided 2026-12-05: no 15-minute points, no core change). Sent every hour for
    entrusted rooms only. Fewer than 2 points → no curve, the header stays. Each point travels with its **reading**,
    written by the server (amended 2026-12-08): the value « 18,6 » (the page adds « ° », as for `temperature`), its hour « 9 h » (EN « 9 am ») in the house's
    time (Europe/Paris), and how long ago, « il y a 5 h »; the last point is the current reading, « Maintenant · 14:42 ».
21. **The vertical axis** (2026-12-08) — at most 4 round degree marks, picked by the server as the smallest step of
    0,5 / 1 / 2 / 5 / 10 / 20 °C that gives at most 4 marks — so a wide range still gets marks — inside the drawn range, 0,15 °C clear of its edges; labelled « 18° »,
    « 17,5° », right-aligned in a 40 px gutter on the right that the curve and its fill never enter. **No grid lines**
    (decided 2026-12-08). While the heating is on, the dashed setpoint is **named**: « Consigne 20° » (EN « Setpoint
    20° ») in ocre just above it, right-aligned on the gutter's edge, haloed in the header's colour so it stays legible
    where the curve crosses it (decided 2026-12-08: a bare dashed line does not say what it is). A mark whose position
    is within 0,08 of the setpoint's (on the 0-1 scale) is dropped, so a mark and that name never collide.
22. **The finger reading** (2026-12-08) — touching the header shows the reading of the **nearest hourly point**, never
    a value between two points: a vertical guide line and a dot on the curve; the large figure becomes that point's
    value, the eyebrow its hour, the facts line how long ago. Sliding horizontally moves the reading hour by hour;
    sliding vertically still scrolls the page and closes the reading it may have opened. A reload that changes the
    points closes the reading too. A touch anywhere outside the header, Escape, or the header losing
    focus closes it, and the header returns to the live values. Keyboard: the header is focusable, ← / → move the
    reading, Escape closes; the reading is announced (`aria-live`). **The setpoint is not part of the reading**
    (decided 2026-12-08): the house keeps no setpoint for past hours, and the « Consigne » card shows the current one.

**Edge cases:**
- Pre-heat started then the stay was cancelled → `preheated` resets with the stay; nothing opens.
- Guest arrives early, before the pre-heat finished → the room is already pilotable (a pre-heat started).
- Owner sets the room's pill to Pause in Sowel → « Réglé par l'hôte », controls disabled; back to `auto` → the
  guest's last order applies again.
- A heating removed from the Sowel slot → next catalogue clears `guestHeatable`; Studio flags it; the tile goes back
  to a plain room; queued orders refused by the recipe.
- House silent > 6 h → the module disappears (home automation rule 17), as today.
- Two rooms with the same Sowel heating → refused in Studio (rule 13).
- The attic has no stays source in Sowel → its `heater-cap` never reads occupied, every guest order refused
  (« La maison ne répond pas » after expiry): a wiring error, visible in Sowel's activity log.

---

## 4. Architecture

> **Fat backend, thin frontend.** Pilotability, states, labels, the setpoint's formatting and the curve's scaling are
> computed in `server/src/plugins/guest-app/homeView.js`. The room page renders `points` (0-1), `setpointY` (0-1), the `ticks` and the `readings`
> as given — which marks, which step, every label and every hour are the server's (rules 19, 21); the 1 s debounce
> and the field's refusal text are UX only — the server refuses the same values (rule 8).

### 4.1 Server side

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| utils | `server/src/plugins/gate-access/homePayloads.js` | T | Catalogue entries accept `guestHeatable` (a « Thermostat voyageur », Sowel type `sensor`); series bucket values may be negative when the category is `temperature`; command results unchanged. |
| models | `server/src/plugins/gate-access/homeModel.js` | T | Commands carry `kind` (`light` \| `heating`) and `payloadJson`; 2 s dedupe per `(stay, equipment, payload)`; `GET /commands` returns `kind` and `payload`. |
| controllers | `server/src/plugins/gate-access/homeController.js` | T | `homeData.queueCommand({ kind, … })`. |
| database | `server/src/plugins/gate-access/index.js` | T | Migration `home_commands_kind_v1`: `kind TEXT NOT NULL DEFAULT 'light'`, `payloadJson TEXT` (existing rows stay lights). |
| plugin | `server/src/plugins/gate-access/manifest.json` | T | Version bump, changelog line, `sdk` requirement if the extension point's shape changes. |
| utils | `server/src/plugins/guest-app/homeHeating.js` | C | Pure: per room, from catalogue + readings + series + stay → `{ pilotable, on, setpoint, state, stateLabel, curve }` (rules 1-3, 15-17, 19); lodging-wide opening. 2026-12-08: the curve gains `readings`, `ticks` and `setpointLabel` (rules 19, 21). |
| utils | `server/src/plugins/guest-app/homeView.js` | T | Rooms gain `heating` (from `homeHeating`); pilotable rooms first. |
| utils | `server/src/plugins/guest-app/homeRoles.js` | T | Roles of a « Thermostat voyageur » (`guestHeatable`) (`mode`, `setpoint`, `heating`, `preheated`, `cut`, `ownerMode`); the selection adds them and the room sensor's 10-hour `temperature` series. |
| utils | `server/src/plugins/guest-app/homeBlocksValidation.js` | T | Rule 13. |
| controllers | `server/src/plugins/guest-app/controllers/homeController.js` | T | `POST /home/heating/:roomId`: pilotable check, rule 8 validation, queue, `202`. |
| middleware | `server/src/plugins/guest-app/rateLimiters.js` | T | `homeHeating`: 12 / 10 min / stay (rule 10). |
| routes | `server/src/plugins/guest-app/routes/public.js` | T | The heating route. |
| plugin | `server/src/plugins/guest-app/manifest.json` | T | Version bump, changelog line. |

No schema change in guest-app: `heatingId` lives in the rooms block's `itemsJson`.

### 4.2 Client side

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| guest `client/src/pages/` | `server/src/plugins/guest-app/apps/guest/src/pages/HomeAutomationPage.jsx` (`SmartHomeBody`) | T | Enriched room tile (a button) when `room.heating?.pilotable`. |
| guest `client/src/pages/` | `server/src/plugins/guest-app/apps/guest/src/pages/HeatingRoomPage.jsx` | C | Route `/domotique/:roomId`, `Guard module="home"`: header with curve, switch row, setpoint card. 2026-12-08: shows the reading the curve reports (rule 22), the axis row loses the setpoint (rule 16). |
| guest `client/src/components/` | `server/src/plugins/guest-app/apps/guest/src/components/CurveChart.jsx` (replaces ~~`server/src/plugins/guest-app/apps/guest/src/components/TemperatureCurve.jsx`~~, 2026-12-08) | C | Generic, drawing and touch only: `series: [{ id, points }]` (0-1, sharing x positions), `levels: [{ y, label }]` (dashed, labelled in the gutter), `ticks: [{ y, label }]`, `label`, `top` / `bottom`, `onInspect(index \| null)` (absent → not touchable). Owns the reading's state: nearest point, slide, outside touch / Escape / blur closes, ← / →. Colours from CSS variables (`--cc-line`, `--cc-fill`, `--cc-level`, `--cc-text`, `--cc-guide`), gradient id from `useId`; sized by `ResizeObserver`. |
| guest `client/src/components/` | `server/src/plugins/guest-app/apps/guest/src/components/SetpointStepper.jsx` | C | Generic: − / value / + with min, max, step, tap-to-type and the three refusals; `onChange` after 1 s idle. |
| guest `client/src/components/` | `server/src/plugins/guest-app/apps/guest/src/components/LightSwitch.jsx` → switch part reused | T | The switch extracted as `Switch` if the heating row needs it unchanged. |
| guest `client/src/hooks/` | `server/src/plugins/guest-app/apps/guest/src/hooks/useHeatingCommand.js` | C | Sends, then follows the command every second until the house answers (as `useLightSwitch`). |
| guest `server/src/plugins/guest-app/apps/guest/src/App.jsx`, `server/src/plugins/guest-app/apps/guest/src/i18n/fr.json`, `server/src/plugins/guest-app/apps/guest/src/i18n/en.json`, `server/src/plugins/guest-app/apps/guest/src/styles.css`, `server/src/plugins/guest-app/apps/guest/src/components/Icon.jsx` | | T | Route, strings (FR and EN), the tile / header / stepper styles from the maquette, `radiator` and `snowflake` icons. |
| studio `client/src/pages/` | `server/src/plugins/guest-app/apps/guest/src/pages/HomeAutomationPage.jsx` | T | The « Chauffage » picker per room, its disabled entries and inline errors. |

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| Consumed | `Guard`, `AppBar`, `Banner`, `ErrorAlert`, `Skeleton`, `LightSwitch`'s switch; Studio `HelpedTextField`, `StatusBadge` | Existing. |
| Created (generic) | `CurveChart` (was `TemperatureCurve`), `SetpointStepper` | A curve behind a figure fits the bath water temperature or any other sensor of the Domotique page; several series, themable, touchable. `EnergyCurve` and `Sparkbars` stay as they are (decided 2026-12-08). A bounded stepper fits any quantity with a step. |
| Specific | `HeatingRoomPage` | Tied to this payload. |

### 4.3 API contract

**Guest** (`/public/v1/guest`, `requireModule('home')`, `requireStayGuest`):

| Method | Endpoint | Body | Response |
|---|---|---|---|
| GET | `/home` | — | rooms items gain `heating: null \| { pilotable, on, setpoint: '20,0', setpointValue: 20, min: 17, max: 22, step: 0.5, state: 'heat'\|'reached'\|'frost'\|'window'\|'host', stateLabel, statusLine, curve: { points: [0-1…], readings: [{ value: '18,6', at: '9 h', ago: 'il y a 5 h' }…], ticks: [{ y: 0-1, label: '18°' }…], setpointY: 0-1 \| null, setpointLabel: 'Consigne 20°' \| null, min: '12,7', max: '20,1' } \| null }` — `readings` has one entry per point, the last `{ at: 'Maintenant · 14:42', ago: '' }` (2026-12-08) |
| POST | `/home/heating/:roomId` | `{ on: boolean }` or `{ setpoint: number }` | `202 { data: { id, state } }` · `422 { error, field }` (rule 8) · `403 NOT_PILOTABLE` · `429 TOO_MANY_REQUESTS` |
| GET | `/home/commands/:id` | — | unchanged |

**House** (`/public/v1/home`): catalogue entries may carry `guestHeatable: true` (Sowel type `sensor`, the device's aliases as readings);
`GET /commands` items gain `kind` and, for `heating`, `payload: { mode: 'comfort'|'frost', setpoint }` (lights keep
`value`). A heating command is queued only for a room whose heating is a catalogue entry with `guestHeatable: true`, which
only `guest-home` 0.3.0 describes; an older plugin answers such a command `invalid_command` (refusal path of rule 9).
No contract version is tracked: the plugin never calls `/ping`, so it cannot announce one (corrected 2026-12-05).

**Studio**: unchanged routes; a room item may carry `heatingId`.

### 4.4 Sowel half — the shared contract

One device per heated room, **« Thermostat voyageur »** (its equipment is a Sowel `sensor`, as the bridge's: the core has no thermostat-without-relay type; recipes recognise it by its `guestMode` data and `thermostat_status` order), published by the `guestflow`
plugin (on the model of « Séjours ») from a plugin setting that lists them, one per line `propertyId: name`
(`1: Chambre Nord`). Sowel's core has no virtual device a recipe could write to, and one recipe cannot command
another: the device is the blackboard both recipes share. The plugin stores what it is ordered and decides nothing.

| Alias | Written by | Meaning |
|---|---|---|
| `guestMode` (`comfort`\|`frost`), `guestSetpoint` and `guestStay` | `guest-home` (from a GuestFlow order, after rule 4); `guestStay` stamped by the plugin | What the guest asked, and the arrival of the stay it was asked in. **Never erased**: a wish whose `guestStay` is not the current stay's arrival is inert for `heater-cap` and must be ignored by GuestFlow too (review of 2026-12-05). |
| `preheated` (bool) | `heater-cap` | Rule 2. |
| `heating` (bool), `target` (°C), `cut` (`window`\|null), `ownerMode` | `heater-cap` | What the room is doing. |
| `propertyId` | the plugin (setting) | The property the room belongs to. |

- `heater-cap` gains one optional slot « Thermostat voyageur »; without it, behaviour unchanged. Its own spec:
  `sowel-recipe-heater-cap/specs/005-guest-thermostat/spec.md`; `guest-home`'s and the plugin's:
  `sowel-plugin-guestflow/specs/003-guest-heating/spec.md` (where the guest-home recipe's specs live). With it: during an
  occupied stay in which it pre-heated, an untouched room holds `comfortTemp` day and night (rule 7); the guest's mode
  and setpoint replace the plan (rule 6); its own clamps (rule 4).
- `guest-home` gains the slot « Chauffages confiés aux voyageurs » (the action boundary, like the lights'), describes
  those devices with `guestHeatable: true`, executes heating orders after rule 4, and sends the 10-hour
  `temperature` series of the rooms whose heating is entrusted (rule 19). Which room sensor goes with which
  heating is GuestFlow's Studio pairing (rule 12): the series follows the selection, as every other series.
- `sowel-plugin-guestflow` creates the devices and relays heating commands with their `kind`.

---

## 5. Data model

- `home_commands` (gate-access): `kind TEXT NOT NULL DEFAULT 'light'`, `payloadJson TEXT NULL`. Existing rows keep
  `kind = 'light'`; nothing else changes.
- `home_series`: unchanged shape; a `temperature` pair holds 10 hourly buckets.
- `guest_home_blocks.itemsJson` (rooms): optional `heatingId`. Unchanged rows have none.

**Data impact:** additive only. No guest personal data travels beyond what the lights already send.

## 6. UI / UX

The interactive summary [`docs/specs/2026-12-05-guest-app-heating-control.html`](../../docs/specs/2026-12-05-guest-app-heating-control.html) is the reference: tiles,
room page, refusals, offline, summer, Studio names. Domaine Solio identity (`apps/guest/DESIGN.md`).

- **Domotique**: enriched tile = label (chevron), temperature 28 px, `radiator` icon + « Consigne 20,0° », chip.
- **Room page**: dark header 300 px, temperature 84 px Marcellus over the curve (ocre line, 34 % area fill, dashed
  setpoint), axis labels in their own row. 2026-12-08: degree marks right-aligned in a 40 px gutter, 11,5 px Karla
  tabular at 55 % cream, no grid line; the setpoint's value in ocre at the end of its dashed line; the reading is a
  1 px cream guide (55 %) and a 6 px ocre dot ringed in sapin, fading in over 120 ms (none under
  `prefers-reduced-motion`); the header takes `touch-action: pan-y`. One motion: the page pushes in from the right (340 ms, `--ease-sheet`),
  none under `prefers-reduced-motion`. Radiator icon glows while the relay is on, like a lit bulb.
- **Responsive**: under 900 px the page is full width; from 900 px (rail layout) the tiles stay in the « Pièces »
  grid and the room page is centred, max 640 px. Targets ≥ 44 px; the stepper's buttons are 56 px.
- **Strings** impersonal and short, FR and EN; no word about how the house works.

## 7. Test plan

One file per subject.

**Server** (`server/src/plugins/*/tests/`):
- `guest-app-heating-view.unit.test.js` — rules 1-3 (lodging-wide opening, none without pre-heat, closes at
  departure), 15 and 17 states, setpoint formatting, curve scaling and the < 2 points case.
- `guest-app-heating-curve-reading.unit.test.js` (2026-12-08) — rule 19 readings (values, hours in the house's time
  across a DST change, « Maintenant · », FR and EN), rule 21 marks (each step chosen, at most 4, edges, the setpoint's
  0,08 exclusion around the setpoint, none of it while off, `setpointLabel` FR and EN), rule 16 state lines
  without the setpoint.
- `guest-app-heating-command.unit.test.js` — rule 8 refusals, `NOT_PILOTABLE`, rule 10 limit and 2 s dedupe.
- `guest-app-heating-studio.unit.test.js` — rule 13.
- `gate-access-home-heating-commands.unit.test.js` — migration on a database with light commands, `kind`/`payload`
  on `GET /commands`, no heating command for a heating that is not `guestHeatable`, negative temperature buckets accepted.

**Guest app** (`apps/guest/src/__tests__/`): `HomeAutomationPage.heating-tiles.test.jsx`,
`HeatingRoomPage.render.test.jsx`, `SetpointStepper.refusals.test.jsx`, `HeatingRoomPage.debounce.test.jsx`;
2026-12-08: `CurveChart.inspect.test.jsx` (touch → nearest point, slide, outside touch / Escape / blur close, ← / →,
no `onInspect` → inert) and `HeatingRoomPage.curve-reading.test.jsx` (the large figure, eyebrow and facts follow the
reading and come back; no setpoint in the axis row nor in the reading).
**Studio**: `HomeAutomationPage.heating.test.jsx`.

**Sowel half** (their repositories): `heater-cap` — honours guest orders only occupied + `auto`, clamps, resets at
departure, `preheated` lifecycle, 20 °C at night by default, presence ignored; `guest-home` — every rule 4 refusal;
plugin — device creation and heating commands relayed with their `kind`.

**Manual**: on the phone (390 px) and at 1280 px — winter stay in the dev data with a reading `preheated: true`: tiles,
room page, setpoint 20,5 sent, 25 refused, switch off → « Hors gel »; summer (no pre-heat): today's page.
2026-12-08, on a real phone: touch, slide across the 11 points, vertical scroll still works from the header, touch
the switch row closes the reading; at 1280 px, click and keyboard.

## 8. Out of scope

Time programs; rooms other than the entrusted ones; heat pumps and setpoint thermostats (`presence-thermostat`);
any value outside 17-22 °C; a guest raising a room above the owner's `maxTemp`; push notifications. From the
2026-12-08 amendment: another period than 10 hours or a zoom; a setpoint history; values between two hours; haptics
(Safari on iPhone has none); moving `EnergyCurve` / `Sparkbars` onto `CurveChart`.

## 9. Open questions

None.
