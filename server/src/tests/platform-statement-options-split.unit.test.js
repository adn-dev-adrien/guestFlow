// specs/platforms/platform-host-statement-and-commission-vat.md rule 27 (loop r1 C2, 2026-11-28): a statement typed after the payout
// that moves the option lines re-captures the received solde's frozen split, so the options leave the rent account (70600010 / 706000).
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, inDays, createStay, rowOf, mark } = require('./ledgerFixture');
const statementController = require('../domains/finance/controllers/platformStatementController');

function call(handler, id, body) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  handler({ params: { id }, body, user: { role: 'admin' } }, res);
  return res;
}

function receivedStay() {
  const id = createStay({ platform: 'Booking', customPrice: 600, propertyId: 1 });
  const row = rowOf(id);
  const res = mark(id, { balancePaid: true, balancePaidDate: inDays(-60), expectedAmountCents: Math.round(row.balanceAmount * 100) });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  db.prepare('UPDATE reservations SET startDate = ?, endDate = ? WHERE id = ?').run(inDays(-40), inDays(-37), id);
  return id;
}

const splitOf = (id) => {
  const row = rowOf(id);
  return { accommodation: Number(row.accommodationSoldeContribTtc), options: db.prepare('SELECT COALESCE(SUM(soldeContribTtc), 0) AS s FROM reservation_custom_options WHERE reservationId = ?').get(id).s };
};

test('options typed after the payout move the solde\'s frozen split off the rent', () => {
  const id = receivedStay();
  const base = rowOf(id).balanceAmount;
  assert.notEqual(rowOf(id).accommodationSoldeContribTtc, null, 'the solde split was captured at the mark');
  const before = splitOf(id);
  assert.equal(before.accommodation, base);
  const res = call(statementController.update, id, { platformGrossAmount: base, platformOptionsAmount: 80, platformCommissionAmount: 0 });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const after = splitOf(id);
  assert.equal(after.options, 80);
  assert.equal(after.accommodation, base - 80);
});

test('the negative gap: lowering the options hands the money back to the rent', () => {
  const id = receivedStay();
  const base = rowOf(id).balanceAmount;
  assert.equal(call(statementController.update, id, { platformGrossAmount: base, platformOptionsAmount: 80, platformCommissionAmount: 0 }).statusCode, 200);
  const res = call(statementController.update, id, { platformGrossAmount: base, platformOptionsAmount: 30, platformCommissionAmount: 0 });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const after = splitOf(id);
  assert.equal(after.options, 30);
  assert.equal(after.accommodation, base - 30);
});
