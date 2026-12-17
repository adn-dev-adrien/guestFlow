// specs/emails/outside-stay-email-templates (spec: outside-stay-email-log.md rules 16-23) — the five e-mails of no stay are stored templates: seeded FR + EN, locked in their mode, scoped chips, a
// preview on sample facts, a switch that stops the mail — and, above all, the shipped French and English read byte for byte what the plugins wrote before (rule 23).
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const registry = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const { ensureDefaultEmailTemplates } = require('../domains/emails/models/defaultEmailTemplatesSeed');
const tokens = require('../domains/emails/utils/templateTokens');
const { sampleFacts } = require('../domains/emails/utils/outsideMailSamples');
const { OUTSIDE_STAY_TEMPLATE_KEYS, AUTOMATIC_KEYS, renderOutsideMail } = require('../domains/emails/utils/outsideMailTemplates');
const { displayNameOf, timeline } = require('../domains/emails/utils/emailTimeline');
const { templateAutoSends, anyTemplateAutoSends } = require('../domains/emails/utils/autoSendPolicy');
const { renderLikeCore } = require('./outsideMailFixtures');

const ADDED = ['session_booking_confirmation', 'voucher_use_confirmation', 'voucher_receipt', 'voucher_payment_link'];
const template = (key) => registry.DEFAULT_TEMPLATES.find((t) => t.stableKey === key);

