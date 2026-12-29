// specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 18c — the company phone is formatted by the server, once, for the PDF back and the website card (`offer().contact`).
const test = require('node:test');
const assert = require('node:assert/strict');
const { contactOf } = require('../voucherPdf');

const contact = (phone, email = '') => contactOf({ phone, email });

test('rule 18c — a French number typed as digits reads in pairs', () => {
  assert.equal(contact('0612345678'), '06 12 34 56 78');
  assert.equal(contact('06.12.34.56.78'), '06 12 34 56 78');
  assert.equal(contact(' 06  12 34 56 78 '), '06 12 34 56 78');
  assert.equal(contact('+33612345678'), '+33 6 12 34 56 78');
});

test('rule 18c — an international or free-form number stays readable as typed; the email still follows', () => {
  assert.equal(contact('+44 20 7946 0958'), '+44 20 7946 0958');
  assert.equal(contact('+32475123456'), '+32475123456');
  assert.equal(contact('04 75 12 34 56 poste 2'), '04 75 12 34 56 poste 2');
  assert.equal(contact('0612345678', 'a@b.fr'), '06 12 34 56 78 · a@b.fr');
  assert.equal(contact('', 'a@b.fr'), 'a@b.fr');
  assert.equal(contact('  ', ''), '');
});
