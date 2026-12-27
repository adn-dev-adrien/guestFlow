// specs/gift-vouchers/voucher-paid-badge.md rule 3 — the session fiche carries the prepaid badges; rule 5 — the planning card keeps its label-only badge.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');

const { answer } = fx.bookCovered({ resourceId: fx.newResource() });
const booking = () => fx.bookings.findById(answer.bookingId);

test('rule 3 — the session fiche carries « Bon cadeau · amount », written by the server', () => {
  const row = fx.db.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(answer.bookingId);
  const { prepaid } = fx.fiche.ficheOf(row);
  assert.equal(prepaid.length, 1);
  assert.equal(prepaid[0].label, 'Bon cadeau');
  assert.ok(prepaid[0].amountCents > 0);
  assert.match(prepaid[0].text, /^Bon cadeau · \d/);
});

test('rule 5 — the planning card keeps its badge without an amount', () => {
  assert.deepEqual(booking().badges, [{ label: 'Bon cadeau' }]);
});
