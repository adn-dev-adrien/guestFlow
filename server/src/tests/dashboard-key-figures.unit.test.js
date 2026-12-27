// specs/planning/dashboard-day-strip-and-key-figures.md rules 10-11 — the home's two month figures equal the Suivi financier's.
process.env.DB_PATH = ':memory:';
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const { seed, respond } = require('./ledgerFixture');
const financeController = require('../domains/finance/controllers/financeController');
const keyFigures = require('../domains/dashboard/controllers/keyFiguresController');
const { todayIso } = require('../shared/localDate');
const dashboardRouter = require('../domains/dashboard/routes/dashboard');

seed();
const month = todayIso().slice(0, 7);
const call = (handler, req) => { const res = respond(); handler(req, res); return res; };

test('rule 11 — each value equals the finance dashboard answer for the same month', () => {
  const finance = call(financeController.getDashboard, { query: { period: 'month', month } }).body;
  const res = call(keyFigures.get, { query: {} });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.month, month);
  const [collected, occupancy] = res.body.figures;
  assert.equal(collected.key, 'collectedMonth');
  assert.equal(collected.label, 'Encaissé ce mois');
  assert.equal(collected.format, 'amount');
  assert.equal(collected.value, finance.tiles.collected.amount);
  assert.equal(occupancy.key, 'occupancyMonth');
  assert.equal(occupancy.format, 'percent');
  assert.equal(occupancy.value, finance.hero.occupancy == null ? null : Math.round(finance.hero.occupancy * 1000) / 10);
  assert.equal(occupancy.caption, `${finance.hero.occupiedNights} nuit${finance.hero.occupiedNights > 1 ? 's' : ''} sur ${finance.hero.openNights}`);
  for (const f of res.body.figures) assert.equal(f.href, `/finance?periode=month&mois=${month}`);
});

test('the comparison is the finance one, or null when it does not compare', () => {
  const finance = call(financeController.getDashboard, { query: { period: 'month', month } }).body;
  const { figures } = call(keyFigures.get, { query: {} }).body;
  const metric = finance.comparison.metrics.collected;
  if (metric.comparable) assert.deepEqual(figures[0].comparison, { change: metric.change, previous: metric.previous, unit: metric.unit });
  else assert.equal(figures[0].comparison, null);
});

test('a refused window answers its status', () => {
  const controller = keyFigures.buildController({ dashboard: { getDashboard: () => ({ ok: false, status: 400, error: 'Période invalide.' }) } });
  const res = call(controller.get, { query: {} });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'Période invalide.');
});

test('the route is registered', () => {
  assert.ok(dashboardRouter.stack.some((l) => l.route && l.route.path === '/key-figures' && l.route.methods.get));
});
