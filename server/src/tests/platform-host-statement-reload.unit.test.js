// specs/platforms/platform-host-statement-and-commission-vat.md rule 26 (loop r1 C3, 2026-11-28): the server recognises its own
// « Options <plateforme> » line by its label once stored, since the stored row keeps no customKey. A corrected statement lowers or
// raises that one line; it never duplicates it nor turns it into an offered line.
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
  const id = createStay({ platform: 'Booking', customPrice: 300, propertyId: 1 });
  const row = rowOf(id);
  const res = mark(id, { balancePaid: true, balancePaidDate: inDays(-60), expectedAmountCents: Math.round(row.balanceAmount * 100) });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  db.prepare('UPDATE reservations SET startDate = ?, endDate = ? WHERE id = ?').run(inDays(-40), inDays(-37), id);
  return id;
}

const linesOf = (id) => db.prepare('SELECT description, amount, offered FROM reservation_custom_options WHERE reservationId = ? ORDER BY id').all(id);

test('a corrected statement raises, lowers then removes the one « Options Booking » line, never a twin nor an offered copy', () => {
  const id = receivedStay();
  const base = rowOf(id).balanceAmount;
  const send = (options) => {
    const res = call(statementController.update, id, { platformGrossAmount: base + options, platformOptionsAmount: options, platformCommissionAmount: 0 });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  };
  send(50);
  assert.deepEqual(linesOf(id).map((l) => [l.description, l.amount, Number(l.offered || 0)]), [['Options Booking', 50, 0]]);
  send(80);
  assert.deepEqual(linesOf(id).map((l) => [l.description, l.amount, Number(l.offered || 0)]), [['Options Booking', 80, 0]]);
  send(30);
  assert.deepEqual(linesOf(id).map((l) => [l.description, l.amount, Number(l.offered || 0)]), [['Options Booking', 30, 0]]);
  send(0);
  assert.deepEqual(linesOf(id), []);
});

