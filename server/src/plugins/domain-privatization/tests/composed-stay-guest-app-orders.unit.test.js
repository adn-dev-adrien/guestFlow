// specs/reservations/composed-stay-guest-lifecycle.md rules 1, 3, 4, 5 — the guest app of a composed stay (a privatization converted to a reservation): the shop and the orders
// are the lead property's; a breakfast ordered for the whole party is ONE line (the stay-wide line, else the lead's) and is not refused; every line the app sells is scoped
// (stay-wide article → `stayWide`, other → the lead); the free units shown read the composed snapshot keys. A one-property stay is unchanged.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization', 'guest-app'])) {
  const {
    db, LEAD, OTHER, isoPlus, seedStay, addOption, sell, privatization, withOrdering,
  } = require('./composedStayGuestFixture');
  const { shopItems } = require('../../guest-app/sellable');

  const ORDERS = '/public/v1/guest/orders';
  const SHOP = '/public/v1/guest/shop';

  // La Granja (1, 8 places) leads L'Estiva (2, 6 places): 8 adults + 2 children, 10 people.
  const BREAKFAST = addOption({
    id: 901, title: 'Petit-déjeuner', priceType: 'per_person_per_night', price: 9, autoOptionType: 'breakfast', breakfastTime: '23:59', showsPlanningCard: 1,
  });
  const FAGOT = addOption({ id: 902, title: 'Fagot de bois', priceType: 'per_stay', price: 12, prices: { [LEAD]: 30, [OTHER]: 80 } });
  const CIDRE = addOption({ id: 903, title: 'Cidre', priceType: 'per_stay', price: 12, prices: { [LEAD]: 30, [OTHER]: 80 } });
  db.prepare('UPDATE options SET stayWide = 1 WHERE id = ?').run(CIDRE);
  [BREAKFAST, FAGOT, CIDRE].forEach((id) => sell('option', id, { maxQuantity: 20 }));

  const lines = (reservationId, optionId) => db.prepare('SELECT * FROM reservation_options WHERE reservationId = ? AND optionId = ? ORDER BY lineId').all(reservationId, optionId);
  // The persons and the mornings a breakfast line holds (the card columns a save of this body does not keep).
  const dates = (list) => JSON.stringify(list.map((date) => ({ date, time: '08:00' })));
  const held = (reservationId, where, persons, mornings) => {
    const column = Object.keys(where)[0];
    db.prepare(`UPDATE reservation_options SET cardPersons = ?, cardOccurrences = ? WHERE reservationId = ? AND optionId = ? AND ${column} = ?`)
      .run(persons, dates(mornings), reservationId, BREAKFAST, where[column]);
  };
  const breakfast = (mornings, persons) => ({ lines: [{ kind: 'breakfast', id: BREAKFAST, mornings, time: '08:00', persons }] });

  test('rule 3 — a breakfast for the whole party is not refused by the persons of one property\'s line: it is the lead\'s line for the party, the earlier mornings keep their persons', async () => {
    const id = privatization({
      mode: 'multi',
      options: [
        { optionId: BREAKFAST, propertyId: OTHER, quantity: 1 },
        { optionId: BREAKFAST, propertyId: LEAD, quantity: 1 },
      ],
    });
    held(id, { propertyId: OTHER }, 4, [isoPlus(0)]);
    held(id, { propertyId: LEAD }, 6, [isoPlus(0)]);
    assert.equal(lines(id, BREAKFAST).length, 2, 'the stay holds a breakfast line on each property');
    await withOrdering(id, async ({ call }) => {
      const ordered = await call('POST', ORDERS, { ...breakfast([isoPlus(1)], 10), payment: 'note' });
      assert.equal(ordered.status, 200, JSON.stringify(ordered.body));
      const after = lines(id, BREAKFAST);
      assert.equal(after.length, 3, 'the lead\'s line holds another morning for 6: the order\'s morning is a line of its own, for the party');
      const lead = after.find((l) => Number(l.propertyId) === LEAD && l.cardPersons !== 10);
      const other = after.find((l) => Number(l.propertyId) === OTHER);
      const party = after.find((l) => Number(l.propertyId) === LEAD && l.cardPersons === 10);
      assert.equal(lead.quantity, 1, 'the lead\'s earlier morning stays at its 6');
      assert.equal(party.quantity, 1, 'the order\'s morning, for 10');
      assert.equal(other.quantity, 1, 'the other property\'s line is left alone');
      const over = await call('POST', ORDERS, { ...breakfast([isoPlus(2)], 11), payment: 'note' });
      assert.equal(over.status, 400, 'more persons than the party is refused (personsOverParty)');
    });
  });

  test('rule 3 — the stay-wide breakfast line takes the order when the stay has one, and the shop shows the mornings of every breakfast line', async () => {
    db.prepare('UPDATE options SET stayWide = 1 WHERE id = ?').run(BREAKFAST);
    try {
      const id = privatization({
        options: [
          { optionId: BREAKFAST, propertyId: LEAD, quantity: 1 },
          { optionId: BREAKFAST, stayWide: true, quantity: 1 },
        ],
      });
      held(id, { propertyId: LEAD }, 6, [isoPlus(0)]);
      held(id, { stayWide: 1 }, 10, [isoPlus(1)]);
      await withOrdering(id, async ({ call }) => {
        const shop = await call('GET', SHOP);
        const item = shop.body.data.categories.flatMap((c) => c.items).find((i) => i.id === BREAKFAST);
        assert.deepEqual(item.occurrences.map((o) => o.date).sort(), [isoPlus(0), isoPlus(1)], 'both lines\' mornings');
        const ordered = await call('POST', ORDERS, { ...breakfast([isoPlus(2)], 10), payment: 'note' });
        assert.equal(ordered.status, 200, JSON.stringify(ordered.body));
        const after = lines(id, BREAKFAST);
        assert.equal(after.length, 2);
        assert.deepEqual(JSON.parse(after.find((l) => l.stayWide === 1).cardOccurrences).map((o) => o.date).sort(), [isoPlus(1), isoPlus(2)]);
        assert.deepEqual(JSON.parse(after.find((l) => l.stayWide !== 1).cardOccurrences).map((o) => o.date), [isoPlus(0)], 'the lead\'s line is left alone');
      });
    } finally {
      db.prepare('UPDATE options SET stayWide = 0 WHERE id = ?').run(BREAKFAST);
    }
  });

  test('rule 3 — a composed stay with no breakfast line gets one on the lead property, for the whole party', async () => {
    const id = privatization();
    await withOrdering(id, async ({ call }) => {
      const ordered = await call('POST', ORDERS, { ...breakfast([isoPlus(1), isoPlus(2)], 10), payment: 'note' });
      assert.equal(ordered.status, 200, JSON.stringify(ordered.body));
      const [line, ...rest] = lines(id, BREAKFAST);
      assert.equal(rest.length, 0);
      assert.deepEqual([Number(line.propertyId), line.quantity], [LEAD, 2]);
    });
  });

  test('rule 4 — what the app sells on a composed stay is scoped: the lead\'s line for an article of the property, the stay-wide line for a stay-wide article', async () => {
    const id = privatization();
    await withOrdering(id, async ({ call }) => {
      const wood = await call('POST', ORDERS, { lines: [{ kind: 'option', id: FAGOT, quantity: 1 }], payment: 'note' });
      assert.equal(wood.status, 200, JSON.stringify(wood.body));
      const cider = await call('POST', ORDERS, { lines: [{ kind: 'option', id: CIDRE, quantity: 1 }], payment: 'note' });
      assert.equal(cider.status, 200, JSON.stringify(cider.body));
      const [fagot] = lines(id, FAGOT);
      assert.deepEqual([Number(fagot.propertyId), fagot.stayWide, fagot.unitPrice], [LEAD, 0, 30], 'the lead\'s own price');
      const [cidre] = lines(id, CIDRE);
      assert.deepEqual([cidre.propertyId, cidre.stayWide, cidre.unitPrice], [null, 1, 80], 'the stay-wide article: the highest price of the properties');
    });
  });

  test('rule 4 — a one-property stay is unchanged: its lines carry neither a property nor the stay-wide flag', async () => {
    const id = seedStay({ propertyId: LEAD, adults: 4 });
    await withOrdering(id, async ({ call }) => {
      const ordered = await call('POST', ORDERS, { lines: [{ kind: 'option', id: FAGOT, quantity: 1 }], payment: 'note' });
      assert.equal(ordered.status, 200, JSON.stringify(ordered.body));
      const [line] = lines(id, FAGOT);
      assert.deepEqual([line.propertyId, line.stayWide, line.unitPrice], [null, 0, 30]);
      const first = await call('POST', ORDERS, { ...breakfast([isoPlus(1)], 2), payment: 'note' });
      assert.equal(first.status, 200, JSON.stringify(first.body));
      const more = await call('POST', ORDERS, { ...breakfast([isoPlus(2)], 3), payment: 'note' });
      assert.equal(more.status, 409, 'a plain stay\'s breakfast line keeps its persons (unchanged)');
    });
  });

  const PERSON = addOption({ id: 911, title: 'Drap', priceType: 'per_person', price: 5 });
  sell('option', PERSON, { maxQuantity: 20 });
  const figures = (reservationId, optionId) => lines(reservationId, optionId).map((l) => ({
    propertyId: l.propertyId == null ? null : Number(l.propertyId), cardPersons: l.cardPersons, billedUnits: l.billedUnits, totalPrice: l.totalPrice, mornings: l.cardOccurrences ? JSON.parse(l.cardOccurrences).map((o) => o.date) : [],
  }));

  test('rule 3 — a whole-party breakfast with no line yet is billed for the party (10), not for the lead\'s capacity (8)', async () => {
    const id = privatization();
    await withOrdering(id, async ({ call }) => {
      const ordered = await call('POST', ORDERS, { ...breakfast([isoPlus(1)], 10), payment: 'note' });
      assert.equal(ordered.status, 200, JSON.stringify(ordered.body));
      const [line, ...rest] = figures(id, BREAKFAST);
      assert.equal(rest.length, 0);
      assert.deepEqual([line.cardPersons, line.billedUnits, line.totalPrice], [10, 10, 90]);
    });
  });

  test('rule 3 — a lead line that follows the party (no stored persons, the usual converted devis) keeps its earlier morning at the lead\'s people; the order\'s morning is a line of its own for the party', async () => {
    const id = privatization({ mode: 'multi', options: [{ optionId: BREAKFAST, propertyId: LEAD, quantity: 1 }] });
    db.prepare('UPDATE reservation_options SET cardPersons = NULL, cardOccurrences = ? WHERE reservationId = ? AND optionId = ?').run(dates([isoPlus(0)]), id, BREAKFAST);
    await withOrdering(id, async ({ call }) => {
      const ordered = await call('POST', ORDERS, { ...breakfast([isoPlus(1)], 10), payment: 'note' });
      assert.equal(ordered.status, 200, JSON.stringify(ordered.body));
      const after = figures(id, BREAKFAST);
      assert.equal(after.length, 2);
      assert.deepEqual(after.map((l) => [l.mornings, l.billedUnits, l.totalPrice]), [[[isoPlus(0)], 6, 54], [[isoPlus(1)], 10, 90]], 'the earlier morning at the lead\'s 6, the new one for the party');
    });
  });

  test('rule 3 — a morning the party takes is held by ONE line: the other property\'s line no longer holds it, the party is billed once', async () => {
    const id = privatization({
      mode: 'multi',
      options: [
        { optionId: BREAKFAST, propertyId: OTHER, quantity: 1 },
        { optionId: BREAKFAST, propertyId: LEAD, quantity: 1 },
      ],
    });
    held(id, { propertyId: OTHER }, 4, [isoPlus(1), isoPlus(3)]);
    held(id, { propertyId: LEAD }, 6, [isoPlus(1)]);
    await withOrdering(id, async ({ call }) => {
      const ordered = await call('POST', ORDERS, { ...breakfast([isoPlus(1)], 10), payment: 'note' });
      assert.equal(ordered.status, 200, JSON.stringify(ordered.body));
      const after = figures(id, BREAKFAST);
      const lead = after.find((l) => l.propertyId === LEAD);
      const other = after.find((l) => l.propertyId === OTHER);
      assert.deepEqual(lead.mornings, [isoPlus(1)]);
      assert.deepEqual(other.mornings, [isoPlus(3)], 'the other line keeps its other morning only');
      assert.deepEqual([lead.cardPersons, lead.billedUnits, lead.totalPrice], [10, 10, 90]);
      assert.deepEqual([other.billedUnits, other.totalPrice], [4, 36]);
    });
  });

  test('rule 3 — a line the release would empty (it cannot be removed from a stay in progress) keeps the morning for the party: still billed once', async () => {
    const id = privatization({
      mode: 'multi',
      options: [
        { optionId: BREAKFAST, propertyId: OTHER, quantity: 1 },
        { optionId: BREAKFAST, propertyId: LEAD, quantity: 1 },
      ],
    });
    held(id, { propertyId: OTHER }, 4, [isoPlus(1)]);
    held(id, { propertyId: LEAD }, 6, [isoPlus(0)]);
    await withOrdering(id, async ({ call }) => {
      const ordered = await call('POST', ORDERS, { ...breakfast([isoPlus(1)], 10), payment: 'note' });
      assert.equal(ordered.status, 200, JSON.stringify(ordered.body));
      const after = figures(id, BREAKFAST);
      assert.equal(after.length, 2);
      const other = after.find((l) => l.propertyId === OTHER);
      assert.deepEqual(after.find((l) => l.propertyId === LEAD).mornings, [isoPlus(0)], 'the lead\'s line keeps its own morning and does not take this one');
      assert.deepEqual([other.mornings, other.cardPersons, other.billedUnits, other.totalPrice], [[isoPlus(1)], 10, 10, 90], 'the party is billed once, on the line that kept the morning');
    });
  });

  test('rule 4 — a per-person article sold by the app on a composed stay is bounded by the whole party, not by the lead\'s capacity (10 sheets = 50, as before the scope)', async () => {
    const id = privatization();
    await withOrdering(id, async ({ call }) => {
      const ordered = await call('POST', ORDERS, { lines: [{ kind: 'option', id: PERSON, quantity: 10 }], payment: 'note' });
      assert.equal(ordered.status, 200, JSON.stringify(ordered.body));
      const [line] = figures(id, PERSON);
      assert.deepEqual([line.propertyId, line.cardPersons, line.billedUnits, line.totalPrice], [LEAD, 10, 10, 50]);
    });
  });

  test('rule 4 — a stay-wide article is shown, quoted and billed at the same price on a composed stay (the stay-wide one: 80), not the lead\'s 30', async () => {
    const id = privatization({ mode: 'multi' });
    await withOrdering(id, async ({ call }) => {
      const shop = await call('GET', SHOP);
      const item = shop.body.data.categories.flatMap((c) => c.items).find((i) => i.id === CIDRE);
      assert.equal(item.price, 80, 'the shop');
      const quote = await call('POST', `${ORDERS}/quote`, { lines: [{ kind: 'option', id: CIDRE, quantity: 1 }] });
      assert.equal(quote.status, 200, JSON.stringify(quote.body));
      const quoted = quote.body.data.lines[0];
      assert.deepEqual([quoted.unitPrice, quote.body.data.total], [80, 80], 'the quote');
      const ordered = await call('POST', ORDERS, { lines: [{ kind: 'option', id: CIDRE, quantity: 1 }], payment: 'note' });
      assert.equal(ordered.status, 200, JSON.stringify(ordered.body));
      assert.equal(lines(id, CIDRE)[0].unitPrice, 80, 'the line');
      assert.equal(JSON.parse(db.prepare('SELECT linesJson FROM guest_orders WHERE reservationId = ?').get(id).linesJson)[0].unitPrice, 80, 'the order');
    });
  });

  test('rule 4 — a line the arrival-time change adds (a request) is scoped like the shop\'s: the lead\'s on a composed stay', () => {
    const id = privatization();
    const time = db.prepare('SELECT checkInTime FROM reservations WHERE id = ?').get(id).checkInTime;
    const done = require('../../../utils/arrivalTimeChange').apply(id, { time, requests: [{ articleRef: `option:${FAGOT}`, quantity: 1 }], payment: 'note' });
    assert.equal(done.status, 200, JSON.stringify(done));
    const [line] = lines(id, FAGOT);
    assert.deepEqual([Number(line.propertyId), line.stayWide, line.unitPrice], [LEAD, 0, 30]);
  });

  test('rule 6 — a one-property stay: a per-person article and a breakfast are billed as before', async () => {
    const id = seedStay({ propertyId: LEAD, adults: 4 });
    await withOrdering(id, async ({ call }) => {
      const sheets = await call('POST', ORDERS, { lines: [{ kind: 'option', id: PERSON, quantity: 4 }], payment: 'note' });
      assert.equal(sheets.status, 200, JSON.stringify(sheets.body));
      assert.deepEqual(figures(id, PERSON).map((l) => [l.billedUnits, l.totalPrice]), [[4, 20]]);
      const first = await call('POST', ORDERS, { ...breakfast([isoPlus(1)], 3), payment: 'note' });
      assert.equal(first.status, 200, JSON.stringify(first.body));
      assert.deepEqual(figures(id, BREAKFAST).map((l) => [l.cardPersons, l.billedUnits, l.totalPrice]), [[3, 3, 27]]);
    });
  });

  test('rule 5 — the free units shown read the composed snapshot keys, and only the lead\'s and the stay-wide lines are spent', () => {
    const row = (over = {}) => ({
      id: 1, title: 'Pot de miel', priceType: 'per_stay', price: 10, freeUnits: 1, stayWide: 0, vatClass: 'food', ...over,
    });
    const items = new Map([['option:1', { sold: 1, maxQuantity: 5, needsStaff: 0, leadMinutes: 0 }]]);
    const consumption = (optionLines) => ({ optionUnits: new Map([[1, optionLines.reduce((s, l) => s + l.billedUnits, 0)]]), resourceMinutes: new Map(), orderedUnits: new Map() });
    const free = (rowOver, stay) => shopItems({
      options: [row(rowOver)], resources: [], items, linkedResourceIds: new Set(), offeredDefaultIds: new Set(), hourlyOffered: () => false, stay: { isDirectBooking: true, ...stay },
    })[0].freeUnits;
    const elsewhere = [{ optionId: 1, billedUnits: 1, quantity: 1, propertyId: OTHER, stayWide: 0 }];
    const lead = [{ optionId: 1, billedUnits: 1, quantity: 1, propertyId: LEAD, stayWide: 0 }];
    const compose = (granted, optionLines) => ({
      grantedFreeUnitsByOption: granted, optionLines, composedLead: LEAD, ...consumption(optionLines),
    });
    assert.deepEqual(free({}, compose({ [`${LEAD}:1`]: 1 }, elsewhere)), { granted: 1, left: 1 }, 'a unit spent on another property is not the lead\'s');
    assert.deepEqual(free({}, compose({ [`${LEAD}:1`]: 1 }, lead)), { granted: 1, left: 0 });
    assert.deepEqual(free({ stayWide: 1 }, compose({ 'stay:1': 2 }, [{ optionId: 1, billedUnits: 1, quantity: 1, propertyId: null, stayWide: 1 }])), { granted: 2, left: 1 }, 'the stay-wide key');
    assert.equal(free({}, compose({}, [])), null, 'a privatization recorded no free unit: the catalogue\'s is never shown');
    const plain = { grantedFreeUnitsByOption: { 1: 1 }, optionLines: lead, composedLead: null, ...consumption(lead) };
    assert.deepEqual(free({}, plain), { granted: 1, left: 0 }, 'a one-property stay reads its plain key, every line counts');
  });
}
