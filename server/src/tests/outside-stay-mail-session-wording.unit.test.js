// specs/emails/outside-stay-email-log.md rule 6 — a row of no stay names its « where » « Séance du … », never « Passage du … ».
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mailLog = require('../domains/emails/utils/outsideStayMailLog');

test('the read-time fallback of a link e-mail without placeLabel says « Séance du »', () => {
  const shaped = mailLog.shape({ reservationId: null, saleRef: 'standalone:1', saleCustomerName: 'Jean Petit', saleSoldAt: '2026-12-12T09:00:00.000Z' }); // date-literal-ok — fixed fixture
  assert.equal(shaped.caption, 'Jean Petit · Séance du 12/12/2026');
});

test('the link e-mail writer labels its row « Séance du »', () => {
  const src = fs.readFileSync(path.join(__dirname, '../domains/payments/utils/standaloneSaleLinks.js'), 'utf8');
  assert.match(src, /placeLabel: `Séance du /);
  assert.doesNotMatch(src, /Passage du/);
});
