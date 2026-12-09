// specs/guest-app/guest-app-establishment-contacts-and-directions.md rules 16-18 — the one-shot copy of the Studio's contacts and arrival point into the core settings: union, order,
// de-duplication (rule 20: French numbers compared by their national form), the validation of every copied row (rule 20), the cap of 20, fill-empty-only, the position conflict, a second run that does nothing, the old keys kept.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

process.env.GUESTFLOW_ENCRYPTION_KEY = process.env.GUESTFLOW_ENCRYPTION_KEY || Buffer.alloc(32, 7).toString('base64');

const { MIGRATIONS, shareEstateFacts, unionOfContacts } = require('../migrations');
const { runPluginMigrations } = require('../../sdk/pluginMigrations');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'schema.sql'), 'utf8');
const ID = 'establishment_shared_facts_v1';

/** Production before this release: the core columns exist (database.js), the Studio's values sit in the plugin's tables. */
function legacyDb({ lodgings = [], baths = [], settings = {} } = {}) {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  db.exec("CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, ran_at TEXT NOT NULL DEFAULT (datetime('now')))");
  db.exec("ALTER TABLE app_settings ADD COLUMN guestContactsJson TEXT NOT NULL DEFAULT '[]'");
  db.exec("ALTER TABLE app_settings ADD COLUMN arrivalName TEXT NOT NULL DEFAULT ''");
  db.exec("ALTER TABLE app_settings ADD COLUMN arrivalGooglePlaceId TEXT NOT NULL DEFAULT ''");
  db.exec("ALTER TABLE app_settings ADD COLUMN companyPosition TEXT NOT NULL DEFAULT ''");
  db.exec('INSERT INTO app_settings (id) VALUES (1)');
  db.exec('CREATE TABLE IF NOT EXISTS resources (id INTEGER PRIMARY KEY, name TEXT, priceType TEXT, price REAL, quantity INTEGER)');
  db.exec('CREATE TABLE IF NOT EXISTS plugin_settings (plugin_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT, PRIMARY KEY (plugin_id, key))');
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'La Granja'), (2, 'L''Estiva'), (3, 'Anemone')").run();
  db.prepare("INSERT INTO resources (id, name, priceType, price, quantity) VALUES (5, 'Bain nordique', 'per_hour', 30, 1)").run();
  runPluginMigrations(db, 'guest-app', MIGRATIONS.filter((m) => m.name !== ID));
  const put = db.prepare('INSERT INTO guest_app_subject_values (type, instanceId, valuesJson) VALUES (?, ?, ?)');
  lodgings.forEach(([id, contacts]) => put.run('lodging', String(id), JSON.stringify({ enabled: true, contacts })));
  baths.forEach(([id, contacts]) => put.run('bath', String(id), JSON.stringify({ enabled: true, contacts })));
  Object.entries(settings).forEach(([key, value]) => db.prepare("INSERT INTO plugin_settings (plugin_id, key, value) VALUES ('guest-app', ?, ?)").run(key, value));
  return db;
}

const core = (db) => db.prepare('SELECT guestContactsJson, arrivalName, arrivalGooglePlaceId, companyPosition FROM app_settings WHERE id = 1').get();
const contactsOf = (db) => JSON.parse(core(db).guestContactsJson);
const migrate = (db, log = () => {}) => { shareEstateFacts(db, log); };

test('rule 16: the union of every lodging’s then every bath’s contacts, lodgings in their display order (by name), duplicates collapsed', () => {
  const db = legacyDb({
    lodgings: [
      [1, [{ name: 'Sophie', role: 'Accueil', phone: '06 00 00 00 01' }, { name: 'Dr Martin', phone: '04 75 00 00 00' }]],
      [3, [{ name: 'Voisin', phone: '04 75 11 11 11' }]],
      [2, [{ name: 'sophie ', phone: '0600000001', role: 'Doublon' }, { name: 'Pompiers', phone: '18' }]],
    ],
    baths: [[5, [{ name: 'Accueil du bain', phone: '04 75 22 22 22' }, { name: 'Voisin', phone: '0475111111' }]]],
  });
  migrate(db);
  // Anemone (3), L'Estiva (2), La Granja (1), then the bath: the first « Sophie » met is L'Estiva's, trimmed.
  assert.deepEqual(contactsOf(db).map((c) => c.name), ['Voisin', 'sophie', 'Pompiers', 'Dr Martin', 'Accueil du bain']);
  assert.equal(contactsOf(db)[1].role, 'Doublon');
  assert.equal(contactsOf(db)[1].phone, '0600000001');
  assert.equal(contactsOf(db)[0].role, '', 'the bath’s « Voisin » (same digits) collapsed into the lodging’s');
});

