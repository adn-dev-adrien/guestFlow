// specs/payments/fiche-payment-coverage.md rules 4-5, 9 — the summary of a session paid by a voucher and a card says which payment settled which line: each priced line carries its
// `coverage`, the bucket lines carry their `ref`, and `summary.payments` lists the payments with the lines each paid.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { createContext } = require('../../sdk/createContext');

const bath = fx.newResource();
const board = fx.newOption();

createContext('instrument', {}).prepaid({
  source: 'giftVoucher',
  label: 'Bon cadeau',
  apply: () => ({ ok: false }),
  held: () => null,
  settle: () => null,
  release: () => {},
  unused: () => {},
  includedTitle: 'Compris dans le bon cadeau',
  paidMark: 'Réglé par bon',
});

const { answer, dueCents } = fx.bookCovered({ resourceId: bath, optionId: board, extraMinutes: 60 });
const summary = () => fx.fiche.pageOf(fx.bookings.rawById(answer.bookingId)).summary;

test('rules 4-5 — the session and the option the voucher covered are paid by « Bon cadeau »', () => {
  const { session, options } = summary();
  assert.equal(session.coverage.state, 'paid');
  assert.deepEqual(session.coverage.payments.map((p) => [p.label, p.amountCents, p.paidAt]), [['Bon cadeau', 9500, '2026-11-15']]);  // date-literal-ok: pure function over stored dates, nothing compares them with today
  assert.equal(options[0].coverage.state, 'paid');
  assert.deepEqual(options[0].coverage.payments.map((p) => [p.label, p.amountCents]), [['Bon cadeau', fx.optionCents(board)]]);
});

test('rule 9 — one entry per payment, oldest first, each with the ids of the lines it paid', () => {
  const { payments, session, options } = summary();
  assert.equal(dueCents, 4500);
  assert.deepEqual(payments.map((p) => [p.label, p.amountCents]), [['Bon cadeau', 9500 + fx.optionCents(board)], ['CB', dueCents]]);
  assert.deepEqual(payments[0].lineIds, [session.lineId, options[0].lineId]);
  assert.equal(payments[1].lineIds.length, 1, 'the card paid the line of the extra hour only');
  assert.ok(payments.every((p) => /^standalone-payment:\d+$/.test(p.paymentKey)));
});

test('rule 4 — the bucket lines carry their ref and the same coverage as the summary line they repeat', () => {
  const { buckets, session } = summary();
  const [first] = buckets[0].lines;
  assert.match(first.ref, /^line:standalone_sale_lines:\d+$/);
  assert.deepEqual(first.coverage, session.coverage);
  assert.ok(buckets.flatMap((b) => b.lines).every((l) => l.coverage && l.coverage.state === 'paid'));
});

test('rule 9 — the payments add up to what the document received', () => {
  const figures = summary();
  assert.equal(figures.remainingCents, 0);
  assert.equal(figures.paidCents, figures.totalCents);
});
