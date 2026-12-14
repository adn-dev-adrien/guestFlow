// specs/linen/bathrobe-stay-option.md §10 (LOW g) — the iCal re-pricing of a pristine stay's default options leaves a stored bathrobe row that does not follow the party at its
// stored count (it never forces it to 1); a row that follows still follows.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const defaultsModel = require('../domains/catalogue/models/propertyOptionDefaultsModel');
const propertyIcalModel = require('../domains/calendar/models/propertyIcalModel');
const { globalFetch } = require('./icalFetchFixture');

const ROBE = 8871;
db.prepare("INSERT INTO properties (id, name, maxGuests, basePriceIncludedGuests, depositEnabled) VALUES (8871, 'Gite', 8, 8, 0)").run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (8871, 'S', 100)").run();
db.prepare("INSERT INTO options (id, title, price, priceType, countsAsBathrobe, autoOptionType) VALUES (?, 'Peignoir', 5, 'per_stay', 1, 'bathrobe')").run(ROBE);
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (8871, ?)').run(ROBE);
defaultsModel.set(8871, ROBE, false);
db.prepare("INSERT INTO ical_sources (id, propertyId, name, url, platformKey, platformLabel) VALUES (8871, 8871, 'Airbnb', 'http://feed.test/ical', 'airbnb', 'Airbnb')").run();

const feed = (start, end) => ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:E8871', `DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${end}`, 'SUMMARY:Jean Dupont', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');

async function sync(start, end) {
  const model = propertyIcalModel.buildModel(db, { fetchImpl: globalFetch });
  const original = global.fetch;
  global.fetch = async () => ({ ok: true, text: async () => feed(start, end) });
  try {
    return await model.syncSource({ id: 8871, propertyId: 8871, url: 'http://feed.test/ical', platformKey: 'airbnb', platformLabel: 'Airbnb', name: 'Airbnb' });
  } finally { global.fetch = original; }
}

test('a stored bathrobe row that does not follow the party keeps its count when the stay is re-priced', async () => {
  await sync('20270710', '20270712'); // date-literal-ok: nothing compares it with today
  const reservation = db.prepare("SELECT id FROM reservations WHERE sourceIcalEventUid = 'E8871'").get();
  db.prepare('UPDATE reservation_options SET quantity = 3, countFollowsParty = 0 WHERE reservationId = ? AND optionId = ?').run(reservation.id, ROBE);
  await sync('20270710', '20270713'); // date-literal-ok: nothing compares it with today
  const row = db.prepare('SELECT quantity, countFollowsParty FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(reservation.id, ROBE);
  assert.equal(db.prepare('SELECT endDate FROM reservations WHERE id = ?').get(reservation.id).endDate, '2027-07-13', 'the stay was moved, hence re-priced'); // date-literal-ok: nothing compares it with today
  assert.deepEqual({ ...row }, { quantity: 3, countFollowsParty: 0 });
});

test('a row that follows the party still follows it', async () => {
  const reservation = db.prepare("SELECT id, adults FROM reservations WHERE sourceIcalEventUid = 'E8871'").get();
  db.prepare('UPDATE reservation_options SET quantity = 9, countFollowsParty = 1 WHERE reservationId = ? AND optionId = ?').run(reservation.id, ROBE);
  await sync('20270710', '20270714'); // date-literal-ok: nothing compares it with today
  const row = db.prepare('SELECT quantity, countFollowsParty FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(reservation.id, ROBE);
  assert.deepEqual({ ...row }, { quantity: reservation.adults, countFollowsParty: 1 });
});
