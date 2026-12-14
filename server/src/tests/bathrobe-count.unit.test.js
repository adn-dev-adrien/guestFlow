// specs/linen/bathrobe-stay-option.md rules 4, 5, 7bis — the count of the stay's bathrobes: adults + teens by default, bounds,
// follows the party or stays typed, the stay part beside the sessions' managed part, the figures the fiche reads.

process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { resolveBathrobeCount, bathrobeDefault } = require('../domains/pricing/utils/pricing/bathrobeCount');
const { typedCountAlerts } = require('../domains/reservations/utils/typedCounts');

const BATHROBE = 8801;
const BATH = 8801;
db.prepare("INSERT INTO properties (id, name, maxGuests, basePriceIncludedGuests) VALUES (8801, 'Gite', 6, 6)").run();
db.prepare("INSERT INTO options (id, title, price, priceType, countsAsBathrobe, autoOptionType) VALUES (?, 'Peignoir', 7, 'per_stay', 1, 'bathrobe')").run(BATHROBE);
db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (8801, ?)').run(BATHROBE);
db.prepare("INSERT INTO resources (id, name, equipmentArticleRef, sessionMaxPeople) VALUES (?, 'Bain', ?, 8)").run(BATH, `option:${BATHROBE}`);

const quote = (line, party = { adults: 2, teens: 1, children: 2 }, extra = {}) => calculateReservationQuote({
  db, propertyId: 8801, startDate: '2099-03-01', endDate: '2099-03-03', babies: 0, ...party, selectedOptions: [line], ...extra,
}).optionLines.filter((l) => Number(l.optionId) === BATHROBE);

test('the default is adults + teens, never children, at least 1', () => {
  assert.equal(bathrobeDefault({ adults: 2, teens: 1 }), 3);
  assert.equal(bathrobeDefault({ adults: 0, teens: 0 }), 1);
  assert.equal(quote({ optionId: BATHROBE })[0].quantity, 3);
  assert.equal(quote({ optionId: BATHROBE }, { adults: 1, teens: 0, children: 4 })[0].quantity, 1);
  assert.equal(quote({ optionId: BATHROBE }, { adults: 0, teens: 0, children: 2 })[0].quantity, 1);
});

test('a line sent without a count takes the default and follows the party; the price is units x price', () => {
  const [line] = quote({ optionId: BATHROBE });
  assert.deepEqual([line.quantity, line.billedUnits, line.totalPrice, line.countFollowsParty, line.stayCount, line.sessionsCount, line.countDefault, line.countMax], [3, 3, 21, 1, 3, 0, 3, 6]);
});

test('a typed count stays as typed, bounded from 1 to max(party, capacity); 0 removes it', () => {
  assert.deepEqual([quote({ optionId: BATHROBE, quantity: 5 })[0].quantity, quote({ optionId: BATHROBE, quantity: 5 })[0].countFollowsParty], [5, 0]);
  assert.equal(quote({ optionId: BATHROBE, quantity: 99 })[0].quantity, 6, 'above the capacity: clamped');
  assert.equal(quote({ optionId: BATHROBE, quantity: 1 })[0].quantity, 1);
  assert.deepEqual(quote({ optionId: BATHROBE, quantity: 0 }), []);
  assert.equal(quote({ optionId: BATHROBE, quantity: 8 }, { adults: 8, teens: 0, children: 0 })[0].quantity, 8, 'a party above the capacity raises the bound');
});

test('an untouched count follows the party; a typed one does not', () => {
  const followed = quote({ optionId: BATHROBE, quantity: 3, countFollowsParty: 1 }, { adults: 4, teens: 1, children: 0 });
  assert.deepEqual([followed[0].quantity, followed[0].countFollowsParty], [5, 1]);
  const typed = quote({ optionId: BATHROBE, quantity: 3, countFollowsParty: 0 }, { adults: 4, teens: 1, children: 0 });
  assert.deepEqual([typed[0].quantity, typed[0].countFollowsParty], [3, 0]);
  assert.equal(quote({ optionId: BATHROBE, quantity: 9, countFollowsParty: 1 })[0].quantity, 3, 'follows: the count sent is not read');
});

test('the stay part and the sessions part share one row (rule 7bis)', () => {
  db.prepare("INSERT INTO properties (id, name, maxGuests, basePriceIncludedGuests) VALUES (8802, 'Gite 2', 6, 6)").run();
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (8802, ?)').run(BATHROBE);
  const sessions = [{ date: '2099-03-02', start: '10:00', end: '11:00', equipment: 3 }];
  const withSessions = (line, follows) => calculateReservationQuote({
    db, propertyId: 8802, startDate: '2099-03-01', endDate: '2099-03-03', adults: 2, teens: 1, children: 0, babies: 0,
    selectedOptions: [{ ...line, ...(follows === undefined ? {} : { countFollowsParty: follows }) }],
    selectedResources: [{ resourceId: BATH, quantity: 1, sessions }],
  }).optionLines.find((l) => Number(l.optionId) === BATHROBE);
  const followed = withSessions({ optionId: BATHROBE, quantity: 6 }, 1);
  assert.deepEqual([followed.quantity, followed.stayCount, followed.sessionsCount], [6, 3, 3]);
  const typed = withSessions({ optionId: BATHROBE, quantity: 5 }, 0);
  assert.deepEqual([typed.quantity, typed.stayCount, typed.sessionsCount, typed.countFollowsParty], [5, 2, 3, 0]);
  const sessionsOnly = withSessions({ optionId: BATHROBE, quantity: 3 }, 0);
  assert.deepEqual([sessionsOnly.quantity, sessionsOnly.stayCount, sessionsOnly.sessionsCount], [3, 0, 3], 'a row that only holds the sessions\' units keeps no stay bathrobe');
});