test('rule 16: a duplicate (same trimmed lower-case name, same phone digits) keeps the first, whose empty fields take the later ones’ values', () => {
  const db = legacyDb({
    lodgings: [[2, [{ name: 'Sophie', phone: '06 00 00 00 01' }]], [1, [{ name: ' SOPHIE', phone: '0600000001', role: 'Accueil', email: 'sophie@example.test' }, { name: 'Sophie', phone: '0699999999' }]]],
  });
  migrate(db);
  assert.deepEqual(contactsOf(db), [
    { name: 'Sophie', role: 'Accueil', phone: '06 00 00 00 01', whatsapp: '', email: 'sophie@example.test' },
    { name: 'Sophie', role: '', phone: '0699999999', whatsapp: '', email: '' },
  ]);
});

test('rule 16: more than 20 distinct contacts — the first 20 are copied, the rest named in the update log', () => {
  const many = Array.from({ length: 23 }, (_, i) => ({ name: `Contact ${String(i).padStart(2, '0')}`, phone: `0${i}` }));
  const db = legacyDb({ lodgings: [[1, many]] });
  const lines = [];
  migrate(db, (line) => lines.push(line));
  assert.equal(contactsOf(db).length, 20);
  assert.equal(contactsOf(db)[19].name, 'Contact 19');
  assert.ok(lines.some((l) => l.includes('3 contact(s)') && l.includes('Contact 20') && l.includes('Contact 22')), lines.join('\n'));
});

test('rule 16: a row without a name is not a contact; a phone stored as a number is kept as its string, any other non-text field is left out', () => {
  const db = legacyDb({ lodgings: [[1, [{ phone: '06' }, { name: 'Ok', phone: 612345678, role: ['x'] }, null, 'x']]] });
  migrate(db);
  assert.deepEqual(contactsOf(db), [{ name: 'Ok', role: '', phone: '612345678', whatsapp: '', email: '' }]);
});

test('rule 16: fill-empty-only — what the operator already typed in Réglages is never overwritten', () => {
  const db = legacyDb({
    lodgings: [[1, [{ name: 'Du Studio' }]]],
    settings: { arrivalName: 'Nom du Studio', arrivalGooglePlaceId: 'ChIJStudio123456', arrivalPosition: '45.2, 4.7' },
  });
  db.prepare("UPDATE app_settings SET guestContactsJson = ?, arrivalName = 'Nom de Réglages', arrivalGooglePlaceId = 'ChIJReglages12345', companyPosition = '45.2, 4.7'").run(JSON.stringify([{ name: 'De Réglages' }]));
  migrate(db);
  assert.deepEqual([contactsOf(db).map((c) => c.name), core(db).arrivalName, core(db).arrivalGooglePlaceId, core(db).companyPosition], [['De Réglages'], 'Nom de Réglages', 'ChIJReglages12345', '45.2, 4.7']);
});

test('rule 16: the destination’s name and place id are copied as they are, the position normalised to « lat, lng »', () => {
  const db = legacyDb({
    settings: { arrivalName: 'Domaine Solio, Satillieu', arrivalGooglePlaceId: 'ChIJQ54WMBRt9UcR9apn9d21DnM', arrivalPosition: '45.1615892,4.6299588' },
  });
  migrate(db);
  assert.deepEqual(core(db), { guestContactsJson: '[]', arrivalName: 'Domaine Solio, Satillieu', arrivalGooglePlaceId: 'ChIJQ54WMBRt9UcR9apn9d21DnM', companyPosition: '45.1615892, 4.6299588' });
});

