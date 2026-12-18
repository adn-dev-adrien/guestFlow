const test = require('node:test');
const assert = require('node:assert/strict');

// specs/accounting/fiscal-year-and-nights-sold.md §3.3 — nights SOLD per logement, on the same windows and the
// same attribution as the money, so « X € » and « N nuits » on a card always describe the same set.
const financeModel = require('../domains/finance/models/financeModel');
const { testDb, insertRow, settings, property, client } = require('./testDb');

function iso(daysFromToday) {
  const d = new Date();
  d.setDate(d.getDate() + daysFromToday);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function freshModel() {
  const db = testDb();
  settings(db, { vatRate: 10, fiscalYearEndMonth: 12 });
  property(db, { id: 1, name: 'Gite' });
  property(db, { id: 2, name: 'Lodge' });
  property(db, { id: 3, name: 'Cabane' });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  client(db, { id: 2, firstName: 'Marie', lastName: 'Martin' });
  return { db, model: financeModel.buildModel(db) };
}

const insertRes = (db, r) => insertRow(db, 'reservations', { finalPrice: 0, depositAmount: 0, depositPaid: 0, ...r });

test('nights are counted per logement over the period, zero-seeded and sorted like the revenue', () => {
  const { db, model } = freshModel();
  insertRes(db, { id: 1, clientId: 1, propertyId: 1, startDate: iso(-10), endDate: iso(-7), depositAmount: 300 }); // Gite, 3 nuits
  insertRes(db, { id: 2, clientId: 2, propertyId: 1, startDate: iso(-6), endDate: iso(-4), depositAmount: 200 });  // Gite, 2 nuits
  insertRes(db, { id: 3, clientId: 1, propertyId: 2, startDate: iso(-5), endDate: iso(-1), depositAmount: 100 });  // Lodge, 4 nuits

  const { revenueByProperty, revenueTotalNights } = model.getSummary({ from: iso(-30), to: iso(0) });
  assert.deepEqual(revenueByProperty.map((p) => [p.propertyName, p.revenue, p.nights]), [
    ['Gite', 500, 5],    // sorted by revenue desc…
    ['Lodge', 100, 4],
    ['Cabane', 0, 0],    // …and the logement with no stay stays in the payload at 0
  ]);
  // The global figure is the sum of the splits, by construction.
  assert.equal(revenueTotalNights, 9);
});

test('nights ignore a tourist-tax refund — that deduction belongs to the declaration, not to occupancy', () => {
  // specs/accounting/fiscal-year-and-nights-sold.md §3.3 rule 12 vs specs/payments/reservation-refunds.md §3.5.
  const { db, model } = freshModel();
  insertRes(db, { id: 1, clientId: 1, propertyId: 1, startDate: iso(-10), endDate: iso(-6), depositAmount: 400 }); // 4 nuits
  insertRow(db, 'reservation_refunds', { id: 1, reservationId: 1, refundDate: iso(-5), totalTtc: 60, method: 'transfer' });
  insertRow(db, 'reservation_refund_lines', { id: 1, refundId: 1, lineKey: 'touristTax', label: 'Taxe de séjour', bucket: 'touristTax', amountTtc: 6, quantity: 2 });

  const summary = model.getSummary({ from: iso(-30), to: iso(0) });
  const gite = summary.revenueByProperty.find((p) => p.propertyName === 'Gite');
  assert.equal(gite.nights, 4);            // the 2 refunded tax-nights do NOT come off
  assert.equal(summary.revenueTotalNights, 4);
  assert.equal(gite.revenue, 340);         // …while the refunded euros DO come off the turnover
});

test('a 0-night stay (same start and end date) contributes nothing to the nights', () => {
  const { db, model } = freshModel();
  insertRes(db, { id: 1, clientId: 1, propertyId: 1, startDate: iso(-5), endDate: iso(-5), depositAmount: 120 });
  const summary = model.getSummary({ from: iso(-30), to: iso(0) });
  assert.equal(summary.revenueTotalNights, 0);
  assert.equal(summary.revenueByProperty.find((p) => p.propertyName === 'Gite').revenue, 120);
});

test('the three windows each carry their own nights: period, exercise-to-date, whole exercise', (t) => {
  // Pinned to mid-June: on the real clock, the first days of January are not yet past and the last
  // days of December no longer to come, and this test turned red every year around New Year.
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-06-15T10:00:00Z') });
  const { db, model } = freshModel();
  const Y = new Date().getFullYear();
  // Closing month is December here, so the exercise IS the calendar year.
  insertRes(db, { id: 1, clientId: 1, propertyId: 1, startDate: `${Y}-01-05`, endDate: `${Y}-01-08`, depositAmount: 300 }); // past, 3 nuits
  insertRes(db, { id: 2, clientId: 2, propertyId: 2, startDate: `${Y}-12-20`, endDate: `${Y}-12-27`, depositAmount: 700 }); // future, 7 nuits

  const summary = model.getSummary({ from: `${Y}-01-01`, to: `${Y}-01-31` });
  assert.equal(summary.revenueTotalNights, 3);                                       // January only
  assert.equal(summary.yearToDateNights, 3);                                         // …up to today
  assert.equal(summary.yearTotalNights, 10);                                         // the whole year
  assert.deepEqual(summary.yearTotalByProperty.map((p) => [p.propertyName, p.nights]), [
    ['Lodge', 7], ['Gite', 3], ['Cabane', 0],
  ]);
  // Σ per-logement nights === the global figure, on each window.
  const sum = (list) => list.reduce((s, p) => s + p.nights, 0);
  assert.equal(sum(summary.revenueByProperty), summary.revenueTotalNights);
  assert.equal(sum(summary.yearToDateByProperty), summary.yearToDateNights);
  assert.equal(sum(summary.yearTotalByProperty), summary.yearTotalNights);
});

test('a devis never contributes nights (kind filter holds)', () => {
  const { db, model } = freshModel();
  insertRes(db, { id: 1, clientId: 1, propertyId: 1, startDate: iso(-10), endDate: iso(-6), depositAmount: 400 });
  db.prepare("UPDATE reservations SET kind = 'devis' WHERE id = 1").run();
  assert.equal(model.getSummary({ from: iso(-30), to: iso(0) }).revenueTotalNights, 0);
});
