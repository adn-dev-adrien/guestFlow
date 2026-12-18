// specs/payments/quote-full-or-installments.md rules 1-2 — « Règlement des séjours directs »: the settings' `directPayment` group stores the two
// switches as 0/1 on their own columns and answers them as booleans; the new boot migration starts the general switch where a logement asks an acompte.
const test = require('node:test');
const assert = require('node:assert/strict');

let stored = { directDepositEnabled: 0, quoteInstallmentsEnabled: 0 };
let upserted = null;
require.cache[require.resolve('../domains/settings/models/settingsModel')] = {
  exports: {
    upsert(payload) { upserted = payload; stored = { ...stored, ...payload }; },
    read() { return stored; },
    updateLogoPath() {},
    smtpConfigured() { return false; },
    decryptedSmtpSettings() { return {}; },
    publicUrl() { return ''; },
  },
};

const { updateSettings } = require('../domains/settings/controllers/settingsController');
const { shapeResponse } = require('../domains/settings/utils/settingsResponse');

function call(directPayment) {
  upserted = null;
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(p) { this.body = p; return this; } };
  updateSettings({ body: { directPayment } }, res);
  return res;
}

test('the two switches are stored as 0 or 1 on their own columns, whatever the form sends', () => {
  assert.equal(call({ depositEnabled: true, quoteInstallmentsEnabled: false }).statusCode, 200);
  assert.deepEqual(upserted, { directDepositEnabled: 1, quoteInstallmentsEnabled: 0 });
  call({ quoteInstallmentsEnabled: 1 });
  assert.deepEqual(upserted, { quoteInstallmentsEnabled: 1 });
  call({ depositEnabled: '0' });
  assert.deepEqual(upserted, { directDepositEnabled: 0 });
});

test('the response answers both as booleans, off by default', () => {
  assert.deepEqual(shapeResponse({}).directPayment, { depositEnabled: false, quoteInstallmentsEnabled: false });
  assert.deepEqual(shapeResponse({ directDepositEnabled: 1, quoteInstallmentsEnabled: 1 }).directPayment, { depositEnabled: true, quoteInstallmentsEnabled: true });
});
