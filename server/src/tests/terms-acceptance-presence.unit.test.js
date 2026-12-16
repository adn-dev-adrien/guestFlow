// the owner-read-views spec rule 9 — a converted devis with a terms acceptance still blocks a deletion once the point check
// asks the settings owner instead of an `EXISTS` on its table.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { hasTermsAcceptanceIn } = require('../domains/settings/models/termsAcceptancePresenceModel');
const { findConvertedDevisWithTermsAcceptance } = require('../domains/clients/models/deletionGuardModel');

function db() {
  const d = new Database(':memory:');
  d.exec(`CREATE TABLE reservations (id INTEGER PRIMARY KEY, kind TEXT, convertedReservationId INTEGER);
          CREATE TABLE terms_acceptances (id INTEGER PRIMARY KEY, reservationId INTEGER);
          INSERT INTO reservations VALUES (1, 'devis', 10), (2, 'devis', NULL), (3, 'stay', NULL), (4, 'devis', 11);
          INSERT INTO terms_acceptances (reservationId) VALUES (1), (2);`);
  return d;
}

test('hasTermsAcceptanceIn: true when one of the reservations has an acceptance, false otherwise or for no id', () => {
  const d = db();
  assert.equal(hasTermsAcceptanceIn(d, [3, 1]), true);
  assert.equal(hasTermsAcceptanceIn(d, [3, 4]), false);
  assert.equal(hasTermsAcceptanceIn(d, []), false);
});

test('findConvertedDevisWithTermsAcceptance: only a converted devis with an acceptance counts', () => {
  const d = db();
  const ask = (ids) => Boolean(findConvertedDevisWithTermsAcceptance(d, ids.map(() => '?').join(', '), ids));
  assert.equal(ask([1, 3]), true);
  assert.equal(ask([2]), false, 'a devis not converted does not count, even with an acceptance');
  assert.equal(ask([4]), false, 'a converted devis without an acceptance does not count');
  assert.equal(ask([3]), false);
});
