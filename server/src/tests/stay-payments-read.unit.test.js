// specs/accounting/stay-invoices.md rules 2-3, 6 — `paidPaymentsOf`: one entry per payment received, with its method, its frozen split and its kind.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

require('../db/bootstrap').wirePorts(); // the cross-domain ports
const { paidPaymentsOf } = require('../domains/payments/utils/stayPaymentsRead');
const { recordInstallmentPayment } = require('../domains/payments/utils/installmentPayment');
const { buildModel: buildInstallmentsModel } = require('../domains/payments/models/installmentsModel');
const { refreshReadViews } = require('../db/readViews');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');

function baseDb() {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Gîte Test')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Test')").run();
  return db;
}

const sum = (split) => split.taxCents + split.accommodationCents + split.optionsCents + split.resourcesCents;

function seedStay(db, { deposit = 0, balance = 0, depositPaidDate = null, balancePaidDate = null, tax = 0 } = {}) {
  db.prepare(`INSERT INTO reservations (id, kind, propertyId, clientId, startDate, endDate, platform, finalPrice, totalPrice, touristTaxTotal,
      depositAmount, depositPaid, depositPaidDate, balanceAmount, balancePaid, balancePaidDate, touristTaxAcompteContribTtc, touristTaxSoldeContribTtc)
    VALUES (10, 'reservation', 1, 1, '2027-02-01', '2027-02-04', 'direct', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(deposit + balance, deposit + balance, tax, deposit, depositPaidDate ? 1 : 0, depositPaidDate, balance, balancePaidDate ? 1 : 0, balancePaidDate, tax / 2, tax / 2);
}

test('an installment plan: each installment paid is a payment, the last one settles the stay (« final »)', () => {
  const db = baseDb();
  seedStay(db, { tax: 0 });
  db.prepare("UPDATE reservations SET finalPrice = 1809, totalPrice = 1809 WHERE id = 10").run();
  const model = buildInstallmentsModel(db);
  const plan = model.replacePlan(10, [
    { number: 1, dueDate: '2026-11-01', amountCents: 60300 },
    { number: 2, dueDate: '2026-12-01', amountCents: 60300 },
    { number: 3, dueDate: '2027-01-01', amountCents: 60300 },
  ], 180900);
  recordInstallmentPayment({ db }, { installmentId: plan[0].id, paidDate: '2026-11-15', method: 'transfer' });
  recordInstallmentPayment({ db }, { installmentId: plan[1].id, paidDate: '2026-12-01', method: 'transfer' });

  let paid = paidPaymentsOf(10, db);
  assert.deepEqual(paid.map((p) => [p.ledgerKey, p.kind, p.amountCents, p.method]), [
    ['installment-1', 'deposit', 60300, 'transfer'], ['installment-2', 'deposit', 60300, 'transfer'],
  ]);

  recordInstallmentPayment({ db }, { installmentId: plan[2].id, paidDate: '2026-12-14', method: 'transfer' });
  paid = paidPaymentsOf(10, db);
  assert.equal(paid.length, 3);
  assert.deepEqual(paid.map((p) => p.kind), ['deposit', 'deposit', 'final']);
  assert.deepEqual(paid.map((p) => p.number), [1, 2, 3]);
  paid.forEach((p) => assert.equal(sum(p.split), p.amountCents));
});

test('an acompte alone is a « deposit »; the acompte and the solde recorded together (one full link), with no plan, are ONE « full » payment', () => {
  const db = baseDb();
  seedStay(db, { deposit: 274, balance: 640, depositPaidDate: '2026-12-02', tax: 10 });
  let paid = paidPaymentsOf(10, db);
  assert.equal(paid.length, 1);
  assert.deepEqual([paid[0].ledgerKey, paid[0].kind, paid[0].amountCents], ['deposit', 'deposit', 27400]);
  assert.equal(paid[0].split.taxCents, 500);
  assert.equal(sum(paid[0].split), 27400);

  db.prepare("UPDATE reservations SET balancePaid = 1, balancePaidDate = '2026-12-02' WHERE id = 10").run();
  assert.equal(paidPaymentsOf(10, db).length, 2, 'paid the same day but recorded apart: two payments');
  db.prepare("INSERT INTO payment_links (reservationId, type, providerLinkId, amountCents, status, paidAt) VALUES (10, 'full', 'LF', 91400, 'paid', '2026-12-02T10:00:00Z')").run();
  paid = paidPaymentsOf(10, db);
  assert.equal(paid.length, 1);
  assert.equal(paidPaymentsOf(10, db, { keepApart: ['deposit'] }).length, 2, 'an acompte that already has its invoice is never merged');
  assert.deepEqual([paid[0].ledgerKeys, paid[0].kind, paid[0].amountCents], [['deposit', 'balance'], 'full', 91400]);
  assert.equal(sum(paid[0].split), 91400);
});

test('the solde paid another day settles the stay after the acompte (« final »)', () => {
  const db = baseDb();
  seedStay(db, { deposit: 274, balance: 640, depositPaidDate: '2026-12-02', balancePaidDate: '2027-01-10' });
  assert.deepEqual(paidPaymentsOf(10, db).map((p) => [p.ledgerKey, p.kind]), [['deposit', 'deposit'], ['balance', 'final']]);
});

test('the method: a paid payment link, the largest tender of a mixed settlement, cash; a tender kept out of the books bills nothing', () => {
  const db = baseDb();
  seedStay(db, { deposit: 274, balance: 640, depositPaidDate: '2026-12-02', balancePaidDate: '2027-01-10' });
  assert.equal(paidPaymentsOf(10, db)[0].method, 'transfer');

  db.prepare("INSERT INTO payment_links (reservationId, type, providerLinkId, amountCents, status, paidAt) VALUES (10, 'deposit', 'L1', 27400, 'paid', '2026-12-02T10:00:00Z')").run();
  const withLink = paidPaymentsOf(10, db)[0];
  assert.equal(withLink.method, 'link');
  assert.ok(withLink.paymentLinkId);

  const settlement = db.prepare("INSERT INTO payment_settlements (reservationId, targetKind, targetKey, paidDate, dueCents, parts) VALUES (10, 'bucket', 'balance', '2027-01-10', 64000, '[]')").run().lastInsertRowid;
  db.prepare("INSERT INTO payment_tenders (settlementId, position, method, amountCents) VALUES (?, 0, 'cash', 14000)").run(settlement);
  db.prepare("INSERT INTO payment_tenders (settlementId, position, method, amountCents) VALUES (?, 1, 'card', 50000)").run(settlement);
  assert.equal(paidPaymentsOf(10, db)[1].method, 'card');

  db.prepare("DELETE FROM payment_tenders WHERE settlementId = ?").run(settlement);
  db.prepare("INSERT INTO payment_tenders (settlementId, position, method, amountCents, internal) VALUES (?, 0, 'cash', 64000, 1)").run(settlement);
  assert.deepEqual(paidPaymentsOf(10, db).map((p) => p.ledgerKey), ['deposit']);
});
