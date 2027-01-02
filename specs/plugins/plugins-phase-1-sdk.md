# Plugins — phase 1: the plugin SDK, and five plugins moved out of the core

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/plugins-phase-1` (from `inte/plugins`) |
| **Created** | 2026-09-28 |
| **Author** | Adrien |
| **Related PR** | [#632](https://github.com/adn-dev-adrien/guestFlow/pull/632) (target `inte/plugins`) |
| **Parent study** | [`docs/rapports/plugins-inventory.md`](../../docs/rapports/plugins-inventory.md) — §6 extension points, §8.2, phasing §12 |
| **Previous phase** | [`specs/plugins/plugins-phase-0-foundation.md`](plugins-phase-0-foundation.md) (merged into `inte/plugins`, #629) |
| **Summary for review** | [`docs/specs/2026-09-28-plugins-phase-1-sdk.html`](../../docs/specs/2026-09-28-plugins-phase-1-sdk.html) |

> **Reviewed 2026-11-26 (spec reorganization).** Rule 59 appended (SDK 2.33.0-2.35.0 pointers). Still governs: the plugin module contract, every `ctx` extension point, client slots, erasure and the money-dialog contract; its file maps are the as-moved layout (`server/src/plugins/<id>/`).

---

## 1. Context

Phase 0 gave the 12 built-in plugins an on/off switch and hid every entry point of a plugin that is not
active. The code of each plugin still lives inside the core. The core imports it by name, keeps its
tables in `schema.sql`, its settings in `app_settings` columns and its jobs in `scheduledTasks.js`, and
calls it by hand after every reservation write. Phase 0 guards all of it with `requirePlugin`,
`whenPluginActive`, `usePlugin` and `PluginGate`, one call site at a time.

Phase 1 turns the direction around. The core exposes **extension points**, and a plugin **registers**
into them: its routes, tables, settings, jobs, event handlers, email variables and screen blocks. The
core no longer knows which plugins exist beyond one list of built-in modules.

The mapping of the five plugins chosen for this phase (the least entangled ones, study §12) found:

| Plugin | Server | Client | Couplings with the core |
|---|---|---|---|
| `weather-alerts` | 4 files, 463 lines; 1 table; 1 encrypted setting; no job | 2 files | 1 route inside the reservations router; the SAS weather step; the Intégrations section |
| `school-holidays` | 6 files, 595 lines; 2 tables; 11 seeded periods in `database.js`; hourly job | 9 files, 557 lines | mount; job; calendar day bands (month, week, pricing calendar); tab of Vacances & fermetures |
| `google-calendar` | 7 files, 1,040 lines; 8 `app_settings` columns (2 encrypted); 15-min job; `googleapis` | 1 file | **10 direct calls** after reservation writes (create, update, delete, cancel, iCal drift and cancellation approvals, devis conversion, payment conversion, iCal import) |
| `tariff-recipes` | 6 files + 2 bundled recipes; 1 table; daily job | 4 files | 3 routes inside the properties router; recipe card and banner of the property tariff; dashboard alert |
| `gate-access` | 9 files, 1,084 lines; 2 tables; 2 secrets in `.env.local` | 4 files | public mount `/public/v1/gate`; 4 email paths; SAS payload; fiche card; dashboard alert |

It also found **four server paths of `gate-access` that still run when the plugin is off**: the dashboard
endpoint `GET /api/dashboard/gate-keys`, the gate fields of the SAS payload, the gate variables of the
guest emails, and the two connector secrets generated at every boot. The client hides all of them; the
server does not. Moving the plugin behind the SDK closes them structurally.

Owner's decisions (2026-09-28, questionnaire):

- **P1** — plugin code lives in `server/src/plugins/<id>/` and `client/src/plugins/<id>/`. The release
  archive, the updater and both test runners already reach these paths. A test forbids a plugin from
  importing the core except through the SDK, so moving each plugin into its own package later
  (phase 4) is a copy, not a rewrite.
- **P2** — one pull request for the whole phase, onto `inte/plugins`.
- **P3** — plugin settings move to a **per-plugin settings table**. Secret values are copied as they
  are, still encrypted with the same key.
- **P4** — uninstalling one of the five moved plugins offers **« Effacer aussi ses données »** from
  this phase on. The seven plugins still in the core keep the phase 0 behaviour: their data is always
  kept.

## 2. Goal

Nothing changes for the person using GuestFlow, apart from two fixes and one new choice. The five
plugins keep working exactly as before and disappear exactly as before. What is new: uninstalling one of
them can erase its data, the portal code shows in the SAS without Sowel, and the Google connection
message shows again. Behind that, the core has a documented plugin contract. The other seven plugins
move into it in phases 2 and 3, and plugin downloads arrive in phase 4.

## 3. Functional rules

### 3.A A plugin module

1. A plugin is a folder `server/src/plugins/<id>/` whose `index.js` exports `{ id, register(ctx) }`. It
   may have a client counterpart `client/src/plugins/<id>/index.js` exporting `{ id, contributes }`.
   Both folders hold every file of the plugin: routes, controllers, models, utils, components and tests.
2. The core knows plugin modules through **one list per side**: `server/src/plugins/index.js` and
   `client/src/plugins/index.js`. The catalogue of names, descriptions and surfaces stays in
   `constants/plugins.js` for the 12 plugins. `GET /api/plugins` says which ones have a module
   (`hasModule`), from the registry of registered modules.
3. **Isolation.** A plugin file imports only these:
   - files of its own folder;
   - the SDK (`server/src/plugins/sdk/` on the server, `client/src/plugins/sdk/` on the client);
   - npm packages;
   - on the client, the shared UI kit: `components/` for generic components and `api` for the HTTP
     client, both exposed through the client SDK.

   The core never imports a file under `plugins/<id>/`. The exceptions are the plugin list itself
   (rule 2) and the host side of the contract: the SDK and, on the server, the loader. Tests are exempt:
   they reach into both on purpose. A test walks the imports, on each side, and fails on any other
   import.
   > **2026-10-08 (specs/plugins/plugins-phase-4-registry.md):** the host side grows with the packages — on the
   > server `plugins/manifest.js`, `host.js`, `packageStore.js` and `registryClient.js`; on the client
   > `plugins/runtime.js` and `runtimeModules.js`. Both walks list them. A package build enforces the
   > same isolation on each plugin (phase 4 rule 4).
4. **A plugin that fails to register** (it throws in `register`) is logged with its id and reported
   `state: 'failed'` on the Plugins page, with the message « Échec du démarrage. » and, under it, the reason the plugin
   gave (`failureReason`, the thrown message cut at 300 characters; amended 2026-12-26, settings-12). The
   server boots anyway, and the plugin's routes answer 404 `PLUGIN_INACTIVE` — the URLs it declared
   before throwing are kept for that, instead of falling through to another router (fixed
   2026-10-04). A failed plugin is off for the client too: it is not in the session's
   `enabledPlugins`, so none of its menus, pages, slots or API calls appear (fixed 2026-10-04; the
   session used to read the table only).

### 3.B What `register(ctx)` offers — server extension points

5. **Routes** — two forms, both mounted behind `requirePlugin(id)`, the session guard and the role
   guard:
   - `ctx.mount(prefix, router, { public })` for a prefix the plugin owns: `/api/school-holidays`,
     `/api/google-calendar`, `/api/tariff-recipes`. Only paths under `/api/` are accepted, or under
     `/public/` with `public: true`, which mounts outside the `/api` guards and before the generic
     `/public/v1` tree. `gate-access` (`/public/v1/gate`) is the only public mount.
   - `ctx.route(method, fullPath, ...handlers)` for a single route under a core prefix. Mounting a
     router at `/api/reservations` behind `requirePlugin` would answer 404 to every reservation call
     while the plugin is off, so these routes are registered one by one:
     - `/api/reservations/:id/weather-alerts` (`weather-alerts`);
     - `/api/properties/:id/tariff-recipe/*` (`tariff-recipes`);
     - `/api/reservations/:id/gate-access`, `/api/dashboard/gate-keys` and
       `/api/settings/gate-connector[/secrets]` (`gate-access`).
   - The paths stay **the current ones**, because some are external contracts: `/public/v1/gate` is
     read by Sowel, and `/api/google-calendar/oauth/callback` is registered in the Google console.
   - `ctx.reception([{ method, re }])` adds allowlist entries for the reception role.
     `enforceRoleAccess` reads them next to its own list. An entry of an inactive plugin still ends
     in the route's 404.
6. **Tables** — `ctx.migrations([{ name, up(db) }])`:
   - Migrations run in order, **for an installed plugin only**: at boot, and at install time before the
     plugin becomes active.
   - Each migration is recorded in the existing `migrations` ledger as `plugin:<id>:<name>`, and runs
     once.
   - Every `up` must be idempotent (`CREATE TABLE IF NOT EXISTS`). On Solio's database the tables
     already exist, so the migrations are no-ops there.
   - A plugin creates **its own tables only**. It never adds a column to a core table in this phase. The
     recipe columns already on `properties` and `pricing_rules` stay declared by the core, which reads
     them for pricing.
7. **Settings** — `ctx.settings.declare([{ key, secret?, default? }])`, then `ctx.settings.get(key)` and
   `ctx.settings.set(key, value)`:
   - Values live in `plugin_settings` (§5). A secret is encrypted with the same AES-256-GCM helper and
     key as `app_settings`.
   - The generic endpoints `GET/PUT /api/plugins/:id/settings` read and write the declared keys. A
     secret is never sent back to the client: it reads `{ <key>Set: true|false }`. On a write, an empty
     draft keeps the stored value, and `null` clears it, as in the rest of the settings. An undeclared
     key → 400 `UNKNOWN_SETTING`.
   - *Reading of 2026-11-04 (audit R22-P1, R22-P2):* an object or a list on a write → 400 `INVALID_SETTING` with
     « Valeur invalide. », nothing of the request stored and no validator called: it used to overwrite a secret with
     `[object Object]`, or throw after half the write. Strings, numbers and booleans stay accepted. A secret's draft of
     spaces keeps the stored value, as `''` does; only `null` clears it. The plugin admin routes hold the same line, each
     with its own existing 400: `hourly-resources` (cards, repeated `reservationId`), `school-holidays` (`label`),
     `tariff-recipes` (`recipeId`, journal), `accounting-export` (accounts, rates, `platforms` entries are objects), `neat`
     (credentials, margin: `SETTINGS_INVALID`). Tests: `tests/plugin-settings-input-shape.unit.test.js`,
     `tests/plugin-admin-input-shape.unit.test.js`.
   - *Reading of 2026-11-05 (audit R23-P1):* a secret takes a string or `null`, and a key with a validator takes no boolean:
     400 `INVALID_SETTING` « Valeur invalide. », nothing written, no validator called. `{apiKey:true}` used to replace the
     key with `true`, and `Number(true)` passed the numeric validators. A key with no validator keeps its reading.
   - The Météo-France card of Intégrations writes its key there. It has no Save of its own: the
     page's bar saves it, like the Neat card.
8. **Scheduled jobs** — `ctx.jobs.every({ name, intervalMs, bootDelayMs, run })`:
   - The core runs `run` on its interval **only while the plugin is active**, with the phase 0 wrapper.
   - An error is caught and logged with `[plugin:<id>:<name>]`.
   - The job's intervals and boot delays stay what they are today:

     | Job | Interval | Boot delay |
     |---|---|---|
     | school holidays | 1 h | 60 s |
     | Google | 15 min | 130 s |
     | recipes horizon | 1 day | 140 s |
     | gate stale read | 1 h | 160 s |
9. **Events** — `ctx.events.on(name, handler)`:
   - The core emits these events after the write is committed:

     | Event | Payload | Emitted by the core instead of today's direct calls |
     |---|---|---|
     | `reservation.created` | `{ reservationId }` | reservation create, devis conversion (by hand, or by the payment of its link) |
     | `reservation.updated` | `{ reservationId }` | reservation update, iCal date-drift approval |
     | `reservation.cancelled` | `{ reservationId }` | cancellation, iCal cancellation approval |
     | `reservation.deleted` | `{ reservationId }` | reservation delete |
     | `ical.imported` | `{ created, updated, removed }` | iCal import that changed at least one booking |

   - A handler runs only while its plugin is active. It runs asynchronously, after the response, and
     never delays or fails the write that emitted it. Its errors are caught and logged per plugin.
   - Neat's own direct calls (`kickPass`) stay as they are: Neat moves in phase 3. The bus is built so
     that Neat can subscribe to the same events then.
10. **Email variables** — `ctx.emailContext({ tokens, flags, build(reservationId) })`:
    - `tokens` lists the variables the plugin adds, with a label for each (`gateAccessCode`,
      `gateAccessUrl`), and `flags` its conditions (`hasGateAccess`). `build` returns
      `{ tokens, flags }`.
    - The email context builder merges `build()` from **active** plugins only. An inactive plugin's
      variables render empty, and its `{{#if}}` blocks read false.
    - *(2026-11-09, specs/guest-app/guest-app.md rule 9bis b.)* A token or a flag may name the e-mails it belongs to,
      `in: ['j7', 'j2']` — the sections of the core catalogue's own `in` — and the template editor offers its chip
      in those e-mails only (still everywhere it is already used); without `in` it is offered in every e-mail.
    - The four email paths (preview, auto-send, guest sequence, manual send) all go through the builder,
      so they no longer call gate code.
11. **Core services** — what a plugin needs of the core, in one reviewed place:
    - `ctx.core` (`plugins/sdk/coreServices.js`), the running app's services: a reservation with its
      details, the company address, the public URL, push sending, the text formatters;
    - the server SDK (`plugins/sdk/index.js`), for plugin files: the same `core`, core models bound to
      a given database (properties, closures, the tariff change journal — the recipe model runs on
      `ctx.db` in production and on an in-memory database in tests), the pricing and public-holiday
      helpers, the admin role, the public-API rate limit and the `.env.local` secrets.

    `ctx.db` is the database handle. The plugin's own models write its own tables through it, and may
    read core tables (Google reads the stays it pushes; the gate reads the stays it keys). A write to
    a core table goes through a core model. `ctx.log` prefixes `[plugin:<id>]`. Three more hooks:
    `ctx.onInstall(fn)` runs after an install's migrations, `ctx.onBoot(fn)` at every boot while
    installed, and `ctx.sasData(fn)` adds a block to the SAS payload (rule 17).
12. **Data erasure** — `ctx.data({ tables, describe(), purge(db) })`:
    - `describe()` returns what would be erased, as lines of `{ label, count }`, e.g. « 34 périodes de
      vacances ».
    - `purge` erases the plugin's data in one transaction:
      - it drops its tables;
      - it deletes its `plugin_settings` rows;
      - it deletes its `plugin:<id>:*` ledger rows, so a reinstall starts clean;
      - it runs any extra clean-up the plugin needs (rule 20).

> 2026-10-19 (SDK 1.4.0, `specs/planning/shell-and-home-day-first.md` rule 9): `ctx.attention({ key, rank,
> handler, summarize })` declares a subject of the home's « À traiter »; the client SDK exports
> `AttentionCard`, and a `dashboard.alerts(.urgent)` contribution receives the server's `attention`.

> 2026-10-28 (SDK 2.9.0, `specs/accounting/reconciliation-assisted-matching.md`): the SDK gains
> - client export `FilterChip` (an active-filter chip, Escape and close button);
> - server `ctx.paymentDeadlineDecorator(rows => rows)` — decorates, or drops, the rows of the home's « Échéances »
>   card while the plugin is live; one per plugin, a throwing decorator changes nothing (rule 22 of that spec);
> - the event `platform-penalty.changed` `{ reservationId }`, emitted after a platform penalty is declared or removed;
> - core module `platformPenaltiesModel` (`buildModel`, `listFor`, `listByDate`, `findById`, `insert`, `remove`, `totalFor`),
>   and `installmentsModel.markUnpaid` (« Défaire » of the bank reconciliation);
> - client export `PlatformPenaltyDialog` (the penalty dialog a plugin opens from a reconciliation gap).

_Added 2026-10-19 (SDK 1.5.0)_ — **Setup state** — `ctx.setupStatus(() => null | '<what is missing>')`:
the plugin says, from its own settings and without any remote call, what it still lacks; the Plugins
page shows « Actif · <what> » and « Configurer » (`specs/plugins/plugins-phase-0-foundation.md` rule 25).
Optional: a plugin that declares nothing reads « Actif ».

### 3.C What `contributes` offers — client extension points

13. A client module contributes to **named slots**. The core renders `<Slot name="…" />` where the
    phase 0 code had a `PluginGate` or a `usePlugin` branch, and the slot renders the contributions of
    active plugins only. The slots of this phase:

    | Slot | Where | Filled by |
    |---|---|---|
    | `routes` | `App.jsx` `<Routes>` | school-holidays (`/school-holidays`), tariff-recipes (`/parametres/recettes`) |
    | `settings.menu` | settings menu, after the entry named by `after` | tariff-recipes (Recettes tarifaires) |
    | `settings.integrations` | the sections of a plugin's page in Paramètres › Plugins (`tabLabel?` unused, `keywords?`, `appliedAtOnce?` — specs/plugins/plugins-list-detail.md rules 5, 9; amended 2026-12-19), plus the slot `property.platforms` (the plugin's identifier field in the property sheet, rule 16) | google-calendar, weather-alerts, gate-access |
    | `dashboard.alerts.urgent` | Dashboard alert stack, under the payment deadlines | gate-access (keys) |
    | `dashboard.alerts` | Dashboard alert stack, under the new iCal reservations | tariff-recipes (runs) |
    | `reservation.cards` | reservation page, after the finance section | gate-access, guest-app (« Lien Mon séjour ») |
    | `reservation.barActions` | icons of the fiche's page bar, each opening its `Dialog` (`reservationId`, `onClose`, `heldReason`: why nothing may be written now, `onChanged`: re-read the fiche). With `load(reservationId)` the icon shows only while it answers truthy, and hides when it fails (2026-12-28) | guest-app (QR Mon séjour, Prise VE) |
    | `dashboard.status` | home, under the day strip, for admin and reception, whatever the day lists do (2026-12-28) | guest-app (Prise VE) |
    | `options.fields`, `resources.fields` | option and resource editors; with `section: { title }` a section of its own, saved after the core row (rule 49) | hourly-resources (`resources.fields`), guest-app |
    | `nav.items` | the side menu's top level, after the entry named by `after` (rule 49); with `topBar: true`, an icon of the top bar instead (specs/planning/shell-and-home-day-first.md rule 27, 2026-12-31; an older core ignores the flag and keeps the menu row) | guest-app (Commandes clients; Studio de l'appli, `topBar`) |
    | `offers.menu` | the « Offres » group of the side menu: `{ key, path, label, order }`, ranked by `order`; the group is shown iff one entry passes `canSeeRoute` (SDK 2.79.0, specs/plugins/offers-menu.md) | gift-vouchers, promo-codes |
    | `sas.arrival.steps` | SAS dialog, just before the recap | weather-alerts |
    | `sas.portal` | the SAS « Portail » step, when the SAS data says the plugin holds a key (rule 17). A contribution with `leadsStep: { title }` takes the whole step and its title while its plugin's SAS data says `available`, the others handed to it as `gateStep` (specs/guest-app/guest-app.md rule 9bis, 2026-11-06) | gate-access, guest-app (`leadsStep`) |
    | `sas.card` | under « CB » in the stay SAS, for each amount to collect, while the plugin's SAS data carries `card`; its `'pending'` status holds the commit (specs/sas/sas-card-opens-tap-to-pay.md rule 10, 2026-12-30) | online-payment |
    | `calendar.dayMarkers` | month view, week view, property pricing calendar, their legends | school-holidays |
    | `closures.tabs` | a section of « Fermetures & absences », after « Fermetures » and « Absences » (`specs/pricing/closures-absences-split.md`) | school-holidays |
    | `property.tariff` | pricing seasons page | tariff-recipes (the recipe card) |
    | ~~`emailTemplates.tokens`~~ | _(removed 2026-10-04: the editor reads `GET /api/email-templates/plugin-variables`, built from the server's `ctx.emailContext` declarations of the live plugins, so a token and its label are declared once)_ | — |

    The season badge (« recette · … » / « Manuelle ») and the recipe banner and column of the property
    tariff tab stay core: they display core data (`seasonKey`, the extra-guest fields) and only ask
    whether the plugin is active, as phase 0 does for the seven other plugins. The core may ask that
    question; it never imports plugin code.

    > **2026-10-23 (review of inte/plugins):** a contribution is identified by `pluginId:key`, never by
    > `key` alone: two plugins contributing the same `key` to `calendar.dayMarkers` both draw their dots.

14. A contribution is a lazily loaded React component (`React.lazy`). A plugin's code is only downloaded
    by the browser when one of its slots renders. The order inside a slot is declared by the
    contribution's `order`. A slot that needs data rather than markup takes a plain function:
    `load()` for the calendar markers (it returns `markersFor(dateStr)` → `[{ key, color, title }]`) and
    `load({ reservationId })` + `isShown(data)` for a SAS step. The core only draws dots and steps.
15. The phase 0 route guard (`ROUTE_PLUGINS`, `pluginRoute`, the redirect of a hidden URL) now reads the
    routes contributed by modules. Hand-written entries remain only for the seven plugins without a
    module.
16. The client SDK (`client/src/plugins/sdk/`) re-exports what a plugin may use: `api` (the HTTP
    client), `useAuth`, `usePlugin`, the dialogs and toasts, the generic components (`PageActionBar`,
    `StatusBadge`, `EmptyState`, `ConfirmDialog`, `FormDialog`, `LoadingState`, `ErrorAlert`,
    `SummaryItem`, `MaskedTextField`, `SecretRevealField`, `SasKeypadCode`, and since SDK 2.3.0
    `IntakeBanner` — specs/platforms/airbnb-mail-intake.md §4.1) and `displayDate`. The HTTP
    wrappers of the five plugins stay in the core `api.js` in this phase; they move with the plugin
    bundles in phase 4.

> 2026-10-28 — SDK 2.12.0 (audit fixes, `specs/platforms/airbnb-mail-intake.md` rules 22–23): `sdk.mailbox.readMailsFrom`
> keeps only mails whose header From address equals `sender`, returns `authenticated` / `authReason` (DKIM pass in the
> Authentication-Results of the mailbox's own server, found by `trustedAuthservId` or the provider's default name;
> `allowedDomains`), requires TLS, and pins the IMAP host to the SMTP server's domain itself; new
> `sdk.mailbox.resolveImapHost(smtpHost, configured)`; a setting may be declared `supportLocked`. Both intake plugins
> declare `^2.12.0`.
>
> 2026-10-28 — SDK 2.11.0 (`specs/plugins/plugin-removal-resilience.md` rule 17): `ctx.onActivate(fn)` — runs in the
> background each time a plugin goes from off to live: activated (Plugins API or reconciler), installed (after its
> install hooks, once the whole install committed), or turned live by the licence (a plan upgrade, the row already
> enabled; re-read after every provisioning pass). Never at boot. The bus drops events while a plugin is off, so the
> plugin recovers from its own data here; `google-vacation-rentals` 1.0.2 (`sdk ^2.11.0`) re-sends everything to Google.

> 2026-10-28 — SDK 2.10.0 (VAT optional mode): `coreModule('vatRegimeModel')` — `forRow(db, row)` and
> `rateForRow(db, row)` answer the VAT regime and rate of one sale (`specs/accounting/vat-optional-mode.md` rule 8).
> `accounting-export` reads them per reservation instead of the global rate and declares `^2.10.0`. No
> removal: `publicPaymentMode#globalVatRate` stays, answering the rate in force today.

> 2026-10-28 — SDK 2.8.0 (`specs/options/options-resources-ux.md` rule 19): `ctx.resourceCatalogueLines(build)` —
> `build(resource, { properties }) → { lines?: [{ label, value }], footer?: string } | null`, synchronous,
> called only while the plugin is live; the hourly plugin shows its evening / external rates, free first
> hour and schedule on the resource card (hourly-resources 1.3.0, `sdk ^2.8.0`, `guestflow >=3.18.0`: the
> host bricks it needs ship in the same core build). No `coreModule` change.

> 2026-10-27 — SDK 2.7.0 (spec review): `ctx.core.reservations.update(id, patch, { label, client })` takes
> the guest's find-or-create payload and creates the client in the same transaction as the update, so a
> fiche the core refuses leaves no orphan client (`specs/platforms/airbnb-mail-intake.md` rule 21,
> `gites-de-france-mail-intake.md` rule 19, `booking-extranet-intake.md` rule 32); the result then carries
> `clientId`. No `coreModule` change.

> 2026-10-27 — SDK 2.6.0 (audit fixes): `coreModule('installmentsModel')` (the installment plan read by
> the bank reconciliation, `specs/accounting/qonto-bank-reconciliation.md` rule 45); `platformNameFormat` gains
> `isRelayChannel`, `setRelayChannels`, `platformReviewWhere`, `setPlatformReviewWhere`,
> `refreshGuestContactChannels` and `platformsModel` gains `guestContactById`, `setRelaysGuestEmail`,
> `setReviewWhere`, `refreshGuestContactChannels` (`specs/platforms/platform-settings-relay-and-review.md`);
> `ctx.pushChannel({ key, label })` lets a plugin declare its push channel. Recorded in
> `coreModuleHistory.json`.

> 2026-10-27 — SDK 2.5.0 (master v3.18.0 merged into `inte/plugins`): `coreModule('platformNameFormat')`
> gains `isChoreFreeChannel` / `setChoreFreeChannels` / `refreshChoreFreeChannels`
> (`specs/platforms/airbnb-no-checkout-chores.md` rule 8); `coreModule('platformsModel')` gains `choreFreeIds`,
> `setForbidsGuestChores`, `refreshChoreFreeChannels`; `propertiesModel` gains `setPlatformCleaningFees`
> (`specs/pricing/tariff-recipe-platform-cleaning-fee.md`). `sas` 1.6.0 and `tariff-recipes` 1.3.0 require it.
> `coreModule('installmentPlan')` (`utils/installmentPlan.js`, `specs/payments/direct-installments.md` rule 39) also
> ships in 2.5.0: #794 added it without the SDK bump, while `accounting-export` kept `^2.0.0` — fixed at the
> 2026-10-27 audit, `accounting-export` 1.0.13 declares `^2.5.0`. Since then `server/src/plugins/sdk/coreModuleHistory.json`
> records what each SDK minor added to `coreModule()` (2.1.0 `departureSasPlan`, 2.4.0 `directQuote`, 2.5.0
> `installmentPlan` and the chore-free / `setPlatformCleaningFees` names), and
> `tests/plugins-sdk-core-module-floor.unit.test.js` refuses a plugin that calls a module or a name newer than
> the floor of its `sdk` range, or a contract module the history does not date.

> 2026-12-30 — `ctx.staySpokenFor((reservationId) => boolean)` (`specs/platforms/mail-intake-on-ical-arrival.md` rule 8): the
> plugin already speaks of that fiche, so the home's « Réservations à compléter » leaves it out. Synchronous, one per plugin.

> 2026-10-26 — SDK 2.4.0 (`specs/site/google-vacation-rentals-feed.md` rule 12): `ctx.events.emit(name, payload)`
> lets a plugin announce `pricing.changed`, and only that event; `coreModule('directQuote')` exposes the
> website's quote (`utils/directQuote.js`), shared by website-booking and google-vacation-rentals.

> 2026-10-19 — `dashboard.alerts` / `dashboard.alerts.urgent` since SDK 1.4.0
> (`specs/planning/shell-and-home-day-first.md` rules 9, 22): the home no longer drops these slots in place.
> A contribution whose `key` the plugin also declared server-side with `ctx.attention` is drawn as a
> pinned card or an « À traiter » row and receives the server's `attention`; a contribution whose key
> the server did not declare — a package built for SDK < 1.4.0, which knows nothing of
> `ctx.attention` — is rendered as before, in card mode under the pinned subjects, with no prop.

### 3.D Behaviour changes that come with the move

17. **The portal code belongs to the SAS, not to Sowel.**
    - The keypad code of the property (`portalCode`, Établissement) is a SAS fact. The SAS spec owns it.
    - Its field in Établissement is shown when **`sas`** is active, instead of `gate-access` in phase 0.
    - The SAS « Portail » step shows when the keypad code is filled **or** `gate-access` has a key for
      the stay. The SAS payload says the latter as `pluginData['gate-access'].available`, filled only
      while the plugin is live. The Sowel QR code and link are the gate-access contribution inside
      that step (slot `sas.portal`), with the keypad code as its fallback.
    - A customer without Sowel who types a keypad code now sees it in the arrival SAS. In phase 0 it was
      hidden.
18. **The gate connector secrets are created when the plugin is installed**, and at boot only if it is
    installed. A new customer who never installs `gate-access` has no connector keys. The keys stay in
    `server/.env.local`, where Sowel's configuration was copied from. Erasing the plugin's data does not
    rotate them.
19. **The Google connection message.** After the Google consent screen, the callback redirects to
    `/settings/integrations?google=<result>`, the page that shows the message. Today it redirects to
    `/settings?google=…`, whose redirect to Établissement drops the query string (confirmed in the code:
    the `<Navigate>` of `/settings` carries no search, and the message is read by the Intégrations
    card only).
20. **What « Effacer aussi ses données » erases, plugin by plugin:**

    | Plugin | Erased | Kept |
    |---|---|---|
    | `weather-alerts` | vigilance cache; the Météo-France key | — |
    | `school-holidays` | the holiday periods; sync state | — |
    | `google-calendar` | the connection (refresh token, calendar, sync state) | events already written in the Google calendar (outside GuestFlow) |
    | `tariff-recipes` | run history; the recipe attachment of each property (`tariffRecipeId`, `tariffRecipeVersion`); the `seasonKey` tag of seasons | every season, price, closure and welcome-pack cost: the seasons become manual (« Manuelle ») |
    | `gate-access` | key results and connector state | the keypad code (SAS, rule 17); the connector keys in `.env.local` (rule 18) |

    **Money never moves** (phase 0 rule 7). No erasure changes a price, a payment, a balance or an
    accounting entry. The tariff change journal is core data: it is never erased.

### 3.E Uninstall with erasure — the Plugins page

21. In the detail of an installed plugin that has a module (the five), above « Désinstaller », a
    checkbox **« Effacer aussi ses données »**, unticked by default.
    - **Unticked:** the phase 0 note, now shown as soon as the detail opens: « Données conservées. »
    - **Ticked:** the note is replaced by « Seront effacés : » followed by the server's list (rule 12),
      e.g. « 34 périodes de vacances · l'état de synchronisation ». The note ends with « C'est
      définitif. », and the confirm button turns red with the label « Désinstaller et effacer ».
22. The seven plugins without a module show no checkbox. Their data is always kept, as in phase 0.
23. Erasure obeys the refusals of phase 0 rule 8. No refusal applies to the five plugins of this phase.
24. A reinstall after erasure runs the plugin's migrations again, so the tables come back empty. The
    reinstalled plugin starts like a new install:
    - `school-holidays` syncs from education.gouv at once (rule 26);
    - `google-calendar` asks to reconnect;
    - `weather-alerts` asks for its key.

### 3.F Existing databases, new customers

25. **Existing database (Solio):**
    - Tables are unchanged. The plugins' migrations only find tables that already exist.
    - *(Retired 2026-12-18 — the one-shot copy `plugin_settings_from_app_settings_v1` of the Météo-France key and the eight Google fields has run in production, and the old `app_settings` columns are dropped; specs/tech/prune-run-migrations.md.)*
    - Nothing is visible to the user; Google stays connected and weather keeps its key.
26. **New database:** the five plugins' tables no longer come from `schema.sql` or `database.js`. They
    appear when the plugin is installed.
    - The 15 hard-coded school-holiday periods (2024–2027) are dropped. Installing `school-holidays`
      runs a sync at once, which fetches 24 months from education.gouv (rule 27).
    - If that first sync fails (offline), the tab shows the existing sync banner with its error, and
      manual entry works.

27. **The school-holiday sync reads the dataset as it is published** — found while checking rule 26:
    until now a sync imported the summer only, and Solio's calendar held its periods from the
    hard-coded seed.
    - **Every period:** the dataset marks most periods `population = "-"` (the same dates for
      everyone) and only splits `"Élèves"` from staff when they differ. Both are kept.
    - **Paris days:** the dataset gives instants. A period starts on the Paris day of `start_date`
      (the UTC date of `2026-10-16T22:00:00+00:00` is the Friday before the holidays), and ends the day
      before the Paris day of `end_date`, when classes resume. A single-day entry (a bridge, « Début des
      vacances d'été ») ends the day it starts.
    - **Hand-typed twins:** a manual period (never locked) is adopted instead of duplicated when its
      label matches, or when it names the same season (Toussaint, Noël, Hiver, Printemps, Pâques,
      Ascension, Été) and its dates overlap in at least one zone. The official label and dates replace
      the typed ones. A period already imported is updated in place and adopts nothing: a leftover
      manual row stays, for the operator to delete.

28. *(Added 2026-10-28, audit finding F8, SDK 2.13.0.)* **A plugin's client is validated like the client
    dialog's.** `ctx.core.clients.findOrCreate` / `update` and the `client` of `ctx.core.reservations.update`
    apply `validateClientPayload`: one e-mail address (no comma, semicolon, angle bracket or quote), a phone of
    8-15 digits. An invalid payload throws an error with `code: 'INVALID_CLIENT'`; inside `reservations.update`
    it rolls the transaction back and answers `{ status: 400, body: { error, code: 'INVALID_CLIENT' } }`. The new
    option `reuseByEmail` (default `true`) lets a plugin refuse to attach to an existing client holding the
    e-mail (the Gîtes de France intake sets it from the sender check). The core's and the client's `isValidEmail` are stricter for
    the same reason (client test `validation.single-email.test.js`). The mailbox reader logs one line (message id and bytes read) for each part it skips over 256 KB. Test: `server/src/tests/plugin-client-validation.unit.test.js`.

29. *(Added 2026-10-29, audit round 2, N2, SDK 2.14.0.)* **The client SDK exports `Contribution`.** A plugin
    component that mounts another plugin's contributed `Component` itself (the SAS dialog's plugin steps) wraps
    it in `<Contribution pluginId>`: the same error boundary and `Suspense` as `<Slot>` (phase 4 rule 39, 44).
    The `sas` plugin needs it, so its manifest asks for `sdk ^2.14.0`. Test: `Contribution.isolation.test.jsx`.
30. *(Added 2026-10-29, audit round 3, external N5, SDK 2.15.0.)* **`sdk.mailbox.readMailsFrom` takes `seen`,
    `onMail` and `limit`.** Additive options (a MINOR bump): `seen(messageId)` skips a known mail before its
    body is downloaded, `onMail(mail)` receives each mail as it is read (the function then returns `[]`) and an
    oversized part arrives as `{ skipped: 'tooLarge', text: '' }`, `limit` (default 200) caps the bodies
    downloaded per call, newest first — the returned array is newest first too. Without `onMail` the array is
    returned as before, the oversized mail left out. The injected `readMails` of the intake plugins therefore takes
    `(config, { seen, onMail, limit })`. Tests: `tests/mail-reader-flood.unit.test.js`.
31. *(Added 2026-10-29, audit round 3, N-0, SDK 2.15.0.)* **`sdk.manifestVersion(__dirname)`** returns the
    running plugin's version, from the manifest in the plugin folder (source tree) or one level up (package).
    Test: `plugin-built-package-manifest.unit.test.js`.
32. *(Added 2026-10-29, review of PR #865, SDK 2.15.0.)* **`readMailsFrom` caps only the unauthenticated mails**
    (`limit`), fetches envelopes in bulk (500 UIDs per request, `client.fetch`), and delivers the DKIM-verified
    mails first. `manifestVersion` is cached per folder and throws a clear error when no manifest is found.
    Tests: `mail-reader-flood.unit.test.js`, `plugin-built-package-manifest.unit.test.js`.
33. *(Added 2026-10-29, audit round 4, external N1 and N2, SDK 2.16.0.)* **`readMailsFrom` takes `onCap` and
    shares the cap on an unverifiable mailbox.** `onCap({ notRead, limit })` is called when the cap left
    unauthenticated mails unread (a MINOR bump). When no `authserv-id` is trusted the cap reads the newest half
    and the oldest half of the unread mails instead of the newest only (`gites-de-france-mail-intake.md` and
    `airbnb-mail-intake.md` rule 32). `verifyDkim` lets the FIRST `Authentication-Results` header of the trusted `authserv-id` decide, tokenizes
    only it and refuses the verification when it is over 4 KB (`oversized-authentication-results`, never falling
    through to a header below); the envelope batch yields to the event loop every 25 mails. Tests: `mail-reader-unverifiable.unit.test.js`.
34. *(Added 2026-10-30, audit round 5, SDK 2.17.0.)* **A setting can be declared `internal`.**
    `{ key, internal: true }` is the plugin's own bookkeeping (a counter, a last-run stamp): `PUT
    /api/plugins/:id/settings` refuses a body naming it with 400 `{ error: 'INTERNAL_SETTING', keys }` and writes
    nothing of that request, `GET` leaves it out, and the plugin still reads and writes it through `ctx.settings`
    (a MINOR bump; a plugin that declares one asks for `sdk ^2.17.0`). `airbnb-intake` and
    `gites-de-france-intake` declare `lastRunAt`, `unreadMails` and `unreadStreak` that way: an operator
    (or a script holding an admin session) could set the unread counter shown on the home. Test:
    `plugin-internal-settings.unit.test.js`.
35. *(Added 2026-10-30, specs/payments/payment-link-lifecycle.md rule 16, SDK 2.18.0.)* **`paymentPollRunner` exports
    `runLinkLifecycle`.** The lifecycle pass of the payment links (lapse, withdraw, deactivate-then-read, last
    look) is core code; the `online-payment` plugin runs it from its `payment-link-lifecycle` job every 15
    minutes. A MINOR bump (a name added to `coreModules.json`, recorded under 2.18.0 in
    `coreModuleHistory.json`); `online-payment` 1.5.0 asks for `sdk ^2.18.0`. Test:
    `plugins/online-payment/tests/payment-link-lifecycle-job.unit.test.js`.
36. *(Added 2026-11-02, specs/payments/payment-schedule-and-cancellation.md rule 55, SDK 2.19.0.)* **`coreModule('storedMoneySplit')`
    hands the stored-money split of an encaissement** (`buildPerLineData`, `splitByDestination`,
    `storedMoneyCollected`, `storedMoneyBucketTtcs`, `storedMoneyBuckets`). The split moved from the
    `accounting-export` plugin to the core (`utils/storedMoneySplit.js`) because the cancellation reverses a legacy
    acompte on the very buckets the export credited it on, and a bare install without the plugin cancels too. A MINOR
    bump (a name added to `coreModules.json`, recorded under 2.19.0 in `coreModuleHistory.json`); `accounting-export`
    1.0.23 asks for `sdk ^2.19.0`. Test: `plugin-core-hardening-floor.unit.test.js`.
37. *(Added 2026-11-02, specs/tech/reservations-backend-mvc.md rule 13, SDK 2.20.0.)* **`coreModule('stayDates')` hands
    the date window of every entered date** — [today − 5 years, today + 5 years], the Europe/Paris day: the messages
    (`DATE_INVALID_MESSAGE`, `ENTRY_DATE_INVALID_MESSAGE`, `HORIZON_MESSAGE`, `PAST_HORIZON_MESSAGE`,
    `ITEM_OUTSIDE_STAY_MESSAGE`, `ORDER_MESSAGE`, `TOO_LONG_MESSAGE`), the constants (`INVALID_STAY_DATES`,
    `MAX_HORIZON_YEARS`, `MAX_STAY_NIGHTS`) and the helpers (`isRealIsoDay`, `horizonStart`, `horizonEnd`,
    `dateBeforeHorizon`, `dateBeyondHorizon`, `dateWindowMessage`, `entryDateMessage`, `rangesWindowMessage`,
    `stayDatesRefusal`, `stayDatesRefusalBody`, `stayItemDatesRefusal`). A plugin judges the dates its own routes
    take with them, so a plugin date is refused with the same message as a core one, and a value its row already
    stores is never re-judged. A MINOR bump (a module added to `coreModules.json`, recorded under 2.20.0 in
    `coreModuleHistory.json`); `linen` 1.2.2, `school-holidays` 1.0.5 and `hourly-resources` 1.3.4 ask for
    `sdk ^2.20.0`. The tariff recipes are not a consumer: they reach the guard through the core's
    `addPricingRule` / `updatePricingRule`. Tests: `plugins-sdk-core-module-floor.unit.test.js`, linen
    `laundry-date-window`, school-holidays `school-holidays-date-window`, hourly-resources
    `resource-bookings-date-window`.
    *Added 2026-11-03 (audit R20-P1):* `online-payment` 1.5.2 is a fourth consumer (its reconciliation start
    date) and asks for `sdk ^2.20.0`; the client SDK's `guestflow/sdk/ui` gains `DateField`, `useServerToday` and
    `dateWindowMessage` in the same, still unreleased 2.20.0, for the « Rapprochement bancaire » card the console
    renders too. Test: online-payment `reconciliation-start-date-window`.
38. *(Added 2026-11-03, audit R20, E20-1, SDK 2.21.0.)* **`ctx.core.reservations.updateBody(id)` hands the stored
    reservation as the fiche's PUT body** — the very body `ctx.core.reservations.update` spreads a patch over
    (`utils/reservationUpdateBody.js` `toUpdateBody`, the auto-enabled options left out), or `null` for an unknown id
    or a devis. A plugin that rewrites one of the line lists (`options`, `customOptions`, `offeredOptionIds`,
    `resources`) starts from these lines instead of copying the fiche's details by hand: the Airbnb and Gîtes de France
    intakes rebuilt `options` as `{ optionId, quantity, inComplement }` and dropped a planning card's `cardOccurrences`
    and `cardPersons`, so applying a mail turned two planned breakfasts for 3 covers into 6 portions « à planifier ».
    A MINOR bump (an entry point added to `ctx.core`); `airbnb-intake` 1.1.6 and `gites-de-france-intake` 1.4.8 ask
    for `sdk ^2.21.0`. `booking-intake` sends no line list and is unchanged. `sdk/testing` exports
    `withStoredUpdateBody(deps)`, the suites' double of it built on their own `getReservation` through `toUpdateBody`.
    Tests: `plugins-sdk-update-body.unit.test.js` (the body, `null`, the sweep of the plugins writing a line list,
    and — review of PR #942, 2026-11-03 — through the real core, an engine-added line (`options.autoEnabled = 1`) left
    out of `options`, its « dans le complément » choice kept in `autoOptionsInComplement`, never doubled by `update`),
    `airbnb-intake/tests/card-lines-real-core.unit.test.js`, `gites-de-france-intake/tests/card-lines-real-core.unit.test.js`.
39. *(Added 2026-11-03, audit R21-P1 and C4, SDK 2.21.0.)* **`sas` 1.7.6 asks for `sdk ^2.21.0`.** Its draft sends
    `{ optionId, persons }` for a non-card per-person sale ([non-card-option-served-persons.md](../options/non-card-option-served-persons.md)
    rule 12), and a core before that SDK reads this as « no units » and drops the sale in silence. It is a change of
    contract rather than a hardening, read as [plugins-phase-4-registry.md](plugins-phase-4-registry.md) rules 51 and 54
    by extension. In the other direction, the core still reads the former `{ optionId, units }` (rule 28 of the same
    spec). The sale draft lives on the client, which the hardening scan skips, so the row recognises `soldOptions`, its
    server end. Test: `plugin-core-hardening-floor.unit.test.js`.
40. *(Added 2026-11-05, audit R24 public finding 1, SDK 2.22.0.)* **`coreModule('blockedDates').stayTimesRefused(stay)`
    judges the visitor's own arrival and departure times** against the neighbouring stays and the closures: the back
    office's `reservationsModel.validateAvailability` with those times and the nights they take
    (`getNightBlocksFromTimes`), a time not sent read as the property's default. `website-booking` 1.8.12 asks for
    `sdk ^2.22.0` and calls it on `/quote` and `/booking-requests`; the core's public `pay` calls it too
    ([public-api.md](../site/public-api.md) rule 24, [public-online-payment.md](../site/public-online-payment.md) rule 17). A MINOR bump
    (a name added to a core module); on an older core the plugin would load and throw on its first quote, hence the
    floor. Tests: `plugin-core-hardening-floor.unit.test.js`, `plugins-sdk-core-module-floor.unit.test.js`.
41. *(Added 2026-11-05, [accounting-synthesis.md](https://github.com/adn-dev-adrien/guestflow-plugin-accounting-export/blob/main/specs/accounting/accounting-synthesis.md) rules 7-9, SDK 2.23.0.)* **`coreModule()` hands
    the accounting synthesis the core's own finance readings**: `financeModel` (the stays' revenue of a window,
    `getSummary`, and the tourist-tax extraction's rows `getTouristTaxRows`, with `withTouristTaxInTotal` listed in the
    contract since 2026-11-06, V2-8), `financeDashboardModel` (`lastYearRange`, the one reading of
    « comparable with last year », extracted from the dashboard's figures, which call it too), `financeWindow` (the
    custom window's refusals), `fiscalYear` and `yearOverYear`; `vatRegimeModel` gains `regimesDuring` (the regimes in
    force during a window, accounting-synthesis rule 35). The plugin never re-derives a figure another screen
    shows; it also reads `stayDates` (2.20.0) for the periods' date window. A MINOR bump (modules added to
    `coreModules.json`, recorded under 2.23.0 in `coreModuleHistory.json`); `accounting-export` 1.0.28 asks for
    `sdk ^2.23.0`. Tests: `plugins/accounting-export/tests/accounting-synthesis-books.unit.test.js`,
    `plugins-sdk-core-modules-contract.unit.test.js`, `plugins-sdk-core-module-floor.unit.test.js`,
    `plugin-core-hardening-floor.unit.test.js`.
42. *(Added 2026-11-09, [mixed-method-payments.md](../payments/mixed-method-payments.md) rules 26-28, 32, SDK 2.24.0.)*
    **`coreModule()` hands the plugins the payments split over several methods**: `paymentTenders`
    (`settlementFigures`, what one settlement put on the books, in the caisse and at the bank),
    `paymentSettlementsModel` (`buildModel`, the stay's settlements) and `paymentSettlementService`
    (`prepare`, `flippedParts`, `record`, the one writer). `accounting-export` 1.1.0 books a split payment
    settlement by settlement, `online-payment` 1.6.0 expects only its card, cheque and transfer lines at the
    bank, `sas` 1.8.0 records « Plusieurs moyens » at the check-in and the check-out; the three ask for
    `sdk ^2.24.0`. A MINOR bump (modules added to `coreModules.json`, recorded under 2.24.0 in
    `coreModuleHistory.json`). Tests: `plugin-core-hardening-floor.unit.test.js`,
    `plugins/accounting-export/tests/accounting-mixed-method-payments.unit.test.js`,
    `plugins/online-payment/tests/reconciliation-mixed-method-payments.unit.test.js`,
    `plugins/sas/tests/sas-mixed-method-payments.unit.test.js`.

43. *(Added 2026-11-05, specs/guest-app/guest-app.md rule 2, SDK 2.26.0.)* **`coreModule('stayWindow')` and
    `coreModule('encryption')`.** The stay window leaves `gate-access` for `utils/stayWindow.js`, so the guest app reads
    it without that plugin; `gate-access` 1.3.5 and `guest-app` 1.0.0 ask for `sdk ^2.26.0`. `encryption` holds the
    lodging's wifi password at rest. (The guest app's limiters, first added to `coreModule('rateLimiters')`, live in the
    plugin since 2026-11-09: the core keeps only generic extension points.) A MINOR bump (modules and names added to `coreModules.json`, recorded under 2.26.0 in `coreModuleHistory.json`). Tests:
    `stay-window.unit.test.js` (the moved gate-window suite, its assertions unchanged).
44. *(Added 2026-11-05, specs/guest-app/guest-app.md rules 23-25, SDK 2.26.0.)* **`coreModule('publicCatalogProjection')`,
    `coreModule('midStayExtrasWindow')` and three `pricing` names.** `toPublicOption` / `toPublicResource` and their
    helpers leave `website-booking` for `utils/publicCatalogProjection.js` (website-booking 1.8.14 re-exports them
    unchanged and asks for `^2.26.0`); `pricing` adds `applyFreeUnitsToLine`, `getApplicableOptions`,
    `getApplicableResources`, so the guest app's shop reads the catalogue the engine prices. Tests:
    `guest-app-sellable`, `guest-app-shop` and every website-booking projection suite.
45. *(Added 2026-11-05, specs/guest-app/guest-app.md rules 28-31 and 35, SDK 2.26.0.)* **`ctx.resourceScheduler(provider)` and
    `ctx.resourceHolds(fn)`.** One scheduler app-wide (`{ slotsForStay, validateSessions }`, declared by
    `hourly-resources` 1.5.0), read through `ctx.core.resourceScheduler()`, null unless its plugin is live; any plugin
    may declare one holds source, collected by `ctx.core.resourceHolds({ resourceId, from, to })` (a source that throws
    is logged and holds nothing) and shown as occupied by the planning, the SAS picker and outside bookings. A hold
    may carry `label`, the planning's words on the slot (« Commande client en attente de paiement »); without it
    `hourly-resources` reads « Créneau réservé, en attente ». A row of
    `plugin-core-hardening-floor.unit.test.js` makes a plugin calling them floor at `^2.26.0`. Tests:
    `resource-scheduler-hook.unit.test.js`, `guest-app-slots.unit.test.js`.
46. *(Added 2026-11-05, specs/guest-app/guest-app.md rules 15bis and 47-49, SDK 2.26.0.)* **`coreModule('safeFeedFetch')` and
    `coreModule('instancePaths')`.** The iCal import's public-only fetch (`fetchPublic`, `readCapped`,
    `FeedFetchError`) serves the guest app's Soliomap feed; `instancePaths` exposes `uploadsDir` for the studio's
    media. Tests: `guest-app-suggestion`, `guest-app-media`.
47. *(Added 2026-11-06, specs/guest-app/guest-app.md rules 24, 30, 33-36, SDK 2.26.0; generic since 2026-11-09.)*
    **`ctx.paymentBasket({ source, paid, labels? })`, `ctx.core.payments` and `coreModule('midStayOrderCommit')`.** A
    plugin bills its own basket (the guest app: an order) through a
    `complement` payment link: `ctx.core.payments.basketLink(reservationId, { source, ref, title, lines })` mints it at
    the lines' exact total, as a VAT basket at the stay's rate, for 30 minutes, never lapsed by the arrival;
    `refreshBasketLink(linkId)` reads it at the provider on demand and `withdrawBasketLink(linkId)` withdraws it like
    « Retirer le lien ». The link names its basket in the new `payment_links.basketJson` (`{ source, ref }`), so no
    reader of the stay's own buckets (stale links, settled links, the ledger's complement row) takes it for the stay's
    complement. When it is paid, on time or late, `applyPaidEffect` hands it to the live plugin that declared its
    `source` (one per source): `paid({ reservationId, ref, linkId, amountCents, paidDate, paidAt, providerPaymentId })`
    runs synchronously — whatever became of the stay, cancelled or deleted — and answers `{ effect }`, or `{ refundOwed: true, reason, refundCents? }`
    (`refundCents`: only that part of the payment is owed back) — the core then flags the link, writes
    « Remboursement à faire » in the stay's history and the ledger shows the row in the owner's words
    (`labels: { refundOne, refundMany }`, the guest app's « Commande client à rembourser »), else the core's neutral
    « Paiement en ligne à rembourser »; with no live owner the payment is `basket-unallocated` and the admin is
    alerted. The provider sees the origin `basket`. `midStayOrderCommit` prices an order by the
    fiche's own save played without writing (`priceOrder(reservationId, lines)`; its `pending` option was removed on 2026-11-13, an unpaid card order
    reserves nothing, guest-app rule 108) and writes it as mid-stay extras through `performUpdate`, a
    card order's money as a settled mid-stay note `{ source, ref }`, in one transaction with the plugin's own step
    (`commitOrder(reservationId, { source, ref, history: { field, label, text }, lines, paid?, within? })` — the
    caller names its order and writes the history entry in its own words; an order not named is refused before
    anything is written). A row of
    `plugin-core-hardening-floor.unit.test.js` makes a plugin calling them floor at `^2.26.0`. Tests:
    `payment-complement-link.unit.test.js`, `mid-stay-order-alias.unit.test.js` (the module is a thin alias over `extraSale` since C30, 2026-11-13; `commitOrder` answers `overpaidCents`, formerly `excessCents`), `guest-app-order-card`,
    `guest-app-order-note`. Reading of 2026-11-10 (audit R36-M-H1): the engine serves a per-person line at most
    max(1, party, the lodging's capacity) persons, so persons ordered beyond it were written and never billed. Both
    calls refuse such an order before anything is priced or written — `{ status: 409, body: { code:
    'ORDER_PERSONS_EXCEEDED', key, left } }` — for a per-person option whose persons (the stay's line, the pending lines
    and the order's) exceed the ceiling, and for a breakfast asking more persons than its line already serves (that
    line keeps its persons). Tests: `mid-stay-order-persons.unit.test.js`, `guest-app-order-persons`.
48. *(Added 2026-11-09, specs/guest-app/guest-app.md rules 47 and 52, plan step 50, SDK 2.26.0 — unreleased, recorded with the
    other guest-app entry points.)* **`ctx.webApp({ key, path?, host?, handler })` — a web app the plugin serves
    itself.** `path` is one segment of the plugin's own (`/studio`), answered on every host; `host()` is read on each
    request and claims every path of that hostname (the guest app on `sejour.domainesolio.com`); one of the two is
    required. The core's trees — `/api`, `/public`, `/uploads`, `/plugin-assets` — stay the core's on every host, and a
    `path` naming one of them, `/login` or `/assets` is refused at registration. `pluginLoader.mountWebApps(app)` sits
    before the favicon and the GuestFlow client, and reads the live plugins on every request: a plugin activated or
    configured later answers at once, a deactivated one falls through to the core. The handler owns its answer (its
    caching, its policy, its own access check). `coreModule('requireAuth')` (`revalidate`: the user re-read as `requireAuth` does —
    gone, deactivated, demoted or due to change their password) and `coreModule('securityConfig')` (`shouldEnforceHttps`,
    the rule of the core's session cookie) let it check a session and set its own cookie the way the core does. A row of `plugin-core-hardening-floor.unit.test.js` makes a plugin
    calling it floor at `^2.26.0`. A plugin's web app sources live in its server folder as `apps/<name>/` (their own
    `package.json`, built by Vite to `dist/`): `scripts/build-plugin-packages.mjs` never ships them and copies each build
    into the package's `server/assets/<name>` (a build not made: a warning, the app answers 503); the release builds every
    plugin app first, and the server's source scans skip them (browser code). Tests: `plugins-web-apps.unit.test.js`,
    `guest-app-hosting`, `plugin-web-app-packaging.unit.test.js`. Reading of 2026-11-10 (audit R36 A36-2): a `host()`
    equal to the hostname of GuestFlow's own public URL claims nothing — the back office, its login and its settings stay
    the core's on its own host whatever a plugin's setting says (`plugins-web-apps-own-host.unit.test.js`); the guest app
    also refuses such a host at save (guest-app rule 58).
49. *(Added 2026-11-09, specs/guest-app/guest-app.md rules 22, 37bis, 45 and 47, SDK 2.26.0.)* **Client points a plugin needs to
    keep its screens and calls in its own folder.** `options.fields` mirrors `resources.fields` in the option editor; a
    `*.fields` contribution may carry `section: { title }`: it gets a section of its own at the bottom, counted by
    « Enregistrer » and the unsaved guard, and is saved after the core row (an editor with only plugin changes no longer
    rewrites the core row; without `section` a contribution behaves as before). `nav.items` draws a plugin page at the
    top level of the side menu, after the core entry named by `after` (else after « Calendrier »), only while its route
    is visible to the role. `api.pluginRequest(path, options)` calls `/api<path>` with the client's session, errors and
    data-changed event, so a plugin's HTTP wrappers live in the plugin (the core `api.js` holds none of guest-app's).
    `/login?next=<path>` reopens a same-origin path after sign-in (`safeReturnPath`: no `//`, scheme, backslash or
    control character, never `/login`), for a backend page that needs a session. Tests:
    `OptionEditorPanel.plugin-fields.test.jsx`, `ResourceEditorPanel.plugin-fields.test.jsx`,
    `navMenu.plugin-entries.test.js`, `navigation.safe-return-path.test.js`.
50. *(Added 2026-11-11, specs/pricing/pricing-components.md rules 5, 47 and 61, SDK 2.27.0.)* **A plugin reaches the VAT component
    and declares an article family.** `coreModule('vat')` hands out the VAT component (`vatOf`, `resolveRate`, `splitTtc`,
    `netFirst`, `htOfPortion` and the Qonto basket's integer-cent helpers). `ctx.articleFamily(id, family)` registers a
    pricing family for the Articles head, `{ id, configSchema, validate(config, request, ctx), price(config, request, ctx),
    describe(config, line) }`: an id is declared once (`DUPLICATE_FAMILY`), the family prices only while its plugin is live
    (`FAMILY_UNAVAILABLE` otherwise), and the ids a plugin declared leave with it. `ctx.priceLineContributor` stays as the
    alias of the hourly one. A plugin that calls `ctx.articleFamily(` asks for `sdk` `^2.27.0` (the hardening floor list of
    `plugin-core-hardening-floor` holds it); hourly-resources and accounting-export range `^2.27.0`; `coreModuleHistory.json`
    records 2.27.0 (`vat`). Tests: `article-family-sdk.unit.test.js`, `plugin-core-hardening-floor.unit.test.js`,
    `sdk-v2-plugin-ranges.unit.test.js`.
    > _Amended 2026-11-15 (stabilisation loop t1, AS-3, AS-4; rule 54):_ v4.1.0 shipped SDK 2.27.0 without `vat` nor `ctx.articleFamily`; both are
    > first shipped by 2.30.0, which `coreModuleHistory.json` records, the hardening floor holds (`ctx.articleFamily(` asks `^2.30.0`) and the SDK's
    > comments say. The in-tree plugins that use them range `^2.31.0` or `^2.32.0`.
51. *(Added 2026-11-16, specs/payments/mollie-rolling-reserve-and-incoming-payments.md rules 18, 23, 28, SDK 2.29.0.)* **A plugin
    tells the core what is still to arrive on the bank.** `ctx.ledgerBankTranches(({ reservationId }) → { rows: { [ledgerKey]:
    [tranche] }, schedule } | null)` adds dated tranches under a paid row of the payments ledger and a recap line to the
    money summary; `ctx.incomingPayments(({ recent }) → [item])` feeds « Versements à venir »; `ctx.journalEntries(({ from, to })
    → { entries, unattached, clearing }, { kinds })` (`kinds`: what the core may ask alone, `finance-insurance-commission` rule 6) feeds the accounting export, which reads it through `coreModule('journalEntries')`
    (`list`); an entry of kind `insuranceCommission` (`{ id, date, amountCents signed, reference, reservationId, client }`) is booked in the sales journal. One declaration per plugin each, synchronous, read only while the plugin is live; a provider that throws is
    logged and skipped. A plugin that calls them asks for `sdk` `^2.29.0` (the hardening floor list holds it); `online-payment`
    1.8.0 and `accounting-export` 1.3.0 range `^2.29.0`; `coreModuleHistory.json` records 2.29.0 (`journalEntries`). Tests:
    `plugin-core-hardening-floor.unit.test.js`, `incoming-payments.unit.test.js`, `mollie-ledger-tranches.unit.test.js`,
    `accounting-mollie-journal.unit.test.js`.
52. *(Added 2026-11-12, specs/pricing/pricing-components.md rules 10, 27, 31, 44-49, SDK 2.30.0.)* **A plugin sells through the same services as the
    core, and declares the booking an article needs.** `coreModule('extraSale')` hands out the sale service (`quote`, `sell`,
    `changeLine`, `saleDetailOf`, `departureSalesOf`), `coreModule('saleDetail')` its read model, `coreModule('articles')` the head's reads
    (`read` prices one candidate line for a stay with no free unit spent, `unitsPerQuantity` the billed units of one quantity),
    `coreModule('stayClock')` `phaseForReservation` (has the stay started), `coreModule('catalogue')` the lodging's own price of an option or a
    resource. `sasOptionSale` keeps its name and its names (the SAS is the first caller of the services above; removing it would be a MAJOR bump).
    `ctx.articleFulfilment(id, { reserve(draft, ctx), confirm(hold, line, tx), release(hold, reason) })` declares the downstream booking an
    article names (`config.fulfilment`, today `hourly-slot`): an id belongs to one plugin (`DUPLICATE_FULFILMENT`), it is asked only while that
    plugin is live, and a refusal at `confirm` — inside the sale transaction, before the line is written — aborts the sale (`SLOT_TAKEN`).
    `ctx.slotAvailability({ slots(args), validate(args) })` declares the planning's availability, one per instance, handed out as
    `ctx.core.slotAvailability()`. `ctx.core.reservations.fromPlatform(reservationId, intake, { label, client, reuseByEmail })` is the platform booking port
    (`update` is the same save fed with a patch). Four events join `ctx.events.on` — `extraSale.sold`, `extraSale.lineMoved`, `extraSale.lineCancelled`,
    `extraSale.refundOwed` — published after the sale commits (a plugin may not emit them); google-calendar 1.3.0 listens to the first three. *(Reading of 2026-11-17, loop t10 A10-1:* the versions this branch ships are
    hourly-resources 1.8.0 and sas 1.11.0, which range `^2.32.0`, and google-calendar 1.3.0, which ranges `^2.31.0`, all at or above 2.30.0;
    hourly-resources 1.6.0 and sas 1.10.0 are v4.1.0's packages and range lower.) The floor is 2.30.0: a plugin calling `ctx.articleFulfilment(` or
    `ctx.slotAvailability(` asks for it (the hardening floor list holds both); `coreModuleHistory.json` records 2.30.0. Tests:
    `article-fulfilment-contract`, `bath-fulfilment-contract`, `extra-sale-sas`, `plugin-core-hardening-floor`, `plugins-sdk-core-module-floor`.
53. *(Added 2026-11-12, specs/pricing/pricing-components.md rule 38, SDK 2.31.0.)* **A plugin rounds through the shared money helpers.** `coreModule('money')`
    hands out the exact variants of `money.js`: `roundMoney`, `roundMoneyOrZero`, `roundMoneyStrict`, `toCents`, `toCentsOrZero`, `toCentsStrict`,
    `fromCentsStrict`, `parseFrenchCents`, `parseFrenchEuros` and `eurosWithSpaces`. Each reproduces one of the private copies the plugins held, so no
    figure moves; the variant is picked by what the copy did with a blank or a non-number, never swapped for `roundMoney`. airbnb-intake, booking-intake,
    gites-de-france-intake, google-calendar, google-vacation-rentals, hourly-resources, online-payment, sas, tariff-recipes, website-booking and
    accounting-export range `^2.31.0` or later (hourly-resources and sas range `^2.32.0`); the hardening floor list holds the module (`shared money helpers`), `coreModuleHistory.json` records 2.31.0.
    `coreModule('stayClock')` also hands out `dayReached(day, today)` / `dayPassed(day, today)` (the day comparisons the intakes and the public form used to write
    inline), `coreModule('platformPayment')` the reads of what a platform pays out (`acompteNet`, `grossOf`, `payoutWithPenalty`), and
    `ctx.core.reservations.platformCommission({ basis: 'rentOnly', rent, netRent })` the rent-only commission of Gîtes de France (the statement basis is unchanged).
    `coreModule('basketRefundOutcome')` (`notHonoured`, `overpaidBy`, `partlyOwed`) is guest-app's reader of what a basket tells the poller; it is the
    only refund-register exposure of 2.31.0. *(Reading of 2026-11-17, loop t10 A10-2:* `refundObligationsModel` (`open`, `openFor`) was removed from
    the unreleased 2.31.0 before it shipped: nothing consumed it, and its `open` was a raw insert into the refund register that would let a plugin
    open an obligation outside `paidLineJudgment` and the refund dialog's judgment.)
    Tests: `pricing-money-variants`, `plugin-core-hardening-floor`, `plugins-sdk-core-module-floor`, `mollie-cents-shared-helper` (2, the Mollie client reads cents through the shared helper).
54. *(Added 2026-11-15, end review R3-3, R3-10, R3-11; specs/pricing/pricing-components.md rules 53, 74, 86, specs/sas/outside-booking-sas.md rules 35-42,
    SDK 2.32.0.)* **A plugin sells outside a stay, and suggests articles, through the core.** SDK 2.32.0 adds `coreModule('standaloneSale')`
    (quote / sell / offerLine / removeLine / pay / cancel / receive / documentOf / paymentsOf of a document with no reservation),
    `coreModule('standaloneSaleLinks')` (linkOf / draftLinkOf / mint / withdraw / emailLink of its payment link), `coreModule('suggestedArticles')`
    (the articles suggested for a sale context), `saleDetail.buildDocumentDetail`, the context hook `ctx.suggestionContexts({ kind, label, list, shownOnSite? })` (`shownOnSite(id) → boolean`, optional since SDK 2.36.0: whether the website shows that context's list, `specs/site/site-outside-resource-booking.md` §3.H rule 35), the
    event `standaloneSale.sold` (after the commit, an observer), and the client exports `SuggestedArticlesStep`, `SalePaymentLink`
    and `StandaloneSaleDialog` (optional `client` prop, outside-booking-sas rule 48)
    (`client/src/plugins/sdk/index.js`; `StaySalesSection` is SDK 2.30.0's). guest-app and hourly-resources range `^2.32.0`.
    _Reading of 2026-11-18 (loop t19 A19-1):_ the four sale blocks are handed out lazily (`components/LazySaleComponents.jsx`, the
    LazyReportCharts pattern): same names, same props, their code fetched on first render (« Vente hors séjour » on its first `open`), so
    the SDK no longer puts them in every first page (specs/tech/inte-performance.md rule 4: 315.3 → 309.1 kB gzip measured locally, budget
    313.3 kB). Test `LazySaleComponents.lazy`.
    _Reading of 2026-11-18 (loop t20 UI20-1):_ fetched on first render, a block arrived one round trip after its dialog had drawn its own
    content and pushed it down (+186 px in the outside visit's arrival at 1280 px, « Récapitulatif » and « Encaisser » 126 px lower on a
    phone, +56 px in the departure SAS). A dialog that renders a sale block now starts the four imports when it opens, in parallel with
    its own data, and shows its content once both are there: `useSaleComponentsReady(open)` (client export of SDK 2.32.0, its rule 55
    floor row in `plugin-client-sdk-floor`) answers false until the code is loaded (or its loading failed: `React.lazy` retries the import and the error reaches the
    nearest boundary — the plugin route's `ChunkBoundary` for the arrival dialog, the slot's `ContributionBoundary` for the SAS, which
    closes the dialog and shows « Module mis à jour. Recharger »), and the dialog's loading state covers the wait — `ResourceArrivalDialog` (body, phone « Reste à payer » bar, « Nouvelle
    vente », « Valider l’arrivée ») and `ReservationSasDialog` (body and footer). The imports are made once per session
    (`preloadSaleComponents()`, memoised, a failure tried again); a block whose code is already there renders on its first paint without
    suspending, so nothing lands under drawn content and the Suspense fallback stays `null`. « Vente hors séjour » opens on its click's
    own paint. Initial JavaScript 309.4 kB gzip (budget 313.3 kB). Tests `LazySaleComponents.preload`, `LazySaleComponents.consumers`
    (the consumers enumerated from the code).
    _Reading of 2026-11-18 (loop t21 UI21-1):_ the same holds for a block that waits for a **second** request of its dialog — it is drawn
    with the content in a pending state of the place it takes, and the answer fills it. The members, enumerated from the code (a file that
    asks a quote/preview hook and renders a sale block): `ResourceArrivalDialog` and `ResourceBookingDialog` — the « Facture » block of
    « Payé maintenant » (outside-booking-sas rule 54 reading of 2026-11-18); `ReservationSasDialog` — the « Séjour » step reads the
    preview's `stayPayment`, so until it answers the page takes its shape from the SAS payload's served block (the platform notice, the
    « Acompte » / « Solde » lines) with every amount « — » (`SasStayPaymentPage` prop `pending`), the « Calcul du total » bar of both recaps
    keeps its 2 px while idle, and the plan's answer to whether the stay is asked is applied before paint (`useLayoutEffect`), so the steps
    and headings never show the served answer for a frame; `StandaloneSaleDialog` — the « Total » row is drawn with the first article, « — »
    until the quote answers. Not members: `StaySalesSection`, `SuggestedArticlesStep` and `SalePaymentLink` render props only (their
    search list answers a typed query); the fiche's `ExtraSalesPanel` takes the fiche's own read (`initialDetail`, rule 31) and asks alone
    only when that read carried none (no stay, or a quote that failed). What a gesture asks (a line added, a tender changed, the counter's
    payment once its total is known) is the answer to that gesture, dimmed while pending — not a late block. Test
    `SaleDialogs.pending-blocks` (the dialogs enumerated from the code equal the table; each row holds the second request, finds its block
    pending with the content, then filled).
    _Reading of 2026-11-18 (loop t22 UI22-1/UI22-2/UI22-3, owner decision of 2026-11-18 on layout shifts):_ what holds exactly is **the
    nominal path is steady** — on the answer accepted and the normal flow, nothing drawn moves; on another outcome (a refusal, « Caisse
    interne », a silent refusal, a failed request) content may move, and that is not a defect. Three things hold on **every** path: the
    focus, the typed input, and a way out. Measured frame by frame in Chromium (2026-11-11 copy, 1280 and 390 px, answer +0 and +800 ms):
    « Vente hors séjour » — its « Total » row stayed at 277 / 297 px from the first article to the answer (before: −101 / +24 px) because the
    dialog is now a **sheet** (`FormDialog` prop `sheet`: from `sm` up it hangs from the top at the screen's full height, its content
    scrolling inside, so the payment the answer adds below the Total fills room already there and the actions stay at 816 px), its VAT line
    keeps its place and the draft row draws its detail and amount « — » until priced (`SuggestedArticlesStep`, every dialog using it); the
    outside visit's « Récapitulatif » puts the VAT rates side by side on one line, so an article of another rate no longer pushes « Paiement »
    down 26 px when the answer lands; the booking dialog's save button already reads « Enregistrer et facturer » when the pending « Facture »
    block is drawn ticked, so the accepted answer no longer rewraps it at 390 px (784 → 775). **No control of a pending block can be used:**
    a block drawn with placeholder values carries `data-pending-block`, and nothing inside it is enabled — the « Facture » address fields too
    (they stayed live while the box was disabled, and a refusal, « Caisse interne » or a silent answer removed the field being typed in:
    the focus fell to the page and the text was lost), the « Séjour » page's settlement buttons while its amount is « — » (pricing-components
    rule 117 reading of 2026-11-18). **The focus never falls to the page:** `FocusKeeper` (`components/FocusKeeper.jsx`, client export of
    SDK 2.32.0 with its rule 55 floor row) is a region that, when the control holding the focus is removed, disabled or hidden by a change of
    its subtree, moves the focus to the nearest region still drawn around it (`data-focus-anchor`, `tabIndex -1`, no Tab stop, no outline);
    it never takes the focus from a control the operator chose, and it acts after a dialog's focus trap caught the loss. Members, enumerated
    from the code: `BookingInvoiceBlock` (the block), the contents of `ResourceArrivalDialog`, of the booking dialog's form side, of
    `StandaloneSaleDialog` and of each `ReservationSasDialog` page, and the roots of `SuggestedArticlesStep`, `StaySalesSection` and
    `SalePaymentLink` (one root for both states, so the link that replaces « Créer le lien » keeps the focus in the block). Measured in
    Chromium: the address typed in while a second answer refuses → focus on the « Facture » block (refusal, « Caisse interne ») or the
    dialog's content (silent: the section is hidden), never the page. **Every failure has its way out:** « Vente hors séjour » says a failed
    quote and a catalogue that did not load with « Réessayer » (`ErrorAlert`). Tests `SaleDialogs.pending-blocks` (no live control in a
    pending block, every row), `SaleDialogs.focus-on-answer` (14, 17 since loop t23: every file drawing a `FocusKeeper` has its rows; the four « Facture »
    outcomes in the arrival), `FocusKeeper` (7), `ReservationSasDialog.failed-preview` (7, pricing-components rule 117). Initial JavaScript 310.1 kB gzip (budget 313.3 kB).
    _Reading of 2026-11-18 (loop t23 S23-1):_ **a recompute that FAILS after an earlier answer leaves nothing of that answer on screen.**
    `useLatestPreview` (SDK export, part of the unpublished 2.32.0) kept `data` on a failure — right while a newer request is pending
    (dimmed), wrong once it failed — and each screen decided alone what « unknown » meant: the counter kept « Total 6,50 € » and an editable
    « Montant CB » 6,50 while its stepper read 2, the visit « Reste à payer » 126,50 € from before the article was added, the booking dialog
    its 70 € with no « Prix indisponible » and no « Réessayer », the SAS arrival recap (« Régler séparément ») its stay settlement buttons on
    « Séjour : — », and the payout split and the platform penalty their older figures with no word. The hook now answers **`data: null` and
    `failed: true` from the failure until a new answer** (through a pending « Réessayer » too), and `last` for the one screen that draws its
    layout from the last answer with every amount « — » and every settlement control disabled while `failed` (the SAS recap pages, through
    `useSasRecapPreview`). Every screen that previews money through it, enumerated from the code — `StandaloneSaleDialog`,
    `ResourceArrivalDialog`, `ResourceBookingDialog`, `ReservationSasDialog`, `PlatformPenaltyDialog`, `SplitSharesDialog`,
    `LinkTransactionDialog` — then shows the reason with « Réessayer », no figure of the older answer and no money field set from it (the
    counter's payment reads « — », the visit's « Total », « Reste à payer », VAT and session amounts read « — » and its payment is not
    typed, the booking dialog reads « Prix indisponible »), keeps its commit disabled, and draws the new answer once « Réessayer » brings it.
    The arrival therefore no longer asks the payment's invoice answer while its draft's amounts are unknown (outside-booking-sas rule 54
    reading of the same day). **What holds for the operator's own inputs** (second pass of the same day, the loop's verifier in Chromium:
    « Plus 15 minutes » took the booking's « min offertes » away, a click on a penalty radio took the choice away, and « Réessayer » dropped
    the focus on the dialog): a **draft input is never drawn from the answer** — the article quantities and their steppers, the visit's
    offered time, the booking's times and its « Temps offert » stepper (the summary keeps the last answer's layout with every amount and
    detail « — », `ResourceBookingSummary` prop `unknown`), the SAS « Offrir » toggles, the penalty's amount, motif, date and its before /
    after choice once asked (`choice` set, or the last answer needed it), the payout shares and the ticked credits — so each stays mounted,
    where the operator left it, through a failure and its retry; only what is set FROM an answer goes (the figures, the tender lines whose
    amount the answer's remainder fills). The hook keeps `error` until a new answer as it keeps `failed`, so the alert and its « Réessayer »
    stay drawn while the retry is asked and the focus stays on the button. The booking's price block, the penalty, the payout split and the
    credit link dialog are `FocusKeeper` regions like the other sale dialogs, so a control an answer does take away leaves the focus on the
    nearest region, never on the dialog's root. A credit-link list that fails after a tick hides the ticked rows, so « Rattacher » waits
    for the list again (no action on a selection the screen no longer shows). Test `useLatestPreview.failed-recompute` (10: the hook through a failure and a pending retry;
    the consumers read from the code equal the table; one row per consumer — no figure of the older answer, no live money field set from it,
    every draft input still mounted, the focus neither on the page nor on the dialog root after the failing edit, still on « Réessayer »
    while the retry is asked, and not lost when the new answer lands; the credit link's « Rattacher » disabled while its list is unknown).
    _Reading 2026-11-18 (loop t24 UI24-2):_ **the failure belongs to the draft it was asked for, and only `retry` keeps it.** Keeping `error`
    through any later request made a preview whose draft is built from another answer show a failure that was no longer true: the visit
    arrival's and the hourly booking's invoice question failed together with the draft, and once « Réessayer » brought the draft back the new
    payment's question was in flight under « Facture non vérifiée pour ce paiement. » for about a second. The hook now remembers the draft and
    scope that failed: `error` and `failed` are answered only while the current draft and scope are those, and a request the screen asks on
    its own — an edited draft, a new scope, the draft enabled again — ends the failure, so the new draft is in its ordinary pending state
    (`data` the latest answer, not `fresh`) and only its own outcome can fail it. `retry` alone keeps `error` and `failed` through its pending
    request (the alert and its focused « Réessayer » stay). Every consumer, read from the code, keeps that contract: the counter sale, the
    visit (draft and invoice question), the booking (price and invoice question), the SAS recap, the payout split, the penalty and both
    credit-link previews (list and allocation) — each of them gates its commit on `fresh`, so an edit after a failure never enables a commit
    before its own answer. Tests `useLatestPreview.failed-recompute` (+7: the hook's table — a retry keeps the error, an edit after a good
    retry shows none, an edit while failed is pending without it then shows its own success or failure, back to the failed draft, the draft
    enabled again, a new scope), `ResourceArrivalDialog.invoice-answer` and `ResourceBookingDialog.invoice-answer` (+1 each: after a good
    « Réessayer », the new payment's question is pending without the older failure, focus kept in the dialog).
    _Same day (loop t24 S24-2):_ a draft that can no longer be asked — `enabled` false: the counter's or the visit's last line removed, an
    invalid e-mail, the screen closed — ends the failure too, and `retry` asks nothing while disabled (before: the message and « Réessayer »
    outlived the draft, and « Réessayer » posted an empty draft, `lines: []` or `{}`). Tests `useLatestPreview.failed-recompute` (+2 hook rows;
    +2 consumer cases, counter and visit: the only line removed after a failure leaves no message, no « Réessayer », no empty draft asked).
    _Same day (loop t24 A24-2):_ the SAS recap with « Plusieurs moyens » open no longer keeps the older answer's amount after a failed
    recompute: the arrival's tender lines (typed against the answer's total) give way to « À encaisser : — » and come back filled from the
    new total; the commit button reads « Encaisser — », disabled (arrival and departure; the departure's lines were already hidden). Every
    label or field of the 7 consumers that carries an amount of the answer was read from the code: the counter's « encaisser X » and the
    visit/booking tender lines already go with `payNow` on an unknown amount; the SAS lines and button were the last. Tests
    `useLatestPreview.failed-recompute` (+2: SAS arrival and departure with « Plusieurs moyens » open).
    _Reading of 2026-11-19 (loop t25 UI25-1):_ **a draft that cannot be asked shows no older answer.** Once `enabled` turned false the
    hook stopped asking and (since S24-2) dropped the failure, so `data` was the last answer of an OLDER draft, not pending, not failed, not
    dimmed — drawn as current: the counter with an e-mail being typed read quantity 3 next to « Total 3,00 € » and a 3,00 € tender line
    (true 9,00 €), and after a failure the e-mail's first keystroke replaced « — » with the total from before it; the penalty with its amount
    emptied, « 0 » or « 30x » kept the figures of an earlier amount. The hook now answers **`data` null while disabled unless the latest
    answer is for the draft on screen** (gated on `enabled`, not on `pending`: an edited draft still asked keeps the latest answer, dimmed);
    `last` still keeps it. The visit's and the booking's invoice question no longer show an older answer while the typed payment waits:
    their block is pending until the fresh answer (outside-booking-sas rule 54 reading of 2026-11-19). Members, enumerated from the code
    (every consumer whose draft stays on screen while it cannot be asked): the penalty (no figures), the payout split (no older message) and the credit link's manual
    split (no older summary; a split with an unreadable amount is its own draft, no longer the ticked transfers', and its fields keep their
    receipt names from `last`); not members: the visit and the booking (a null draft draws the stored visit / no price) and the SAS recap
    (`last` with « — » while failed); since loop t26 the counter is not a member either (only its articles disable its quote, and an
    emptied sale draws no figure) nor the mid-stay note (asked from its opening to its closing). Test `useLatestPreview.disabled-draft` (16 —
    18 until loop t26 removed the counter's two rows: 5 hook rows; the consumers read from the code equal the
    members and the non-members; each member with and without a failure first — the penalty for an emptied, « 0 » and « 30x » amount — shows
    no figure of the older answer, no « Réessayer », a disabled commit, then the new answer once asked).
    _Same day (loop t25 verifier):_ an amount typed with its decimal separator last (« 100, », « 30, ») is that whole amount for the
    payout split, « Modifier la répartition » (`parseEuroInput`) and the penalty (`toAmount`): it no longer reads as unreadable for one
    keystroke (« Montant invalide », the figures « — »). Everything else they refused stays refused; the server validates every amount.
    The penalty refuses more than two decimals on the field (« 30,123 »), as its message says; the server already refused it
    (`platform-penalties` test, « deux décimales »). SDK 2.32.0 also exports `tendersForDue` (mixed-method-payments rule 59 reading of the
    same day). Tests `parseEuroInput.trailing-separator` (15), `PlatformPenaltyDialog.trailing-separator` (7).
    _Reading of 2026-11-19 (loop t26 UI26-1, UI26-2):_ **a field that decides no amount never disables a money preview nor makes it
    refuse.** The counter disabled its quote while the e-mail was not yet an address: since the reading above, each keystroke of
    « client@… » drew Total « — », payment « — » and unmounted the tender lines for 1.6-2.2 s in Chromium, and the valid address brought
    back one card line of the whole due (CB 2 + Espèces 4,00 → CB 6,00); in « Envoyer un lien » the mode switch vanished too. Only the
    articles enable its quote now; the customer part (`quoteCustomerOf`) carries the address once it reads as one and « Enregistrer comme
    client » once a name is there — the server refuses either otherwise (400 `EMAIL_INVALID` / `NAME_REQUIRED`), and a refused quote has
    no amount. The customer decides no amount: it only names who the sale is for; the save stays blocked on an invalid address or a
    missing name. Enumerated from the code: the counter's e-mail, name and « Enregistrer comme client », and the penalty's « Motif », are
    the only fields of a hook consumer that decide no amount and reach its preview (the penalty keeps the reason in its draft — the server
    validates it — and never disables on it); the other consumers' drafts hold amount-relevant fields only (`resourceBookingDraft` checked
    key by key). « Nouvelle note » now previews through the hook too (specs/sas/mid-stay-notes.md rule 22 reading): it joins the
    failed-recompute, pending-block, focus and commit-label tables. Tests `useLatestPreview.non-amount-fields` (8: the consumers read from
    the code each have their fields typed key by key or say why none; at every keystroke and 250 ms later the Total, the payment, the
    typed lines and the label are unchanged; `quoteCustomerOf`; the booking draft's keys), `useLatestPreview.failed-recompute` (24: +1 row
    `MidStayNoteDialog`).
    **The SDK history records what each shipped minor exposed:** v4.1.0 shipped SDK 2.27.0 without `vat`, `accountingOutput`, `legacyBucketSplit`,
    `refundJournal`, `csvJournal`, `salesJson` and `synthesisExporter`, and neither SDK 2.28.0 (the home-data extension points,
    specs/guest-app/guest-app-home-automation.md, merged first) nor SDK 2.29.0 (the Mollie tranches and journal, rule 51, merged first) recorded them,
    so `coreModuleHistory.json` records them under 2.30.0, the first minor of this branch (no in-tree plugin ranges below `^2.30.0` for them).
    This branch's minors were renumbered 2.28 → 2.29, 2.29 → 2.30, 2.30 → 2.31 on 2026-11-15 when master's 2.28.0 landed first, then
    2.29 → 2.30, 2.30 → 2.31, 2.31 → 2.32 on 2026-11-17 when master's 2.29.0 landed first (its rule 51 kept its number, this branch's
    rules 51-56 became 52-57).
    **The SDK 2.26.0 shape of `coreModule('midStayOrderCommit')` still works:** `priceOrder(id, lines, { pending })` is accepted and `pending` is an
    explicit no-op since guest-app rule 108 (a card order awaiting its payment reserves nothing; the first call that passes some is logged once);
    `commitOrder` answers `excessCents` (its 2.26.0 name) beside `overpaidCents`, the same cents. Removing either is a MAJOR.
    Tests: `mid-stay-order-sdk-2-26-shape`, `plugins-sdk-core-module-floor`, `plugins-sdk-history-shipped-minors`.
    > _Amended 2026-12-01 (outside-booking fiche, bundle budget; rule 54):_ the fiche and SAS components added in SDK 2.53.0 (`FicheLayout`… `PaymentMarkForm`, `SummaryCard`… `OfferedAmount`, `SasWizardShell`… `SasToggleRow`) and `PageTabs` are exported through `components/LazyFicheComponents.jsx`: one `import()` (`ficheBundle`, one chunk — a chunk per part split the shared code into dozens of small ones and cost +19 kB gzip) started by the first render of any of them. A block suspends behind its page's boundary until the code is there and renders at once when it is loaded; `ClientDialog` carries its own boundary. `resolveDuplicateClient` stays async and waits for the bundle. Hooks and constants (`usePaymentLedgerPanels`, `useUnsavedGuard`, `EMPTY_CLIENT`, `ReservationFormProvider`, navigation helpers, `sasLockTooltip`) stay eager — they moved out of the components' modules (`hooks/usePaymentLedgerPanels.js`, `utils/clientDraft.js`, `utils/resolveDuplicateClient.js`). Initial JavaScript: 346.3 kB → 312.1 kB gzip (budget 315.3 kB, unchanged). Suites render the components at once (`setupFicheChunks.js` preloads the bundle before each test of a file whose relative-import closure reaches `LazyFicheComponents`, the others skip it); the suspending path is `LazyFicheComponents.late.test.jsx`. The core reservation fiche and stay SAS import the components directly.
55. *(Added 2026-11-16, loop t1 AS-3.)* **The client SDK exports have floors too.** `plugin-core-hardening-floor` scans server sources only, so a plugin
    whose CLIENT code imports `StaySalesSection` (2.30.0), `SuggestedArticlesStep`, `SalePaymentLink` or `StandaloneSaleDialog` (2.32.0; the last
    one added to the list 2026-11-16, loop t2 AS2-1), `TransactionRef` (2.29.0, master's Mollie rule 51), `ClientPickerField` (2.27.0),
    `usePostalCodeCities` (2.25.0), `TenderLines` / `TENDER_TEXTS` (2.24.0), `FilterChip` or `PlatformPenaltyDialog` (2.9.0) must range that SDK
    or later in its manifest, or an older core would load a bundle that crashes. Adding a client export means adding its row to
    `plugin-client-sdk-floor.unit.test.js`. Test: `plugin-client-sdk-floor`. *(Reading of 2026-11-16, loop t2 AS2-1:* every barrel export placed
    under a comment naming an SDK ≥ 2.24.0 must carry its row at that SDK — the suite reads the barrel, so a new export cannot ship without it.)
56. *(Added 2026-11-16, loop t2 AG2-2.)* **`coreModule('refundGivenBack')` (SDK 2.32.0)** — `refGivenBack(reservationId, refPrefix)`: whether
    the stored lines whose `orderRef` starts with `refPrefix` were given back by the stay's refund register (every article key refunded outside
    a requalification, nothing left refundable on it). guest-app reads it for its staff list's « Remboursée » (`guest-app.md` rule 111 b); a
    plugin calling it ranges `^2.32.0` (`plugin-core-hardening-floor`). Test: `guest-order-cancelled-refunded-label`.
57. *(Added 2026-11-16, loop t6 S6-3.)* **`ctx.core.reservations.buildArrivalSeed(reservationId)` (SDK 2.32.0)** — what the arrival SAS opens
    with: `{ offeredKeys }`, the stored lines already offered, keyed by the recap's key rule (specs/sas/sas-offer-complement-lines.md 4.3,
    specs/pricing/pricing-components.md rule 85), so a later line of an article offered on the fiche reopens as exactly that line. `sas` 1.11.0 serves
    it as `arrivalSeed` and ranges `^2.32.0` (`plugins-sdk-core-module-floor`); `coreModules.json` lists the name and `coreModuleHistory.json`
    records it under 2.32.0 (rule 35). Tests: `sas-arrival-paid-line-judged`, `plugins-sdk-core-names-census`, `plugins-sdk-core-module-floor`.
58. *(Added 2026-11-19, loop t26; owner decision of 2026-11-19 « corriger les problèmes à la source… qu'on en finisse ».)* **The money-dialog
    contract, in one module, checked by a generative harness.** Rounds 19-26 kept finding members of one family one screen at a time (S23-1,
    UI24-2, S24-2, A24-2, B25-1, UI25-1, UI25-2, UI26-1), because each dialog decided alone what « fresh », « unknown », « typed » and « a way
    out » meant. Every money dialog — read from the code: the counter sale (`StandaloneSaleDialog`, opened from `FinancePage`), the outside
    visit's arrival (`ResourceArrivalDialog`), the hourly booking (`ResourceBookingDialog`), the SAS arrival and departure recaps
    (`ReservationSasDialog`), « Nouvelle note » (`MidStayNoteDialog`), the platform penalty, the payout split, the credit link, and the fiche's
    « Encaisser en une fois » and ledger payment forms (`FinanceSection`, `PaymentMarkForm`), with the pieces they share (`useLatestPreview`
    and the hooks on it, `TenderLines`, `BookingPaymentFields`) — keeps six invariants after every gesture and every server outcome:
    - **I1** every amount on screen is the server's answer to the draft on screen, what the operator typed, or the stored data the dialog
      opened with — or « — »; while the draft on screen is asked the latest answer may stay, dimmed; once its answer is there nothing reads
      « — » where an amount is due.
    - **I2** a commit is enabled only on a fresh answer for the draft on screen, with the tender lines' report answering the due on screen
      and allowing it, and every required question answered; a disabled commit sends nothing; a commit sends the draft, the lines and the
      shortfall choice on screen.
    - **I3** nothing the operator typed is lost: the typed tender lines (method and amount), the shortfall choice for the same due (another
      due asks it again — B25-1), the invoice tick, the address and the draft fields survive answers, failures and the remount of their
      block; closing « Plusieurs moyens » or choosing another payment mode starts the lines afresh (the operator's choice). The default line
      of the whole due (« one line CB of the total ») is not typed: it follows a new due until the operator types its amount.
    - **I4** the focus is never on the page nor on the dialog's root — a focused control disabled, hidden or removed counts as lost, as in
      a browser — and an answer never moves it onto another control.
    - **I5** a failure says why; « Réessayer » when retrying can help (no answer, 5xx, 408, 429); a refusal (another 4xx) shows its reason
      without it — editing the draft is the way out; a retry or an edit recovers, and a failure's words never outlive it nor show for a draft
      that has not failed; nothing is asked for a screen that holds no draft.
    - **I6** no React warning or error, before or after the dialog is unmounted with requests still held.
    The shared logic lives in `client/src/hooks/useMoneyCommit.jsx` (SDK 2.32.0 client exports `useMoneyCommit`, `useTenderDraft`,
    `PreviewFailure`, `isRetryable`, `MoneyActions`, with their rule 55 floor row): `useMoneyCommit({ previews, dueCents, tenders,
    splitting, questions })` answers `ready` (I2) and `live()` (asked again by the commit handler); `useTenderDraft()` keeps the lines'
    report and hands it back as `initialDraft` (I3: the counter and `BookingPaymentFields` no longer remount the lines on a new due with
    `key={due}`, and `TenderLines` marks a single prefilled line of the whole due `seeded` so it reads the due on screen until typed);
    `PreviewFailure` draws a failure by `isRetryable` (I5); `MoneyActions` makes a dialog's actions row a `FocusKeeper` region (I4), as are
    `FormDialog`'s actions, the SAS body and footer (`FocusKeeper` now hands its node on to a host's `ref`), `TenderLines` itself,
    `PaymentMarkForm`, the fiche's « Encaisser en une fois » block and its « Paiements » area. Nothing in it computes money.
    **The harness** (`client/src/__tests__/moneyDialogsHarness.jsx`, one `moneyDialogs.invariants.<family>.test.jsx` per family) is a seeded
    generator (mulberry32, no dependency): a fake server holds every preview and commit request until the run settles it — an answer
    priced like the server for that draft, 5xx, 408, 429, a 4xx refusal, a silent refusal, in any order, or never — and the run draws
    operator gestures (amounts and separators, articles added and removed, offers, the invoice tick, « Plusieurs moyens », tender lines,
    shortfall, steps back, a fiche read again, « Réessayer », the commit, a remount), checking I1-I6 after every step; a failure prints its
    seed and the shrunk list of steps. The permanent suite runs fixed seeds within the CI budget; `HARNESS_SEEDS=<n>` (`HARNESS_STEPS`,
    `HARNESS_SEED_BASE`, `HARNESS_REPORT=<file>` to collect every failing seed) widens a local run. On the parent commits of rounds 23-26 it
    finds the known classes (validated 2026-11-19, per commit, in the round-26 loop status). A test (`moneyDialogs.invariants.coverage`) reads the
    members from the code and fails until a new one has its family.
    _Same day (loop t26, the harness's long run):_ **a draft that comes back is not asked again.** `useLatestPreview` re-asked a draft that
    came back to the one already on its way or already answered (« Plus 15 minutes » then « Moins 15 minutes », a time chosen and chosen
    back): during the render before that redundant request `fresh` read true on the earlier answer and flipped to false a frame later, so the
    visit's and the booking's invoice question left for a draft the screen was about to ask over, and the booking's save could send a price
    the hook had just put back in question (booking seed 1706, visit seeds 229, 895, booking seeds 738, 1312, 1592 — kept in the permanent
    list at 60 steps). The hook now keeps the request on its way when the draft comes back to it, and when the draft comes back to the latest
    accepted answer it drops what was asked since and is current again (not pending); a draft back to a FAILED one is still asked afresh
    (loop t24 UI24-2). `fresh` therefore follows the request the screen waits for, for every consumer. And the commit gate no longer trusts
    a boolean: `useLatestPreview` (and `useVisitQuote`, `useResourceBookingPreview`, `useSasRecapPreview`) also answer `answerKey` (the draft
    the latest answer was for) and `draftKey` (the draft on screen), and `useMoneyCommit` (`isCurrentAnswer`) enables a commit only when they
    are the same, settled, not failed, for EVERY input — the price or quote, the invoice question of the payment typed (silent answer
    included), and the lines' report by `tendersForDue`. The visit's « Valider l’arrivée » and the booking's save now go through it too
    (their own `quoteReady` / `paymentReady` / `canSave` conditions are gone; the booking's save handler asks the gate again before writing).
    A request scheduled for the draft on screen (its quiet time running) keeps the screen pending whatever an older request answers
    meanwhile: a failed « Réessayer » of another draft no longer ended the pending state of a draft about to be asked (booking seed 944).
    _Reading of 2026-11-20 (loop t26 verifier):_ the same holds when a draft that could not be asked for a while (a payment unreadable for a
    keystroke, the invoice question waiting for its price — `enabled` false) is asked again on the very draft of the latest accepted answer:
    current at once, nothing re-asked (« Un de plus » then « Un de moins » enabled « Valider l’arrivée » for a frame, then took it back for
    the question asked again). That reuse is opt-in (`reuseOnReenable`), given to the visit's and the booking's invoice question only: a
    disable that spans a change the server answers differently — a SAS step that committed something before the recap is shown again —
    asks the draft afresh, the server being the source of truth (`ReservationSasDialog.stay-step-plan` UI9-1 a/b): without the option a
    disable forgets the latest accepted answer as a candidate for reuse and marks it `stale` (still drawn, never current), so neither the
    render that enables the draft again nor a draft coming back to that answer afterwards takes it as current before its new request. After a failure the answer kept from before it names no draft (`answerKey` null) until a new answer, so a
    draft back to it is asked afresh, never shown current for a frame. **The harness judges I2 and the commit label's I1 at every React
    commit** (a `Profiler` around the dialog calls `probeCommit` in its commit phase), not only once a step's effects have settled, and its
    strength is proved by a mutation check (round-26 status): removing the identity comparison, typing only on the last line, dropping
    `shortDueCents`, `MoneyActions` as a plain `DialogActions`, « Réessayer » on a 4xx, the counter's lines remounted without their draft —
    each turns the permanent suite red. « Ajouter un produit » (`AddProductDialog`) joins the contract (`useLatestPreview`, `PreviewFailure`
    with « Réessayer » on a 5xx, `useMoneyCommit`, a `FocusKeeper` content) and the harness (family `product`); the coverage reads the
    members by behaviour too — any file asking `api.quote…` / `api.preview…`, except the previews listed as carrying no amount.
    `TenderLines` takes `defaultLine` for the screen's proposed line of the whole due (seeded, it follows the due); a correction's lines stay
    as recorded. The answer kept from before a failure that was put aside (the draft edited or disabled after it) is marked `stale`: drawn
    (dimmed, as before), never current — neither `fresh` nor an `answerKey` — until a new answer; before, the render that asked the draft
    again showed it current for a frame (counter, SAS, visit, penalty, credit link, « Ajouter un produit »: seeds 368, 202, 208, 271, 250,
    275, 328, 209, 210 of the per-commit probe). And a tender block once unmounted reports nothing live: a « Plusieurs moyens » reopened no
    longer named, for its first commit, the amount of the lines just closed (fiche seeds 276, 310).
59. *(Added 2026-11-26, spec reorganization — the SDK is at **2.47.0**, `server/src/plugins/sdk/version.js`; reread 2026-11-29, loop r4 and r5.)* **SDK 2.33.0 to 2.45.0 are
    specified where they were introduced, not here.** 2.33.0: `ctx.prepaid`, `core.payments.saleLink`, the outside-booking offer
    (`ctx.core` outside-booking limits/`bookOutside`), per-activity core terms, `refuse(db)` on `ctx.data`, a stay-less e-mail, and the core
    modules `bookingHorizon`, `pdfFonts`, `prepaidReceipts`, `prepaidSources`, `termsAcceptance`, `termsActivities`
    (`specs/gift-vouchers/gift-voucher-campaigns.md`, `specs/payments/mixed-method-payments.md` rules 60-63). 2.34.0: client export `ReservationLinkLine`
    (`specs/planning/mobile-dashboard-exercise-cash.md`). 2.35.0: `pushChannel({ shared })` and `notificationService.notifyOperator`
    (`specs/site/site-outside-resource-booking.md` rule 24). 2.36.0: the core module `addOnPricing` (`createAddOnPricing`, `unitLabelOf`), `articles.NOT_SELLABLE_OUTSIDE` and the optional `shownOnSite` of `ctx.suggestionContexts` (`specs/site/site-outside-resource-booking.md` §3.H). 2.37.0: `ctx.core.reservations.touristTaxMode(propertyId, platformKey)`, `platformCommission(figures)` taking the platform's key, and `platformPayment.taxPaidWithPayout` (`specs/platforms/platform-host-statement-and-commission-vat.md` rules 5, 8). 2.38.0: `ctx.resourceValidator(validate)` — the checks of the resource fields a plugin owns, run by the core's resource save while the plugin is live —, the client slot `resources.priceFields` (`{ key, appliesTo, Component, form }`, the price grids a plugin contributes to the « Prix » section of a resource) and the client export `PrintSheetsDialog` (`specs/gift-vouchers/gift-voucher-week-weekend-and-print.md` rules 22-28), loaded on its first opening so its code stays out of the initial JavaScript; no core module is added — the French public holidays are the existing `sdk.calendar.frenchPublicHolidays`. 2.39.0: the core module `siteQuoteMail` (`defaultDeps`, `dispatch`, `pruneQueue`) — the quote e-mail of a website request: its link, its PDF, its send or its queue (`specs/emails/site-quote-email.md`); client exports `displayDateShort`, `relativeFromNow` and `devisPath`, and the core client call `api.getPublicDevisPending` (`specs/devis/devis-created-date-and-home-rows.md` rules 5-7). 2.40.0: `rankAfterMinutes` on a `midStayOrderCommit` resource line and `dayRates` on a plugin family's sold answer; no core module is added. 2.42.0: the core module `sessionMoveLock` (`isLocked`, `firstLockedMove`, `firstLockedMoveOfLines`, `refusalBody`, `CODE`, `MESSAGE`) — when a bath session may no longer be moved (`specs/resources/resource-ignition-task.md` rule 9). 2.43.0: the core-module name `siteQuoteMail.retireMismatchedLinks(devisId)` — withdraws the open public payment links that the site's « Payer » would no longer mint as they are (`specs/emails/site-quote-email.md` rule 14d); no core module is added. 2.44.0: the core module `sessionEquipment` and the names `extraSale.restateStay`, `money.frenchEuros`, `reservationsModel.storedSasSaleIntents` and `sasCommitHooks.after` — the per-person equipment of an hourly resource (`specs/resources/per-person-equipment.md`). 2.45.0: the core-module names `pricing.allocateDiscount` and `pricing.fixedDiscountEuros` — the one split of a discount (percentage, fixed amount, target nights/extras/all) the domain-privatization pricing relies on (`specs/reservations/domain-privatization.md` rule 16ter), and `siteQuoteMail.autoSends` / `siteQuoteMail.sendable` (`specs/emails/site-quote-email.md` rule 24); no core module is added. 2.46.0: `core.payments.saleLink` takes an optional `items` list (`{ title, quantity, totalCents, vatRatePercent, description? }`, summing to `amountCents`) — one payment-link item per line of the basket (`specs/resources/per-person-equipment.md` rule 29); no core module is added. 2.47.0: the core modules `strictestMinNights` (`strictestMinNights`) and `cleaningOption` (`isCleaningOption`), the stay composer's `optionProperties`, `mandatoryOptionIds`, `minNights` and `cautionOf`, and the client slots `reservation.propertyChoices` and `reservation.compositionCard` (`specs/reservations/multi-property-stays.md`). The authoritative list of core modules and names per version is
    `coreModuleHistory.json`.
    > **Sans test** — pointer rule; the specs it names carry the tests.
60. **`ctx.mail.send` can wear the house letter** (SDK **2.39.0**, 2026-11-28, loop R32, Adrien). `letter: true` (with `lang`, `'fr'` | `'en'`, default `'fr'`) makes the core build the
    message with `guestEmailMessage`, the function every core guest mail goes through (`specs/emails/guest-email-branding.md` rule 8): the HTML is derived from `text` — the one source, so a
    plugin's own `html` is ignored under `letter` — with the logo, the colours and the night variant of the Settings, and the plugin's own `attachments` (a PDF) travel beside the logo's `cid:`
    parts. Without `letter` nothing changes (the plugin's `html` and `attachments` leave as given). The gift-voucher receipt and payment-link mails, the « Mon bain » booking mail and the
    site session confirmation use it. A plugin that sends a guest mail should: the guest sees one house, not one look per sender.
    > Test: `server/src/tests/plugin-mail-letter.unit.test.js`.

61. **`ctx.mail` records, renders a stored template and names who sends again** (SDK **2.51.0**, 2026-11-30, Adrien; `specs/emails/outside-stay-email-log.md` rules 2, 10, 17). `send` takes an optional
    `record: { kind, label, mailKey, saleId?, ficheUrl?, clientLabel?, placeLabel? }`: the **core** writes the row of « Historique des emails » (sent or failed, then throws as before), the line of the sale's
    fiche, and never lets a plugin write `email_log`; without `record` nothing changes. `sendTemplate({ stableKey, to, lang, vars, flags, attachments, record, key, onEnglishMissing })` renders the stored template
    of the plugin (`PLUGIN_OF_TEMPLATE`: a plugin sends its own only) from the facts it states — it computes, the core owns the words — and sends it as a letter → `{ sent: true, messageId, lang }`, or
    `{ sent: false, skipped: 'disabled' }` when the operator switched the template off (nothing is sent or recorded); an English side left empty sends the French (`onEnglishMissing: 'french'`, the default) or
    throws `ENGLISH_VERSION_MISSING` (`'refuse'`, the operator's clicks). `onResend(kind, async ({ mailKey, to, row }) => …)` declares who sends a recorded kind again; it refuses with
    `Object.assign(new Error('<French sentence>'), { refused: true })`. `vars` / `flags` may be a function `(usedLang) => ({ vars, flags })`, called once the core has picked the side (so a French fallback gets French facts). The `record` is checked before sending (required `kind`, `label`, `mailKey`; no kind of the core; only the contract's keys, plus `automatic?` for a retry that must not repeat a failure; never a `templateId`), and a recording error is logged, never thrown. A plugin is the owner of a kind only while it is live. The core module `emailMoney` (`emailAmount(amount, lang)`) joins the contract.
    > Test: `server/src/tests/sdk-mail-record.unit.test.js`.

62. **`ctx.dayArrivals` — what arrives on a day besides the stays** (SDK **2.53.0**, 2026-12-01, Adrien; `specs/resources/outside-booking-fiche-page.md` rules 19-21). `ctx.dayArrivals(({ date, reception }) => [item])`, one
    per plugin, synchronous: the plugin's arrivals of `date` that are not a stay, each `{ kind, cardKey, time, … }` (`kind` names the client slot row that draws it, `cardKey` is its stable key, `time` its `HH:MM`).
    `reception: true` asks for the finance-free projection. The core (`utils/dayArrivals.js`) reads every live plugin's list, skips a throwing one (logged), and the planning-today payload
    (`api.getPlanningToday`) merges the items into the stays' `arrivals[]` by time — the Accueil renders the list as given and knows nothing of the plugin. With the plugin off nothing is contributed. The core
    module `standaloneSale` also gains `setLineTotal(saleId, lineId, { totalCents, confirmRefund, version })` (a stored line's total moved, its catalogue figure kept) and `amendPayment(saleId, paymentId, { tenders,
    shortfall, paidAt, version, actor })` (a counter payment corrected and re-filed), and `paymentsOf` rows carry `shortfallCents` / `shortfallKind`.
    _Since SDK **2.65.0** the home no longer reads `dayArrivals` (rule 70 replaced it); the entry stays declared so a package built on 2.53–2.64 still loads, but nothing consumes it._
63. **`api.setLaundryDropOff(date, counts)` — the laundry quantity typed on the Planning card** (SDK **2.54.0**, 2026-12-03, Adrien;
    `specs/linen/laundry-inline-quantities.md` §4.3). The client `api` the SDK exports gains `setLaundryDropOff`, the `PUT /api/laundry/drop-off/:date`
    that turns the totals the operator types into the signed manual line of the trip. The `linen` plugin 1.3.0 calls it, so it asks for `^2.54.0`; the
    published 1.2.6 package, which brings its own `PUT /api/laundry/manual-additions/:date`, keeps working through `setLaundryManualAddition`, kept in
    the client `api`.
    > Test: `server/src/plugins/linen/tests/laundry-drop-off.unit.test.js`, `client/src/plugins/linen/__tests__/PlanningLaundryCard.inline-quantities.test.jsx`.

64. **`coreModule('arrivalTimeChange')` — the guest's change of arrival hour** (SDK **2.55.0**, 2026-12-03, Adrien; `specs/guest-app/guest-app-arrival-time.md` rules 5-18). `times(reservationId, now)` lists the hours the lodging allows
    (`{ time, state: 'included' | 'early', surchargeCents }`, judged by `reservationsModel.validateAvailability` and, for a composed stay, the composition's own judge); `quote(reservationId, { time, sessionMoves?, requests?, now })`
    prices the change on the stored stay and writes nothing; `apply(reservationId, { time, sessionMoves?, requests?, payment: 'none' | 'note' | 'card', paid?, acceptedTotalCents?, now, history?, within? })` writes the hour, the early-arrival
    line (arrival complement) and the moved sessions in one transaction through the fiche's own save, a card payment settled by `extraSale`'s own settlement. The hour is `reservations.checkInTime`; `reservations.earlyArrivalDueTime` keeps a
    paid or due surcharge billed under a later hour. Refusals: 409 `ARRIVAL_DONE`, `TIME_UNAVAILABLE`, `PRICE_CHANGED`, `PRICE_ROSE`, `PAYMENT_REQUIRED`, `COMPLEMENT_OVERRIDDEN`, `ARRIVAL_CLOSED`.
    > Tests: `server/src/tests/guest-arrival-time-{price,card,times,session-moves,window}.unit.test.js`, `server/src/plugins/domain-privatization/tests/guest-arrival-time-composed.unit.test.js`.

65. **`ctx.equipmentHandouts(fn)` — the per-person equipment the sessions hand out** (SDK **2.56.0**, 2026-12-03, Adrien;
    `specs/linen/bathrobe-stay-option.md` rule 18). `fn({ from, to })` answers `[{ date, units, optionId, reservationId }]`; the core module
    `equipmentHandouts.list({ from, to })` reads every live plugin's. Also added: the core module `siteOptionLines` (`engineOptionLine`,
    `optionCounts`) and `reservationsModel.getBathrobeOfferForReservation`.
    > Test: `server/src/plugins/hourly-resources/tests/equipment-handouts.unit.test.js`, `server/src/plugins/website-booking/tests/public-option-counts.unit.test.js`.
66. **`sessionMoveLock` and `arrivalTimeChange` — the bath session move** (SDK **2.57.0**, 2026-12-03, Adrien; `specs/guest-app/guest-bath-session-move.md` rules 1-12). `sessionMoveLock` gains `hasStarted({ date, start, now })`, `confirmedMove(body)` (`confirmHeatingMove === true`), `movedPairs` and `settleTicks` (the « Démarrer » tick follows the day of a moved session); the lock now warns — 409 first, the confirmed save passes. `arrivalTimeChange`'s `sessionMoves` take `toDate`, `heating` (set by the plugin that judged the guest's right, never from a request); `quote` / `apply` take `evening` (`{ need(resourceId, sessions), lines(reservationId, resourceId) }`, in cents) and answer `eveningLoweredCents` / `eveningKeptCents`; `eveningState(reservationId, resourceId, evening)` and `eveningStep({ billed, collected, need, next })` give the sheet the same arithmetic. The scheduler a plugin declares (`resourceScheduler`) takes `ignoreSessions` in `slotsForStay` and `alreadyHeating` in `validateSessions`, and optionally answers `eveningNeed` / `eveningLines`. `guest-app` 1.13.0 and `hourly-resources` 1.21.0 ask `^2.57.0`.
    > Tests: `server/src/tests/guest-bath-move-money.unit.test.js`, `session-move-lock-confirmed.unit.test.js`, `server/src/plugins/hourly-resources/tests/scheduler-ignore-sessions.unit.test.js`.
67. **`ctx.translationSource({ kind, label, collect })` — a plugin's labels in the translation catalogue** (SDK **2.58.0**, 2026-12-04, Adrien; `specs/gift-vouchers/gift-voucher-titles-translated.md` rules 1-5). `kind` starts with `<pluginId>.`, `label` is the French « Type » of the CSV, `collect()` returns `[{ key, text }]` synchronously, each `key` starting with `<pluginId>:` and spelled from the provenance of the text. The catalogue collects every REGISTERED plugin, live or not, and removes a plugin entry only when that plugin registered without failing and every one of its sources answered: a throwing source, a failed registration or a missing package keeps the plugin's entries and translations. A plugin whose id is `option`, `resource` or `category` (the core's prefixes) cannot declare a source.
    > Tests: `server/src/tests/plugin-translation-sources.unit.test.js`, `server/src/plugins/gift-vouchers/tests/gift-voucher-titles-translated.unit.test.js`.
68. **`ctx.financeActivity(provider)` — a plugin's cards in the Suivi financier** (SDK **2.60.0**, 2026-12-07, Adrien; `specs/accounting/finance-internal-cash-and-plugin-activity.md` rules 8-13). `provider({ from, to, today }) → [{ key, name, order, entries[], measure, caption }]`, synchronous, reading the plugin's own tables (and core data only through `coreModule`); `entries` are the money movements attributed to `[from, to]` (`{ date, revenue, revenueHt, internalCash, collected, toCollect, ref, label, nature }`, euros). One declaration per plugin; declaring twice throws like its siblings. The core reads it through `utils/pluginFinanceActivity.js` over the live plugins only (a throwing provider contributes nothing and costs a log line, a malformed card is dropped), derives every total, month, curve and N-1 from `entries`, and stores nothing: a plugin contributes data and never UI. A plugin that declares it asks for `sdk` `^2.60.0` (the hardening floor list holds it); `hourly-resources` 1.24.0 and `gift-vouchers` 1.18.0 range `^2.60.0`. `coreModule('standaloneSale')` gains `refundsOf(saleId)` (the money given back on a document, with whether it went out of the books or of the caisse interne).
    > Tests: `server/src/tests/finance-plugin-activity.unit.test.js`, `server/src/tests/plugin-core-hardening-floor.unit.test.js`, `server/src/plugins/hourly-resources/tests/hourly-resources-finance-activity.unit.test.js`, `server/src/plugins/gift-vouchers/tests/gift-vouchers-finance-activity.unit.test.js`.
69. **`ctx.paymentCredits(provider)`, `ctx.saleInvoices(find)`, `core.payments.creditsOf / invoiceOf / attachmentView / attachToCredits / attachInvoice` and `coreModule('invoiceMail')`** (SDK **2.61.0**, 2026-12-07, Adrien; `specs/accounting/online-sale-invoices.md` rules 12-17, 26-28). The payment provider declares once `{ creditsOf(paymentLinkId) → [{ part: 'immediate' | 'release' | 'whole', transactionId, settledOn }], attachmentView({ invoiceId, paymentLinkId, paidOn, route }), attachToCredits({ invoiceId, paymentLinkId }), attachInvoice({ invoiceId, transactionId, part }) }`; a plugin that sells declares `ctx.saleInvoices(({ paymentLinkId }) → { invoiceId } | null)`, synchronous, so the provider joins the PDF of the sale's invoice to each credit. The plugins reach both through `core.payments` and never name the provider; nothing registered answers « none ». `coreModule('invoiceMail')` is the manual `outside_invoice` mail (`isValidEmail`, `attachmentName`, `factsOf`, `preview`, `createMailer`). The invoice issuer contract gains the optional `invoicePdf(invoiceId)` and `invoiceAppUrl(invoiceId)`. A template may name several plugins in `PLUGIN_OF_TEMPLATE`.
    > Tests: `server/src/plugins/online-payment/tests/credits-of.unit.test.js`, `server/src/plugins/online-payment/tests/sale-invoice-attachments.unit.test.js`.
70. **`ctx.dayEvents(source)` and the client `DayEventTile` — what happens to a guest, on the home's « Événements à venir »** (SDK **2.65.0**, 2026-12-08, Adrien; `specs/planning/dashboard-upcoming-events.md` rules 3, 6-7, 9-10).
    `ctx.dayEvents(({ from, to, reception }) => [{ key, date, time, kind, done, place, slotKey?, item }])`, one per plugin, synchronous: the plugin's events of `[from, to]` (inclusive) that are not a stay's own
    departure or arrival. `kind` is `departure` | `arrival` | `session` (it labels and orders the tile), `done` greys it and sinks it to the end of its day, `place` names where, `slotKey` names the plugin's
    `dashboard.events` client slot entry (`{ key, Tile }`) that draws `item`; `reception: true` asks for the finance-free projection. The core collector (`ctx.core.dayEvents`, used by `planningController.today`)
    reads every live plugin, drops entries that are not events and a throwing source (logged), tags each event with `pluginId`; the controller orders everything with `utils/dayEvents.js`. The client SDK exports
    `DayEventTile` (header band + body). With the plugin off nothing is contributed. `ctx.dayArrivals` (rule 62) is no longer read.
    > Tests: `server/src/tests/dashboard-upcoming-events.unit.test.js`, `server/src/plugins/hourly-resources/tests/dashboard-upcoming-events.day-events.unit.test.js`.

71. **`ctx.mail.sentCount(mailKey)` and the cancel of a calendar invitation** (SDK **2.73.0**, 2026-12-10, Adrien; `specs/emails/stay-confirmation-calendar-invitation.md` rules 2, 9-10).
    `ctx.mail.sentCount(mailKey)` → how many times the message recorded under that key was sent (a failed attempt is not one; `0` for an empty or unknown key): a plugin offers a cancellation notice only once a
    confirmation left. `sendTemplate({ invitation: { …, cancel: true, confirmationMailKey } })` takes the confirmation's calendar event back: same `uid`, `METHOD:CANCEL`, `STATUS:CANCELLED`, no description nor reminder,
    a SEQUENCE equal to the confirmations sent under `confirmationMailKey` (above every request). Absent `cancel`, the invitation is a request as before. The part is built by the core (`utils/calendarInvitation.js`); a plugin never hands a raw part to `send`.
    > Tests: `server/src/tests/session-cancellation-invitation.unit.test.js`, `server/src/tests/sdk-mail-record.unit.test.js`.

**Edge cases:**
- **A plugin throws during `register`.** Rule 4 applies: the other plugins and the core boot. The Plugins
  page shows « Échec du démarrage. » and offers only Désinstaller (« Activer » did nothing, 2026-10-04).
- **A migration fails at install time.** The install is refused, with 500
  `{ error: 'PLUGIN_MIGRATION_FAILED', plugin }`, and the plugin stays « Disponible ». The failed
  migration is not recorded in the ledger.
- **An event handler throws.** The error is logged and the write that emitted the event is already
  answered. Google's 15-minute reconcile catches up any stay that was not pushed, as it does today.
- **A plugin is deactivated while its job runs.** The run finishes, and the next tick is skipped
  (phase 0).
- **An erasure fails halfway.** The transaction rolls back and nothing is erased. The error is shown
  under the card, and the plugin stays installed and inactive.
- **The Google refresh token is revoked outside GuestFlow.** Nothing changes from today: the status
  shows the error and the admin reconnects.

---

72. **`ctx.optionPurchases(source)` — the option lines a plugin's sessions hold** (2026-12-29, Adrien; `specs/options/option-purchase-reminder.md` rules 5-6).
    `source({ from, to }) → [{ key, optionId, quantity, date, client, place, url }]`, synchronous, reading the plugin's own tables; `key` identifies the booking.
    One declaration per plugin. `core.optionPurchases` reads every live plugin's, tagging each line with `source`; a throwing source is logged and skipped.

### Review fixes (2026-10-04)

- Rule 4: a failed plugin is off everywhere — server (`registry.isLive`), session `enabledPlugins`, and
  its declared URLs answer `404 PLUGIN_INACTIVE`.
- Rule 13: the email editor's plugin variables come from the server (`GET
  /api/email-templates/plugin-variables` → `{ variables: [{ label, token }], conditions: [{ label,
  token }] }`), from each live plugin's `ctx.emailContext({ tokens: [{ name, label }], flags: [{ name,
  label }] })`. The template list hides the templates only an inactive plugin could send (the three «
  … (lien de paiement) » ones of `online-payment`). The reminders' fallback line without a payment
  link reads « Contactez-nous pour le règlement. ».
- Rule 20, `tariff-recipes`: the erasure still clears the `seasonKey` tag, but the « à partir de »
  price announced to guests now prefers the seasons a recipe wrote by their `seasonRank` too, which the
  erasure keeps: erasing the recipes never changes that price (rule 20's « no erasure changes a
  price », for the price shown as well as the price billed).
- Rule 25: a value a rollback to v3.5 writes back into an old `app_settings` column (a new Google token
  after reconnecting) is carried into `plugin_settings` at the next boot, then never again: the last
  value seen of each copied column is kept in `legacy_settings_seen`, and only a change of the column
  since then is carried. An unchanged column is never re-copied, so an erasure stays erased. Applies to
  the nine columns of this phase's copy (Météo key, Google fields).
- Every text of the Plugins page and of the moved plugins is impersonal and short.
- Tests: `plugins-phase-1-sdk.unit.test.js` (+3: the URLs of a failed module, the « à partir de » price after erasure, the rollback carry-over), `PluginCard.erasure.test.jsx` (no « Activer » on a failed plugin), `EmailTemplatesPage` suites (variables from the server).

## 4. Architecture

> **Fat backend, thin frontend.** The list of data to erase, the plugin states, the email variables and
> the step availability are computed on the server. The client renders slots and the confirmation.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/registry.js` | C | What each module registered; `isLive(id)` = installed, active and registered without throwing |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/createContext.js` | C | A plugin's `ctx`: mount, route, reception, migrations, settings, jobs, events, emailContext, sasData, onInstall, onBoot, data, core, db, log |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/eventBus.js` | C | `emit` after commit (async, isolated per handler, live plugins only); `emailContext(id)` and `sasData(id)` merge live contributions |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/coreServices.js` | C | `ctx.core`, the running app's services a plugin may call (rule 11) |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/index.js` | C | What plugin files may `require`: `core`, db-bound core models, pricing and holiday helpers, roles, the public-API limiter, `.env.local` secrets |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/pluginMigrations.js` | C | Runs a module's migrations against the `plugin:<id>:<name>` ledger; forgets them on erasure |
| `server/src/plugins/sdk/` | `server/src/plugins/sdk/testing.js` | C | `applyPluginSchema(db, id)` — a module's tables on a bare test database |
| `server/src/plugins/` | `server/src/plugins/index.js` | C | The list of built-in modules |
| `server/src/plugins/` | `server/src/plugins/loader.js` | C | `registerAll` (failure → failed state; migrations + boot hooks of installed modules), `migrate`, `runInstallHooks`, `mountPublic`, `mountApi`, `startJobs`, `receptionMatchers` |
| `server/src/plugins/weather-alerts/` | `server/src/plugins/weather-alerts/index.js`, `server/src/plugins/weather-alerts/controller.js`, `server/src/plugins/weather-alerts/meteoVigilance.js`, `server/src/plugins/weather-alerts/meteoVigilanceLabels.js`, `server/src/plugins/weather-alerts/cacheModel.js`, `server/src/tests/` | C (moved) | Météo-France |
| `server/src/plugins/school-holidays/` | `server/src/plugins/school-holidays/index.js`, `server/src/plugins/school-holidays/routes.js`, `server/src/plugins/school-holidays/controller.js`, `server/src/plugins/school-holidays/model.js`, `server/src/plugins/school-holidays/sync.js`, `server/src/plugins/school-holidays/educationGouvClient.js`, `server/src/plugins/school-holidays/validation.js`, `server/src/tests/` | C (moved) | School holidays; the sync fixes of rule 27 |
| `server/src/plugins/google-calendar/` | `server/src/plugins/google-calendar/index.js`, `server/src/plugins/google-calendar/controller.js`, `server/src/plugins/google-calendar/model.js`, `server/src/plugins/google-calendar/sync.js`, `server/src/plugins/google-calendar/events.js`, `server/src/plugins/google-calendar/client.js`, `server/src/plugins/google-calendar/oauthClient.js`, `server/src/plugins/google-calendar/settings.js`, `server/src/tests/` | C (moved) | Google Agenda; `server/src/plugins/google-calendar/settings.js` gives the old accessors' API over `plugin_settings`; subscribes to the 5 events |
| `server/src/plugins/tariff-recipes/` | `server/src/plugins/tariff-recipes/index.js`, `server/src/plugins/tariff-recipes/controller.js`, `server/src/plugins/tariff-recipes/model.js`, `server/src/plugins/tariff-recipes/store.js`, `server/src/plugins/tariff-recipes/seasonPlan.js`, `server/src/plugins/tariff-recipes/horizon.js`, `server/src/plugins/tariff-recipes/recipes/*.json`, `server/src/tests/` | C (moved) | Recipes; the horizon pass left `server/src/scheduledTasks.js` |
| `server/src/plugins/gate-access/` | `server/src/plugins/gate-access/index.js`, `server/src/plugins/gate-access/controller.js`, `server/src/plugins/gate-access/publicRoutes.js`, `server/src/plugins/gate-access/requireConnector.js`, `server/src/plugins/gate-access/signResponse.js`, `server/src/plugins/gate-access/keysModel.js`, `server/src/plugins/gate-access/keys.js`, `server/src/plugins/gate-access/results.js`, `server/src/domains/reservations/utils/stayWindow.js`, `server/src/plugins/gate-access/invitationView.js`, `server/src/plugins/gate-access/emailContext.js`, `server/src/tests/` | C (moved) | Sowel connector; email variables; SAS data |
| `server/src/domains/settings/models/` | `server/src/domains/settings/models/pluginSettingsModel.js` | C | `plugin_settings`: get/set (secrets encrypted), raw, deleteAll, HTTP view |
| `server/src/domains/settings/models/` | `server/src/domains/settings/models/settingsModel.js` | T | Google and Météo columns out of `COLUMNS`, `ENCRYPTED_COLUMNS`, masks and accessors |
| `server/src/domains/settings/controllers/` | `server/src/plugins/hostSupport/pluginsController.js` | T | `failed` state, `hasModule`, `erasable`, `data`; migrations + install hooks on install; `DELETE ?purge=1`; settings endpoints |
| `server/src/domains/reservations/controllers/` | `server/src/domains/reservations/controllers/reservationsController.js`, `server/src/domains/reservations/controllers/reservationCancellationController.js`, `server/src/domains/dashboard/controllers/dashboardController.js`, `server/src/domains/devis/controllers/devisController.js` | T | Events instead of Google calls; the gate endpoint left `reservationsController` |
| `server/src/domains/settings/controllers/` | `server/src/plugins/sas/controller.js` | T | `pluginData` instead of `gateAccess` |
| `server/src/domains/settings/controllers/` | `server/src/domains/settings/controllers/settingsController.js`, `server/src/domains/emails/controllers/emailsController.js` | T | `weather` group removed; email context from `eventBus.emailContext` |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailContextBuilder.js` | T | `pluginContext` (`{ tokens, flags }`) instead of `gateInvitation` |
| `server/src/domains/emails/utils/` | `server/src/domains/emails/utils/emailAutoSendRunner.js`, `server/src/domains/emails/utils/guestEmailSequenceRunner.js`, `server/src/domains/reservations/utils/reservationEmailSender.js`, `server/src/domains/payments/utils/paymentPollRunner.js` | T | Plugin email context; an event instead of the Google push |
| `server/src/domains/settings/utils/` | `server/src/plugins/hostSupport/pluginsSchema.js`, `server/src/domains/settings/utils/settingsResponse.js`, `server/src/db/dbHygiene.js` | T | `plugin_settings` + copy migration; `weather` block and the school-holiday index removed |
| `server/src/domains/emails/utils/` | `server/src/plugins/hostSupport/pluginScheduling.js` | T | Checks `registry.isLive` |
| `server/src/middleware/` | `server/src/plugins/hostSupport/requirePlugin.js`, `server/src/middleware/enforceRoleAccess.js` | T | `registry.isLive`; plugin reception entries |
| `server/src/domains/calendar/models/` | `server/src/domains/calendar/models/propertyIcalModel.js` | T | `ical.imported` instead of the Google reconcile |
| `server/src/domains/reservations/routes/` | `server/src/domains/reservations/routes/reservations.js`, `server/src/domains/catalogue/routes/properties.js`, `server/src/domains/dashboard/routes/dashboard.js`, `server/src/domains/settings/routes/settings.js`, `server/src/plugins/hostSupport/pluginsRoutes.js` | T | Plugin routes out; `GET/PUT /:id/settings` in |
| `server/src/scheduledTasks.js`, `server/src/index.js` | | T | The 4 plugin jobs, their mounts and the connector secrets move to the modules; the loader is called |
| `server/src/database.js`, `server/src/schema.sql` | | T | Tables of the five and the 15-period seed out of the baseline; `plugin_settings` in |
| `package.json` | | T | Test glob adds `server/src/plugins/**/tests/*.test.js` |
| `server/scripts/seed-e2e.js` | | T | Creates the modules' tables of the seeded plugins |

No new npm dependency. `googleapis` and `qrcode` stay in `server/package.json`.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `client/src/plugins/sdk/` | `client/src/plugins/sdk/index.js` | C | What a plugin may import (rule 16); the four sale blocks re-pointed to their lazy wrappers and `useSaleComponentsReady` (rule 54, readings of 2026-11-18, loops t19 A19-1 and t20 UI20-1) |
| `client/src/components/` | `client/src/components/LazySaleComponents.jsx` | C | The four sale blocks as the SDK hands them out, their code apart from the first page; `preloadSaleComponents()` (once per session) and `useSaleComponentsReady(active)`; a block already loaded renders without suspending (rule 54, readings of 2026-11-18) |
| `client/src/plugins/hourly-resources/`, `client/src/plugins/sas/` | `client/src/plugins/hourly-resources/ResourceArrivalDialog.jsx`, `client/src/plugins/sas/ReservationSasDialog.jsx` | T | Start the sale blocks' code on open and show their content once it is there (rule 54, reading of 2026-11-18, loop t20 UI20-1) |
| `client/src/plugins/hourly-resources/`, `client/src/plugins/sas/`, `client/src/components/` | `client/src/plugins/hourly-resources/ResourceArrivalDialog.jsx`, ~~`client/src/plugins/hourly-resources/ResourceBookingDialog.jsx`~~, `client/src/plugins/hourly-resources/BookingInvoiceBlock.jsx`, `client/src/plugins/sas/ReservationSasDialog.jsx`, ~~`client/src/plugins/sas/SasStayPaymentPage.jsx`~~, `client/src/components/StandaloneSaleDialog.jsx` | T | A block that waits for a second request is drawn pending with the content and filled by the answer (rule 54, reading of 2026-11-18, loop t21 UI21-1) |
| `client/src/components/` | `client/src/components/FocusKeeper.jsx`, `client/src/components/FormDialog.jsx` (prop `sheet`) | C | A region that keeps the focus when an answer removes, disables or hides the control holding it; a form dialog that hangs from the top at full height so an answer adds content without moving anything (rule 54, reading of 2026-11-18, loop t22) |
| `client/src/plugins/sdk/` | `client/src/plugins/sdk/registry.js`, `client/src/plugins/sdk/useSlot.js`, `client/src/plugins/sdk/Slot.jsx` | C | Contributions by slot; the active ones (`usePlugin` once per module); lazy rendering in place |
| `client/src/plugins/` | `client/src/plugins/index.js` | C | The list of client modules |
| `client/src/plugins/weather-alerts/` | `client/src/plugins/weather-alerts/index.js`, `client/src/plugins/weather-alerts/SettingsWeatherSection.jsx`, `client/src/plugins/weather-alerts/SasWeatherAlertPage.jsx`, `client/src/plugins/weather-alerts/sasStep.jsx`, `client/src/__tests__/` | C (moved) | The settings card saves through `/api/plugins/weather-alerts/settings`; the SAS step loads its alerts |
| `client/src/plugins/school-holidays/` | `client/src/plugins/school-holidays/index.js`, `client/src/plugins/school-holidays/SchoolHolidaysPage.jsx`, 5 components, `client/src/plugins/school-holidays/markers.js`, `client/src/plugins/school-holidays/holidayInfo.js`, `client/src/plugins/school-holidays/zoneColors.js`, ~~`client/src/plugins/school-holidays/schoolYear.js`~~ | C (moved) | Route, tab, calendar markers |
| `client/src/plugins/google-calendar/` | `client/src/plugins/google-calendar/index.js`, `client/src/plugins/google-calendar/SettingsGoogleCalendarSection.jsx`, `client/src/__tests__/` | C (moved) | |
| `client/src/plugins/tariff-recipes/` | `client/src/plugins/tariff-recipes/index.js`, `client/src/plugins/tariff-recipes/TariffRecipesPage.jsx`, `client/src/plugins/tariff-recipes/TariffRecipeCard.jsx`, `client/src/plugins/tariff-recipes/TariffRecipeRunsAlert.jsx`, `client/src/plugins/tariff-recipes/TariffChangeJournal.jsx`, `client/src/__tests__/` | C (moved) | |
| `client/src/plugins/gate-access/` | `client/src/plugins/gate-access/index.js`, ~~`client/src/plugins/gate-access/GateAccessCard.jsx`~~, `client/src/plugins/gate-access/GateKeysAlert.jsx`, `client/src/plugins/gate-access/SettingsGateAccessSection.jsx`, `client/src/plugins/gate-access/SasGateAccessStep.jsx`, `client/src/__tests__/` | C (moved) | |
| `client/src/components/sas/` | `client/src/components/sas/SasKeypadCode.jsx` | C | The keypad code, large and dictable (generic within the SAS; exported by the SDK) |
| `client/src/hooks/` | `client/src/hooks/useDayMarkers.js` | C | Loads the plugins' day markers; `markersFor`, `legend`, `captions` |
| `client/src/App.jsx` | | T | Routes of modules, lazily loaded behind the phase 0 guard |
| `client/src/pages/` | `client/src/pages/Dashboard.jsx`, `client/src/pages/ReservationPage.jsx`, `client/src/pages/CalendarPage.jsx`, `client/src/pages/PropertyPricingSeasonsPage.jsx`, `client/src/pages/SeasonsClosuresPage.jsx`, `client/src/pages/EmailTemplatesPage.jsx`, `client/src/pages/PluginsPage.jsx`, `client/src/pages/PluginsPage.jsx` | T | Slots instead of the phase 0 gates of the five |
| `client/src/components/` | `client/src/components/CalendarDayCell.jsx`, ~~`client/src/components/CalendarWeekView.jsx`~~, `client/src/plugins/sas/ReservationSasDialog.jsx`, `client/src/components/SettingsCompanySection.jsx`, `client/src/components/PluginCard.jsx` | T | Markers; plugin steps and the portal step; portal code under `sas`; erasure and failed state |
| `client/src/constants/` | `client/src/constants/plugins.js`, `client/src/constants/roles.js`, `client/src/constants/settingsMenu.js` | T | Routes, roles and menu entries of modules merged in |
| `client/src/hooks/`, `client/src/utils/` | `client/src/hooks/useSettingsForm.js`, `client/src/utils/calendarVisuals.js` | T | `weather` group and `ZONE_COLORS` re-export removed |
| `client/src/services/pluginsApi.js` | | T | `getPluginSettings`, `savePluginSettings`, `uninstallPlugin(id, { purge })` |

**Component reuse declaration:** `Slot` and `useDayMarkers` are generic. `SasKeypadCode` is shared by
the SAS and the gate plugin. The erasure confirmation stays inside `PluginCard`, its only user.

### 4.3 API contract

| Method | Endpoint | Change |
|---|---|---|
| GET | `/api/plugins` | each plugin gains `hasModule`, `erasable` and `data: [{ label, count }]` (installed erasable plugins only); `state` may be `'failed'` |
| DELETE | `/api/plugins/:id?purge=1` | erases the data (rule 12) then uninstalls; 409 `NOT_ERASABLE` for a plugin without module; the phase 0 refusals apply (rule 23); 500 `PLUGIN_PURGE_FAILED` rolls back |
| POST | `/api/plugins/:id/install` | runs the plugin's migrations then its install hooks; 500 `PLUGIN_MIGRATION_FAILED` |
| GET | `/api/plugins/:id/settings` | `{ <key>: value, <secretKey>Set: bool }` for the declared keys; 404 `NO_SETTINGS`. Admin only |
| PUT | `/api/plugins/:id/settings` | `{ <key>: value }`; 400 `UNKNOWN_SETTING`; `''` on a secret keeps it, `null` clears it |
| GET | `/api/reservations/:id/sas` | `gateAccess` replaced by `pluginData: { <pluginId>: {…} }`, live plugins only (rule 17) |
| GET/PUT | `/api/settings` | the `weather` group disappears |
| GET | `/api/google-calendar/oauth/callback` | redirects to `/settings/integrations?google=<result>` (rule 19) |
| — | every other plugin URL | **unchanged** (rule 5) |

## 5. Data model

```sql
CREATE TABLE IF NOT EXISTS plugin_settings (
  plugin_id  TEXT NOT NULL,
  key        TEXT NOT NULL,
  value      TEXT,                          -- encrypted blob when the key is declared secret
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (plugin_id, key)
);
```

**Migration `plugin_settings_from_app_settings_v1`** (ledger, runs once): copies
`meteoFranceApiKeyEncrypted` → (`weather-alerts`, `apiKey`), and `googleCalendarId`,
`googleOAuthRefreshTokenEncrypted`, `googleOAuthConnectedEmail`, `googleOAuthConnectedAt`,
`googleCalendarSummary`, `googleLastSyncAt`, `googleLastSyncOk`, `googleLastSyncDetail` →
`google-calendar` keys of the same meaning. Encrypted blobs are copied byte for byte. Empty values are not
copied.

**Tables that move from the core baseline to plugin migrations** (created on install; untouched on
existing databases):
- `weather_vigilance_cache`;
- `school_holidays` and `school_holidays_sync_state`, with the `externalRef` index;
- `tariff_recipe_runs`;
- `gate_key_results` and `gate_connector_state`.

**Data impact:** no row changes on an existing database, apart from the settings copy. Old
`app_settings` columns stay (unread) for one release, so rolling back to v3.5 finds its data intact.

## 6. UI / UX

The only visible change is the uninstall confirmation of the five moved plugins (rules 21–22). It is shown
interactively in the summary page. Copy:

- Checkbox « Effacer aussi ses données », unticked.
- Unticked note: « Données conservées. »
- Ticked note: « Seront effacés : <lines> . C'est définitif. »
- Buttons: « Désinstaller » → second click « Confirmer la désinstallation » (unticked) or « Désinstaller et
  effacer » (ticked, `error` colour).
- Failed plugin: `StatusBadge` « Erreur » (error) and the line « Échec du démarrage. »

The other visible changes are fixes. Rule 17 shows the portal step without Sowel when a keypad code is
filled. Rule 19 brings the Google message back. Rule 27 makes the next school-holiday sync import every
period on its right days: on Solio the calendar dots of the synced periods move one day later (Saturday,
not Friday), and 2027-2028 appears.

**Responsive:** the checkbox and the note stack under the card's actions on `xs`; the confirm button is
full width (44 px). Nothing else moves.

## 7. Test plan

### Server — `server/src/tests/plugins-phase-1-sdk.unit.test.js` (28 tests)
- **Modules and isolation (rules 1-4, 11):** the five listed; the import walk on the real tree and on
  planted violations; a module that throws is failed, 404, the others mounted, `state: 'failed'`.
- **Routes (rule 5):** every moved URL answers 404 `PLUGIN_INACTIVE` while off; a route under a core
  prefix leaves the core routes beside it alone; mounts refused outside `/api/` and `/public/`;
  reception entries joined.
- **Tables (rules 6, 25, 26):** no table and none in `schema.sql` before install; install creates them
  and records the ledger; no-op and once on an existing database; a failed migration refuses the
  install and records nothing.
- **Settings (rules 7, 25):** secret encrypted and masked; `''` keeps, `null` clears; unknown key 400;
  the copy migration byte for byte and once.
- **Jobs (rule 8):** today's intervals and boot delays; skipped while inactive; a throw is logged.
- **Events (rule 9):** the former call sites emit the right event and nothing else calls Google; live
  plugins only; a throwing handler isolated; Google subscribed to the five events.
- **Email variables (rule 10):** filled while active, empty and false otherwise; the four paths.
- **Erasure (rules 12, 20, 22-24):** `data` lines; purge drops tables, settings and ledger rows and a
  reinstall starts empty; `NOT_ERASABLE`; refusals apply; recipes keep every season and price; a failed
  purge rolls back.
- **Rules 17-18:** `pluginData` only for live plugins, no gate field in the SAS payload; connector keys
  from the plugin only.

### Server — other new tests
- `plugins/google-calendar/tests/settings.unit.test.js` (4) — the Google connection in `plugin_settings`
  (moved from `settings-model-encryption`, which now tests the SMTP secret).
- `plugins/school-holidays/tests/school-holidays-sync-dates.unit.test.js` (5) — rule 27.
- Rule 19 is cited on the moved OAuth flow tests (`google-oauth-flow`), whose redirect assertions changed.
- `plugins-sdk-core-module-floor.unit.test.js` (5: 3 at the audit 2026-10-27, 4 on master, +1 loop t6 S6-3 — the `buildArrivalSeed` floor of rule 57) — every `coreModule()` module and dated
  name a plugin uses exists at the floor of its `sdk` range; the history dates every contract module.

### Moved tests
The tests of the five plugins moved with their code into `server/src/plugins/<id>/tests/` and
`client/src/plugins/<id>/__tests__/`, with their imports updated and their assertions unchanged. There
are three exceptions:
- the OAuth redirect (rule 19);
- the gate email test, which builds its context through the plugin (rule 10);
- the Intégrations test, where the weather key is now saved through the plugin settings (rule 7).

The phase 0 source-string assertions on `index.js` and `scheduledTasks.js` now cover the seven plugins
still in the core. Server: 4,611 tests after, of which 37 are new. Client: 1,416 before, 1,434 after.

### Client (Vitest) — 18 new tests
- `plugins/sdk/__tests__/registry.test.jsx` (7) — the module list; the isolation walk (rules 3, 16);
  slot filtering and order; `<Slot>` lazy and gated; contributed routes and roles (rule 15); the
  recipes menu entry.
- `components/__tests__/PluginCard.erasure.test.jsx` (4) — rules 4, 21, 22.
- `components/sas/__tests__/ReservationSasDialog.plugins.test.jsx` (5) — the portal step without Sowel,
  with a Sowel key, and absent (rule 17); the weather step gated and shown (rule 13).
- `components/__tests__/SettingsCompanySection.portal-code.test.jsx` (2) — rule 17.
- `components/__tests__/LazySaleComponents.lazy.test.jsx` (6) — rule 54 (reading of 2026-11-18, loop t19 A19-1): the SDK exports are the
  lazy wrappers, each renders the real block with its props, « Vente hors séjour » is not fetched until its first `open`.
- `components/__tests__/LazySaleComponents.preload.test.jsx` (6) — rule 54 (reading of 2026-11-18, loop t20 UI20-1): an inactive
  consumer starts nothing, an active one the four imports, once; once loaded every block is in the first paint. Each test of this file and of
  `LazySaleComponents.lazy` takes a fresh module registry (`vi.resetModules` + `vi.doMock`), so the session-wide memoised imports never leak
  from one test to the next and the outcome is the same in any order (loop t21 A21-1, shuffled seeds 1-12).
- `hooks/__tests__/useLatestPreview.disabled-draft.test.jsx` (16: −2 loop t26, the counter no longer a member) — rule 54 (reading of 2026-11-19, loop t25 UI25-1): a draft that cannot be asked shows no older answer; hook rows and one row per member screen, read from the code.
- `hooks/__tests__/useLatestPreview.non-amount-fields.test.jsx` (8) — rule 54 (reading of 2026-11-19, loop t26 UI26-1): a field that decides no amount, typed key by key, keeps the figures, the payment and the typed tender lines; every consumer read from the code has its row or says why none.
- `plugins/online-payment/__tests__/parseEuroInput.trailing-separator.test.jsx` (15) and `components/reservation/__tests__/PlatformPenaltyDialog.trailing-separator.test.jsx` (7) — rule 54 (reading of 2026-11-19, loop t25 verifier): « 100, » is 100,00; the penalty refuses more than two decimals.
- `hooks/__tests__/useLatestPreview.failed-recompute.test.jsx` (25: +1 loop t26 verifier, « Ajouter un produit »; +1 loop t26 UI26-2, the mid-stay note; +7 loop t24 UI24-2, the hook's table of a failure owned by its draft; +4 loop t24 S24-2, a disabled draft ends the failure; +2 loop t24 A24-2, the SAS tender lines and button) — rule 54 (reading of 2026-11-18, loop t23 S23-1): a failed request
  makes the answer unknown until a new one; every money preview screen, read from the code, shows no figure of the older answer, no live
  money field set from it, the reason with « Réessayer » (kept while the retry is asked), a disabled commit, every draft input still
  mounted, the focus never on the page or the dialog root, then the new answer; « Rattacher » disabled while the credit list is unknown.
- `components/__tests__/LazySaleComponents.late-chunks.test.jsx` (3) — rule 54 (reading of 2026-11-18, loop t22 A22-1, loop t23 UI23-1;
  specs/tech/server-test-isolation.md rule 23): every TEST gets the four blocks' code cold and late (`src/setupLateSaleChunks.js` resets
  them before each test), a later test of the same file included; the dialogs waiting for it, read from the code, each have a suite.
- `components/__tests__/LazySaleComponents.consumers.test.jsx` (5) — rule 54 (loop t20 UI20-1): the consumers enumerated from the code
  equal the table; each asks for the blocks when opened, keeps its content back until they are there, and starts nothing when closed.
- `components/__tests__/SaleDialogs.commit-label-pending.test.jsx` (4) — rule 54 (reading of 2026-11-18, loop t24 second pass;
  outside-booking-sas rule 54 reading of the same day): through a pending edit the commit label of every screen that previews through
  `useLatestPreview` (read from the code) stays stable and no false refusal of a stale (draft, payment) pair is drawn.
- `components/__tests__/SaleDialogs.pending-blocks.test.jsx` (10: +1 loop t26, « Total de la note » of the mid-stay note) — rule 54 (reading of 2026-11-18, loop t21 UI21-1): the dialogs that ask a
  second request and render a sale block, enumerated from the code, equal the table; « Facture » (arrival, booking), « Séjour à régler »
  (SAS) and « Total » (counter) are drawn pending with the content, then filled; the arrival's « Facture » through its four outcomes
  (accepted, refused with a caption, silent, failed), each keeping the pending block's height (outside-booking-sas rule 54); unticking the box gives the reserved height back (a gesture resizes).
  Loop t22 UI22-1: every row also finds no usable control inside a `data-pending-block` (the « Facture » address disabled while pending).
- `components/__tests__/SaleDialogs.focus-on-answer.test.jsx` (18: +1 loop t26, the mid-stay note's « Réessayer »; +3 loop t23, the « Réessayer » of the penalty, the payout split and the
  credit link dialogs, now `FocusKeeper` regions, goes with the failure and the focus stays in the content, not on the dialog root) — rule 54 (reading of 2026-11-18, loop t22 UI22-1): every file that
  draws a `FocusKeeper`, enumerated from the code, has its rows; the control an answer (or « Réessayer ») takes away held the focus, and the
  focus ends in the dialog, never on the page — the arrival's « Facture » address through a second answer accepted / refused / silent /
  « Caisse interne », the booking dialog's, the block alone, the counter's « Réessayer », « Retirer », « Percevoir maintenant », the minted
  link, the SAS « Séjour » page's « Réessayer ».
- `hooks/__tests__/useLatestPreview.draft-back.test.jsx` (6: +2 the reuse on re-enable, opted in or not) — rule 58 (readings of 2026-11-19 and 2026-11-20, loop t26): a draft back to the one on its way keeps that request, back to the latest accepted answer is current and not pending, back to a failed one is asked afresh; the answer kept from before a failure put aside is never current, not even for the render before its new request.
- `hooks/__tests__/useMoneyCommit.identity.test.jsx` (3), `components/__tests__/TenderLines.typed-lines.test.jsx` (2), `components/__tests__/MoneyActions.focus.test.jsx` (1) — rule 58 (reading of 2026-11-20): the identity gate, a typed line kept when the next one is removed, the shortfall choice back on its own due, the actions row keeping the focus.
- `__tests__/moneyDialogs.invariants.*.test.jsx` (10 files, 22 tests) — rule 58 (loop t26): the generative harness
  (`__tests__/moneyDialogsHarness.jsx`), one suite per family — `counter` (1), `visit` (1), `booking` (1), `sas` (2: arrival, departure),
  `note` (1), `penalty` (1), `reconciliation` (2: split, link), `fiche` (1: « Encaisser en une fois » and a ledger row's `PaymentMarkForm`), `product` (1: « Ajouter un produit »)
  — each running its fixed seeds (1-3 seeds × 25-30 steps) and every seed a long run found, at 60 steps (visit 229, 402, 782, 895;
  booking 263, 275, 307, 738, 841, 944, 1312, 1592, 1706; counter 258, 321, 498, 551; SAS arrival 210, 211, 224, 227, 229, 235, 257, 298,
  306, 307, 332, 334, 335; note 215, 290, 319, 400; split 383; link 273, 289, 309, 389; fiche 461), checking I1-I6 after every step — about
  120 s on one worker, the booking file the longest (≈ 41 s); `coverage` (11): the members read from the code equal the table, each
  family has its suite rendering its dialog. Run locally with 0 violations: seeds 1-200 × 60 steps for every family (before the two
  `useLatestPreview` fixes of the long run), then on the final code seeds 201-1000 × 60 for the visit, the booking, the counter and the SAS
  and 201-600 × 60 for the others, plus the pinned seeds.
- `components/__tests__/FocusKeeper.test.jsx` (7) — a focused control removed, disabled, hidden, or hidden with its nearest region: the
  focus lands on the nearest region still drawn; a control that stays keeps it; a control the operator left is never taken back; no Tab stop.

### E2E
- `plugins/plugins-page.spec.js`: + Météo uninstalled with erasure, then reinstalled → the key is gone.
  Météo rather than school holidays: a reinstall of the latter syncs from education.gouv over the
  network, and other specs open its page in parallel.
- `seed-e2e.js` creates the modules' tables; the E2E encryption key is now valid base64 of 32 bytes (it
  never was — no spec stored a secret before).
- The full suite runs unchanged: 90 passed, 1 skipped (pre-existing).

### Manual verification (done 2026-09-28, shadow on port 4101)
- **Upgrade path:** a fresh copy of the dev database at v3.5 (no phase 0), secrets purged, a test
  Météo key set. At boot: the 12 plugins installed, the key copied to `plugin_settings` still
  encrypted, the four plugin migrations recorded on the existing tables.
- **Screens:**
  - Intégrations shows Google, Neat, Météo (key « Modifier ») and Sowel in the former order, at 375 px;
  - Vacances & fermetures: the tabs are right, and « Recettes tarifaires » sits after « Options & ressources »;
  - the Gîte calendar shows the zone dots from Saturday 17 October to Sunday 1 November;
  - the arrival SAS « Portail » step shows the keypad code, with no Sowel key for the stay;
  - dashboard, reservation, pricing seasons, emails and planning load without a failed call.
- **Erasure:** school holidays uninstalled with « Effacer aussi ses données »:
  - the confirmation lists « 16 périodes de vacances · l'état de synchronisation »;
  - the route answers 404 and the tables are dropped;
  - the reinstall synced 12 official periods on their Paris days.
- **Rule 19:** `/settings?google=connected` lands on Établissement without the message (the bug), and
  `/settings/integrations?google=connected` shows « Compte Google connecté ✓ ».
- **Not checked by hand:** a real Google push. The shadow has no OAuth client; the event
  wiring is covered by the unit tests.


> 2026-12-13 — SDK 2.80.0 ([quote-full-or-installments.md](../payments/quote-full-or-installments.md) rules 16-21, 27): the core module `quoteTransferMatching` (`decide`, `confirm`, `recordPaid`, `announce`,
> `judge`, `events`, `parseReference`, `referenceNumberOfStay`, `reasonText`, `candidatesOf`, `defaultDeps`: what a bank credit says about an open devis and the one entry point that turns a devis paid by
> transfer into a reservation) and the plugin event `morning.before-notices` (`{}`, awaited by the 08:00 pass before the installment mails; the bank reconciliation answers it with its morning read).

## 8. Out of scope

- **The seven other plugins:** SAS, linen, hourly resources, website booking, Neat, Qonto and
  accounting export move in phases 2 and 3.
- **Downloads:** the registry, packages, signatures and version ranges come in phase 4, when plugin
  modules become separate bundles.
- **Dropping the old `app_settings` columns:** in a later release, once rollback to v3.5 no longer
  matters.
- **Connector keys:** rotating the Sowel connector keys on erasure.
- **Plugin HTTP wrappers:** the client `api.js` methods of the five plugins move with their bundles in
  phase 4.
- **Solio's leftover « Été 2027 » period:** a hand-typed seed row that an earlier sync could not
  adopt; the operator deletes it from the Vacances tab (rule 27).
- **Sandboxing:** plugins run in-process with full database access (study §8.2 point 5).

## 9. Open questions

None at this stage. P1–P4 were decided by the owner on 2026-09-28 (§1).