test('resolveBathrobeCount — the equal-to-default count follows, a different one is typed', () => {
  const base = { adults: 2, teens: 1, persons: 5, maxGuests: 6 };
  assert.equal(resolveBathrobeCount({ ...base, asked: 3 }).countFollowsParty, 1);
  assert.equal(resolveBathrobeCount({ ...base, asked: 2 }).countFollowsParty, 0);
  assert.equal(resolveBathrobeCount({ ...base, asked: 3, follows: false }).countFollowsParty, 0);
});

test('a typed count the party left behind is flagged like any typed count; an untouched one is not', () => {
  const lines = (over) => [{ optionId: BATHROBE, title: 'Peignoir', ...over }];
  const typedLine = { countFollowsParty: 0, stayCount: 2, countDefault: 4 };
  const alerts = typedCountAlerts({ quoteLines: lines(typedLine), persons: 6, nights: 2, storedPersons: 4, storedNights: 2 });
  assert.equal(alerts.length, 1);
  assert.deepEqual([alerts[0].kind, alerts[0].typed, alerts[0].applyCount], ['persons', 2, 4]);
  assert.deepEqual(typedCountAlerts({ quoteLines: lines({ countFollowsParty: 1, stayCount: 4, countDefault: 4 }), persons: 6, nights: 2, storedPersons: 4, storedNights: 2 }), []);
  assert.deepEqual(typedCountAlerts({ quoteLines: lines(typedLine), persons: 4, nights: 2, storedPersons: 4, storedNights: 2 }), [], 'the party did not move');
  assert.deepEqual(typedCountAlerts({ quoteLines: lines({ countFollowsParty: 0, stayCount: 4, countDefault: 4 }), persons: 6, nights: 2, storedPersons: 4, storedNights: 2 }), [], 'typed but equal to the default');
});

// The stored line: the follow flag is written and read back, and a party change moves an untouched count only.
const model = require('../domains/reservations/models/reservationsModel');
const controller = require('../domains/reservations/controllers/reservationsController');
const { toUpdateBody } = require('../domains/reservations/utils/reservationUpdateBody');

test('the follow flag is stored, replayed, and moves an untouched count with the party only', () => {
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (8801, 'Test', 'Robe')").run();
  const seed = (start, end) => Number(db.prepare(`INSERT INTO reservations
      (propertyId, clientId, startDate, endDate, adults, children, teens, babies, platform, totalPrice, discountPercent, finalPrice, depositAmount, balanceAmount, kind, checkInTime, checkOutTime)
      VALUES (8801, 8801, ?, ?, 2, 0, 1, 0, 'direct', 0, 0, 0, 0, 0, 'reservation', '16:00', '10:00')`).run(start, end).lastInsertRowid);
  const id = seed('2098-05-01', '2098-05-03');
  const stored = (rid) => db.prepare('SELECT quantity, countFollowsParty FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(rid, BATHROBE);
  const save = (rid, patch, line) => {
    const body = { ...toUpdateBody(model.getByIdWithDetails(rid)), forceTypedCounts: true, ...patch };
    if (line) body.options = [...body.options.filter((o) => Number(o.optionId) !== BATHROBE), { optionId: BATHROBE, ...line }];
    return controller.performUpdate(String(rid), body, {});
  };
  save(id, {}, { quantity: 3, countFollowsParty: 1 });
  assert.deepEqual({ ...stored(id) }, { quantity: 3, countFollowsParty: 1 });
  save(id, { adults: 4 });
  assert.deepEqual({ ...stored(id) }, { quantity: 5, countFollowsParty: 1 }, 'adults 4 + teen 1: the untouched count followed the party');
  save(id, { adults: 4 }, { quantity: 2, countFollowsParty: 0 });
  assert.deepEqual({ ...stored(id) }, { quantity: 2, countFollowsParty: 0 });
  save(id, { adults: 2 });
  assert.deepEqual({ ...stored(id) }, { quantity: 2, countFollowsParty: 0 }, 'a typed count stays as typed when the party moves');
});

test('a line sold at arrival or in the shop keeps its count: the party never moves it', () => {
  const facts = (source) => ({ lineFacts: { [`option:${BATHROBE}`]: { table: 'option', lineId: 77, source } } });
  const line = { optionId: BATHROBE, lineId: 77, quantity: 2, countFollowsParty: 1 };
  assert.equal(quote(line, { adults: 4, teens: 1, children: 0 }, facts('sas'))[0].quantity, 2);
  assert.equal(quote(line, { adults: 4, teens: 1, children: 0 }, facts('shop'))[0].quantity, 2);
  assert.equal(quote(line, { adults: 4, teens: 1, children: 0 }, facts('fiche'))[0].quantity, 5);
});
