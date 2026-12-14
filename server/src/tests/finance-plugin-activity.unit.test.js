// specs/accounting/finance-internal-cash-and-plugin-activity.md rules 8-13 — the plugins' activity cards in the Suivi financier: the SDK entry point (declared once, a function),
// the core reader (live plugins only, a throwing one costs a log line, a malformed card is dropped), « Tout le domaine » adding the cards' money figures while the night figures
// stay the logements', a card selected as a scope of its own, N-1 from the plugin's final values, and a plugin switched off leaving nothing behind. A fictional provider
// stands for a plugin. The clock is pinned (a closed exercise).
require('node:test').mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 10, 5, 11) });
const test = require('node:test');
const assert = require('node:assert/strict');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const { SDK_VERSION } = require('../plugins/sdk/version');
const reader = require('../plugins/hostSupport/pluginFinanceActivity');
const { insert } = require('./financeDashboardFixture');
const { pinnedDashboard, LONG_AGO } = require('./financeComparisonFixture');

const Y = 2024;
const CARD_ID = 'activity:fake-bath:bath-1';
const entry = (date, over = {}) => ({
  date, revenue: 0, revenueHt: 0, internalCash: 0, collected: 0, toCollect: 0, ref: '/passages/7', label: 'Bain du 10/08', nature: 'Séance de bain', ...over,
});
const ENTRIES = [
  entry('2024-08-10', { revenue: 120, revenueHt: 100, collected: 120 }), // date-literal-ok
  entry('2024-08-11', { revenue: 60, revenueHt: 50, internalCash: 60 }), // date-literal-ok
  entry('2024-09-02', { toCollect: 40 }), // date-literal-ok
  entry('2023-08-10', { revenue: 90, revenueHt: 75, collected: 90, internalCash: 30 }), // date-literal-ok
];
const measure = { units: { value: 3, label: 'séances' }, volume: { value: 6, unit: 'h', label: 'heures' }, occupancy: { rate: 0.34, sold: 6, sellable: 17, unit: 'h' }, pricePerUnit: { amount: 52, unit: 'h' }, notes: ['dont 2 h pendant des séjours'] };
const provider = (entries = ENTRIES) => ({ from, to }) => [{
  key: 'bath-1', name: 'Bain nordique', order: 10, entries: entries.filter((e) => e.date >= from && e.date <= to), measure, caption: '34 % occupé · 52 €/h',
}];

function plugin(id, { live = true } = {}) {
  registry.reset();
  registry.configure({ isActive: (pluginId) => (pluginId === id ? live : true), allows: () => true });
  return createContext(id, { db: {} });
}
const withBath = (entries) => {
  const ctx = plugin('fake-bath');
  ctx.financeActivity(provider(entries));
  return ctx;
};
test.afterEach(() => registry.reset());

test('rule 8, specs/plugins/plugins-phase-1-sdk.md rule 68 — SDK 2.60.0: one provider per plugin, a function; declaring twice throws like its siblings', () => {
  assert.ok(require('semver').gte(SDK_VERSION, '2.60.0'), 'the SDK ships it');
  const ctx = plugin('fake-bath');
  assert.throws(() => ctx.financeActivity('nope'), /financeActivity needs a function/);
  ctx.financeActivity(provider());
  assert.throws(() => ctx.financeActivity(provider()), /already declared/);
});

test('rule 8 — the reader lists the live plugins\' cards, tagged and sorted by order; the shape is validated', () => {
  const ctx = plugin('fake-bath');
  ctx.financeActivity(() => [
    { key: 'b', name: 'Second', order: 20, entries: [{ date: '2024-08-10', revenue: '12.345' }, { date: 'bad', revenue: 5 }], measure: null, caption: 7 }, // date-literal-ok
    { key: 'a', name: 'First', order: 5 },
    { key: 'no name' },
    null,
  ]);
  const logs = [];
  const cards = reader.list({ from: '2024-01-01', to: '2024-12-31', today: '2024-12-31' }, { error: (...a) => logs.push(a.join(' ')) }); // date-literal-ok
  assert.deepEqual(cards.map((c) => [c.id, c.pluginId, c.name, c.order]), [['activity:fake-bath:a', 'fake-bath', 'First', 5], ['activity:fake-bath:b', 'fake-bath', 'Second', 20]]);
  assert.deepEqual(cards[1].entries.map((e) => [e.date, e.revenue]), [['2024-08-10', 12.35]], 'an entry without a real day is dropped, an amount is rounded to the cent'); // date-literal-ok
  assert.deepEqual([cards[1].caption, cards[1].measure.units, cards[0].entries], ['', null, []]);
  assert.equal(logs.length, 2, 'the card with no name and the null one cost a log line each');
});

