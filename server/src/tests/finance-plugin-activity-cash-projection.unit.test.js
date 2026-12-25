// specs/accounting/finance-internal-cash-and-plugin-activity.md rule 11 (loop dec3 money-6) — « Trésorerie de l'exercice » adds the scope's plugin
// activity entries like the tiles above it: received on the entry's date, expected where it is still to collect. A property or a card scope adds none.
require('node:test').mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 10, 5, 11) });
const test = require('node:test');
const assert = require('node:assert/strict');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const { pinnedDashboard } = require('./financeComparisonFixture');

const Y = 2024;
const entry = (date, over = {}) => ({
  date, revenue: 0, revenueHt: 0, internalCash: 0, collected: 0, toCollect: 0, ref: '/passages/7', label: 'Bain', nature: 'Séance de bain', ...over,
});
const ENTRIES = [
  entry('2024-08-10', { revenue: 120, collected: 120 }), // date-literal-ok
  entry('2024-09-02', { toCollect: 40 }), // date-literal-ok
];

function withBath() {
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  createContext('fake-bath', { db: {} }).financeActivity(({ from, to }) => [{
    key: 'bath-1', name: 'Bain nordique', order: 10, entries: ENTRIES.filter((e) => e.date >= from && e.date <= to), measure: null, caption: '',
  }]);
}
test.afterEach(() => registry.reset());

test('rule 11 — « Tout le domaine »: the projection holds the entries\' 120 € received and 40 € expected, as the tiles do', () => {
  const { dashboard } = pinnedDashboard();
  const before = dashboard.getDashboard({ fiscalYear: Y }).data;
  withBath();
  const d = dashboard.getDashboard({ fiscalYear: Y }).data;
  assert.equal(Math.round((d.cashProjection.total - before.cashProjection.total) * 100) / 100, 160);
  const sum = (data, key) => Math.round(data.cashProjection.months.reduce((n, m) => n + m[key], 0) * 100) / 100;
  assert.equal(sum(d, 'received') - sum(before, 'received'), 120);
  assert.equal(sum(d, 'expected') - sum(before, 'expected'), 40);
  assert.equal(d.tiles.collected.amount - before.tiles.collected.amount, 120);
  assert.equal(d.tiles.toCollect.amount - before.tiles.toCollect.amount, 40);
});

test('rule 11 — a logement scope keeps the stays\' projection alone', () => {
  const { dashboard } = pinnedDashboard();
  const before = dashboard.getDashboard({ fiscalYear: Y, propertyId: 1 }).data;
  withBath();
  assert.deepEqual(dashboard.getDashboard({ fiscalYear: Y, propertyId: 1 }).data.cashProjection, before.cashProjection);
});
