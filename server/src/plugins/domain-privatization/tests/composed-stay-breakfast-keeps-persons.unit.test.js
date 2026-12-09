// specs/reservations/composed-stay-guest-lifecycle.md rule 3 (amended, loop Dec r1 privatization-1) — a morning already on a breakfast line keeps the persons it was sold for:
// a later whole-party order never re-bills it, it is a line of its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization', 'guest-app'])) {
  const {
    db, isoPlus, addOption, sell, privatization, withOrdering,
  } = require('./composedStayGuestFixture');

  const ORDERS = '/public/v1/guest/orders';
  const BREAKFAST = addOption({
    id: 921, title: 'Petit-déjeuner', priceType: 'per_person_per_night', price: 9, autoOptionType: 'breakfast', breakfastTime: '23:59', showsPlanningCard: 1,
  });
  sell('option', BREAKFAST, { maxQuantity: 20 });
  const order = (mornings, persons) => ({ lines: [{ kind: 'breakfast', id: BREAKFAST, mornings, time: '08:00', persons }], payment: 'note' });
  const figures = (id) => db.prepare('SELECT cardPersons, billedUnits, totalPrice, cardOccurrences FROM reservation_options WHERE reservationId = ? AND optionId = ? ORDER BY lineId').all(id, BREAKFAST)
    .map((l) => ({ ...l, mornings: l.cardOccurrences ? JSON.parse(l.cardOccurrences).map((o) => o.date) : [] }));
  const sum = (id) => figures(id).reduce((t, l) => t + l.totalPrice, 0);

  test('rule 3 — two app orders (today for 6, tomorrow for 10): 54 + 90 = 144, the first morning is not re-billed for 10', async () => {
    const id = privatization();
    await withOrdering(id, async ({ call }) => {
      assert.equal((await call('POST', ORDERS, order([isoPlus(0)], 6))).status, 200);
      assert.equal(sum(id), 54);
      const second = await call('POST', ORDERS, order([isoPlus(1)], 10));
      assert.equal(second.status, 200, JSON.stringify(second.body));
      assert.equal(sum(id), 144);
      assert.deepEqual(figures(id).map((l) => [l.mornings, l.cardPersons, l.totalPrice]), [[[isoPlus(0)], null, 54], [[isoPlus(1)], 10, 90]]);
    });
  });

  test('rule 3 — a line holding yesterday and today for 6, an order for tomorrow for 10: 108 + 90 = 198', async () => {
    const id = privatization({ options: [{ optionId: BREAKFAST, propertyId: undefined, quantity: 2 }] });
    db.prepare('UPDATE reservation_options SET cardPersons = 6, cardOccurrences = ? WHERE reservationId = ? AND optionId = ?')
      .run(JSON.stringify([isoPlus(-1), isoPlus(0)].map((date) => ({ date, time: '08:00' }))), id, BREAKFAST);
    await withOrdering(id, async ({ call }) => {
      const ordered = await call('POST', ORDERS, order([isoPlus(1)], 10));
      assert.equal(ordered.status, 200, JSON.stringify(ordered.body));
      assert.equal(sum(id), 198);
    });
  });

  test('rule 3 — an order whose mornings are all the line\'s own still raises that line to the party (nothing outside the order to protect)', async () => {
    const id = privatization();
    await withOrdering(id, async ({ call }) => {
      assert.equal((await call('POST', ORDERS, order([isoPlus(0)], 6))).status, 200);
      assert.equal((await call('POST', ORDERS, order([isoPlus(0)], 10))).status, 200);
      assert.deepEqual(figures(id).map((l) => [l.mornings, l.cardPersons, l.totalPrice]), [[[isoPlus(0)], 10, 90]]);
    });
  });

  test('rule 3 — a line held at arrival with yesterday and tomorrow for 6, an order for tomorrow for 10: 200, the 4 extra people only, no morning billed twice', async () => {
    const id = privatization({ options: [{ optionId: BREAKFAST, propertyId: undefined, quantity: 2 }] });
    db.prepare('UPDATE reservation_options SET cardPersons = 6, cardOccurrences = ? WHERE reservationId = ? AND optionId = ?')
      .run(JSON.stringify([isoPlus(-1), isoPlus(1)].map((date) => ({ date, time: '08:00' }))), id, BREAKFAST);
    const before = db.prepare('SELECT finalPrice FROM reservations WHERE id = ?').get(id).finalPrice;
    await withOrdering(id, async ({ call }) => {
      const ordered = await call('POST', ORDERS, order([isoPlus(1)], 10));
      assert.equal(ordered.status, 200, JSON.stringify(ordered.body));
      const lines = figures(id);
      assert.deepEqual(lines.map((l) => [l.mornings, l.cardPersons, l.totalPrice]), [[[isoPlus(-1), isoPlus(1)], 6, 108], [[isoPlus(1)], 4, 36]]);
      assert.equal(sum(id), 6 * 9 * 2 + 4 * 9);
      assert.equal(db.prepare('SELECT finalPrice FROM reservations WHERE id = ?').get(id).finalPrice - before, 36);
    });
  });

  test('rule 3 — whole-party orders join the line that already serves that many people, one line per persons count', async () => {
    const id = privatization();
    await withOrdering(id, async ({ call }) => {
      assert.equal((await call('POST', ORDERS, order([isoPlus(0)], 6))).status, 200);
      assert.equal((await call('POST', ORDERS, order([isoPlus(1)], 10))).status, 200);
      assert.equal((await call('POST', ORDERS, order([isoPlus(2)], 10))).status, 200);
      assert.deepEqual(figures(id).map((l) => [l.mornings, l.totalPrice]), [[[isoPlus(0)], 54], [[isoPlus(1), isoPlus(2)], 180]]);
    });
  });
}
