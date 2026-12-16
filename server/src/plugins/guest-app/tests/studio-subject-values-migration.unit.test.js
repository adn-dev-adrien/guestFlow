// specs/guest-app/guest-app-studio-subject-interface.md rule 25 and §5 — the copy of `guest_app_lodgings` and `guest_app_bath_spaces` into `guest_app_subject_values`: values copied as they are,
// idempotent, run once by migration id, the old columns kept, `lodgingCode` and `bookletSeededAt` staying where they are.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

process.env.GUESTFLOW_ENCRYPTION_KEY = process.env.GUESTFLOW_ENCRYPTION_KEY || Buffer.alloc(32, 7).toString('base64');

const { MIGRATIONS, TABLES, copyLegacyValues } = require('../migrations');
const { runPluginMigrations } = require('../../sdk/pluginMigrations');
const createLodgingsModel = require('../models/lodgingsModel');
const createBathSpacesModel = require('../models/bathSpacesModel');
const createSubjectValuesModel = require('../models/subjectValuesModel');
const { refreshReadViews } = require('../../../db/readViews');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'schema.sql'), 'utf8');
const NEW = 'guest_app_subject_values_v12';
// specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 18 — the migration after the copy, which reads this table: left for the suites of its own.
const LATER = 'establishment_shared_facts_v1';

/** What database.js adds to app_settings before any plugin migration runs. */
function addCoreColumns(db) {
  const have = db.prepare('PRAGMA table_info(app_settings)').all().map((c) => c.name);
  ['guestContactsJson TEXT NOT NULL DEFAULT \'[]\'', "arrivalName TEXT NOT NULL DEFAULT ''", "arrivalGooglePlaceId TEXT NOT NULL DEFAULT ''", "companyPosition TEXT NOT NULL DEFAULT ''"]
    .filter((column) => !have.includes(column.split(' ')[0])).forEach((column) => db.exec(`ALTER TABLE app_settings ADD COLUMN ${column}`));
}

/** A database as production holds it before this release: every migration but the copy has run, and the old tables hold rows. */
function legacyDb() {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.exec("CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, ran_at TEXT NOT NULL DEFAULT (datetime('now')))");
  addCoreColumns(db);
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'La Granja'), (2, 'L''Estiva'), (3, 'Vide')").run();
  db.exec("CREATE TABLE IF NOT EXISTS resources (id INTEGER PRIMARY KEY, name TEXT, priceType TEXT, price REAL, quantity INTEGER)");
  db.prepare("INSERT INTO resources (id, name, priceType, price, quantity) VALUES (5, 'Bain nordique', 'per_hour', 30, 1)").run();
  runPluginMigrations(db, 'guest-app', MIGRATIONS.filter((m) => m.name !== NEW && m.name !== LATER));
  db.prepare(`INSERT INTO guest_app_lodgings (propertyId, enabled, lodgingCode, heroMediaId, modulesJson, wifiAvailable, wifiNetwork, wifiPasswordEncrypted, wifiNote, contactsJson, bookletSeededAt)
    VALUES (1, 1, 'CODE-ONE', 7, ?, 1, 'Granja', 'enc:v1:AAAA:BBBB:CCCC', 'Salon', ?, '2026-01-01T00:00:00.000Z')`) // date-literal-ok: a stamp copied as it is, never compared with today
    .run(JSON.stringify([{ key: 'wifi', on: true, order: 0 }, { key: 'gate', on: false, order: 1 }]), JSON.stringify([{ name: 'Adrien', role: 'Accueil', phone: '0600000000' }]));
  db.prepare("INSERT INTO guest_app_lodgings (propertyId, enabled, lodgingCode) VALUES (2, 0, NULL)").run();
  db.prepare(`INSERT INTO guest_app_bath_spaces (resourceId, enabled, modulesJson, heroMediaId, giftUrl, bookUrl, contactsJson, updatedAt)
    VALUES (5, 1, ?, 9, 'https://cadeaux.example.test', NULL, ?, '2026-12-01T10:00:00.000Z')`) // date-literal-ok: a stamp copied as it is, never compared with today
    .run(JSON.stringify([{ key: 'session', on: true, order: 0 }, { key: 'contacts', on: true, order: 1 }]), JSON.stringify([{ name: 'Accueil bain' }]));
  return db;
}

const migrate = (db) => runPluginMigrations(db, 'guest-app', MIGRATIONS);
const stored = (db, type, id) => JSON.parse(db.prepare('SELECT valuesJson FROM guest_app_subject_values WHERE type = ? AND instanceId = ?').get(type, String(id)).valuesJson);

test('§5: the table exists, keyed by (type, instanceId), and the plugin’s erase knows it', () => {
  const db = legacyDb();
  assert.equal(migrate(db), 2, 'the copy and the one that reads it were left to run');
  assert.deepEqual(db.prepare('PRAGMA table_info(guest_app_subject_values)').all().map((c) => [c.name, c.pk]), [['type', 1], ['instanceId', 2], ['valuesJson', 0], ['updatedAt', 0]]);
  assert.ok(TABLES.includes('guest_app_subject_values'));
});

