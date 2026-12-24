// specs/payments/cheque-planned-bank-date.md §4.3 — a refused planned date of a booking's payment names its field.
const test = require('node:test');
const assert = require('node:assert/strict');
const { f } = require('./chequeVisitFixture');

test('§4.3 — a cheque without its planned date is refused on `plannedBankDate`, nothing paid', () => {
  const id = f.book();
  const refused = f.bookings.recordPayment(id, { tenders: [{ method: 'cheque', amountCents: Math.round(Number(f.row(id).totalPrice) * 100) }] });
  assert.equal(refused.field, 'plannedBankDate', JSON.stringify(refused));
  assert.equal(f.row(id).paid, 0);
});
