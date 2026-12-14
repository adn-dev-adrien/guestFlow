// specs/reservations/composed-stay-shared-options.md rules 12-15 — the doubles and singles of a composed stay are typed per property: the server suggests them for the people
// placed there (within the property's inventory), keeps (lowered) what was typed, refuses a count above the inventory, and the fiche's own counts are the sum — which the laundry reads.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization', 'linen'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');
  const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing');

  const { db } = fx;
  fx.install();

  const [ESTIVA, GRANJA] = [1, 2];
  db.prepare('UPDATE properties SET doubleBeds = 3, singleBeds = 2 WHERE id = ?').run(ESTIVA);
  db.prepare('UPDATE properties SET doubleBeds = 1, singleBeds = 2 WHERE id = ?').run(GRANJA);
  const LINEN = Number(db.prepare("INSERT INTO options (title, priceType, price, countsAsBedLinen) VALUES ('Linge de lit', 'per_person', 10, 1)").run().lastInsertRowid);
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?), (?, ?)').run(ESTIVA, LINEN, GRANJA, LINEN);

  const rows = (estiva = {}, granja = {}) => [
    { propertyId: ESTIVA, occupied: true, adults: 5, children: 1, babies: 0, ...estiva },
    { propertyId: GRANJA, occupied: true, adults: 3, children: 1, babies: 0, ...granja },
  ];
  const compositionOf = (properties) => ({ plugin: fx.ID, mode: 'multi', properties, extraBeds: [] });
  const quoteOf = (properties) => calculateReservationQuote({
    db, propertyId: ESTIVA, startDate: fx.inDays(90), endDate: fx.inDays(92), adults: 8, children: 2, babies: 0, platform: 'direct', kind: 'devis',
    selectedOptions: [], customOptions: [], selectedResources: [], stayComposition: compositionOf(properties),
  });
  const bedsOf = (quote, propertyId) => quote.composition.optionGroups.find((g) => g.propertyId === propertyId).beds;

  test('rule 13 — the starting counts are the server\'s suggestion for the people placed there, within the inventory', () => {
    const beds = bedsOf(quoteOf(rows()), ESTIVA);
    assert.deepEqual([beds.doubleBeds, beds.singleBeds, beds.typed, beds.suggestedFor, beds.maxDoubleBeds, beds.maxSingleBeds], [3, 1, false, 6, 3, 2]);
    assert.deepEqual(beds.suggested, { doubleBeds: 3, singleBeds: 1 });
    assert.equal(beds.note, undefined, '3 doubles and a single hold the 6 people');
  });

  test('rule 13 — a typed number is kept; above the inventory it is lowered; a warning counts the people without a bed', () => {
    const typed = bedsOf(quoteOf(rows({ doubleBeds: 1, singleBeds: 0 })), ESTIVA);
    assert.deepEqual([typed.doubleBeds, typed.singleBeds, typed.typed, typed.note], [1, 0, true, '4 personnes sans lit.']);
    const lowered = bedsOf(quoteOf(rows({ doubleBeds: 9 })), ESTIVA);
    assert.equal(lowered.doubleBeds, 3);
    assert.equal(bedsOf(quoteOf(rows({ doubleBeds: 9 })), GRANJA).typed, false, 'the other property follows its placement');
  });

  test('rule 12 — a count above the inventory (or not a whole number) is refused on the field', () => {
    const refused = devisModel.create(fx.body({ stayComposition: { ...fx.FULL.stayComposition, properties: [{ ...fx.FULL.stayComposition.properties[0], doubleBeds: 4 }, fx.FULL.stayComposition.properties[1]] } }));
    assert.ok(!refused.ok);
    const detail = JSON.stringify(refused);
    assert.match(detail, /properties\.1\.doubleBeds/);
    assert.match(detail, /3 au plus : 3 lits doubles dans ce logement\./);
  });

  test('rules 14, 15 — typed counts are stored per property (null = suggestion); the fiche\'s counts are the sum over the properties whose linen line is on', () => {
    const body = fx.body({
      startDate: fx.inDays(100),
      endDate: fx.inDays(102),
      stayComposition: { ...fx.FULL.stayComposition, properties: [{ ...fx.FULL.stayComposition.properties[0], doubleBeds: 3, singleBeds: 1 }, fx.FULL.stayComposition.properties[1]] },
    });
    const res = fx.fakeRes();
    reservationsController.create({ body, user: { email: 'admin@example.test' }, query: {} }, res);
    const id = res.body.id || (res.body.data && res.body.data.id);
    assert.ok(id, JSON.stringify(res.body));
    const stored = db.prepare('SELECT propertyId, doubleBeds, singleBeds FROM privatization_properties WHERE reservationId = ? ORDER BY propertyId').all(id);
    assert.deepEqual(stored, [{ propertyId: ESTIVA, doubleBeds: 3, singleBeds: 1 }, { propertyId: GRANJA, doubleBeds: null, singleBeds: null }]);
    const linenProperties = db.prepare('SELECT propertyId FROM reservation_options WHERE reservationId = ? AND optionId = ?').all(id, LINEN).map((r) => r.propertyId);
    assert.deepEqual(linenProperties.sort(), [ESTIVA, GRANJA], 'the linen is mandatory on both');
    const row = db.prepare('SELECT doubleBeds, singleBeds FROM reservations WHERE id = ?').get(id);
    // Estiva typed 3 + 1 (rule 21: seven places hold its six people); Granja suggested for 4 people on 1 double + 2 singles: 1 double, 2 singles.
    assert.deepEqual([row.doubleBeds, row.singleBeds], [4, 3]);
  });

  test('rule 15 — the laundry counts a composed stay with no change of its own', () => {
    const { buildModel } = require('../../linen/laundryModel');
    const id = db.prepare('SELECT MAX(id) AS id FROM reservations WHERE kind = ?').get('reservation').id;
    const { endDate } = db.prepare('SELECT endDate FROM reservations WHERE id = ?').get(id);
    const dayBefore = new Date(`${endDate}T00:00:00Z`);
    dayBefore.setUTCDate(dayBefore.getUTCDate() - 1);
    const drop = buildModel(db).dropOffForWindow(dayBefore.toISOString().slice(0, 10), endDate);
    assert.deepEqual([drop.doubleBeds, drop.singleBeds], [4, 3]);
  });
}
