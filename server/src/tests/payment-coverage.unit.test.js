// specs/payments/fiche-payment-coverage.md rules 4-5, 12 — what each payment paid, line by line: the state of a line, the payments that filed money on it, the lines each payment paid.
const test = require('node:test');
const assert = require('node:assert/strict');
const { coverageOf } = require('../domains/payments/utils/paymentCoverage');

const line = (id, totalCents, extra = {}) => ({
  id, ref: `line:${id}`, totalCents, offered: false, ...extra,
});
const paid = (lineRef, amountCents, paymentKey, label, paidAt = '2026-12-12') => ({  // date-literal-ok: pure function over stored dates, nothing compares them with today
  lineRef, amountCents, paymentKey, label, paidAt,
});
const stateOf = (result, id) => result.byLine.get(`line:${id}`).state;

test('rule 4 — paid, partial, none and offered, read off the settlement of the line', () => {
  const result = coverageOf({
    lines: [
      line(1, 4500, { status: 'paid', settledCents: 4500 }),
      line(2, 3500, { status: 'due', settledCents: 2000 }),
      line(3, 1400, { status: 'due', settledCents: 0 }),
      line(4, 600, { status: 'offered', offered: true, settledCents: 0 }),
    ],
    allocations: [paid('line:1', 4500, 'p1', 'CB'), paid('line:2', 2000, 'p2', 'Espèces')],
  });
  assert.deepEqual([1, 2, 3, 4].map((id) => stateOf(result, id)), ['paid', 'partial', 'none', 'offered']);
  assert.deepEqual(result.byLine.get('line:2'), {
    lineId: 2, state: 'partial', settledCents: 2000, totalCents: 3500, payments: [{ paymentKey: 'p2', label: 'Espèces', paidAt: '2026-12-12', amountCents: 2000 }],  // date-literal-ok: pure function over stored dates, nothing compares them with today
  });
});

test('rule 4 — a line without a settlement reads its state off the allocations, a refund never lowering it (rule 12)', () => {
  const lines = [line(1, 1000), line(2, 1000)];
  const result = coverageOf({
    lines,
    allocations: [paid('line:1', 1000, 'p1', 'CB'), paid('line:2', 1000, 'p1', 'CB'), { lineRef: 'line:2', amountCents: -400, paymentKey: null, label: null, paidAt: null }],
  });
  assert.deepEqual([stateOf(result, 1), stateOf(result, 2)], ['paid', 'paid']);
  assert.equal(result.byLine.get('line:2').settledCents, 1000);
});

test('rule 4 — an offered line is never paid, and a free line nobody paid is not either', () => {
  const result = coverageOf({ lines: [line(1, 0, { status: 'paid', settledCents: 0 }), line(2, 800, { offered: true })], allocations: [] });
  assert.deepEqual([stateOf(result, 1), stateOf(result, 2)], ['none', 'offered']);
});

test('rule 5 — two payments on one line: both listed, oldest first, each with what it filed', () => {
  const result = coverageOf({
    lines: [line(1, 3500, { status: 'paid', settledCents: 3500 })],
    allocations: [paid('line:1', 1500, 'p2', 'Espèces', '2026-12-14'), paid('line:1', 2000, 'p1', 'CB', '2026-12-12')],  // date-literal-ok: pure function over stored dates, nothing compares them with today
  });
  assert.deepEqual(result.byLine.get('line:1').payments.map((p) => [p.paymentKey, p.amountCents]), [['p1', 2000], ['p2', 1500]]);
  assert.deepEqual(result.payments.map((p) => p.paymentKey), ['p1', 'p2']);
});

