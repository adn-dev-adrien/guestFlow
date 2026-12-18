/**
 * Preloaded by `npm test` (`node --require`) into every test process (specs/tech/server-test-isolation.md
 * rule 1): the process gets its own throw-away SQLite file, and opening the checkout's own
 * `guestflow.db` (or `PERSISTENT_DB`) throws. A test that needs a database sets `DB_PATH` itself, as
 * before; one that forgets used to create and migrate the developer's `server/guestflow.db`. The secrets
 * file and the uploads folder move to the same temp directory (rule 4).
 *
 * It also starts the process without the shell's GuestFlow flags (rule 12): a developer shell exporting
 * `GUESTFLOW_MANAGED=1` or the E2E `GUESTFLOW_DISABLE_OUTBOUND=1` turned tests that read `process.env`
 * red, or vacuously green. A test that needs a flag sets it inline or passes its own `env`. The runner's
 * own `GUESTFLOW_TEST_*` knobs are kept. Since 2026-11-01 (audit R13 L-1) the app's other variables go too
 * (`PUBLIC_SITE_ORIGIN`, the rate-limit knobs, QONTO_*…): the list and what the runner keeps are in
 * `appEnvNames.js`.
 *
 * Under `npm test` it then traces what the app reads from the environment (rule 13, `envTrace.js`), and no
 * client reaches a real Qonto host (rule 14, `realQontoGuard.js`).
 */
const path = require('path');

const DEFAULT_DB = path.resolve(__dirname, '..', '..', '..', 'guestflow.db');

require('./appEnvNames').stripAppEnv();

require('./realQontoGuard');

// Before `isolate`: the runner's check reads the trace in an exit handler that must run before the temp dir goes.
require('./envTrace').start();

require('../../db/testProcessIsolation').isolate({ force: true });

const isForbidden = (file) => {
  if (typeof file !== 'string' || file === ':memory:' || file === '') return false;
  return [DEFAULT_DB, `${DEFAULT_DB}-wal`, `${DEFAULT_DB}-shm`].includes(path.resolve(file));
};

const exported = require('better-sqlite3');
function GuardedDatabase(file, ...rest) {
  if (isForbidden(file)) {
    throw new Error(`A test opened the checkout's own database (${file}): set DB_PATH to a temp file first.`);
  }
  return new exported(file, ...rest);
}
Object.setPrototypeOf(GuardedDatabase, exported);
GuardedDatabase.prototype = exported.prototype;
require.cache[require.resolve('better-sqlite3')].exports = GuardedDatabase;

// `database.js` only opens the handle (specs/tech/architecture-boundaries.md rule 8): the app's entry points call
// `db/bootstrap.js` themselves. A test that requires `database.js` expects the migrated schema, as it always had,
// so the handle is bootstrapped here, once, the moment `database.js` hands it over — after the test chose its
// DB_PATH, which is why this is a load hook and not a template built up front.
const Module = require('module');

// The ports of `db/bootstrap.js` are wired when it loads (a composition root, loaded by every entry point). A test that prices
// a stay on a handle of its own never loads `database.js`, so the hook below would not load it: load it here, as the app does.
require('../../db/bootstrap');

const DATABASE_JS = require.resolve('../../database');
const originalLoad = Module._load;
// specs/tech/tests-on-the-full-schema.md rule 5: the process's own private file starts as a copy of the bootstrapped seeded
// template, so the `bootstrap()` below takes its idempotent path (≈ 12 ms instead of ≈ 140 ms). Only the path this preload chose:
// a test that set its own `DB_PATH` keeps a fresh file and its first boot.
const PRIVATE_DB_PATH = process.env.DB_PATH;
const fs = require('fs');
let seededTemplate = false;
const seedPrivateFile = () => {
  if (seededTemplate) return;
  seededTemplate = true;
  if (process.env.DB_PATH !== PRIVATE_DB_PATH) return;
  const template = require('../testDb').templateBuffer({ seeded: true });
  if (!fs.existsSync(PRIVATE_DB_PATH)) fs.writeFileSync(PRIVATE_DB_PATH, template);
};
Module._load = function bootstrapDatabaseOnLoad(request, parent, ...rest) {
  if (!seededTemplate && typeof request === 'string' && /(?:^|\/)database(?:\.js)?$/.test(request)
      && Module._resolveFilename(request, parent) === DATABASE_JS) seedPrivateFile();
  const exported = originalLoad.call(this, request, parent, ...rest);
  if (typeof request === 'string' && /(?:^|\/)database(?:\.js)?$/.test(request)
      && exported && typeof exported.prepare === 'function' && exported.dbPath
      && Module._resolveFilename(request, parent) === DATABASE_JS) {
    require('../../db/bootstrap').bootstrap(exported);
  }
  return exported;
};
