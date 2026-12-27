// specs/platforms/grouped-platform-listings.md rules 10, 11, 13 — a listing's events are judged against every property of the listing; matching never crosses the lead's own calendars.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('../plugins/domain-privatization/tests/saveFixture');
  const propertyIcalModel = require('../domains/calendar/models/propertyIcalModel');
  const icalListings = require('../domains/calendar/models/icalListingsModel');
  const { globalFetch } = require('./icalFetchFixture');
  const { db } = fx;

  const compact = (iso) => iso.replace(/-/g, '');
  const feed = (events) => ['BEGIN:VCALENDAR', ...events.flatMap((e) => ['BEGIN:VEVENT', `UID:${e.uid}`, `DTSTART;VALUE=DATE:${compact(e.start)}`, `DTEND;VALUE=DATE:${compact(e.end)}`, `SUMMARY:${e.summary || 'Reserved'}`, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
  const stub = (events) => { global.fetch = async () => ({ ok: true, text: async () => feed(events) }); };
  const origFetch = global.fetch;
  test.afterEach(() => { global.fetch = origFetch; });

  const model = propertyIcalModel.buildModel(db, { fetchImpl: globalFetch });
  let listing;
  let source;
  let ownSource;
  const stayOf = (uid) => db.prepare('SELECT * FROM reservations WHERE sourceIcalEventUid = ? AND kind = \'reservation\'').get(uid);
  const syncListing = async (events) => { stub(events); return (await model.syncOne(2, source.id, listing.id)).data; };
  const plainStay = (propertyId, start, end) => db.prepare(`INSERT INTO reservations (propertyId, clientId, startDate, endDate, adults, checkInTime, checkOutTime, kind, platform)
    VALUES (?, 1, ?, ?, 2, '15:00', '10:00', 'reservation', 'direct')`).run(propertyId, start, end).lastInsertRowid;

  test.before(() => {
    fx.install();
    db.prepare("INSERT OR IGNORE INTO properties (id, name, maxGuests, maxBabies, defaultCheckIn, defaultCheckOut) VALUES (3, 'Billard', 6, 0, '16:00', '10:00')").run();
    db.prepare('INSERT OR IGNORE INTO pricing_rules (id, propertyId, pricePerNight, dateRanges) VALUES (3, 3, 80, ?)').run(JSON.stringify([{ startDate: fx.inDays(-365), endDate: fx.inDays(730) }]));
    listing = icalListings.create({ name: 'Granja & dépendances', leadPropertyId: 2, propertyIds: [1, 2, 3] }).data;
    source = model.createSource(2, { platformKey: 'airbnb', url: 'http://feed.test/listing' }, listing.id).data;
    ownSource = model.createSource(2, { platformKey: 'airbnb', url: 'http://feed.test/own' }).data;
  });

  test('rule 10 — a stay on another property of the listing flags the new fiche in conflict, never drops it', async () => {
    plainStay(1, fx.inDays(300), fx.inDays(304));
    const result = await syncListing([{ uid: 'C1', start: fx.inDays(302), end: fx.inDays(306) }]);
    assert.equal(result.createdCount, 1);
    assert.equal(result.conflictReservationIds.length, 1);
    assert.ok(stayOf('C1').bookingConflictAt);
  });

  test('rule 10 — what another fiche holds on a member flags it too', async () => {
    const res = fx.fakeRes();
    require('../domains/reservations/controllers/reservationsController').create({ body: fx.body({ startDate: fx.inDays(320), endDate: fx.inDays(323) }), user: { email: 'a@example.test' }, query: {} }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const result = await syncListing([{ uid: 'C1', start: fx.inDays(302), end: fx.inDays(306) }, { uid: 'C2', start: fx.inDays(322), end: fx.inDays(325) }]);
    assert.equal(result.createdCount, 1);
    assert.ok(stayOf('C2').bookingConflictAt);
  });

  test('rule 10 — a closure of any member flags a stay partly on it; an event wholly inside it is its echo and is skipped', async () => {
    db.prepare("INSERT INTO establishment_closures (propertyId, label, startDate, endDate) VALUES (3, 'Travaux', ?, ?)").run(fx.inDays(340), fx.inDays(346));
    const result = await syncListing([
      { uid: 'C1', start: fx.inDays(302), end: fx.inDays(306) }, { uid: 'C2', start: fx.inDays(322), end: fx.inDays(325) },
      { uid: 'C3', start: fx.inDays(344), end: fx.inDays(348) }, { uid: 'C4', start: fx.inDays(341), end: fx.inDays(343) },
    ]);
    assert.equal(result.skippedClosureCount, 1);
    assert.ok(stayOf('C3').bookingConflictAt);
    assert.equal(stayOf('C4'), undefined);
  });

  test('rule 11 — the same booking on the lead\'s own calendar is another fiche, never paired with the listing\'s', async () => {
    const start = fx.inDays(400);
    const end = fx.inDays(402);
    await syncListing([{ uid: 'D1', start, end, summary: 'Jean Dupont' }]);
    stub([{ uid: 'OWN1', start, end, summary: 'Jean Dupont' }]);
    const result = (await model.syncOne(2, ownSource.id)).data;
    assert.equal(result.createdCount, 1);
    assert.equal(result.takenOverCount, 0);
    assert.notEqual(stayOf('OWN1').id, stayOf('D1').id);
    assert.ok(stayOf('OWN1').bookingConflictAt, 'the own calendar\'s stay is judged against the listing\'s fiche');
  });

  test('rule 13 — a locked listing stay moves by itself only onto nights free on every property', async () => {
    const start = fx.inDays(500);
    const end = fx.inDays(502);
    await syncListing([{ uid: 'E1', start, end }]);
    db.prepare('UPDATE reservations SET icalSyncLocked = 1 WHERE sourceIcalEventUid = ?').run('E1');
    plainStay(3, fx.inDays(510), fx.inDays(512));
    const busy = await syncListing([{ uid: 'E1', start: fx.inDays(510), end: fx.inDays(512) }]);
    assert.equal(busy.lockedCount, 1);
    assert.equal(stayOf('E1').startDate, start);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM ical_date_drift_alerts WHERE reservationId = ? AND acknowledgedAt IS NULL').get(stayOf('E1').id).n, 1);
    const free = await syncListing([{ uid: 'E1', start: fx.inDays(520), end: fx.inDays(522) }]);
    assert.equal(free.updatedCount, 1);
    assert.equal(stayOf('E1').startDate, fx.inDays(520));
  });
}
