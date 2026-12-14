// specs/payments/direct-installments.md rule 63 (loop r1 C14) — a price rise on an open plan whose installments are all paid is the
// plain arrival complement; « Reste de l'échéancier » names only what a CLOSED plan leaves to the arrival.
const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { engineDb, STAY } = require('./directInstallmentsEngineFixtures');

test('rule 63 — an open plan fully paid and a rise: the line is the complement\'s remainder, not « Reste de l’échéancier »', () => {
  const db = engineDb([[10000, true, false], [10000, true, false], [10000, true, false]]);
  const quote = calculateReservationQuote({ ...STAY, db, endDate: '2027-07-14' }); // date-literal-ok: engine input
  assert.equal(quote.complementAmount, 100, 'one night more');
  assert.deepEqual(quote.complementDetailLines.map((l) => l.kind), ['remainder']);
});

test('rule 63 — a closed plan still names its rest', () => {
  const db = engineDb([[8000, false, true], [8000, false, true], [8000, false, true]]);
  const quote = calculateReservationQuote({ ...STAY, db });
  assert.deepEqual(quote.complementDetailLines.map((l) => l.kind), ['installmentRest']);
});
