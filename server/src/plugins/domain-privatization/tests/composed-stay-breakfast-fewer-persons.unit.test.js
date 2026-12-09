// specs/reservations/composed-stay-guest-lifecycle.md rule 3 (loop Dec r2 privatization-7) — a morning the order adds is billed for the people the order asks, never for the
// persons of the line it would have joined: a line serving 6 holding tomorrow, an order for 4 on the day after tomorrow (alone or with tomorrow) bills 4 persons.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization', 'guest-app'])) {
  const {
    db, LEAD, isoPlus, addOption, sell, privatization, withOrdering,
  } = require('./composedStayGuestFixture');

  const ORDERS = '/public/v1/guest/orders';
  const BREAKFAST = addOption({
    id: 941, title: 'Petit-déjeuner', priceType: 'per_person_per_night', price: 9, autoOptionType: 'breakfast', breakfastTime: '23:59', showsPlanningCard: 1,
  });
  sell('option', BREAKFAST, { maxQuantity: 20 });
  const order = (mornings, persons) => ({ lines: [{ kind: 'breakfast', id: BREAKFAST, mornings, time: '08:00', persons }], payment: 'note' });
  const priceOf = (id) => db.prepare('SELECT finalPrice FROM reservations WHERE id = ?').get(id).finalPrice;

  async function deltaOf(mornings, persons) {
    const id = privatization({ options: [{ optionId: BREAKFAST, propertyId: LEAD, quantity: 1 }] });
    db.prepare('UPDATE reservation_options SET cardPersons = NULL, cardOccurrences = ? WHERE reservationId = ? AND optionId = ?')
      .run(JSON.stringify([{ date: isoPlus(1), time: '08:00' }]), id, BREAKFAST);
    const before = priceOf(id);
    let after = before;
    await withOrdering(id, async ({ call }) => {
      const ordered = await call('POST', ORDERS, order(mornings.map(isoPlus), persons));
      assert.equal(ordered.status, 200, JSON.stringify(ordered.body));
      after = priceOf(id);
    });
    return Math.round((after - before) * 100) / 100;
  }

  test('rule 3 — the day after tomorrow alone for 4 on a line serving 6: 4 x 9 = 36', async () => {
    assert.equal(await deltaOf([2], 4), 36);
  });

  test('rule 3 — tomorrow (held) and the day after tomorrow for 4: the same new morning costs the same 36', async () => {
    assert.equal(await deltaOf([1, 2], 4), 36);
  });
}