test('rule 25: every lodging row becomes (lodging, propertyId) with the Studio’s values, copied as they are', () => {
  const db = legacyDb();
  migrate(db);
  assert.deepEqual(stored(db, 'lodging', 1), {
    enabled: true,
    heroMediaId: 7,
    modules: [{ key: 'wifi', on: true, order: 0 }, { key: 'gate', on: false, order: 1 }],
    wifi: {
      available: true, network: 'Granja', passwordEncrypted: 'enc:v1:AAAA:BBBB:CCCC', note: 'Salon',
    },
    contacts: [{ name: 'Adrien', role: 'Accueil', phone: '0600000000' }],
  });
  assert.deepEqual(stored(db, 'lodging', 2), {
    enabled: false, heroMediaId: null, modules: null, wifi: { available: false, network: '', passwordEncrypted: null, note: '' }, contacts: [],
  });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM guest_app_subject_values WHERE type = 'lodging'").get().n, 2, 'a property with no row has no values: it reads as off');
});

test('rule 25: every bath row becomes (bath, resourceId) with enabled, hero, modules, contacts and both addresses', () => {
  const db = legacyDb();
  migrate(db);
  assert.deepEqual(stored(db, 'bath', 5), {
    enabled: true, heroMediaId: 9, modules: [{ key: 'session', on: true, order: 0 }, { key: 'contacts', on: true, order: 1 }], contacts: [{ name: 'Accueil bain' }], giftUrl: 'https://cadeaux.example.test', bookUrl: null,
  });
});

test('rule 25: lodgingCode and bookletSeededAt are not Studio values — they stay in guest_app_lodgings, and the old columns stay', () => {
  const db = legacyDb();
  migrate(db);
  assert.equal(JSON.stringify(stored(db, 'lodging', 1)).includes('CODE-ONE'), false);
  assert.deepEqual(db.prepare('SELECT lodgingCode, bookletSeededAt, wifiNetwork FROM guest_app_lodgings WHERE propertyId = 1').get(), { lodgingCode: 'CODE-ONE', bookletSeededAt: '2026-01-01T00:00:00.000Z', wifiNetwork: 'Granja' }); // date-literal-ok: the stamp inserted above, kept as it is
  assert.equal(db.prepare('SELECT giftUrl FROM guest_app_bath_spaces WHERE resourceId = 5').get().giftUrl, 'https://cadeaux.example.test');
});

test('rule 25: the copy is idempotent, and never overwrites what the new store already holds', () => {
  const db = legacyDb();
  migrate(db);
  const before = db.prepare('SELECT type, instanceId, valuesJson FROM guest_app_subject_values ORDER BY type, instanceId').all();
  copyLegacyValues(db);
  copyLegacyValues(db);
  assert.deepEqual(db.prepare('SELECT type, instanceId, valuesJson FROM guest_app_subject_values ORDER BY type, instanceId').all(), before);
  createSubjectValuesModel(db).merge('lodging', 1, { heroMediaId: 99 });
  db.prepare('UPDATE guest_app_lodgings SET heroMediaId = 7 WHERE propertyId = 1').run();
  copyLegacyValues(db);
  assert.equal(stored(db, 'lodging', 1).heroMediaId, 99, 'the new store is the truth once it was written');
  assert.equal(migrate(db), 0, 'the ledger keeps the migration from running again');
});

test('rule 25: a database with nothing to copy — a fresh install — migrates to an empty store', () => {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.exec("CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, ran_at TEXT NOT NULL DEFAULT (datetime('now')))");
  addCoreColumns(db);
  migrate(db);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_app_subject_values').get().n, 0);
});

test('rule 25: no value changes — the models read after the copy exactly what they read from the columns before', () => {
  const db = legacyDb();
  const before = {
    lodging: createLodgingsModel(db),
    bath: createBathSpacesModel(db),
  };
  assert.throws(() => before.lodging.get(1), /no such table/, 'before the copy the new table does not exist: the models are read after it');
  migrate(db);
  const lodging = createLodgingsModel(db).get(1);
  assert.deepEqual([lodging.enabled, lodging.hasLodgingCode, lodging.heroMediaId, lodging.modules, lodging.wifi.available, lodging.wifi.network, lodging.wifi.note, lodging.contacts], [
    true, true, 7, [{ key: 'wifi', on: true, order: 0 }, { key: 'gate', on: false, order: 1 }], true, 'Granja', 'Salon', [],
  ]);
  assert.deepEqual(stored(db, 'lodging', 1).contacts, [{ name: 'Adrien', role: 'Accueil', phone: '0600000000' }], 'kept in the values, unread: the contacts are the core settings’ now');
  assert.equal(lodging.wifi.password, '', 'a password that does not decrypt reads as empty, as before');
  const space = createBathSpacesModel(db).get(5);
  assert.deepEqual([space.enabled, space.heroMediaId, space.giftUrl, space.bookUrl, space.contacts.length, space.modules.length], [true, 9, 'https://cadeaux.example.test', '', 0, 2]);
  assert.deepEqual(createLodgingsModel(db).get(2).modules, null);
  assert.equal(createLodgingsModel(db).get(3).enabled, false);
});
