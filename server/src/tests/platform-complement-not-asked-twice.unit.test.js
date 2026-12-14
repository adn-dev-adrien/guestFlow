// specs/payments/reservation-refunds.md rule 38 + specs/platforms/platform-payment-entry.md (loop r1 prod-data-4) — replay of the sequence behind
// the four past stays that were collected beyond their price: a platform stay's arrival complement is the lines routed to it and nothing else;
// a payout (the brut) covering more, or entered later, never makes the engine ask a line a second time. What a complement collected beyond
// what the stay now asks stays on the books as it was collected (the platform reader leaves it out by design — the operator reads it in the
// report of the fixer, not in the fiche).
const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateReservationQuote } = require('../domains/pricing/utils/pricing');
const { engineDb, STAY } = require('./directInstallmentsEngineFixtures');

function platformQuote(extra) {
  const db = engineDb([]);
  db.prepare("INSERT INTO options (id, title, price, priceType) VALUES (1, 'Linge', 16, 'fixed')").run();
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (1, 1)').run();
  return calculateReservationQuote({
    ...STAY, db, platform: 'Abracadaroom', platformTakesDeposit: false, selectedOptions: [{ optionId: 1, quantity: 1, inComplement: 1 }], ...extra,
  });
}

test('prod-data-4 — the complement of a platform stay asks its routed line once, whatever the brut entered before or after', () => {
  for (const brut of [undefined, 300, 316]) {
    const quote = platformQuote(brut === undefined ? {} : { platformGrossAmount: brut });
    assert.equal(quote.complementAmount, 16, `brut ${brut}`);
    assert.deepEqual(quote.complementDetailLines.map((l) => l.kind), ['option'], `brut ${brut}: no remainder line`);
  }
});

test('prod-data-4 — a complement collected 0,60 € above what the platform stay asks keeps what was collected, and the quote does not claim it back', () => {
  const quote = platformQuote({ platformGrossAmount: 300, complementPaid: true, complementAmount: 16.6, balancePaid: true });
  assert.equal(quote.complementAmount, 16.6, 'the books follow the money collected');
  assert.equal(quote.complementCollectedExcessTtc, 0, 'a platform stay holds no trop-perçu (rule 38): the operator reads the report');
});
