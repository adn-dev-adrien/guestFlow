const test = require('node:test');
const assert = require('node:assert/strict');

// specs/settings/settings-rationalization.md rule 40 — Établissement « Téléphone » is judged like a guest contact's number;
// a stored value that does not pass stays saveable as it is.

let stored = {};
let upserted = null;
require.cache[require.resolve('../domains/settings/models/settingsModel')] = {
  exports: {
    upsert(payload) { upserted = payload; },
    read() { return stored; },
    updateLogoPath() {},
    smtpConfigured() { return false; },
    decryptedSmtpSettings() { return {}; },
    publicUrl() { return ''; },
  },
};
require.cache[require.resolve('../domains/settings/utils/settingsResponse')] = { exports: { shapeResponse: (row) => row } };

const validation = require('../domains/settings/utils/settingsValidation');
const { updateSettings } = require('../domains/settings/controllers/settingsController');

const put = async (body) => {
  upserted = null;
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(p) { this.body = p; return this; } };
  await updateSettings({ body }, res);
  return { res, written: upserted };
};

test('rule 40: validateCompanyPhone refuses text, keeps numbers, empty and the stored value', () => {
  assert.equal(validation.validateCompanyPhone('abc'), 'Un numéro de téléphone est attendu.');
  assert.equal(validation.validateCompanyPhone('1'.repeat(31)), 'Au plus 30 caractères.');
  assert.equal(validation.validateCompanyPhone('+33 (0)4 75 00 00 00'), null);
  assert.equal(validation.validateCompanyPhone(''), null);
  assert.equal(validation.validateCompanyPhone('04 75 00 00 00 (bureau)', ' 04 75 00 00 00 (bureau)'), null);
});

test('rule 40: PUT /settings refuses a text phone, writes nothing; the stored text is saveable unchanged', async () => {
  stored = { companyPhone: 'appelez-nous' };
  const refused = await put({ company: { phone: 'abc' } });
  assert.equal(refused.res.statusCode, 400);
  assert.equal(refused.written, null);
  assert.equal(refused.res.body.errors.companyPhone, 'Un numéro de téléphone est attendu.');
  const same = await put({ company: { phone: 'appelez-nous' } });
  assert.equal(same.res.statusCode, 200);
  assert.equal(same.written.companyPhone, 'appelez-nous');
  stored = {};
  assert.equal((await put({ company: { phone: '04 75 00 00 00' } })).res.statusCode, 200);
});
