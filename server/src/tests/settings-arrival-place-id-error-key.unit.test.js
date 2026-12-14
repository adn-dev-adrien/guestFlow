const test = require('node:test');
const assert = require('node:assert/strict');

// specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 7 (reading of 2026-12-09, audit r2-studio « seen outside ») — the settings boundary
// keys its refusals by COLUMN (`arrivalGooglePlaceId` for the input `googlePlaceId`); the form maps that key back to its field (useSettingsForm ERROR_KEYS,
// SettingsArrivalSection `errors.arrivalGooglePlaceId`), so the refusal shows under the field. This pins the server half of that contract.

require.cache[require.resolve('../domains/settings/models/settingsModel')] = {
  exports: {
    upsert() { throw new Error('nothing may be written on a refusal'); },
    read() { return {}; },
    updateLogoPath() {},
    smtpConfigured() { return false; },
    decryptedSmtpSettings() { return {}; },
    publicUrl() { return ''; },
  },
};
require.cache[require.resolve('../domains/settings/utils/settingsResponse')] = { exports: { shapeResponse: (row) => row } };
const { updateSettings } = require('../domains/settings/controllers/settingsController');

test('a refused Google place id is answered under `arrivalGooglePlaceId`, the key the form reads, and nothing is written', async () => {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(p) { this.body = p; return this; } };
  await updateSettings({ body: { company: { googlePlaceId: 'court' } } }, res);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.errors.arrivalGooglePlaceId, /Identifiant Google invalide/);
  assert.deepEqual(Object.keys(res.body.errors), ['arrivalGooglePlaceId']);
});
