// specs/guest-app/guest-app-bath-session-access.md rule 3 — the confirmations A (website) and B (gift voucher) give the link of « Mon bain »: `{{sessionAppUrl}}` under `{{#if hasSessionApp}}`, the wording
// the owner gave, nothing at all (not even a blank line) while the app is off for the resource; a stored template is rewritten only where it is still the previous default.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { DEFAULT_TEMPLATES, sessionConfirmationBody } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const { renderTemplate } = require('../domains/emails/utils/emailTemplateRenderer');
const { runSessionAppLinkMigration, PREVIOUS_BODIES } = require('../migrations/migrateSessionAppLink');
const { VARIABLES, FLAGS } = require('../domains/emails/utils/templateTokens');

const KEYS = ['session_booking_confirmation', 'voucher_use_confirmation'];
const template = (key) => DEFAULT_TEMPLATES.find((t) => t.stableKey === key);
const render = (key, lang, flags) => {
  const t = template(key);
  const side = lang === 'en' ? { subject: t.subjectEn, body: t.bodyEn } : { subject: t.subject, body: t.body };
  return renderTemplate(side, { vars: { sessionAppUrl: 'https://bain.example.test/b/ABC', clientFirstName: 'Marie' }, flags: { hasCgvUrl: false, hasCompanyPhone: false, ...flags } }).body;
};

test('rule 3: both defaults carry the owner’s sentence and the link, in French and in English', () => {
  KEYS.forEach((key) => {
    const fr = render(key, 'fr', { hasSessionApp: true });
    assert.ok(fr.includes('Tout ce qu\'il vous faut pour votre séance est dans une application rien que pour vous :\nOuvrir Mon bain : https://bain.example.test/b/ABC'), key);
    const en = render(key, 'en', { hasSessionApp: true });
    assert.ok(en.includes('Everything you need for your session is in an app just for you:\nOpen Mon bain: https://bain.example.test/b/ABC'), key);
  });
});

test('rule 3: while the app is off for the resource the sentence and its link are left out, with no blank line behind', () => {
  KEYS.forEach((key) => {
    const off = render(key, 'fr', { hasSessionApp: false });
    assert.equal(off.includes('Mon bain'), false);
    assert.equal(off.includes('/b/ABC'), false);
    assert.equal(/\n\n\n/.test(off), false, 'no stray blank line');
    const without = renderTemplate({ subject: '', body: sessionConfirmationBody({ en: false, voucher: key === KEYS[1], app: false }) }, { vars: { clientFirstName: 'Marie' }, flags: { hasCgvUrl: false, hasCompanyPhone: false } }).body;
    assert.equal(off, without, 'the text is exactly the previous default');
  });
});

test('rule 3: the variable and its condition are declared for the two templates', () => {
  const tokens = VARIABLES.filter((t) => t.name === 'sessionAppUrl');
  assert.deepEqual([tokens.length, tokens[0].label, tokens[0].templates], [1, 'Lien Mon bain', KEYS]);
  assert.deepEqual(FLAGS.find((f) => f.name === 'hasSessionApp').templates, KEYS);
});

test('rule 3: a stored template is rewritten only where it is still the previous default', () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE email_templates (id INTEGER PRIMARY KEY, stableKey TEXT, subject TEXT, body TEXT, subjectEn TEXT, bodyEn TEXT, updatedAt TEXT)');
  const insert = db.prepare('INSERT INTO email_templates (stableKey, subject, body, subjectEn, bodyEn) VALUES (?, ?, ?, ?, ?)');
  insert.run(KEYS[0], 's', PREVIOUS_BODIES[KEYS[0]].body, 'e', PREVIOUS_BODIES[KEYS[0]].bodyEn);
  insert.run(KEYS[1], 's', `${PREVIOUS_BODIES[KEYS[1]].body}\nMerci !`, 'e', PREVIOUS_BODIES[KEYS[1]].bodyEn);
  assert.equal(runSessionAppLinkMigration(db), 1);
  const rows = db.prepare('SELECT stableKey, body, bodyEn FROM email_templates ORDER BY id').all();
  assert.equal(rows[0].body, template(KEYS[0]).body);
  assert.equal(rows[0].bodyEn, template(KEYS[0]).bodyEn);
  assert.equal(rows[1].body.endsWith('Merci !'), true, 'a reworded template is the operator’s');
  assert.equal(runSessionAppLinkMigration(db), 0, 'a second run changes nothing');
});
