// specs/platforms/abritel-mail-intake.md rules 9-10 — the payment block, with the core's own commission formula.
const test = require('node:test');
const assert = require('node:assert/strict');
// The `platform` tax mode: the platform keeps the tax, the commission is gross − payout.
const statementCommission = ({ gross, payout }) => Math.round((gross - payout) * 100) / 100;
const { parseAbritelMail } = require('../mailParser');
const { paymentBlock } = require('../paymentBlock');
const { bookingMail, BOOKING_MAIL, EXTRAS_MAIL } = require('./fixtures');

const block = (text) => paymentBlock(parseAbritelMail(text).booking, { platform: 'Abritel', platformCommission: statementCommission });

test('656 / 78,72 / 577,28', () => {
  assert.deepEqual(block(BOOKING_MAIL), {
    ok: true, commission: 78.72,
    block: { platformGrossAmount: 656, platformOptionsAmount: 0, platformTouristTaxAmount: 24, platformPayoutAmount: 577.28 },
  });
});

test('cleaning is the options amount of the gross', () => {
  const r = block(EXTRAS_MAIL);
  assert.deepEqual([r.block.platformGrossAmount, r.block.platformOptionsAmount, r.commission], [1222, 40, 73.32]);
});

test('parts that do not add up are refused', () => {
  assert.equal(block(bookingMail({ total: '700,00' })).ok, false);
});

test('a printed commission that does not match the payout is refused', () => {
  assert.equal(block(bookingMail({ commission: '78,73' })).ok, false);
});

test('a printed transaction fee is added to the commission, the payout agreeing', () => {
  const r = block(bookingMail({ fee: '10,00 €', payout: '567,28' }));
  assert.equal(r.commission, 88.72);
  assert.equal(block(bookingMail({ fee: '10,00 €' })).ok, false);
});
