# Guest app — electric vehicle charging billed to the stay, followed live by the guest

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/guest-ev-charging` |
| **Created** | 2026-12-26 |
| **Author** | Adrien |
| **Related PR** | — |

---

## 1. Context

The garage holds one EV socket. Sowel reads it as an `ev_charger` equipment (sowel-core spec 182): its cumulative
`energy` index, its live `power`, and the `vehicle` state (`disconnected` / `connected` / `charging`). The owner's own
cars charge on it; guests ask to charge too, and today nothing bills them.

GuestFlow already receives selected Sowel readings, pushed by the house at most once a minute
(`specs/guest-app/guest-app-home-automation.md` rules 1-6, 24-27), and already puts what a guest buys during the stay on
« Ma note », payable by card in the app or at the departure SAS (`specs/sas/arrival-sas-rework.md` sections G, N, P).

Decisions taken with the owner on 2026-12-26:

- the socket is shared, so **the operator says who the socket bills**: a guest in residence, chosen by name and
  lodging, or the owner's own car. It stays so until the operator switches back; nothing stops it automatically
  (a car may charge for more than 24 hours);
- **each charge that starts while a guest is billed is pushed to the staff phones**, so the operator can take that
  charge back for his own car or hand it to another guest in residence;
- the charge lands on **« Ma note »**, no new way to collect;
- **one price per kWh** for the estate, set in the guest app Studio.

## 2. Goal

The operator bills a guest's EV charging with one switch, and the guest follows in « Mon séjour », as it happens, the
kWh charged and what they cost.

## 3. Functional rules

### 3.A Setting it up

1. **The socket leaves the house like any shared sensor.** The Sowel recipe `guest-home` offers `ev_charger`
   equipments in « Capteurs partagés » and describes their `energy`, `power` and `vehicle` readings; GuestFlow's
   catalogue accepts the type `ev_charger`. No new channel, no new credential, no command: GuestFlow never switches
   the socket.
2. **Studio › Établissement › « Recharge VE »** holds two fields: the socket (one `ev_charger` of the catalogue, or
   none) and the price per kWh, VAT included (0,01 € to 2,00 €, two decimals). Both empty = the feature is off
   everywhere. While a socket is chosen, its three readings are part of the selection GuestFlow answers to the house
   (home-automation rule 4), whatever the lodgings show.
3. **Per lodging**, the Studio module list gains « Recharge VE », off by default: only the guests of a lodging that has
   it see anything about charging. Baths (« Mon bain ») never do.

### 3.B Who the socket bills — one page, « Recharge VE »

4. **One page « Recharge VE »** in GuestFlow's navigation (admin and « Accueil » roles). It shows the socket's state,
   the price, **who is billed now** — « Votre véhicule » (nobody) or a guest — and the list to choose from:
   « Votre véhicule », then one row per **stay in residence** (arrival validated — arrival SAS done or arrival time
   passed — and departure SAS not committed, in a lodging that has the module): the guest's **first name and name**
   and the **lodging's name** (« Jean Martin · Le Gîte »). With a single stay in residence there is nothing to
   choose: one button « Facturer à Jean Martin · Le Gîte ». No stay in residence → the page says so.
5. **Billing a guest** records a **charge** for the stay: the instant, the socket's `energy` index at that instant and
   the Studio price, **frozen** for this charge (a later price change never touches a charge already started).
6. **One payer at a time.** Choosing another payer closes the current charge (rule 8) and opens the next one at the
   same index: no kWh is lost or billed twice.
7. **No trustworthy index, no switch.** The house silent for more than 5 min (home-automation rule 27), or no
   `energy` reading for the socket → refused: « La maison ne répond pas : impossible de relever le compteur. »
8. **Closing a charge** (the payer changes, or rule 12) takes its end index. The energy is
   `end index − start index`, in kWh, **rounded to 0,1 kWh**; the amount is that energy × the frozen price, rounded
   to the cent. Server-side only (§6.0 of `CLAUDE.md`): the browser and the guest app never multiply.
9. **A closed charge becomes one line of the stay**, written by the core through the mid-stay sale path (the one a
   shop order « Ajouter à ma note » uses): a custom line « Recharge véhicule électrique · 23,4 kWh × 0,35 € », its
   amount, VAT 20 %, source `guest-ev-charge`, in the end-of-stay complement. History entry on the fiche:
   « Recharge VE · 23,4 kWh · 8,19 € ». From there it is an ordinary line: « Ma note », « Régler ma note », departure
   SAS, offering it (geste commercial), accounting export, invoice.
10. **Under 0,1 kWh nothing is billed**: the charge is closed, no line, no history entry.
11. **Closing while the house is silent** is possible only towards « Votre véhicule »: it uses the last index received
    and says so on the page and in the history (« index relevé à 20 h 50 »). An end index below the start index
    (meter replaced or reset) bills nothing and flags the charge « Compteur incohérent »: the operator enters the
    line by hand.
12. **The departure closes it.** A departure SAS opened while the stay is the payer shows first a step
    « Recharge VE en cours · 23,4 kWh · 8,19 € » with « Arrêter et facturer » (the payer becomes « Votre véhicule »);
    the SAS cannot be committed while the stay is the payer (409 `EV_CHARGE_ACTIVE`). The recap then carries the
    line like any stay sale.
13. **Nothing stops a charge automatically** (owner, 2026-12-26): no timer, no end of stay. A guest stays the payer
    until the operator switches or the departure SAS closes it. A reservation deleted while it is the payer frees
    the socket (« Votre véhicule »), nothing billed.

### 3.B bis A charge starts — the staff is told and can take it back

13a. **A plug-in session** starts when the socket's `vehicle` reading leaves `disconnected`, and ends when it returns
     to it. Pauses inside it (solar surplus, a full battery) are the same session. GuestFlow notes the `energy`
     index at the session's start; it keeps nothing else of it.
13b. **Push at the first `charging` of a session while a guest is the payer**: « Recharge VE démarrée · facturée à Jean
     Martin · Le Gîte », on a new staff channel « Recharge VE » (per-device and per-user preferences as the other
     channels), opening the page. One push per session. No push while « Votre véhicule » is the payer.
13c. **The page then offers, for the session in progress, « Ce n'est pas Jean Martin »**: the same list as rule 4
     without the current payer. Choosing moves **the session**, not just what follows: the guest's charge is closed
     at the session's start index (what he charged before stays his), and the new payer's charge — or nothing, for
     « Votre véhicule » — starts at that same index. The new payer stays the payer afterwards (rule 13).
13d. A session that started before the guest became the payer cannot be moved further back than the switch: the
     switch is the boundary.

### 3.C What the guest sees

14. **Home tile « Recharge »** (module on, feature set up). Tapping opens the page of rule 15. While a charge is
    active the home also shows one card under the stay card: « Recharge en cours · 12,3 kWh · 4,31 € ».
15. **The page.**
    - No charge active: the price (« 0,35 € le kWh ») and « Pour recharger votre véhicule, demandez-nous d'activer la
      prise. » No button: the guest switches nothing.
    - Charge active: the energy so far (0,1 kWh), the amount so far, the price, « depuis 18 h 42 », and the socket's
      state in words — « En charge · 7,2 kW », « Branché, en attente », « Débranché ». Energy and amount are the
      server's answer, computed as in rule 8 from the latest index received.
    - Under it, the stay's finished charges (date, kWh, amount), each already on « Ma note ».
    - **Now or at the end of the stay, like a shop purchase** (owner, 2026-12-26). A finished charge is on the note
      at once — nothing to do to pay it at the departure. While the note owes something, the page also carries the
      note's own button « Régler maintenant · X € » (`specs/sas/arrival-sas-rework.md` rules 30-37): same Qonto link,
      same amount X as « Ma note » (the charge and whatever else the note owes), hidden when online payment is off.
      Once paid, the charge reads « Réglé par carte ».
16. **As live as the house.** The page asks the server every 30 s while visible; the house sends a changed reading at
    most once a minute, so a figure is at most about a minute old. The page shows « Relevé à 19 h 07 ». House silent
    for more than 5 min → figures muted with « Dernier relevé à 20 h 50 » (rule 27's wording family).
17. **French and English**, as the rest of the app. No push to the guest (the app sends none).
18. **Demo stay**: the tile shows the idle page with the price; no simulated charge.

### Edge cases

- Price changed in the Studio during a charge → the running charge keeps its price; the next one takes the new price.
- Socket changed or removed in the Studio during a charge → refused: « Arrêtez d'abord la recharge en cours. »
- Module switched off for the lodging during a charge → the guest's tile leaves; the charge and its billing go on.
- The guest unplugs and plugs again while he is the payer → same charge, one line (the payer decides, not the
  plug); each new session pushes the staff again (rule 13b).
- The owner plugs his car while a guest is the payer → the push of rule 13b, and rule 13c takes the session back.
- A socket that reports no `vehicle` state → no session, no push, no rule 13c; the rest works.
- `energy` reported in Wh → converted from the reading's unit.

## 4. Architecture

### 4.1 Server side

**Plugin `guest-app`** (owner of the feature):

- `server/src/plugins/guest-app/migrations.js` — tables `guest_ev_charges`, `guest_ev_session` (migration `guest_ev_charging_v1`).
- `server/src/plugins/guest-app/evCharging.js` *(new)* — the rules: settings read, the stays in residence, the payer switch,
  stop, energy and amount (pure functions `energyKwh` and `amountCents`), the guest view, the operator view and the home card.
  Reads the socket through `ctx.core.homeData()` only. The server returns the labels ready to render (kWh, euros, times, state sentence).
- `server/src/plugins/guest-app/models/evChargesModel.js` *(new)* — SQL on the two tables and the lookup of a charge's line.
- `server/src/plugins/guest-app/controllers/evChargingController.js` *(new)* — the guest route and the operator routes, thin.
- `server/src/plugins/guest-app/evSessions.js` *(new)* — rules 13a-13d: the session start noted from the `vehicle` reading, the push.
- `server/src/plugins/guest-app/studio/establishmentSubject.js` — screen « Recharge VE » (socket, price), the refusal of rule « socket changed during a charge ».
- `server/src/plugins/guest-app/settings.js` — declares `evChargerId`, `evPricePerKwh` with their validation.
- `server/src/plugins/guest-app/modules.js` — module `evCharging` (spec text said `ev-charging`) per lodging, tile and home card; `server/src/studio/lodgingSubject.js` lists it.
- `server/src/plugins/guest-app/controllers/sessionController.js` — `/me.evCharge` (the home card).
- `server/src/plugins/guest-app/models/staysModel.js` — `inResidence`, the stays that can pay.
- `server/src/plugins/guest-app/index.js` — routes, the push channel `ev-charging` (`ctx.pushChannel`), the `ev-session` job (30 s), the
  departure guard of rule 12, the SAS data, the release of a deleted or cancelled payer, the home selection contribution of rule 2.

**Plugin `gate-access`** (Sowel connector): `server/src/plugins/gate-access/homePayloads.js` — `ev_charger` joins `CATALOG_TYPES`.
Nothing else: the guest app merges the socket's pairs into its own home selection, and reads the stored readings with a 30 s job instead of a `home.reading` event
(departure from the first draft: no event, no `homeController` change).

**Plugin `sas`**: `server/src/plugins/sas/controller.js` — `commitDeparture` asks `sasCommitHooks.departureRefusal`.

**Core:**

- `server/src/domains/reservations/utils/sasCommitHooks.js` — the hook contract gains an optional `validateDeparture(reservation)` and `departureRefusal`
  (the existing hook was arrival-only). SDK addition: `versions.d/sdk--added--guest-ev-charging.md`, `departureRefusal` recorded in `server/src/plugins/sdk/coreModules.json` and `server/src/plugins/sdk/coreModuleHistory.json`.
- The `custom` line kind already exists in `server/src/domains/reservations/utils/extraSale.js`: no change to `server/src/domains/reservations/utils/stayOrderLines.js`. The line is sold with
  source `shop` and `fulfilmentRef` `ev-charge:<id>` (the sale's sources are a closed list), found again through `read_reservation_custom_options`.
  Its VAT is not stored per line (the engine derives it): see Open questions.

**Sowel (its own repositories, its own PRs):** `sowel-recipe-guest-home` — `ev_charger` in `SENSOR_TYPES`, aliases
`energy`, `power`, `vehicle` described and sent under the existing sending policy. Nothing in `sowel-core`.

### 4.2 Client side

- Guest app `server/src/plugins/guest-app/apps/guest/src/pages/EvChargingPage.jsx` *(new)* — rule 15, polling of rule 16 through `useVisiblePolling`
  (`server/src/plugins/guest-app/apps/guest/src/hooks/useHome.js`); home tile through `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx`,
  home card from `/me.evCharge`; `server/src/plugins/guest-app/apps/guest/src/components/NotePayButton.jsx` *(new)* — the note's card link, shared with `server/src/plugins/guest-app/apps/guest/src/pages/NotePage.jsx`.
- Studio `server/src/plugins/guest-app/apps/studio` — nothing hand-written: the screen is declared by the subject (generic Studio); the module icon in `server/src/plugins/guest-app/apps/studio/src/components/StudioIcon.jsx`.
- Admin `client/src/plugins/guest-app/EvChargingPage.jsx` *(new)* — rules 4 and 13c, on `PageActionBar`; registered in
  `client/src/plugins/guest-app/index.js` under `routes` (`/recharge-ve`, roles admin and reception) and `nav.items`;
  calls in `client/src/plugins/guest-app/guestAppApi.js`.
- Admin `client/src/plugins/guest-app/SasEvChargeStep.jsx` *(new)* — rule 12, a departure SAS step (slot `sas.departure.steps`, `after: 'intro'`), like
  `client/src/plugins/guest-app/SasStayAppStep.jsx`.

### 4.3 API contract

| Method | Path | Purpose |
|---|---|---|
| GET | `/public/v1/guest/ev-charging` | Guest view: `{ pricePerKwh, active: { since, energyKwh, amount, state, powerKw, readAt, stale } \| null, past: [{ endedAt, energyKwh, amount }] }` |
| GET | `/api/guest-app/ev-charging` | Operator view: socket state, price, current payer and its charge so far, `candidates: [{ reservationId, guestName, lodgingName }]`, `session: { since, movable }` or null, refusal reason |
| PUT | `/api/guest-app/ev-charging/payer` | Body `{ reservationId \| null, fromSession?: true }`. Rules 5-11 and 13c. Returns the line written for the charge it closed, or `billed: false`. 409 `EV_HOUSE_SILENT`, 409 `EV_STAY_NOT_IN_RESIDENCE` |

## 5. Data model

`guest_ev_charges` (plugin table): `id`, `reservationId`, `chargerId`, `priceCentsPerKwh`, `startedAt`, `startIndex`,
`indexUnit`, `startedBy`, `endedAt` (NULL = the current payer), `endIndex`, `endIndexReadAt`, `endedBy` (`user` id,
`sas`), `energyDeciKwh`, `amountCents`, `lineId` and `lineLabel` (the custom line written and its label, the one « Ma note » lists while it is due; NULL when nothing billed), `flag`
(`null` | `stale-index` | `meter-reset`). A partial unique index on `endedAt IS NULL` enforces rule 6.

`guest_ev_session` (plugin table, one row): `chargerId`, `startedAt`, `startIndex`, `pushedAt` — the plug-in session
in progress (rule 13a), deleted when the vehicle is disconnected.

No change to the core schema: the line is a `reservation_custom_options` row with the existing columns
(`description`, `amount`, `source`, `fulfilmentRef`). No migration of existing data.

## 6. UI / UX

Read `DESIGN.md` first. Interactive summary: `docs/specs/guest-app-ev-charging.html`.

- **Guest page**: one large figure (the amount), the energy beside it, tabular numerals; the state as a sentence with
  its icon, never colour alone. Same layout on phone and desktop (the guest app is phone-first, one column).
- **Operator page**: phone-first, one column at every width (max-width 900). The current payer on top with its kWh
  and amount; the choices as full-width rows ≥ 44 px, « Jean Martin · Le Gîte » on one line, wrapping on a long name;
  the session's « Ce n'est pas Jean Martin » block only while a session is in progress; the refusal of rule 7
  replaces the choices with its sentence.
- **Departure SAS step**: the amount and the single button; nothing else to answer.

## 7. Test plan

### Server unit tests (one file per subject)

- `server/src/plugins/guest-app/tests/guest-ev-charging-amount.unit.test.js` (5 tests) — energy from indexes (kWh, Wh, rounding
  at 0,1, under 0,1, index going backwards), amount at the frozen price.
- `server/src/plugins/guest-app/tests/guest-ev-charging-switch.unit.test.js` (12 tests) — candidates (in residence only, name and lodging), switching
  payer (same index on both sides, silent house), closing (line written once, nothing under 0,1 kWh, stale index
  flagged), price change during a charge.
- `server/src/plugins/guest-app/tests/guest-ev-charging-session.unit.test.js` (11 tests) — session start and end from `vehicle`,
  one push per session and none for the owner's car, moving a session to the owner or to another guest, the switch
  as boundary.
- `server/src/plugins/guest-app/tests/guest-ev-charging-view.unit.test.js` (11 tests) — guest view idle / active / stale / past,
  module off, demo stay.
- `server/src/plugins/guest-app/tests/guest-ev-charging-lifecycle.unit.test.js` (5 tests) — departure SAS refused while the stay is the payer,
  nothing closes on its own, a deleted reservation frees the socket.
- `server/src/tests/stay-order-custom-line.unit.test.js` — the `custom` line sold with `fulfilmentRef` lands in the end-of-stay complement and is counted by « Ma note » (4 tests).
- `server/src/plugins/gate-access/tests/sowel-home-ev-charger.unit.test.js` (3 tests) — catalogue accepts `ev_charger`, the
  selection carries the socket's pairs.

### Client tests

- Guest app: `server/src/plugins/guest-app/apps/guest/src/__tests__/EvChargingPage.states.test.jsx` (idle, active, due and paid past charges, home card — 5 tests).
- Admin: `client/src/plugins/guest-app/__tests__/EvChargingPage.payer.test.jsx` (single stay, several stays, session take-back, refusal — 6 tests) and `SasEvChargeStep.stop.test.jsx` (2 tests).

### E2E

- Not written (2026-12-26): it needs a seeded stay in residence and the signed Sowel home route; the chain is covered by `guest-ev-charging-lifecycle.unit.test.js`
  (sale, « Ma note », departure refusal) and the client tests. To add before the first real charge if the owner wants it.

### Manual UI verification

- Guest page and operator page at 390 px, 900 px and 1280 px.
- On the real house: a real charge, compared with Sowel's own session figure for the same plug-in.

## 8. Out of scope

- The guest starting or stopping a charge, or asking for it from the app.
- Switching the socket's power from GuestFlow.
- Peak / off-peak or solar-aware prices, a fixed fee per charge, a price per lodging.
- Several sockets, or two guests charging at once.
- Any automatic stop or reminder that a guest has been the payer for long.
- A card payment for the charge alone: « Régler maintenant » pays the note, the charge with the rest of it.
- Sowel's own EV sessions (spec 191): a guest's charge still shows there as a session « to attribute ».

## 9. Open questions

- Accounting account and VAT class of the line: 20 % assumed, account of the shop's goods unless the owner names
  another.
- Billing by the kWh on a meter that is not MID-certified: to be checked by the owner with his accountant; a flat
  fee per charge would be the fallback and is out of scope here.

### Resolved

- 2026-12-26 — who decides the payer: the operator, on one page, among the stays in residence (name, first name,
  lodging); a single stay needs no choice.
- 2026-12-26 — a charge starting while a guest is billed pushes the staff, who can move it to the owner's car or to
  another guest.
- 2026-12-26 — no automatic stop.
- 2026-12-26 — payment: on « Ma note », paid at once by card or at the departure, like a shop purchase.
- 2026-12-26 — the tile shows before any charge, with the price and « demandez-nous »; the departure SAS step
  « Arrêter et facturer » is mandatory; energy billed to 0,1 kWh; admin and « Accueil » roles.
