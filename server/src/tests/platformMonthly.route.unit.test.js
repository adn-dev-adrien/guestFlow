const test = require('node:test');
const assert = require('node:assert/strict');

// specs/accounting/platform-monthly-nights-and-revenue.md rules 1, 2, 13, 20 — the dashboard's refusals and messages, the stays
// that never count, the admin-only route and the empty exercise.
const { setup, insert, Y } = require('./platformMonthlyFixture');
const controller = require('../domains/finance/controllers/platformMonthlyController');
const modelModule = require('../domains/finance/models/platformMonthlyModel');
const enforceRoleAccess = require('../middleware/enforceRoleAccess');

require('../plugins/loader').registerAll({ db: null, isInstalled: () => false });
require('../plugins/sdk/registry').configure({ isActive: () => true, allows: () => true });

function call(query, model) {
  const original = modelModule.getPlatformsMonthly;
  modelModule.getPlatformsMonthly = model.getPlatformsMonthly;
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  try { controller.getPlatformsMonthly({ query }, res); } finally { modelModule.getPlatformsMonthly = original; }
  return res;
}

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 1 — an unknown logement is refused with the dashboard\'s message, a repeated exercise with its code', () => {
  const env = setup();
  const unknown = call({ exercice: String(Y), logement: '99' }, env.model);
  assert.equal(unknown.statusCode, 400);
  assert.equal(unknown.body.error, 'Logement inconnu.');
  const repeated = call({ exercice: [String(Y), String(Y - 1)] }, env.model);
  assert.equal(repeated.statusCode, 400);
  assert.equal(repeated.body.code, 'UNKNOWN_EXERCISE');
  assert.equal(call({ exercice: String(Y), logement: 'activity:x' }, env.model).statusCode, 400);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 1 — the exercise defaults to the current one, « Tous les logements » to every logement, a logement narrows the page', () => {
  const env = setup();
  insert(env.db, { platform: 'Airbnb', propertyId: 1, startDate: `${Y}-05-10`, endDate: `${Y}-05-12`, createdAt: `${Y}-03-01 10:00:00`, balanceAmount: 100 });
  insert(env.db, { platform: 'Airbnb', propertyId: 2, startDate: `${Y}-05-10`, endDate: `${Y}-05-13`, createdAt: `${Y}-03-01 10:00:00`, balanceAmount: 150 });
  const current = call({}, env.model).body;
  assert.equal(current.exercise.isCurrent, true);
  assert.equal(current.months.length, 12);
  const everywhere = call({ exercice: String(Y) }, env.model).body;
  assert.equal(everywhere.months.find((m) => m.month === `${Y}-05`).total.nights, 5);
  const one = call({ exercice: String(Y), logement: '2' }, env.model).body;
  assert.equal(one.months.find((m) => m.month === `${Y}-05`).total.nights, 3);
  // An exercise before the first stay is served, empty.
  assert.equal(call({ exercice: String(Y - 10) }, env.model).body.empty, true);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 2 — a cancelled stay and a devis never count', () => {
  const env = setup();
  const dates = { startDate: `${Y}-05-10`, endDate: `${Y}-05-12`, createdAt: `${Y}-03-01 10:00:00`, balanceAmount: 100 };
  insert(env.db, { platform: 'Airbnb', ...dates });
  insert(env.db, { platform: 'Booking', kind: 'cancelled', ...dates });
  insert(env.db, { platform: 'Greengo', kind: 'devis', ...dates });
  const data = env.read();
  assert.deepEqual(data.channels.map((c) => c.label), ['Airbnb']);
  assert.equal(data.totals.all.nights, 2);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 13 — the route is admin only: neither the accountant nor reception reach it', () => {
  const run = (roles) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json() { return this; } };
    let passed = false;
    enforceRoleAccess({ user: { roles }, method: 'GET', path: '/finance/platforms-monthly' }, res, () => { passed = true; });
    return passed;
  };
  assert.equal(run(['admin']), true);
  assert.equal(run(['accountant']), false);
  assert.equal(run(['reception']), false);
});

test('specs/accounting/platform-monthly-nights-and-revenue.md rule 20 — an exercise with no night sold is empty, its selectors still served', () => {
  const env = setup();
  const data = env.read();
  assert.equal(data.empty, true);
  assert.deepEqual(data.channels, []);
  assert.ok(data.exercises.some((e) => e.key === Y));
  assert.equal(data.exercise.key, Y);
});
