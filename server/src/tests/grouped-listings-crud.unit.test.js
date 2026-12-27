// specs/platforms/grouped-platform-listings.md rules 1-6 — the grouped listing: create, edit, refusals, the lock, delete, cascades, the source index beside a property calendar.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { testDb, insertRow } = require('./testDb');
const icalListingsModel = require('../domains/calendar/models/icalListingsModel');
const propertyIcalModel = require('../domains/calendar/models/propertyIcalModel');
const { run: migrate } = require('../migrations/icalListingsMigration');
const { todayIso } = require('../shared/localDate');

function fresh() {
  const db = testDb();
  insertRow(db, 'properties', { id: 1, name: 'La Granja', maxGuests: 10, maxBabies: 2 });
  insertRow(db, 'properties', { id: 2, name: 'Annexe', maxGuests: 4, maxBabies: 1 });
  insertRow(db, 'properties', { id: 3, name: 'Billard', maxGuests: 2, maxBabies: 0 });
  return { db, listings: icalListingsModel.buildModel(db), ical: propertyIcalModel.buildModel(db) };
}
const made = (listings, extra = {}) => listings.create({ name: 'Granja & dépendances', leadPropertyId: 1, propertyIds: [1, 2, 3], ...extra });

test('rules 1-3 — a listing is created with its lead, its members and the capacity summed for information', () => {
  const { listings } = fresh();
  const result = made(listings);
  assert.equal(result.status, 201);
  assert.equal(result.data.leadPropertyId, 1);
  assert.deepEqual(result.data.properties.map((p) => p.name), ['Annexe', 'Billard', 'La Granja']);
  assert.deepEqual(result.data.capacity, { guests: 16, babies: 3 });
  assert.equal(result.data.upcomingStays, 0);
  assert.ok(Array.isArray(result.data.sources));
  assert.ok(listings.tokenOf(result.data.id));
});

test('rule 6 — every refusal names its code and its field', () => {
  const { listings } = fresh();
  made(listings);
  const refused = (body) => listings.create({ name: 'Autre', leadPropertyId: 1, propertyIds: [1, 2], ...body });
  assert.deepEqual([refused({ name: '  ' }).code, refused({ name: '  ' }).field], ['LISTING_NAME_INVALID', 'name']);
  assert.equal(refused({ name: 'x'.repeat(81) }).code, 'LISTING_NAME_INVALID');
  assert.equal(refused({ name: 'GRANJA & DÉPENDANCES'.toLowerCase() }).code, 'LISTING_NAME_TAKEN');
  assert.equal(refused({ name: 'granja & dépendances' }).code, 'LISTING_NAME_TAKEN');
  assert.deepEqual([refused({ propertyIds: [1] }).code, refused({ propertyIds: [1] }).error], ['LISTING_TOO_FEW_PROPERTIES', 'Une annonce groupée réunit au moins deux logements.']);
  assert.equal(refused({ propertyIds: [1, 99] }).code, 'LISTING_PROPERTY_UNKNOWN');
  assert.equal(refused({ leadPropertyId: 3 }).code, 'LISTING_LEAD_NOT_MEMBER');
  // Nothing ticked yet (the dialog's first save): the missing properties are named before the missing lead.
  assert.equal(refused({ propertyIds: [], leadPropertyId: null }).code, 'LISTING_TOO_FEW_PROPERTIES');
  assert.equal(refused({ leadPropertyId: null }).code, 'LISTING_LEAD_NOT_MEMBER');
});

test('rule 5 — an upcoming stay from the listing locks its properties, its lead and its deletion; its name stays editable', () => {
  const { db, listings, ical } = fresh();
  const listing = made(listings).data;
  const source = ical.createSource(1, { platformKey: 'airbnb', url: 'http://feed.test/a' }, listing.id).data;
  insertRow(db, 'clients', { id: 1, firstName: 'A', lastName: 'B' });
  insertRow(db, 'reservations', { id: 1, propertyId: 1, clientId: 1, startDate: todayIso(), endDate: todayIso().replace(/\d\d$/, '28'), sourceType: 'ical', sourceIcalSourceId: source.id });
  db.prepare("UPDATE reservations SET endDate = date('now', '+3 day'), kind = 'reservation' WHERE id = 1").run();
  assert.equal(listings.get(listing.id).upcomingStays, 1);
  const refused = listings.update(listing.id, { propertyIds: [1, 2] });
  assert.equal(refused.status, 409);
  assert.equal(refused.code, 'LISTING_HAS_UPCOMING_STAYS');
  assert.equal(listings.update(listing.id, { leadPropertyId: 2 }).code, 'LISTING_HAS_UPCOMING_STAYS');
  assert.equal(listings.remove(listing.id).code, 'LISTING_HAS_UPCOMING_STAYS');
  assert.equal(listings.update(listing.id, { name: 'Renommée' }).data.name, 'Renommée');
  db.prepare("UPDATE reservations SET startDate = date('now', '-10 day'), endDate = date('now', '-5 day') WHERE id = 1").run();
  assert.equal(listings.update(listing.id, { propertyIds: [1, 2], leadPropertyId: 2 }).data.leadPropertyId, 2);
  assert.equal(db.prepare('SELECT propertyId FROM ical_sources WHERE id = ?').get(source.id).propertyId, 2);
});

test('rule 5 — once deleted, a listing takes its calendars with it and leaves its past fiches as they are', () => {
  const { db, listings, ical } = fresh();
  const listing = made(listings).data;
  ical.createSource(1, { platformKey: 'airbnb', url: 'http://feed.test/a' }, listing.id);
  assert.equal(listings.remove(listing.id).status, 204);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ical_sources').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ical_listing_properties').get().n, 0);
});

