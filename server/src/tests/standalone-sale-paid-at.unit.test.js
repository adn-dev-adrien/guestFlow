// specs/resources/outside-booking-fiche-page.md rule 27: a standalone sale payment is dated a real day, not in the future, not before today − 5 years.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const standaloneSale = require('../domains/payments/utils/standaloneSale');
const sales = require('../domains/payments/models/standaloneSalesModel');

const beer = Number(db.prepare("INSERT INTO options (title, price, priceType, sellableExternally, vatClass) VALUES ('Bière', 6.5, 'per_stay', 1, 'drinks')").run().lastInsertRowid);
sales.setExternalRate('drinks', 20);

const iso = (offsetDays, offsetYears = 0) => {
  const d = new Date();
  d.setFullYear(d.getFullYear() + offsetYears);
  d.setDate(d.getDate() + offsetDays);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(d);
};
const sellAndPay = (paidAt) => standaloneSale.sell({
  lines: [{ articleRef: `option:${beer}`, quantity: 1 }],
  payment: { tenders: [{ method: 'card', amountCents: 650 }], paidAt },
});

test('a payment date that is not a real day is refused PAID_AT_INVALID', () => {
  const out = sellAndPay('2031-02-30');
  assert.deepEqual([out.status, out.body.code, out.body.field], [400, 'PAID_AT_INVALID', 'paidAt']);
});

test('a future date is refused PAID_AT_FUTURE, a date older than 5 years PAID_AT_TOO_OLD', () => {
  assert.equal(sellAndPay(iso(1)).body.code, 'PAID_AT_FUTURE');
  assert.equal(sellAndPay(iso(0, -6)).body.code, 'PAID_AT_TOO_OLD');
});

test('today and an absent date are accepted', () => {
  assert.equal(sellAndPay(iso(0)).status, 200);
  assert.equal(sellAndPay(undefined).status, 200);
});
