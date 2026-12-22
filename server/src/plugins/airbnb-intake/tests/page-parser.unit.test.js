// specs/platforms/airbnb-contact-userscript.md rules 7–11 — the host page of a reservation, read as text.
const test = require('node:test');
const assert = require('node:assert/strict');

const { parseAirbnbPage, languageOf } = require('../pageParser');
const {
  CODE, OTHER_CODE, wrapped, MANAGE, PAGE_CO_TRAVELLER_RESIDENCE, PAGE_BOOKER_RESIDENCE, PAGE_NO_RESIDENCE,
} = require('./contactFixtures');

test('rule 8: code, booker, phone with its bidi marks and a co-traveller’s residence', () => {
  const parsed = parseAirbnbPage({ code: CODE, text: PAGE_CO_TRAVELLER_RESIDENCE, manageText: MANAGE() });
  assert.deepEqual(parsed, { ok: true, code: CODE, bookerFirstName: 'Lucas', phone: '+33612345678', emailLanguage: 'fr', city: null });
});

test('rules 10–11: the booker’s own residence gives the language and the city, a co-traveller’s does not', () => {
  const parsed = parseAirbnbPage({ code: OTHER_CODE, text: PAGE_BOOKER_RESIDENCE, manageText: MANAGE() });
  assert.equal(parsed.emailLanguage, 'en');
  assert.equal(parsed.city, 'Montréal');
});

test('rule 10: no residence at all leaves the language and the city untouched', () => {
  const parsed = parseAirbnbPage({ code: CODE, text: PAGE_NO_RESIDENCE, manageText: MANAGE() });
  assert.equal(parsed.emailLanguage, null);
  assert.equal(parsed.city, null);
});

test('rule 10: the language table', () => {
  for (const country of ['France', 'Belgique', 'Suisse', 'Luxembourg', 'Monaco']) {
    assert.equal(languageOf({ booker: `Ville, ${country}` }), 'fr', country);
  }
  assert.equal(languageOf({ booker: 'Berlin, Allemagne' }), 'en');
  assert.equal(languageOf({ other: 'Genève, Suisse' }), 'fr');
  assert.equal(languageOf({}), null);
});

test('rule 9: no phone dialog is not an error', () => {
  const parsed = parseAirbnbPage({ code: CODE, text: PAGE_CO_TRAVELLER_RESIDENCE, manageText: '' });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.phone, null);
});

test('rule 9: the code of the page must be the code of the address', () => {
  const parsed = parseAirbnbPage({ code: OTHER_CODE, text: PAGE_CO_TRAVELLER_RESIDENCE, manageText: MANAGE() });
  assert.deepEqual([parsed.ok, parsed.code, parsed.message], [false, 'CODE_MISMATCH', 'Code de la page ≠ code de l’adresse']);
});

test('rule 9: a phone that is another traveller’s is refused', () => {
  const parsed = parseAirbnbPage({ code: CODE, text: PAGE_CO_TRAVELLER_RESIDENCE, manageText: MANAGE('Claire') });
  assert.deepEqual([parsed.ok, parsed.code, parsed.message], [false, 'PHONE_OTHER_GUEST', 'Téléphone d’un autre voyageur ?']);
});

test('rule 9: a phone line that is not a number is refused', () => {
  for (const number of [wrapped('06 12 34 56 78'), 'bientôt', '', wrapped('+33 6')]) {
    const parsed = parseAirbnbPage({ code: CODE, text: PAGE_CO_TRAVELLER_RESIDENCE, manageText: MANAGE('Lucas', number) });
    assert.deepEqual([parsed.ok, parsed.code, parsed.message], [false, 'PHONE_UNREADABLE', 'Numéro illisible'], JSON.stringify(number));
  }
});

test('edge: an English page, or no page, is not recognised', () => {
  const english = 'Who’s coming?\nLucas Delmas\nConfirmation code\nHMN2HQHJAQ\n';
  for (const text of [english, '']) {
    const parsed = parseAirbnbPage({ code: CODE, text, manageText: '' });
    assert.deepEqual([parsed.ok, parsed.code], [false, 'PAGE_NOT_RECOGNISED']);
  }
});

test('rule 7: non-breaking spaces and bidi marks inside labels are normalised', () => {
  const text = PAGE_CO_TRAVELLER_RESIDENCE.replace('Code de confirmation', 'Code de confirmation').replace('Lieu de résidence', '‪Lieu de résidence');
  const parsed = parseAirbnbPage({ code: CODE, text, manageText: MANAGE() });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.emailLanguage, 'fr');
});
