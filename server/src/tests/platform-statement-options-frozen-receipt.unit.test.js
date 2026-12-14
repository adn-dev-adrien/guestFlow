// specs/platforms/platform-host-statement-and-commission-vat.md rule 27 and specs/pricing/pricing-components.md rule 99 (loop r1 C2, 2026-11-28,
// second pass): on a stay the sale-line readers serve, a statement typed after the payout that moves the option lines refreshes the frozen
// receipt row of the solde's day, and the refreshed row holds the options line even though it was sold today.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, inDays, createStay, rowOf, mark } = require('./ledgerFixture');
const statementController = require('../domains/finance/controllers/platformStatementController');
const { syncStay } = require('../domains/payments/utils/paymentAllocationsSync');

function call(handler, id, body) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  handler({ params: { id }, body, user: { role: 'admin' } }, res);
  return res;
}

test('readsSaleLines = 1: an options-only correction re-freezes the paid day over the options line', () => {
  const id = createStay({ platform: 'Booking', customPrice: 600, propertyId: 1 });
  db.prepare('UPDATE reservations SET readsSaleLines = 1 WHERE id = ?').run(id);
  const paidDay = inDays(-60);
  const row = rowOf(id);
  const res = mark(id, { balancePaid: true, balancePaidDate: paidDay, expectedAmountCents: Math.round(row.balanceAmount * 100) });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  db.prepare('UPDATE reservations SET startDate = ?, endDate = ? WHERE id = ?').run(inDays(-40), inDays(-37), id);
  syncStay(db, id);
  const frozen = () => db.prepare('SELECT linesJson FROM receipt_line_splits WHERE reservationId = ? AND paidDate = ?').get(id, paidDay);
  assert.ok(frozen(), 'the paid day is frozen at the mark');
  const base = rowOf(id).balanceAmount;
  const out = call(statementController.update, id, { platformGrossAmount: base, platformOptionsAmount: 80, platformCommissionAmount: 0 });
  assert.equal(out.statusCode, 200, JSON.stringify(out.body));
  syncStay(db, id);
  const lines = JSON.parse(frozen().linesJson);
  const options = lines.filter((line) => line.vatClass === 'options');
  const rent = lines.filter((line) => line.vatClass === 'accommodation');
  const total = lines.reduce((sum, line) => sum + line.totalCents, 0);
  assert.equal(Math.round(base * 100), total, JSON.stringify(lines));
  assert.equal(lines.length >= 2, true, `the refreshed row holds the stay line AND the options line: ${JSON.stringify(lines)}`);
  assert.equal(rent.reduce((sum, line) => sum + line.totalCents, 0), Math.round(base * 100) - 8000, JSON.stringify(lines));
  assert.equal(options.reduce((sum, line) => sum + line.totalCents, 0), 8000, JSON.stringify(lines));
});
