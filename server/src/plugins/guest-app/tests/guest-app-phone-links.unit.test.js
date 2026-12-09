// specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 21 — every `tel:` and `wa.me` link of the guest app comes from ONE helper
// (phoneDigits): a trunk 0 typed behind a country code, bracketed or not, is dropped; a short number stays itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const { internationalDigits, telDigits } = require('../phoneDigits');
const { contactView } = require('../booklet');
const places = require('../places');

test('rule 21: « +33 (0)6 … » and « 0033 (0)6 … » call a valid number, as WhatsApp opens it', () => {
  assert.equal(telDigits('+33 (0)6 12 34 56 78'), '+33612345678');
  assert.equal(telDigits('0033 (0)6 12 34 56 78'), '0033612345678');
  assert.equal(telDigits('+44 (0)7911 123456'), '+447911123456');
  assert.equal(telDigits('(0)6 12 34 56 78'), '0612345678');
});

test('rule 21: a trunk 0 typed after the country code without brackets is dropped too (tel and wa.me)', () => {
  assert.equal(telDigits('+33 06 12 34 56 78'), '+33612345678');
  assert.equal(telDigits('0033 06 12 34 56 78'), '0033612345678');
  assert.equal(internationalDigits('+33 06 12 34 56 78'), '33612345678');
  assert.equal(internationalDigits('0033 06 12 34 56 78'), '33612345678');
  assert.equal(internationalDigits('+33 06 12 34 56 78'), internationalDigits('06 12 34 56 78'));
});

test('rule 21: national, foreign and short numbers are left alone', () => {
  assert.equal(telDigits('06 12 34 56 78'), '0612345678');
  assert.equal(telDigits('+33 6 12 34 56 78'), '+33612345678');
  assert.equal(telDigits('+44 7911 123456'), '+447911123456');
  assert.equal(telDigits('15'), '15');
  assert.equal(telDigits('112'), '112');
  assert.equal(internationalDigits('+44 7911 123456'), '447911123456');
  assert.equal(internationalDigits('06 12 34 56 78'), '33612345678');
});

test('rule 21: a contact’s telUrl and whatsappUrl read the same number', () => {
  const view = contactView({ name: 'Sophie', phone: '+33 (0)6 12 34 56 78', whatsapp: '+33 (0)6 12 34 56 78' }, 'fr');
  assert.equal(view.telUrl, 'tel:+33612345678');
  assert.equal(view.whatsappUrl, 'https://wa.me/33612345678');
  assert.equal(contactView({ name: 'Samu', phone: '15' }, 'fr').telUrl, 'tel:15');
});

test('rule 21: a place’s telUrl comes from the same helper, even for a value stored before the phone was normalised', () => {
  const base = places.validatePlace({
    category: 'epicerie', nameFr: 'Épicerie', commune: 'Satillieu', position: '45.1502, 4.6151', driveMinutes: 5,
  }).place;
  const telOf = (phone) => places.guestPayload([{
    id: 1, ...base, phone, verifiedOn: '2099-07-01',
  }], { estate: { lat: 45.16, lng: 4.63 }, now: new Date('2099-07-07T10:00:00Z') }).places[0].telUrl;
  assert.equal(telOf('0475123456'), 'tel:0475123456');
  assert.equal(telOf('+33 (0)4 75 12 34 56'), 'tel:+33475123456');
  assert.equal(telOf(null), null);
});
