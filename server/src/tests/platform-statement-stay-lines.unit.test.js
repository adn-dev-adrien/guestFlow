// specs/platforms/platform-statement-after-payout.md rule 15 (loop r1 prod-data-5, 2026-11-28): the statement written after the payout
// moves the final price, so the « Hébergement » sale line follows it (it is the final price less the extras).
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, inDays, createStay, rowOf, mark } = require('./ledgerFixture');
const statementController = require('../domains/finance/controllers/platformStatementController');

test('the accommodation stay line follows the final price the statement moved', () => {
  const id = createStay({ platform: 'Booking', customPrice: 300, propertyId: 1 });
  const row = rowOf(id);
  assert.equal(mark(id, { balancePaid: true, balancePaidDate: inDays(-60), expectedAmountCents: Math.round(row.balanceAmount * 100) }).statusCode, 200);
  db.prepare('UPDATE reservations SET startDate = ?, endDate = ? WHERE id = ?').run(inDays(-40), inDays(-37), id);
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  statementController.update({ params: { id }, body: { platformGrossAmount: row.balanceAmount + 75, platformCommissionAmount: 75 }, user: { role: 'admin' } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const after = rowOf(id);
  assert.ok(after.finalPrice > row.finalPrice, 'the price moved');
  const line = db.prepare("SELECT totalCents FROM reservation_stay_lines WHERE reservationId = ? AND kind = 'accommodation'").get(id);
  assert.equal(line.totalCents, Math.round(after.finalPrice * 100));
});
