// specs/payments/editable-deposit-amount.md rules 10 and 11 (loop r1 prod-data-3) — an acompte typed above 0 on a
// property whose acompte is off is refused (it would be stored and ignored); a paid full link never ticks a 0 € acompte.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const { __test: { ledgerAmountRefusal } } = require('../controllers/reservationsController');
const database = require('../database');
const reservationsModelModule = require('../models/reservationsModel');
const { recordStayPayment } = require('../utils/stayPaymentRecorder');

database.prepare("INSERT INTO properties (id, name, depositEnabled) VALUES (901, 'Sans acompte', 0)").run();
database.prepare("INSERT INTO properties (id, name, depositEnabled) VALUES (902, 'Avec acompte', 1)").run();
const quote = { accommodationPreArrival: 500 };

test('rule 10 — an acompte typed above 0 is refused on a property without acompte, with the reason', () => {
  const refusal = ledgerAmountRefusal({ body: { depositAmountOverride: 250 }, stored: { depositPaid: 0, depositAmountOverride: null }, quote, engineInput: { propertyId: 901 } });
  assert.match(refusal, /pas d’acompte/);
});

test('rule 10 — 0, a cleared field, an unchanged stored value, and a property with an acompte are not refused', () => {
  const stored = { depositPaid: 0, depositAmountOverride: null };
  assert.equal(ledgerAmountRefusal({ body: { depositAmountOverride: 0 }, stored, quote, engineInput: { propertyId: 901 } }), null);
  assert.equal(ledgerAmountRefusal({ body: { depositAmountOverride: '' }, stored, quote, engineInput: { propertyId: 901 } }), null);
  assert.equal(ledgerAmountRefusal({ body: { depositAmountOverride: 250 }, stored: { ...stored, depositAmountOverride: 250 }, quote, engineInput: { propertyId: 901 } }), null, 'stored value, not re-judged');
  assert.equal(ledgerAmountRefusal({ body: { depositAmountOverride: 250 }, stored, quote, engineInput: { propertyId: 902 } }), null);
});

test('rule 11 — a paid full link on a stay with no acompte ticks the solde only; with an acompte it still ticks both', () => {
  const db = new Database(':memory:');
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8'));
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'G')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'A', 'B')").run();
  const add = (deposit) => Number(db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, finalPrice, totalPrice, depositAmount, balanceAmount, platform)
    VALUES ('reservation', 1, 1, '2027-11-10', '2027-11-12', 2, 200, 200, ?, ?, 'direct')`).run(deposit, 200 - deposit).lastInsertRowid); // date-literal-ok: stored input
  const deps = { db, reservationsModel: reservationsModelModule.create(db), emit: () => {} };
  const single = add(0);
  recordStayPayment(deps, { reservationId: single, bucket: 'full', keepPaymentOnCaptureFailure: true });
  assert.deepEqual(db.prepare('SELECT depositPaid, balancePaid FROM reservations WHERE id = ?').get(single), { depositPaid: 0, balancePaid: 1 });
  const split = add(60);
  recordStayPayment(deps, { reservationId: split, bucket: 'full', keepPaymentOnCaptureFailure: true });
  assert.deepEqual(db.prepare('SELECT depositPaid, balancePaid FROM reservations WHERE id = ?').get(split), { depositPaid: 1, balancePaid: 1 });
});
