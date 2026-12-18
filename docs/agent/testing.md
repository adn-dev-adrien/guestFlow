# One test file per subject — never append to a shared suite

_Moved out of `CLAUDE.md` to keep the always-loaded context small; `CLAUDE.md` keeps the short rule and links here._

**A feature's tests go in a file of their own, named after the feature. Never at the end of an
existing suite.** This is a merge rule before it is a tidiness rule: when every feature appends its
cases to the same file, two branches conflict on the last line even though their tests are
unrelated, and the conflict has to be resolved by hand on code Git cannot reason about. It is the
same reasoning that gave `changelog.d/` its one-file-per-change layout (§10).

- **Server** — already the convention: `server/src/tests/<feature>.unit.test.js`, one per spec
  (`sas-option-sales`, `sas-stay-payment`, `sas-offer-complement-lines`…). Keep it that way.
- **Client** — `src/**/__tests__/<Component>.<subject>.test.jsx`. A component with more than one
  subject gets one file per subject (`ReservationSasDialog.catering.test.jsx`,
  `ReservationSasDialog.stay-payment.test.jsx`, …), each opening with a comment naming the spec it
  covers.
- **Shared fixtures** go in a sibling non-test module (`__tests__/<component>Fixtures.jsx`) so a new
  suite never has to import — and therefore re-run — another suite. A fixture used by one subject
  stays in that subject's file. `vi.mock(...)` stays in each test file: Vitest hoists it per file.
- **Touching an existing feature** still edits that feature's file — that is a real overlap, and a
  conflict there is worth resolving.
- Never resolve this class of conflict with a `.gitattributes` union merge: it concatenates both
  sides silently, which on JavaScript means duplicate test names, broken syntax, or a suite that
  passes by accident.

## Migrating a test file to the real schema

Spec: `specs/tech/tests-on-the-full-schema.md` (rules 1-9). A server or plugin test builds its database with `testDb()` from `server/src/tests/testDb.js` — never a hand-written `CREATE TABLE` of a table `schema.sql` creates (the gate `scripts/check-schema-probes.mjs --base` refuses a new one; `// legacy schema: <why>` above it lets a migration test through).

**Mechanical steps**
1. Delete the file's `CREATE TABLE` / `ALTER TABLE` / `shimReadViews` / `refreshReadViews` lines and its `new Database(':memory:')`; open `testDb()` (bare: every table, no row). `testDb({ seeded: true })` only when the subject reads what a first boot writes (admin, options, email templates); `testDb({ plugins: ['linen'] })` for a plugin's tables, replacing `applyPluginSchema`.
2. Replace the file's own insert helpers with the seeders: `insertRow(db, table, row)` → id, `settings(db, over)`, `property`, `client`, `reservation` (creates its property and client when none is given; dates default to today + 30, three nights), `option`. Pass `id` when the test names one.
3. Parents before children: property and client before a reservation, an option before a `reservation_options` line, a reservation before anything with a foreign key to it. Use the returned id, never a hard-coded one a seed or an autoincrement could hold.
4. Run the file: `cd server && node --test --require ./src/tests/setup/isolateDefaultDb.js <file>`; the count of tests must not change.

**The three failure classes and their fix**
- *Collisions with seeded ids* (`app_settings` row 1, `users` id 1, `email_templates` ids): the bare copy holds no row, so `settings()` inserts; on a `seeded: true` copy it updates instead. A file that needs its own `INSERT … id 1` stays on the bare copy.
- *NOT NULL without a default* (`properties.name`, `clients.firstName`/`lastName`, `reservations.propertyId`/`clientId`/`startDate`/`endDate`, `options.title`, `reservation_options.reservationId`/`optionId`): the seeders fill them; a raw `INSERT` that left them out must name them.
- *Foreign keys* (70, enforced): an orphan row (a reservation of property 7 with no property 7, a `payment_links` row of a missing reservation) is refused. Seed the parent; do not turn foreign keys off.
- *Real defaults differ from « column absent »*: a column the old hand table lacked reads as absent, the real one has a default (`properties.depositEnabled` 0, `app_settings.directDepositEnabled`, `resources.quantity` 0, `reservations.depositAmount` 0 where the old table read NULL). Write the value the test meant explicitly, with a one-line why. A column the hand table had but the real table never did (`properties.depositDaysBefore`) is simply dropped.
- *An assertion about the harness itself* (« this schema has no override column ») is deleted, with a line in the PR.

**A figure that changes is a finding, never re-pinned.** If, once migrated, an assertion gives a different number, do not edit the expected value. Classify it: a *harness artefact* (the hand table lacked a column whose real default changes the answer: seed the value the test meant) or a *finding* (the real schema gives a wrong answer that a silent `0 AS col` hid). A finding stops that file — it stays hand-built with `// legacy schema:` — and is reported; any journal, accounting-export, FEC, VAT or tourist-tax figure that moves is a finding until the owner has seen it.

**Before the PR:** `node scripts/check-schema-probes.mjs --report` lists, per probe in production code, the test files that still hand-build its table without the column; a probe is deleted only when its list is empty (rule 10). Time the migrated files with `node --test --require ./src/tests/setup/isolateDefaultDb.js` before and after, and put the numbers in the PR body.
