// specs/accounting/finance-ht-collection-and-last-year-line.md rules 8, 9, 11 and the refund / overpaid edge cases — the HT revenue of the
// window split per stay into « encaissé » and « reste à encaisser », and its payload in the dashboard hero.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { refreshReadViews } = require('../db/readViews');

const financeModel = require('../domains/finance/models/financeModel');
const refundsModel = require('../domains/finance/models/refundsModel');

const { freshDb: dashboardDb, insert, THIS_YEAR } = require('./financeDashboardFixture');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
// The split reads only what was paid, never today: these past dates are compared with nothing but each other.
const JUL_01 = '2026-07-01'; // date-literal-ok: a fixed past window, no comparison with today
const AUG_01 = '2026-08-01'; // date-literal-ok: a fixed past window, no comparison with today
const AUG_02 = '2026-08-02'; // date-literal-ok: a fixed past window, no comparison with today
const AUG_09 = '2026-08-09'; // date-literal-ok: a fixed past window, no comparison with today
const AUG_10 = '2026-08-10'; // date-literal-ok: a fixed past window, no comparison with today
const AUG_14 = '2026-08-14'; // date-literal-ok: a fixed past window, no comparison with today
const AUG_18 = '2026-08-18'; // date-literal-ok: a fixed past window, no comparison with today
const AUG_20 = '2026-08-20'; // date-literal-ok: a fixed past window, no comparison with today
const AUG_25 = '2026-08-25'; // date-literal-ok: a fixed past window, no comparison with today
const AUG_31 = '2026-08-31'; // date-literal-ok: a fixed past window, no comparison with today
const PERIOD = { from: AUG_01, to: AUG_31 };
const cents = (n) => Math.round(n * 100);

function freshDb() {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.prepare('INSERT INTO app_settings (id, vatRate) VALUES (1, 10)').run();
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Gîte du Pré')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Durand')").run();
  return db;
}

let nextId = 1;
function addStay(db, { start, end, price, deposit = 0, depositPaid = 0, balance = 0, balancePaid = 0 }) {
  const id = nextId++;
  db.prepare(`
    INSERT INTO reservations (id, propertyId, clientId, startDate, endDate, platform, finalPrice,
      depositAmount, depositPaid, depositPaidDate, balanceAmount, balancePaid, balancePaidDate)
    VALUES (?, 1, 1, ?, ?, 'direct', ?, ?, ?, ?, ?, ?, ?)
  `).run(id, start, end, price, deposit, depositPaid, depositPaid ? JUL_01 : null, balance, balancePaid, balancePaid ? AUG_01 : null);
  return id;
}

const identity = (c) => assert.equal(cents(c.collected) + cents(c.remaining), cents(c.total), 'total = collected + remaining to the cent');

test('rule 8 — a fully paid stay is all collected, an unpaid one all remaining', () => {
  const db = freshDb();
  addStay(db, { start: AUG_02, end: AUG_09, price: 480, deposit: 144, depositPaid: 1, balance: 336, balancePaid: 1 });
  const paid = financeModel.buildModel(db).getSummary(PERIOD).htCollection;
  assert.equal(paid.remaining, 0);
  assert.equal(paid.collected, paid.total);

  const db2 = freshDb();
  addStay(db2, { start: AUG_02, end: AUG_09, price: 480, deposit: 144, balance: 336 });
  const unpaid = financeModel.buildModel(db2).getSummary(PERIOD).htCollection;
  assert.equal(unpaid.collected, 0);
  assert.equal(unpaid.remaining, unpaid.total);
  assert.ok(unpaid.total > 0);
});

test('rule 8 — mixed window: paid, partly paid and unpaid stays add up to the cent', () => {
  const db = freshDb();
  addStay(db, { start: AUG_02, end: AUG_09, price: 480, deposit: 144, depositPaid: 1, balance: 336, balancePaid: 1 });
  addStay(db, { start: AUG_10, end: AUG_14, price: 333.33, deposit: 100, depositPaid: 1, balance: 233.33 });
  addStay(db, { start: AUG_20, end: AUG_25, price: 250, deposit: 75, balance: 175 });
  const c = financeModel.buildModel(db).getSummary(PERIOD).htCollection;
  assert.ok(c.collected > 0 && c.remaining > 0);
  assert.ok(c.collected < c.total);
  identity(c);
  assert.equal(c.total, financeModel.buildModel(db).getSummary(PERIOD).revenueTotalHt);
});