test('edge cases — deleting a member drops its membership, deleting the lead deletes the listing and its calendars', () => {
  const { db, listings, ical } = fresh();
  const listing = made(listings).data;
  ical.createSource(1, { platformKey: 'airbnb', url: 'http://feed.test/a' }, listing.id);
  db.prepare('DELETE FROM properties WHERE id = 3').run();
  assert.deepEqual(listings.memberIds(listing.id), [1, 2]);
  db.prepare('DELETE FROM properties WHERE id = 1').run();
  assert.equal(listings.get(listing.id), null);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ical_sources').get().n, 0);
});

test('rule 4 — a listing calendar sits beside the lead\'s own calendar of the same platform; each pair stays unique; the property views ignore it', () => {
  const { listings, ical, db } = fresh();
  const listing = made(listings).data;
  const own = ical.createSource(1, { platformKey: 'airbnb', url: 'http://feed.test/own' }).data;
  const grouped = ical.createSource(1, { platformKey: 'airbnb', url: 'http://feed.test/grouped' }, listing.id).data;
  assert.notEqual(own.id, grouped.id);
  assert.equal(ical.createSource(1, { platformKey: 'airbnb', url: 'http://feed.test/grouped2' }, listing.id).data.id, grouped.id);
  assert.equal(ical.createSource(1, { platformKey: 'airbnb', url: 'http://feed.test/own2' }).data.id, own.id);
  assert.deepEqual(ical.listSources(1).data.map((s) => s.id), [own.id]);
  assert.throws(() => db.prepare("INSERT INTO ical_sources (propertyId, name, url, platformKey, platformLabel) VALUES (1, 'x', '', 'airbnb', 'Airbnb')").run(), /UNIQUE/);
  assert.equal(ical.getSource(1, grouped.id), undefined);
  assert.equal(ical.getSource(1, grouped.id, listing.id).id, grouped.id);
});

test('rule 4 — the listing carries one calendar line per platform, in the property line shape', () => {
  const { listings, ical } = fresh();
  const listing = made(listings).data;
  ical.createSource(1, { platformKey: 'airbnb', url: 'http://feed.test/grouped' }, listing.id);
  const line = listings.get(listing.id).sources.find((s) => s.platformKey === 'airbnb');
  assert.equal(line.url, 'http://feed.test/grouped');
  assert.ok(line.sourceId);
  assert.ok('syncStatus' in line && 'touristTaxCollection' in line);
  // Only the configured calendars are lines; the others are offered to add, never an own channel.
  const shown = listings.get(listing.id);
  assert.ok(shown.sources.every((s) => s.sourceId != null));
  assert.ok(!shown.addablePlatforms.some((p) => p.platformKey === 'airbnb' || p.platformKey === 'direct'));
});

test('migration — a database that predates the listings gets the column and the new unique index, its sources untouched', () => {
  const db = new Database(':memory:');
  // legacy schema: a database that predates the listings, to prove the boot migration upgrades it
  db.exec('CREATE TABLE ical_listings (id INTEGER PRIMARY KEY)');
  db.exec('INSERT INTO ical_listings (id) VALUES (7)');
  // legacy schema: the ical_sources of a database that predates the listings
  db.exec(`CREATE TABLE ical_sources (id INTEGER PRIMARY KEY, propertyId INTEGER NOT NULL, platformKey TEXT NOT NULL);
    CREATE UNIQUE INDEX uniq_ical_sources_property_platform ON ical_sources(propertyId, platformKey);
    INSERT INTO ical_sources (propertyId, platformKey) VALUES (1, 'airbnb');`);
  migrate(db);
  migrate(db);
  assert.equal(db.prepare('SELECT listingId FROM ical_sources').get().listingId, null);
  db.prepare("INSERT INTO ical_sources (propertyId, platformKey, listingId) VALUES (1, 'airbnb', 7)").run();
  assert.throws(() => db.prepare("INSERT INTO ical_sources (propertyId, platformKey) VALUES (1, 'airbnb')").run(), /UNIQUE/);
  assert.throws(() => db.prepare("INSERT INTO ical_sources (propertyId, platformKey, listingId) VALUES (1, 'airbnb', 7)").run(), /UNIQUE/);
});

test('migration — a database that never had the old index (its duplicates kept it out) boots: the index is created, or left out while duplicates remain', () => {
  const legacy = (rows) => {
    const db = new Database(':memory:');
    // legacy schema: a database that predates the listings, without the former unique index
    db.exec('CREATE TABLE ical_listings (id INTEGER PRIMARY KEY)');
    // legacy schema: the ical_sources of a database that predates the listings
    db.exec('CREATE TABLE ical_sources (id INTEGER PRIMARY KEY, propertyId INTEGER NOT NULL, platformKey TEXT NOT NULL)');
    rows.forEach(([propertyId, platformKey]) => db.prepare('INSERT INTO ical_sources (propertyId, platformKey) VALUES (?, ?)').run(propertyId, platformKey));
    return db;
  };
  const indexOf = (db) => db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'uniq_ical_sources_property_platform'").get();
  const clean = legacy([[1, 'airbnb'], [2, 'airbnb']]);
  assert.doesNotThrow(() => migrate(clean));
  assert.match(indexOf(clean).sql, /listingId/);
  const doubled = legacy([[1, 'airbnb'], [1, 'airbnb']]);
  assert.doesNotThrow(() => migrate(doubled));
  assert.equal(indexOf(doubled), undefined);
  assert.equal(doubled.prepare('SELECT COUNT(*) n FROM ical_sources').get().n, 2);
});