test('rule 16: two different positions — the arrival point wins and the former GPS position is written to the update log', () => {
  const db = legacyDb({ settings: { arrivalName: 'Domaine', arrivalPosition: '45.1615892, 4.6299588' } });
  db.prepare("UPDATE app_settings SET companyPosition = '45.16369, 4.63184'").run();
  const lines = [];
  migrate(db, (line) => lines.push(line));
  assert.equal(core(db).companyPosition, '45.1615892, 4.6299588');
  assert.ok(lines.some((l) => l.includes('45.16369, 4.63184') && l.includes('45.1615892, 4.6299588')), lines.join('\n'));
});

test('rule 16: the same position, or no arrival point, leaves the GPS position as it is and says nothing about it', () => {
  const same = legacyDb({ settings: { arrivalPosition: '45.1615892,   4.6299588' } });
  same.prepare("UPDATE app_settings SET companyPosition = '45.1615892, 4.6299588'").run();
  const lines = [];
  migrate(same, (line) => lines.push(line));
  assert.equal(core(same).companyPosition, '45.1615892, 4.6299588');
  assert.equal(lines.length, 0, 'nothing copied: nothing logged');
  const none = legacyDb({ settings: { arrivalPosition: 'not a position' } });
  none.prepare("UPDATE app_settings SET companyPosition = '45.1, 4.6'").run();
  migrate(none);
  assert.equal(core(none).companyPosition, '45.1, 4.6');
});

test('rule 17: nothing is deleted — the subject values’ contacts and the plugin settings stay, unread', () => {
  const db = legacyDb({ lodgings: [[1, [{ name: 'Sophie' }]]], baths: [[5, [{ name: 'Accueil' }]]], settings: { arrivalName: 'Domaine', arrivalPosition: '45.1, 4.6', estatePosition: '45.2, 4.7' } });
  migrate(db);
  assert.deepEqual(JSON.parse(db.prepare("SELECT valuesJson FROM guest_app_subject_values WHERE type = 'lodging'").get().valuesJson).contacts, [{ name: 'Sophie' }]);
  assert.deepEqual(JSON.parse(db.prepare("SELECT valuesJson FROM guest_app_subject_values WHERE type = 'bath'").get().valuesJson).contacts, [{ name: 'Accueil' }]);
  assert.deepEqual(db.prepare("SELECT key, value FROM plugin_settings WHERE plugin_id = 'guest-app' ORDER BY key").all().map((r) => [r.key, r.value]), [['arrivalName', 'Domaine'], ['arrivalPosition', '45.1, 4.6'], ['estatePosition', '45.2, 4.7']]);
});

test('rule 16: recorded by id — a second run finds its id and does nothing, even after the operator emptied the list', () => {
  const db = legacyDb({ lodgings: [[1, [{ name: 'Sophie' }]]], settings: { arrivalName: 'Domaine', arrivalPosition: '45.1, 4.6' } });
  assert.equal(runPluginMigrations(db, 'guest-app', MIGRATIONS), 1);
  assert.equal(contactsOf(db).length, 1);
  db.prepare("UPDATE app_settings SET guestContactsJson = '[]', arrivalName = ''").run();
  assert.equal(runPluginMigrations(db, 'guest-app', MIGRATIONS), 0);
  assert.deepEqual([contactsOf(db), core(db).arrivalName], [[], ''], 'the operator’s emptied fields stay empty');
  assert.ok(db.prepare("SELECT 1 FROM migrations WHERE name = 'plugin:guest-app:establishment_shared_facts_v1'").get());
});

test('rule 16: the copy itself is idempotent — run twice by hand it writes once', () => {
  const db = legacyDb({ lodgings: [[1, [{ name: 'Sophie' }]]] });
  migrate(db);
  const first = core(db).guestContactsJson;
  db.prepare("UPDATE app_settings SET guestContactsJson = ?").run(JSON.stringify([{ name: 'Retapé' }]));
  migrate(db);
  assert.equal(core(db).guestContactsJson, JSON.stringify([{ name: 'Retapé' }]));
  assert.notEqual(first, core(db).guestContactsJson);
});

