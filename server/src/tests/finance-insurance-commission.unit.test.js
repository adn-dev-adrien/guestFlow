// specs/accounting/finance-insurance-commission.md — tile « Assurance »: what the insurance sales earn, beside the revenue and never inside it.
const test = require('node:test');
const assert = require('node:assert/strict');

const { freshDb, insert, THIS_YEAR } = require('./financeDashboardFixture');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const pluginHost = require('../domains/settings/ports/pluginHost');

pluginHost.wire({ registry });
const Y = THIS_YEAR - 1;
const YEAR = { period: 'fy', fiscalYear: Y };

function live(...ids) {
  registry.reset();
  registry.configure({ isActive: (id) => ids.includes(id), allows: () => true });
}
test.afterEach(() => registry.reset());

const movement = (date, amountCents, over = {}) => ({
  kind: 'insuranceCommission', date, amountCents, reference: 'MT1', reservationId: null, client: { firstName: 'Jean', lastName: 'Dupont' }, premiumCents: 1650, cancelled: false, ...over,
});
const insurer = (entries) => createContext('insurer', { db: {} }).journalEntries(
  ({ from, to }) => ({ entries: entries.filter((e) => e.date >= from && e.date <= to) }), { kinds: ['insuranceCommission'] },
);
const stay = (db, over = {}) => insert(db, { startDate: `${Y}-07-01`, endDate: `${Y}-07-04`, balanceAmount: 316.5, balancePaid: 1, balancePaidDate: `${Y}-06-01`, finalPrice: 316.5, ...over });

test('rules 1, 2, 3, 7 — the commissions dated in the window, beside a page that does not move: the revenue keeps the whole premium', () => {
  const { db, dashboard } = freshDb();
  const a = stay(db);
  live('insurer');
  const before = dashboard.getDashboard(YEAR).data;
  assert.equal(before.tiles.insurance, undefined);
  insurer([movement(`${Y}-06-02`, 454, { reservationId: a }), movement(`${Y}-08-02`, 909, { reference: 'MT2', reservationId: a }), movement(`${Y - 1}-12-31`, 5000, { reference: 'MT0' })]);
  const after = dashboard.getDashboard(YEAR).data;
  assert.deepEqual(after.tiles.insurance, { amount: 13.63, count: 2, lines: 2 });
  assert.equal(after.hero.revenue, 316.5);
  const { insurance, ...tiles } = after.tiles;
  assert.deepEqual({ ...after, tiles }, before);
  assert.deepEqual(dashboard.getDashboard({ period: 'month', fiscalYear: Y, month: `${Y}-06` }).data.tiles.insurance, { amount: 4.54, count: 1, lines: 1 });
});

test('rule 4 — one line per policy: its movements summed, dated the latest, with its premium and state', () => {
  const { db, dashboard } = freshDb();
  const a = stay(db, { reservationNumber: '22400' });
  const b = stay(db, { kind: 'cancelled', propertyId: 2, reservationNumber: '22401' });
  live('insurer');
  insurer([
    movement(`${Y}-06-02`, 454, { reservationId: a, premiumCents: 1100, cancelled: true }), movement(`${Y}-06-10`, -454, { reservationId: a, premiumCents: 1100, cancelled: true }),
    movement(`${Y}-06-05`, 303, { reference: 'MT2', reservationId: b, premiumCents: 1100 }),
    movement(`${Y}-06-04`, 100, { reference: 'MT3', client: { firstName: '', lastName: '' }, premiumCents: null }),
  ]);
  const { data } = dashboard.getDashboardDetail('insurance', YEAR);
  assert.deepEqual(data.rows.map((r) => [r.date, r.refLabel, r.nature, r.amount, r.reservationId]), [
    [`${Y}-06-10`, 'Résa 22400', 'Prime 11,00 € · police annulée', 0, a],
    [`${Y}-06-05`, 'Résa 22401', 'Prime 11,00 € · séjour annulé', 3.03, b],
    [`${Y}-06-04`, 'Police MT3', 'Commission', 1, null],
  ]);
  assert.equal(data.total, 4.03);
  assert.equal(dashboard.getDashboard(YEAR).data.tiles.insurance.count, 2);
  // Rule 5 — a logement keeps the policies of its stays only.
  assert.deepEqual(dashboard.getDashboardDetail('insurance', { ...YEAR, propertyId: 2 }).data.rows.map((r) => r.ref), ['MT2']);
  assert.deepEqual(dashboard.getDashboard({ ...YEAR, propertyId: 2 }).data.tiles.insurance, { amount: 3.03, count: 1, lines: 1 });
});

test('rule 6 — no live insurer: no tile, no table; the other journals are never asked', () => {
  const { dashboard } = freshDb();
  live('bank', 'insurer');
  let asked = 0;
  createContext('bank', { db: {} }).journalEntries(() => { asked += 1; return { entries: [] }; });
  assert.equal(dashboard.getDashboard(YEAR).data.tiles.insurance, undefined);
  assert.equal(dashboard.getDashboardDetail('insurance', YEAR).status, 404);
  insurer([]);
  assert.deepEqual(dashboard.getDashboard(YEAR).data.tiles.insurance, { amount: 0, count: 0, lines: 0 });
  assert.equal(asked, 0);
  live('bank');
  insurer([movement(`${Y}-06-02`, 454)]);
  assert.equal(dashboard.getDashboard(YEAR).data.tiles.insurance, undefined);
});

test('a provider that throws counts 0 and leaves the page standing', (t) => {
  t.mock.method(console, 'error', () => {});
  const { dashboard } = freshDb();
  live('insurer');
  createContext('insurer', { db: {} }).journalEntries(() => { throw new Error('boom'); }, { kinds: ['insuranceCommission'] });
  assert.deepEqual(dashboard.getDashboard(YEAR).data.tiles.insurance, { amount: 0, count: 0, lines: 0 });
});

test('rule 2 — a window that only takes back earns no policy yet has a line; an entry without client keeps the page standing', () => {
  const { dashboard } = freshDb();
  live('insurer');
  insurer([movement(`${Y}-07-02`, -151, { client: undefined })]);
  assert.deepEqual(dashboard.getDashboard(YEAR).data.tiles.insurance, { amount: -1.51, count: 0, lines: 1 });
  assert.equal(dashboard.getDashboardDetail('insurance', YEAR).data.rows[0].clientName, '');
});
