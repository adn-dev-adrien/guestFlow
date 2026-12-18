// specs/reservations/domain-privatization.md rule 1 — turning the plugin off puts every non-lead property of a booked privatization back on sale
// (the holds are read only while the plugin is live): the deactivation is refused 409 PRIVATIZATIONS_UPCOMING while a privatization reservation
// has not ended, and allowed once it has ended or been cancelled.

const test = require('node:test');
const assert = require('node:assert/strict');

const { ensurePluginsTable } = require('../plugins/hostSupport/pluginsSchema');
const pluginsModel = require('../domains/settings/models/pluginsModel');
const { createController } = require('../plugins/hostSupport/pluginsController');
const { skipWithout } = require('../plugins/sdk/testing');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { testDb, insertRow, reservation } = require('./testDb');

const ID = 'domain-privatization';
const inDays = (d) => addDaysToIsoDate(todayIso(), d);

function setup() {
  const db = testDb();
  ensurePluginsTable(db);
  const ctrl = createController(pluginsModel.buildModel(db));
  const call = (handler) => {
    const res = { statusCode: 200, body: undefined, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    ctrl[handler]({ params: { id: ID } }, res);
    return res;
  };
  const priv = (id, kind, startDate, endDate) => {
    reservation(db, { id, kind, startDate, endDate });
    insertRow(db, 'privatizations', { reservationId: id });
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