test('rule 8 — a plugin that is not live is skipped, one that throws contributes nothing and costs a log line', () => {
  const off = plugin('fake-bath', { live: false });
  off.financeActivity(provider());
  assert.deepEqual(reader.list({ from: '2024-01-01', to: '2024-12-31', today: '2024-12-31' }), []); // date-literal-ok
  const ctx = plugin('fake-thrower');
  ctx.financeActivity(() => { throw new Error('boom'); });
  const logs = [];
  assert.deepEqual(reader.list({ from: '2024-01-01', to: '2024-12-31', today: '2024-12-31' }, { error: (...a) => logs.push(a.join(' ')) }), []); // date-literal-ok
  assert.match(logs[0], /fake-thrower threw: boom/);
});

test('rule 11 — « Tout le domaine » adds the card\'s money to the stays\': revenue, HT, caisse, collected, to collect; the label changes only with a card', () => {
  const { dashboard } = pinnedDashboard();
  const before = dashboard.getDashboard({ fiscalYear: Y }).data;
  assert.equal(before.allLabel, 'Tous les logements');
  assert.deepEqual([before.scopeKind, before.activities], ['all', []]);
  withBath();
  const d = dashboard.getDashboard({ fiscalYear: Y }).data;
  assert.deepEqual([d.allLabel, d.scopeKind], ['Tout le domaine', 'all']);
  assert.deepEqual(d.activities, [{ id: CARD_ID, pluginId: 'fake-bath', name: 'Bain nordique', order: 10, caption: '34 % occupé · 52 €/h', revenue: 180 }]);
  assert.equal(d.hero.revenue - before.hero.revenue, 180);
  assert.equal(Math.round((d.hero.revenueHt - before.hero.revenueHt) * 100) / 100, 150);
  assert.equal(d.hero.internalCash - before.hero.internalCash, 60);
  assert.equal(d.tiles.collected.amount - before.tiles.collected.amount, 120);
  assert.equal(d.tiles.toCollect.amount - before.tiles.toCollect.amount, 40);
  assert.equal(d.totalRevenue - before.totalRevenue, 180);
});

test('rule 11 — the night figures stay the logements\': nights, occupancy, stays, direct share, the occupancy charts are untouched', () => {
  const { dashboard } = pinnedDashboard();
  const before = dashboard.getDashboard({ fiscalYear: Y }).data;
  withBath();
  const d = dashboard.getDashboard({ fiscalYear: Y }).data;
  for (const k of ['nights', 'occupancy', 'stays', 'directShare', 'revPar', 'openNights', 'occupiedNights', 'revenuePerNight']) assert.equal(d.hero[k], before.hero[k], k);
  assert.deepEqual([d.occupancyAll, d.occupancy, d.tiles.stays, d.insights.length], [before.occupancyAll, before.occupancy, before.tiles.stays, before.insights.length]);
  assert.deepEqual(d.properties, before.properties, 'the logements\' cards keep their own revenue and occupancy');
});

test('rule 9 — the months of the exercise and the cumulative curve add the entries; the months add up to the revenue', () => {
  const { dashboard } = pinnedDashboard();
  const before = dashboard.getDashboard({ fiscalYear: Y }).data;
  withBath();
  const d = dashboard.getDashboard({ fiscalYear: Y }).data;
  const month = (data, m) => data.revenueMonths.find((x) => x.month === m);
  assert.equal(month(d, '2024-08').revenue - month(before, '2024-08').revenue, 180);
  assert.equal(month(d, '2024-08').internalCash - month(before, '2024-08').internalCash, 60);
  assert.equal(month(d, '2024-09').revenue, month(before, '2024-09').revenue, 'a to-collect entry is no revenue');
  const total = Math.round(d.revenueMonths.reduce((n, m) => n + m.revenue, 0) * 100) / 100;
  assert.equal(total, d.hero.revenue);
  const last = (data) => data.hero.cumulative.filter((p) => p.current != null).pop().current;
  assert.equal(last(d) - last(before), 180);
});

