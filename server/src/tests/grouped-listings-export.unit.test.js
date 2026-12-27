// specs/platforms/grouped-platform-listings.md rules 23-25 — the listing's calendar is taken whenever any member is, with a property feed's privacy; each member's feed publishes the fiche.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('../plugins/domain-privatization/tests/saveFixture');
  const icalModel = require('../domains/calendar/models/icalModel');
  const icalListings = require('../domains/calendar/models/icalListingsModel');
  const reservationsController = require('../domains/reservations/controllers/reservationsController');
  const reservationsModel = require('../domains/reservations/models/reservationsModel');
  const { db } = fx;

  const feedModel = icalModel.buildModel(db);
  const events = (ics) => ics.split('BEGIN:VEVENT').slice(1).map((e) => ({
    uid: /UID:(.+)/.exec(e)[1].trim(), start: /DTSTART;VALUE=DATE:(\d+)/.exec(e)[1], end: /DTEND;VALUE=DATE:(\d+)/.exec(e)[1], summary: /SUMMARY:(.+)/.exec(e)[1].trim(),
  }));
  const compact = (iso) => iso.replace(/-/g, '');
  let listing;
  let ficheId;
  test.before(() => {
    fx.install();
    db.prepare("INSERT OR IGNORE INTO properties (id, name, maxGuests, maxBabies, defaultCheckIn, defaultCheckOut) VALUES (3, 'Billard', 6, 0, '16:00', '10:00')").run();
    db.prepare('INSERT OR IGNORE INTO pricing_rules (id, propertyId, pricePerNight, dateRanges) VALUES (3, 3, 80, ?)').run(JSON.stringify([{ startDate: fx.inDays(-365), endDate: fx.inDays(730) }]));
    listing = icalListings.create({ name: 'Granja & dépendances', leadPropertyId: 2, propertyIds: [1, 2, 3] }).data;
  });

  test('rule 24 — a stay of one member alone publishes the listing as taken, once, with the privacy of a property feed', () => {
    db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, adults, checkInTime, checkOutTime, kind, platform)
      VALUES (3, 1, ?, ?, 2, '15:00', '10:00', 'reservation', 'direct')`).run(fx.inDays(100), fx.inDays(103));
    const ics = feedModel.exportListing(listing.id);
    const list = events(ics);
    assert.equal(list.length, 1);
    assert.equal(list[0].start, compact(fx.inDays(100)));
    assert.equal(list[0].summary, 'Réservé');
    assert.match(ics, /X-WR-CALNAME:Granja & dépendances/);
    assert.ok(!/Lina|Exemple|lina@/.test(ics));
  });

  test('rules 24, 12 — the listing\'s own fiche and its holds are one event; every member\'s own feed publishes the fiche', () => {
    const res = fx.fakeRes();
    reservationsController.create({ body: fx.body({ startDate: fx.inDays(200), endDate: fx.inDays(203) }), user: { email: 'a@example.test' }, query: {} }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    ficheId = res.body.id;
    const taken = events(feedModel.exportListing(listing.id)).filter((e) => e.start === compact(fx.inDays(200)));
    assert.equal(taken.length, 1);
    [1, 2].forEach((propertyId) => {
      assert.ok(events(feedModel.exportProperty(propertyId)).some((e) => e.start === compact(fx.inDays(200))), `property ${propertyId}`);
    });
  });

  test('rule 24 — a closure of a member is published, once', () => {
    db.prepare("INSERT INTO establishment_closures (propertyId, label, startDate, endDate) VALUES (3, 'Travaux', ?, ?)").run(fx.inDays(300), fx.inDays(305));
    const closed = events(feedModel.exportListing(listing.id)).filter((e) => e.uid.startsWith('closure-'));
    assert.equal(closed.length, 1);
    assert.equal(closed[0].start, compact(fx.inDays(300)));
  });

  test('rule 25 — serving the listing refreshes each member\'s snapshot, so a range that leaves it leaves a tombstone', () => {
    feedModel.exportListing(listing.id);
    assert.ok(db.prepare('SELECT 1 FROM ical_export_ranges WHERE propertyId = 1 AND startDate = ?').get(fx.inDays(200)), 'the annexe holds the fiche in its snapshot');
    db.prepare("UPDATE reservations SET kind = 'cancelled' WHERE id = ?").run(ficheId);
    feedModel.exportListing(listing.id);
    assert.ok(db.prepare('SELECT 1 FROM ical_export_tombstones WHERE propertyId = 1 AND startDate = ?').get(fx.inDays(200)));
    assert.ok(!events(feedModel.exportListing(listing.id)).some((e) => e.start === compact(fx.inDays(200))));
  });

  test('rule 23 — the fiche says which listing it comes from, null otherwise', () => {
    const source = db.prepare("INSERT INTO ical_sources (propertyId, name, url, platformKey, platformLabel, listingId) VALUES (2, 'Airbnb', 'http://x.test/a', 'airbnb', 'Airbnb', ?)").run(listing.id).lastInsertRowid;
    const imported = db.prepare("INSERT INTO reservations (propertyId, clientId, startDate, endDate, adults, kind, sourceType, sourceIcalSourceId) VALUES (2, 1, ?, ?, 2, 'reservation', 'ical', ?)").run(fx.inDays(400), fx.inDays(402), source).lastInsertRowid;
    assert.deepEqual(reservationsModel.getByIdWithDetails(Number(imported)).icalListing, { id: listing.id, name: 'Granja & dépendances' });
    assert.equal(reservationsModel.getByIdWithDetails(Number(ficheId)).icalListing, null);
  });

  test('rule 24 — a link that is neither a property\'s nor a listing\'s is unknown; a listing link is found by its token', () => {
    assert.equal(feedModel.findListingIdByToken(icalListings.tokenOf(listing.id)), listing.id);
    assert.equal(feedModel.findListingIdByToken('nope'), null);
    assert.equal(feedModel.findPropertyIdByToken(icalListings.tokenOf(listing.id)), null);
    const regenerated = icalListings.regenerateToken(listing.id);
    assert.equal(feedModel.findListingIdByToken(regenerated), listing.id);
  });
}
