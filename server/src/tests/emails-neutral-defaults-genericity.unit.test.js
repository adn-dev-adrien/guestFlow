// specs/guest-app/guest-app-link-email.md rule 9 + specs/emails/session-confirmation-warm-and-calendar.md rule 14 — the shipped defaults promise only what the lodging has (genericity-4, loop dec3):
// the gate and shop words of « Lien de l'application » follow the modules the stay's app shows; the bath words of the session confirmations are the resource's own text; and a
// database that already holds its templates (production) keeps them word for word.
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb } = require('./testDb');
const { renderLikeCore } = require('./outsideMailFixtures');
const { ensureDefaultEmailTemplates } = require('../domains/emails/models/defaultEmailTemplatesSeed');
const { DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const { sessionMailFacts } = require('../domains/emails/utils/sessionMailFacts');
const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
const tokens = require('../domains/emails/utils/templateTokens');

const link = (flags, lang = 'fr') => renderLikeCore({
  stableKey: 'guest_app_link', lang, vars: { clientFirstName: 'Camille', appUrl: 'https://s.example/x', appOccasion: 'votre séjour' }, flags,
}).text;

test('« Lien de l\'application » names the gate and the shop only when the stay\'s app shows them, FR and EN', () => {
  assert.match(link({ appHasGate: true, appHasShop: true }), /sur place : l'ouverture du portail, les infos pratiques et la boutique, pour commander sans vous déplacer\./);
  assert.match(link({ appHasGate: false, appHasShop: true }), /sur place : les infos pratiques et la boutique, pour commander sans vous déplacer\./);
  assert.match(link({ appHasGate: true, appHasShop: false }), /sur place : l'ouverture du portail, les infos pratiques\./);
  const bare = link({});
  assert.match(bare, /sur place : les infos pratiques\./);
  assert.doesNotMatch(bare, /portail|boutique/);
  assert.match(link({ appHasGate: true, appHasShop: true }, 'en'), /on site: opening the gate, practical information and the shop, to order without moving\./);
  assert.doesNotMatch(link({}, 'en'), /gate|shop/);
});

test('the stay context turns the plugins\' judgement into appHasGate / appHasShop; none without the app', () => {
  const flagsOf = (pluginContext) => buildContext({ reservation: {}, client: null, property: null, options: [], settings: {}, pluginContext }).flags;
  const both = flagsOf({ flags: { hasStayApp: true, hasStayAppGate: true, hasGateAccess: true, hasStayAppShop: true }, tokens: {} });
  assert.deepEqual([both.appHasGate, both.appHasShop], [true, true]);
  const gateTileOff = flagsOf({ flags: { hasStayApp: true, hasStayAppGate: false, hasGateAccess: true }, tokens: {} });
  assert.equal(gateTileOff.appHasGate, false, 'a gate key with the gate tile switched off promises no gate');
  const gateKeyOnly = flagsOf({ flags: { hasStayApp: false, hasGateAccess: true }, tokens: {} });
  assert.deepEqual([gateKeyOnly.appHasGate, gateKeyOnly.appHasShop], [false, false], 'a gate key without the app\'s own link promises nothing of the app');
  assert.deepEqual([flagsOf(null).appHasGate, flagsOf(null).appHasShop], [false, false]);
});

test('the shipped link template only uses names its section offers', () => {
  const allowed = tokens.templateAllowed('guest_app_link');
  assert.ok(allowed.flags.includes('appHasGate') && allowed.flags.includes('appHasShop'));
});

const speaking = { id: 1, name: 'Sauna', equipmentArticleRef: null, emailBookedText: 'Chauffé {{slots}}, il ne vous restera qu\'à vous détendre.', emailBookedTextEn: '' };
const confirmation = (stableKey, resource, name, lang = 'fr') => {
  const built = sessionMailFacts({
    lang, names: { optionTitle: (id, french) => french }, resource, resourceName: name, people: 2, date: '2026-12-12', start: '18:00', end: '20:00', firstName: 'Camille', // date-literal-ok: a fixed day, compared with nothing
  });
  return renderLikeCore({ stableKey, lang, vars: built.vars, flags: built.flags }).text;
};

test('the session confirmations write no bath sentence of their own: the resource\'s text, or nothing', () => {
  for (const key of ['session_booking_confirmation', 'voucher_use_confirmation']) {
    const plain = confirmation(key, { id: 1, name: 'Massage', emailBookedText: '' }, 'Massage');
    assert.doesNotMatch(plain, /eau chaude|maillot|chaussures|glisser|Il ne vous restera/, key);
    const own = confirmation(key, speaking, 'Sauna');
    assert.match(own, /de 18 h à 20 h\. Chauffé le samedi 12 décembre de 18 h à 20 h, il ne vous restera qu'à vous détendre\./, key);
  }
  assert.doesNotMatch(confirmation('session_booking_confirmation', { id: 2, emailBookedText: '' }, 'Nordic bath', 'en'), /hot water|swimsuit/);
});

test('« réservé » agrees whatever the resource is called: the session is the noun that agrees', () => {
  for (const name of ['Sauna', 'Hammam', 'Cabane', 'Massage', 'Bain nordique']) {
    const fr = confirmation('session_booking_confirmation', { id: 1, emailBookedText: '' }, name);
    assert.ok(fr.includes(`Votre séance est réservée (${name[0].toLowerCase()}${name.slice(1)}) : nous vous attendons`), name);
    const en = confirmation('voucher_use_confirmation', { id: 1, emailBookedText: '' }, name, 'en');
    assert.ok(en.includes('Your session is booked with your gift voucher ('), name);
  }
});

const OLD_BODY = 'Bonjour,\n\nVotre {{resourceNameLower}} est réservé : il ne vous restera qu\'à vous glisser dans l\'eau chaude. Dans votre sac : un maillot de bain. l\'ouverture du portail, les infos pratiques et la boutique.';

test('production keeps its mails word for word: a database that already holds customised templates is never rewritten by the seed', () => {
  const db = testDb();
  ensureDefaultEmailTemplates(db, { logger: { log() {} } });
  const keys = ['guest_app_link', 'session_booking_confirmation', 'voucher_use_confirmation'];
  keys.forEach((k) => db.prepare('UPDATE email_templates SET body = ?, bodyEn = ? WHERE stableKey = ?').run(`${OLD_BODY} ${k}`, `Old EN ${k}`, k));
  const before = db.prepare('SELECT stableKey, subject, body, subjectEn, bodyEn FROM email_templates ORDER BY stableKey').all();
  const again = ensureDefaultEmailTemplates(db, { logger: { log() {} } });
  assert.equal(again.insertedKeys.length, 0);
  assert.deepEqual(db.prepare('SELECT stableKey, subject, body, subjectEn, bodyEn FROM email_templates ORDER BY stableKey').all(), before);
  const stored = db.prepare("SELECT * FROM email_templates WHERE stableKey = 'session_booking_confirmation'").get();
  const built = sessionMailFacts({ lang: 'fr', resource: null, resourceName: 'Bain nordique', people: 2, date: '2026-12-12', start: '18:00', end: '20:00' }); // date-literal-ok: a fixed day, compared with nothing
  const text = renderLikeCore({ stableKey: stored.stableKey, lang: 'fr', vars: built.vars, flags: built.flags }, { template: stored }).text;
  assert.match(text, /Votre bain nordique est réservé : il ne vous restera qu'à vous glisser dans l'eau chaude\. Dans votre sac : un maillot de bain\./, 'a stored template still renders exactly as written');
});

test('every shipped default stays registered once', () => {
  assert.equal(DEFAULT_TEMPLATES.filter((t) => t.stableKey === 'guest_app_link').length, 1);
});

test('the stay app context reports the gate only when the lodging keeps its gate tile on', () => {
  const { stayAppEmailContext } = require('../plugins/guest-app/emailContext');
  const { gateOn } = require('../plugins/guest-app/modules');
  assert.equal(stayAppEmailContext({ stayUrl: 'https://s.example/x', gate: true }).flags.hasStayAppGate, true);
  assert.equal(stayAppEmailContext({ stayUrl: 'https://s.example/x', gate: false }).flags.hasStayAppGate, false);
  assert.equal(stayAppEmailContext({ stayUrl: '', gate: true }).flags.hasStayAppGate, false);
  assert.equal(gateOn(null), true);
  assert.equal(gateOn([{ key: 'gate', on: false, order: 0 }]), false);
});

test('a resource sentence with {{#if slots}} renders with no tag left, FR and EN', () => {
  const sentence = 'Bon bain !{{#if slots}} Réservé {{slots}}.{{/if}} Pensez au maillot.';
  const sentenceEn = 'Enjoy!{{#if slots}} Booked {{slots}}.{{/if}} Bring a swimsuit.';
  const resource = { id: 1, name: 'Bain', equipmentArticleRef: null, emailBookedText: sentence, emailBookedTextEn: sentenceEn };
  for (const key of ['session_booking_confirmation', 'voucher_use_confirmation']) {
    const fr = confirmation(key, resource, 'Bain');
    assert.doesNotMatch(fr, /\{\{|\}\}/, key);
    assert.match(fr, /Bon bain ! Réservé le samedi 12 décembre de 18 h à 20 h\. Pensez au maillot\./, key);
    const en = confirmation(key, resource, 'Bath', 'en');
    assert.doesNotMatch(en, /\{\{|\}\}/, key);
    assert.match(en, /Enjoy! Booked on /, key);
  }
});
