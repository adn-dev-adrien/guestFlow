// specs/emails/stay-confirmation-calendar-invitation.md rule 9 and specs/emails/outside-stay-email-log.md rule 26 — the stored template « Annulation de séance »: seeded FR and EN, never automatic, owned by both bath plugins, scoped chips,
// a preview on sample facts, and no sentence about the calendar.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const registry = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const { ensureDefaultEmailTemplates } = require('../domains/emails/models/defaultEmailTemplatesSeed');
const tokens = require('../domains/emails/utils/templateTokens');
const { sampleFacts } = require('../domains/emails/utils/outsideMailSamples');
const { OUTSIDE_STAY_TEMPLATE_KEYS, AUTOMATIC_KEYS, renderOutsideMail } = require('../domains/emails/utils/outsideMailTemplates');
const { displayNameOf } = require('../domains/emails/utils/emailTimeline');
const { templateAutoSends } = require('../domains/emails/utils/autoSendPolicy');
const { templateWhenLabel } = require('../domains/emails/utils/templateWhen');

const KEY = 'session_cancellation_notice';
const shipped = registry.DEFAULT_TEMPLATES.find((t) => t.stableKey === KEY);

test('rule 9 — seeded FR and EN, outside a stay, manual, never in the date-driven queue, owned by both bath plugins', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE email_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT, stableKey TEXT UNIQUE, name TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, dayOffset INTEGER NOT NULL,
    sendMode TEXT NOT NULL DEFAULT 'manual', enabled INTEGER NOT NULL DEFAULT 1, anchor TEXT NOT NULL DEFAULT 'start', subjectEn TEXT NOT NULL DEFAULT '', bodyEn TEXT NOT NULL DEFAULT '',
    createdAt TEXT DEFAULT (datetime('now')), updatedAt TEXT DEFAULT (datetime('now')))`);
  ensureDefaultEmailTemplates(db, { logger: { log() {} } });
  const row = db.prepare('SELECT * FROM email_templates WHERE stableKey = ?').get(KEY);
  assert.ok(row && row.subject && row.body && row.subjectEn && row.bodyEn);
  assert.deepEqual([row.anchor, row.sendMode, row.enabled, row.name], ['outsideStay', 'manual', 1, 'Annulation de séance']);
  assert.ok(registry.EVENT_TRIGGERED_STABLE_KEYS.includes(KEY));
  assert.ok(OUTSIDE_STAY_TEMPLATE_KEYS.includes(KEY));
  assert.equal(AUTOMATIC_KEYS.includes(KEY), false, 'a cancellation never leaves by itself');
  assert.equal(templateAutoSends(row), false, 'it does not arm the 08:00 pass');
  assert.deepEqual(registry.pluginsOfTemplate(KEY), ['hourly-resources', 'gift-vouchers']);
  assert.equal(displayNameOf(shipped), 'Annulation de séance');
  assert.match(templateWhenLabel(shipped), /suppression de la séance/i);
});

test('rule 9 — the default French text is the spec\'s, and the English one has the same shape', () => {
  assert.equal(shipped.subject, 'Votre {{resourceNameLower}} du {{sessionDayLabel}} est annulé');
  assert.equal(shipped.body, [
    'Bonjour{{#if hasClientFirstName}} {{clientFirstName}}{{/if}},',
    '',
    'Votre {{resourceNameLower}} du {{sessionDayLabel}}, de {{sessionStartLabel}} à {{sessionEndLabel}}, est annulé.',
    '',
    'Une question ? Répondez simplement à ce mail{{#if hasCompanyPhone}}, ou appelez-nous au {{companyPhone}}{{/if}}.',
    '',
    'À très bientôt,',
    '{{senderName}}',
  ].join('\n'));
  assert.equal(shipped.subjectEn, 'Your {{resourceNameLower}} on {{sessionDayLabel}} is cancelled');
  assert.equal(shipped.bodyEn.split('\n').length, shipped.body.split('\n').length);
  for (const text of [shipped.body, shipped.bodyEn]) assert.equal(/calendar|calendrier|agenda/i.test(text), false);
});

test('rule 9 — every name the shipped texts use is in the catalogue of its own template, on both sides', () => {
  const allowed = tokens.templateAllowed(KEY);
  for (const field of ['subject', 'body', 'subjectEn', 'bodyEn']) assert.equal(tokens.tokenError(field, shipped[field], allowed), null, field);
  const chips = tokens.chipsForTemplate({ stableKey: KEY, subject: '', body: '' });
  const names = [...chips.variables, ...chips.conditions].map((c) => c.name);
  assert.ok(['resourceNameLower', 'sessionDayLabel', 'sessionStartLabel', 'sessionEndLabel', 'clientFirstName', 'hasClientFirstName', 'companyPhone', 'senderName'].every((n) => names.includes(n)));
  assert.equal(names.includes('voucherCode'), false);
  assert.equal(names.includes('sessionRecap'), false, 'a cancellation prints no recap');
});

test('rule 9 — the preview on sample facts reads the sentence in both languages', () => {
  const settings = { companyPhone: '06 15 73 93 37', companyName: 'Domaine Solio', smtpFromName: 'Domaine Solio' };
  for (const lang of ['fr', 'en']) {
    const facts = sampleFacts(KEY, lang, { today: '2026-12-10' }); // date-literal-ok: an injected clock, the day is only formatted
    const out = renderOutsideMail(shipped, { lang, vars: facts.vars, flags: facts.flags, settings });
    assert.ok(out.subject.includes(lang === 'fr' ? 'bain nordique' : 'nordic bath') && /cancel|annul/.test(out.subject));
    assert.ok(out.text.includes('Camille'));
    assert.equal(/\{\{|\}\}/.test(out.text + out.subject), false);
  }
});

test('rule 9 — a client with no first name still gets a greeting', () => {
  const out = renderOutsideMail(shipped, { lang: 'fr', vars: { resourceNameLower: 'bain nordique', sessionDayLabel: 'samedi 12 décembre', sessionStartLabel: '18 h', sessionEndLabel: '20 h' }, flags: {}, settings: {} });
  assert.match(out.text, /^Bonjour,\n/);
});
