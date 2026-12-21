const test = require('node:test');
const assert = require('node:assert/strict');

// specs/guest-app/guest-app-establishment-contacts-and-directions.md rules 2 and 7 — the contact list and the destination typed in
// Réglages › Établissement: the validators, the settings boundary (path-keyed refusals, nothing written on a refusal) and the response.

let upserted = null;
require.cache[require.resolve('../domains/settings/models/settingsModel')] = {
  exports: {
    upsert(payload) { upserted = payload; },
    read() { return {}; },
    updateLogoPath() {},
    smtpConfigured() { return false; },
    decryptedSmtpSettings() { return {}; },
    publicUrl() { return ''; },
  },
};
require.cache[require.resolve('../domains/settings/utils/settingsResponse')] = { exports: { shapeResponse: (row) => row } };

const validation = require('../domains/settings/utils/settingsValidation');
const { updateSettings } = require('../domains/settings/controllers/settingsController');

const realResponse = (() => {
  delete require.cache[require.resolve('../domains/settings/utils/settingsResponse')];
  return require('../domains/settings/utils/settingsResponse');
})();

const fakeRes = () => ({
  statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(p) { this.body = p; return this; },
});
async function put(body) {
  upserted = null;
  const res = fakeRes();
  await updateSettings({ body }, res);
  return { res, written: upserted };
}

test('contacts: trimmed, empty fields as empty text, order kept', () => {
  const { contacts, errors } = validation.validateGuestContacts([
    { name: '  Sophie  ', role: 'Accueil', phone: '06 00 00 00 01' },
    { name: 'Adrien', email: 'adrien@example.com', whatsapp: '+33600000002' },
  ]);
  assert.deepEqual(errors, {});
  assert.deepEqual(contacts[0], { name: 'Sophie', role: 'Accueil', phone: '06 00 00 00 01', whatsapp: '', email: '' });
  assert.equal(contacts[1].email, 'adrien@example.com');
});

test('contacts: a name is required, each refusal keyed by row and field', () => {
  const { errors } = validation.validateGuestContacts([{ name: 'Ok' }, { name: 'Ok' }, { name: '  ', phone: '112' }]);
  assert.deepEqual(Object.keys(errors), ['guestContacts.2.name']);
});

test('contacts: a phone or WhatsApp that is not a number is refused (rule 2, loop dec2 round 3 studio-d3); « 15 », « 112 » and formatted numbers are kept', () => {
  const refused = validation.validateGuestContacts([
    { name: 'Accueil', phone: '06 12 34 56 78 (après 18 h)', whatsapp: '06 12 34 56 78 (après 18 h)' },
    { name: 'Gardien', phone: 'à demander' },
    { name: 'Trop court', phone: '1' },
    { name: 'Trop long', whatsapp: '1234567890123456' },
  ]).errors;
  assert.deepEqual(Object.keys(refused).sort(), ['guestContacts.0.phone', 'guestContacts.0.whatsapp', 'guestContacts.1.phone', 'guestContacts.2.phone', 'guestContacts.3.whatsapp']);
  assert.equal(refused['guestContacts.1.phone'], 'Un numéro de téléphone est attendu.');
  const kept = ['15', '112', '06 12 34 56 78', '+33 (0)6 12 34 56 78', '06.12.34.56.78', '06-12-34-56-78', '0033 6 12 34 56 78', '+44 7911 123456', '04/78/00/00/00'];
  assert.deepEqual(validation.validateGuestContacts(kept.map((phone) => ({ name: 'Ok', phone, whatsapp: phone }))).errors, {});
});

