// specs/linen/bathrobe-stay-option.md §10 (LOW c) — with hourly-resources off no plugin declares the sessions' bathrobes: the J-2 reads the units from the stored sessions (as the laundry does),
// so a row that holds only the sessions' units is not confirmed as a stay bathrobe.
const test = require('node:test');
const assert = require('node:assert/strict');

const { freshDb, seedProperty, seedClient, seedReservation } = require('./guestEmailSequenceFixtures');
const { loadStayFacts } = require('../domains/reservations/models/stayFactsModel');

function stay(sessionCount) {
  const db = freshDb();
  seedProperty(db);
  seedClient(db);
  db.prepare("INSERT INTO options (id, title, price, priceType, autoOptionType, countsAsBathrobe) VALUES (31, 'Peignoir', 5, 'per_stay', 'bathrobe', 1)").run();
  if (!db.prepare('PRAGMA table_info(resources)').all().some((c) => c.name === 'equipmentArticleRef')) db.exec('ALTER TABLE resources ADD COLUMN equipmentArticleRef TEXT');
  db.prepare("INSERT INTO resources (id, name, priceType, price, quantity, equipmentArticleRef) VALUES (41, 'Bain', 'per_hour', 30, 1, 'option:31')").run();
  const id = seedReservation(db);
  db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, unitPrice, totalPrice) VALUES (?, 31, ?, 5, 5)').run(id, sessionCount);
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, sessions) VALUES (?, 41, 1, ?)')
    .run(id, JSON.stringify([{ date: '2099-01-02', start: '10:00', end: '11:00', equipment: sessionCount }]));
  return loadStayFacts(db, db.prepare('SELECT * FROM reservations WHERE id = ?').get(id));
}

test('the stored sessions\' bathrobes are the facts\' session units when no plugin declares them', () => {
  assert.equal(stay(3).bathrobeSessionUnits, 3);
});