test('rule 8 — an overpaid stay counts as fully collected and never reduces another stay\'s remainder', () => {
  const db = freshDb();
  // A deposit of 500 collected against a −300 balance: 500 in the bank for a 200 stay.
  addStay(db, { start: AUG_02, end: AUG_09, price: 200, deposit: 500, depositPaid: 1, balance: -300 });
  addStay(db, { start: AUG_20, end: AUG_25, price: 250, deposit: 75, balance: 175 });
  const model = financeModel.buildModel(db);
  const summary = model.getSummary(PERIOD);
  const c = summary.htCollection;
  const overpaidHt = 181.82; // 200 / 1.1
  const unpaidHt = 227.27; // 250 / 1.1
  assert.ok(summary.totalCollectedHt > c.collected, 'the raw collected HT exceeds the capped one');
  assert.equal(c.collected, overpaidHt, 'the overpaid stay counts for its own HT, not for what was paid');
  assert.equal(c.remaining, unpaidHt, 'the unpaid stay keeps its whole HT remainder');
  identity(c);
});

test('rule 8 (edge) — a refund larger than what was collected leaves that stay all remaining, the other stay untouched', () => {
  const db = freshDb();
  const id = addStay(db, { start: AUG_02, end: AUG_09, price: 400, deposit: 120, depositPaid: 1, balance: 280 });
  addStay(db, { start: AUG_20, end: AUG_25, price: 250, deposit: 75, depositPaid: 1, balance: 175, balancePaid: 1 });
  const refunds = refundsModel.createModel(db);
  refunds.create(id, {
    refundDate: AUG_18, method: 'transfer', reason: 'Annulation', totalTtc: 300,
    lines: [{ lineKey: 'opt:7', label: 'Remboursement', bucket: 'options', quantity: 1, unitPrice: 300, amountTtc: 300, vatRate: 10 }],
  });
  const model = financeModel.buildModel(db);
  const c = model.getSummary(PERIOD).htCollection;
  const refundedHt = 90.91; // (400 − 300) / 1.1
  const paidHt = 227.27; // 250 / 1.1
  assert.equal(c.collected, paidHt, 'only the paid stay counts as collected');
  assert.equal(c.remaining, refundedHt, 'the refunded stay is all remaining, capped at its own HT');
  identity(c);
});

test('rule 8, 10 — a stay without VAT: HT = TTC, the split holds the same', () => {
  const db = freshDb();
  db.prepare('UPDATE app_settings SET vatRate = 0').run();
  addStay(db, { start: AUG_02, end: AUG_09, price: 480, deposit: 144, depositPaid: 1, balance: 336 });
  const summary = financeModel.buildModel(db).getSummary(PERIOD);
  const c = summary.htCollection;
  assert.equal(c.total, summary.revenueTotalHt);
  assert.equal(c.total, 480);
  assert.equal(c.collected, 144);
  assert.equal(c.remaining, 336);
  identity(c);
});

test('rule 8 — under VAT the same stay splits on HT amounts, smaller than the TTC', () => {
  const db = freshDb();
  addStay(db, { start: AUG_02, end: AUG_09, price: 480, deposit: 144, depositPaid: 1, balance: 336 });
  const c = financeModel.buildModel(db).getSummary(PERIOD).htCollection;
  assert.ok(c.total < 480);
  assert.equal(c.collected, Math.round(144 / 1.1 * 100) / 100);
  identity(c);
});

test('rule 11 — an empty window gives three zeros', () => {
  const db = freshDb();
  const c = financeModel.buildModel(db).getSummary(PERIOD).htCollection;
  assert.deepEqual(c, { total: 0, collected: 0, remaining: 0 });
});

test('rules 8, 9, 11 — the dashboard hero carries htCollection with its ratio, null on an empty window', () => {
  const { db, dashboard } = dashboardDb();
  const Y = THIS_YEAR - 1;
  const early = `${Y - 1}-06-01 10:00:00`;
  insert(db, { startDate: `${Y}-03-10`, endDate: `${Y}-03-13`, finalPrice: 400, depositAmount: 100, depositPaid: 1, balanceAmount: 300, balancePaid: 1, createdAt: early });
  insert(db, { startDate: `${Y}-07-01`, endDate: `${Y}-07-05`, finalPrice: 400, balanceAmount: 400, createdAt: early });
  const hero = dashboard.getDashboard({ fiscalYear: Y }).data.hero;
  assert.equal(hero.htCollection.total, hero.revenueHt);
  identity(hero.htCollection);
  assert.equal(hero.htCollection.ratio, Math.round((hero.htCollection.collected / hero.htCollection.total) * 10000) / 10000);
  assert.ok(hero.htCollection.ratio > 0 && hero.htCollection.ratio < 1);

  const empty = dashboard.getDashboard({ fiscalYear: Y - 5 }).data.hero.htCollection;
  assert.deepEqual(empty, { total: 0, collected: 0, remaining: 0, ratio: null });
});
