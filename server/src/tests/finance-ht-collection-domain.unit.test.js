// specs/accounting/finance-ht-collection-and-last-year-line.md rule 13 — the hero's HT collection band covers the big figure's scope: « Tout le domaine » is the stays' split
// plus the plugin cards' entries, a card selected is its own entries only, a logement selected excludes the plugins; the per-entry split is the core's, a refund never raises
// what remains, and total = collected + remaining holds to the cent. A fictional provider stands for the bath and the vouchers. The clock is pinned (a closed exercise).
require('node:test').mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 10, 5, 11) });
const test = require('node:test');
const assert = require('node:assert/strict');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const { htCollectionOf } = require('../domains/finance/utils/financeActivityFigures');
const { pinnedDashboard } = require('./financeComparisonFixture');

const Y = 2024;
const CARD_ID = 'activity:fake-bath:bath-1';
const entry = (date, over = {}) => ({
  date, revenue: 0, revenueHt: 0, internalCash: 0, collected: 0, toCollect: 0, ref: '/passages/7', label: 'Bain', nature: 'Séance de bain', ...over,
});
const measure = { units: { value: 3, label: 'séances' }, volume: { value: 6, unit: 'h', label: 'heures' }, occupancy: null, pricePerUnit: null, notes: [] };
const withEntries = (entries) => {
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  createContext('fake-bath', { db: {} }).financeActivity(({ from, to }) => [{
    key: 'bath-1', name: 'Bain nordique', order: 10, entries: entries.filter((e) => e.date >= from && e.date <= to), measure, caption: '',
  }]);
};
const cents = (n) => Math.round(n * 100);
test.afterEach(() => registry.reset());

// date-literal-ok: the dates of the pinned 2024 exercise, the fixture's own
const PAID = entry('2024-08-10', { revenue: 120, revenueHt: 100, collected: 120 }); // date-literal-ok
const OWED = entry('2024-08-12', { revenue: 120, revenueHt: 100, toCollect: 120 }); // date-literal-ok
const PART = entry('2024-08-14', { revenue: 120, revenueHt: 100, collected: 60, toCollect: 60 }); // date-literal-ok
const REFUND = entry('2024-08-20', { revenue: -30, revenueHt: -25, collected: -30, nature: 'Remboursement de séance' }); // date-literal-ok

test('rule 13 — the split of an entry is its HT in the proportion of what was collected; a refund lowers total and collected, never raises the remainder', () => {
  assert.deepEqual(htCollectionOf([PAID]), { total: 100, collected: 100 });
  assert.deepEqual(htCollectionOf([OWED]), { total: 100, collected: 0 });
  assert.deepEqual(htCollectionOf([PART]), { total: 100, collected: 50 });
  assert.deepEqual(htCollectionOf([REFUND]), { total: -25, collected: -25 });
  assert.deepEqual(htCollectionOf([PAID, REFUND]), { total: 75, collected: 75 });
  assert.deepEqual(htCollectionOf([]), { total: 0, collected: 0 });
});

test('rule 13 — an overpaid entry is fully collected, its excess reduces no other entry\'s remainder', () => {
  const over = entry('2024-08-10', { revenue: 100, revenueHt: 80, collected: 130 }); // date-literal-ok
  assert.deepEqual(htCollectionOf([over, OWED]), { total: 180, collected: 80 });
});

test('rule 13 — « Tout le domaine »: the band is the stays\' split plus the cards\' entries, and its total equals hero.revenueHt', () => {
  const { dashboard } = pinnedDashboard();
  const before = dashboard.getDashboard({ fiscalYear: Y }).data;
  withEntries([PAID, OWED, PART]);
  const { hero } = dashboard.getDashboard({ fiscalYear: Y }).data;
  assert.equal(cents(hero.htCollection.total - before.hero.htCollection.total), cents(300));
  assert.equal(cents(hero.htCollection.collected - before.hero.htCollection.collected), cents(150));
  assert.equal(cents(hero.htCollection.remaining - before.hero.htCollection.remaining), cents(150));
  assert.equal(cents(hero.htCollection.total), cents(hero.revenueHt));
});

test('rule 13 — « Tout le domaine » without a card keeps the stays\' band untouched, and its total is hero.revenueHt', () => {
  const { dashboard } = pinnedDashboard();
  const { hero } = dashboard.getDashboard({ fiscalYear: Y }).data;
  assert.equal(cents(hero.htCollection.total), cents(hero.revenueHt));
});

test('rule 13 — the identity total = collected + remaining holds to the cent, the ratio is collected / total', () => {
  const { dashboard } = pinnedDashboard();
  withEntries([entry('2024-08-10', { revenue: 33.33, revenueHt: 27.78, collected: 11.11 }), PART, REFUND]); // date-literal-ok
  const { htCollection: b } = dashboard.getDashboard({ fiscalYear: Y }).data.hero;
  assert.equal(cents(b.collected + b.remaining), cents(b.total));
  assert.equal(b.ratio, Math.round((b.collected / b.total) * 10000) / 10000);
});

test('rule 13 — a plugin card selected: the band is that card\'s entries only, the stays out', () => {
  const { dashboard } = pinnedDashboard();
  withEntries([PAID, OWED, PART]);
  const { hero } = dashboard.getDashboard({ fiscalYear: Y, propertyId: CARD_ID }).data;
  assert.deepEqual([hero.htCollection.total, hero.htCollection.collected, hero.htCollection.remaining], [300, 150, 150]);
  assert.equal(hero.htCollection.total, hero.revenueHt);
  assert.equal(hero.htCollection.ratio, 0.5);
});

test('rule 13 — a refund entry lowers the card\'s total and collected and leaves the remainder alone', () => {
  const { dashboard } = pinnedDashboard();
  withEntries([OWED, REFUND]);
  const { htCollection: b } = dashboard.getDashboard({ fiscalYear: Y, propertyId: CARD_ID }).data.hero;
  assert.deepEqual([b.total, b.collected, b.remaining], [75, -25, 100]);
});

test('rule 13 — a card with nothing in the window: three zeros and no ratio, no division by zero', () => {
  const { dashboard } = pinnedDashboard();
  withEntries([]);
  const { htCollection: b } = dashboard.getDashboard({ fiscalYear: Y, propertyId: CARD_ID }).data.hero;
  assert.deepEqual(b, { total: 0, collected: 0, remaining: 0, ratio: null });
});

test('rule 13 — a logement selected: the stays of that logement only, the plugins excluded', () => {
  const { dashboard } = pinnedDashboard();
  const before = dashboard.getDashboard({ fiscalYear: Y, propertyId: 1 }).data.hero.htCollection;
  withEntries([PAID, OWED, PART]);
  const { hero } = dashboard.getDashboard({ fiscalYear: Y, propertyId: 1 }).data;
  assert.deepEqual(hero.htCollection, before);
  assert.equal(cents(hero.htCollection.total), cents(hero.revenueHt));
});
