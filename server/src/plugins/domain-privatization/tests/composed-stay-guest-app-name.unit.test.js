// specs/reservations/composed-stay-guest-lifecycle.md rules 1, 2 — the guest app of a composed stay is the lead property's, named as the stay: the header (session, /me, /lodging),
// the staff's order notification and the order promise say « Le domaine » (privatization) or « La Granja et L'Estiva » (multi) — never the lead property alone. A one-property
// stay keeps its lodging's name.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization', 'guest-app'])) {
  const {
    LEAD, seedStay, addOption, sell, privatization, withOrdering,
  } = require('./composedStayGuestFixture');
  const arrivalTimeChange = require('../../../domains/reservations/utils/arrivalTimeChange');
  const orderLabels = require('../../guest-app/orderLabels');

  const FAGOT = addOption({ id: 911, title: 'Fagot de bois', priceType: 'per_stay', price: 12 });
  sell('option', FAGOT, { maxQuantity: 20 });
  const wood = { lines: [{ kind: 'option', id: FAGOT, quantity: 1 }], payment: 'note' };
  const settled = () => new Promise((resolve) => setImmediate(resolve));

  test('rule 2 — the composer\'s name, capitalised for a title and contracted after a preposition, in both languages', () => {
    const estate = privatization();
    assert.deepEqual(arrivalTimeChange.composedStayName(estate, 'fr'), { name: 'Le domaine', to: 'au domaine' });
    assert.deepEqual(arrivalTimeChange.composedStayName(estate, 'en'), { name: 'The estate', to: 'the estate' });
    const multi = privatization({ mode: 'multi' });
    assert.deepEqual(arrivalTimeChange.composedStayName(multi, 'fr'), { name: 'La Granja et L\'Estiva', to: 'à La Granja et L\'Estiva' });
    assert.equal(arrivalTimeChange.stayName(estate, 'fr'), 'Le domaine', 'the arrival-time notification');
    assert.equal(arrivalTimeChange.composedStayName(seedStay({ propertyId: LEAD }), 'fr'), null, 'a one-property stay is named by its lodging');
  });

  test('rule 2 — /me and /lodging name a privatization « Le domaine », and the house stays the lead\'s', async () => {
    const id = privatization();
    await withOrdering(id, async ({ call }) => {
      const me = await call('GET', '/public/v1/guest/me');
      assert.equal(me.status, 200, JSON.stringify(me.body));
      assert.equal(me.body.data.lodging.name, 'Le domaine');
      assert.equal(me.body.data.lodging.id, LEAD, 'the house is the lead property\'s');
      const lodging = await call('GET', '/public/v1/guest/lodging');
      assert.equal(lodging.body.data.name, 'Le domaine');
    });
  });

  test('rule 2 — a multi stay is named by its properties, in English too; a one-property stay keeps its lodging\'s name', async () => {
    const multi = privatization({ mode: 'multi' });
    await withOrdering(multi, async ({ call }) => {
      assert.equal((await call('GET', '/public/v1/guest/me?lang=en')).body.data.lodging.name, 'La Granja and L\'Estiva');
    });
    const plain = seedStay({ propertyId: LEAD });
    await withOrdering(plain, async ({ call }) => {
      assert.equal((await call('GET', '/public/v1/guest/me')).body.data.lodging.name, 'La Granja');
      assert.equal((await call('GET', '/public/v1/guest/lodging')).body.data.name, 'La Granja');
    });
  });

  test('rule 2 — the staff\'s order notification opens with the stay\'s name; a one-property stay with its lodging\'s', async () => {
    const id = privatization();
    await withOrdering(id, async ({ call, pushes }) => {
      assert.equal((await call('POST', '/public/v1/guest/orders', wood)).status, 200);
      await settled();
      assert.match(pushes.at(-1).payload.body, /^Le domaine · /);
    });
    const plain = seedStay({ propertyId: LEAD });
    await withOrdering(plain, async ({ call, pushes }) => {
      assert.equal((await call('POST', '/public/v1/guest/orders', wood)).status, 200);
      await settled();
      assert.match(pushes.at(-1).payload.body, /^La Granja · /);
    });
  });

  test('rule 2 — the promise of a delivery reads « Livrée au domaine » / « Delivered to the estate »; a lodging keeps « à La Granja »', () => {
    const order = { status: 'confirmed', deliverAt: '2099-01-05T08:00:00.000Z', lines: [{ kind: 'option', needsStaff: true }] };
    const now = new Date('2099-01-05T06:00:00.000Z');
    const promise = (over) => orderLabels.promiseOf(order, { now, ...over }).promise;
    assert.match(promise({ lodging: 'Le domaine', lodgingTo: 'au domaine' }), /^Livrée au domaine /);
    assert.match(promise({ lodging: 'The estate', lodgingTo: 'the estate', lang: 'en' }), /^Delivered to the estate /);
    assert.match(promise({ lodging: 'La Granja et L\'Estiva', lodgingTo: 'à La Granja et L\'Estiva' }), /^Livrée à La Granja et L'Estiva /);
    assert.match(promise({ lodging: 'La Granja' }), /^Livrée à La Granja /);
  });
}
