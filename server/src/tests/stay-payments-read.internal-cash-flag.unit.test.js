// specs/accounting/stay-invoices.md rules 2, 19 — a payment whose row flag says « caisse interne » and that has no tender of its own is kept out of the books: no payment, so no invoice.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

require('../db/bootstrap').wirePorts();
const { paidPaymentsOf } = require('../domains/payments/utils/stayPaymentsRead');
const { refreshReadViews } = require('../db/readViews');

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');

function db0(update, params = []) {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Gîte Test')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Test')").run();
  db.prepare(`INSERT INTO reservations (id, kind, propertyId, clientId, startDate, endDate, platform, finalPrice, totalPrice) VALUES (10, 'reservation', 1, 1, '2030-03-10', '2030-03-13', 'direct', 100, 100)`).run();
  db.prepare(`UPDATE reservations SET ${update} WHERE id = 10`).run(...params);
  return db;
}

const ROWS = {
  acompte: "depositAmount = 50, depositPaidCash = 1, depositPaidDate = '2030-02-01'",
  solde: "balanceAmount = 50, balancePaidCash = 1, balancePaidDate = '2030-02-02'",
  complement: "complementAmount = 12, complementPaid = 1, complementPaidCash = 1, complementPaidDate = '2030-02-03'",
  endOfStay: "endOfStayComplementAmount = 12, endOfStayComplementPaid = 1, endOfStayComplementPaidCash = 1, endOfStayComplementPaidDate = '2030-03-13'",
};

for (const [name, update] of Object.entries(ROWS)) {
  test(`${name} marked « caisse interne » with no tender: no payment`, () => {
    assert.deepEqual(paidPaymentsOf(10, db0(update)), []);
  });
}

test('a mid-stay note marked « caisse interne »: no payment; the same note on the books is one', () => {
  const note = (paidCash) => JSON.stringify([{ id: 1, total: 8, paidDate: '2030-03-11', paidCash }]);
  assert.deepEqual(paidPaymentsOf(10, db0('midStaySettledNotes = ?', [note(true)])), []);
  assert.equal(paidPaymentsOf(10, db0('midStaySettledNotes = ?', [note(false)])).length, 1);
});

test('a solde marked paid and « caisse interne » with a money tender of its own stays a payment', () => {
  const db = db0("balanceAmount = 50, balancePaid = 1, balancePaidCash = 1, balancePaidDate = '2030-02-02'");
  const s = db.prepare("INSERT INTO payment_settlements (reservationId, targetKind, targetKey, paidDate, dueCents, parts) VALUES (10, 'bucket', 'balance', '2030-02-02', 5000, '[]')").run().lastInsertRowid;
  db.prepare("INSERT INTO payment_tenders (settlementId, position, method, amountCents) VALUES (?, 0, 'card', 5000)").run(s);
  assert.deepEqual(paidPaymentsOf(10, db).map((p) => [p.ledgerKey, p.amountCents]), [['balance', 5000]]);
});