test('rule 18: only the subject values are read — never the former columns (specs/guest-app/guest-app-studio-subject-interface.md rule 25)', () => {
  const db = legacyDb();
  db.prepare("INSERT INTO guest_app_lodgings (propertyId, contactsJson) VALUES (1, '[{\"name\":\"Colonne ancienne\"}]')").run();
  db.prepare("INSERT INTO guest_app_bath_spaces (resourceId, contactsJson) VALUES (5, '[{\"name\":\"Table ancienne\"}]')").run();
  assert.deepEqual(unionOfContacts(db), []);
  migrate(db);
  assert.deepEqual(contactsOf(db), []);
});

test('rule 20: a database without the core columns throws, so the runner does not record the migration and it runs again at the next start', () => {
  const bare = new Database(':memory:');
  bare.exec(SCHEMA);
  bare.exec("CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, ran_at TEXT NOT NULL DEFAULT (datetime('now')))");
  assert.throws(() => shareEstateFacts(bare, () => {}), /core settings columns are missing/);
  const migration = MIGRATIONS.filter((m) => m.name === ID);
  assert.throws(() => runPluginMigrations(bare, 'guest-app', migration));
  assert.equal(bare.prepare('SELECT COUNT(*) AS n FROM migrations WHERE name LIKE ?').get(`%${ID}`).n, 0, 'not recorded');
  bare.exec("ALTER TABLE app_settings ADD COLUMN guestContactsJson TEXT NOT NULL DEFAULT '[]'");
  bare.exec("ALTER TABLE app_settings ADD COLUMN arrivalName TEXT NOT NULL DEFAULT ''");
  bare.exec("ALTER TABLE app_settings ADD COLUMN arrivalGooglePlaceId TEXT NOT NULL DEFAULT ''");
  bare.exec("ALTER TABLE app_settings ADD COLUMN companyPosition TEXT NOT NULL DEFAULT ''");
  bare.exec('INSERT INTO app_settings (id) VALUES (1)');
  assert.equal(runPluginMigrations(bare, 'guest-app', migration), 1, 'the next start copies');
});

test('a database without the plugin settings still copies the contacts', () => {
  const noSettings = legacyDb({ lodgings: [[1, [{ name: 'Sophie' }]]] });
  noSettings.exec('DROP TABLE plugin_settings');
  migrate(noSettings);
  assert.deepEqual(contactsOf(noSettings).map((c) => c.name), ['Sophie']);
});

test('rule 20: every copied contact goes through the Réglages rules — a refused field is emptied, a refused name drops the row, both counted in the log', () => {
  const db = legacyDb({
    lodgings: [[1, [
      { name: 'Sophie', email: 'pas-un-mail', phone: '06 00 00 00 01' },
      { name: 'x'.repeat(81), phone: '06' },
      { name: 'Long', phone: '0'.repeat(31), role: 'Accueil' },
    ]]],
  });
  const lines = [];
  migrate(db, (line) => lines.push(line));
  assert.deepEqual(contactsOf(db), [
    { name: 'Sophie', role: '', phone: '06 00 00 00 01', whatsapp: '', email: '' },
    { name: 'Long', role: 'Accueil', phone: '', whatsapp: '', email: '' },
  ]);
  assert.ok(lines.some((l) => l.includes('2 contact field(s)') && l.includes('1 contact(s) without a usable name')), lines.join('\n'));
});

test('rule 20: « +33 6 12… », « 06 12… » and « 0033 6 12… » are one number — the duplicates collapse, whatever their spelling', () => {
  const db = legacyDb({
    lodgings: [[3, [{ name: 'Sophie', phone: '06 12 34 56 78' }, { name: 'sophie', phone: '+33 6 12 34 56 78', email: 's@x.test' }]], [2, [{ name: 'SOPHIE', phone: '0033 6 12 34 56 78', role: 'Accueil' }, { name: 'Sophie', phone: '06 12 34 56 79' }]]],
  });
  migrate(db);
  assert.deepEqual(contactsOf(db), [
    { name: 'Sophie', role: 'Accueil', phone: '06 12 34 56 78', whatsapp: '', email: 's@x.test' },
    { name: 'Sophie', role: '', phone: '06 12 34 56 79', whatsapp: '', email: '' },
  ]);
});