test('rule 5 — one payment on three lines: one entry, the three lines in document order', () => {
  const result = coverageOf({
    lines: [line(1, 100, { status: 'paid', settledCents: 100 }), line(2, 200, { status: 'paid', settledCents: 200 }), line(3, 300, { status: 'paid', settledCents: 300 })],
    allocations: [paid('line:3', 300, 'p1', 'CB'), paid('line:1', 100, 'p1', 'CB'), paid('line:2', 200, 'p1', 'CB')],
  });
  assert.deepEqual(result.payments, [{
    paymentKey: 'p1', label: 'CB', paidAt: '2026-12-12', amountCents: 600, lineIds: [1, 2, 3],  // date-literal-ok: pure function over stored dates, nothing compares them with today
  }]);
});

test('rule 5 — a payment dated later comes later, an undated one last; two labels of one payment join', () => {
  const result = coverageOf({
    lines: [line(1, 300, { status: 'paid', settledCents: 300 })],
    allocations: [paid('line:1', 100, 'late', 'CB', '2026-12-20'), paid('line:1', 100, 'none', 'Espèces', null), paid('line:1', 50, 'early', 'Bon BN-1'), paid('line:1', 50, 'early', 'CB')],  // date-literal-ok: pure function over stored dates, nothing compares them with today
  });
  assert.deepEqual(result.payments.map((p) => [p.paymentKey, p.label]), [['early', 'Bon BN-1 + CB'], ['late', 'CB'], ['none', 'Espèces']]);
});

test('rule 12 — a refund row is never a payment, and money on a cancelled line is no chip', () => {
  const result = coverageOf({
    lines: [line(1, 1000, { status: 'paid', settledCents: 1000 }), line(2, 500, { status: 'cancelled' })],
    allocations: [paid('line:1', 1000, 'p1', 'CB'), paid('line:2', 500, 'p2', 'CB'), { lineRef: 'line:1', amountCents: -200, paymentKey: 'refund:1', label: 'Remboursement', paidAt: '2026-12-13' }],  // date-literal-ok: pure function over stored dates, nothing compares them with today
  });
  assert.deepEqual(result.payments.map((p) => p.paymentKey), ['p1']);
  assert.equal(result.byLine.has('line:2'), false);
});

test('rule 13 — money filed on the document as a whole is a payment with no line', () => {
  const result = coverageOf({
    lines: [line(1, 1000, { status: 'due', settledCents: 0 })],
    allocations: [{ lineRef: null, amountCents: 1000, paymentKey: 'settlement:3', label: 'Séjour entier', paidAt: '2026-12-10' }],  // date-literal-ok: pure function over stored dates, nothing compares them with today
  });
  assert.deepEqual(result.payments, [{
    paymentKey: 'settlement:3', label: 'Séjour entier', paidAt: '2026-12-10', amountCents: 1000, lineIds: [],  // date-literal-ok: pure function over stored dates, nothing compares them with today
  }]);
  assert.equal(stateOf(result, 1), 'none');
});

test('rule 6 — extra rows (a payment taken on the booking) join the allocations; a line with no id is named by its ref', () => {
  const result = coverageOf({
    lines: [{
      id: null, ref: 'booking:1', totalCents: 4500, offered: false, status: 'paid', settledCents: 4500,
    }],
    extra: [paid('booking:1', 4500, 'booking', 'CB', '2026-12-12')],  // date-literal-ok: pure function over stored dates, nothing compares them with today
  });
  assert.equal(result.byLine.get('booking:1').lineId, 'booking:1');
  assert.deepEqual(result.payments, [{
    paymentKey: 'booking', label: 'CB', paidAt: '2026-12-12', amountCents: 4500, lineIds: ['booking:1'],  // date-literal-ok: pure function over stored dates, nothing compares them with today
  }]);
});

test('no document: nothing paid, nothing listed', () => {
  assert.deepEqual(coverageOf({}), { byLine: new Map(), payments: [] });
});

test('malformed rows are ignored: fractional cents, zero, no payment key', () => {
  const result = coverageOf({
    lines: [line(1, 1000)],
    allocations: [paid('line:1', 10.5, 'p1', 'CB'), paid('line:1', 0, 'p2', 'CB'), paid('line:1', 100, null, 'CB')],
  });
  assert.deepEqual(result.payments, []);
});
