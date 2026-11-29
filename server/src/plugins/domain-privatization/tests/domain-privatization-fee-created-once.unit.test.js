// specs/reservations/multi-property-stays.md rule 13 — « Forfait privatisation » is created ONCE: by the install, or by the first boot after an upgrade from a database
// that never had it. That creation is recorded, so an option the operator deleted — or whose tag they removed — is never recreated at the next boot or activation.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const { requirePlugins, applyPluginSchema } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const registry = require('../../sdk/registry');
  const { createContext } = require('../../sdk/createContext');
  const plugin = require('../index');
  const { FEE_TAG } = require('../feeOption');

  const ID = 'domain-privatization';
  const SCHEMA = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'schema.sql'), 'utf8');

  function boot() {
    const db = new Database(':memory:');
    db.exec(SCHEMA);
    applyPluginSchema(db, ID);
    const store = new Map();
    registry.configure({ isActive: (id) => id === ID, allows: () => true });
    plugin.register(createContext(ID, { db, settingsModel: () => ({ get: (_p, key) => store.get(key) ?? '', set: (_p, key, value) => store.set(key, value), raw: (_p, key) => store.get(key) ?? '' }) }));
    return { db, record: registry.get(ID) };
  }
  const run = (record, hook) => record[hook].forEach((fn) => fn());
  const feeRows = (db) => db.prepare('SELECT id, archivedAt, autoOptionType FROM options WHERE title = ?').all('Forfait privatisation');

  test.afterEach(() => { registry.discard(ID); registry.reset(); });

  test('rule 13 — a database that never had the option gets it at its first boot, once', () => {
    const { db, record } = boot();
    run(record, 'onBoot');
    run(record, 'onBoot');
    run(record, 'onActivate');
    assert.equal(feeRows(db).length, 1);
  });

  test('rule 13 — an option the operator deleted is never recreated at the next boot or activation', () => {
    const { db, record } = boot();
    run(record, 'onInstall');
    db.prepare('DELETE FROM options WHERE autoOptionType = ?').run(FEE_TAG);
    run(record, 'onBoot');
    run(record, 'onActivate');
    assert.equal(feeRows(db).length, 0);
  });

  test('rule 13 — an option whose tag the operator removed is not recreated either', () => {
    const { db, record } = boot();
    run(record, 'onInstall');
    db.prepare('UPDATE options SET autoOptionType = NULL WHERE autoOptionType = ?').run(FEE_TAG);
    run(record, 'onBoot');
    assert.equal(feeRows(db).length, 1, 'the untagged option is the only one');
    assert.equal(feeRows(db)[0].autoOptionType, null);
  });

  test('rule 13 — an archived option is found by its tag and left archived', () => {
    const { db, record } = boot();
    run(record, 'onInstall');
    db.prepare("UPDATE options SET archivedAt = datetime('now') WHERE autoOptionType = ?").run(FEE_TAG);
    run(record, 'onBoot');
    const rows = feeRows(db);
    assert.equal(rows.length, 1);
    assert.ok(rows[0].archivedAt);
  });

  test('rule 13 — an option that exists before the first record is recorded as found, so a later deletion stays deleted', () => {
    const { db, record } = boot();
    db.prepare("INSERT INTO options (title, priceType, price, autoOptionType) VALUES ('Forfait privatisation', 'per_night', 40, ?)").run(FEE_TAG);
    run(record, 'onBoot');
    assert.equal(feeRows(db).length, 1, 'found, not duplicated');
    db.prepare('DELETE FROM options WHERE autoOptionType = ?').run(FEE_TAG);
    run(record, 'onBoot');
    assert.equal(feeRows(db).length, 0);
  });
}