test('finance-revenue-by-stay-night rule 14 — an entry has no night: it counts on its own date in the « Date de séjour » view too', () => {
  const { dashboard } = pinnedDashboard();
  const before = dashboard.getDashboard({ fiscalYear: Y }).data;
  withBath();
  const d = dashboard.getDashboard({ fiscalYear: Y }).data;
  const month = (data, m) => data.revenueMonthsByNight.find((x) => x.month === m);
  assert.equal(Math.round((month(d, '2024-08').revenue - month(before, '2024-08').revenue) * 100) / 100, 180);
  assert.equal(month(d, '2024-08').internalCash, 0, 'no caisse segment in the nights view');
  assert.equal(Math.round((month(d, '2024-08').previous - month(before, '2024-08').previous) * 100) / 100, 90);
});

test('finance-revenue-by-stay-night rule 14 — an activity card alone: its nights view is its entries, never a row of zeros', () => {
  const { dashboard } = pinnedDashboard();
  withBath();
  const d = dashboard.getDashboard({ fiscalYear: Y, propertyId: CARD_ID }).data;
  const sum = (list) => Math.round(list.reduce((n, m) => n + m.revenue, 0) * 100) / 100;
  assert.equal(sum(d.revenueMonthsByNight), sum(d.revenueMonths));
  assert.equal(sum(d.revenueMonthsByNight), 180);
});

test('rule 9 — N-1 is the plugin\'s final value: the revenue pill, the caisse tile and the months\' previous year add its entries', () => {
  const { dashboard } = pinnedDashboard();
  const before = dashboard.getDashboard({ fiscalYear: Y }).data;
  withBath();
  const d = dashboard.getDashboard({ fiscalYear: Y }).data;
  assert.equal(d.hero.yoy.previous - before.hero.yoy.previous, 90);
  assert.equal(d.hero.yoy.current - before.hero.yoy.current, 180);
  assert.equal(d.tiles.internalCash.previous - before.tiles.internalCash.previous, 30);
  const month = (data, m) => data.revenueMonths.find((x) => x.month === m);
  assert.equal(month(d, '2024-08').previous - month(before, '2024-08').previous, 90);
});

test('edge — an exercise before the plugin existed: its N-1 is 0 and the comparison reads « — », never a percentage over zero', () => {
  const { dashboard } = pinnedDashboard();
  withBath(ENTRIES.filter((e) => e.date.startsWith('2024'))); // date-literal-ok
  const d = dashboard.getDashboard({ fiscalYear: Y, propertyId: CARD_ID }).data;
  assert.equal(d.hero.yoy.previous, 0);
  assert.equal(d.hero.yoy.change, null);
  assert.deepEqual([d.comparison.metrics.revenue.comparable, d.comparison.metrics.revenue.change, d.comparison.metrics.revenue.reason], [false, null, 'noPreviousValue']);
});

test('rule 12 — a card selected: its own revenue, caisse, tiles and months; the logement-only cards are gone; the strip still shows every logement', () => {
  const { dashboard } = pinnedDashboard();
  const base = dashboard.getDashboard({ fiscalYear: Y }).data;
  withBath();
  const d = dashboard.getDashboard({ fiscalYear: Y, propertyId: CARD_ID }).data;
  assert.deepEqual([d.scopeKind, d.activityId, d.propertyId, d.allLabel], ['activity', CARD_ID, null, 'Tout le domaine']);
  assert.deepEqual([d.hero.revenue, d.hero.revenueHt, d.hero.internalCash, d.hero.stays], [180, 150, 60, 0]);
  assert.deepEqual(d.hero.activity, { name: 'Bain nordique', ...measure });
  assert.equal(d.hero.goal, null);
  assert.deepEqual(Object.keys(d.tiles).sort(), ['collected', 'internalCash', 'toCollect', 'units']);
  assert.deepEqual([d.tiles.collected.amount, d.tiles.toCollect.amount, d.tiles.internalCash.amount, d.tiles.units], [120, 40, 60, { count: 3, label: 'séances' }]);
  assert.equal(d.revenueMonths.reduce((n, m) => n + m.revenue, 0), 180, 'its months only');
  assert.deepEqual([d.occupancy, d.occupancyAll, d.insights, d.cashProjection], [[], null, [], null]);
  assert.deepEqual(d.properties, base.properties);
  assert.equal(d.totalRevenue - base.totalRevenue, 180);
});

