// specs/settings/settings-fewer-fields.md rules 13-15 — what an empty field stands for: the VAT number from the SIRET,
// the account holder from the company name, the review link from the Google identifier.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { tvaFromSiret, companyTvaOf, bankAccountHolderOf, googleReviewUrlOf } = require('../domains/settings/utils/settingsDerived');
const { shapeResponse } = require('../domains/settings/utils/settingsResponse');
const { buildContext } = require('../domains/emails/utils/emailContextBuilder');

test('rule 13 — the number is FR + key + SIREN, key = (12 + 3 × (SIREN mod 97)) mod 97', () => {
  assert.equal(tvaFromSiret('73282932000074'), 'FR44732829320');
  assert.equal(tvaFromSiret('732 829 320 00074'), 'FR44732829320', 'spaces are ignored');
  const siren = '123456789';
  const key = (12 + 3 * (Number(siren) % 97)) % 97;
  assert.equal(tvaFromSiret(`${siren}00012`), `FR${String(key).padStart(2, '0')}${siren}`);
});

test('rule 13 — a key below 10 keeps its leading zero', () => {
  const siren = String(Array.from({ length: 200 }, (_, i) => 100000000 + i).find((n) => (12 + 3 * (n % 97)) % 97 < 10));
  assert.match(tvaFromSiret(`${siren}00011`), /^FR0\d\d{9}$/);
});

test('rule 13 — an unreadable SIRET computes nothing', () => {
  for (const siret of ['', null, undefined, '1234', '7328293200007', 'abcdefghijklmn']) assert.equal(tvaFromSiret(siret), '');
});

test('rule 13 — the stored number wins (foreign company), else the computed one, never for a company outside VAT', () => {
  assert.equal(companyTvaOf({ companyTva: 'BE0123456789', companySiret: '73282932000074' }), 'BE0123456789');
  assert.equal(companyTvaOf({ companyTva: '', companySiret: '73282932000074' }), 'FR44732829320');
  assert.equal(companyTvaOf({ companyTva: '', companySiret: '73282932000074' }, { notSubject: true }), '');
  assert.equal(companyTvaOf({ companyTva: 'FR12345678901', companySiret: '73282932000074' }, { notSubject: true }), 'FR12345678901', 'stored data still prints');
  assert.equal(companyTvaOf({ companyTva: '', companySiret: '' }), '');
});

test('rule 14 — the account holder is the typed one, else the company name', () => {
  assert.equal(bankAccountHolderOf({ companyBankName: ' Solio SARL ', companyName: 'Domaine Solio' }), 'Solio SARL');
  assert.equal(bankAccountHolderOf({ companyBankName: '', companyName: 'Domaine Solio' }), 'Domaine Solio');
  assert.equal(bankAccountHolderOf({}), '');
});

test('rule 15 — the review link is the typed one, else built from the Google identifier', () => {
  assert.equal(googleReviewUrlOf({ googleReviewUrl: 'https://g.page/r/abc/review', arrivalGooglePlaceId: 'ChIJ1234567890' }), 'https://g.page/r/abc/review');
  assert.equal(googleReviewUrlOf({ googleReviewUrl: '', arrivalGooglePlaceId: 'ChIJ1234567890' }), 'https://search.google.com/local/writereview?placeid=ChIJ1234567890');
  assert.equal(googleReviewUrlOf({ googleReviewUrl: '', arrivalGooglePlaceId: '' }), '');
});

test('the settings response carries the derived values and keeps the typed ones as they are', () => {
  const row = { companyName: 'Domaine Solio', companySiret: '73282932000074', companyTva: '', companyBankName: '', arrivalGooglePlaceId: 'ChIJ1234567890', googleReviewUrl: '' };
  const out = shapeResponse(row, {}, { regime: 'subject', rate: 10, legalMention: null });
  const { depositRule, ...rest } = out.derived;
  assert.deepEqual(rest, { companyTva: 'FR44732829320', bankAccountHolder: 'Domaine Solio', googleReviewUrl: 'https://search.google.com/local/writereview?placeid=ChIJ1234567890' });
  assert.deepEqual(Object.keys(depositRule), ['general']);
  assert.equal(out.company.tva, '');
  assert.equal(out.emails.googleReviewUrl, '');
  const outside = shapeResponse(row, {}, { regime: 'not_subject', rate: 0, legalMention: 'x' });
  assert.equal(outside.derived.companyTva, '');
});

test('rule 14 — the e-mail bank block names the company when no holder is typed', () => {
  const settings = { companyName: 'Domaine Solio', companyIban: 'FR76 1234 5678', companyBankName: '' };
  const { vars } = buildContext({
    reservation: { id: 0, kind: 'reservation', reservationNumber: '202612007', startDate: '2027-03-20', endDate: '2027-03-23', depositAmount: 300, balanceAmount: 940, finalPrice: 1240, platform: 'direct', adults: 2 }, // date-literal-ok: pure schedule
    client: { firstName: 'Pierre' }, property: { name: 'La Granja', nameArticle: 'à' }, settings, today: '2026-12-13', // date-literal-ok: injected
  });
  assert.equal(vars.bankAccountName, 'Domaine Solio');
});
