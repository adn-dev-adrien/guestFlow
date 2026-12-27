const test = require('node:test');
const assert = require('node:assert/strict');

// specs/pricing/booking-pace-readability.md rules 1 and 6 — the horizon is the exercise holding today; its months already over
// carry their final figures, no écart and a `past` flag.
const pace = require('../domains/finance/utils/bookingPace');

const stay = (o) => ({ propertyId: 1, totalSejour: 0, cancelledOn: null, ...o });
const stays = [
  stay({ startDate: '2025-11-10', endDate: '2025-11-14', bookedOn: '2025-05-01' }), // date-literal-ok: pure inputs
  stay({ startDate: '2026-11-10', endDate: '2026-11-13', bookedOn: '2026-05-01' }), // date-literal-ok: pure inputs
  stay({ startDate: '2027-02-10', endDate: '2027-02-12', bookedOn: '2026-11-20' }), // date-literal-ok: pure inputs
];
const build = (today, endMonth, extra = {}) => pace.buildPace({ stays, today, metric: 'nights', coverageMonth: '2024-03', endMonth, ...extra }); // date-literal-ok: pure inputs

test('an exercise closing in September: October to September, labelled « Exercice 2026-2027 »', () => {
  const d = build('2026-12-07', 9); // date-literal-ok: pure inputs
  assert.deepEqual(d.horizon, { kind: 'fy', label: 'Exercice 2026-2027', from: '2026-10-01', to: '2027-09-30' }); // date-literal-ok: pure inputs
  assert.deepEqual([d.months[0].month, d.months[11].month], ['2026-10', '2027-09']);
  assert.deepEqual(d.horizons[0], { kind: 'fy', label: 'Exercice 2026-2027' });
});

test('an exercise closing in December is the calendar year', () => {
  const d = build('2026-12-07', 12); // date-literal-ok: pure inputs
  assert.deepEqual(d.horizon, { kind: 'fy', label: 'Exercice 2026', from: '2026-01-01', to: '2026-12-31' }); // date-literal-ok: pure inputs
  assert.equal(d.months[0].month, '2026-01');
});

test('months already over are flagged, keep their final figures and carry no écart; the others keep theirs', () => {
  const d = build('2026-12-07', 9); // date-literal-ok: pure inputs
  const by = (ym) => d.months.find((m) => m.month === ym);
  assert.deepEqual(d.months.map((m) => m.past), [true, true, false, false, false, false, false, false, false, false, false, false]);
  assert.equal(by('2026-11').current, 3);
  assert.equal(by('2026-11').lastYearFinal, 4);
  assert.equal(by('2026-11').deltaLabel, '');
  assert.notEqual(by('2027-02').deltaLabel, '');
  assert.equal(by('2026-12').past, false, 'the current month is not over');
});

test('last year, the curve and the pickup hold over a horizon starting in the past', () => {
  const d = build('2026-12-07', 9); // date-literal-ok: pure inputs
  assert.equal(d.curve.stayFrom, '2026-10-01'); // date-literal-ok: pure inputs
  assert.ok(d.curve.points.some((p) => p.date === '2026-12-07' && p.current != null)); // date-literal-ok: pure inputs
  assert.equal(d.pickup.last30.current, 2);
  assert.equal(d.pickup.last7.current, 0);
});
