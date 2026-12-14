// specs/platforms/platform-statement-after-payout.md rule 14 (loop r1 prod-data-1, 2026-11-28; amends 7bis): a stay whose stored brut no longer
// reproduces its stored price (the tourist tax still inside a pre-4.6.0 brut) is refused when the statement is submitted unchanged —
// never re-priced into the paid solde. A brut typed different from the stored one still corrects it.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, inDays, createStay, rowOf, mark } = require('./ledgerFixture');
const statementController = require('../domains/finance/controllers/platformStatementController');

function patch(id, body) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  statementController.update({ params: { id }, body, user: { role: 'admin' } }, res);
  return res;
}

function driftedStay() {
  const id = createStay({ platform: 'Booking', customPrice: 600, propertyId: 1 });
  const row = rowOf(id);
  assert.equal(mark(id, { balancePaid: true, balancePaidDate: inDays(-60), expectedAmountCents: Math.round(row.balanceAmount * 100) }).statusCode, 200);
  db.prepare('UPDATE reservations SET startDate = ?, endDate = ?, platformGrossAmount = ? WHERE id = ?').run(inDays(-40), inDays(-37), row.balanceAmount - 24, id);
  return id;
}

test('the statement submitted unchanged on a drifted stay is a 409, nothing written', () => {
  const id = driftedStay();
  const before = rowOf(id);
  const res = patch(id, { platformGrossAmount: before.platformGrossAmount, platformCommissionAmount: 10 });
  assert.equal(res.statusCode, 409, JSON.stringify(res.body));
  assert.equal(res.body.code, 'STATEMENT_WOULD_REPRICE');
  const after = rowOf(id);
  assert.deepEqual([after.balanceAmount, after.finalPrice, after.platformCommissionAmount], [before.balanceAmount, before.finalPrice, before.platformCommissionAmount]);
});

test('a brut typed different from the stored one corrects the stay', () => {
  const id = driftedStay();
  const before = rowOf(id);
  const res = patch(id, { platformGrossAmount: before.balanceAmount, platformCommissionAmount: 10 });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
});
