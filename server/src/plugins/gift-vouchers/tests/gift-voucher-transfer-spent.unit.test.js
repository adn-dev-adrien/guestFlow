// specs/gift-vouchers/unpaid-quote-releases-voucher-and-code.md rules 3 and 5 — a voucher given back that is exhausted or expired when the transfer arrives
// pays 0: the transfer at the price as quoted is accepted, the stay is created and the whole voucher part stays due on the fiche.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['gift-vouchers'])) return;

const fx = require('./redemptionFixture');
const { confirmDevisPayment } = require('../../../domains/devis/utils/devisPaymentConfirmation');

const {
  db, api, clock, goLive, issueVoucher, seedQuote, hold,
} = fx;

const wiring = { emit: () => {}, notifyOperator: null, sendConfirmation: null };
const movementsOf = (voucherId) => api.movements.list(voucherId).map((m) => [m.kind, m.amountCents]);
const transfer = (devisId, amountCents) => confirmDevisPayment(db, {
  devisId, choice: 'full', amountCents, paidDate: '2026-11-20', method: 'transfer', source: 'transfer', announce: false, emitCreated: false, markPaid: false, // date-literal-ok: the suite runs on its own clock, never the real today
}, wiring);

/** A quote of 268 € that held 100 € of a voucher, the hold lapsed. */
function lapsedQuote() {
  const { voucherId, code } = issueVoucher(10000);
  const quote = seedQuote({ deposit: 80.4, balance: 187.6 });
  hold(quote.id, code, 10000);
  clock.at = new Date('2026-11-19T10:00:00Z'); // date-literal-ok: the suite runs on its own clock, never the real today
  api.releaseLapsedHolds();
  return { voucherId, code, quote };
}

function assertStayWithVoucherPartDue(done, voucherId) {
  assert.equal(done.ok, true, done.reason);
  assert.deepEqual(movementsOf(voucherId).filter(([kind]) => kind === 'redeem'), [], 'the voucher pays nothing');
  assert.equal(done.ledgerPairs.reduce((sum, p) => sum + p.amountCents, 0), 16800);
  const stay = db.prepare('SELECT * FROM reservations WHERE id = ?').get(done.reservationId);
  assert.equal(Math.round(Number(stay.finalPrice) * 100), 26800);
  assert.equal(stay.complementPaid, 0);
  const dueCents = Math.round((Number(stay.depositAmount) + Number(stay.balanceAmount) + Number(stay.complementAmount)) * 100);
  assert.equal(dueCents - 16800, 10000, 'the bank receipt covers 168 €: the whole voucher part stays due on the fiche');
}

test.beforeEach(() => {
  goLive();
  clock.at = new Date('2026-11-15T10:00:00Z'); // date-literal-ok: the suite runs on its own clock, never the real today
});

test('item 3 — the voucher was spent elsewhere meanwhile: the transfer at the quoted price (168 €) is accepted, the voucher pays 0', () => {
  const { voucherId, code, quote } = lapsedQuote();
  hold(seedQuote().id, code, 10000);
  assertStayWithVoucherPartDue(transfer(quote.id, 16800), voucherId);
});

test('item 3 — the voucher expired meanwhile: the transfer at the quoted price (168 €) is accepted, the voucher pays 0', () => {
  const { voucherId, quote } = lapsedQuote();
  clock.at = new Date('2030-01-01T10:00:00Z'); // date-literal-ok: the suite runs on its own clock, never the real today
  assertStayWithVoucherPartDue(transfer(quote.id, 16800), voucherId);
});
