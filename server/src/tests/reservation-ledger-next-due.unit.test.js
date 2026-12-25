// specs/reservations/reservation-fiche-declutter.md rules 10, 11, 23 — « Encaisser », the row to collect first, and the rows flagged hidden.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildLedger } = require('../domains/reservations/utils/reservationLedger');

const TODAY = '2026-10-19'; // date-literal-ok: buildLedger receives its own `today`
function directRow(over = {}) {
  return {
    id: 7, kind: 'reservation', platform: 'direct', startDate: '2027-07-22', endDate: '2027-07-29', createdAt: '2026-09-02 10:00:00', // date-literal-ok: buildLedger receives its own `today`
    depositAmount: 252, balanceAmount: 614.4, complementAmount: 0, endOfStayComplementAmount: 0,
    depositDueDate: '2026-10-26', balanceDueDate: '2027-06-22', depositPaid: 0, depositPaidDate: null, balancePaid: 0, balancePaidDate: null, // date-literal-ok: buildLedger receives its own `today`
    complementPaid: 0, endOfStayComplementPaid: 0, cautionReceived: 0, cautionReturned: 0, ...over,
  };
}
const quoteOf = (over = {}) => ({
  depositAmount: 252, balanceAmount: 614.4, complementAmount: 0, endOfStayComplementTotal: 0, preArrivalAmount: 866.4, accommodationPreArrival: 840,
  autoDepositAmount: 252, depositDueDate: '2026-10-26', balanceDueDate: '2027-06-22', platformTakesDeposit: false, ...over, // date-literal-ok: buildLedger receives its own `today`
});
const build = (row, quote = quoteOf(), extra = {}) => buildLedger({ row, quote, today: TODAY, ...extra });

test('rule 10 — every collecting button reads « Encaisser », the caution keeps its own words', () => {
  const ledger = build(directRow({ cautionReceived: 1, cautionReceivedDate: '2027-07-22' }), quoteOf(), { cautionAmount: 400 }); // date-literal-ok: buildLedger receives its own `today`
  const labels = ledger.rows.filter((r) => r.action && r.action.kind === 'mark').map((r) => [r.key, r.action.label]);
  assert.deepEqual(labels, [['deposit', 'Encaisser'], ['balance', 'Encaisser'], ['cautionReturned', 'Restituer']]);
  const booking = build(directRow({ platform: 'Booking', depositAmount: 0 }), quoteOf({ depositAmount: 0, balanceAmount: 987.39, preArrivalAmount: 987.39 }), { live: { platform: 'Booking' } });
  assert.equal(booking.rows.find((r) => r.key === 'balance').action.label, 'Encaisser');
});

test('rule 11 — the first row still to collect, the acompte, then the solde once the acompte is in', () => {
  assert.equal(build(directRow()).nextDueKey, 'deposit');
  assert.equal(build(directRow({ depositPaid: 1, depositPaidDate: '2026-10-12' })).nextDueKey, 'balance'); // date-literal-ok: buildLedger receives its own `today`
});

test('rule 11 — a platform payout is the row to collect', () => {
  const ledger = build(directRow({ platform: 'Booking', depositAmount: 0 }), quoteOf({ depositAmount: 0, balanceAmount: 987.39, preArrivalAmount: 987.39 }), { live: { platform: 'Booking' } });
  assert.equal(ledger.nextDueKey, 'balance');
});

test('rule 11 — never the caution, not a row drawn closed, null when all is paid', () => {
  const paid = directRow({
    depositPaid: 1, depositPaidDate: '2026-10-12', balancePaid: 1, balancePaidDate: '2026-10-13', cautionReceived: 0, // date-literal-ok: buildLedger receives its own `today`
  });
  const withCaution = build(paid, quoteOf(), { cautionAmount: 400 });
  assert.ok(withCaution.rows.some((r) => r.key === 'cautionReceived' && r.action && r.action.kind === 'mark'));
  assert.equal(withCaution.nextDueKey, null);

  const closed = build(directRow({ depositPaid: 1, depositPaidDate: '2026-10-12', balancePaid: 1, balancePaidDate: '2026-10-13', endOfStayComplementAmount: 25 }), // date-literal-ok: buildLedger receives its own `today`
    quoteOf({ endOfStayComplementTotal: 25 }), { endOfStayCollectible: false });
  const end = closed.rows.find((r) => r.key === 'endOfStayComplement');
  assert.equal(end.action.disabled, true);
  assert.equal(closed.nextDueKey, null);
});

test('rule 11 — null on a quote and on a cancelled stay', () => {
  assert.equal(build({ ...directRow(), id: undefined }, quoteOf()).nextDueKey, null);
  assert.equal(build(directRow({ kind: 'devis' })).nextDueKey, null);
  assert.equal(build(directRow({ kind: 'cancelled' })).nextDueKey, null);
});

test('rule 11 — on a plan, the first installment not paid, before the complement; then the complement', () => {
  const plan = (statuses) => ({ gap: 0, installments: statuses.map((status, i) => ({ id: i + 1, number: i + 1, amount: 433.2, dueDate: '2026-11-19', status, statusLabel: status, paidDate: status === 'paid' ? '2026-10-12' : null })) }); // date-literal-ok: buildLedger receives its own `today`
  const row = directRow({ complementAmount: 25 });
  const quote = quoteOf({ complementAmount: 25 });
  assert.equal(build(row, quote, { installmentPlan: plan(['paid', 'late']) }).nextDueKey, 'installment-2');
  assert.equal(build(row, quote, { installmentPlan: plan(['paid', 'paid']) }).nextDueKey, 'complement');
  assert.equal(build({ ...row, kind: 'cancelled' }, quote, { installmentPlan: plan(['paid', 'late']) }).nextDueKey, null);
});

test('rule 23 — an acompte without object and a caution not received yet are flagged hidden, and stay in the ledger', () => {
  const hidden = (ledger) => ledger.rows.filter((r) => r.hidden).map((r) => r.key);
  const noDeposit = build(directRow({ depositDisabled: 1 }), quoteOf({ depositAmount: 0, balanceAmount: 866.4 }), { cautionAmount: 400 });
  assert.deepEqual(hidden(noDeposit), ['deposit', 'cautionReturned']);
  assert.equal(noDeposit.nextDueKey, 'balance');
  const received = build(directRow({ cautionReceived: 1, cautionReceivedDate: '2027-07-22' }), quoteOf(), { cautionAmount: 400 }); // date-literal-ok: buildLedger receives its own `today`
  assert.deepEqual(hidden(received), []);
});

test('rule 11 — a row paid in part is still the row to collect', () => {
  const row = directRow({ depositPaid: 1, depositPaidDate: '2026-10-12', balancePaid: 1, balancePaidDate: '2026-10-13' }); // date-literal-ok: buildLedger receives its own `today`
  const settlement = (shortfallKind) => ({
    id: 1, targetKind: 'bucket', targetKey: 'balance', paidDate: '2026-10-13', dueCents: 61440, shortfallCents: 1440, shortfallKind, // date-literal-ok: buildLedger receives its own `today`
    parts: [{ kind: 'balance', key: 'balance', amountCents: 61440 }], tenders: [{ method: 'card', amountCents: 60000, internal: 0 }],
  });
  const partly = build(row, quoteOf(), { settlements: [settlement('due')] });
  assert.deepEqual(partly.rows.find((r) => r.key === 'balance').split.remainders.map((r) => r.dueCents), [1440]);
  assert.equal(partly.nextDueKey, 'balance');
  assert.equal(build(row, quoteOf(), { settlements: [settlement('waived')] }).nextDueKey, null);
});
