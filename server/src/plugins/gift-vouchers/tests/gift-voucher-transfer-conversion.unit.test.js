// specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rule 5 — a quote that holds a voucher and is converted by a bank transfer (or confirmed by hand)
// settles the voucher exactly as a paid link does: the hold becomes a `redeem` and the stay's buckets carry the voucher line.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['gift-vouchers'])) return;

const fx = require('./redemptionFixture');
const settlementsModel = require('../../../domains/payments/models/paymentSettlementsModel');
const { confirmDevisPayment } = require('../../../domains/devis/utils/devisPaymentConfirmation');

const {
  db, api, clock, goLive, issueVoucher, seedQuote, hold,
} = fx;

const movementsOf = (voucherId) => api.movements.list(voucherId).map((m) => [m.kind, m.amountCents]);
const wiring = { emit: () => {}, notifyOperator: null, sendConfirmation: null };

test.beforeEach(() => {
  goLive();
  clock.at = new Date('2026-11-15T10:00:00Z'); // date-literal-ok: the suite runs on its own clock, never the real today
});

test('rule 5 — a quote with a held voucher converted by transfer redeems the voucher', () => {
  const { voucherId, code } = issueVoucher(10000);
  const quote = seedQuote({ deposit: 80.4, balance: 187.6 });
  hold(quote.id, code, 10000);
  const done = confirmDevisPayment(db, {
    devisId: quote.id, choice: 'full', paidDate: '2026-11-15', method: 'transfer', source: 'transfer', announce: false, emitCreated: false, // date-literal-ok: the suite runs on its own clock, never the real today
  }, wiring);
  assert.equal(done.ok, true, done.reason);
  assert.deepEqual(movementsOf(voucherId), [['issue', 10000], ['hold', -10000], ['release', 10000], ['redeem', -10000]]);
  const lines = settlementsModel.listFor(done.reservationId).flatMap((s) => s.tenders.map((t) => [s.targetKey, t.method, t.amountCents]));
  assert.ok(lines.some(([, method, cents]) => method === 'prepaid' && cents > 0), 'a prepaid line carries the voucher');
});

test('rule 5 — the guest pays the price less the voucher by transfer: the voucher pays the acompte first, the transfer the rest, and nothing is left to collect', () => {
  const { voucherId, code } = issueVoucher(10000);
  const quote = seedQuote({ deposit: 80.4, balance: 187.6 });
  hold(quote.id, code, 10000);
  const done = confirmDevisPayment(db, {
    devisId: quote.id, choice: 'full', amountCents: 16800, paidDate: '2026-11-15', method: 'transfer', source: 'transfer', markPaid: false, announce: false, emitCreated: false, // date-literal-ok: the suite runs on its own clock, never the real today
  }, wiring);
  assert.equal(done.ok, true, done.reason);
  assert.deepEqual(done.ledgerPairs.map((p) => [p.ledgerKey, p.amountCents]), [['balance', 16800]], 'the bank receipt is what the voucher did not pay');
  assert.deepEqual(movementsOf(voucherId).slice(-1), [['redeem', -10000]]);
  const lines = settlementsModel.listFor(done.reservationId).flatMap((s) => s.tenders.map((t) => [s.targetKey, t.method, t.amountCents]));
  assert.deepEqual(lines, [['deposit', 'prepaid', 8040], ['balance', 'prepaid', 1960], ['balance', 'transfer', 16800]]);
  const stay = db.prepare('SELECT depositPaid, balancePaid, splitShortfallDue FROM reservations WHERE id = ?').get(done.reservationId);
  assert.deepEqual([stay.depositPaid, stay.balancePaid, Number(stay.splitShortfallDue || 0)], [1, 1, 0]);
});

test('rule 5 — a guest who ignores the voucher and pays the whole price uses none of it: the hold goes back, nothing is redeemed', () => {
  const { voucherId, code } = issueVoucher(10000);
  const quote = seedQuote({ deposit: 80.4, balance: 187.6 });
  hold(quote.id, code, 10000);
  const done = confirmDevisPayment(db, {
    devisId: quote.id, choice: 'full', amountCents: 26800, paidDate: '2026-11-15', method: 'transfer', source: 'transfer', announce: false, emitCreated: false, // date-literal-ok: the suite runs on its own clock, never the real today
  }, wiring);
  assert.equal(done.ok, true, done.reason);
  assert.deepEqual(movementsOf(voucherId), [['issue', 10000], ['hold', -10000], ['release', 10000]]);
  assert.equal(api.vouchers.find(voucherId).balanceCents, 10000);
});
