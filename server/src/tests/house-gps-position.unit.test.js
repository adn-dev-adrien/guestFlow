// specs/emails/session-confirmation-warm-and-calendar.md rule 13 — the house's GPS position: parse, normalise, refuse.
const test = require('node:test');
const assert = require('node:assert/strict');

let stored = {};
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

const { parsePosition, normalise, POSITION_MESSAGE } = require('../domains/catalogue/utils/geoPosition');
const { updateSettings } = require('../domains/settings/controllers/settingsController');

function call(company) {
  upserted = null;
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(p) { this.body = p; return this; } };
  updateSettings({ body: { company } }, res);
  return res;
}

test('rule 13 — « lat, lng » is read and normalised', () => {
  assert.deepEqual(parsePosition('45.1615892, 4.6299588'), { lat: 45.1615892, lng: 4.6299588 });
  assert.equal(normalise('45.1615892,4.6299588'), '45.1615892, 4.6299588');
  assert.equal(normalise('  45.16 ; -4.62 '), '45.16, -4.62');
});

test('rule 13 — a Google Maps link that contains the position is read (place pin, map centre, q=)', () => {
  assert.equal(normalise('https://www.google.com/maps/place/Solio/@45.1,4.6,17z/data=!3d45.1615892!4d4.6299588'), '45.1615892, 4.6299588');
  assert.equal(normalise('https://www.google.com/maps/@45.1615892,4.6299588,15z'), '45.1615892, 4.6299588');
  assert.equal(normalise('https://maps.google.com/?q=45.16,4.62'), '45.16, 4.62');
});

test('rule 13 — empty is allowed and stays empty', () => {
  assert.equal(normalise(''), '');
  assert.equal(normalise('   '), '');
  assert.equal(normalise(null), '');
  assert.equal(normalise(undefined), '');
});

test('rule 13 — out-of-range and unreadable values are refused (null)', () => {
  assert.equal(normalise('95, 4'), null);
  assert.equal(normalise('45, 190'), null);
  assert.equal(normalise('quelque part'), null);
  assert.equal(normalise('https://example.com/pas-de-position'), null);
  assert.equal(normalise('45.1'), null);
});

test('rule 13 — the refusal message is the one of the spec', () => {
  assert.equal(POSITION_MESSAGE, 'Position invalide : saisir « latitude, longitude » ou un lien Google Maps.');
});

test('rule 13 — the settings validator refuses with the French message, accepts empty and a link', () => {
  const { validateHousePosition } = require('../domains/settings/utils/settingsValidation');
  assert.equal(validateHousePosition(''), null);
  assert.equal(validateHousePosition('https://www.google.com/maps/@45.16,4.62,15z'), null);
  assert.equal(validateHousePosition('nulle part'), POSITION_MESSAGE);
});

test('rule 13 — PUT /api/settings stores a Google link as « lat, lng »', () => {
  call({ position: 'https://www.google.com/maps/@45.1615892,4.6299588,15z' });
  assert.equal(upserted.companyPosition, '45.1615892, 4.6299588');
});

test('rule 13 — PUT /api/settings refuses garbage with 400 { field, message } and writes nothing', () => {
  const res = call({ position: 'quelque part' });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.field, 'companyPosition');
  assert.equal(res.body.message, POSITION_MESSAGE);
  assert.equal(upserted, null);
});

test('rule 13 — PUT /api/settings accepts an emptied field (stored empty)', () => {
  call({ position: '' });
  assert.equal(upserted.companyPosition, '');
});
