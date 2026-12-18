const test = require('node:test');
const assert = require('node:assert/strict');

const { buildModel } = require('../domains/catalogue/models/breakfastModel');
const optionCardsModel = require('../domains/reservations/models/planningOptionCardsModel');
const { ensureDefaultBreakfastOption } = require('../domains/catalogue/models/breakfastSeed');
const { testDb, property, client, option, reservation } = require('./testDb');

// specs/options/breakfast-option-planning-card.md — the breakfast option gains the per-day occurrence
// selection: its dedicated card is driven by the CHECKED cardOccurrences (not the auto morning
// window), it never gets a generic card, and the seed flags it once_per_day.

function freshDb() {
  const db = testDb();
  property(db, { id: 1, name: 'Gite' });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  option(db, { id: 1, title: 'Petit déjeuner', autoOptionType: 'breakfast', breakfastTime: '08:00' });
  reservation(db, { id: 1, propertyId: 1, clientId: 1, startDate: '2026-07-10', endDate: '2026-07-13', adults: 2 });
  return db;
}

test('breakfastByDate is driven by cardOccurrences (the checked days × their hour), not the auto window', () => {
  const db = freshDb();
  // Only 2 of the 3 served mornings selected, at 08:30.
  db.prepare("INSERT INTO reservation_options (reservationId, optionId, quantity, cardOccurrences) VALUES (1, 1, 1, ?)")
    .run(JSON.stringify([{ date: '2026-07-11', time: '08:30' }, { date: '2026-07-13', time: '08:30' }]));
  const byDate = buildModel(db).breakfastByDate({ from: '2026-07-09', to: '2026-07-20' });
  assert.deepEqual(Object.keys(byDate).sort(), ['2026-07-11', '2026-07-13'], 'only the checked mornings');
  assert.equal(byDate['2026-07-11'].items[0].breakfastTime, '08:30');
  assert.equal(byDate['2026-07-11'].items[0].persons, 2);
  assert.ok(!byDate['2026-07-12'], 'unchecked morning excluded');
});

test('breakfastByDate falls back to the served-morning window when no cardOccurrences', () => {
  const db = freshDb();
  db.prepare("INSERT INTO reservation_options (reservationId, optionId, quantity) VALUES (1, 1, 1)").run(); // no occurrences
  const byDate = buildModel(db).breakfastByDate({ from: '2026-07-09', to: '2026-07-20' });
  // served mornings = (10, 13] = 11,12,13
  assert.deepEqual(Object.keys(byDate).sort(), ['2026-07-11', '2026-07-12', '2026-07-13']);
});

test('planningOptionCardsModel never emits a generic card for a breakfast option', () => {
  const db = freshDb();
  db.prepare("UPDATE options SET showsPlanningCard = 1, cardRepeat = 'once_per_day', planningCardTimes = '[\"08:00\"]' WHERE id = 1").run();
  db.prepare("INSERT INTO reservation_options (reservationId, optionId, cardOccurrences) VALUES (1, 1, ?)")
    .run(JSON.stringify([{ date: '2026-07-11', time: '08:00' }]));
  const cards = optionCardsModel.buildModel(db).cardsInRange({ from: '2026-07-09', to: '2026-07-20' });
  assert.deepEqual(cards, {}, 'breakfast excluded from the generic cards (it has its own)');
});

test('ensureDefaultBreakfastOption flags the breakfast option showsPlanningCard / once_per_day', () => {
  const db = freshDb();
  ensureDefaultBreakfastOption(db, { logger: { log() {}, error() {} } });
  const o = db.prepare("SELECT showsPlanningCard, cardRepeat, planningCardTimes FROM options WHERE autoOptionType = 'breakfast'").get();
  assert.equal(o.showsPlanningCard, 1);
  assert.equal(o.cardRepeat, 'once_per_day');
  assert.deepEqual(JSON.parse(o.planningCardTimes), ['08:00'], 'slot initialised from the breakfast hour');
});
