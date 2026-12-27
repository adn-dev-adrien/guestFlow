// specs/guest-app/guest-app-ev-charging.md rule 9 — a charge becomes one custom line of the stay through the mid-stay sale path: in the end-of-stay complement,
// carrying its history entry, and counted by « Ma note » (what the stay owes the desk).
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const extraSale = require('../domains/reservations/utils/extraSale');
const reservationsModel = require('../domains/reservations/models/reservationsModel');
const { payableOf } = require('../domains/reservations/utils/stayNoteSettlement');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

db.prepare("INSERT INTO properties (id, name, maxGuests, depositEnabled) VALUES (9601, 'Recharge', 8, 0)").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (9601, 'Jean', 'Martin')").run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (9601, 'Standard', 100)").run();

function stayInResidence() {
  const startDate = addDaysToIsoDate(todayIso(), -1);
  const endDate = addDaysToIsoDate(startDate, 4);
  const id = Number(db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, platform, adults, totalPrice, finalPrice, kind, checkInTime, balanceDueDate, arrivalSasDoneAt)
    VALUES (9601, 9601, ?, ?, 'direct', 2, 400, 400, 'reservation', '15:00', ?, datetime('now'))`).run(startDate, endDate, startDate).lastInsertRowid);
  return id;
}

const charge = (id, history) => extraSale.sell(id, [{
  articleRef: 'custom', label: 'Recharge véhicule électrique · 23,4 kWh × 0,35 €', amount: 8.19, quantity: 1, fulfilmentRef: 'ev-charge:5',
}], { source: 'shop', history });

test('rule 9 — the charge lands in the end-of-stay complement as one custom line, found again by its seller’s key', () => {
  const id = stayInResidence();
  const sold = charge(id, { field: 'extraSale', label: 'Recharge VE', from: null, to: '23,4 kWh · 8,19 €' });
  assert.equal(sold.status, 200);
  assert.equal(sold.saleDetail.buckets.departure, 819);
  const rows = db.prepare('SELECT description, amount, quantity, source, collectAt, fulfilmentRef, offered FROM reservation_custom_options WHERE reservationId = ?').all(id);
  assert.deepEqual(rows, [{
    description: 'Recharge véhicule électrique · 23,4 kWh × 0,35 €', amount: 8.19, quantity: 1, source: 'shop', collectAt: 'departure', fulfilmentRef: 'ev-charge:5', offered: 0,
  }]);
  const found = db.prepare('SELECT lineId, description FROM read_reservation_custom_options WHERE reservationId = ? AND fulfilmentRef = ?').get(id, 'ev-charge:5');
  assert.ok(found.lineId > 0);
});

test('rule 9 — the history entry is the charge’s own words', () => {
  const id = stayInResidence();
  charge(id, { field: 'extraSale', label: 'Recharge VE', from: null, to: '23,4 kWh · 8,19 €' });
  const entries = db.prepare('SELECT changedFields FROM reservation_history WHERE reservationId = ?').all(id).flatMap((r) => JSON.parse(r.changedFields));
  assert.ok(entries.some((e) => e.label === 'Recharge VE' && e.to === '23,4 kWh · 8,19 €'));
});

test('rule 9 — « Ma note » counts it: payable by card, with the line’s own label', () => {
  const id = stayInResidence();
  charge(id, null);
  const due = payableOf(reservationsModel, id);
  assert.equal(due.total, 8.19);
  assert.deepEqual(due.sales.map((l) => [l.label, l.amount]), [['Recharge véhicule électrique · 23,4 kWh × 0,35 €', 8.19]]);
});

test('rule 9 — two charges of the same size are two lines, never one swallowing the other', () => {
  const id = stayInResidence();
  charge(id, null);
  charge(id, null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservation_custom_options WHERE reservationId = ?').get(id).n, 2);
  assert.equal(payableOf(reservationsModel, id).total, 16.38);
});
