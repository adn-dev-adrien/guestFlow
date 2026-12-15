const test = require('node:test');
const assert = require('node:assert/strict');

// specs/accounting/finance-channels-and-stays.md rules 2 and 4 — the edges of the compared span on « Canaux et séjours »:
// a share that exists on neither side has no change (never a change against 0), and a span that does not compare while
// other months carry last year says why.
const { buildPlatformMonthly } = require('../domains/finance/utils/platformMonthly');

const AIRBNB = { key: 'platform:airbnb', label: 'Airbnb' };
const BOOKING = { key: 'platform:booking', label: 'Booking' };
const stay = (id, channel, startDate, endDate, net) => ({ id, propertyId: 1, startDate, endDate, net, commission: 0, channel });

function build({ today, coverage, stays }) {
  const exercise = { key: 2026, label: '2026', from: '2026-01-01', to: '2026-12-31', isCurrent: true }; // date-literal-ok: inputs of a pure function
  return buildPlatformMonthly({
    exercise, previousExercise: { key: 2025, label: '2025' },
    history: [{ ...exercise, previousLabel: '2025' }, { key: 2025, label: '2025', from: '2025-01-01', to: '2025-12-31', isCurrent: false, previousLabel: '2024' }], // date-literal-ok: inputs
    options: [], stays, coverage, today, shown: 2, notice: 'Historique depuis…',
  });
}

test('rule 2 — no value on the span on either side: the share points are null, not 0 nor −100', () => {
  const data = build({
    today: '2026-02-15', // date-literal-ok: the pinned current month
    coverage: '2025-01',
    stays: [
      stay(1, AIRBNB, '2025-06-10', '2025-06-12', 100), stay(2, BOOKING, '2026-06-10', '2026-06-12', 200), // date-literal-ok: inputs
      stay(3, AIRBNB, '2026-07-10', '2026-07-12', 300), // date-literal-ok: inputs
    ],
  });
  const group = data.ranking.exercises[0];
  for (const measure of ['nights', 'net', 'stays']) {
    assert.ok(group.rows[measure].every((r) => r.shareChange === null), `${measure}: January-February sold nothing, this year or last`);
  }
});

test('rule 4 — the span starts before the history while later months compare: the span\'s reason is said', () => {
  const data = build({
    today: '2026-03-15', // date-literal-ok: the pinned current month
    coverage: '2025-06',
    stays: [stay(1, AIRBNB, '2025-08-10', '2025-08-12', 100), stay(2, AIRBNB, '2026-08-10', '2026-08-12', 200)], // date-literal-ok: inputs
  });
  assert.ok(data.months.some((m) => m.comparable), 'August compares');
  assert.equal(data.ranking.exercises[0].change, null, 'January-March: nothing a year back');
  assert.match(data.comparison.notice, /juin 2025/);
});
