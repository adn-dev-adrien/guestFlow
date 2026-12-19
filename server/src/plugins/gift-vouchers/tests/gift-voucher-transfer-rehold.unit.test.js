// specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rules 3 and 5 — a transfer at the price the guest was quoted (the voucher as held at the quote) is accepted
// when the voucher was given back and covers less now: it pays what it still can, the rest is due on the fiche; a refused transfer holds nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['gift-vouchers'])) return;

const fx = require('./redemptionFixture');
const { confirmDevisPayment, judge } = require('../../../domains/devis/utils/devisPaymentConfirmation');

const {
  db, api, clock, goLive, issueVoucher, seedQuote, hold,
} = fx;

const wiring = { emit: () => {}, notifyOperator: null, sendConfirmation: null };
const movementsOf = (voucherId) => api.movements.list(voucherId).map((m) => [m.kind, m.amountCents]);
const transfer = (devisId, amountCents, extra = {}) => confirmDevisPayment(db, {
  devisId, choice: 'full', amountCents, paidDate: '2026-11-20', method: 'transfer', source: 'transfer', announce: false, emitCreated: false, ...extra, // date-literal-ok: the suite runs on its own clock, never the real today
}, wiring);

/** A quote of 268 € holding 100 € of a voucher, the hold lapsed, then 40 € of the voucher held by another quote: 60 € left. */
function lapsedQuoteWithLessLeft() {
  const { voucherId, code } = issueVoucher(10000);
  const quote = seedQuote({ deposit: 80.4, balance: 187.6 });
  hold(quote.id, code, 10000);
  clock.at = new Date('2026-11-19T10:00:00Z'); // date-literal-ok: the suite runs on its own clock, never the real today
  api.releaseLapsedHolds();
  hold(seedQuote().id, code, 4000);
  return { voucherId, quote };
}

test.beforeEach(() => {
  goLive();
  clock.at = new Date('2026-11-15T10:00:00Z'); // date-literal-ok: the suite runs on its own clock, never the real today
});

test('item 5 — the guest sends the price less the voucher as quoted (168 €): accepted, the voucher pays its 60 €, 40 € stay due', () => {
  const { voucherId, quote } = lapsedQuoteWithLessLeft();
  const done = transfer(quote.id, 16800, { markPaid: false });
  assert.equal(done.ok, true, done.reason);
  assert.deepEqual(movementsOf(voucherId).filter(([kind]) => kind === 'redeem'), [['redeem', -6000]]);
  assert.equal(done.ledgerPairs.reduce((sum, p) => sum + p.amountCents, 0), 16800, 'the bank receipt is what was received');
  const stay = db.prepare('SELECT * FROM reservations WHERE id = ?').get(done.reservationId);
  assert.deepEqual([stay.depositPaid, stay.balancePaid, stay.complementPaid], [1, 1, 0]);
  assert.equal(Math.round(Number(stay.complementAmount) * 100), 4000, '40 € remain due on the fiche');
  assert.equal(Math.round((Number(stay.depositAmount) + Number(stay.balanceAmount)) * 100), 6000 + 16800, 'the bank and the voucher cover the rest');
});

test('item 5 — a refused transfer holds nothing again', () => {
  const { voucherId, quote } = lapsedQuoteWithLessLeft();
  const before = movementsOf(voucherId);
  const refused = transfer(quote.id, 12345);
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, 'amount');
  assert.deepEqual(movementsOf(voucherId), before);
  assert.equal(judge(db, quote.id, { amountCents: 16800 }).ok, true, 'judging alone holds nothing either');
  assert.deepEqual(movementsOf(voucherId), before);
});
