// specs/devis/devis-accept-to-reservation.md rule 12 (loop r3 prod-data-r3-4) — « Transformer en devis » names the stay's own lock (platform,
// already paid) before the placed sessions: removing the sessions would only reveal that lock.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const devisModel = require('../domains/devis/models/devisModel');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { todayIso } = require('../shared/localDate');
const { refreshReadViews } = require('../db/readViews');

const START = addDaysToIsoDate(todayIso(), 60);
const END = addDaysToIsoDate(START, 2);
const SESSIONS = [{ date: addDaysToIsoDate(START, 1), start: '14:00', end: '15:00' }];
const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');

function stayWithSession(platform) {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Gite')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName, email) VALUES (1, 'Jean', 'Dupont', 'jean@x.fr')").run();
  db.prepare("INSERT INTO resources (id, name, price, priceType, quantity) VALUES (1, 'Bain', 30, 'per_hour', 1)").run();
  const stay = db.prepare("INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, platform) VALUES ('reservation', 1, 1, ?, ?, 2, ?)").run(START, END, platform).lastInsertRowid;
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, unitPrice, totalPrice, sessions) VALUES (?, 1, 1, 30, 30, ?)').run(stay, JSON.stringify(SESSIONS));
  return { model: devisModel.buildModel(db), stay };
}

test('prod-data-r3-4: a platform stay with a placed session reads « Séjour de plateforme », not the sessions', () => {
  const { model, stay } = stayWithSession('Booking');
  assert.equal(model.convertToDevisLockedReason(stay), 'Séjour de plateforme : devis non créé.');
  assert.equal(model.convertFromReservation(stay).error, 'Séjour de plateforme : devis non créé.');
});

test('prod-data-r3-4: a stay holding nothing keeps the sessions reason', () => {
  const { model, stay } = stayWithSession('direct');
  assert.match(model.convertToDevisLockedReason(stay), /séances sont placées/);
});