test('contacts: limits of each field, and an invalid e-mail', () => {
  const { errors } = validation.validateGuestContacts([{
    name: 'x'.repeat(81), role: 'y'.repeat(81), phone: '1'.repeat(31), whatsapp: '2'.repeat(31), email: 'pas-une-adresse',
  }]);
  assert.deepEqual(Object.keys(errors).sort(), ['guestContacts.0.email', 'guestContacts.0.name', 'guestContacts.0.phone', 'guestContacts.0.role', 'guestContacts.0.whatsapp']);
  assert.equal(errors['guestContacts.0.email'], 'E-mail invalide.');
  assert.deepEqual(validation.validateGuestContacts([{ name: 'a', email: `${'a'.repeat(115)}@b.fr` }]).errors, {});
  assert.equal(validation.validateGuestContacts([{ name: 'a', email: `${'a'.repeat(116)}@b.fr` }]).errors['guestContacts.0.email'], 'Au plus 120 caractères.');
});

test('contacts: 20 at most, and only a list', () => {
  const twenty = Array.from({ length: 20 }, (_, i) => ({ name: `C${i}` }));
  assert.deepEqual(validation.validateGuestContacts(twenty).errors, {});
  assert.equal(validation.validateGuestContacts([...twenty, { name: 'C20' }]).errors.guestContacts, '20 contacts au plus.');
  assert.equal(validation.validateGuestContacts('x').errors.guestContacts, 'Liste invalide.');
  assert.equal(validation.validateGuestContacts([{ name: 3 }]).errors['guestContacts.0.name'], 'Texte attendu.');
});

test('destination: name up to 120, place id of 10 to 200 safe characters', () => {
  assert.equal(validation.validateArrivalName(''), null);
  assert.equal(validation.validateArrivalName('Domaine Solio'), null);
  assert.match(validation.validateArrivalName('n'.repeat(121)), /120/);
  assert.equal(validation.validateGooglePlaceId(''), null);
  assert.equal(validation.validateGooglePlaceId('ChIJ-abc_1234567'), null);
  assert.match(validation.validateGooglePlaceId('court'), /Identifiant Google invalide/);
  assert.match(validation.validateGooglePlaceId('ChIJ avec espace 123'), /Identifiant Google invalide/);
});

test('PUT: the list is stored as JSON, the destination trimmed', async () => {
  const { res, written } = await put({ company: { guestContacts: [{ name: 'Sophie', phone: '06' }], arrivalName: '  Domaine Solio ', googlePlaceId: 'ChIJ1234567890' } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(JSON.parse(written.guestContactsJson), [{ name: 'Sophie', role: '', phone: '06', whatsapp: '', email: '' }]);
  assert.equal(written.arrivalName, 'Domaine Solio');
  assert.equal(written.arrivalGooglePlaceId, 'ChIJ1234567890');
});

test('PUT: a refusal names its row and field and writes nothing', async () => {
  const { res, written } = await put({ company: { guestContacts: [{ name: 'Ok' }, { name: 'Ok' }, { name: '' }], arrivalName: 'n'.repeat(130) } });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.code, 'SETTINGS_INVALID');
  assert.ok(res.body.errors['guestContacts.2.name']);
  assert.ok(res.body.errors.arrivalName);
  assert.equal(written, null);
});

test('PUT: a save that does not name the list leaves it alone', async () => {
  const { written } = await put({ company: { name: 'Solio' } });
  assert.equal(Object.prototype.hasOwnProperty.call(written, 'guestContactsJson'), false);
});

test('response: the company block carries the list and the destination, empty when never written', () => {
  const full = realResponse.shapeResponse({
    guestContactsJson: JSON.stringify([{ name: ' Sophie ', phone: '06' }, null, 'x']), arrivalName: ' Domaine ', arrivalGooglePlaceId: 'ChIJ1234567890', companyPosition: '45.1, 4.6',
  });
  assert.deepEqual(full.company.guestContacts, [{ name: 'Sophie', role: '', phone: '06', whatsapp: '', email: '' }]);
  assert.equal(full.company.arrivalName, 'Domaine');
  assert.equal(full.company.googlePlaceId, 'ChIJ1234567890');
  const empty = realResponse.shapeResponse({});
  assert.deepEqual(empty.company.guestContacts, []);
  assert.deepEqual(realResponse.shapeResponse({ guestContactsJson: 'not json' }).company.guestContacts, []);
});
