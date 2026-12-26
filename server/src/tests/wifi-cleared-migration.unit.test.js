// specs/settings/settings-fewer-fields.md rule 16 — a property has Wi-Fi when its network name is filled: the boot migration clears the
// name and password of a property whose switch was off (so it stays without Wi-Fi), once, and leaves the others alone.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const migration = require('../migrations/settingsFewerFieldsMigration');

function db({ withColumn = true } = {}) {
  const d = new Database(':memory:');
  d.exec(`
    CREATE TABLE migrations (name TEXT PRIMARY KEY); -- legacy schema: the database before the migration
    CREATE TABLE properties (id INTEGER PRIMARY KEY, name TEXT${withColumn ? ', hasWifi INTEGER NOT NULL DEFAULT 1' : ''}); -- legacy schema: the database before the migration
    CREATE TABLE property_arrival_facts ( -- legacy schema: the database before the migration
      propertyId INTEGER PRIMARY KEY, address TEXT NOT NULL DEFAULT '', mapUrl TEXT NOT NULL DEFAULT '', accessFr TEXT NOT NULL DEFAULT '',
      accessEn TEXT NOT NULL DEFAULT '', accessCodeEncrypted TEXT NOT NULL DEFAULT '', wifiName TEXT NOT NULL DEFAULT '',
      wifiPasswordEncrypted TEXT NOT NULL DEFAULT '', updatedAt TEXT NOT NULL DEFAULT (datetime('now')));
  `);
  return d;
}
const lodging = (d, id, hasWifi, facts) => {
  if (hasWifi == null) d.prepare('INSERT INTO properties (id, name) VALUES (?, ?)').run(id, `Logement ${id}`);
  else d.prepare('INSERT INTO properties (id, name, hasWifi) VALUES (?, ?, ?)').run(id, `Logement ${id}`, hasWifi);
  d.prepare('INSERT INTO property_arrival_facts (propertyId, wifiName, wifiPasswordEncrypted, accessCodeEncrypted) VALUES (?, ?, ?, ?)')
    .run(id, facts.wifiName || '', facts.wifiPassword || '', facts.accessCode || '');
};
// The model no longer carries the Wi-Fi columns (settings-3): read them raw.
const wifiOf = (d, id) => d.prepare('SELECT wifiName, wifiPasswordEncrypted AS wifiPassword, accessCodeEncrypted AS accessCode FROM property_arrival_facts WHERE propertyId = ?').get(id);

test('rule 16 — switch off: network name and password are cleared; switch on: untouched; the access code stays', () => {
  const d = db();
  lodging(d, 1, 0, { wifiName: 'Gite', wifiPassword: 'secret', accessCode: '1234' });
  lodging(d, 2, 1, { wifiName: 'Moulin', wifiPassword: 'pres' });
  assert.equal(migration.clearWifiOfSwitchedOff(d), 1);
  assert.deepEqual([wifiOf(d, 1).wifiName, wifiOf(d, 1).wifiPassword, wifiOf(d, 1).accessCode], ['', '', '1234']);
  assert.deepEqual([wifiOf(d, 2).wifiName, wifiOf(d, 2).wifiPassword], ['Moulin', 'pres']);
});

test('rule 16 — runs once: a name typed afterwards is not cleared on the next boot', () => {
  const d = db();
  lodging(d, 1, 0, { wifiName: 'Gite' });
  migration.clearWifiOfSwitchedOff(d);
  d.prepare("UPDATE property_arrival_facts SET wifiName = 'Nouveau' WHERE propertyId = 1").run();
  assert.equal(migration.clearWifiOfSwitchedOff(d), 0);
  assert.equal(wifiOf(d, 1).wifiName, 'Nouveau');
});

test('rule 16 — a database without the column is left as it is', () => {
  const d = db({ withColumn: false });
  lodging(d, 1, null, { wifiName: 'Gite' });
  assert.equal(migration.clearWifiOfSwitchedOff(d), 0);
  assert.equal(wifiOf(d, 1).wifiName, 'Gite');
});
