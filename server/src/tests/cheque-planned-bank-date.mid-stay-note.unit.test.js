// specs/payments/cheque-planned-bank-date.md rule 1 — a mid-stay note paid by one cheque is served as such and is not edited in place.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, NO_ACOMPTE, fiche } = require('./moneyLedgerFixture');
const settlements = require('../domains/payments/models/paymentSettlementsModel');
const { updatePayment } = require('../domains/reservations/controllers/reservationsPaymentController');
const { getById } = require('../domains/reservations/controllers/reservationsReadController');
const { fakeRes } = require('./fakeRes');

const ADMIN = { id: 1, role: 'admin' };

test('the note says « Chèque » and refuses an in-place edit with its own words', () => {
  const { id } = fiche(NO_ACOMPTE, 'direct');
  db.prepare('UPDATE reservations SET midStaySettledNotes = ? WHERE id = ?')
    .run(JSON.stringify([{ id: 'n1', paidDate: '2026-07-11', paidCash: 0, total: 24, lines: [] }]), id); // date-literal-ok: a stored day nothing compares with today
  settlements.insert({
    reservationId: id, targetKind: 'midStayNote', targetKey: 'n1', paidDate: '2026-07-11', dueCents: 2400, // date-literal-ok: same stored day
    parts: [{ kind: 'note', key: 'n1', amountCents: 2400 }],
    lines: [{ method: 'cheque', amountCents: 2400, internal: false, plannedBankDate: '2026-07-20' }], // date-literal-ok: stored planned day
  });
  const read = fakeRes();
  getById({ params: { id: String(id) }, query: {}, user: ADMIN }, read);
  assert.deepEqual(read.body.midStayNoteCheques, { n1: true });
  const patched = fakeRes();
  updatePayment({ params: { id: String(id) }, body: { adjustMidStayNote: { id: 'n1', cash: false } }, user: ADMIN }, patched);
  assert.equal(patched.statusCode, 409);
  assert.equal(patched.body.error, 'Cette note est payée par chèque : modifiez son encaissement plutôt.');
});
