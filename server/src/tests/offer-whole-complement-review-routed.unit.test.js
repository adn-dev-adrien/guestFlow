// specs/pricing/pricing-components.md §3 rule 122 — a client that offers nothing (`[]`, as the fiche and both SAS always send) must not rewrite the
// stored complement the engine routes to the acompte / solde (the stay of sas-arrival-complement-routed-elsewhere): the offered-gaps write is a no-op then.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, stay, row, addDaysToIsoDate } = require('./saleRound1Fixtures');
const ctrl = require('../domains/reservations/controllers/reservationsController');
const { withNow } = require('../shared/localDate');
const { storedBody } = require('../domains/reservations/utils/stayOrderLines');
const registry = require('../plugins/sdk/registry');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');

const sas = optionalPlugin(() => require('../plugins/sas/controller'));
const SAS = { skip: skipWithout(['sas']) };
registry.configure({ isActive: () => true, allows: () => true });
const ADMIN = { id: 1, roles: ['admin'] };
const at = (id, time, offset = 0) => new Date(`${addDaysToIsoDate(row(id).startDate, offset)}T${time}:00`);
const respond = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const callSas = (fn, id, body) => { const res = respond(); sas[fn]({ params: { id: String(id) }, body, user: ADMIN, query: {} }, res); return res; };

function soldeUnmarked() {
  const id = stay(3);
  ctrl.performUpdate(id, { ...storedBody(id), restatePricing: true }, { now: at(id, '12:00', -3) });
  db.prepare("UPDATE reservations SET depositAmount = 0, balanceAmount = 280, balancePaid = 1, balancePaidDate = date('now'), complementAmount = 20 WHERE id = ?").run(id);
  const res = respond();
  withNow(at(id, '12:00', -1), () => ctrl.updatePayment({ params: { id: String(id) }, body: { balancePaid: false }, query: {}, user: ADMIN }, res));
  return id;
}

test('a fiche save that offers nothing keeps the 20 € routed elsewhere', () => {
  const id = soldeUnmarked();
  assert.equal(row(id).complementAmount, 20);
  const saved = withNow(at(id, '12:00', -1), () => ctrl.performUpdate(id, { ...storedBody(id), complementOfferedGaps: [] }, {}));
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(row(id).complementAmount, 20);
  assert.equal(row(id).complementOfferedGaps, null);
});

test('a departure SAS that offers nothing keeps the 20 € routed elsewhere, preview and commit', SAS, () => {
  const id = soldeUnmarked();
  const door = at(id, '10:00', 3);
  const none = { offeredGapKeys: [], removeAddedGuests: false };
  const blank = withNow(door, () => callSas('previewDeparture', id, {}));
  const preview = withNow(door, () => callSas('previewDeparture', id, none));
  assert.equal(preview.statusCode, 200);
  assert.deepEqual(preview.body.recall && preview.body.recall.total, blank.body.recall && blank.body.recall.total);
  assert.equal(row(id).complementAmount, 20);
  assert.equal(withNow(door, () => callSas('commitDeparture', id, none)).statusCode, 200);
  const control = soldeUnmarked();
  withNow(at(control, '10:00', 3), () => callSas('commitDeparture', control, {}));
  assert.equal(row(id).complementAmount, row(control).complementAmount);
});
