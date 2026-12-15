# Plugins — phase 2: the planning and the SAS become hosts, and four plugins move out of the core

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/plugins-phase-2` (from `inte/plugins`, after the master sync [#649](https://github.com/adn-dev-adrien/guestFlow/pull/649)) |
| **Created** | 2026-10-01 |
| **Author** | Adrien |
| **Related PR** | [#650](https://github.com/adn-dev-adrien/guestFlow/pull/650) (target `inte/plugins`) |
| **Parent study** | [`docs/rapports/plugins-inventory.md`](../../docs/rapports/plugins-inventory.md) — §5.3 owner's split, §6 extension points, phasing §12 |
| **Previous phase** | [`specs/plugins/plugins-phase-1-sdk.md`](plugins-phase-1-sdk.md) (merged into `inte/plugins`, #632) |
| **Summary for review** | [`docs/specs/2026-10-01-plugins-phase-2-hosts.html`](../../docs/specs/2026-10-01-plugins-phase-2-hosts.html) |

> **Reviewed 2026-11-26 (spec reorganization).** No rule changed. Still governs: `ctx.roleAccess`, the `planning.days` / `planning.actions` / `sas.*.steps` host slots, and the boundaries of the `sas`, `linen`, `accounting-export` and `website-booking` plugins; file maps are the as-moved layout (`server/src/plugins/<id>/`).

---

## 1. Context

Phase 1 built the plugin SDK and moved the five least entangled plugins into it. Seven plugins still
live inside the core behind the phase 0 switches. This phase moves four of them: linen & laundry,
accounting export, website booking (WordPress) and the guided arrival/departure (SAS). The three that
remain (hourly resources, Neat, Qonto) write price lines and payments; they move in phase 3, with the
price-line contributors and the payment-provider interface (study §12).

The mapping of the four (2026-10-01) found:

| Plugin | Server | Client | Couplings with the core |
|---|---|---|---|
| `linen` | 3 controllers, 5 models, 4 utils, 3 tables, 8 `app_settings` columns | 1 page, 5 components | 2 planning endpoints inside the core planning controller; the dashboard shortage alert; the core settings form; the SAS bed-linen and towel steps; the planning page loads and draws the laundry cards itself |
| `accounting-export` | 2 controllers, 2 models (1,200 lines, read-only), 1 pure engine, the account plan; **no table** | 2 pages | 6 routes inside `/api/accounting` next to the core compensations; 4 `app_settings` columns and 2 platform columns; the accountant role |
| `website-booking` | the whole `/public/v1` tree (5 route files, 6 controllers, 3 middlewares, 3 utils); **no table** | 2 components | mounted by `index.js` before the core; the API key created at every boot; the dashboard alert; the CGV page's « Réservation en ligne » card |
| `sas` | 1 controller (430 lines), the SAS commit inside `reservationsModel` (530 lines of money code) | 1 dialog (2,000 lines), 4 components | opened from three core pages; its steps read breakfast, catering, cleaning, payment, caution, linen and hourly-resource data; the reception role |

It also found **six paths that still run while their plugin is off** (the client hides them, the
server does not):

1. `GET /api/dashboard/linen-shortage` answers without `linen`.
2. `GET /api/dashboard/public-devis-pending` answers without `website-booking`.
3. `GET/PUT /api/settings/linen-items` and `/repair-amounts` (the « Facturables au SAS » prices) answer
   without `sas`.
4. The « À venir » page opens the arrival SAS without `sas`.
5. The SAS payload carries the linen data, and the SAS commit accepts the linen and towel decisions,
   without `linen`.
6. The arrival/departure push links to `/planning?sas=…` without `sas`.

**The SAS commit stays in the core.** Arrival and departure write the stay's money: payments at the
door, complement lines, the caution, the end-of-stay settlement. That code keeps its tests and its
place (`reservationsModel.commitArrivalSas` / `commitDepartureSas`). The SAS plugin owns the routes,
the controller that reads and orchestrates, the dialog and the settings; it calls the commit through
the SDK. The same holds for the accounting export: its journal is computed from core money data it
reads, never writes.

Owner's decisions (2026-10-01, questionnaire):

- **P5** — one pull request for the whole phase, onto `inte/plugins`.
- **P6** — the towel step of the SAS (bath linen offered or sold at check-in) belongs to **linen**, as
  in phase 0: without `linen`, the step is gone.
- **P7** — the cancellation compensations get a core page of their own in Suivi financier. Their
  account number and VAT rate, which only the export reads, move with `accounting-export`.
- **P8** — the CGV bug found during the mapping (a converted website request lost the display of its
  acceptance) is fixed on its own on `master`:
  [#648](https://github.com/adn-dev-adrien/guestFlow/pull/648), `specs/reservations/terms-acceptance-record.md`
  rule 29.

Before this phase, `inte/plugins` was brought up to date with `master` v3.8.0
([#649](https://github.com/adn-dev-adrien/guestFlow/pull/649)). The lost-items feature was removed
there (#628), so it is not part of the SAS plugin. The « configurable departure checklist » of the
study does not exist yet; the departure keeps its extinguisher check.

## 2. Goal

Nothing changes for the person using GuestFlow while all plugins are installed, apart from one new
page: « Indemnités d'annulation » in Suivi financier. Each of the four plugins, once uninstalled,
leaves no trace on screen **and none on the server**. Three of them can erase their data. Behind that,
the planning and the SAS are hosts: a plugin adds cards to the planning and steps to both SASes
without the core knowing it.

## 3. Functional rules

### 3.A The SDK grows

1. Four new modules join the lists of phase 1 rule 2: `linen`, `accounting-export`, `website-booking`
   and `sas`. After this phase, nine of the twelve plugins have a module. `hourly-resources`, `neat` and
   `online-payment` keep the phase 0 behaviour until phase 3.
2. **The SDK exposes what the four need, and nothing else.** `plugins/sdk/index.js` gains, each with a
   one-line reason in the file:
   - core models bound to a database: reservations (read, the SAS commit, the reception view),
     breakfast, options, repair amounts, linen priced items, resource scheduling, platforms, refunds by
     month, compensations received by month, devis (create), clients (find or create), terms (current
     version, acceptance), settings (read);
   - the pricing helpers the public quote and the journal use, availability and capacity, the
     translation resolver;
   - the shared public helpers (`publicLabels`, `publicDevisToken`, `attributionChannel`), the
     booking-request rate limiter and `closedWhenReadOnly`;
   - the public pay/status handlers of `online-payment`, which stay core until phase 3 (rule 21).

   The isolation walk of phase 1 rule 3 applies to the four folders unchanged.
3. **`ctx.roleAccess(role, entries)`** replaces `ctx.reception(entries)`, which stays as its shorthand.
   `role` is `reception` or `accountant`. `enforceRoleAccess` merges the entries of live plugins with its
   own lists:
   - the accountant allowlist (reads of `/api/accounting/*`, `PUT /platform-accounts`,
     `POST /platform-accounts/refresh`) leaves the core and moves to `accounting-export`. The read of the
     compensations stays core;
   - the reception entries of the SAS (`GET /:id/sas`, both commits) move to `sas`; those of the laundry
     move to `linen`. The core keeps the planning reads, the reservation reads and the option-card
     toggles.

### 3.B The planning is a host

4. **Server.** The planning stays core: breakfast summary, option cards, and (until phase 3) the resource
   cards. `GET /api/planning/laundry` and `GET /api/planning/linen-inventory` move into `linen` through
   `ctx.route`, at the same URLs.
5. **Client — slot `planning.days`.** A data contribution:

   ```
   { key, order, load({ from, to }) → Promise<{ [date]: entry }>, Component, rank,
     errorMessage?, countTasks?(entry) → { done, total } }
   ```

   - `PlanningPage` calls `load` for the window it shows, and again for each window the infinite scroll
     adds. The dates a contribution returns join the day set, like the breakfast and option dates.
   - For each date, it renders `<Component date entry reload />` among the day's cards
     (`planningDayOrder`): `rank` orders the cards without a time, and the core's own have rank 0.
     `reload()` reloads that contribution only, over the window already loaded.
   - A failed `load` shows a toast with the contribution's `errorMessage`; the other cards render.
   - Dialogs belong to the component that opens them.
6. **Client — slot `planning.actions`.** Buttons of the page's action bar, as components receiving
   `{ reload }` (which reloads that plugin's day cards). They render as `PageActionBar` nodes, so they
   never collapse into the `xs` overflow menu. The laundry contributes « Tournée supplémentaire ».
7. The laundry card, its dialogs and its loads leave `PlanningPage`. A contribution's
   `countTasks(entry)` feeds the « tâches du jour » chip; the laundry declares none. Skipped trips show
   inside the loaded window only (before, every skip in the database added its own day).

### 3.C The SAS is a plugin and a host

8. **The `sas` module owns:**
   - the routes `GET /api/reservations/:id/sas`, `POST …/sas/arrival`, `POST …/sas/departure`
     (`ctx.route`, same URLs) and its reception entries (rule 3);
   - the « Facturables au SAS » prices, `GET/PUT /api/settings/linen-items` and `/repair-amounts`, now
     behind the plugin (gap 3);
   - `sasController` and `sasAudit`, moved. `sasEditWindow` stays core: the reception view and the
     status toggle of the fiche use it too;
   - the dialog and its components (`components/sas/*`), moved to `client/src/plugins/sas/`.
     `SasKeypadCode` stays exported by the client SDK for `gate-access`;
   - the « Facturables au SAS » tab, as a contribution `{ key, value, label, order, Component }` of a slot
     `optionsResources.tabs`; the tab receives `barTabs`. `/parametres/tarifs` still lands on it while
     `sas` is live, and on « Options » otherwise.
9. **Opening the SAS.** The core renders
   `<Slot name="sas.dialog" reservationId mode open onClose onDone canOpenReservation />` where it
   rendered the dialog (`canOpenReservation` is false for reception): the planning, and the « À venir » page. The buttons that open it ask
   whether `sas` is active, as phase 0 does (the core may ask, never import). On « À venir » they now do
   (gap 4).
10. **Step slots.** `sas.arrival.steps` gains `after: '<stepKey>'`, and a new slot `sas.departure.steps`
    takes the same shape. `after` names a SAS page or another contributed step; a step without `after`,
    or whose anchor is not shown, stays just before the recap, as in phase 1. Steps
    contributed through these slots show data and collect nothing. Weather keeps its arrival step.
11. **The linen and towel steps stay in the SAS, under `linen` (P6).** They write complement lines, the
    stay's money, inside the single commit. A generic commit contract for contributed steps comes with
    phase 3's price-line contributors, where hourly resources need it too. Until then:
    - `getSas` sends `bathLinen` and the reservation's `bedLinenAlert` **only while `linen` is live**,
      and `linenItems` too on arrival. The dialog shows the steps when the payload carries them; it no
      longer asks `usePlugin(LINEN)` (gap 5). On departure, `linenItems` is always sent: the « Objets
      manquants » step prices towels and sheets from it;
    - `POST …/sas/arrival` ignores the towel decision (`bathLinenAdded`, the `{ kind: 'upsell', key: 'bathLinen' }` ref of `offered`) and the
      bed-linen lines while `linen` is not live. The commit rewrites every SAS-made line, so the
      controller re-sends the bed-linen lines already stored instead of dropping them: no linen money
      recorded earlier is deleted. The core commit is unchanged;
    - the departure « Objets manquants » steps (towels, sheets, items priced in « Facturables ») are SAS
      steps, not linen ones. They stay shown without `linen`, as today.

    The hourly-resource scheduling step keeps its phase 0 switch until phase 3.
12. **The arrival/departure push** links to `/planning?sas=<id>` while `sas` is live, and to the
    reservation's page otherwise (gap 6).
13. **« Accueil » (reception role)** stays a core role constant. The role picker offers it while `sas` is
    active, and the plugin cannot be turned off while a reception-only account exists (phase 0, unchanged).
14. **Erasure.** `sas` declares no erasable data: everything the SAS records is part of the stays
    (payments, caution, complement lines, breakfast composition, the arrival and departure instants).
    Its Plugins card shows no « Effacer aussi ses données » checkbox (phase 1 rule 22). The « Facturables »
    prices stay too: they are used again on reinstall.

### 3.D Linen & laundry

15. **The `linen` module owns:**
    - `/api/laundry/*`, the two planning endpoints (rule 4) and `GET /api/dashboard/linen-shortage`, now
      behind the plugin (gap 1);
    - the tables `laundry_trip_skips`, `laundry_trip_manual_additions` and `laundry_extra_trips`, as
      migrations (phase 1 rule 6);
    - eight settings, moved to `plugin_settings` (rule 26): `laundryWeekday`, `bedLinenStockSingle`,
      `bedLinenStockDouble`, `bedLinenStockBaby`, `towelStockLarge`, `towelStockMedium`,
      `towelStockSmall`, `towelStockBathMat`;
    - the page `/parametres/stock-blanchisserie` (« Linge »), as a contributed route and a `settings.menu`
      entry. It saves through `/api/plugins/linen/settings`; the core settings form loses its `laundry`
      and `linenStock` groups. The stock counts (0-999) and the weekday (0-6) keep their checks: a declared
      plugin setting may carry `validate(value) → message | null`, and the generic `PUT` refuses a write
      with an invalid value as a whole, 400 `INVALID_SETTING` with `errors`;
    - the shortage alert, as a `dashboard.alerts` contribution;
    - the planning card and button (rules 5-6), and the laundry reception entries.
16. **What stays core:** the linen options and their flags (`countsAsBedLinen`, `linenIncludes*`,
    `towel*PerPerson`, `countsAsBathMat`, `displayToClient`), the seeded linen options, the bath mats per
    property, the beds of each stay, « Lits à préparer » and the bed inputs of the fiche, the email
    variables about the bed-linen option. They describe what is sold and booked; a gîte without laundry
    management still sells sheets.
17. **The bed-linen alert** (« Linge insuffisant », a stay with more beds than its linen option covers) is
    computed on the server only while `linen` is live. Without it, the planning cards and the SAS show no
    such chip.
18. **Erasure** (« Effacer aussi ses données »):

    | Erased | Kept |
    |---|---|
    | the skipped trips, manual additions and extra trips; the stock and the laundry day | every option, price and booked linen line; the beds of each stay; the « Facturables » prices (SAS) |

    `describe()` lists « 3 tournées sautées · 2 ajouts manuels · 1 tournée supplémentaire · le stock et le
    jour de blanchisserie ». Lines with a count of zero are left out. A reinstall after erasure starts
    from the defaults (stock 0, Tuesday): the settings copy (rule 28) is recorded once and never
    replays the old columns.

### 3.E Accounting export

19. **The `accounting-export` module owns:**
    - `GET /api/accounting/sales.csv`, `/sales`, `/platforms` and the three `/platform-accounts` routes
      (`ctx.route`, same URLs). The compensation routes under `/api/accounting/cancellation-compensations`
      stay core;
    - the pages « Comptabilité » (`/comptabilite`) and « Plan comptable » (`/comptabilite/plateformes`),
      as contributed routes and entries of a new slot `finance.menu` (Suivi financier submenu);
    - the account plan, the journal engine and the CSV writer. The generic `utils/csv.js` stays core;
    - the accountant's allowlist (rule 3) and the accountant's landing on `/comptabilite`;
    - the links « Plan comptable » of the Plateformes and TVA settings pages, as a slot
      `settings.platforms.links`;
    - four settings, moved to `plugin_settings` (rule 26): `defaultCommissionAccountNumber`,
      `vatRateCommission`, `cancellationCompensationAccount`, `vatRateCancellationCompensation` (P7).
20. **The platform columns** `commissionAccountNumber` and `hasVatOnCommission` stay on `platforms`,
    declared by the core, as the recipe columns of phase 1 rule 6. Only the plugin reads and writes them.
21. **« Indemnités d'annulation » (P7)** — a core page `/finance/indemnites` in Suivi financier, after
    « Taxe de séjour »:
    - a `PageActionBar` with the title, a compact month picker (◀ « Septembre 2026 » ▶) in its centre,
      and « Ajouter » for the admin; then the existing `CancellationCompensationsSection`: « Encaissées en
      <mois> » and « En attente », whatever the month;
    - *2026-10-18 (review):* the bar reads « Indemnités » on a phone (the full title was cut to
      « Indemnités d'an… ») — and on every width since specs/design-system/ds-components.md rule 25 — and the card's explanation is impersonal: « Ce qu'une plateforme verse pour
      un séjour annulé, ou l'acompte conservé faute de règlement. »;
    - « Encaisser », « Rouvrir » and « Modifier » for the admin, and « Supprimer » on a pending one (new
      in the screen; the API already refused deleting a banked one). Read-only for an accountant
      (rule 3); the accountant's Suivi financier entries, this one included, show while
      `accounting-export` is live, and the accountant lands on « Mon compte » otherwise;
    - the Comptabilité page loses the section and gains a link « Indemnités d'annulation → » under the
      journal. The journal still carries their entries.
22. **Erasure:**

    | Erased | Kept |
    |---|---|
    | the four account and VAT settings (back to 622600, 20 %, 75880000, 0 %); each platform's commission account and « TVA déductible » box | every payment, refund, compensation and stay; the CSVs already sent |

    Nothing is stored as accounting: a reinstall shows the same journal for the same months.
    `describe()` lists « les comptes de 4 plateformes · les comptes et taux par défaut » (« d'une
    plateforme » for one). The second line shows only when a setting differs from its default. The
    erasure also resets the old `app_settings` columns, so a reinstall cannot copy the erased values
    back. Phase 0 rule 8 still refuses an uninstall while an accountant-only account exists.

### 3.F Website booking (WordPress)

23. **The `website-booking` module owns `/public/v1`, except `/public/v1/gate`.**
    - It mounts five public prefixes: `/public/v1/properties`, `/terms`, `/quote`, `/booking-requests`
      and `/plugin-update`. The paths are an external contract with the WordPress plugin and do not
      change.
    - Each prefix runs the same chain as today: API key, visitor context, then the public limiter.
      `/public/v1/gate` keeps its own mount and signature.
    - `/booking-requests/:id/pay` and `/status` stay behind `online-payment` too. The plugin mounts the
      core handlers the SDK hands it (rule 2); Qonto takes them over in phase 3.
    - No single tree catches `/public/v1` any more: a path no plugin owns answers a JSON 404
      `NOT_FOUND`, never the web app.
24. **The API key** (`PUBLIC_API_KEY` in `.env.local`) is created when the plugin is installed, and at
    boot only if it is installed, as the Sowel connector keys (phase 1 rule 18). Uninstalling, with or
    without erasure, never rotates it.
    > **Amended 2026-10-18 (review n1):** the boot line announcing the key names no path — the file is
    > `server/.env.local` only while `GUESTFLOW_LOCAL_ENV` does not move it (hosting H1). It points to
    > Paramètres › Intégrations › Site internet instead (rule 30), plugin `1.1.0`.
25. **Admin side:**
    - `GET /api/dashboard/public-devis-pending` moves into the plugin (gap 2), and its alert « Demandes du
      site » becomes a `dashboard.alerts` contribution;
    - `PUT /api/terms/enforcement` moves into the plugin, with a new `GET /api/terms/online-booking`.
      Both answer the plugin's view (`requireTermsAcceptance`, `lastSeenPluginVersion`,
      `minPluginVersion`, `pluginOutdated`, `bookingClosed`, `outdatedPluginBlocks`).
      `requireTermsAcceptance` and `lastSeenPluginVersion` move to `plugin_settings` (rule 28) and leave
      the CGV overview;
    - the CGV page's « Réservation en ligne » card and its two alerts (« la réservation en ligne est
      fermée », « plugin WordPress trop ancien ») become a slot `terms.settings`, rendered twice:
      `placement="alerts"` at the top of the page, `placement="card"` where the card was. Both alerts now
      sit above the stale-variables warning;
    - the alerts « Demandes du site » and the linen shortage now render in the `dashboard.alerts` stack,
      under the iCal alerts and above the manual email queue.
26. **What stays core:**
    - writing and publishing the CGV, and the acceptances (`terms_acceptances`, legal records);
    - the fiche's CGV line, which reads core data and stays behind `usePlugin(WEBSITE_BOOKING)`;
    - `requestOrigin` and the attribution columns, read by pricing and by Suivi financier;
    - the devis origin badge and filter, behind `usePlugin` as today;
    - the « Nouvelle demande de devis » notification.
27. **Erasure:** the two settings (the CGV requirement back to « on », the last WordPress plugin version
    seen). `describe()` lists « le réglage d'exigence des CGV · la dernière version du plugin WordPress
    vue », leaving out a line already at its default (switch on, no version seen). The erasure also
    resets the old `app_settings` columns, as in rule 22. Every devis, reservation, acceptance and token
    is kept. The API key is kept (rule 24).

### 3.G Existing databases, new customers

28. **Existing database (Solio):**
    - the laundry tables exist; the migrations of `linen` find them;
    - each of the three plugins copies its own settings into `plugin_settings` with a migration of its
      own, `plugin:<id>:settings_from_app_settings_v1` (eight linen, four accounting, two website
      settings). It runs once, at boot for an installed plugin or at install time, and only fills a key
      that is still empty. Empty values are not copied;
    - the old `app_settings` columns stay in place, unread, for one release, as in phase 1 rule 25.
    - on a new database the copy brings the columns' defaults (laundry on Tuesday, stock 0), so the
      linen erasure lists « le stock et le jour de blanchisserie » from the first install.
29. **New database:** the three laundry tables leave the baseline (`schema.sql`, `database.js`). They
    appear when `linen` is installed. A new customer who never installs `website-booking` has no public
    API key.

**Edge cases:**
- **`linen` deactivated with laundry trips planned.** The planning shows no laundry card; reactivating
  it shows them again, skips and additions intact.
- **`sas` deactivated during a stay whose arrival SAS is done.** The fiche still shows everything the
  SAS recorded (payment, complement, caution). The departure is closed from the fiche, as for a stay
  without the SAS.
- **`accounting-export` deactivated while the accountant is logged in.** Their next call answers 404
  `PLUGIN_INACTIVE`, and the app sends them to « Mon compte » (phase 0 confinement).
- **WordPress calls `/public/v1/…` while `website-booking` is off.** 404 `PLUGIN_INACTIVE`, as the phase 0
  gate answers today. The site's booking form shows its existing « indisponible » message.
- **A planning contribution fails to load.** Its cards are missing and a toast says « Le linge n'a pas pu
  être chargé. »; the other cards render.
- **A copied setting is edited, then the release is rolled back.** The rollback reads the old column,
  frozen at the migration's value: the edit is lost. This is phase 1's rollback contract.

---

### Review fixes (2026-10-04)

- Rule 11: without `linen`, « Offrir » on a bed-linen line a previous check-in stored is kept — the
  amount is still the stored one, never the client's. It used to be ignored by the server while the
  screen showed it, so the recap and the record disagreed.
- Rule 19: the four accounting settings declare the same checks as the Plan comptable page (VAT rate
  0–100, comma accepted; account 6 to 8 digits), so `PUT /api/plugins/accounting-export/settings`
  refuses what the page would (400 `INVALID_SETTING` with `errors` per key).
- Rule 5: the planning's infinite scroll asks for a window once; scroll events near the bottom no
  longer multiply the contributions' requests (5 per laundry window).
- The host-contract test of the planning slots lives with the page
  (`pages/__tests__/PlanningPage.plugin-slots.test.jsx`), not in the linen plugin's folder.
- A plugin's absence leaves no trace in the core screens:
  - the « Options » dialog shows the laundry blocks (sheet types, towels, bath mats) only with `linen`,
    and its help texts name the site only with `website-booking`;
  - the settings entry reads « Fermetures », and « Vacances & fermetures » only with `school-holidays`;
  - the SAS points to « Options & ressources › Facturables au SAS » for its missing prices (the menu
    « Réglages → Blanchisserie » never existed);
  - a reception-only account without the SAS (outside the plan, failed) sees its lists without links
    and « Arrivées et départs guidés indisponibles pour le moment. »;
  - the property's tariff tab shows the « Voyageur suppl. » column, and keeps the extra-guest fields
    read-only, whenever its seasons carry their own extra-guest price — the engine applies them with
    or without `tariff-recipes`;
  - help texts no longer name the accounting export, Qonto or the site where the plugin may be off.
- Kept on purpose (owner's decision, 2026-10-05): what is history stays — « SAS arrivée / départ » in a
  stay's history, « CGV acceptées en ligne », the origin badges of a booking made on the site, the
  « Site internet » group in the finance pages.
- Tests: `phase-2-sas.unit.test.js` (+1), `phase-2-accounting-export.unit.test.js` (settings refused), `roles.plugins.test.js` (+1: the closures label), `Dashboard.test.jsx` (+1: reception without the SAS), `PropertyDetail.tabs.test.jsx`.

### The website key on screen (added 2026-10-18, review of the website plugin)

30. **Paramètres › Intégrations › « Site internet (WordPress) »** (a `settings.integrations` slot of
    `website-booking`, admin only) shows the two values the WordPress plugin is given: « URL de l'API
    GuestFlow » (the core's « Adresse de l'application », else the origin the admin browses from,
    flagged as deduced) and « Clé d'API », masked with reveal and « Copier ».
    `GET /api/settings/website-connection` answers `{ address: { value, source }, apiKey }`,
    `Cache-Control: no-store`, creating the key if it is missing; a support session is refused it
    (`credentials`) — and the regenerate route of rule 31 too: the plugin declares both with
    `ctx.secretRoutes` (specs/hosting/hosting-h2-account-security.md rule 23), beside the core policy's own
    entry. No more SSH to read `.env.local`.
    > **2026-10-23 (review of inte/plugins):** a connection that cannot be read is said in the card
    > (« Site internet : connexion illisible. » with « Réessayer »), never an empty tab; a support
    > session reads the server's refusal instead, without « Réessayer ».
31. **« Régénérer la clé »** (confirmation first: the site stops answering until the new key is pasted
    into WordPress) calls `POST /api/settings/website-connection/regenerate`, which writes a new
    32-byte key into the instance's `.env.local` and `process.env` (SDK `secrets.rotate`, SDK 1.2.0) and
    answers `{ apiKey }`. A `PUBLIC_API_KEY` set by the server's real environment cannot be changed
    from here: 409 `KEY_FROM_ENVIRONMENT`, with a message naming the variable. _(2026-10-18, review
    follow-up: « set by the real environment » now means set there **and absent from `.env.local`**;
    see rule 32.)_
32. **A regenerated key survives every later restart** (added 2026-10-18, review follow-up). pm2 saves
    the environment of `pm2 startOrRestart … --update-env`, which the self-update helper runs: when the
    helper inherited the key read from `.env.local` at boot, pm2 handed that old key back at every
    later restart and, since `.env.local` never overrides a variable already set, the rotation was
    undone (the site answered 401) and a second rotation was refused 409. Two guards:
    - the self-update helper is spawned with `process.env` minus the values `.env.local` holds
      (`localEnv.environmentWithoutLocalFile()`, `updateHelper.spawnHelper`), so `.env.local` stays the
      only source of its secrets;
    - a secret read with `secrets.getOrCreate(name, n, { rotatable: true })` (the website key) or
      rotated once is **file-first**: when `.env.local` holds it, that value wins over an inherited
      copy — which also repairs an installation whose pm2 already saved a stale key. The 409 of rule 31
      remains for a key only the real environment sets.
    Test: `website-booking/tests/site-key-rotation-restart.unit.test.js` (rotate, restart with the old
    key inherited, the new key is still served; the helper's environment leaves `.env.local` out).
33. **Role entries and webhook exemptions count only while the plugin is live, and the entries only on
    the plugin's own routes** (audit 2026-10-28, authz L4; amends rule 3). `loader.roleMatchers` skips a
    plugin that is not live and applies an entry only to a path the plugin serves itself (one of its
    `ctx.route` paths, below one of its `/api` mounts, or its webhook): an entry aimed at a core route
    (`/clients`) stays inert. `loader.isWebhook` skips a plugin that is not live. A webhook path itself
    is the plugin's declaration; keeping it off core routes stays a matter of review. Likewise a plugin
    route or mount that itself overlaps a core route still opens that core route for its own role
    entries: the check proves the path is the plugin's, not that no core route shares it.
    Test: `plugin-role-entries-own-routes.unit.test.js`.

34. **The accountant reads the platform colours (audit R4, 2026-10-29; amends rule 3).**
    `GET /properties/platform-colors` joins the core accountant entries, as it already is the
    reception's: the shell loads it for every role (non-sensitive display config of the badges and the
    platform names), and its refusal left the accountant's pages with the default names. Nothing else
    of `/properties` opens, and no write.
    Test: `accountant-platform-colors.unit.test.js`.

## 4. Architecture

> **Fat backend, thin frontend.** The linen gating of the SAS, the bed-linen alert, the push target,
> the erasure lists, the online-booking view and the planning entries are computed on the server. The
> client renders slots.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/index.js` | T | `coreModule(name)` over the reviewed `CORE_MODULES` list, one block per plugin (rule 2) |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/createContext.js`, `server/src/plugins/sdk/registry.js` | T | `roleAccess(role, entries)`; `reception` as its shorthand |
| `server/src/plugins/` | `server/src/plugins/loader.js` | T | `roleMatchers(role)`; public mounts in list order, `gate-access` before `website-booking` |
| `server/src/plugins/` | `server/src/plugins/index.js` | T | + `sas`, `website-booking`, `accounting-export`, `linen` |
| `server/src/plugins/linen/` | `server/src/plugins/linen/index.js`, `server/src/plugins/linen/routes.js`, `server/src/plugins/linen/migrations.js`, `server/src/plugins/linen/settings.js`, `server/src/plugins/linen/planningController.js`, `server/src/plugins/linen/shortageController.js`, `server/src/plugins/linen/skipsController.js`, `server/src/plugins/linen/manualAdditionsController.js`, `server/src/plugins/linen/extraTripsController.js`, `server/src/plugins/linen/laundryModel.js`, `server/src/plugins/linen/linenInventoryModel.js`, `server/src/plugins/linen/skipsModel.js`, `server/src/plugins/linen/manualAdditionsModel.js`, `server/src/plugins/linen/extraTripsModel.js`, `server/src/plugins/linen/reservationNamesModel.js`, `server/src/plugins/linen/linenInventory.js`, `server/src/plugins/linen/laundryTripLedger.js`, `server/src/plugins/linen/laundryWindow.js`, `server/src/tests/` | C (moved) | Laundry, stock, shortage; models built on `ctx.db` and rebuilt after a purge; validated settings |
| `server/src/plugins/accounting-export/` | `server/src/plugins/accounting-export/index.js`, `server/src/plugins/accounting-export/controller.js`, `server/src/plugins/accounting-export/platformAccountsController.js`, `server/src/plugins/accounting-export/accountingModel.js`, `server/src/plugins/accounting-export/platformAccountsModel.js`, `server/src/plugins/accounting-export/accountingExport.js`, `server/src/plugins/accounting-export/accountPlan.js`, `server/src/plugins/accounting-export/settings.js`, `server/src/tests/` | C (moved) | Journal, CSV, account plan; accountant access; erasure |
| `server/src/plugins/website-booking/` | `server/src/plugins/website-booking/index.js`, `server/src/plugins/website-booking/routes/*.js`, `server/src/plugins/website-booking/controllers/*.js`, `server/src/plugins/website-booking/requirePublicApiKey.js`, `server/src/plugins/website-booking/visitorContext.js`, `server/src/plugins/website-booking/publicInputValidation.js`, `server/src/plugins/website-booking/publicProjections.js`, `server/src/plugins/website-booking/settings.js`, `server/src/plugins/website-booking/enforcementController.js`, `server/src/plugins/website-booking/pendingController.js`, `server/src/tests/` | C (moved) | `/public/v1` (except gate), API key, dashboard alert, online-booking view and enforcement; erasure |
| `server/src/plugins/sas/` | `server/src/plugins/sas/index.js`, `server/src/plugins/sas/controller.js`, `server/src/plugins/sas/sasAudit.js`, `server/src/plugins/sas/billablesController.js`, `server/src/tests/` | C (moved) | SAS routes and controller, linen gating, « Facturables » prices, reception entries |
| `server/src/domains/settings/controllers/` | `server/src/plugins/hostSupport/pluginsController.js` | T | Declared settings may carry `validate`; 400 `INVALID_SETTING` |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | `bedLinenAlert` only while `linen` is live |
| `server/src/domains/settings/models/` | `server/src/domains/settings/models/settingsModel.js` | T | The fourteen moved settings leave `COLUMNS` and the defaults; `termsSettings()` removed |
| `server/src/domains/calendar/controllers/` | `server/src/domains/calendar/controllers/planningController.js`, `server/src/domains/dashboard/controllers/dashboardController.js`, `server/src/domains/settings/controllers/settingsController.js`, `server/src/domains/settings/controllers/termsController.js` | T | Laundry, shortage, pending requests, `laundry`/`linenStock` groups, « Facturables » handlers, enforcement fields removed |
| `server/src/domains/payments/controllers/public/` | `server/src/domains/payments/controllers/public/publicPaymentController.js`, `server/src/domains/catalogue/utils/publicHttp.js` | T / — | Stay core (online-payment, phase 3); blocked dates from `server/src/domains/reservations/utils/blockedDates.js` |
| `server/src/middleware/` | `server/src/middleware/enforceRoleAccess.js` | T | The accountant keeps the compensations read; the export, the SAS and the laundry entries come from live plugins |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/arrivalDeparturePushRunner.js` | T | Deep link by `sas` state (rule 12) |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/blockedDates.js`, `server/src/shared/dateDays.js` | C | Availability shared by the public quote and the public payment; `addDays`, used by `breakfastModel` |
| `server/src/domains/reservations/utils/` | `server/src/domains/reservations/utils/sasEditWindow.js`, `server/src/domains/payments/utils/publicPaymentMode.js`, `server/src/shared/csv.js` | — | Stay core, reached through `coreModule` |
| `server/src/domains/finance/routes/` | `server/src/domains/finance/routes/accounting.js`, `server/src/domains/calendar/routes/planning.js`, `server/src/domains/dashboard/routes/dashboard.js`, `server/src/domains/settings/routes/settings.js`, `server/src/domains/reservations/routes/reservations.js`, `server/src/domains/settings/routes/terms.js` | T | Plugin routes out; `server/src/domains/finance/routes/accounting.js` keeps the compensations only |
| `server/src/index.js` | | T | `/public/v1` and `/api/laundry` mounts and the API key out; JSON 404 for an unowned `/public/v1` path |
| `server/src/database.js`, `server/src/schema.sql` | | T | Laundry tables out of the baseline |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `client/src/plugins/` | `client/src/plugins/index.js` | T | + the four modules |
| `client/src/plugins/linen/` | `client/src/plugins/linen/index.js`, `client/src/plugins/linen/LinenStockPage.jsx`, ~~`client/src/plugins/linen/SettingsLaundrySection.jsx`~~, `client/src/plugins/linen/LinenShortageAlert.jsx`, `client/src/plugins/linen/LaundryDayCard.jsx`, `client/src/plugins/linen/PlanningLaundryCard.jsx`, `client/src/plugins/linen/DropOffLines.jsx`, `client/src/plugins/linen/LaundryExtraTripDialog.jsx`, `client/src/plugins/linen/ExtraTripButton.jsx`, `client/src/plugins/linen/planningDays.js`, `client/src/plugins/linen/formatLinen.js`, `client/src/plugins/linen/weekdays.js`, `client/src/__tests__/` | C (moved) | Route, menu, dashboard alert, planning card and button |
| `client/src/plugins/accounting-export/` | `client/src/plugins/accounting-export/index.js`, `client/src/plugins/accounting-export/AccountingPage.jsx`, `client/src/plugins/accounting-export/PlatformAccountsPage.jsx`, `client/src/plugins/accounting-export/PlatformAccountsLink.jsx`, `client/src/__tests__/` | C (moved) | Routes, `finance.menu` entries, `settings.platforms.links` |
| `client/src/plugins/website-booking/` | `client/src/plugins/website-booking/index.js`, `client/src/plugins/website-booking/DevisPublicRequestAlert.jsx`, `client/src/plugins/website-booking/OnlineBookingCard.jsx`, `client/src/plugins/website-booking/useOnlineBooking.js`, `client/src/__tests__/` | C (moved) | Dashboard alert, `terms.settings` (alerts and card share one state) |
| `client/src/plugins/sas/` | `client/src/plugins/sas/index.js`, `client/src/plugins/sas/ReservationSasDialog.jsx`, ~~`client/src/plugins/hourly-resources/SasResourceSchedulingPage.jsx`~~, ~~`client/src/plugins/sas/SasStayPaymentPage.jsx`~~, `client/src/plugins/sas/OfferableLine.jsx`, `client/src/plugins/sas/BillableAmountsTab.jsx`, `client/src/plugins/sas/SettingsBillableAmountsSection.jsx`, `client/src/plugins/sas/placePluginSteps.js`, `client/src/__tests__/` | C (moved) | `sas.dialog`, step placement (`after`), `optionsResources.tabs` |
| `client/src/plugins/sdk/` | `client/src/plugins/sdk/index.js` | T | + `Slot`, `useSlot` and the components, hooks and formatters the moved pages use, one block per plugin |
| `client/src/components/sas/` | `client/src/components/sas/SasKeypadCode.jsx` | — | Stays, exported by the SDK |
| `client/src/components/` | `client/src/components/CancellationCompensationsSection.jsx` | T | `openCreate()` for the page's « Ajouter »; « Supprimer » on a pending row |
| `client/src/constants/` | `client/src/constants/financeMenu.js` | C | The core Suivi financier entries (orders 10-30) merged with `finance.menu` |
| `client/src/pages/` | `client/src/pages/CompensationsPage.jsx` | C | « Indemnités d'annulation » (rule 21) |
| `client/src/pages/` | `client/src/pages/PlanningPage.jsx` | T | `planning.days` and `planning.actions`; laundry code out; `sas.dialog` |
| `client/src/pages/` | `client/src/pages/ReservationsUpcomingPage.jsx` | T | SAS buttons behind `usePlugin(SAS)`; `sas.dialog` |
| `client/src/pages/` | `client/src/pages/Dashboard.jsx`, `client/src/pages/OptionsResourcesPage.jsx`, `client/src/pages/settings/TermsSettingsPage.jsx`, `client/src/pages/settings/PlatformsSettingsPage.jsx`, `client/src/pages/settings/VatFiscalSettingsPage.jsx` | T | Slots instead of phase 0 gates |
| `client/src/App.jsx` | | T | Suivi financier from `financeMenu`; `/finance/indemnites`; accountant landing by plugin state |
| `client/src/constants/` | `client/src/constants/plugins.js`, `client/src/constants/roles.js`, `client/src/constants/settingsMenu.js` | T | Hand-written entries of the four removed; ~~`client/src/constants/weekdays.js`~~ moved to `client/src/plugins/linen/weekdays.js` |
| `client/src/utils/` | `client/src/utils/planningDayOrder.js`, `client/src/utils/planningDayTasks.js` | T | Contributed cards ranked; `countTasks` |
| `client/src/services/settingsApi.js` | | T | `getOnlineBooking`; the other wrappers stay until phase 4 (phase 1 rule 16) |

**Component reuse declaration:** `CompensationsPage` reuses `CancellationCompensationsSection` and
`PageActionBar`; the compact month picker is page-specific, as on the Dashboard (`MonthYearPicker` is a
card and does not fit a bar). The planning, finance-menu, terms and tab slots are generic.

### 4.3 API contract

| Method | Endpoint | Change |
|---|---|---|
| GET | `/api/plugins` | `linen`, `accounting-export`, `website-booking` gain `hasModule`, `erasable: true`, `data`; `sas` gains `hasModule`, `erasable: false` |
| DELETE | `/api/plugins/:id?purge=1` | accepted for the three erasable modules (rules 18, 22, 27); 409 `NOT_ERASABLE` for `sas` |
| GET/PUT | `/api/plugins/linen/settings` | the eight linen settings; 400 `INVALID_SETTING` with `errors` on an invalid value |
| GET/PUT | `/api/plugins/accounting-export/settings` | the four account settings |
| GET | `/api/terms/online-booking` | **new** — the online-booking view (rule 25) |
| PUT | `/api/terms/enforcement` | moved into the plugin; answers the online-booking view |
| GET/PUT | `/api/settings` | the `laundry` and `linenStock` groups disappear |
| GET | `/api/terms` | `requireTermsAcceptance`, `lastSeenPluginVersion`, `pluginOutdated` disappear |
| GET | `/api/reservations/:id/sas` | `bathLinen`, `reservation.bedLinenAlert` (and `linenItems` on arrival) only while `linen` is live |
| GET | `/api/reservations`, `/api/reservations/:id` | `bedLinenAlert` only while `linen` is live |
| ANY | `/public/v1/<unowned>` | JSON 404 `NOT_FOUND` |
| — | every moved URL | **unchanged**, now 404 `PLUGIN_INACTIVE` while its plugin is off (gaps 1-3) |

## 5. Data model

No new table. No column added or dropped.

**Migrations `plugin:<id>:settings_from_app_settings_v1`** (one per plugin, in the plugin's own
migrations, ledger, run once), same contract as phase 1's copy. Each plugin owns its copy, so a plugin
installed later on an old database still finds its values:

| `app_settings` column | → plugin | key |
|---|---|---|
| `laundryWeekday`, `bedLinenStockSingle`, `bedLinenStockDouble`, `bedLinenStockBaby`, `towelStockLarge`, `towelStockMedium`, `towelStockSmall`, `towelStockBathMat` | `linen` | same name |
| `defaultCommissionAccountNumber`, `vatRateCommission`, `cancellationCompensationAccount`, `vatRateCancellationCompensation` | `accounting-export` | same name |
| `requireTermsAcceptance`, `lastSeenPluginVersion` | `website-booking` | same name |

**Tables that move from the core baseline to plugin migrations:** `laundry_trip_skips`,
`laundry_trip_manual_additions`, `laundry_extra_trips` (`linen`).

**Data impact:** no row changes on an existing database, apart from the settings copy. Rolling back to
v3.8 finds every old column intact.

## 6. UI / UX

While all plugins are installed, two things change on screen. Both are in the summary page,
interactively.

1. **Suivi financier → « Indemnités d'annulation »** (rule 21):
   - a new submenu entry after « Taxe de séjour »;
   - the page has a `PageActionBar` (« Indemnités d'annulation », a compact month picker centred,
     « Ajouter »), then the existing card: « Encaissées en <mois> » and « En attente », with
     « Supprimer » on a pending row;
   - on Comptabilité, the section is replaced by a link « Indemnités d'annulation → ».
2. **Plugins page**:
   - « Effacer aussi ses données » appears on Linge, Export comptable and Site WordPress, with the lists
     of rules 18, 22 and 27;
   - Arrivée et départ guidés shows no checkbox (rule 14).

Uninstalling a plugin now also removes, without a phase 0 gate in the page:
- **`linen`:** the laundry card and button of the planning, the « Linge insuffisant » chip, the linen and
  towel steps of the SAS, the shortage alert, Paramètres › Linge;
- **`accounting-export`:** Comptabilité and Plan comptable from Suivi financier, the « Plan comptable »
  links of Plateformes and TVA;
- **`website-booking`:** the « Demandes du site » alert, the « Réservation en ligne » card of the CGV page;
- **`sas`:** the SAS buttons, including those of « À venir », and the « Facturables au SAS » tab.

**Responsive:** on `xs`, the month picker of « Indemnités d'annulation » moves to a strip of its own
under the bar (`PageActionBar` hides `center` on `xs`), as on the Dashboard, and the card's tables
become stacked rows (`ResponsiveTable`). The planning renders contributed cards in the same column as
its own, and its contributed buttons stay visible on `xs`. Nothing else moves.

## 7. Test plan

### Server — new tests (39)
- `tests/plugins-phase-2-hosts.unit.test.js` (2) — rule 2: only the reviewed core modules; rule 3:
  `roleAccess` entries join their role's guard only, `reception()` is its shorthand.
- `plugins/linen/tests/phase-2-linen.unit.test.js` (9) — rules 4, 15 (endpoints 404 while off, gap 1;
  validated settings), 16, 17, 18 (×2), 28, 29.
- `plugins/sas/tests/phase-2-sas.unit.test.js` (11) — rule 8 / gap 3; rule 11 / gap 5 (arrival and
  departure payloads, commit with and without `linen`); rule 12 / gap 6; rule 13; rule 14.
- `plugins/accounting-export/tests/phase-2-accounting-export.unit.test.js` (8) — rules 19, 3, 28, 22
  (purge, then the same journal after a reinstall), phase 0 rule 8 still holds.
- `plugins/website-booking/tests/phase-2-website-booking.unit.test.js` (9) — rule 23 (×4: 404 while off
  and the gate still answers; behind the key once installed; pay/status need both plugins; the limiter
  counts once), rules 24+29, 25 (×2), 28, 27.
- `plugins/website-booking/tests/online-booking-enforcement.unit.test.js` (3) — the plugin-version and
  enforcement tests moved out of `terms-publishing`.
- `plugins/linen/tests/linen-settings-validation.unit.test.js` (2) — the weekday checks moved out of
  `settings-validation`.
- `tests/plugins-phase-0.unit.test.js` pins the JSON 404 after the plugin mounts (rule 23).

### Moved tests
The tests of the four plugins moved with their code, imports and mocks updated, assertions unchanged
except where a rule changes a behaviour: 18 linen files, 15 accounting files (167 tests), 19
website-booking files, 5 SAS files on the server; 7 linen, 5 accounting, 1 website-booking and 12 SAS
files on the client. The phase 0 and phase 1 source-string tests now pin the new locations, and the
module-list tests know the nine modules. Server: 4,739 tests. Client: 1,492.

### Client (Vitest) — new tests (24)
- `pages/__tests__/CompensationsPage.test.jsx` (3) — month picker, admin actions, accountant read-only.
- `plugins/accounting-export/__tests__/financeMenu.phase-2.test.jsx` (4) — `finance.menu` order and
  visibility by role and plugin state; `settings.platforms.links`.
- `plugins/linen/__tests__/PlanningPage.phase-2.test.jsx` (5), `planningDays.phase-2.test.js` (2),
  `LinenStockPage.phase-2.test.jsx` (1) — rules 5-7, 15.
- `plugins/sas/__tests__/ReservationSasDialog.phase-2.test.jsx` (6) — `after` placement, departure
  steps, linen steps driven by the payload, `sas.dialog` on and off.
- `pages/__tests__/ReservationsUpcomingPage.sas-gate.test.jsx` (2) — gap 4.
- `plugins/website-booking/__tests__/OnlineBookingCard.phase-2.test.jsx` (3) — rule 25.

### E2E
- The full suite runs unchanged: 91 passed, 1 skipped (pre-existing). `sidebar-navigation` visits
  `/finance/indemnites`; `dbSeed.setLinenStock` writes `plugin_settings`.
- No erasure scenario is added for `linen`: other linen specs run in parallel and would lose their
  tables. Erasure is covered by the unit tests and the manual verification.
- `E2E_SERVER_PORT` (default 4000) moves the suite's backend, and the suite's Vite server proxies to it
  (`GUESTFLOW_API_PORT`), so the suite runs beside a dev server on 4000.

### Manual verification (done 2026-10-01, shadow on port 4101, upgrade from v3.8)
- **Upgrade path:** a fresh copy of the dev database at v3.8, secrets purged. At boot the three settings
  copies and the linen tables migration are recorded; the fourteen settings read their old values
  (stock 12 doubles · 14 simples · 3 bébé, laundry on Tuesday, WordPress plugin 1.8.0, 622600 / 20 %).
- **Screens, all plugins on:** the planning shows the laundry card and the « Tournée supplémentaire »
  button from the linen module; « Indemnités d'annulation » lists the pending Greengo compensation with
  « Encaisser », « Modifier », « Supprimer »; Suivi financier shows Vue générale, Taxe de séjour,
  Indemnités d'annulation, Comptabilité, Plan comptable; the CGV page shows « Réservation en ligne »
  and « Dernière demande reçue du plugin WordPress 1.8.0 ».
- **Each plugin off:**
  - `linen` erased: the Plugins card listed « 2 ajouts manuels · 1 tournée supplémentaire · le stock et
    le jour de blanchisserie »; the planning lost its laundry card and button (the sold « Linge de lit »
    options stay on the cards); the shortage, laundry and skips endpoints answered 404; the reinstall
    read stock 0 and Tuesday;
  - `accounting-export` erased (its accountant account deactivated first: the phase 0 refusal answered
    409 `ACCOUNTANT_USERS` before): the export answered 404 while the compensations stayed readable; the
    reinstall gave the same September 2026 journal and blank platform accounts;
  - `sas` off (the reception account deactivated first, same refusal): the SAS and « Facturables »
    endpoints answered 404, « À venir » showed no « Check-in (SAS arrivée) » button; back on, they came
    back;
  - `website-booking` off: the pending-requests and online-booking endpoints answered 404 and the CGV page
    lost its card; back on, it came back.
- **Public API with the key:** `/public/v1/properties` and `/terms` 200, an unowned path a JSON 404, no
  key 401.
- **375 px:** « Indemnités d'annulation » (month strip under the bar, stacked rows) and the planning with
  the laundry card, no horizontal scroll.
- **Found and fixed during the check:** at 1,280 px the pending compensations table scrolled sideways
  with three actions in a row; the actions are now stacked.
- **Not checked by hand:** a booking request from the real WordPress site (covered by the moved HTTP
  integration tests).

## 8. Out of scope

- **Hourly resources, Neat, Qonto:** phase 3, with the price-line contributors and the payment-provider
  interface. Their phase 0 switches stay where they are, including in the SAS and the planning.
- **A commit contract for contributed SAS steps:** phase 3 (rule 11).
- **The configurable departure checklist:** it does not exist yet; it will be specified on its own.
- **Moving the linen options out of the core:** they are sold and booked (rule 16).
- **Downloads:** phase 4.
- **Dropping the old `app_settings` columns:** in a later release.

## 9. Open questions

None at this stage. P5–P8 were decided by the owner on 2026-10-01 (§1).
