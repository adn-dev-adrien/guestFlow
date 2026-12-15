// specs/linen/bathrobe-stay-option.md §10 « A bathrobe property default follows the party » (M2) — a default is not a typed 1: the devis, the public quote, the GVR feed, a new
// reservation and an iCal import all give it adults + teens and let it follow.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const defaultsModel = require('../domains/catalogue/models/propertyOptionDefaultsModel');
const { mergePropertyDefaultsIntoPayload } = require('../domains/catalogue/utils/propertyDefaultOptions');
const controller = require('../domains/reservations/controllers/reservationsController');
const propertyIcalModel = require('../domains/calendar/models/propertyIcalModel');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { globalFetch } = require('./icalFetchFixture');

const ROBE = 8861;
db.prepare("INSERT INTO properties (id, name, maxGuests, basePriceIncludedGuests, depositEnabled) VALUES (8861, 'Gite', 8, 8, 0)").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (8861, 'A', 'B')").run();
db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight) VALUES (8861, 'S', 100)").run();
db.prepare("INSERT INTO options (id, title, price, priceType, countsAsBathrobe, autoOptionType) VALUES (?, 'Peignoir', 5, 'per_stay', 1, 'bathrobe')").run(ROBE);
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (8861, ?)').run(ROBE);
defaultsModel.set(8861, ROBE, false);

const stay = { startDate: addDaysToIsoDate(todayIso(), 150), endDate: addDaysToIsoDate(todayIso(), 152), adults: 3, teens: 1, children: 2, babies: 0 };
const robeLine = (quote) => quote.optionLines.find((l) => l.optionId === ROBE);

test('the defaults list names the bathrobe', () => {
  assert.equal(defaultsModel.listForProperty(8861).find((d) => d.optionId === ROBE).countsAsBathrobe, true);
});

test('the shared merge (devis, public quote, GVR feed) adds the bathrobe default at adults + teens, following the party', () => {
  const merged = mergePropertyDefaultsIntoPayload({ selectedOptions: [] }, 8861, defaultsModel);
  assert.equal(merged.selectedOptions[0].countFollowsParty, 1);
  const line = robeLine(calculateReservationQuote({ db, propertyId: 8861, ...stay, selectedOptions: merged.selectedOptions }));
  assert.deepEqual([line.quantity, line.countFollowsParty, line.totalPrice], [4, 1, 20], 'adults 3 + teens 1, children left out');
});

test('a new reservation takes the bathrobe default at adults + teens and stores that it follows', () => {
  let out = null;
  const res = { status(code) { this.code = code; return this; }, json(body) { out = { code: this.code || 200, body }; return this; } };
  controller.create({
    body: {
      propertyId: 8861, clientId: 8861, ...stay, checkInTime: '15:00', checkOutTime: '10:00', singleBeds: 0, doubleBeds: 0, babyBeds: 0, platform: 'direct', options: [],
    },
    user: {},
  }, res);
  assert.ok(out && out.code < 300, JSON.stringify(out));
  const row = db.prepare('SELECT quantity, totalPrice, countFollowsParty FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(out.body.id, ROBE);
  assert.deepEqual({ ...row }, { quantity: 4, totalPrice: 20, countFollowsParty: 1 });
});

test('an iCal import materialises the bathrobe default at the people the feed counts, and stores that it follows', async () => {
  db.prepare("INSERT INTO ical_sources (id, propertyId, name, url, platformKey, platformLabel) VALUES (8861, 8861, 'Airbnb', 'http://feed.test/ical', 'airbnb', 'Airbnb')").run();
  const model = propertyIcalModel.buildModel(db, { fetchImpl: globalFetch });
  const origFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    text: async () => ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:E8861', 'DTSTART;VALUE=DATE:20270710', 'DTEND;VALUE=DATE:20270712', 'SUMMARY:Jean Dupont', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'),
  });
  try {
    const result = await model.syncSource({ id: 8861, propertyId: 8861, url: 'http://feed.test/ical', platformKey: 'airbnb', platformLabel: 'Airbnb', name: 'Airbnb' });
    assert.equal(result.createdCount, 1);
  } finally { global.fetch = origFetch; }
  const reservation = db.prepare("SELECT id, adults FROM reservations WHERE sourceIcalEventUid = 'E8861'").get();
  const row = db.prepare('SELECT quantity, countFollowsParty FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(reservation.id, ROBE);
  assert.deepEqual({ ...row }, { quantity: reservation.adults, countFollowsParty: 1 });
});
