// specs/payments/quote-full-or-installments.md rules 5-7 — the three-installment offer of a devis, pure: anchor, room rule, rounding, dates.
const test = require('node:test');
const assert = require('node:assert/strict');
const { offerInstallments, buildPaymentOffer, anchorOf } = require('../domains/pricing/utils/quoteInstallmentOffer');
const { MIN_MONTHS_TO_ARRIVAL } = require('../domains/payments/utils/installmentPlan');

const TODAY = '2026-12-13'; // date-literal-ok: pure date arithmetic, the clock is injected
const facts = (over = {}) => ({
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  enabled: true, direct: true, open: true, startDate: '2027-03-20', validUntil: '2026-12-20', today: TODAY, totalAmount: 1240, referenceNumber: '2026-12-004', ...over,
}); // date-literal-ok

test('rule 5 — the anchor is the validity date, never before today', () => {
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  assert.equal(anchorOf({ validUntil: '2026-12-20', today: TODAY }), '2026-12-20');
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  assert.equal(anchorOf({ validUntil: '2026-12-01', today: TODAY }), TODAY, 'an expired devis is anchored on today');
  assert.equal(anchorOf({ validUntil: null, today: TODAY }), TODAY);
});

test('rule 6 — dates A, A + round(T/3), A + round(2T/3); T = arrival − A', () => {
  const offer = offerInstallments(facts());
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  assert.equal(offer.anchor, '2026-12-20');
  assert.equal(offer.daysToArrival, 90);
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  assert.deepEqual(offer.installments.map((i) => i.dueDate), ['2026-12-20', '2027-01-19', '2027-02-18']);
});

test('rule 6 — T not divisible by 3 rounds each offset on its own', () => {
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  const offer = offerInstallments(facts({ startDate: '2027-03-21' })); // T = 91
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  assert.deepEqual(offer.installments.map((i) => i.dueDate), ['2026-12-20', '2027-01-19', '2027-02-19']);
});

test('rule 7 — three equal whole-euro parts, the last absorbing the rest (cents included)', () => {
  assert.deepEqual(offerInstallments(facts({ totalAmount: 1240 })).installments.map((i) => i.amount), [413, 413, 414]);
  assert.deepEqual(offerInstallments(facts({ totalAmount: 1000 })).installments.map((i) => i.amount), [333, 333, 334]);
  assert.deepEqual(offerInstallments(facts({ totalAmount: 1000.5 })).installments.map((i) => i.amount), [334, 334, 332.5]);
  const odd = offerInstallments(facts({ totalAmount: 1000.5 })).installments;
  assert.equal(Math.round(odd.reduce((sum, i) => sum + i.amount, 0) * 100), 100050, 'the parts make the total to the cent');
});

test('rule 8 — the first installment is the Acompte, then Échéance 2 and 3', () => {
  assert.deepEqual(offerInstallments(facts()).installments.map((i) => i.label), ['Acompte', 'Échéance 2', 'Échéance 3']);
});

test('rule 14 — each installment carries its reference', () => {
  assert.deepEqual(offerInstallments(facts()).installments.map((i) => i.reference), ['2026-12-004 ACOMPTE', '2026-12-004 ECH2', '2026-12-004 ECH3']);
  assert.equal(offerInstallments(facts({ referenceNumber: '' })).installments[0].reference, null);
});

test('rule 5 — the room rule: offered from 3 calendar months after the anchor, not below', () => {
  assert.equal(MIN_MONTHS_TO_ARRIVAL, 3);
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  assert.ok(offerInstallments(facts({ startDate: '2027-03-20' })), 'anchor 20/12 + 3 months = 20/03');
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  assert.equal(offerInstallments(facts({ startDate: '2027-03-19' })), null, 'one day less');
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  assert.equal(offerInstallments(facts({ validUntil: '2026-12-01', startDate: '2027-03-12' })), null, 'an expired devis counts from today (13/12): 13/03 is the first day');
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  assert.ok(offerInstallments(facts({ validUntil: '2026-12-01', startDate: '2027-03-13' })), 'an expired devis counts from today');
});

test('rule 5 — not offered with the setting off, on a platform channel or once converted', () => {
  assert.equal(offerInstallments(facts({ enabled: false })), null);
  assert.equal(offerInstallments(facts({ direct: false })), null);
  assert.equal(offerInstallments(facts({ open: false })), null);
});

test('rule 7 — a total too small to give each part a euro is not split', () => {
  assert.equal(offerInstallments(facts({ totalAmount: 2.5 })), null);
});

test('the whole offer: the paiement intégral is always there, the installments only when offered', () => {
  const full = buildPaymentOffer(facts());
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  assert.deepEqual(full.full, { amount: 1240, dueDate: '2026-12-20', reference: '2026-12-004 INTEGRAL' });
  assert.equal(full.installments.length, 3);
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  const alone = buildPaymentOffer(facts({ enabled: false, validUntil: '2026-12-01' }));
  assert.equal(alone.installments, null);
  assert.equal(alone.full.dueDate, TODAY, 'due today for an expired devis');
});
