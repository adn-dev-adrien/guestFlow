// specs/reservations/composed-stay-guest-lifecycle.md rule 3 (loop Dec r1 privatization-1, final pass) — a breakfast line holding no count of its own serves the people
// placed on ITS OWN property (what the engine bills), not the lead's: a morning is served the sum over its lines and an order bills only what is missing.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization', 'guest-app'])) {
  const {
    db, isoPlus, addOption, sell, privatization, withOrdering, LEAD, OTHER,
  } = require('./composedStayGuestFixture');

  const ORDERS = '/public/v1/guest/orders';
  const BREAKFAST = addOption({
    id: 922, title: 'Petit-déjeuner', priceType: 'per_person_per_night', price: 9, autoOptionType: 'breakfast', breakfastTime: '23:59', showsPlanningCard: 1,
  });
  sell('option', BREAKFAST, { maxQuantity: 20 });
  const order = (mornings, persons) => ({ lines: [{ kind: 'breakfast', id: BREAKFAST, mornings, time: '08:00', persons }], payment: 'note' });
  const lines = (id) => db.prepare('SELECT lineId, propertyId, cardPersons, totalPrice, cardOccurrences FROM reservation_options WHERE reservationId = ? AND optionId = ? ORDER BY lineId').all(id, BREAKFAST);
  const finalPrice = (id) => db.prepare('SELECT finalPrice FROM reservations WHERE id = ?').get(id).finalPrice;
  const hold = (id, rows) => {
    lines(id).forEach((l, i) => db.prepare('UPDATE reservation_options SET cardPersons = NULL, cardOccurrences = ? WHERE reservationId = ? AND lineId = ?')
      .run(JSON.stringify(rows[i].map((d) => ({ date: isoPlus(d), time: '08:00' }))), id, l.lineId));
  };

  test('rule 3 — a no-count line on the other property holding tomorrow serves its 4: an order for 10 bills 6 more, on a lead line (54)', async () => {
    const id = privatization({ mode: 'multi', options: [{ optionId: BREAKFAST, propertyId: OTHER, quantity: 1 }] });
    hold(id, [[1]]);
    const before = finalPrice(id);
    await withOrdering(id, async ({ call }) => {
      const ordered = await call('POST', ORDERS, order([isoPlus(1)], 10));
      assert.equal(ordered.status, 200, JSON.stringify(ordered.body));
      assert.deepEqual(lines(id).map((l) => [l.propertyId, l.totalPrice]), [[OTHER, 36], [LEAD, 54]]);
      assert.equal(finalPrice(id) - before, 54);
    });
  });

  test('rule 3 — a no-count line on each property holding tomorrow serves 6 + 4 = 10: an order for 10 bills nothing', async () => {
    const id = privatization({ mode: 'multi', options: [{ optionId: BREAKFAST, propertyId: OTHER, quantity: 1 }, { optionId: BREAKFAST, propertyId: LEAD, quantity: 1 }] });
    hold(id, [[1], [1]]);
    const before = finalPrice(id);
    await withOrdering(id, async ({ call }) => {
      const ordered = await call('POST', ORDERS, order([isoPlus(1)], 10));
      assert.equal(ordered.status, 200, JSON.stringify(ordered.body));
      assert.equal(lines(id).length, 2);
      assert.equal(finalPrice(id), before);
    });
  });
}
