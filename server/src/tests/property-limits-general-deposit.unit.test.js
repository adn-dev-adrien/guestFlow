// specs/payments/quote-full-or-installments.md rule 2 — the form of a NEW logement has no property payload: the limits it reads carry the establishment's
// « Acompte » switch, so its acompte block is hidden like a saved logement's.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../database');
const { limits } = require('../domains/catalogue/controllers/propertiesController');

const answer = () => { let body; limits({}, { json: (b) => { body = b; } }); return body; };

test('the limits say whether the establishment asks an acompte, beside the bounds they always gave', () => {
  db.prepare('UPDATE app_settings SET directDepositEnabled = 0 WHERE id = 1').run();
  const off = answer();
  assert.equal(off.generalDepositOff, true);
  assert.ok(off.depositPercent && off.depositPercent.max === 99, 'the bounds are still there');
  db.prepare('UPDATE app_settings SET directDepositEnabled = 1 WHERE id = 1').run();
  assert.equal(answer().generalDepositOff, false);
});
