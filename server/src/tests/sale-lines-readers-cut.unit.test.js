// specs/pricing/pricing-components.md §3 rules 31, 61, 63, 67, 91 — owner reading of 2026-11-15 (« éviter de toucher les anciens séjours ou les
// séjours déjà réservés »): the sale-line readers serve the stays booked once 4.2.0 is installed. `reservations.readsSaleLines` is 1 on a
// stay or a devis the application creates.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const db = require('../database');
const { readsSaleLines, markReadsSaleLines } = require('../domains/reservations/utils/saleLinesReaders');
const reservationsModel = require('../domains/reservations/models/reservationsModel');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

test('rule 91 (2026-11-15) — a stay the application books reads its sale lines; a hand-built schema is left as it is', () => {
  db.prepare("INSERT INTO properties (id, name, maxGuests, depositEnabled) VALUES (9771, 'Coupure', 6, 0)").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (9771, 'Alex', 'Coupure')").run();
  db.prepare("INSERT INTO pricing_rules (propertyId, label, pricePerNight, minNights) VALUES (9771, 'Standard', 90, 1)").run();
  const start = addDaysToIsoDate(todayIso(), 30);
  const result = reservationsModel.insertReservation(
    { propertyId: 9771, clientId: 9771, startDate: start, endDate: addDaysToIsoDate(start, 2), adults: 2, platform: 'direct' },
    { totalPrice: 180, finalPrice: 180, touristTaxTotal: 0, depositAmount: 0, balanceAmount: 180 },
    { blocksPreviousNight: 0, blocksNextNight: 0 },
  );
  const id = Number((result && (result.lastInsertRowid || result.id)) || db.prepare('SELECT MAX(id) AS id FROM reservations WHERE propertyId = 9771').get().id);
  assert.equal(db.prepare('SELECT readsSaleLines FROM reservations WHERE id = ?').get(id).readsSaleLines, 1);
  const bare = new Database(':memory:');
  // legacy schema: the subject is a reservations table without readsSaleLines
  bare.exec('CREATE TABLE reservations (id INTEGER PRIMARY KEY)');
  assert.equal(markReadsSaleLines(bare, 1), false);
});
