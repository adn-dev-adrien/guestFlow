// specs/payments/quote-full-or-installments.md rules 3-8, §4.3 — a stored devis with the general acompte off: one paiement intégral due on its validity
// date, the three-installment offer on `GET /api/devis/:id`, the conversion agreeing with the read, and the snapshot of the offer printed.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('./ledgerFixture');
const devisModel = require('../domains/devis/models/devisModel');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const { db, inDays } = f;
const TODAY = todayIso();
f.seed();

const rowOf = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(Number(id));
const devisBody = (startIn) => f.stayBody({ startDate: inDays(startIn), endDate: inDays(startIn + 2) });
const setSettings = (generalDeposit, installments) => db.prepare('UPDATE app_settings SET directDepositEnabled = ?, quoteInstallmentsEnabled = ? WHERE id = 1').run(generalDeposit, installments);
test.beforeEach(() => {
  db.prepare("DELETE FROM reservation_nights WHERE reservationId IN (SELECT id FROM reservations WHERE kind != 'devis')").run();
  db.prepare("DELETE FROM reservations WHERE kind != 'devis'").run();
  db.prepare('UPDATE app_settings SET quoteValidityDays = 30 WHERE id = 1').run();
});

test('general acompte off: the devis carries no acompte and owes its paiement intégral on its validity date', () => {
  setSettings(0, 0);
  const created = devisModel.create(devisBody(120));
  assert.ok(created.data, JSON.stringify(created));
  const stored = rowOf(created.data.id);
  assert.equal(stored.depositAmount, 0);
  assert.equal(stored.depositDueDate, null);
  assert.ok(stored.balanceAmount > 0);
  assert.equal(stored.balanceDueDate, stored.validUntil, 'due when the dates are taken, not at J-30');
  const read = devisModel.findById(created.data.id);
  assert.equal(read.depositAmount, 0);
  assert.equal(read.balanceDueDate, stored.validUntil);
  assert.equal(read.paymentOffer.installments, null, 'the installment setting is off');
  assert.equal(read.paymentOffer.full.dueDate, stored.validUntil);
  assert.equal(read.paymentOffer.full.reference, `${read.devisNumber} INTEGRAL`);
});

test('a devis stored with an acompte reads as a single payment once the general switch is off, as the engine prices it', () => {
  setSettings(1, 0);
  db.prepare('UPDATE properties SET depositEnabled = 1 WHERE id = 1').run();
  const created = devisModel.create(devisBody(120));
  const id = created.data.id;
  assert.ok(rowOf(id).depositAmount > 0, 'general on: the logement\'s acompte');
  setSettings(0, 0);
  const read = devisModel.findById(id);
  assert.equal(read.depositAmount, 0);
  assert.equal(read.balanceAmount, rowOf(id).depositAmount + rowOf(id).balanceAmount, 'the acompte joins the single payment');
  assert.equal(read.balanceDueDate, read.validUntil);
  setSettings(1, 0);
});

test('installments on: three whole-euro parts, A / A+T/3 / A+2T/3, each with its reference; the last absorbs the rest', () => {
  setSettings(0, 1);
  const created = devisModel.create(devisBody(120));
  const read = devisModel.findById(created.data.id);
  const offer = read.paymentOffer;
  assert.ok(offer.installments, 'offered: 120 days out');
  const anchor = read.validUntil;
  const span = Math.round((Date.parse(`${read.startDate}T00:00:00Z`) - Date.parse(`${anchor}T00:00:00Z`)) / 86400000);
  assert.deepEqual(offer.installments.map((i) => i.dueDate), [anchor, addDaysToIsoDate(anchor, Math.round(span / 3)), addDaysToIsoDate(anchor, Math.round((2 * span) / 3))]);
  assert.deepEqual(offer.installments.map((i) => i.label), ['Acompte', 'Échéance 2', 'Échéance 3']);
  assert.deepEqual(offer.installments.map((i) => i.reference), [`${read.devisNumber} ACOMPTE`, `${read.devisNumber} ECH2`, `${read.devisNumber} ECH3`]);
  const sum = offer.installments.reduce((total, i) => total + i.amount, 0);
  assert.ok(Math.abs(sum - offer.full.amount) < 0.005, 'the three parts make the whole');
  assert.ok(offer.installments.slice(0, 2).every((i) => Number.isInteger(i.amount)), 'whole euros but the last');
  setSettings(0, 0);
});

test('a stay too close to the arrival offers the paiement intégral only', () => {
  setSettings(0, 1);
  const created = devisModel.create(devisBody(40));
  const read = devisModel.findById(created.data.id);
  assert.equal(read.paymentOffer.installments, null, 'T < 30 from the validity date');
  assert.ok(read.paymentOffer.full.amount > 0);
  setSettings(0, 0);
});

test('a converted devis offers nothing: it is a reservation now', () => {
  setSettings(0, 1);
  const created = devisModel.create(devisBody(120));
  const converted = devisModel.convertToReservation(created.data.id);
  assert.ok(converted.ok, JSON.stringify(converted));
  assert.equal(devisModel.findById(created.data.id).paymentOffer.installments, null);
  setSettings(0, 0);
});

test('the conversion of a single-payment devis due today keeps the read\'s schedule: one payment, due on the validity date but never before today', () => {
  setSettings(0, 0);
  const created = devisModel.create(devisBody(120));
  const id = created.data.id;
  const read = devisModel.findById(id);
  const converted = devisModel.convertToReservation(id);
  const stay = rowOf(converted.data.reservationId);
  assert.equal(stay.depositAmount, 0);
  assert.equal(stay.balanceAmount, read.balanceAmount);
  assert.equal(stay.balanceDueDate, read.balanceDueDate >= TODAY ? read.balanceDueDate : TODAY);
});

test('the snapshot of the offer is written when the PDF is printed for sending', () => {
  setSettings(0, 1);
  const created = devisModel.create(devisBody(120));
  const id = created.data.id;
  assert.equal(rowOf(id).quoteOfferSnapshot, null);
  const snapshot = devisModel.recordOfferSnapshot(id);
  const stored = JSON.parse(rowOf(id).quoteOfferSnapshot);
  assert.equal(stored.full.reference, `${devisModel.findById(id).devisNumber} INTEGRAL`);
  assert.equal(stored.installments.length, 3);
  assert.equal(stored.total, snapshot.total);
  assert.ok(stored.printedAt);
  setSettings(0, 0);
});
