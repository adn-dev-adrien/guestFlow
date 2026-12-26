// specs/devis/devis-accept-to-reservation.md rule 11 (added 2026-11-28, RR2-3 / RR2-17 of the loop round 2) — a bath session can never be
// placed on a devis: sessions need a reservation. The devis save refuses them (409 DEVIS_NO_SESSIONS), « Transformer en devis » refuses a
// stay that carries some, so a conversion never meets a placed session.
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

const SCHEMA = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');
const SESSIONS = [{ date: addDaysToIsoDate(START, 1), start: '14:00', end: '15:00' }];

function seed() {
  const db = new Database(':memory:');
  db.exec(SCHEMA);
  refreshReadViews(db);
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Gite')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName, email) VALUES (1, 'Jean', 'Dupont', 'jean@x.fr')").run();
  db.prepare("INSERT INTO resources (id, name, price, priceType, quantity) VALUES (1, 'Bain', 30, 'per_hour', 1)").run();
  return db;
}
const body = (selectedResources) => ({
  propertyId: 1, clientId: 1, startDate: START, endDate: END, adults: 2, selectedResources,
});

test('a devis created with a placed session is refused, nothing written', () => {
  const db = seed();
  const result = devisModel.buildModel(db).create(body([{ resourceId: 1, quantity: 1, sessions: SESSIONS }]));
  assert.equal(result.status, 409);
  assert.equal(result.code, 'DEVIS_NO_SESSIONS');
  assert.match(result.error, /réservation/);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM reservations WHERE kind = 'devis'").get().c, 0);
});

test('a devis updated with a placed session is refused; hours without sessions still save', () => {
  const db = seed();
  const model = devisModel.buildModel(db);
  const id = db.prepare("INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults, devisStatus) VALUES ('devis', 1, 1, ?, ?, 2, 'draft')").run(START, END).lastInsertRowid;
  const refused = model.update(id, body([{ resourceId: 1, quantity: 1, sessions: SESSIONS }]));
  assert.equal(refused.code, 'DEVIS_NO_SESSIONS');
  const empty = model.update(id, body([{ resourceId: 1, quantity: 1, sessions: [] }]));
  assert.notEqual(empty.code, 'DEVIS_NO_SESSIONS');
});

test('« Transformer en devis » is locked while the stay carries placed sessions, and never copies them', () => {
  const db = seed();
  const model = devisModel.buildModel(db);
  const stay = db.prepare("INSERT INTO reservations (kind, propertyId, clientId, startDate, endDate, adults) VALUES ('reservation', 1, 1, ?, ?, 2)").run(START, END).lastInsertRowid;
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, unitPrice, totalPrice, sessions) VALUES (?, 1, 1, 30, 30, ?)').run(stay, JSON.stringify(SESSIONS));
  assert.match(model.convertToDevisLockedReason(stay), /séances sont placées/);
  const result = model.convertFromReservation(stay);
  assert.equal(result.code, 'DEVIS_NO_SESSIONS');
  assert.equal(db.prepare("SELECT COUNT(*) c FROM reservations WHERE kind = 'devis'").get().c, 0);
  db.prepare('UPDATE reservation_resources SET sessions = NULL WHERE reservationId = ?').run(stay);
  assert.equal(model.convertToDevisLockedReason(stay), null);
});
