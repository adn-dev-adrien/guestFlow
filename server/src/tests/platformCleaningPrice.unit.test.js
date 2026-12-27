// specs/sas/sas-cleaning-platform-price.md rules 1, 2, 4 and the edge cases — the pure price of the cleaning at a platform that bills one.
const test = require('node:test');
const assert = require('node:assert/strict');
const { platformCleaningPrice } = require('../domains/reservations/utils/platformCleaningPrice');

const FEES = JSON.stringify([
  { platform: 'Airbnb', cleaningNet: 80, choresNet: 22.92, net: 102.92 },
  { platform: 'Estiva Bnb', cleaningNet: 0, choresNet: 20, net: 20 },
]);
const at = (percent) => () => percent;
const price = (platform, fees = FEES, commission = 15.5) => platformCleaningPrice({ platform, platformCleaningFees: fees, commissionPercentOf: at(commission) });

test('rule 1: Airbnb at 15.5 % bills 122 euros, the grid\'s gross of the fee', () => {
  assert.equal(price('Airbnb'), 122);
});

test('rule 4: the match is by trimmed, lower-cased name — no platform is named in the code', () => {
  assert.equal(price('  airbnb '), 122);
  assert.equal(price('AIRBNB'), 122);
});

test('rule 2: no entry, a chores-only entry, a direct stay or no platform leave the catalogue price', () => {
  assert.equal(price('Booking.com'), null);
  assert.equal(price('Estiva Bnb'), null);
  assert.equal(price('direct'), null);
  assert.equal(price(''), null);
  assert.equal(price(null), null);
});

test('edge: malformed or non-list JSON leaves the catalogue price', () => {
  assert.equal(price('Airbnb', '{oops'), null);
  assert.equal(price('Airbnb', '{"platform":"Airbnb"}'), null);
  assert.equal(price('Airbnb', ''), null);
});

test('edge: a 0 % commission grosses nothing, whole euro up', () => {
  assert.equal(price('Airbnb', FEES, 0), 103);
});