test('rule 10 — an unknown card, or one whose plugin is switched off, is refused like an unknown logement', () => {
  const { dashboard } = pinnedDashboard();
  assert.deepEqual(dashboard.getDashboard({ fiscalYear: Y, propertyId: CARD_ID }), { ok: false, status: 400, error: 'Logement inconnu.' });
  withBath();
  assert.equal(dashboard.getDashboard({ fiscalYear: Y, propertyId: 'activity:fake-bath:nope' }).status, 400);
  assert.equal(dashboard.getDashboard({ fiscalYear: Y, propertyId: CARD_ID }).ok, true);
  const off = plugin('fake-bath', { live: false });
  off.financeActivity(provider());
  assert.equal(dashboard.getDashboard({ fiscalYear: Y, propertyId: CARD_ID }).status, 400);
});

test('rule 13 — a plugin switched off: its cards, amounts and caisse leave every total, nothing is stored', () => {
  const { dashboard } = pinnedDashboard();
  const before = dashboard.getDashboard({ fiscalYear: Y }).data;
  const off = plugin('fake-bath', { live: false });
  off.financeActivity(provider());
  const d = dashboard.getDashboard({ fiscalYear: Y }).data;
  assert.deepEqual([d.hero.revenue, d.hero.internalCash, d.tiles.collected.amount, d.allLabel, d.activities], [before.hero.revenue, before.hero.internalCash, before.tiles.collected.amount, 'Tous les logements', []]);
});

test('rule 11 — a logement selected is its own: the plugin cards add nothing to it', () => {
  const { dashboard } = pinnedDashboard();
  const before = dashboard.getDashboard({ fiscalYear: Y, propertyId: 1 }).data;
  withBath();
  const d = dashboard.getDashboard({ fiscalYear: Y, propertyId: 1 }).data;
  assert.deepEqual([d.hero.revenue, d.hero.internalCash, d.scopeKind], [before.hero.revenue, before.hero.internalCash, 'property']);
  assert.equal(d.activities.length, 1, 'the strip still lists the card');
});

test('rule 11 — the detail tables of « Tout le domaine » add the card\'s lines and still add up to their tile', () => {
  const { db, dashboard } = pinnedDashboard();
  insert(db, { id: 950, propertyId: 1, startDate: '2024-08-20', endDate: '2024-08-22', complementAmount: 50, complementPaid: 1, complementPaidCash: 1, complementPaidDate: '2024-08-20', balanceAmount: 100, balancePaid: 1, balancePaidDate: '2024-08-22', createdAt: LONG_AGO }); // date-literal-ok
  withBath();
  const data = dashboard.getDashboard({ fiscalYear: Y }).data;
  const cash = dashboard.getDashboardDetail('internalCash', { fiscalYear: Y }).data;
  assert.equal(cash.total, data.tiles.internalCash.amount);
  assert.ok(cash.rows.some((r) => r.reservationId === null && r.nature === 'Séance de bain' && r.link === '/passages/7' && r.amount === 60));
  const collected = dashboard.getDashboardDetail('collected', { fiscalYear: Y }).data;
  assert.equal(collected.totals.amount, data.tiles.collected.amount);
  assert.equal(Math.round(collected.rows.reduce((n, r) => n + r.amount, 0) * 100) / 100, collected.totals.amount);
  const toCollect = dashboard.getDashboardDetail('toCollect', { fiscalYear: Y }).data;
  assert.equal(toCollect.totals.amount, data.tiles.toCollect.amount);
  assert.equal(dashboard.getDashboardDetail('units', { fiscalYear: Y }).status, 404, '« units » is a tile of a card only');
});

