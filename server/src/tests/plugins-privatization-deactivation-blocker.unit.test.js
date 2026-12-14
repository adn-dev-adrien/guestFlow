// specs/reservations/domain-privatization.md rule 1 — turning the plugin off puts every non-lead property of a booked privatization back on sale
// (the holds are read only while the plugin is live): the deactivation is refused 409 PRIVATIZATIONS_UPCOMING while a privatization reservation
// has not ended, and allowed once it has ended or been cancelled.

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { ensurePluginsTable } = require('../plugins/hostSupport/pluginsSchema');
const pluginsModel = require('../domains/settings/models/pluginsModel');
const { createController } = require('../domains/settings/controllers/pluginsController');
const { skipWithout } = require('../plugins/sdk/testing');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/devis/utils/devisHelpers');

const ID = 'domain-privatization';
const inDays = (d) => addDaysToIsoDate(todayIso(), d);

function setup() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE migrations (name TEXT PRIMARY KEY, ran_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE properties (sortOrder INTEGER NOT NULL DEFAULT 0, id INTEGER PRIMARY KEY);
    CREATE TABLE reservations (id INTEGER PRIMARY KEY, kind TEXT, startDate TEXT, endDate TEXT);
    CREATE TABLE payment_links (id INTEGER PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE users (id INTEGER PRIMARY KEY, isActive INTEGER DEFAULT 1);
    CREATE TABLE user_roles (userId INTEGER, role TEXT, PRIMARY KEY (userId, role));
  `);
  ensurePluginsTable(db);
  const ctrl = createController(pluginsModel.buildModel(db));
  const call = (handler) => {
    const res = { statusCode: 200, body: undefined, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    ctrl[handler]({ params: { id: ID } }, res);
    return res;
  };
  const priv = (id, kind, startDate, endDate) => {
    db.prepare('INSERT INTO reservations (id, kind, startDate, endDate) VALUES (?, ?, ?, ?)').run(id, kind, startDate, endDate);
    db.prepare('INSERT INTO privatizations (reservationId) VALUES (?)').run(id);
  };
  return { db, call, priv };
}

test('rule 1 — a privatization to come refuses the deactivation (and the uninstall), a past or cancelled one does not', { skip: skipWithout([ID]) }, () => {
  const { db, call, priv } = setup();
  call('install');
  db.exec('CREATE TABLE privatizations (reservationId INTEGER PRIMARY KEY)');
  priv(1, 'reservation', inDays(40), inDays(43));
  priv(2, 'reservation', inDays(-9), inDays(-6));
  priv(3, 'cancelled', inDays(50), inDays(52));
  const refused = call('deactivate');
  assert.equal(refused.statusCode, 409);
  assert.equal(refused.body.code, 'PRIVATIZATIONS_UPCOMING');
  assert.equal(refused.body.message, '1 séjour multi-logements ou privatisation à venir : ses logements seraient remis en vente.');
  assert.equal(call('uninstall').statusCode, 409);
  priv(4, 'reservation', inDays(0), inDays(2));
  assert.equal(call('deactivate').body.message, '2 séjours multi-logements ou privatisations à venir : leurs logements seraient remis en vente.');
  db.prepare("UPDATE reservations SET kind = 'cancelled' WHERE id IN (1, 4)").run();
  assert.equal(call('deactivate').body.state, 'inactive');
});

test('rule 1 — a database that never installed the plugin has no privatization to protect', { skip: skipWithout([ID]) }, () => {
  const { call } = setup();
  call('install');
  assert.equal(call('deactivate').body.state, 'inactive');
});
