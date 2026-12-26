// specs/options/baby-bed-supplement.md rules 20-21 (amended 2026-12-26, genericity-7) — « Lit bébé gratuit » is a platform setting,
// not a platform name written in the price rule; a boot step ticks the platform that was free before, so no stay changes price.
const path = require('path');
const fs = require('fs');
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { setBabyBedFreeChannels, isBabyBedFreeChannel } = require('../domains/catalogue/utils/platformNameFormat');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { testDb, settings, property, option, insertRow } = require('./testDb');
const migration = require('../migrations/babyBedFreePlatformMigration');

const START = addDaysToIsoDate(todayIso(), 60);

function quoteFor(platform) {
  const db = testDb();
  settings(db, { vatRate: 10 });
  property(db, { id: 1, name: 'Lodge', depositPercent: 0 });
  insertRow(db, 'pricing_rules', { id: 1, propertyId: 1, pricePerNight: 100, dateRanges: JSON.stringify([{ startDate: todayIso(), endDate: addDaysToIsoDate(todayIso(), 365) }]) });
  option(db, { id: 30, title: 'Lit bébé', priceType: 'per_stay', price: 5, autoOptionType: 'baby_bed', autoEnabled: 1 });
  insertRow(db, 'property_options', { propertyId: 1, optionId: 30 });
  const q = calculateReservationQuote({
    db, propertyId: 1, adults: 2, children: 0, teens: 0, babies: 1, babyBeds: 2, checkInTime: '15:00', checkOutTime: '10:00',
    startDate: START, endDate: addDaysToIsoDate(START, 3), selectedOptions: [], customOptions: [], selectedResources: [], discountPercent: 0, customPrice: '', platform,
  });
  db.close();
  return q.optionLines.find((l) => Number(l.optionId) === 30);
}

test('rule 20: the platforms ticked decide, whatever their name; an unticked Booking is billed', () => {
  setBabyBedFreeChannels(['Hutly']);
  assert.equal(quoteFor('Hutly'), undefined);
  assert.equal(quoteFor('Booking').totalPrice, 10);
  assert.equal(quoteFor('Lodgify').totalPrice, 10);
  setBabyBedFreeChannels([]);
  assert.equal(quoteFor('Hutly').totalPrice, 10);
});

function legacyDb() {
  const db = new Database(':memory:');
  // legacy schema: a database from before platforms.babyBedFree, to prove the boot step adds and ticks it
  db.exec('CREATE TABLE platforms (id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL)');
  ['direct', 'Airbnb', 'Booking', 'Lodgify'].forEach((n) => db.prepare('INSERT INTO platforms (name) VALUES (?)').run(n));
  return db;
}
const ticked = (db) => db.prepare('SELECT name FROM platforms WHERE babyBedFree = 1 ORDER BY name').all().map((r) => r.name);

test('the boot step adds the column and ticks the platform that was free before, once', () => {
  const db = legacyDb();
  assert.equal(migration.run(db), 1);
  assert.deepEqual(ticked(db), ['Booking']);
  // The operator unticks it later: a second boot leaves the choice alone.
  db.prepare("UPDATE platforms SET babyBedFree = 0 WHERE name = 'Booking'").run();
  assert.equal(migration.run(db), 0);
  assert.deepEqual(ticked(db), []);
});

test('the tick follows the spellings the old rule accepted', () => {
  const db = legacyDb();
  db.exec("ALTER TABLE platforms ADD COLUMN babyBedFree INTEGER NOT NULL DEFAULT 0; INSERT INTO platforms (name) VALUES ('BookingCom'), ('Bookings')");
  assert.equal(migration.tickFormerFreePlatforms(db), 3);
  assert.deepEqual(ticked(db), ['Booking', 'BookingCom', 'Bookings']);
});

// The production copy of the price gate: every platform the stays name gets the verdict the name-keyed rule gave it.
const inputsPath = path.join(__dirname, 'fixtures', 'price-gate', 'inputs.json');

test('production copy: the free verdict of every platform name is the one the old rule gave', { skip: fs.existsSync(inputsPath) ? false : 'price-gate fixture absent' }, () => {
  const tables = JSON.parse(fs.readFileSync(inputsPath, 'utf8')).tables;
  const copy = new Database(':memory:');
  // legacy schema: a database from before platforms.babyBedFree, to prove the boot step adds and ticks it
  copy.exec('CREATE TABLE platforms (id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL)');
  tables.platforms.forEach((p) => copy.prepare('INSERT INTO platforms (id, name) VALUES (?, ?)').run(p.id, p.name));
  migration.run(copy);
  setBabyBedFreeChannels(copy.prepare('SELECT name FROM platforms WHERE babyBedFree = 1').all().map((r) => r.name));
  const names = new Set([...tables.reservations.map((r) => r.platform), ...tables.platforms.map((p) => p.name)].filter(Boolean));
  const before = (name) => name.toLowerCase().replace(/[^a-z0-9]/g, '').startsWith('booking');
  assert.ok([...names].some(before), 'the copy holds a Booking stay');
  for (const name of names) assert.equal(isBabyBedFreeChannel(name), before(name), name);
});
