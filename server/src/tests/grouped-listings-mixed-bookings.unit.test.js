// specs/platforms/grouped-platform-listings.md rules 8-12, 24 — the house sold alone and inside a grouped listing (« La Granja XXL »: the house and its
// annexe): the house is taken in both cases, the annexe only by the grouped listing, and no pair of bookings can both stand unnoticed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('../plugins/domain-privatization/tests/saveFixture');
  const propertyIcalModel = require('../domains/calendar/models/propertyIcalModel');
  const icalModel = require('../domains/calendar/models/icalModel');
  const icalListings = require('../domains/calendar/models/icalListingsModel');
  const reservationsController = require('../domains/reservations/controllers/reservationsController');
  const { globalFetch } = require('./icalFetchFixture');
  const { db } = fx;

  const HOUSE = 2;
  const ANNEXE = 1;
  const compact = (iso) => iso.replace(/-/g, '');
  const feed = (events) => ['BEGIN:VCALENDAR', ...events.flatMap((e) => ['BEGIN:VEVENT', `UID:${e.uid}`, `DTSTART;VALUE=DATE:${compact(e.start)}`, `DTEND;VALUE=DATE:${compact(e.end)}`, 'SUMMARY:Reserved', 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
  const origFetch = global.fetch;
  test.afterEach(() => { global.fetch = origFetch; });

  const model = propertyIcalModel.buildModel(db, { fetchImpl: globalFetch });
  const feeds = icalModel.buildModel(db);
  let listing;
  let listingSource;
  let houseSource;
  const sync = async (source, listingId, events) => {
    global.fetch = async () => ({ ok: true, text: async () => feed(events) });
    return (await model.syncOne(HOUSE, source.id, listingId)).data;
  };
  const taken = (ics, day) => ics.includes(`DTSTART;VALUE=DATE:${compact(fx.inDays(day))}`);
  const stayOf = (uid) => db.prepare("SELECT * FROM reservations WHERE sourceIcalEventUid = ? AND kind = 'reservation'").get(uid);
  const typed = (propertyId, from, to) => {
    const res = fx.fakeRes();
    reservationsController.create({
      body: { clientId: 1, propertyId, startDate: fx.inDays(from), endDate: fx.inDays(to), platform: 'direct', adults: 2, children: 0, babies: 0 },
      user: { email: 'a@example.test' },
      query: {},
    }, res);
    return res;
  };

  test.before(() => {
    fx.install();
    listing = icalListings.create({ name: 'La Granja XXL', leadPropertyId: HOUSE, propertyIds: [HOUSE, ANNEXE] }).data;
    listingSource = model.createSource(HOUSE, { platformKey: 'airbnb', url: 'http://feed.test/xxl' }, listing.id).data;
    houseSource = model.createSource(HOUSE, { platformKey: 'airbnb', url: 'http://feed.test/house' }).data;
  });

  test('the house booked alone takes the house and closes the grouped listing; the annexe stays free', async () => {
    const result = await sync(houseSource, undefined, [{ uid: 'HOUSE-1', start: fx.inDays(100), end: fx.inDays(103) }]);
    assert.equal(result.createdCount, 1, JSON.stringify(result));
    assert.equal(stayOf('HOUSE-1').propertyId, HOUSE);
    assert.ok(taken(feeds.exportProperty(HOUSE), 100), 'the house is taken');
    assert.ok(taken(feeds.exportListing(listing.id), 100), 'the grouped listing is closed');
    assert.ok(!taken(feeds.exportProperty(ANNEXE), 100), 'the annexe is not taken');
    assert.equal(typed(ANNEXE, 100, 103).statusCode, 200, 'the annexe can still be let on its own');
  });

  test('the grouped listing booked takes the house and the annexe', async () => {
    const result = await sync(listingSource, listing.id, [{ uid: 'XXL-1', start: fx.inDays(200), end: fx.inDays(203) }]);
    assert.equal(result.createdCount, 1, JSON.stringify(result));
    assert.equal(stayOf('XXL-1').bookingConflictAt, null);
    assert.ok(taken(feeds.exportProperty(HOUSE), 200), 'the house is taken');
    assert.ok(taken(feeds.exportProperty(ANNEXE), 200), 'the annexe is taken');
    assert.ok(taken(feeds.exportListing(listing.id), 200), 'the grouped listing is taken');
    assert.notEqual(typed(HOUSE, 201, 204).statusCode, 200, 'a fiche typed on the house over these nights is refused');
    assert.notEqual(typed(ANNEXE, 199, 201).statusCode, 200, 'a fiche typed on the annexe over these nights is refused');
  });

  test('the annexe taken alone closes the grouped listing and leaves the house on sale', () => {
    assert.equal(typed(ANNEXE, 300, 303).statusCode, 200);
    assert.ok(taken(feeds.exportListing(listing.id), 300), 'the grouped listing is closed');
    assert.ok(!taken(feeds.exportProperty(HOUSE), 300), 'the house is still on sale');
    assert.equal(typed(HOUSE, 300, 303).statusCode, 200, 'the house can be booked alone beside the annexe');
  });

  test('the grouped listing sold over a house booking before the calendars met is kept and flagged, never dropped', async () => {
    const result = await sync(listingSource, listing.id, [
      { uid: 'XXL-1', start: fx.inDays(200), end: fx.inDays(203) },
      { uid: 'XXL-2', start: fx.inDays(101), end: fx.inDays(104) },
    ]);
    assert.equal(result.createdCount, 1, JSON.stringify(result));
    assert.ok(stayOf('XXL-2').bookingConflictAt, 'the double sale is flagged');
  });

  test('the house sold alone over a grouped-listing stay before the calendars met is kept and flagged, never dropped', async () => {
    const result = await sync(houseSource, undefined, [
      { uid: 'HOUSE-1', start: fx.inDays(100), end: fx.inDays(103) },
      { uid: 'HOUSE-2', start: fx.inDays(202), end: fx.inDays(205) },
    ]);
    assert.equal(result.createdCount, 1, JSON.stringify(result));
    assert.ok(stayOf('HOUSE-2').bookingConflictAt, 'the double sale is flagged');
  });
}
