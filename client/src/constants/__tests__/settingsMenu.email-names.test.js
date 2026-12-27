// specs/settings/settings-rationalization.md rule 29 — the settings search finds « Textes des e-mails » by the
// names the emails carry everywhere since guest-email-texts-made-simple, never by « J-2 ».
import { SETTINGS_KEYWORDS } from '../settingsKeywords';
import { EMAIL_DISPLAY_NAMES } from '../emailNames';
import { matchSettingsRow, normalize } from '../../utils/settingsSearch';

const textes = { label: 'Textes des e-mails', line: '', keywords: SETTINGS_KEYWORDS['/settings/emails/textes'] };

test('rule 29: every email name is a keyword of « Textes des e-mails »; the old codes are gone', () => {
  Object.values(EMAIL_DISPLAY_NAMES).forEach((name) => expect(textes.keywords).toContain(name));
  expect(textes.keywords).not.toContain('J-2');
  expect(textes.keywords).not.toContain('J-7');
});

test.each([
  ['accès', 'Accès et arrivée'],
  ['préparation', 'Préparation du séjour'],
  ['merci', 'Merci et avis'],
  ['rappel de solde', 'Rappel de solde'],
  ['acompte', 'Demande d’acompte'],
])('rule 29: « %s » finds « Textes des e-mails »', (query, keyword) => {
  const hit = matchSettingsRow(textes, query);
  expect(hit).not.toBeNull();
  expect(hit.keyword).toBe(keyword);
});

// specs/settings/settings-rationalization.md rule 27 — the summary's search: every word must be found in the name, the state line or a keyword; accents, case and punctuation ignored; the keyword that matched is said.
const logements = { label: 'Logements', line: '2 logements', keywords: ['Caution', 'Code de la boîte à clés'] };
const compte = { label: 'Mon compte', line: 'Second code non activé', keywords: ['Mot de passe', '2FA'] };
const emails = { label: 'E-mails & notifications', line: 'Envoi non configuré', keywords: ['SMTP', 'Gmail'] };
const banque = { label: 'Établissement', line: 'Domaine Solio', keywords: ['IBAN', 'SIRET'] };

test('rule 27: caution, iban, smtp, 2fa find their page and say the word', () => {
  expect(matchSettingsRow(logements, 'caution')).toEqual({ keyword: 'Caution' });
  expect(matchSettingsRow(banque, 'IBAN')).toEqual({ keyword: 'IBAN' });
  expect(matchSettingsRow(emails, 'smtp')).toEqual({ keyword: 'SMTP' });
  expect(matchSettingsRow(compte, '2fa')).toEqual({ keyword: '2FA' });
});

test('rule 27: accents and case ignored; a name match needs no keyword', () => {
  expect(matchSettingsRow(banque, 'etablis')).toEqual({ keyword: null });
  expect(matchSettingsRow(logements, 'boite')).toEqual({ keyword: 'Code de la boîte à clés' });
  expect(matchSettingsRow(emails, 'non configure')).toEqual({ keyword: null });
});

test('rule 27: every word must match; an empty query matches all; nonsense matches nothing', () => {
  expect(matchSettingsRow(logements, 'caution boite')).not.toBeNull();
  expect(matchSettingsRow(logements, 'caution iban')).toBeNull();
  expect(matchSettingsRow(logements, '   ')).toEqual({ keyword: null });
  expect(matchSettingsRow(compte, 'zzz')).toBeNull();
  expect(normalize('Wi-Fi  Côte')).toBe('wi fi cote');
});

test('rule 27: a hyphenated word stays one word — « j-2 » finds J-2, not every row with a 2', () => {
  const j2 = { label: 'Textes des e-mails', line: '', keywords: ['J-2', 'J-7'] };
  expect(matchSettingsRow(j2, 'j-2')).toEqual({ keyword: 'J-2' });
  expect(matchSettingsRow(logements, 'j-2')).toBeNull();
});
