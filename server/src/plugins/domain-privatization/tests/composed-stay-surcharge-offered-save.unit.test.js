// specs/reservations/composed-stay-solo-parity.md rule 5quater — the body's per-property `extraGuestSurchargeOffered` is saved with the part, bills nothing, and comes back in the
// fiche payload's composition draft (and only when set). Rule 5 — a saved fiche whose prices are locked replays its stored nights, the surcharge following the people placed.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');
  const { reservationBlocks } = require('../../../domains/settings/utils/pluginReservationBlocks');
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

  test('rule 5 — a locked saved fiche replays its stored nights; the surcharge follows the people placed at the time of the quote', () => {
    const { calculateReservationQuote } = require('../../../domains/pricing/utils/pricing');
    db.prepare('UPDATE properties SET basePriceIncludedGuests = 2, extraGuestPrice = 20, extraGuestPriceUnit = ? WHERE id = 1').run('per_night');
    const created = devisModel.create(fx.body({ startDate: fx.inDays(230), endDate: fx.inDays(232) }));
    const id = created.data.id;
    const stored = devisModel.findById(id);
    const quote = (adultsAtEstiva, extra = {}) => calculateReservationQuote({
      db, propertyId: 1, bookingId: id, startDate: stored.startDate, endDate: stored.endDate, checkInTime: '16:00', checkOutTime: '10:00', adults: adultsAtEstiva + 3, children: 0, babies: 0,
      selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '', kind: 'devis',
      lockedNightlyBreakdown: [{ date: stored.startDate, price: 1 }],
      stayComposition: { plugin: fx.ID, mode: 'privatization', properties: [{ propertyId: 1, occupied: true, adults: adultsAtEstiva }, { propertyId: 2, occupied: true, adults: 3 }], extraBeds: [] },
      ...extra,
    });
    const before = quote(5);
    db.prepare('UPDATE pricing_rules SET pricePerNight = 900').run();
    const after = quote(5);
    const nightsOf = (q) => q.composition.lines.filter((l) => l.kind === 'property').map((l) => l.amount);
    assert.deepEqual(nightsOf(after), nightsOf(before), 'the stored nights are replayed, not the new tariff');
    const more = quote(6);
    const surchargeOf = (q) => q.composition.lines.find((l) => l.kind === 'extraGuests').amount;
    assert.ok(surchargeOf(more) > surchargeOf(after), 'one more person placed: a larger surcharge');
  });
}
