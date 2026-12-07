// specs/reservations/composed-stay-party-per-property.md rules 18-19 — no child nor baby sleeps in a property without adults: the server's placement
// gives such a property two adults (one when the party has no more to spare); a split typed by hand is kept and its tile warns.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const placement = require('../placement');
  const { describe } = require('../placementView');

  const property = (propertyId, name, maxGuests, maxBabies, extra = {}) => ({
    propertyId, name, maxGuests, maxBabies, occupied: true, adults: 0, children: 0, babies: 0, ...extra,
  });
  const by = (rows, key) => rows.map((r) => r[key]);
  const GRANJA = () => property(1, 'Granja', 13, 3);
  const ESTIVA = () => property(2, 'Estiva', 5, 1);

  test('rule 18 — the children the fill leaves in a second property get two adults', () => {
    const placed = placement.propose({ party: { adults: 13, children: 3, babies: 0 }, properties: [GRANJA(), ESTIVA()] });
    assert.deepEqual(by(placed, 'adults'), [11, 2]);
    assert.deepEqual(by(placed, 'children'), [0, 3]);
  });

  test('rule 18 — a full property swaps its children for adults, the counts stay within the places', () => {
    const placed = placement.propose({ party: { adults: 13, children: 5, babies: 0 }, properties: [GRANJA(), ESTIVA()] });
    assert.deepEqual(by(placed, 'adults'), [11, 2]);
    assert.deepEqual(by(placed, 'children'), [2, 3]);
    placed.forEach((row, i) => assert.ok(row.adults + row.children <= [13, 5][i]));
  });

  test('rule 18 — babies alone in a property get an adult too', () => {
    const rows = [property(1, 'Estiva', 6, 1), property(2, 'Granja', 4, 2)];
    const placed = placement.propose({ party: { adults: 2, children: 0, babies: 3 }, properties: rows });
    assert.deepEqual(by(placed, 'adults'), [1, 1]);
    assert.deepEqual(by(placed, 'babies'), [1, 2]);
  });

  test('rule 18 — one adult when the party cannot spare two, none taken from a property left with minors alone', () => {
    const placed = placement.propose({ party: { adults: 3, children: 12, babies: 0 }, properties: [GRANJA(), ESTIVA()] });
    assert.deepEqual(by(placed, 'adults'), [2, 1]);
    assert.equal(by(placed, 'children').reduce((a, b) => a + b, 0), 12);
  });

  test('rule 18 — the last adult of a property stays: the other one keeps the warning', () => {
    const rows = [property(1, 'Granja', 2, 0), property(2, 'Estiva', 2, 0)];
    const placed = placement.propose({ party: { adults: 1, children: 2, babies: 0 }, properties: rows });
    assert.deepEqual(by(placed, 'adults'), [0, 1]);
  });

  test('rule 18 — a full property never swaps a child to a property left with one adult', () => {
    const rows = [property(1, 'Granja', 4, 0, { adults: 1, children: 3 }), property(2, 'Estiva', 4, 0, { adults: 2 })];
    const placed = placement.propose({ party: { adults: 3, children: 3, babies: 0 }, properties: rows });
    assert.deepEqual(by(placed, 'adults'), [1, 2]);
    assert.deepEqual(by(placed, 'children'), [3, 0]);
  });

  test('rule 19 — by hand the split stays as typed, and the tile warns', () => {
    const typed = [GRANJA(), ESTIVA()].map((row) => ({ ...row, ...(row.propertyId === 1 ? { adults: 4 } : { children: 2 }) }));
    const placed = placement.propose({ party: { adults: 4, children: 2, babies: 0 }, properties: typed, byHand: true });
    assert.deepEqual(by(placed, 'adults'), [4, 0]);
    assert.deepEqual(by(placed, 'children'), [0, 2]);
    const rows = typed.map((row, i) => ({ ...row, ...placed[i] }));
    const view = describe({ party: { adults: 4, children: 2, babies: 0 }, rows, extraBeds: [] });
    const tiles = view.tiles.properties;
    assert.equal(tiles.find((t) => t.propertyId === 2).helpers.minors, 'Enfants sans adulte');
    assert.equal(tiles.find((t) => t.propertyId === 1).helpers.minors, null);
  });

  test('rule 19 — a property with babies only and no adult reads « Bébés sans adulte »', () => {
    const rows = [{ ...GRANJA(), adults: 2 }, { ...ESTIVA(), babies: 1 }];
    const view = describe({ party: { adults: 2, children: 0, babies: 1 }, rows, extraBeds: [] });
    assert.equal(view.tiles.properties.find((t) => t.propertyId === 2).helpers.minors, 'Bébés sans adulte');
  });
}
