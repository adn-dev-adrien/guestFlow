// owner-read-views rule 9a — a converted devis with a terms acceptance still blocks a deletion once the point check
// asks the settings owner instead of an `EXISTS` on its table.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { hasTermsAcceptanceIn } = require('../domains/settings/models/termsAcceptancePresenceModel');
const { findConvertedDevisWithTermsAcceptance } = require('../domains/clients/models/deletionGuardModel');
const { testDb, insertRow, reservation } = require('./testDb');

function db() {
  const d = testDb();
  reservation(d, { id: 1, kind: 'devis', convertedReservationId: 10 });
  reservation(d, { id: 2, kind: 'devis' });
  reservation(d, { id: 3 });
  reservation(d, { id: 4, kind: 'devis', convertedReservationId: 11 });
  const termsVersionId = insertRow(d, 'terms_versions', {
    version: 1, markdownFr: 'm', markdownEn: 'm', htmlFr: 'h', htmlEn: 'h', variablesJson: '{}', contentHash: 'x', publishedAt: '2026-01-01', // date-literal-ok: fixture row, nothing compares with today
  });
  for (const reservationId of [1, 2]) insertRow(d, 'terms_acceptances', { reservationId, termsVersionId, acceptedAt: '2026-01-01' }); // date-literal-ok: fixture row, nothing compares with today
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
