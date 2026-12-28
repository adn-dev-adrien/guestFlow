// specs/platforms/grouped-listing-price-grid.md rule 13 — a fiche imported from a grouped listing carries each property's cleaning as offered: the listing's
// price already holds it, so nothing is billed on top of the platform's rent, and a re-composition never doubles the lines.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('../plugins/domain-privatization/tests/saveFixture');
  const propertyIcalModel = require('../domains/calendar/models/propertyIcalModel');
  const icalListings = require('../domains/calendar/models/icalListingsModel');
  const { globalFetch } = require('./icalFetchFixture');
  const { db } = fx;

  const CLEANING = 70;
  const compact = (iso) => iso.replace(/-/g, '');
  const origFetch = global.fetch;
  test.afterEach(() => { global.fetch = origFetch; });
  const model = propertyIcalModel.buildModel(db, { fetchImpl: globalFetch });
  let listing;
  let source;
  const sync = async (from, to) => {
    global.fetch = async () => ({ ok: true, text: async () => ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:X1', `DTSTART;VALUE=DATE:${compact(fx.inDays(from))}`, `DTEND;VALUE=DATE:${compact(fx.inDays(to))}`, 'SUMMARY:Reserved', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n') });
    return (await model.syncOne(2, source.id, listing.id)).data;
  };
  const cleaningLines = () => db.prepare(`SELECT ro.propertyId, ro.offered FROM reservation_options ro JOIN reservations r ON r.id = ro.reservationId
    WHERE r.sourceIcalEventUid = 'X1' AND ro.optionId = ? ORDER BY ro.propertyId`).all(CLEANING);

  test.before(() => {
    fx.install();
    db.prepare("INSERT INTO options (id, title, price, priceType, autoOptionType) VALUES (?, 'Ménage', 80, 'per_stay', 'cleaning')").run(CLEANING);
    db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, ?), (2, ?)').run(CLEANING, CLEANING);
    listing = icalListings.create({ name: 'La Granja XXL', leadPropertyId: 2, propertyIds: [2, 1] }).data;
    source = model.createSource(2, { platformKey: 'airbnb', url: 'http://feed.test/xxl' }, listing.id).data;
  });

  test('the imported fiche carries one offered cleaning line per property, billed nothing', async () => {
    assert.equal((await sync(200, 203)).createdCount, 1);
    assert.deepEqual(cleaningLines(), [{ propertyId: 1, offered: 1 }, { propertyId: 2, offered: 1 }]);
    const stay = db.prepare("SELECT complementAmount FROM reservations WHERE sourceIcalEventUid = 'X1'").get();
    assert.equal(Number(stay.complementAmount || 0), 0, 'nothing is left to collect for the cleaning');
  });

  test('a date change composes the fiche again without doubling the cleaning', async () => {
    assert.equal((await sync(210, 213)).updatedCount, 1);
    assert.deepEqual(cleaningLines(), [{ propertyId: 1, offered: 1 }, { propertyId: 2, offered: 1 }]);
  });
}
