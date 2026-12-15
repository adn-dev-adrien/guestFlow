// specs/reservations/multi-property-stays.md rule 32 — the baby beds typed per property on a composed fiche: one per baby placed until the operator types a number,
// bounded by the cots free for the stay across the fiche's properties (specs/options/baby-bed-count-independent.md rule 8), priced from each property's own cot option, summed into the fiche's `reservations.babyBeds`,
// kept by the conversion, lowered (with a note) when the placement moves, put back by « Répartir automatiquement ». A stored NULL row reads as before.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');
  const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing');
  const placementRules = require('../placement');
  const { reservationBlocks } = require('../../../domains/settings/utils/pluginReservationBlocks');

  const { db } = fx;
  fx.install();

  // Estiva (1): 6 guests, 1 cot, 12 € a cot. Granja (2): 4 guests, 2 cots, 7 € a cot.
  const cot = db.prepare("SELECT id FROM options WHERE autoOptionType = 'baby_bed'").get().id;
  db.prepare("UPDATE options SET price = 5, priceType = 'per_stay', autoEnabled = 1 WHERE id = ?").run(cot);
  db.prepare('INSERT OR IGNORE INTO property_options (propertyId, optionId) VALUES (1, ?), (2, ?)').run(cot, cot);
  db.prepare('INSERT OR REPLACE INTO property_option_prices (propertyId, optionId, price, freeUnits) VALUES (1, ?, 12, 0), (2, ?, 7, 0)').run(cot, cot);
  db.prepare("UPDATE resources SET quantity = 6 WHERE lower(name) = 'lit bébé'").run();
  db.prepare('UPDATE properties SET maxBabies = 2 WHERE id = 2').run();

  const router = fx.registry.get(fx.ID).mounts.find((m) => m.path === '/api/privatizations').router;
  const call = (route, payload) => new Promise((resolve) => {
    const layer = router.stack.find((l) => l.route && l.route.path === route);
    layer.route.stack[0].handle({ body: payload }, { status(code) { this.code = code; return this; }, json(answer) { resolve({ status: this.code || 200, body: answer }); return this; } });
  });

  let slot = 0;
  const range = () => { slot += 5; return { startDate: fx.inDays(300 + slot), endDate: fx.inDays(302 + slot) }; };
  const composition = (rows) => ({ plugin: fx.ID, properties: rows, extraBeds: [] });
  // Estiva: 4 adults + 1 child + 1 baby; Granja: 3 adults + 1 child + 1 baby.
  const rows = (estiva = {}, granja = {}) => [
    { propertyId: 1, occupied: true, adults: 4, children: 1, babies: 1, ...estiva },
    { propertyId: 2, occupied: true, adults: 3, children: 1, babies: 1, ...granja },
  ];
  const fiche = (stayComposition, extra = {}) => fx.body({
    ...range(), adults: 7, children: 2, babies: 2, stayComposition, ...extra,
  });
  const stored = (id) => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
  const storedRows = (id) => fx.rowsOf('privatization_properties', id);
  const quoteBody = (propertyRows) => ({
    ...range(), adults: 7, children: 2, babies: 2, stayComposition: composition(propertyRows),
  });
  // The euro sign comes with non-breaking spaces.
  // composed-stay-shared-options rule 16 — the counter is the property card's: its option group carries it.
  const cotsOf = (answer, propertyId) => {
    const group = answer.optionGroups.find((g) => g.propertyId === propertyId);
    const counter = group && group.beds.cots;
    return counter ? { ...counter, helper: counter.helper.replace(/\s/g, ' ') } : null;
  };
  const cotLine = (quote, propertyId) => (quote.optionLines || []).find((l) => l.optionId === cot && l.propertyId === propertyId);
  const priced = (propertyRows) => calculateReservationQuote({
    ...fx.FULL, ...range(), propertyId: 1, db, stayComposition: composition(propertyRows), adults: 7, children: 2, babies: 2, babyBeds: 2,
    selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '', kind: 'devis',
  });

  test('rule 32 — untyped, the counter starts at one cot per baby placed and says the price', async () => {
    const { body } = await call('/quote', quoteBody(rows()));
    assert.deepEqual(cotsOf(body, 1), { value: 1, max: 6, typed: false, price: 12, helper: 'Un par bébé · 12,00 € / lit' });
    assert.equal(cotsOf(body, 2).value, 1);
    assert.equal(cotsOf(body, 2).max, 6, 'the cots free for the stay, whatever the party placed here');
  });

  test('rule 32 — the counter shows only when someone the cots could serve is placed there, and the helper says so', async () => {
    const answer = (await call('/quote', quoteBody(rows({ babies: 0, children: 0 }, { babies: 0, children: 1 })))).body;
    assert.equal(cotsOf(answer, 1), null, 'nobody under 18 here');
    assert.equal(cotsOf(answer, 2).helper, 'Aucun bébé ici · 7,00 € / lit');
    assert.equal(cotsOf(answer, 2).value, 0);
  });

  test('rule 32 — a typed number is shown as typed, with its price', async () => {
    const answer = (await call('/quote', quoteBody(rows({}, { babyBeds: 2 })))).body;
    assert.deepEqual(cotsOf(answer, 2), { value: 2, max: 6, typed: true, price: 7, helper: '7,00 € / lit · tapé à la main' });
    assert.deepEqual(answer.refusals.filter((r) => /babyBeds/.test(r.field)), []);
  });

  test('rule 32 — typed lower and higher than the babies placed, each cot line is priced at its own property\'s price', () => {
    const untyped = priced(rows());
    assert.deepEqual([cotLine(untyped, 1).quantity, cotLine(untyped, 1).unitPrice, cotLine(untyped, 2).quantity, cotLine(untyped, 2).unitPrice], [1, 12, 1, 7]);
    const lower = priced(rows({ babyBeds: 0 }));
    assert.equal(cotLine(lower, 1), undefined, 'no cot typed on Estiva: no line');
    const higher = priced(rows({}, { babyBeds: 2 }));
    assert.deepEqual([cotLine(higher, 2).quantity, cotLine(higher, 2).totalPrice, cotLine(higher, 1).quantity], [2, 14, 1], 'the child sleeps in a cot at Granja');
  });

  test('rule 32 — above the bound the quote and the save are refused on the tile, with the limit said', async () => {
    const { body } = await call('/quote', quoteBody(rows({ babyBeds: 7 })));
    assert.deepEqual(body.refusals.filter((r) => /babyBeds/.test(r.field)).map((r) => [r.field, r.message]), [['properties.1.babyBeds', '6 au plus : 6 lits bébé libres.']]);
    const refused = devisModel.create(fiche(composition(rows({ babyBeds: 7 }))));
    assert.ok(refused.refusals.some((r) => r.field === 'properties.1.babyBeds' && r.code === 'OVER_CAPACITY'), JSON.stringify(refused));
    const byStock = placementRules.check({
      party: { adults: 3, children: 0, babies: 1 },
      properties: [{ propertyId: 2, name: 'Granja', occupied: true, maxGuests: 4, maxBabies: 2, adults: 3, children: 0, babies: 1, babyBeds: 2, cotsFree: 1 }],
    });
    assert.deepEqual(byStock.refusals.map((r) => [r.field, r.message]), [['properties.2.babyBeds', '1 au plus : 1 lit bébé libre.']]);
  });

  test('rule 32 — the fiche\'s baby beds are the sum of its properties\' cots, typed or not', () => {
    const created = devisModel.create(fiche(composition(rows({}, { babyBeds: 2 }))));
    assert.equal(created.status, 201, JSON.stringify(created));
    assert.equal(stored(created.data.id).babyBeds, 3, '1 untyped (the baby) + 2 typed');
    assert.deepEqual(storedRows(created.data.id).map((r) => [r.propertyId, r.babyBeds]), [[1, null], [2, 2]]);
    // Rule 21: a property whose cots are typed at 0 holds no baby, so the babies are not on the party here.
    const none = devisModel.create(fiche(composition(rows({ babies: 0, babyBeds: 0 }, { babies: 0, babyBeds: 0 })), { babies: 0 }));
    assert.equal(stored(none.data.id).babyBeds, 0);
  });

  test('rule 32 — a stored row with no typed number keeps reading one cot per baby, and a reopened fiche carries the typed one', () => {
    const untyped = devisModel.create(fiche(composition(rows()))).data.id;
    assert.deepEqual(storedRows(untyped).map((r) => r.babyBeds), [null, null]);
    const plain = reservationBlocks(devisModel.findById(untyped))[fx.ID].stayComposition.properties;
    assert.ok(plain.every((r) => !('babyBeds' in r)), 'a stored fiche without typed cots reads exactly as before');
    assert.equal(stored(untyped).babyBeds, 2);
    const typed = devisModel.create(fiche(composition(rows({}, { babyBeds: 2 })))).data.id;
    const block = reservationBlocks(devisModel.findById(typed))[fx.ID].stayComposition.properties;
    assert.deepEqual(block.map((r) => r.babyBeds), [undefined, 2]);
  });

  test('rule 32 — the conversion keeps the typed cots', () => {
    const id = devisModel.create(fiche(composition(rows({}, { babyBeds: 2 })))).data.id;
    const converted = devisModel.convertToReservation(id);
    assert.equal(converted.ok, true, JSON.stringify(converted));
    assert.deepEqual(storedRows(converted.data.reservationId).map((r) => [r.propertyId, r.babyBeds]), [[1, null], [2, 2]]);
    assert.equal(stored(converted.data.reservationId).babyBeds, 3);
  });

  test('rule 32 — a typed number is kept when the party changes, lowered with a note when the cots free for the stay no longer cover it; a property nobody it could serve is placed in drops it', async () => {
    const asked = { ...range(), adults: 7, children: 1, babies: 1 };
    const { body } = await call('/placement', {
      ...asked,
      mode: 'multi',
      properties: [
        { propertyId: 1, occupied: true, adults: 3, children: 0, babies: 0, babyBeds: 1 },
        { propertyId: 2, occupied: true, adults: 4, children: 1, babies: 1, babyBeds: 2 },
      ],
    });
    const byId = new Map(body.placed.map((r) => [r.propertyId, r]));
    assert.equal(byId.get(2).babyBeds, 2, 'kept');
    const lowered = await call('/placement', {
      ...asked, adults: 4, children: 0, babies: 1, mode: 'multi', occupiedFixed: true, properties: [{ propertyId: 1, occupied: false }, { propertyId: 2, occupied: true, adults: 4, children: 1, babies: 1, babyBeds: 2 }],
    });
    const granja = lowered.body.placed.find((r) => r.propertyId === 2);
    assert.deepEqual([granja.children, granja.babyBeds, granja.babyBedsNote], [0, 2, null], 'the party no longer moves the count');
    const dropped = placementRules.reconcileCots([{ propertyId: 1, occupied: true, maxBabies: 1, adults: 2, children: 0, babies: 0, babyBeds: 1 }, { propertyId: 3, occupied: false, maxBabies: 2, adults: 0, children: 0, babies: 0, babyBeds: 2 }]);
    assert.deepEqual(dropped.map((r) => r.babyBeds), [null, null], 'nobody it could serve, or not occupied: the typed value is dropped');
    const clamped = placementRules.reconcileCots([{ propertyId: 2, occupied: true, maxBabies: 2, adults: 3, children: 0, babies: 1, babyBeds: 2, cotsFree: 1 }]);
    assert.deepEqual([clamped[0].babyBeds, clamped[0].babyBedsNote], [1, 'Ramené à 1 : 1 lit bébé libre.']);
  });

  test('rule 32 — a typed number on a property that no longer qualifies is dropped, never a refusal with no counter to fix it on', async () => {
    const answer = (await call('/quote', quoteBody(rows({ babies: 0, children: 0, babyBeds: 1 })))).body;
    assert.equal(cotsOf(answer, 1), null, 'no counter on Estiva: nobody under 18 is placed there');
    assert.deepEqual(answer.refusals.filter((r) => /babyBeds/.test(r.field)), []);
  });

  test('rule 32 — « Répartir automatiquement » puts every property back to one cot per baby', async () => {
    const asked = {
      ...range(), adults: 7, children: 2, babies: 2, mode: 'multi', properties: [{ propertyId: 1, occupied: true, adults: 4, children: 1, babies: 1, babyBeds: 1 }, { propertyId: 2, occupied: true, adults: 3, children: 1, babies: 1, babyBeds: 2 }], occupiedFixed: true,
    };
    const kept = (await call('/placement', asked)).body.placed.map((r) => r.babyBeds);
    assert.deepEqual(kept, [1, 2]);
    const reset = (await call('/placement', { ...asked, resetBeds: true })).body.placed.map((r) => r.babyBeds);
    assert.deepEqual(reset, [null, null]);
  });
}
