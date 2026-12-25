// specs/sas/arrival-sas-rework.md rule 46 — what the planning's departure line says is left to collect: `pending` (the arrival complement, deferred or
// not, and the end-of-stay lines that are no purchase) and `note` (the purchases of the stay), summing to what the departure collects.
const test = require('node:test');
const assert = require('node:assert/strict');
const { departureDueOf } = require('../domains/reservations/utils/departureDue');
const { toDepartureRow } = require('../domains/reservations/utils/upcomingArrivals');
const { toReceptionReservationView } = require('../domains/reservations/utils/receptionView');
const { buildOperationalCollection } = require('../domains/reservations/utils/operationalCollection');
const { MID_STAY_SOURCE } = require('../domains/pricing/utils/pricing/settlement');

const sale = (key, amount) => ({
  source: MID_STAY_SOURCE, key, label: key, qty: 1, amount,
});
const detail = (...lines) => JSON.stringify(lines);

test('a deferred complement is pending, with no note', () => {
  assert.deepEqual(departureDueOf({ complementAmount: 60.4, complementDeferredToCheckout: 1 }), { pending: 60.4, note: 0 });
});

test('a collected complement leaves nothing', () => {
  assert.deepEqual(departureDueOf({ complementAmount: 60.4, complementPaid: 1 }), { pending: 0, note: 0 });
  assert.deepEqual(departureDueOf({ complementAmount: 60.4, complementPaidCash: 1 }), { pending: 0, note: 0 });
});

test('purchases are the note, the other end-of-stay lines and the unpaid complement are pending', () => {
  const row = {
    complementAmount: 20,
    endOfStayComplementAmount: 50,
    endOfStayComplementDetail: detail({ key: 'cleaning', amount: 30 }, sale('cider', 12), sale('board', 8)),
  };
  assert.deepEqual(departureDueOf(row), { pending: 50, note: 20 });
});

test('purchases on their own', () => {
  const row = { endOfStayComplementAmount: 12, endOfStayComplementDetail: detail(sale('cider', 12)) };
  assert.deepEqual(departureDueOf(row), { pending: 0, note: 12 });
});

test('an end-of-stay complement already collected asks nothing', () => {
  const row = { endOfStayComplementAmount: 12, endOfStayComplementPaidCash: 1, endOfStayComplementDetail: detail(sale('cider', 12)) };
  assert.deepEqual(departureDueOf(row), { pending: 0, note: 0 });
});

test('a hand-adjusted end-of-stay amount caps the note: nothing negative, nothing twice', () => {
  const row = { endOfStayComplementAmount: 5, endOfStayComplementDetail: detail(sale('cider', 12)) };
  assert.deepEqual(departureDueOf(row), { pending: 0, note: 5 });
});

test('pending + note is what the departure collects', () => {
  const row = {
    complementAmount: 20,
    complementDeferredToCheckout: 1,
    endOfStayComplementAmount: 42,
    endOfStayComplementDetail: detail({ key: 'cleaning', amount: 30 }, sale('cider', 12)),
  };
  const due = departureDueOf(row);
  assert.equal(due.pending + due.note, buildOperationalCollection(row).departure.amountDue);
});

test('the departure row carries it, and the reception role gets the same figures', () => {
  const row = {
    id: 1, complementAmount: 20, complementDeferredToCheckout: 1, endOfStayComplementAmount: 12, endOfStayComplementDetail: detail(sale('cider', 12)),
  };
  const expected = { pending: 20, note: 12 };
  assert.deepEqual(toDepartureRow(row).departureDue, expected);
  assert.deepEqual(toDepartureRow(toReceptionReservationView(row)).departureDue, expected);
});

test('a stay composed over several properties prints its money once, on its first card', () => {
  const { expandComposedStays } = require('../domains/reservations/utils/composedStayCards');
  const part = (propertyId) => ({ propertyId, occupied: true, adults: 2, children: 0, babies: 0 });
  const { cards } = expandComposedStays([{ id: 1, complementAmount: 60.4, complementDeferredToCheckout: 1 }], {
    displayOf: () => new Map([[1, { properties: [part(1), part(2)] }]]), nameOf: String,
  });
  assert.deepEqual(cards.map((card) => toDepartureRow(card).departureDue.pending), [60.4, 0]);
});
