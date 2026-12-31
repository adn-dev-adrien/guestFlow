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
   equipments in « Capteurs partagés » and describes their `energy`, `energy_forward`, `power` and `vehicle` readings; GuestFlow's
   catalogue accepts the type `ev_charger`. No new channel, no new credential, no command: GuestFlow never switches
   the socket.
2. **Studio › Établissement › « Recharge VE »** holds two fields: the socket (one `ev_charger` of the catalogue, or
   none) and the price per kWh, VAT included (0,01 € to 2,00 €, two decimals). Both empty = the feature is off
   everywhere. While a socket is chosen, its readings are part of the selection GuestFlow answers to the house
   (home-automation rule 4), whatever the lodgings show.
3. **Per lodging**, the Studio module list gains « Recharge », off by default: only the guests of a lodging that has
   it see anything about charging. Baths (« Mon bain ») never do.

### 3.B Who the socket bills — a line of the home, one dialog

4. **No page and no menu entry** (amended 2026-12-28, summary `docs/specs/2026-12-28-ev-charging-on-home.html`). Who pays for the socket is one gesture, made from:
   - **the home** (« Tableau de bord », admin and « Accueil » roles), a line « Prise VE » under the day strip, whatever the day lists do: the payer
     (« Votre véhicule » or « Jean Martin · Le Gîte »), the charge's kWh and amount, the socket's state, and one text action — « Facturer un séjour », or
     « Changer » while a guest pays. Shown when a stay in residence can pay or a guest is the payer; otherwise, or with no socket chosen, nothing is drawn.
     A first read that fails says so with « Réessayer »; a later one that fails keeps the line. Read again every 30 s while the page is visible;
   - **the fiche** of a stay in residence, or of the payer: an icon of its page bar (« Prise VE »). Other fiches do not show it.

   Both open **one dialog « Prise VE »**: the socket's state and price, « Qui paie la recharge ? » as one radio list — « Votre véhicule », then one row per
   **stay in residence** (arrival validated — arrival SAS done or arrival time passed —, **not over** — its end date is today or later — and departure SAS not
   committed, in a lodging that has the module): the guest's **first name and name** and the **lodging's name**. A stay that is **already the payer stays the
   payer** whatever its dates (nothing stops automatically, rule 13) and is still listed. The current payer is selected; from a fiche, that fiche's stay is
   (unless it may not be chosen). The submit names its effect: « Facturer à Jean Martin », « Arrêter la facturation »; it is disabled while nothing changes.
   What the operator picked survives the 30 s refresh; a picked stay that leaves the list cannot be submitted. While the fiche has unsaved edits the dialog
   says « Enregistrer d'abord les modifications. » and holds the submit; after a change the fiche reads itself again.
5. **Billing a guest** records a **charge** for the stay: the instant, the socket's `energy` index at that instant and
   the Studio price, **frozen** for this charge (a later price change never touches a charge already started).
   **The index is the meter's cumulative counter** (amended 2026-12-27, read on the real house): `energy_forward` when the socket
   reports one — its `energy` is then a per-period figure, 0 Wh at rest on the garage charger, and would bill nothing — else `energy`.
6. **One payer at a time.** Choosing another payer closes the current charge (rule 8) and opens the next one at the
   same index: no kWh is lost or billed twice.
6a. **A change is about the payer on screen.** The dialog and the SAS step send that payer (`expectedPayerId`, null for « Votre véhicule »); when another
   device moved it since, nothing is done: 409 `EV_PAYER_CHANGED`, « Le payeur a changé entre-temps : choisir à nouveau. », and the view is read again. A change
   already made (the target pays) is not refused.
7. **No trustworthy index, no switch to a guest.** The house silent for more than 5 min (home-automation rule 27), or no
   `energy` reading for the socket → refused: « La maison ne répond pas : impossible de relever le compteur. » The dialog then keeps only
   « Votre véhicule » and the current payer, under that sentence.
8. **Closing a charge** (the payer changes, or rule 12) takes its end index. The energy is
   `end index − start index`, in kWh, **rounded to 0,1 kWh**; the amount is that energy × the frozen price, rounded
   to the cent. Server-side only (§6.0 of `CLAUDE.md`): the browser and the guest app never multiply.
