// specs/payments/direct-installments.md rules 64, 68 (loop r1 C10) — beside a plan the caisse-interne ticks are refused like the ticks, and an
// acompte collected beside the plan (rule 60) is never taken back (untick, voucher undo) while the plan stands.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const { __test: { paymentMarkRefusal } } = require('../domains/reservations/controllers/reservationsController');
const registry = require('../plugins/sdk/registry');
const { createContext } = require('../plugins/sdk/createContext');
const prepaidReceipts = require('../domains/finance/utils/prepaidReceipts');
const { migratePaymentSettlementsSchema } = require('../migrations/paymentSettlementsMigration');
const { migrateInstallmentsSchema } = require('../migrations/installmentsMigration');
const { todayIso } = require('../shared/localDate');

const TODAY = todayIso();
const planned = (extra = {}) => ({ installmentsTarget: 600, depositAmount: 100, balanceAmount: 0, depositPaid: 0, depositPaidCash: 0, ...extra });
const code = (row, body) => (paymentMarkRefusal(row, body, TODAY) || { body: {} }).body.code;

test('rule 64 — the caisse-interne ticks of the acompte and the solde are refused beside a plan', () => {
  assert.equal(code(planned(), { depositPaidCash: true }), 'INSTALLMENTS_IN_PLACE');
  assert.equal(code(planned(), { balancePaidCash: true }), 'INSTALLMENTS_IN_PLACE');
});

test('rule 64 — without a plan nothing changes, and a cash acompte already collected sent back ticked is not a new tick', () => {
  assert.notEqual(code(planned({ installmentsTarget: 0 }), { depositPaidCash: true }), 'INSTALLMENTS_IN_PLACE');
  assert.notEqual(code(planned({ depositPaidCash: 1 }), { depositPaidCash: true }), 'INSTALLMENTS_IN_PLACE');
});

test('rule 64 — an acompte collected beside the plan cannot be unticked (books or caisse interne) while the plan stands', () => {
  const refusal = paymentMarkRefusal(planned({ depositPaid: 1 }), { depositPaid: false }, TODAY);
  assert.equal(refusal.status, 409);
  assert.equal(refusal.body.code, 'INSTALLMENTS_IN_PLACE');
  assert.match(refusal.body.error, /supprimer l’échéancier/);
  assert.equal(code(planned({ depositPaidCash: 1 }), { depositPaidCash: false }), 'INSTALLMENTS_IN_PLACE');
  assert.notEqual(code(planned({ installmentsTarget: 0, depositPaid: 1 }), { depositPaid: false }), 'INSTALLMENTS_IN_PLACE', 'no plan: the untick works as before');
  assert.notEqual(code(planned(), { depositPaid: false }), 'INSTALLMENTS_IN_PLACE', 'an acompte never collected has nothing to take back');
});

test('rule 64 — the voucher undo of an acompte is refused beside a plan', () => {
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  createContext('credit-plugin', {}).prepaid({
    source: 'storedCredit', label: 'Crédit boutique',
    apply: () => ({ ok: true, heldCents: 0, display: { label: 'x' } }), held: () => null, settle: () => null, release: () => {},
  });
  const db = new Database(':memory:');
  db.exec(fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8'));
  migratePaymentSettlementsSchema(db);
  migrateInstallmentsSchema(db);
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'G')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'A', 'B')").run();
  const stayId = Number(db.prepare(`INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, finalPrice, depositAmount, balanceAmount, depositPaid, depositPaidDate, installmentsTarget)
    VALUES ('reservation', 1, 1, '2027-05-10', '2027-05-14', 2, 800, 50, 0, 1, ?, 750)`).run(TODAY).lastInsertRowid); // date-literal-ok: the dates are stored inputs, nothing compares them with today
  require('../domains/payments/models/paymentSettlementsModel').buildModel(db).insert({
    reservationId: stayId, targetKind: 'bucket', targetKey: 'deposit', paidDate: TODAY, dueCents: 5000,
    parts: [{ kind: 'deposit', key: 'deposit', amountCents: 5000 }],
    lines: [{ method: 'prepaid', amountCents: 5000, internal: false, source: 'storedCredit', ref: '5', label: 'Crédit boutique' }],
  });
  const refused = prepaidReceipts.undoOnStay({ database: db, stayId, source: 'storedCredit', ref: 5 });
  assert.deepEqual([refused.ok, refused.status], [false, 409]);
  assert.match(refused.error, /échéancier/i);
  db.prepare('UPDATE reservations SET installmentsTarget = 0 WHERE id = ?').run(stayId);
  assert.equal(prepaidReceipts.undoOnStay({ database: db, stayId, source: 'storedCredit', ref: 5 }).ok, true, 'no plan: the undo works as before');
});

// The fiche's « Sans acompte » save takes a collected acompte back like an untick: refused beside a plan too (rule 64, second pass).
test('rule 68 — the fiche save with « Sans acompte » is refused beside a plan when it would take a collected acompte back', () => {
  const { db: fixtureDb, stay, row } = require('./saleRound1Fixtures');
  const ctrl = require('../domains/reservations/controllers/reservationsController');
  const { storedBody } = require('../domains/reservations/utils/stayOrderLines');
  const { buildModel } = require('../domains/payments/models/installmentsModel');
  const id = stay(40);
  fixtureDb.prepare('UPDATE reservations SET depositAmount = 100, depositPaid = 1, depositPaidDate = ? WHERE id = ?').run(TODAY, id);
  const free = (withPlan) => {
    if (withPlan) {
      const model = buildModel(fixtureDb);
      model.replacePlan(id, [1, 2].map((n) => ({ number: n, dueDate: TODAY, amountCents: 30000 })), 60000);
    }
    return ctrl.performUpdate(id, { ...storedBody(id), depositDisabled: true }, { now: new Date() });
  };
  const refused = free(true);
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.code, 'INSTALLMENTS_IN_PLACE');
  assert.equal(row(id).depositPaid, 1, 'the acompte stays collected');
  assert.equal(Number(row(id).depositDisabled || 0), 0);
  buildModel(fixtureDb).deletePlan(id);
  assert.equal(free(false).status, 200, 'no plan: the save works as before');
  assert.equal(row(id).depositPaid, 0);
});
