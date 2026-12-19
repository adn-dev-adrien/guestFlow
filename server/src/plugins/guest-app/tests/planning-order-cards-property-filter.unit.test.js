// specs/planning/planning-two-views.md rule 12 — `GET /api/guest-app/planning/order-cards?propertyId=` drops the orders of a
// stay of another property; an order with no stay or of a bath session has no property and stays.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildOrdersAdminController } = require('../controllers/ordersAdminController');

const order = (id, reservationId, extra = {}) => ({
  id, reservationId, status: 'confirmed', fulfilment: 'delivery', deliverAt: '2026-12-20T10:00:00.000Z', payment: 'note', // date-literal-ok: the clock is injected, nothing compares with the real today
  lines: [{ kind: 'option', needsStaff: true, title: 'Bois', quantity: 1 }], ...extra,
});
const STAYS = { 1: { id: 1, kind: 'reservation', propertyId: 10 }, 2: { id: 2, kind: 'reservation', propertyId: 20 } };

function cardsOf(query) {
  const controller = buildOrdersAdminController({
    orders: () => ({ deliveriesBetween: () => [order(1, 1), order(2, 2), order(3, 99), order(4, 1, { resourceBookingId: 7 })] }),
    stays: () => ({ byId: (id) => STAYS[id] || null }),
    lodgings: () => ({ get: () => ({ name: 'Gîte' }) }),
    now: () => new Date('2026-12-19T08:00:00Z'), // date-literal-ok: the clock is injected, nothing compares with the real today
    bookingOf: () => ({ date: '2026-12-20', start: '11:00', end: '12:00', resourceName: 'Bain', firstName: 'Zoé' }), // date-literal-ok: the clock is injected, nothing compares with the real today
  });
  let body;
  controller.planningCards({ query: { from: '2026-12-20', to: '2026-12-20', ...query } }, { json: (b) => { body = b; return b; }, status: () => ({ json: (b) => { body = b; } }) }); // date-literal-ok: the clock is injected, nothing compares with the real today
  return body.days.flatMap((d) => d.cards.map((c) => c.orderId)).sort();
}

test('no propertyId: every order', () => assert.deepEqual(cardsOf({}), [1, 2, 3, 4]));
test('propertyId drops the orders of another property and keeps the propertyless ones', () => assert.deepEqual(cardsOf({ propertyId: '10' }), [1, 3, 4]));