test('rule 12 — the tables of a card selected list its entries: date, label, nature, amount, a link where the plugin gives a route', () => {
  const { dashboard } = pinnedDashboard();
  withBath();
  const params = { fiscalYear: Y, propertyId: CARD_ID };
  const cash = dashboard.getDashboardDetail('internalCash', params).data;
  assert.deepEqual(cash.rows.map((r) => [r.date, r.refLabel, r.nature, r.amount, r.link]), [['2024-08-11', 'Bain du 10/08', 'Séance de bain', 60, '/passages/7']]); // date-literal-ok
  assert.equal(cash.total, 60);
  assert.equal(dashboard.getDashboardDetail('collected', params).data.total, 120);
  assert.equal(dashboard.getDashboardDetail('toCollect', params).data.total, 40);
  assert.equal(dashboard.getDashboardDetail('units', params).data.rows.length, 3, 'every entry of the window');
  assert.equal(dashboard.getDashboardDetail('stays', params).status, 404);
});

// Decision of 2026-12-07 (review): a gift voucher sold, then spent on a stay. The stay's « total de séjour » keeps the voucher's share (the
// logement's figures are unchanged) and the voucher's card counted it at its sale: « Tout le domaine » takes the share back once.
test('rule 11b — a voucher spent on a stay is counted once under « Tout le domaine »: the stay keeps it, the domain takes it back on the stay\'s attribution date', () => {
  const { dashboard, db } = pinnedDashboard();
  db.exec(`CREATE TABLE IF NOT EXISTS payment_settlements (id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER NOT NULL, targetKind TEXT, targetKey TEXT, paidDate TEXT);
    CREATE TABLE IF NOT EXISTS payment_tenders (id INTEGER PRIMARY KEY AUTOINCREMENT, settlementId INTEGER NOT NULL, position INTEGER, method TEXT, amountCents INTEGER, internal INTEGER DEFAULT 0, source TEXT, ref TEXT, label TEXT);`);
  insert(db, { id: 951, propertyId: 1, startDate: '2024-08-20', endDate: '2024-08-25', balanceAmount: 1000, balancePaid: 1, balancePaidDate: '2024-08-25' }); // date-literal-ok
  const settlement = db.prepare("INSERT INTO payment_settlements (reservationId, targetKind, targetKey, paidDate) VALUES (951, 'bucket', 'balance', '2024-08-25')").run(); // date-literal-ok
  db.prepare("INSERT INTO payment_tenders (settlementId, position, method, amountCents, source) VALUES (?, 0, 'prepaid', 30000, 'fakeVoucher')").run(settlement.lastInsertRowid);
  const before = dashboard.getDashboard({ fiscalYear: Y }).data;
  const ctx = plugin('fake-vouchers');
  ctx.prepaid({ source: 'fakeVoucher', label: 'Bon cadeau', apply: () => null, held: () => 0, settle: () => null, release: () => null });
  ctx.financeActivity(({ from, to }) => [{
    key: 'vouchers', name: 'Bons cadeaux', order: 20, caption: '1 bon vendu', measure: { units: { value: 1, label: 'bons' } },
    entries: [entry('2024-06-01', { revenue: 300, revenueHt: 250, collected: 300, ref: null, nature: 'Bon cadeau' })].filter((e) => e.date >= from && e.date <= to), // date-literal-ok
  }]);
  const d = dashboard.getDashboard({ fiscalYear: Y }).data;
  assert.equal(Math.round((d.hero.revenue - before.hero.revenue) * 100) / 100, 0, 'the 300 € voucher sold and the 300 € it paid on the stay are one sum');
  assert.equal(Math.round((d.totalRevenue - before.totalRevenue) * 100) / 100, 0);
  assert.equal(Math.round((d.tiles.collected.amount - before.tiles.collected.amount) * 100) / 100, 0, '« Déjà payé »: the voucher counts once, as its sale, not again as the stay\'s prepaid tender');
  const august = d.revenueMonths.find((m) => m.month === '2024-08');
  const augustBefore = before.revenueMonths.find((m) => m.month === '2024-08');
  assert.equal(Math.round((august.revenue - augustBefore.revenue) * 100) / 100, -300, 'taken back in the stay\'s month');
  assert.equal(d.properties.find((p) => p.propertyId === 1).revenue, before.properties.find((p) => p.propertyId === 1).revenue, 'the logement keeps its figure');
  const card = dashboard.getDashboard({ fiscalYear: Y, propertyId: 'activity:fake-vouchers:vouchers' }).data;
  assert.equal(card.hero.revenue, 300, 'the voucher card alone is its sales');
});

