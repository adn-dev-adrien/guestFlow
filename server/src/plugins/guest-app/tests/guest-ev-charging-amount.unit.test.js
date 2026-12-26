// specs/guest-app/guest-app-ev-charging.md rule 8 — the energy from two indexes, to 0,1 kWh, and the amount at the frozen price; rule 2 — the price setting.
const test = require('node:test');
const assert = require('node:assert/strict');
const { energyKwh, amountCents, indexKwh, priceCentsOf } = require('../evCharging');

test('rule 8 — the energy is end minus start, rounded to 0,1 kWh', () => {
  assert.equal(energyKwh(12456.9, 12480.3), 23.4);
  assert.equal(energyKwh(10, 10.04), 0);
  assert.equal(energyKwh(10, 10.05), 0.1);
  assert.equal(energyKwh(10, 10.149), 0.1);
  assert.equal(energyKwh(10, 10.15), 0.2);
});

test('rule 8 — a meter that reads in Wh is converted before the difference', () => {
  assert.equal(indexKwh(12480300, 'Wh'), 12480.3);
  assert.equal(indexKwh(12480.3, 'kWh'), 12480.3);
  assert.equal(indexKwh(12480.3, null), 12480.3);
  assert.equal(energyKwh(indexKwh(1000000, 'Wh'), indexKwh(1023400, 'Wh')), 23.4);
});

test('rule 11 — an index that went backwards is no energy at all', () => {
  assert.equal(energyKwh(500, 12), null);
});

test('rule 8 — the amount is the energy at the frozen price, to the cent', () => {
  assert.equal(amountCents(23.4, 35), 819);
  assert.equal(amountCents(12.3, 35), 431);
  assert.equal(amountCents(0.1, 35), 4);
  assert.equal(amountCents(0.1, 34), 3);
  assert.equal(amountCents(0, 35), 0);
});

test('rule 2 — the price is 0,01 € to 2,00 €, two decimals, and nothing else', () => {
  assert.equal(priceCentsOf('0.35'), 35);
  assert.equal(priceCentsOf(0.35), 35);
  assert.equal(priceCentsOf('2'), 200);
  assert.equal(priceCentsOf('0.01'), 1);
  [null, '', undefined, 'abc', '0', '0.00', '2.01', '3', '-1', '0.355'].forEach((bad) => assert.equal(priceCentsOf(bad), null, String(bad)));
});
