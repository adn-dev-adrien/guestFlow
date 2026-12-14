// specs/platforms/platform-statement-after-payout.md rule 16 (loop r2 R2-6, R2-9, 2026-11-28): « Options (relevé) » after the payout needs a brut;
// the drifted-stay refusal tells the way out.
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

function receivedStay() {
  const id = createStay({ platform: 'Booking', customPrice: 200, propertyId: 1 });
  const row = rowOf(id);
  assert.equal(mark(id, { balancePaid: true, balancePaidDate: inDays(-60), expectedAmountCents: Math.round(row.balanceAmount * 100) }).statusCode, 200);
  db.prepare('UPDATE reservations SET startDate = ?, endDate = ? WHERE id = ?').run(inDays(-40), inDays(-37), id);
  return id;
}

test('R2-6: options typed on a stay with no brut are refused 409, nothing written', () => {
  const id = receivedStay();
  const before = rowOf(id);
  assert.ok(before.platformGrossAmount === null || before.platformGrossAmount === '' || before.platformGrossAmount === undefined);
  const res = patch(id, { platformOptionsAmount: 10 });
  assert.equal(res.statusCode, 409, JSON.stringify(res.body));
  assert.equal(res.body.code, 'STATEMENT_WOULD_REPRICE');
  assert.match(res.body.error, /montant hôte/u);
  const after = rowOf(id);
  assert.deepEqual([after.finalPrice, after.balanceAmount], [before.finalPrice, before.balanceAmount]);
});

test('R2-6: with a brut typed alongside, the options are taken and the price holds', () => {
  const id = receivedStay();
  const before = rowOf(id);
  const res = patch(id, { platformGrossAmount: before.finalPrice, platformOptionsAmount: 10 });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(rowOf(id).finalPrice, before.finalPrice);
});

test('R2-9: the drifted-stay refusal offers both ways out', () => {
  const id = receivedStay();
  const row = rowOf(id);
  db.prepare('UPDATE reservations SET platformGrossAmount = ? WHERE id = ?').run(row.balanceAmount - 24, id);
  const res = patch(id, { platformGrossAmount: row.balanceAmount - 24, platformCommissionAmount: 10 });
  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /montant hôte différent/u);
  assert.match(res.body.error, /déverrouiller la fiche/u);
});
