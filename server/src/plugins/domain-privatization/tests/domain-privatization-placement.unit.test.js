// specs/reservations/domain-privatization.md rules 4, 5, 6, 7, 24 — the placement of the party over the properties and the extra beds: the server's proposal,
// the refusals band by band, and the numbers the sleeping counter reads.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const placement = require('../placement');

  const property = (propertyId, name, maxGuests, maxBabies, extra = {}) => ({
    propertyId, name, maxGuests, maxBabies, occupied: true, adults: 0, children: 0, babies: 0, ...extra,
  });
  const DOMAIN = [property(1, 'Estiva', 6, 1), property(2, 'Granja', 4, 2), property(3, 'Lodge', 2, 0)];
  const by = (rows, key) => rows.map((r) => r[key]);

  test('rule 5 — the proposal fills the occupied properties in order, adults first then children, up to maxGuests', () => {
    const placed = placement.propose({ party: { adults: 8, children: 3, babies: 0 }, properties: DOMAIN });
    // composed-stay-party-per-property rule 18 — the child the fill left alone in the Lodge is swapped with two adults of Estiva.
    assert.deepEqual(by(placed, 'adults'), [4, 2, 2]);
    assert.deepEqual(by(placed, 'children'), [1, 2, 0]);
  });

  test('rule 5 — babies fill the baby beds, never more than maxBabies', () => {
    const placed = placement.propose({ party: { adults: 2, children: 0, babies: 3 }, properties: DOMAIN });
    assert.deepEqual(by(placed, 'babies'), [1, 2, 0]);
    const over = placement.propose({ party: { adults: 2, children: 0, babies: 9 }, properties: DOMAIN });
    assert.equal(by(over, 'babies').reduce((a, b) => a + b, 0), 3, 'the 3 baby beds of the domain are all there is');
  });

  test('rule 4 — a property that is only blocked holds nobody and is skipped', () => {
    const rows = [property(1, 'Estiva', 6, 1, { occupied: false }), property(2, 'Granja', 4, 2)];
    const placed = placement.propose({ party: { adults: 3, children: 0, babies: 1 }, properties: rows });
    assert.deepEqual(by(placed, 'adults'), [0, 3]);
    assert.deepEqual(by(placed, 'babies'), [0, 1]);
  });

  test('rule 5 — the people already on extra beds are placed first: the proposal keeps the rest', () => {
    const placed = placement.propose({
      party: { adults: 8, children: 0, babies: 0 }, properties: DOMAIN, extraBeds: [{ beds: 3, adults: 3, children: 0 }],
    });
    assert.deepEqual(by(placed, 'adults'), [5, 0, 0]);
  });

  test('rule 5 — a party edited after the placement moves only the difference', () => {
    const rows = [property(1, 'Estiva', 6, 1, { adults: 4 }), property(2, 'Granja', 4, 2, { adults: 3 })];
    assert.deepEqual(by(placement.propose({ party: { adults: 9, children: 0, babies: 0 }, properties: rows }), 'adults'), [6, 3], 'two more: filled from the first with room');
    assert.deepEqual(by(placement.propose({ party: { adults: 5, children: 0, babies: 0 }, properties: rows }), 'adults'), [4, 1], 'two fewer: taken off the last');
    assert.deepEqual(by(placement.propose({ party: { adults: 7, children: 0, babies: 0 }, properties: rows }), 'adults'), [4, 3], 'unchanged party: nobody moves');
  });

  test('rule 7 — a gap is refused band by band, with its reason', () => {
    const rows = [property(1, 'Estiva', 6, 1, { adults: 4, children: 1, babies: 1 })];
    const { refusals } = placement.check({ party: { adults: 6, children: 0, babies: 0 }, properties: rows });
    assert.deepEqual(refusals.map((r) => [r.field, r.code, r.message]), [
      ['adults', 'UNPLACED', '2 adultes sans couchage'],
      ['children', 'OVER_PLACED', '1 couchage enfant de trop'],
      ['babies', 'OVER_PLACED', '1 lit bébé de trop'],
    ]);
    assert.equal(placement.check({ party: { adults: 4, children: 2, babies: 0 }, properties: [property(1, 'Estiva', 6, 1, { adults: 4, children: 1 })] }).refusals[0].message, '1 enfant sans couchage');
    assert.equal(placement.check({ party: { adults: 4, children: 1, babies: 2 }, properties: [property(1, 'Estiva', 6, 2, { adults: 4, children: 1, babies: 1 })] }).refusals[0].message, '1 bébé sans lit bébé');
    assert.equal(placement.check({ party: { adults: 3, children: 1, babies: 0 }, properties: [property(1, 'Estiva', 6, 1, { adults: 5, children: 1 })] }).refusals[0].message, '2 couchages adulte de trop');
  });

  test('rule 5 — a property never takes more than maxGuests people or maxBabies baby beds', () => {
    const rows = [property(1, 'Lodge', 2, 0, { adults: 2, children: 1, babies: 1 })];
    const { refusals } = placement.check({ party: { adults: 2, children: 1, babies: 1 }, properties: rows });
    assert.deepEqual(refusals.map((r) => [r.field, r.code]), [['properties.1.adults', 'OVER_CAPACITY'], ['properties.1.babies', 'OVER_CAPACITY']]);
    assert.equal(refusals[0].message, 'Lodge : 2 personnes au plus');
    assert.equal(refusals[1].message, 'Lodge : 0 lit bébé au plus');
  });

  test('rule 4 — at least one property is occupied', () => {
    const rows = [property(1, 'Estiva', 6, 1, { occupied: false })];
    const { refusals } = placement.check({ party: { adults: 0, children: 0, babies: 0 }, properties: rows });
    assert.deepEqual(refusals.map((r) => [r.code, r.message]), [['NONE_OCCUPIED', 'Au moins un logement occupé']]);
  });

  test('rule 6 — an extra bed holds no more adults and children than beds, and no baby', () => {
    const bed = { label: 'Chambre du haut', beds: 2, adults: 2, children: 1 };
    const { refusals } = placement.check({ party: { adults: 6, children: 1, babies: 0 }, properties: [property(1, 'Estiva', 6, 1, { adults: 4 })], extraBeds: [bed] });
    assert.deepEqual(refusals.map((r) => [r.field, r.code, r.message]), [['extraBeds.0', 'OVER_CAPACITY', 'Chambre du haut : plus de personnes que de lits']]);
    assert.equal(placement.extraBedPlaced([bed]).babies, 0);
  });

  test('rule 24 — the counter reads the party and what is placed per band, with the gap as its reason', () => {
    const rows = [property(1, 'Estiva', 6, 1, { adults: 5, children: 1, babies: 1 })];
    const counter = placement.summarize({ party: { adults: 6, children: 1, babies: 1 }, properties: rows });
    assert.deepEqual(counter.adults, { party: 6, placed: 5, gapText: '1 adulte sans couchage', remedy: 'Placer dans un logement occupé ou un couchage d’appoint.' });
    assert.deepEqual(counter.children, { party: 1, placed: 1, gapText: null, remedy: null });
    assert.deepEqual(counter.babies, { party: 1, placed: 1, gapText: null, remedy: null });
  });

  test('rule 7 — the remedy follows the gap: place the unplaced, take back the surplus', () => {
    const rows = [property(1, 'Estiva', 6, 1, { adults: 3, children: 0, babies: 2 })];
    const counter = placement.summarize({ party: { adults: 2, children: 0, babies: 1 }, properties: rows });
    assert.equal(counter.adults.remedy, 'Retirer d’un logement ou d’un couchage d’appoint.');
    assert.equal(counter.babies.remedy, 'Retirer d’un logement avec lit bébé.');
    const short = placement.summarize({ party: { adults: 4, children: 0, babies: 3 }, properties: rows });
    assert.equal(short.adults.remedy, 'Placer dans un logement occupé ou un couchage d’appoint.');
    assert.equal(short.babies.remedy, 'Placer dans un logement avec lit bébé.');
  });

  test('rule 24 — the people on blocked-only properties do not count as placed', () => {
    const rows = [property(1, 'Estiva', 6, 1, { occupied: false, adults: 3 })];
    assert.equal(placement.summarize({ party: { adults: 3, children: 0, babies: 0 }, properties: rows }).adults.placed, 0);
  });
}
