// specs/payments/reservation-payment-ledger.md rule 80 — one cheque settling a whole row is told once: the row's state reads the cheque, the settlement block keeps its « Modifier » and lists no line.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildLedger } = require('../domains/reservations/utils/reservationLedger');

const TODAY = '2026-12-25'; // date-literal-ok: buildLedger receives its own `today`
const ROW = {
  id: 9, kind: 'reservation', platform: 'direct', startDate: '2026-11-03', endDate: '2026-11-08', finalPrice: 720, // date-literal-ok: a stay already over
  depositAmount: 0, balanceAmount: 720, balancePaid: 1, balancePaidDate: '2026-11-03', // date-literal-ok: a stay already over
  endOfStayComplementAmount: 122, endOfStayComplementPaid: 1, endOfStayComplementPaidDate: '2026-11-08', // date-literal-ok: a stay already over
};
const settle = (tenders, extra = {}) => buildLedger({
  row: ROW,
  today: TODAY,
  settlements: [{
    id: 1, targetKind: 'bucket', targetKey: 'endOfStayComplement', paidDate: '2026-11-08', dueCents: 12200, // date-literal-ok: a stay already over
    shortfallCents: 0, shortfallKind: null,
    parts: [{ kind: 'endOfStayComplement', key: 'endOfStayComplement', amountCents: 12200 }],
    tenders,
    ...extra,
  }],
}).rows.find((r) => r.key === 'endOfStayComplement').split.settlements[0];
const cheque = (amountCents) => ({ method: 'cheque', amountCents, internal: 0, plannedBankDate: '2026-11-08', chequeNumber: '001234567' }); // date-literal-ok: a stay already over

test('rule 80 — one cheque for the whole row: no line, « Modifier » kept', () => {
  const s = settle([cheque(12200)]);
  assert.deepEqual(s.lines, []);
  assert.ok(s.edit);
});

test('rule 80 — a cheque with a card beside it keeps its lines', () => {
  assert.equal(settle([cheque(6000), { method: 'card', amountCents: 6200, internal: 0 }]).lines.length, 2);
});

test('rule 80 — a cheque short of the due amount keeps its line (the reste is not told elsewhere)', () => {
  assert.equal(settle([cheque(10000)], { shortfallCents: 2200, shortfallKind: 'waived' }).lines.length, 1);
});

test('rule 80 — a mid-stay note paid by one cheque keeps its line (its state never reads the cheque)', () => {
  const s = buildLedger({
    row: ROW,
    today: TODAY,
    midStayNotes: [{ id: 5, amount: 40, paidDate: '2026-11-08' }], // date-literal-ok: a stay already over
    settlements: [{
      id: 2, targetKind: 'midStayNote', targetKey: '5', paidDate: '2026-11-08', dueCents: 4000, // date-literal-ok: a stay already over
      shortfallCents: 0, shortfallKind: null,
      parts: [{ kind: 'midStayNote', key: '5', amountCents: 4000 }],
      tenders: [cheque(4000)],
    }],
  }).rows.find((r) => r.key === 'midStayNotes').split.settlements[0];
  assert.equal(s.lines.length, 1);
});
