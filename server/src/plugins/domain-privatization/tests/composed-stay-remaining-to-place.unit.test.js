// specs/reservations/composed-stay-party-per-property.md rules 1, 3, 4, 5, 6, 12 — « Reste à placer » at the top of the sleeping plan: the server's text and figures
// per band, the people on extra beds counted as placed, the surplus in the error tone, hidden for an empty group, the save refused while it is not 0; and the
// tile's inventory line worded as a capacity.

const test = require('node:test');
const assert = require('node:assert/strict');

const placementRules = require('../placement');
const view = require('../placementView');
const { requirePlugins } = require('../../sdk/testing');

const property = (propertyId, name, extra = {}) => ({
  propertyId, name, maxGuests: 6, maxBabies: 1, singleBeds: 2, doubleBeds: 2, occupied: true, adults: 0, children: 0, babies: 0, ...extra,
});
const party = (adults, children = 0, babies = 0) => ({ adults, children, babies });
const remainingOf = (p, rows, extraBeds = []) => view.describe({ party: p, rows, extraBeds }).summary.remaining;

test('rule 4 — « Reste à placer : 3 — 2 adultes · 1 enfant », the bands at 0 left out', () => {
  const r = remainingOf(party(4, 1), [property(1, 'Estiva', { adults: 2 })]);
  assert.deepEqual(r, {
    total: 3, adults: 2, children: 1, babies: 0, text: 'Reste à placer : 3 — 2 adultes · 1 enfant', tone: 'warning',
  });
  assert.equal(remainingOf(party(1, 0, 2), [property(1, 'Estiva')]).text, 'Reste à placer : 3 — 1 adulte · 2 bébés');
});

test('rule 4 — the people on extra beds count as placed', () => {
  const bed = { beds: 2, adults: 2, children: 0 };
  assert.equal(remainingOf(party(4), [property(1, 'Estiva', { adults: 2 })], [bed]).text, 'Tout le groupe est placé');
});

test('rule 5 — everyone placed reads « Tout le groupe est placé » in the success tone', () => {
  const r = remainingOf(party(3, 1, 1), [property(1, 'Estiva', { adults: 3, children: 1, babies: 1 })]);
  assert.deepEqual([r.text, r.tone, r.total], ['Tout le groupe est placé', 'success', 0]);
});

test('rule 5 — more people placed than the group holds reads « 2 adultes de trop » in the error tone, with the band named', () => {
  const r = remainingOf(party(3), [property(1, 'Estiva', { adults: 5 })]);
  assert.deepEqual([r.text, r.tone, r.adults], ['2 adultes de trop', 'error', -2]);
  assert.equal(remainingOf(party(2, 1), [property(1, 'Estiva', { adults: 2, children: 2 })]).text, '1 enfant de trop');
  const mixed = remainingOf(party(3, 2), [property(1, 'Estiva', { adults: 4, children: 0 })]);
  assert.deepEqual([mixed.tone, mixed.text], ['error', '1 adulte de trop · reste à placer : 2 — 2 enfants']);
});

test('rule 4 — an empty group with nobody placed has no line', () => {
  assert.equal(remainingOf(party(0), [property(1, 'Estiva')]), null);
  assert.equal(remainingOf(party(0), [property(1, 'Estiva', { adults: 1 })]).text, '1 adulte de trop');
});

test('rule 6 — the figures are the placement rules\', per band, signed', () => {
  assert.deepEqual(placementRules.remaining({ party: party(5, 1, 0), properties: [property(1, 'Estiva', { adults: 3, children: 2 })] }), { adults: 2, children: -1, babies: 0 });
});

test('rule 1 — the inventory line reads as a capacity; a property without baby beds ends at the singles', () => {
  const tile = view.describe({ party: party(2), rows: [property(1, 'Estiva', { adults: 2, doubleBeds: 4, singleBeds: 5, maxBabies: 2 })] }).tiles.properties[0];
  assert.equal(tile.inventoryText, 'Couchages possibles : 4 doubles · 5 simples · 2 lits bébé');
  assert.equal(view.describe({ party: party(2), rows: [property(1, 'Aventura', { doubleBeds: 1, singleBeds: 0, maxBabies: 0 })] }).tiles.properties[0].inventoryText, 'Couchages possibles : 1 double · 0 simple · 0 lit bébé');
});

test('rule 3 — the capacity line is the sum of the counters over the property\'s places', () => {
  const tile = view.describe({ party: party(5, 3, 1), rows: [property(1, 'Estiva', { maxGuests: 10, maxBabies: 2, adults: 5, children: 3, babies: 1 })] }).tiles.properties[0];
  assert.equal(tile.capacityText, '8 / 10 personnes · 1 / 2 bébés');
});

test('rule 2 — a property left out has no counters or bounds, only its idle text', () => {
  const tiles = view.describe({ party: party(2), rows: [property(1, 'Estiva', { adults: 2 }), property(2, 'Granja', { occupied: false })] }).tiles.properties;
  const idle = tiles.find((t) => t.propertyId === 2);
  assert.equal(idle.bounds, undefined);
  assert.equal(idle.capacityText, 'Bloqué · personne, pas de ménage');
});

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');

  fx.install();

  const row = (propertyId, extra = {}) => ({
    propertyId, occupied: true, adults: 0, children: 0, babies: 0, ...extra,
  });
  const create = (adults, rows) => devisModel.create(fx.body({
    adults, children: 0, babies: 0, startDate: fx.inDays(900), endDate: fx.inDays(902), stayComposition: { plugin: fx.ID, byHand: true, properties: rows, extraBeds: [] },
  }));

  test('rule 12 — the save is refused while people are left to place, with the per-band gap', () => {
    const refused = create(7, [row(1, { adults: 3 }), row(2, { adults: 2 })]);
    assert.notEqual(refused.status, 201);
    assert.match(JSON.stringify(refused), /2 adultes sans couchage/);
  });

  test('rule 12 — the save is refused while the group is surplus, and goes through once everyone is placed', () => {
    const over = create(3, [row(1, { adults: 3 }), row(2, { adults: 2 })]);
    assert.notEqual(over.status, 201);
    assert.match(JSON.stringify(over), /couchages? adulte de trop/);
    assert.equal(create(5, [row(1, { adults: 3 }), row(2, { adults: 2 })]).status, 201);
  });
}

test('rule 17 — the « Bébés » counter is bounded by the baby beds of the property, never by the cots typed', () => {
  const rows = [property(1, 'Lodge', { maxBabies: 2, babies: 1, babyBeds: 1 })];
  const tile = view.describe({ party: party(2, 0, 2), rows, extraBeds: [] }).tiles.properties[0];
  assert.equal(tile.bounds.babies, 2);
  assert.equal(tile.helpers.babies, null);
});

test('rule 17 — a count already above its bound keeps its value as the ceiling', () => {
  const rows = [property(1, 'Estiva', { adults: 5, typedDoubleBeds: 1, typedSingleBeds: 1 })];
  const tile = view.describe({ party: party(5), rows, extraBeds: [] }).tiles.properties[0];
  assert.equal(tile.bounds.adults, 5);
});
