// specs/platforms/grouped-platform-listings.md rules 7-10, 12 — a booking of a grouped listing's calendar becomes the composed fiche of the listing, pristine, holding every member.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('../plugins/domain-privatization/tests/saveFixture');
  const propertyIcalModel = require('../domains/calendar/models/propertyIcalModel');
  const icalListings = require('../domains/calendar/models/icalListingsModel');
  const { heldStays, EVER } = require('../domains/catalogue/utils/stayHolds');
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
  test.before(() => {
    fx.install();
    db.prepare("INSERT OR IGNORE INTO properties (id, name, maxGuests, maxBabies, defaultCheckIn, defaultCheckOut) VALUES (3, 'Billard', 6, 0, '16:00', '10:00')").run();
    db.prepare('INSERT OR IGNORE INTO pricing_rules (id, propertyId, pricePerNight, dateRanges) VALUES (3, 3, 80, ?)').run(JSON.stringify([{ startDate: fx.inDays(-365), endDate: fx.inDays(730) }]));
    listing = icalListings.create({ name: 'Granja & dépendances', leadPropertyId: 2, propertyIds: [1, 2, 3] }).data;
    source = model.createSource(2, { platformKey: 'airbnb', url: 'http://feed.test/ical' }, listing.id).data;
  });

  test('rule 8 — a new event becomes a composed fiche of every property, filed under the lead, with the feed party placed', async () => {
    const start = fx.inDays(120);
    const end = fx.inDays(123);
    stub([{ uid: 'L1', start, end }]);
    const result = await model.syncOne(2, source.id, listing.id);
    assert.equal(result.data.createdCount, 1, JSON.stringify(result));
    const stay = db.prepare('SELECT * FROM reservations WHERE sourceIcalSourceId = ?').get(source.id);
    assert.equal(stay.propertyId, 2);
    assert.equal(stay.kind, 'reservation');
    const composition = db.prepare('SELECT mode FROM privatizations WHERE reservationId = ?').get(stay.id);
    assert.equal(composition.mode, 'multi');
    const rows = db.prepare('SELECT propertyId, occupied FROM privatization_properties WHERE reservationId = ? ORDER BY propertyId').all(stay.id);
    assert.deepEqual(rows.map((r) => r.propertyId), [1, 2, 3]);
    assert.ok(rows.every((r) => r.occupied === 1));
  });

  test('rule 9 — composing at import leaves the stay pristine', () => {
    const stay = db.prepare('SELECT icalSyncLocked FROM reservations WHERE sourceIcalSourceId = ?').get(source.id);
    assert.equal(stay.icalSyncLocked, 0);
  });

  test('rule 12 — the other properties are held for the nights of the fiche', () => {
    const stay = db.prepare('SELECT id FROM reservations WHERE sourceIcalSourceId = ?').get(source.id);
    [1, 3].forEach((propertyId) => {
      assert.ok(heldStays({ propertyId, ...EVER }).some((h) => h.id === stay.id), `property ${propertyId} held`);
    });
  });

  test('rule 9 — a date change on the pristine fiche composes it again over the new nights', async () => {
    const start = fx.inDays(130);
    const end = fx.inDays(132);
    stub([{ uid: 'L1', start, end }]);
    const result = await model.syncOne(2, source.id, listing.id);
    assert.equal(result.data.updatedCount, 1, JSON.stringify(result));
    const stay = db.prepare('SELECT id, startDate, endDate, icalSyncLocked FROM reservations WHERE sourceIcalSourceId = ?').get(source.id);
    assert.equal(stay.startDate, start);
    assert.equal(stay.icalSyncLocked, 0);
    assert.ok(heldStays({ propertyId: 1, from: start, to: end }).some((h) => h.id === stay.id && h.startDate === start));
  });

  test('rule 10 — a body cannot claim the import\'s exemption: a composed save over the held nights is still refused', () => {
    const staySeams = require('../domains/reservations/utils/staySeams');
    const held = db.prepare('SELECT startDate, endDate FROM reservations WHERE sourceIcalSourceId = ?').get(source.id);
    const body = {
      propertyId: 1, startDate: held.startDate, endDate: held.endDate, checkInTime: '16:00', checkOutTime: '10:00', adults: 4, platform: 'direct',
      stayComposition: { plugin: fx.ID, mode: 'multi', fromImport: true, syncOwned: true, properties: [{ propertyId: 1, occupied: true, adults: 2 }, { propertyId: 3, occupied: true, adults: 2 }] },
    };
    const refused = staySeams.availabilityRefusal(body, null);
    assert.ok(refused, 'the overlap is refused whatever the body says');
    assert.equal(refused.code, 'PRIVATIZATION_CONFLICTS');
  });

  test('rule 7 — a listing calendar imports nothing while the privatization module is off', async () => {
    const { registry } = fx;
    registry.configure({ isActive: () => false, allows: () => true });
    try {
      stub([{ uid: 'L9', start: fx.inDays(200), end: fx.inDays(202) }]);
      const result = await model.syncOne(2, source.id, listing.id);
      assert.match(result.error, /Le module Privatisation est désactivé : cette annonce ne peut pas être importée\./);
      assert.equal(db.prepare('SELECT COUNT(*) n FROM reservations WHERE sourceIcalSourceId = ?').get(source.id).n, 1);
    } finally {
      registry.configure({ isActive: (id) => id === fx.ID, allows: () => true });
    }
  });
}
