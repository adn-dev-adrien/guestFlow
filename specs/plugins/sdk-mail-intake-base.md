# SDK mail-intake base — one shared reader for the Airbnb and Gîtes de France intake plugins

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/sdk-mail-intake-base` _(user-managed)_ |
| **Created** | 2026-12-18 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

Two plugins read booking mails from the operator's mailbox and fill the iCal fiche:
`server/src/plugins/airbnb-intake/` (`specs/platforms/airbnb-mail-intake.md`) and
`server/src/plugins/gites-de-france-intake/` (`specs/platforms/gites-de-france-mail-intake.md`). The second was
copied from the first and the two have been patched in step ever since (audits r3–r5, R22, R42: every finding
was fixed twice). Diffing the twins (2026-12-18, master `b3b5b9743`) gives:

| File (server) | Lines A / G | What differs |
|---|---|---|
| `intakesModel.js` | 109 / 109 | Table `airbnb_intakes` / `gdf_intakes`; reference column `confirmationCode` / `dossierNumber`; method name `codeAlreadyHandled` / `dossierAlreadyHandled`; GdF adds `needs_rent` to the « already handled » list and to `listAttention`. Nothing else. |
| `intakeService.js` `runPass` + `readPass` | 75 / 75 | The « nothing mapped » skip (condition + French reason); the classify step (below); the reference field name of the inserted row; rule numbers in comments. The `take` / `isolate` / `readMails` call / `listOpen` outcome loop are byte-identical. |
| `index.js` wiring (L110–187) | 78 / 78 | `bootDelayMs` 3 min / 2 min; the mount path, attention key and rank (`/api/airbnb-intake`, `airbnb-intake`, 65 / `/api/gdf-intake`, `gdf-intake`, 60); Airbnb's `/mailbox` adds `detected`; GdF's `/:id/apply` passes `{ rent }` from the body; the `ctx.data` label (« mails Airbnb lus » / « mails de réservation lus »). |
| `index.js` settings + `unknownLogementKey` | 30 / 30 | Default `senderAddress`; the map setting (`listings` / `giteNumbers`) and its validator. `unknownLogementKey` is identical but for the setting key — and identical, a third time, in `server/src/plugins/booking-intake/index.js` (`hotelIds`). |
| `attention.js` | 13 / 13 | The platform label in two French titles. |

The classify step is the only behavioural difference inside the shared pass:

- **Airbnb** tests « is this a booking mail? » (`isBookingMail`) **before** parsing; another kind of mail is stored
  `ignored` « Autre type de mail » and **not counted** in the pass's `read` (its test asserts `{ read: 0 }`).
- **GdF** parses first; only a failed parse is tested for « nouvelle réservation »; another kind of mail is stored
  `ignored` « Autre type de mail » and **counted** in `read` (`remember('Autre type de mail', true)`, its test asserts
  `{ read: 1 }`).

The rest of each service (matching, `hasContact`, the rent choice and `needs_rent`, the payment block, the banner
and attention payloads) is genuinely different business and stays in the plugins.

**A guard that never engages.** Each `intakeService.js` keeps a single-flight `running` promise
(`server/src/plugins/airbnb-intake/intakeService.js:156`), but `index.js` builds a new service on every
`service()` call, so that promise is never shared between the job tick and « Relever maintenant ». Only the guard
at `register()` scope of `index.js` works (rule 31(c) of both specs, proven by
`server/src/tests/mail-intake-single-flight.unit.test.js`). Rule 31(c) even documents both (« the service keeps its
own guard too »).

**Client.** `client/src/plugins/airbnb-intake/SettingsSection.jsx` (168) and
`client/src/plugins/gites-de-france-intake/SettingsSection.jsx` (165) differ only in the title, the intro sentence,
the map setting and its per-property field, the three API calls, and one clause of `describePass` (`needs_rent`).
`IntakeBanner.jsx` and `IntakeAlert.jsx` already share their frame (`IntakeBanner`, `AttentionCard`,
`ReservationLinkLine` from `client/src/plugins/sdk/index.js`); what is left in them is per-platform content.
`client/src/plugins/booking-intake/` (userscript push, different settings) shares nothing worth a component.

## 2. Goal

The two mail-intake plugins read, store, retry, cap and report mails through one SDK base, so the next fix to the
reader is made once — with no change the operator can see, and no change to any stored row.

## 3. Functional rules

### 3.A What the base owns

1. **Store.** The intake table — its three boot migrations (`intakes_table_v1`, `intakes_sender_verified_v2`,
   `intakes_parser_version_v3`, names unchanged so no plugin re-runs them), the row hydration and every query of
   today's `intakesModel.js` — is built by the SDK from `{ table, refColumn, waitingStatuses }`. `waitingStatuses`
   (default `[]`; GdF `['needs_rent']`) are the statuses where the fiche is written but the operator still has to
   act: they count as « already handled » for a second mail of the same reference **and** appear in the dashboard
   list. That one list replaces both GdF special cases. `codeAlreadyHandled` / `dossierAlreadyHandled` become
   `refAlreadyHandled(ref, exceptId)`; `insert` keeps taking the reference under the column's own name
   (`confirmationCode` / `dossierNumber`), so every caller and test fixture is unchanged.
2. **Read pass.** The SDK owns the pass of rules 30–34 of both specs: the mailbox gate (« Boîte mail non
   configurée »), the plugin's own skip reason, the purge of `ignored` rows older than 30 + 1 days, the reader call
   with `seen` / `onMail` / `limit: 200` / `onCap`, « Mail trop volumineux », the parse-failure row (`error` when the
   sender is verified, `ignored` otherwise, stamped with `parserVersion`), the per-mail isolation (`SQLITE_*` →
   nothing stored, retried; any other throw → « Erreur de lecture : … »), the count of rows really written, then the
   `listOpen()` loop where one intake that throws is recorded « Erreur inattendue : … » and the loop goes on. The
   result shape is unchanged: `{ skipped }` or `{ read, unread?, <status>: n }`.
3. **Classify is the plugin's.** The plugin hands the pass one function `classify(mail)` returning exactly one of
   `{ booking, ref }`, `{ error }` (a booking mail that does not parse) or `{ ignored: '<reason>' }` (not an intake).
   Each plugin keeps its own order of tests inside it, so Airbnb still tests `isBookingMail` before parsing and GdF
   still tests « nouvelle réservation » only after a failed parse. No parameter describes that order.
4. **The « Autre type de mail » count** (GdF counts it in `read`, Airbnb does not) is unified on Airbnb's (not
   counted, decided 2026-12-18): `counted` is never added to the SDK. Until its own commit, GdF keeps counting it.
5. **One single-flight guard, in one place.** The pass function of the SDK has no guard. The mount (rule 6) holds
   the only `running` promise, at `register()` scope, shared by the job tick and `POST /run` — the guard that works
   today. The services' own `running` guards are deleted. Observable behaviour is unchanged: in production the
   service guard never engaged; in the per-plugin rule 31 test (two `service.runPass()` at once) the second pass
   writes nothing (`insert … ON CONFLICT DO NOTHING`), finds no open row left by the first (the outcome loop runs
   synchronously after the shared `await`), and both promises fulfil with one row — the assertions of that test.
6. **Mount.** The SDK wires, from the plugin's options: the lazy store and its migrations, the IMAP config
   (`mailboxConfig()`, today's identical function), `noteUnread` (rule 32(b): two capped passes in a row), the
   guarded `runPass` that stamps `lastRunAt`, the `mail-intake` job (with `isPlatform`: `ical.imported` and a 5-min tick while a fiche awaits its
   mail, `specs/platforms/mail-intake-on-ical-arrival.md`; without: 15-min tick, `pollEveryHours` gate),
     `bootDelayMs` from the plugin: 180 s Airbnb, 120 s GdF — rule 2 of each spec and `plugins-phase-1-sdk` rule 8),
   the router (`GET /`, `POST /run`, `POST /test-mailbox`, `GET /mailbox`, `GET /reservation/:reservationId`,
   `POST /:intakeId/apply`, `POST /:intakeId/dismiss`) mounted at the plugin's path, `ctx.attention`, and
   `ctx.data` (table, purge, the plugin's label).
7. **`POST /:intakeId/apply` passes the request body through**: `service.applyFromBanner(id, req.body || {})`.
   GdF destructures `{ rent }` from it as today; Airbnb's `applyFromBanner(id)` ignores a second argument. No
   GdF word enters the SDK.
8. **`GET /mailbox`** answers today's six fields, plus whatever the plugin's optional `mailboxInfo()` returns
   (Airbnb: `detected`, rule 11). GdF passes none.
9. **Home line.** `summarizeMails(platformLabel)` returns today's `summarize`: « Mails <label> non lus : N
   (afflux). » / « Mails <label> à vérifier », byte for byte with `'Airbnb'` and `'Gîtes de France'`. Each
   `attention.js` keeps its export (four tests require it) as a one-line binding.
10. **Logement keys.** `sdk.unknownLogementKey(ctx, settingKey)` returns today's validator (Airbnb rule 37, GdF
    rule 36, Booking rule 38: a key names a logement of `read_properties` or one already stored, compared as
    written; « Logement inconnu. »). It is a top-level SDK entry, not under `mailIntake`, because a third plugin uses
    it (Open question 2).

### 3.B What stays in each plugin

11. Settings declarations (`ctx.settings.declare`) stay in each `index.js`: defaults, validators and support locks
    are the plugin's contract, and `tests/internal-counters.unit.test.js` of each plugin reads them from that file.
   > **Sans test** — structure: where the declarations live; each plugin's settings suite exercises them
12. Each service keeps `match`, `isUntouched`, `process` (GdF's extra `hasContact` step, the `unmapped` reason),
    `apply`, GdF's `chooseRent` / `needs_rent`, Airbnb's notes and payment block, `blockFor`, `attention` (Airbnb
    shapes the text server-side, GdF returns rows — unchanged here), `applyFromBanner`, and the « nothing mapped »
    skip reason (handed to the pass as `skipReason()`).
   > **Sans test** — structure: what stays in each service; the plugins' own suites exercise it
13. Small helpers (`frDate`, `localDay`, `isCleaning`, `isUntouched`) stay duplicated: each would become an SDK entry
    point forever (removal = SDK major) to save under ten lines.
   > **Sans test** — a decision not to share code, nothing to observe
14. Airbnb's `ctx.platformLinks.provide('airbnb', …)` and GdF's `commissionPercent` stay in their `index.js`, using
    the `service()` the mount returns.
   > **Sans test** — structure: what stays in each `index.js`

### 3.C No change

15. Table and column names, indexes, migration names and row contents are unchanged (§5). The API paths, request
    and response bodies, French strings, job names, intervals and boot delays are unchanged.
   > **Sans test** — no change is the rule; the plugins' unchanged suites are the proof
16. Rules of `specs/platforms/airbnb-mail-intake.md` and `specs/platforms/gites-de-france-mail-intake.md` touched
    by this refactor — numbers are identities, none is renumbered: Airbnb 2, 11, 17, 19, 22, 26, 30, 31, 32, 33, 34,
    36, 37; GdF 2, 18, 25, 30, 31, 32, 33, 36. Their behaviour is unchanged. Only one sentence moves, in rule 31(c)
    of both: « the service keeps its own guard too » becomes « the guard lives in the SDK mount
    (`specs/plugins/sdk-mail-intake-base.md` rule 5) ». Their §4.2 tables say which file now holds what.
   > **Sans test** — documentation rule
17. The SDK change is additive: an SDK **minor** (`server/src/plugins/sdk/version.js` semver note). No version moves in
    the PR (`specs/plugins/release-versions-from-fragments.md` rule 5): an `sdk--added--…` fragment plus one
    `changed` fragment per plugin; the release then gives both plugins `sdk: "^<new SDK>"` (rule 15 there), so a new
    plugin package never loads on a core without the base, and the old packages keep working on the new core.
   > **Sans test** — versioning rule, checked by `check-plugin-versions`

18. **The last pass says why it read nothing (2026-12-25, loop dec3).** The mount keeps the outcome of the last pass in the internal setting `lastOutcome` (declared by each mail-intake plugin): the pass's `skipped` sentence, `Boîte illisible : <error>` when it threw, empty when it read. `GET /mailbox` returns it beside `lastRunAt` (the stamp still paces the job). The card shows « Aucune relève : <reason>. » as a warning line instead of « Dernière relève… » while an outcome stands, « Boîte lue » only when `hasPassword`, and the last read's day in the browser's local zone (not the UTC day).
    Tests: `server/src/tests/mail-intake-last-outcome.unit.test.js`, `client/src/plugins/sdk/__tests__/MailIntakeSettings.lastpass.test.jsx`.

**Edge cases:**
- Mailbox not configured **and** nothing mapped → « Boîte mail non configurée » first, as today (the base checks the
  mailbox before calling `skipReason()`).
- A plugin is purged (`ctx.data` purge) → the mount drops its cached store, as `model = null` does today.
- `POST /:intakeId/apply` with no body → `{}` reaches the service; GdF reads `rent` as `undefined`, as today.
- A pass that throws → `noteUnread(0)`, the error propagates (502 on `/run`; the job stamps `lastRunAt` and logs),
  as today.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin SDK | `server/src/plugins/sdk/mailIntake.js` | C | `intakesTable`, `readPass`, `mount`, `summarizeMails` (rules 1–9). Names no plugin, table or path (the three plugins' isolation tests scan the whole tree). ~270 lines. |
| plugin SDK | `server/src/plugins/sdk/index.js` | T | Exposes `mailIntake` (lazy `require`, like `mailbox`) and `unknownLogementKey` (rule 10). |
| plugin SDK | `server/src/plugins/sdk/version.js` | — | Untouched: the release sets the number (rule 17). |
| plugin | `server/src/plugins/airbnb-intake/intakesModel.js` | T | One binding: `intakesTable({ table: 'airbnb_intakes', refColumn: 'confirmationCode' })`, re-exported under today's names (`buildModel`, `TABLE_SQL`, `addSenderVerifiedColumn`, `addParserVersionColumn`) for the 46 test references. |
| plugin | `server/src/plugins/airbnb-intake/intakeService.js` | T | Drops its guard and `readPass` body; `runPass` = `sdk.mailIntake.readPass({ …, skipReason, classify, process })`; `refAlreadyHandled`. |
| plugin | `server/src/plugins/airbnb-intake/index.js` | T | Keeps settings, service wiring, platform link; replaces migrations, `mailboxConfig`, `noteUnread`, guard, job, router, attention, data by one `sdk.mailIntake.mount(ctx, …)`; `sdk.unknownLogementKey(ctx, 'listings')`. |
| plugin | `server/src/plugins/airbnb-intake/attention.js` | T | `module.exports = { summarize: sdk.mailIntake.summarizeMails('Airbnb') }`. |
| plugin | `server/src/plugins/gites-de-france-intake/intakesModel.js` | T | Same binding: `gdf_intakes`, `dossierNumber`, `waitingStatuses: ['needs_rent']`. |
| plugin | `server/src/plugins/gites-de-france-intake/intakeService.js` | T | As Airbnb; its classify keeps « parse, then test the template ». |
| plugin | `server/src/plugins/gites-de-france-intake/index.js` | T | As Airbnb, `bootDelayMs: 2 min`, no `mailboxInfo`; `sdk.unknownLogementKey(ctx, 'giteNumbers')`. |
| plugin | `server/src/plugins/gites-de-france-intake/attention.js` | T | `summarizeMails('Gîtes de France')`. |
| plugin | `server/src/plugins/booking-intake/index.js` | T | Only if Open question 2 says yes: `sdk.unknownLogementKey(ctx, 'hotelIds')` replaces its copy. Nothing else of booking-intake moves. |
| tests | `server/src/tests/sdk-mail-intake-base.unit.test.js` | C | The base with a fake plugin (§7). |
| docs | `specs/platforms/airbnb-mail-intake.md`, `specs/platforms/gites-de-france-mail-intake.md` | T | Rule 31(c) sentence and §4.2 tables (rule 16). |
| docs | `docs/architecture/model.mjs` | — | Unchanged on the server: `server/src/plugins/sdk/**` already maps the new file; no component added. |

No route, controller, model, middleware, scheduled task or core table changes. No new dependency (`express` is
already the plugins').

**SDK surface (final):**

```js
// rule 1 — the table: everything today's intakesModel.js does, for any table
sdk.mailIntake.intakesTable({ table, refColumn, waitingStatuses = [] })
  → { name, sql, migrations /* the 3 named entries */, buildModel(db), addSenderVerifiedColumn(db), addParserVersionColumn(db) }
  // model: has, insert, get, listOpen, refAlreadyHandled(ref, exceptId), setStatus, dismiss,
  //        latestForReservation, listAttention(nowIso), count, purgeIgnored

