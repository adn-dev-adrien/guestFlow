// specs/options/baby-bed-count-independent.md §7 item 6 (rule 8) — a composed property bounds its typed cots by the pool's free cots.
const test = require('node:test');
const assert = require('node:assert/strict');

const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const placementRules = require('../placement');
  const placementView = require('../placementView');

  test('rule 8 — a composed property bounds the typed cots by the pool\'s free cots, not by the party placed there', () => {
    const row = {
      propertyId: 2, name: 'Granja', occupied: true, maxGuests: 4, maxBabies: 2, adults: 3, children: 0, babies: 1, babyBeds: 2, cotsFree: 3,
    };
    assert.equal(placementRules.cotBound(row), 3, 'one baby here may type two, three at most');
    assert.deepEqual(placementRules.check({ party: { adults: 3, children: 0, babies: 1 }, properties: [row] }).refusals, []);
    const over = placementRules.check({ party: { adults: 3, children: 0, babies: 1 }, properties: [{ ...row, babyBeds: 4 }] });
    assert.deepEqual(over.refusals.map((r) => [r.field, r.message]), [['properties.2.babyBeds', '3 au plus : 3 lits bébé libres.']]);
    assert.equal(placementView.cotsOf(row).max, 3);
    assert.equal(placementRules.cotBound({ ...row, babies: 0, children: 0 }), 0, 'the counter still needs a baby or a child placed there');
    assert.equal(placementRules.cotBound({ ...row, maxBabies: 0 }), 0, 'and a property that has cots');
    assert.equal('max' in placementView.cotsOf({ ...row, cotsFree: null }), false, 'no dates, no bound');
    assert.equal(placementRules.cotLimitText({ cotsFree: 0 }), 'aucun lit bébé libre');
  });
}
