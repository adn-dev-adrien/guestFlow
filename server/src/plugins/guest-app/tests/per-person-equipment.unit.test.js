// specs/resources/per-person-equipment.md rule 21 — the guest app's order lines carry the count of equipment of each bath session: whitelisted next to date, start and end, a whole
// number from 0, refused with its own sentence otherwise; the cart line of an abandoned order gives it back.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['guest-app'])) return;

const { orderInputError } = require('../controllers/ordersController');

const DAY = '2026-12-01'; // date-literal-ok: a shape check of a request, nothing compares it with today
const body = (equipment) => ({
  lines: [{ kind: 'resource', id: 3, sessions: [{ date: DAY, start: '18:00', end: '19:00', ...(equipment === undefined ? {} : { equipment }) }] }],
});

test('rule 21 — a session may carry a whole count of equipment from 0; a missing one stays valid', () => {
  assert.equal(orderInputError(body(), { withPayment: false }), null);
  assert.equal(orderInputError(body(0), { withPayment: false }), null);
  assert.equal(orderInputError(body(3), { withPayment: false }), null);
});

test('rule 21 — a negative, fractional, text or huge count is refused with its own sentence; any other key on a session still is invalidSlot', () => {
  for (const bad of [-1, 1.5, '2', 101, null]) {
    const refused = orderInputError(body(bad), { withPayment: false });
    assert.equal(refused && refused.key, 'invalidEquipment', String(bad));
  }
  const other = orderInputError({ lines: [{ kind: 'resource', id: 3, sessions: [{ date: DAY, start: '18:00', end: '19:00', price: 1 }] }] }, { withPayment: false });
  assert.equal(other.key, 'invalidSlot');
});
