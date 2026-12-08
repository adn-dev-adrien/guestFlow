// specs/reservations/composed-stay-solo-parity.md rule 5quater — the body's per-property `extraGuestSurchargeOffered` is saved with the part, bills nothing, and comes back in the
// fiche payload's composition draft (and only when set).

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../models/devisModel');
  const { reservationBlocks } = require('../../../utils/pluginReservationBlocks');
  const { db } = fx;
  fx.install();

  const withOffered = () => ({
    ...fx.FULL.stayComposition,
    properties: fx.FULL.stayComposition.properties.map((row) => (row.propertyId === 1 ? { ...row, extraGuestSurchargeOffered: true } : row)),
  });

  test('rule 5quater — an offered surcharge is stored on its property row only and read back by the fiche payload', () => {
    db.prepare('UPDATE properties SET basePriceIncludedGuests = 2, extraGuestPrice = 20, extraGuestPriceUnit = ? WHERE id = 1').run('per_night');
    const billed = devisModel.create(fx.body({ startDate: fx.inDays(200), endDate: fx.inDays(202) }));
    const offered = devisModel.create(fx.body({ startDate: fx.inDays(210), endDate: fx.inDays(212), stayComposition: withOffered() }));
    assert.ok(billed.data && offered.data, JSON.stringify([billed, offered]));
    assert.deepEqual(fx.rowsOf('privatization_properties', offered.data.id).map((r) => [r.propertyId, r.extraGuestSurchargeOffered]), [[1, 1], [2, 0]]);
    assert.deepEqual(fx.rowsOf('privatization_properties', billed.data.id).map((r) => r.extraGuestSurchargeOffered), [0, 0]);
    const full = devisModel.findById(offered.data.id);
    const draft = reservationBlocks(full)[fx.ID].stayComposition.properties;
    assert.equal(draft[0].extraGuestSurchargeOffered, true);
    assert.equal('extraGuestSurchargeOffered' in draft[1], false);
    assert.ok(devisModel.findById(billed.data.id).finalPrice > full.finalPrice, 'the offered surcharge is not billed');
  });
}
