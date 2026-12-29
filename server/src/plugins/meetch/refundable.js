/**
 * Rule 34 — what a cancelled stay can still give back to its guest on the insured base: the refund register's room, line
 * by line, without the tourist tax, the insurance line nor a premium already acquired.
 */

const sdk = require('../sdk');

function refundableOf(db, reservationId) {
  const register = sdk.coreModule('refundRegister').buildRegister(reservationId);
  if (!register) return 0;
  const insurance = new Set(db.prepare('SELECT id FROM read_options WHERE isCancellationInsurance = 1').all().map((o) => `opt:${o.id}`));
  const { toCents } = sdk.coreModule('money');
  const cents = register.payload.refundableLines
    .filter((line) => line.key !== 'touristTax' && !line.acquired && !insurance.has(line.key))
    .reduce((sum, line) => sum + toCents(line.refundableTtc), 0);
  return Math.max(0, cents) / 100;
}

module.exports = { refundableOf };
