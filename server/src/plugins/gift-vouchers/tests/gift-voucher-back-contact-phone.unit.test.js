// specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 18c — the company phone is formatted by the server, once, for the PDF back and the website card (`offer().contact`).
const test = require('node:test');
const assert = require('node:assert/strict');
const { contactOf } = require('../voucherPdf');

const contact = (phone, email = '') => contactOf({ phone, email });

test('rule 18c — a French number typed as digits reads in pairs', () => {
  assert.equal(contact('0615739337'), '06 15 73 93 37');
  assert.equal(contact('06.15.73.93.37'), '06 15 73 93 37');
  assert.equal(contact(' 06  15 73 93 37 '), '06 15 73 93 37');
  assert.equal(contact('+33615739337'), '+33 6 15 73 93 37');
});

test('rule 18c — an international or free-form number stays readable as typed; the email still follows', () => {
  assert.equal(contact('+44 20 7946 0958'), '+44 20 7946 0958');
  assert.equal(contact('+32475123456'), '+32475123456');
  assert.equal(contact('04 75 12 34 56 poste 2'), '04 75 12 34 56 poste 2');
  assert.equal(contact('0615739337', 'a@b.fr'), '06 15 73 93 37 · a@b.fr');
  assert.equal(contact('', 'a@b.fr'), 'a@b.fr');
  assert.equal(contact('  ', ''), '');
});