9. **A closed charge becomes one line of the stay**, written by the core through the mid-stay sale path (the one a
   shop order « Ajouter à ma note » uses): a custom line « Recharge véhicule électrique · 23,4 kWh × 0,35 € », its
   amount, source `shop` and `fulfilmentRef` `ev-charge:<charge id>` (the key the charge finds its line by: the newest row bearing it), in the end-of-stay complement. Its VAT is
   derived by the pricing engine like any custom line of the stay (the stay's options rate): a custom line cannot carry its own rate (Open questions). History entry on the fiche:
   « Recharge VE · 23,4 kWh · 8,19 € ». From there it is an ordinary line: « Ma note », « Régler ma note », departure
   SAS, offering it (geste commercial), accounting export, invoice.
10. **Under 0,1 kWh nothing is billed**: the charge is closed, no line, no history entry.
11. **Switching to « Votre véhicule » always succeeds — a charge never stays stuck.** While the house is silent it uses the last index received
    and says so in the dialog and in the history (« Index relevé à 20 h 50 », flag `stale-index`). An end index below the start index
    (meter replaced or reset) bills nothing and flags the charge `meter-reset`: « Compteur incohérent : ligne à saisir à la main ». With no usable
    index at all (socket gone from the catalogue, no reading) the charge is closed with flag `no-index`, no line: « Aucun relevé du compteur :
    recharge non facturée, ligne à saisir à la main ». When the core sale refuses the line, the charge is closed anyway with flag `sale-refused`,
    keeping its `energyDeciKwh` and `amountCents`: « La note du séjour a refusé la ligne (23,4 kWh · 8,19 €) : ligne à saisir à la main ».
    The `PUT` answers these sentences in `notes` and a one-line `summary` (« Facturé · 23,4 kWh · 8,19 € », « Rien consommé », « Recharge arrêtée »).
    `message` is the sentence the dialog shows: the `summary` towards « Votre véhicule »; towards a guest, who pays now, then what the previous payer was
    left with (« La recharge est facturée à Anna Roche · Jean Martin : facturé 12,3 kWh · 4,31 € »), nothing about them when the whole session moved.
    The dialog cannot be closed while the change is under way. A close with a `flag` stays in the dialog as a warning with those sentences and only « Fermer »; a clean one closes it with a success toast. A refusal
    of the `PUT` shows in the dialog. The SAS step shows them after the close.
11a. **The close is one unit.** Closing the charge, selling its line, recording the line and opening the next charge run in one transaction
    (nested as a savepoint in the sale's own): a crash never leaves a sold line with an open charge.
12. **The departure closes it.** A departure SAS opened while the stay is the payer shows first a step « Prise VE »
    (« Charge en cours · 23,4 kWh · 8,19 € ») with « Arrêter et facturer » (the payer becomes « Votre véhicule »);
    the SAS cannot be committed while the stay is the payer (409 `EV_CHARGE_ACTIVE`). Once stopped, the step stays in the wizard for the rest of
    the dialog session in a done state (« Facturé · 23,4 kWh · 8,19 € », « Rien consommé », and the server's notes) so « Suivant » goes on to the
    normal next page; the recap then carries the line like any stay sale.
13. **Nothing stops a charge automatically** (owner, 2026-12-26): no timer, no end of stay. A guest stays the payer
    until the operator switches or the departure SAS closes it. A reservation cancelled or deleted while it is the
    payer frees the socket (« Votre véhicule »), nothing billed; a cancelled one keeps its fiche, which gets a history entry
    « Recharge VE · Recharge arrêtée à l'annulation · 12,3 kWh non facturés » (a deleted one has no fiche to write on).

### 3.B bis A charge starts — the staff is told and can take it back

13a. **A plug-in session** starts when the socket's `vehicle` reading leaves `disconnected`, and ends when it returns
     to it. Pauses inside it (solar surplus, a full battery) are the same session. GuestFlow notes the `energy`
     index at the session's start; it keeps nothing else of it.
     **A socket that only meters** (no `vehicle` reading — the garage charger, amended 2026-12-27) has its session read from its
     `power`, as Sowel's own metered charger (sowel-core spec 193): it starts at the first reading of 500 W or more and ends after
     30 minutes in a row under 500 W; a shorter pause is the same session. Its start index is the one held when the 500 W are
     first seen, so up to a minute or so of that charge stays with the payer of before. Its state reads « En charge · 7,2 kW »
     or « Pas de charge en cours ».
13b. **Push at the first `charging` of a session while a guest is the payer**: « Recharge VE démarrée · facturée à Jean
     Martin · Le Gîte », on a new staff channel « Recharge VE » (per-device and per-user preferences as the other
     channels). It opens the home with the dialog open (`/?prise-ve=1`; the parameter is removed when the dialog closes, and ignored when the
     home has nothing to show). One push per session. No push while « Votre véhicule » is the payer. When the operator himself makes a guest the
     payer while the car is already plugged (`connected` or `charging`), that session is marked pushed at once — the session row is created first
     when the detector has not seen the plug-in yet — so no « Recharge VE démarrée » goes out for the plug-in he just answered.
13c. **« À partir de quand ? »** is asked in the dialog only when the payer changes while the session in progress can be taken back (`session.movable`):
     « Depuis le branchement, 18 h 42 » (`fromSession: true`) or « À partir de maintenant » (`false`, what the current payer charged until now stays his).
     **Neither is preselected** — it decides what the guest pays — and the submit waits for the answer. « Depuis le branchement » moves **the session**: the
     current charge is closed at the session's start index (what that guest charged before stays his), and the new payer's charge — or nothing, for
     « Votre véhicule » — starts at that same index. The new payer stays the payer afterwards (rule 13).
13d. A session that started before the guest became the payer cannot be moved further back than the switch: the
     switch is the boundary, and the choice says so: « Depuis le début de la facturation de Jean Martin, 20 h 00 » instead of « Depuis le branchement, … ».
13e. **An answer is never turned into another one.** When the session ends, another starts or the payer changes while the question of 13c is on screen, the
     dialog goes back to the current payer, says why (« La recharge est terminée, elle ne peut plus être reprise : choisir à nouveau. ») and waits for a new choice.

### 3.C What the guest sees

14. **Home tile « Recharge »** (module on, feature set up). Tapping opens the page of rule 15. While a charge is
    active the home also shows one card under the stay card: « Recharge en cours · 12,3 kWh · 4,31 € ».
15. **The page.**
    - No charge active: the price (« 0,35 € le kWh ») and « Demander une recharge » when the team is on site
      (`specs/guest-app/guest-app-ev-charge-request.md` rules 1-6). The guest asks, and switches nothing.
    - Charge active: the energy so far (0,1 kWh), the amount so far, the price, « depuis 18 h 42 », and the socket's
      state in words — « En charge · 7,2 kW », « Branché, en attente », « Débranché ». Energy and amount are the
      server's answer, computed as in rule 8 from the latest index received.
    - Under it, the stay's finished charges (date, kWh, amount), each already on « Ma note ». Each charge reads the state of **its own line**
      (found by its `lineId`, never deduced from labels): « À régler », « Réglé », « Offert » (a geste commercial); a line deleted from the fiche
      disappears. A stay with no arrival SAS (admitted by its arrival time) shows its finished charge as « À régler ».
    - **Now or at the end of the stay, like a shop purchase** (owner, 2026-12-26). A finished charge is on the note
      at once — nothing to do to pay it at the departure. While one of the stay's charges is unpaid (« À régler ») and the note owes something to
      pay, the page also carries the note's own button « Régler maintenant · X € » (`specs/sas/arrival-sas-rework.md` rules 30-37): same Qonto link,
      same amount X as « Ma note » (the charge and whatever else the note owes), hidden when online payment is off or « Ma note » offers no payment
      (arrival SAS not done).
16. **As live as the house.** The page asks the server every 30 s while visible; the house sends a changed reading at
    most once a minute, so a figure is at most about a minute old. The page shows « Relevé à 19 h 07 ». House silent
    for more than 5 min → figures muted with « Dernier relevé à 20 h 50 » (rule 27's wording family).
17. **French and English**, as the rest of the app. No push to the guest (the app sends none).
18. **Demo stay**: the tile shows the idle page with the price; no simulated charge.

### Edge cases

- Price changed in the Studio during a charge → the running charge keeps its price; the next one takes the new price.
- Socket changed or cleared, or price cleared, in the Studio or in the plugin settings during a charge → refused: « Arrêtez d'abord la recharge en cours. »
  (a new price is allowed: the running charge keeps its own).
- Module switched off for the lodging during a charge → the guest's tile leaves; the charge and its billing go on.
- The guest unplugs and plugs again while he is the payer → same charge, one line (the payer decides, not the
  plug); each new session pushes the staff again (rule 13b).
- The owner plugs his car while a guest is the payer → the push of rule 13b, and rule 13c takes the session back.
- A socket that reports neither `vehicle` nor `power` → no session, no push, no rule 13c; the rest works.
- `energy` reported in Wh → converted from the reading's unit.

## 4. Architecture

### 4.1 Server side

**Plugin `guest-app`** (owner of the feature):

- `server/src/plugins/guest-app/migrations.js` — tables `guest_ev_charges`, `guest_ev_session` (migration `guest_ev_charging_v1`).
- `server/src/plugins/guest-app/evCharging.js` *(new)* — the rules: settings read, the stays in residence, the payer switch (one transaction, rule 11a),
  stop, energy and amount (pure functions `energyKwh` and `amountCents`), the settings lock (`lockedSettingRefusal`), the guest view (states from `lineStates`),
  the operator view and the home card.
  Reads the socket through `ctx.core.homeData()` only. The server returns the labels ready to render (kWh, euros, times, state sentence).
- `server/src/plugins/guest-app/models/evChargesModel.js` *(new)* — SQL on the two tables, `atomic` (the transaction) and the lookup of a charge's line (newest row).
- `server/src/plugins/guest-app/controllers/evChargingController.js` *(new)* — the guest route and the operator routes, thin.
- `server/src/plugins/guest-app/evSessions.js` *(new)* — rules 13a-13d: the session start noted from the `vehicle` reading, the push.
- `server/src/plugins/guest-app/studio/establishmentSubject.js` — screen « Recharge VE » (socket, price), the refusal of rule « socket changed during a charge ».
- `server/src/plugins/guest-app/settings.js` — declares `evChargerId`, `evPricePerKwh` with their validation; `declaredWith(guard)` adds the lock of a running charge to the plugin settings PUT.
- `server/src/plugins/guest-app/modules.js` — module `evCharging` (spec text said `ev-charging`) per lodging, tile and home card; `server/src/studio/lodgingSubject.js` lists it.
- `server/src/plugins/guest-app/controllers/sessionController.js` — `/me.evCharge` (the home card).
- `server/src/plugins/guest-app/models/staysModel.js` — `inResidence(today)`, the stays begun and not over that can pay.
- `server/src/plugins/guest-app/index.js` — routes, the push channel `ev-charging` (`ctx.pushChannel`), the `ev-session` job (30 s), the
  departure guard of rule 12, the SAS data, the release of a deleted or cancelled payer, the home selection contribution of rule 2, `coreLineStates` (the state of a stay's custom lines from the core's sale detail `saleDetailOf`, through the SDK), the history entry of a cancelled stay.

**Plugin `gate-access`** (Sowel connector): `server/src/plugins/gate-access/homePayloads.js` — `ev_charger` joins `CATALOG_TYPES`.
Nothing else: the guest app merges the socket's pairs into its own home selection, and reads the stored readings with a 30 s job instead of a `home.reading` event
(departure from the first draft: no event, no `homeController` change).

**Plugin `sas`**: `server/src/plugins/sas/controller.js` — `commitDeparture` asks `sasCommitHooks.departureRefusal`.

**Core:**

- `server/src/domains/reservations/utils/sasCommitHooks.js` — the hook contract gains an optional `validateDeparture(reservation)` and `departureRefusal`
  (the existing hook was arrival-only). SDK addition (a `versions.d/` fragment, folded at the release): `departureRefusal` recorded in `server/src/plugins/sdk/coreModules.json` and `server/src/plugins/sdk/coreModuleHistory.json`.
- The `custom` line kind already exists in `server/src/domains/reservations/utils/extraSale.js`: no change to `server/src/domains/reservations/utils/stayOrderLines.js`. The line is sold with
  source `shop` and `fulfilmentRef` `ev-charge:<id>` (the sale's sources are a closed list), found again through `read_reservation_custom_options`.
  Its VAT is not stored per line (the engine derives it from the stay's options rate): see Open questions.

**Sowel (its own repositories, its own PRs):** `sowel-recipe-guest-home` — `ev_charger` in `SENSOR_TYPES`, aliases
`energy`, `energy_forward`, `power`, `vehicle` described and sent under the existing sending policy (0.4.1 for `energy_forward`). Nothing in `sowel-core`.

### 4.2 Client side

- Guest app `server/src/plugins/guest-app/apps/guest/src/pages/EvChargingPage.jsx` *(new)* — rule 15, polling of rule 16 through `useVisiblePolling`
  (`server/src/plugins/guest-app/apps/guest/src/hooks/useHome.js`); home tile through `server/src/plugins/guest-app/apps/guest/src/pages/HomePage.jsx`,
  home card from `/me.evCharge`; `server/src/plugins/guest-app/apps/guest/src/components/NotePayButton.jsx` *(new)* — the note's card link, shared with `server/src/plugins/guest-app/apps/guest/src/pages/NotePage.jsx`.
- Studio `server/src/plugins/guest-app/apps/studio` — nothing hand-written: the screen is declared by the subject (generic Studio); the module icon in `server/src/plugins/guest-app/apps/studio/src/components/StudioIcon.jsx`.
- Admin `client/src/plugins/guest-app/EvChargingHomeLine.jsx` — rule 4, the home's line (slot `dashboard.status`, rendered by `client/src/pages/Dashboard.jsx`),
  and the push's `?prise-ve=1`; `client/src/plugins/guest-app/EvChargingDialog.jsx` — rules 4, 7, 11, 13c, on `FormDialog`, opened by the line and by the fiche
  (slot `reservation.barActions`, with a `load(reservationId)` probe; `client/src/pages/reservation/useShownBarActions.js` runs the probes,
  `client/src/pages/ReservationPage.jsx` hands the dialog `heldReason` and `onChanged`); `client/src/plugins/guest-app/useEvCharging.js` — the 30 s read,
  latest answer wins; registered in `client/src/plugins/guest-app/index.js`; calls in `client/src/plugins/guest-app/guestAppApi.js`.
- Admin `client/src/plugins/guest-app/SasEvChargeStep.jsx` *(new)* — rule 12, a departure SAS step (slot `sas.departure.steps`, `after: 'intro'`), like
  `client/src/plugins/guest-app/SasStayAppStep.jsx`; its done state lives in the step's `value`, and `client/src/plugins/sas/ReservationSasDialog.jsx`
  hands `isShown(data, value)` that value so the step stays displayed.

### 4.3 API contract

| Method | Path | Purpose |
|---|---|---|
| GET | `/public/v1/guest/ev-charging` | Guest view: `{ pricePerKwh, active: { since, energyKwh, amount, state, powerKw, readAt, stale } \| null, past: [{ endedAt, energyKwh, amount, state: 'due' \| 'paid' \| 'offered' }] }` |
| GET | `/api/guest-app/ev-charging` | Operator view: socket state, price, current payer and its charge so far, `candidates: [{ reservationId, guestName, lodgingName }]`, `session: { since, sinceLabel, fromLabel, movable }` (the take-back's real start, rule 13d) or null, refusal reason |
| PUT | `/api/guest-app/ev-charging/payer` | Body `{ reservationId \| null, fromSession?: boolean, expectedPayerId?: number \| null }`. Rules 5-11 and 13c. Returns `{ billed, line?, flag?, notes, summary, message }`: the line written for the charge it closed, or `billed: false`, the flag and the sentences of rule 11. 409 `EV_HOUSE_SILENT`, 409 `EV_STAY_NOT_IN_RESIDENCE`, 409 `EV_PAYER_CHANGED` |

## 5. Data model

`guest_ev_charges` (plugin table): `id`, `reservationId`, `chargerId`, `priceCentsPerKwh`, `startedAt`, `startIndex`,
`indexUnit`, `startedBy`, `endedAt` (NULL = the current payer), `endIndex`, `endIndexReadAt`, `endedBy` (`user` id,
`sas`), `energyDeciKwh`, `amountCents`, `lineId` and `lineLabel` (the custom line written and its label; NULL when nothing billed — the guest's state of the line is read from the core by `lineId`, never from the label), `flag`
(`null` | `stale-index` | `meter-reset` | `no-index` | `sale-refused`). A partial unique index on `endedAt IS NULL` enforces rule 6.

`guest_ev_session` (plugin table, one row): `chargerId`, `startedAt`, `startIndex`, `pushedAt`, `idleSince` (metered socket: since when
it is under its charging power; part of `guest_ev_charging_v1`, which no installed instance had run when the column was added) — the plug-in session in progress (rule 13a), deleted when the
vehicle is disconnected or, metered, after 30 minutes idle.

No change to the core schema: the line is a `reservation_custom_options` row with the existing columns
(`description`, `amount`, `source`, `fulfilmentRef`). No migration of existing data.

## 6. UI / UX

Read `DESIGN.md` first. Interactive summary: `docs/specs/guest-app-ev-charging.html`.

- **Guest page**: one large figure (the amount), the energy beside it, tabular numerals; the state as a sentence with
  its icon, never colour alone. Same layout on phone and desktop (the guest app is phone-first, one column).
- **Home line**: one card, the socket icon, « Prise VE » over the payer and its figures (tabular numerals), one text action on the right (≥ 44 px); a long
  name wraps. Same on phone and desktop.
- **Dialog**: radio rows ≥ 52 px (name, then lodging and figures), the silent house's sentence above the list; full screen on a phone, actions stacked with
  the submit last (`FormDialog`).
- **Departure SAS step**: the amount and the single button; nothing else to answer.

## 7. Test plan

### Server unit tests (one file per subject)

- `server/src/plugins/guest-app/tests/guest-ev-charging-amount.unit.test.js` (5 tests) — energy from indexes (kWh, Wh, rounding
  at 0,1, under 0,1, index going backwards), amount at the frozen price.
- `server/src/plugins/guest-app/tests/guest-ev-charging-switch.unit.test.js` (12 tests) — candidates (in residence only, name and lodging), switching
  payer (same index on both sides, silent house), closing (line written once, nothing under 0,1 kWh, stale index
  flagged, a refused line flagged `sale-refused` with its figures), price change during a charge.
- `server/src/plugins/guest-app/tests/guest-ev-charging-stuck.unit.test.js` (6 tests) — « Votre véhicule » always closes (`no-index`, socket gone), the sentences and summary
  after a close, the close as one unit (rollback), the settings lock in the plugin settings and in the Studio subject.
- `server/src/plugins/guest-app/tests/guest-ev-charging-hand-over.unit.test.js` (4 tests) — a stay already the payer stays the payer past its dates, the cancelled stay's history entry,
  the session marked pushed when the operator chooses a payer while the car is plugged.
- `server/src/plugins/guest-app/tests/guest-ev-charging-atomic.unit.test.js` (1 test) — rule 11a: a failure while the next charge opens undoes the close.
- `server/src/plugins/guest-app/tests/guest-ev-charging-metered.unit.test.js` (4 tests) — the index read from `energy_forward`, a metered
  socket's session from its power (start, pause, end, next push), the take-back from its start, its state in words.
- `server/src/plugins/guest-app/tests/guest-ev-charging-two-devices.unit.test.js` (4 tests) — rules 6a, 11, 13d: the payer on screen, the message of a change, the take-back's real start.
- `server/src/plugins/guest-app/tests/guest-ev-charging-session.unit.test.js` (11 tests) — session start and end from `vehicle`,
  one push per session and none for the owner's car, moving a session to the owner or to another guest, the switch
  as boundary.
- `server/src/plugins/guest-app/tests/guest-ev-charging-view.unit.test.js` (13 tests) — guest view idle / active / stale / past (due, paid, offered, deleted line, sibling line with the same label, unreadable detail),
  module off, demo stay.
- `server/src/plugins/guest-app/tests/guest-ev-charging-lifecycle.unit.test.js` (5 tests) — departure SAS refused while the stay is the payer,
  nothing closes on its own, a deleted reservation frees the socket.
- `server/src/plugins/guest-app/tests/guest-ev-charging-core.unit.test.js` (4 tests) — against the real core: a stay already over is not a candidate, the state of a charge's own line (due, paid, offered, deleted), the newest row of the seller's key.
- `server/src/tests/stay-order-custom-line.unit.test.js` — the `custom` line sold with `fulfilmentRef` lands in the end-of-stay complement and is counted by « Ma note » (4 tests).
- `server/src/plugins/gate-access/tests/sowel-home-ev-charger.unit.test.js` (3 tests) — catalogue accepts `ev_charger`, the
  selection carries the socket's pairs.

### Client tests

- Guest app: `server/src/plugins/guest-app/apps/guest/src/__tests__/EvChargingPage.states.test.jsx` (idle, active, due / paid / offered past charges, no payment without a payable note, home card — 6 tests).
- Admin: `client/src/plugins/guest-app/__tests__/EvChargingDialog.moved-under.test.jsx` (rule 13e and the change under way — 6 tests).
- Admin: `client/src/plugins/guest-app/__tests__/EvChargingDialog.payer.test.jsx` (radio list, submit labels, « à partir de quand » and `fromSession`, silent
  house, flagged close, refusal, fiche preselection, unsaved fiche, polling and stale reads, failed read — 15 tests), `EvChargingHomeLine.home.test.jsx`
  (when the line shows, its words, the dialog, `?prise-ve=1`, failed reads, polling — 10 tests), `index.ev-socket.test.js` (no route nor menu entry, the
  fiche probe — 5 tests), `client/src/pages/__tests__/ReservationPage.bar-action-probe.test.jsx` (probe, reread, held reason — 3 tests),
  `client/src/pages/__tests__/Dashboard.status-slot.test.jsx` (2 tests), `client/src/__tests__/sw.query-push-link.test.js` (1 test),
  `SasEvChargeStep.stop.test.jsx` (5 tests) and `ReservationSasDialog.ev-charge-step.test.jsx` (the done step and « Suivant » to the next page — 2 tests).

### E2E

- `e2e/specs/plugins/guest-ev-charging.spec.js` — without the signed Sowel route: the socket's settings, the readings (`home_readings`) and the connector's `lastPollAt` are seeded in the database, a stay in residence through the API.
  The home is opened through the push's address, the stay is billed from its « Prise VE » line, the index is raised in the database, the guest's session (opened from the stay link) reads the kWh and the amount from the page's endpoint (the guest
  app's own build is not served in the suite), the departure SAS stops and bills the charge and walks to the recap, the line is on the guest's « Ma note ».

### Manual UI verification

- Guest page, home line and dialog at 390 px, 900 px and 1280 px.
- On the real house: a real charge, compared with Sowel's own session figure for the same plug-in.

## 8. Out of scope

- The guest starting or stopping a charge.
- Switching the socket's power from GuestFlow.
- Peak / off-peak or solar-aware prices, a fixed fee per charge, a price per lodging.
- Several sockets, or two guests charging at once.
- Any automatic stop or reminder that a guest has been the payer for long.
- A card payment for the charge alone: « Régler maintenant » pays the note, the charge with the rest of it.
- Sowel's own EV sessions (spec 191): a guest's charge still shows there as a session « to attribute ».

## 9. Open questions

- Accounting account and VAT class of the line: the line is taxed at the stay's options rate (the pricing engine's VAT step cuts the custom lines of a
  stay with that one rate; the `vatRate` / `vatClass` columns of a custom line serve the external sales only). That is the establishment's single rate,
  as for every other sale (`specs/accounting/single-vat-rate.md`: the accountant bills the whole offer at one rate). The owner confirms with the accountant that
  resold electricity belongs to it; a rate of its own would need a per-line rate in the stay pipeline. Account of the shop's goods unless the owner names another.
- Composed stays: the dialog, the home line and the SAS step show the lead property's lodging only.
- An index frozen while the house still answers (a stuck meter) is not detected: only a house silent for more than 5 minutes is.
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
- 2026-12-26 (review) — a list click never takes the session back; only « Ce n'est pas X » does, towards the owner or any other stay in residence. A charge is never stuck: « Votre véhicule » always closes it (`no-index`), a refused line closes it (`sale-refused`). The charge's state is its own line's.
- 2026-12-27 — read on the real house before the first use: the garage charger's `energy` is not a cumulative counter and it reports no plug
  state. The index is `energy_forward` when present; a metered socket's session is read from its power (500 W, 30 minutes).
- 2026-12-28 — the page « Prise VE » and its menu entry are removed (no redirect): a line on the home and an icon on the fiche of a stay in residence, one dialog; the home line shows as soon as a stay can pay or a guest is the payer.