// rules 2–5 — one pass, no guard
sdk.mailIntake.readPass({ intakes, settings /* { mailbox, sender, authentication } */, readMails, parserVersion,
  now, log, skipReason /* () => string|null */, classify /* mail => {booking,ref}|{error}|{ignored} */, process /* intake => status */ })
  → Promise<{ skipped } | { read, unread?, [status]: n }>

// rules 6–8 — the wiring of register()
sdk.mailIntake.mount(ctx, { table /* intakesTable(...) */, path, attention: { key, rank, summarize }, bootDelayMs,
  dataLabel /* n => string */, createService /* ({ intakes, mailboxConfig }) => service */, mailboxInfo /* optional */ })
  → { intakes(), mailboxConfig(), service(), runPass() }

sdk.mailIntake.summarizeMails(platformLabel) → (payload) => line | null      // rule 9
sdk.unknownLogementKey(ctx, settingKey) → (raw) => 'Logement inconnu.' | null // rule 10
```

Against the audit's proposal: `createStore` + separate `openStatuses` / `attentionStatuses` collapse into one
`waitingStatuses` (the only status set that differs, and it differs the same way in both queries); `listOpen` is
`'pending'` for both, so it is no parameter. `createPass` is renamed `readPass` and loses its guard (rule 5). The
pass takes `skipReason()` instead of letting the plugin wrap it, to keep the mailbox gate first. `extraMailboxInfo`
is `mailboxInfo`; `label` for the data line is `dataLabel(n)` because the two wordings are not built the same way
and no wording changes here. The `{ rent }` of the apply route is no parameter (rule 7).

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| plugin SDK | `client/src/plugins/sdk/MailIntakeSettings.jsx` | C | The mail-intake settings card: loads and saves the plugin settings, the dirty state and the `save` / `reset` / `isDirty` ref, sender, frequency, IMAP host and port, « Avancé », the auto-apply switch, « Tester la connexion », « Relever maintenant », the last-pass line. ~130 lines. |
| plugin SDK | `client/src/plugins/sdk/index.js` | T | Exports `MailIntakeSettings`. |
| plugin | `client/src/plugins/airbnb-intake/SettingsSection.jsx` | T | `forwardRef` wrapper: title, intro, `mappingKey: 'listings'`, its three API calls, and its listing field (placeholder « Reconnue : … », trimmed value) as `renderMapping`. ~40 lines. |
| plugin | `client/src/plugins/gites-de-france-intake/SettingsSection.jsx` | T | Same: `giteNumbers`, digits only, `inputMode: 'numeric'`. ~40 lines. |
| tests | `client/src/plugins/sdk/__tests__/MailIntakeSettings.test.jsx` | C | §7. |
| docs | `docs/architecture/model.mjs` | T | Adds `client/src/plugins/sdk/MailIntakeSettings.jsx` next to `client/src/plugins/sdk/PrintSheetsDialogOnDemand.jsx`. |

The card lives in the **client plugin SDK**, not in the kit (`client/src/components/`): it calls `api` (the
shell's services), which the kit may not import (`CLAUDE.md` §6.2). Plugin client files may import only their own
folder and `../sdk` (`plugins-phase-1-sdk` rule 3), which is how both plugins reach it.

**`MailIntakeSettings` props:** `plugin` (id for the settings API), `title`, `intro` (the first sentence),
`mappingKey`, `getMailbox`, `testMailbox`, `runPass` (the plugin's three `api` calls), `renderMapping({ map,
setEntry(propertyId, value), properties, mailbox, error })`, `onDirtyChange`; ref `save()`, `reset()`,
`isDirty()`. `describePass` is one function: its `needs_rent` clause prints only when the result carries
`needs_rent`, which an Airbnb pass never does — so neither plugin's message changes.

**Component reuse declaration:**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | MUI `Card`, `TextField`, `Switch`, `Button`; `displayDate` | As today. |
| **Created (new generic)** | `MailIntakeSettings` | Generic over any mail-reading intake plugin; two users at once. |
| **Specific (kept feature-local)** | each plugin's own banner and alert components, the mapping field | Their frames are already shared (`IntakeBanner`, `AttentionCard`, `ReservationLinkLine`); what remains is per-platform content. |

`booking-intake`'s client parts do not join: its settings are a userscript and a secret, not a mailbox.

### 4.3 API contract

Unchanged. `GET|POST /api/airbnb-intake/*` and `/api/gdf-intake/*` keep their paths, bodies and answers
(`plugins-phase-1-sdk`: 404 `PLUGIN_INACTIVE` while inactive).

---

## 5. Data model

None. `airbnb_intakes` and `gdf_intakes` keep their names, the columns `confirmationCode` and `dossierNumber`, the
indexes `idx_<table>_reservation`, and their rows. Why: renaming would need a data migration on the only instance
for zero gain (the base is parameterised by name), every plugin removal/rollback test lists those tables
(`server/src/tests/rollback-plugin-tables-floor.unit.test.js`), and the SQL the SDK generates for each table is the
text the plugin runs today. The migration names are unchanged, so `ctx.migrations` sees them as already applied.

**Data impact:** none.

## 6. UI / UX

One visible change (rule 18): the line under « Relever maintenant » warns when the last pass read nothing. Otherwise: same cards, strings, fields, order, buttons and messages in Réglages › Intégrations › Airbnb and
› Gîtes de France; same banners and home lines. **Mobile:** unchanged — the card keeps today's responsive layout
(`Stack direction={{ xs: 'column', sm: 'row' }}`, `p: { xs: 2, sm: 3 }`, 44 px buttons, full-width fields on `xs`).
No page, so no `PageActionBar` change. No HTML summary: nothing to look at moves.

## 7. Test plan

**Proof of no behaviour change: the plugins' tests are not edited** (except as rule 4 / Open question 1 decides).
Airbnb: 16 test files (+ `fixtures.js`, `removalSeed.js`); GdF: 18 (+ `fixtures.js`, `removalSeed.js`,
`serviceFixtures.js`). Among them the rule-31 tests (`mail-flood` ×2, the single-flight assertion), sender
verification (`sender-verification` ×2), flood and cap (`mail-flood`, `mail-unread-attention`), the pass outcomes
(`intakeService` ×2, `intake-audit-2026-10-27`, `intake-failure-isolation`, `unparsable-date-header` ×2),
`internal-counters` ×2 (source scan of `index.js`, satisfied by rule 11) and `isolation` ×2 (the SDK file names no
plugin). Core tests that must stay green unchanged: `server/src/tests/mail-intake-single-flight.unit.test.js`,
`mail-intake-unread-line.unit.test.js`, `mail-intake-credential-destination.unit.test.js`,
`plugins-phase-1-sdk.unit.test.js` (rule 8 boot delays), `plugin-core-hardening-floor.unit.test.js`,
`plugins-sdk-update-body.unit.test.js`, `stay-clock-single-source.unit.test.js`,
`plugin-settings-unknown-logement.unit.test.js`, `plugin-settings-canonical-logement-key.unit.test.js`,
`rollback-plugin-tables-floor.unit.test.js`, `plugin-client-sdk-floor.unit.test.js`.

### Server unit tests (new)
- [ ] `server/src/tests/sdk-mail-intake-base.unit.test.js`, with a fake plugin (table `fake_intakes`, column `ref`):
  - rule 1: migrations create the table; `waitingStatuses` enters `refAlreadyHandled` and `listAttention`, and
    without it neither does; `insert` reads the reference under the column's name;
  - rules 2–3: `skipReason` after the mailbox gate; `{ ignored }` not counted, `{ error }` → `error` / `ignored`
    by sender with `parserVersion`; `SQLITE_BUSY` stores nothing; a throwing `process` → « Erreur inattendue » and
    the loop goes on;
  - rule 5: `mount` — two `runPass()` at once share one reader call and one result;
  - rules 6–8: the router answers the seven routes, `/apply` hands the body through, `/mailbox` merges
    `mailboxInfo()`;
  - rule 9: `summarizeMails` titles; rule 10: `unknownLogementKey`.
- [ ] Moved here, then deleted from the plugins (Open question 3): the assertions of
  `airbnb-intake/tests/mail-unread-attention.unit.test.js`, `gites-de-france-intake/tests/mail-unread-attention.unit.test.js`
  (cap report + summarize), `airbnb-intake/tests/attention.unit.test.js` and
  `gites-de-france-intake/tests/attention-summary.unit.test.js` — 4 files, ~105 lines; base mechanics only.
  `mail-flood` and `unparsable-date-header` stay per plugin: they run each plugin's own `classify`.

### Client unit tests (new)
- [ ] `client/src/plugins/sdk/__tests__/MailIntakeSettings.test.jsx`: dirty → `save` sends the fields with
  `mappingKey`; a refused save shows the error under the mapping; « Relever maintenant » prints the pass summary
  (with and without `needs_rent`).

### Validation
- `npm run verify` through `verify-lock.sh` (it runs the server suite with every plugin's tests, the SDK tests and
  the client suite: a plugin touched ⇒ server suite + SDK tests); `npm run docs:check`;
  `node scripts/check-plugin-versions.mjs --base origin/master`.

### Manual UI verification
- [ ] Réglages › Intégrations › Airbnb and › Gîtes de France, desktop and at 375 px: same card as before (compare to
  `master`), edit a field → dirty dot, save, « Tester la connexion », « Relever maintenant ».
- [ ] Edge: an unknown logement key in the map → « Logement inconnu. » under the field.
- [ ] Regression: an Airbnb and a GdF fiche with an intake still show their banner; the home lines are unchanged.

### Lots
**One PR, both plugins** (decided here, not an open question): the surface is designed from both diffs, and an SDK
shaped by Airbnb alone and released before GdF joins could only be corrected by an SDK major; one PR also spares a
second CI run (`ci lite` budget). Commits, in order, each green on its own:

| Commit | Lines (approx.) |
|---|---|
| 1. SDK base + `sdk-mail-intake-base` test | +270 SDK, +150 test |
| 2. Airbnb on the base | −245 |
| 3. GdF on the base (+ booking-intake's `unknownLogementKey` if OQ 2) | −245 (−9) |
| 4. Client card + both settings sections + test | +135 SDK, −250 plugins |
| 5. Duplicated tests moved (OQ 3); GdF « Autre type de mail » count (OQ 1) | −105 test (−1 assertion) |

Net product code ≈ −740 in the plugins, +405 in the SDK: **≈ −335 lines**, plus one place instead of two for every
future reader fix.

**Fragments:** `versions.d/sdk--added--mail-intake-base.md` (« `sdk.mailIntake` (intakesTable, readPass, mount,
summarizeMails), `sdk.unknownLogementKey`, client `MailIntakeSettings` »);
`versions.d/airbnb-intake--changed--mail-intake-base.md` and `versions.d/gites-de-france-intake--changed--mail-intake-base.md`
(« Lecture des mails sur le socle commun de GuestFlow, sans changement visible. »);
`versions.d/booking-intake--changed--mail-intake-base.md` if OQ 2; `changelog.d/changed--sdk-mail-intake-base.md`
with one `plugin:<id>` bullet per plugin touched; plus `changelog.d/fixed--…` if OQ 1 unifies.

## 8. Out of scope

- A third mail-reading platform; any parser change (`mailParser.js`, `listings.js`, `paymentBlock.js`,
  `rentFromNet.js`).
- `booking-intake`'s server side (userscript push, its own table), beyond OQ 2's nine lines.
- Any wording change, including the two `ctx.data` labels.
- Moving GdF's attention text to the server (its `IntakeAlert.jsx` derives the text from `status` client-side,
  Airbnb's server sends it ready): a fat-backend debt worth its own fix, not a refactor.
- Renaming tables, columns, routes or attention keys.

## 9. Open questions

None open.

### Resolved (2026-12-18, owner)

1. **« Autre type de mail » count** → **unified on Airbnb's: not counted.** `counted` never enters the SDK; GdF's
   `mail-flood` test moves to `{ read: 0 }`; separate commit and a `fixed` changelog fragment. Rule 31(c) of
   `specs/platforms/gites-de-france-mail-intake.md` is amended in the same commit (no renumbering).
2. **`booking-intake` takes `sdk.unknownLogementKey`** → **yes**, in the same work (commit 3).
3. **Duplicated base-mechanics tests** → **moved into the SDK test and deleted from the plugins, in the last commit.**