function seeded() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE email_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT, stableKey TEXT UNIQUE, name TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, dayOffset INTEGER NOT NULL,
    sendMode TEXT NOT NULL DEFAULT 'manual', enabled INTEGER NOT NULL DEFAULT 1, anchor TEXT NOT NULL DEFAULT 'start', subjectEn TEXT NOT NULL DEFAULT '', bodyEn TEXT NOT NULL DEFAULT '',
    createdAt TEXT DEFAULT (datetime('now')), updatedAt TEXT DEFAULT (datetime('now')))`);
  ensureDefaultEmailTemplates(db, { logger: { log() {} } });
  return db;
}

// ── rule 16 — the seeds ──

test('rule 16 — four templates are seeded FR and EN, with their owner, their anchor and their mode; the link of a visit is the fifth of the section', () => {
  const db = seeded();
  for (const key of ADDED) {
    const row = db.prepare('SELECT * FROM email_templates WHERE stableKey = ?').get(key);
    assert.ok(row, key);
    assert.ok(row.subject && row.body && row.subjectEn && row.bodyEn, `${key} has both languages`);
    assert.equal(row.anchor, 'outsideStay');
    assert.equal(row.enabled, 1);
    assert.ok(registry.EVENT_TRIGGERED_STABLE_KEYS.includes(key), `${key} never joins the date-driven queue`);
  }
  assert.deepEqual(OUTSIDE_STAY_TEMPLATE_KEYS, [...ADDED, 'visit_payment_request', 'outside_invoice', 'stay_invoice', 'session_cancellation_notice']);
  assert.deepEqual(ADDED.map((k) => registry.PLUGIN_OF_TEMPLATE[k]), ['hourly-resources', 'gift-vouchers', 'gift-vouchers', 'gift-vouchers']);
  assert.deepEqual(ADDED.map((k) => displayNameOf(template(k))), ['Confirmation de séance', 'Confirmation Mon bain', 'Bon cadeau', 'Lien de paiement du bon']);
});

test('rules 16, 22 — the three answers to the customer\'s own action leave by themselves, the payment link asks for money and stays manual', () => {
  assert.deepEqual(ADDED.map((k) => template(k).sendMode), ['auto', 'auto', 'auto', 'manual']);
  assert.deepEqual(AUTOMATIC_KEYS, ADDED.slice(0, 3));
  assert.ok(registry.PAYMENT_STABLE_KEYS.includes('voucher_payment_link'));
  for (const key of AUTOMATIC_KEYS) assert.ok(!registry.PAYMENT_STABLE_KEYS.includes(key), `${key} asks for no money`);
  assert.equal(templateAutoSends({ ...template('voucher_payment_link'), sendMode: 'auto', enabled: 1 }), false, 'a request for money is never a cron');
  const db = seeded();
  const model = { listEnabled: () => db.prepare('SELECT * FROM email_templates WHERE enabled = 1').all() };
  const armed = model.listEnabled().filter((t) => templateAutoSends(t) && !registry.EVENT_TRIGGERED_STABLE_KEYS.includes(t.stableKey));
  assert.deepEqual(armed.map((t) => t.stableKey), [], 'none of them arms the 08:00 pass');
  // The two installment mails (quote-full-or-installments rule 26) do arm the pass through their own runner: the three answers alone never do.
  assert.equal(anyTemplateAutoSends({ listEnabled: () => model.listEnabled().filter((t) => !registry.INSTALLMENT_NOTICE_KEYS.includes(t.stableKey)) }), false);
});

test('rule 21 — the page « Modèles » groups the five as « Bain et bons cadeaux », after the stay\'s moments', () => {
  const rows = OUTSIDE_STAY_TEMPLATE_KEYS.map((key) => ({ ...template(key), id: key }));
  const groups = timeline([...rows, { ...template('reservation_confirmation'), id: 'c' }]);
  const outside = groups.find((g) => g.id === 'outside');
  assert.equal(outside.label, 'Bain et bons cadeaux');
  assert.equal(outside.when, 'Envoyés à la réservation ou à l’achat, hors séjour');
  assert.deepEqual(outside.templates.map((t) => t.stableKey), OUTSIDE_STAY_TEMPLATE_KEYS);
  assert.equal(groups[groups.length - 1].id, 'outside');
});

// ── rule 18 — variables ──

const chipNames = (key) => {
  const chips = tokens.chipsForTemplate({ stableKey: key, subject: '', body: '' });
  return [...chips.variables, ...chips.conditions].map((c) => c.name);
};

test('rule 18 — each template offers the names of its own mail, and not another\'s', () => {
  assert.ok(['resourceName', 'sessionDate', 'sessionWhen', 'sessionPeople', 'sessionRecap', 'companyAddress', 'hasCompanyAddress', 'companyName'].every((n) => chipNames('session_booking_confirmation').includes(n)));
  assert.ok(['voucherTitle', 'voucherNumber', 'sessionIncluded', 'hasSessionPeople'].every((n) => chipNames('voucher_use_confirmation').includes(n)));
  assert.ok(['voucherParties', 'hasVoucherParties', 'voucherMessage', 'hasVoucherMessage', 'voucherCode', 'voucherIncluded', 'voucherValidUntil', 'voucherLink', 'hasVoucherLink', 'voucherRecap', 'hasVoucherRecap'].every((n) => chipNames('voucher_receipt').includes(n)));
  assert.ok(['voucherLabel', 'paymentLink', 'termsLink', 'hasTermsLink'].every((n) => chipNames('voucher_payment_link').includes(n)));
  assert.ok(['clientFirstName', 'paymentLink', 'paymentAmount', 'paymentLinkValidUntil'].every((n) => chipNames('visit_payment_request').includes(n)));
  assert.ok(!chipNames('voucher_receipt').includes('sessionWhen'));
  assert.ok(!chipNames('session_booking_confirmation').includes('voucherCode'));
  assert.ok(!chipNames('reservation_confirmation').includes('voucherCode'), 'a stay\'s e-mail never offers them');
});

test('rule 18 — the one validator refuses an unknown name in these templates, and accepts the names of the catalogue', () => {
  const allowed = tokens.templateAllowed();
  assert.equal(tokens.tokenError('body', 'Bonjour {{voucherCode}} {{#if hasVoucherLink}}{{voucherLink}}{{/if}}', allowed), null);
  const refused = tokens.tokenError('body', 'Bonjour {{voucherCodee}}', allowed);
  assert.equal(refused.unknown, 'voucherCodee');
  assert.equal(refused.suggestion.name, 'voucherCode');
});

test('rule 18 — every name the shipped texts use is in the catalogue of its own template, on both sides', () => {
  for (const key of OUTSIDE_STAY_TEMPLATE_KEYS) {
    const allowed = tokens.templateAllowed(key);
    for (const field of ['subject', 'body', 'subjectEn', 'bodyEn']) assert.equal(tokens.tokenError(field, template(key)[field], allowed), null, `${key}.${field}`);
  }
});

test('rule 18 — a name the template does not receive is refused by chips and validator alike: the stay\'s guest and property names render empty there', () => {
  const stayOnly = ['clientFirstName', 'clientLastName', 'clientFullName', 'propertyName', 'propertyWithArticle', 'companyEmail', 'clientHasEmail'];
  for (const key of ['session_booking_confirmation', 'voucher_use_confirmation', 'voucher_receipt', 'voucher_payment_link']) {
    // 2026-12-07 (session-confirmation-warm-and-calendar.md rule 5): the two session confirmations open on the first name.
    const names = key.endsWith('_confirmation') ? stayOnly.filter((name) => name !== 'clientFirstName') : stayOnly;
    for (const name of names) {
      assert.ok(!chipNames(key).includes(name), `${key} does not offer ${name}`);
      assert.equal(tokens.tokenError('body', `{{${name}}}`, tokens.templateAllowed(key)).unknown, name, `${key} refuses ${name}`);
    }
    for (const name of ['companyPhone', 'senderName', 'hasCompanyPhone']) assert.ok(chipNames(key).includes(name), `${key} keeps the house name ${name}`);
  }
  assert.ok(chipNames('session_booking_confirmation').includes('companyName') && chipNames('voucher_use_confirmation').includes('companyName'));
  assert.ok(!chipNames('voucher_receipt').includes('companyName'), 'the receipt is not given the company name');
  assert.equal(tokens.tokenError('body', '{{voucherCode}}', tokens.templateAllowed('session_booking_confirmation')).unknown, 'voucherCode', 'another mail\'s facts are refused too');
  assert.ok(chipNames('visit_payment_request').includes('clientFirstName'), 'the link e-mail keeps the first name it is given');
  assert.equal(tokens.tokenError('body', '{{clientFirstName}} {{paymentLink}}', tokens.templateAllowed('visit_payment_request')), null);
  assert.ok(!chipNames('visit_payment_request').includes('clientLastName'));
  assert.equal(tokens.tokenError('body', '{{clientFirstName}}', tokens.templateAllowed()), null, 'a stay\'s template is validated as before');
  assert.ok(chipNames('reservation_confirmation').includes('clientFirstName'));
});

// ── rule 21 — the preview on sample facts ──

test('rule 21 — every template of the section previews on sample facts, in both languages, with no variable left in the letter', () => {
  const database = require('../database');
  const templatesModel = require('../domains/emails/models/emailTemplatesModel');
  const { buildDraftPreview } = require('../domains/emails/utils/emailDraftPreview');
  const preview = buildDraftPreview({ database, templatesModel, buildPreview: () => { throw new Error('a stay is not read'); } });
  for (const key of OUTSIDE_STAY_TEMPLATE_KEYS) {
    for (const language of ['fr', 'en']) {
      const out = preview.render({ stableKey: key, language });
      assert.ok(out.payload, `${key} ${language}: ${JSON.stringify(out)}`);
      assert.equal(out.payload.sample, true);
      assert.equal(out.payload.reservationId, null);
      assert.doesNotMatch(out.payload.body, /\{\{|\}\}/);
      assert.ok(out.payload.subject.length > 0 && out.payload.html.includes('<'), key);
      assert.equal(out.payload.englishNotice, null);
    }
  }
  const session = preview.render({ stableKey: 'session_booking_confirmation', language: 'fr' }).payload;
  assert.match(session.body, /^Bonjour Camille,/);
  assert.match(session.body, /Votre bain nordique est réservé : nous vous attendons le \w+ \d+ \p{L}+, de 18 h à 20 h\./u);
  assert.match(session.body, /- Personnes : 2 personnes/);
});

test('rule 21 — the preview shows the draft laid over the stored template, and refuses an unknown name like the editor', () => {
  const database = require('../database');
  const templatesModel = require('../domains/emails/models/emailTemplatesModel');
  const { buildDraftPreview } = require('../domains/emails/utils/emailDraftPreview');
  const preview = buildDraftPreview({ database, templatesModel, buildPreview: () => { throw new Error('no stay'); } });
  const edited = preview.render({ stableKey: 'voucher_receipt', language: 'fr', draft: { template: { body: 'Bonjour, le code est {{voucherCode}}.' } } });
  assert.equal(edited.payload.body, 'Bonjour, le code est ABCD-EFGH-JKLM-3NPC.');
  const wrong = preview.render({ stableKey: 'voucher_receipt', language: 'fr', draft: { template: { body: '{{voucherCodee}}' } } });
  assert.equal(wrong.status, 422);
  assert.equal(wrong.body.unknown, 'voucherCodee');
  const missingEnglish = preview.render({ stableKey: 'voucher_receipt', language: 'en', draft: { template: { bodyEn: '' } } });
  assert.match(missingEnglish.payload.englishNotice, /français sera envoyé/);
  const refusedEnglish = preview.render({ stableKey: 'voucher_payment_link', language: 'en', draft: { template: { bodyEn: '' } } });
  assert.match(refusedEnglish.payload.englishNotice, /refusé/);
});

test('rule 21 — the sample facts follow the language and the next Saturday', () => {
  const fr = sampleFacts('session_booking_confirmation', 'fr', { today: '2026-11-30' }); // date-literal-ok — pure sample function given the day
  const en = sampleFacts('session_booking_confirmation', 'en', { today: '2026-11-30' }); // date-literal-ok — pure sample function given the day
  assert.equal(fr.vars.sessionWhen, 'samedi 5 décembre 2026, de 18:00 à 20:00');
  assert.equal(en.vars.sessionWhen, 'Saturday 5 December 2026, from 18:00 to 20:00');
});

// ── rules 16, 20 — locked modes and the switch ──

test('rules 16, 20 — the editor shows the mode of each template, locked; the three answers carry their hint under the switch; the mode of an answer cannot be changed', () => {
  const { buildController } = require('../domains/emails/controllers/emailTemplatesController');
  const db = seeded();
  const rows = db.prepare('SELECT * FROM email_templates').all();
  const model = {
    list: () => rows,
    findById: (id) => rows.find((r) => Number(r.id) === Number(id)),
    update: (id, patch) => ({ ...rows.find((r) => Number(r.id) === Number(id)), ...patch }),
  };
  const controller = buildController(model, { read: () => ({}) }, { isLive: () => true, scheduler: { syncWithTemplates() {} } });
  const answer = (fn, req) => { const out = { status: 200, body: null }; const res = { status(code) { out.status = code; return res; }, json(body) { out.body = body; return res; } }; fn(req, res); return out; };
  const listed = answer(controller.list, { query: {} }).body;
  const by = (key) => listed.find((r) => r.stableKey === key);
  assert.deepEqual(ADDED.map((k) => by(k).sendModeLabel), ['Automatique', 'Automatique', 'Automatique', 'Manuel (demande d’argent)']);
  assert.ok(ADDED.every((k) => by(k).sendModeLocked));
  assert.deepEqual(AUTOMATIC_KEYS.map((k) => by(k).disabledHint), Array(3).fill('Désactivé : le client ne reçoit pas ce mail.'));
  assert.equal(by('voucher_payment_link').disabledHint, undefined);
  const refused = answer(controller.update, { params: { id: by('voucher_receipt').id }, body: { sendMode: 'manual' } });
  assert.deepEqual([refused.status, refused.body.error], [409, 'SEND_MODE_LOCKED']);
  const switched = answer(controller.update, { params: { id: by('voucher_receipt').id }, body: { enabled: false } });
  assert.equal(switched.status, 200);
  const money = answer(controller.update, { params: { id: by('voucher_payment_link').id }, body: { sendMode: 'auto' } });
  assert.equal(money.body.error, 'PAYMENT_TEMPLATE_STAYS_MANUAL');
  const timelineGroups = answer(controller.list, { query: { view: 'timeline' } }).body.groups;
  assert.deepEqual(timelineGroups.find((g) => g.id === 'outside').templates.map((t) => t.stableKey).sort(), [...OUTSIDE_STAY_TEMPLATE_KEYS].sort());
});
