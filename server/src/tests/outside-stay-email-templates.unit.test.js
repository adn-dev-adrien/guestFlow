// specs/emails/outside-stay-email-templates (spec: outside-stay-email-log.md rules 16-23) — the five e-mails of no stay are stored templates: seeded FR + EN, locked in their mode, scoped chips, a
// preview on sample facts, a switch that stops the mail — and, above all, the shipped French and English read byte for byte what the plugins wrote before (rule 23).
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const registry = require('../utils/defaultEmailTemplatesRegistry');
const { ensureDefaultEmailTemplates } = require('../utils/defaultEmailTemplatesSeed');
const tokens = require('../utils/templateTokens');
const { sampleFacts } = require('../utils/outsideMailSamples');
const { OUTSIDE_STAY_TEMPLATE_KEYS, AUTOMATIC_KEYS, renderOutsideMail } = require('../utils/outsideMailTemplates');
const { displayNameOf, timeline } = require('../utils/emailTimeline');
const { templateAutoSends, anyTemplateAutoSends } = require('../utils/autoSendPolicy');
const { renderLikeCore } = require('./outsideMailFixtures');
const legacy = require('./outsideMailLegacy.oracle');
const rules = require('../plugins/gift-vouchers/voucherRules');
const { sessionFacts } = require('../plugins/hourly-resources/sessionFacts');
const { useFacts } = require('../plugins/gift-vouchers/useFacts');
const { voucherMailFacts, paymentLinkFacts } = require('../plugins/gift-vouchers/mailTemplate');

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
  assert.deepEqual(OUTSIDE_STAY_TEMPLATE_KEYS, [...ADDED, 'visit_payment_request']);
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
  assert.equal(anyTemplateAutoSends(model), false);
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

test('rule 18 — every name the shipped texts use is in the catalogue, on both sides', () => {
  const allowed = tokens.templateAllowed();
  for (const key of ADDED) {
    for (const field of ['subject', 'body', 'subjectEn', 'bodyEn']) assert.equal(tokens.tokenError(field, template(key)[field], allowed), null, `${key}.${field}`);
  }
});

// ── rule 23 — no text change at the switch ──

const parts = [{ label: '19:00 – 21:00 · soirée', cents: 8000 }, { label: 'Supplément week-end', cents: 1250 }];
const extras = [{ qty: 3, label: 'Personne supplémentaire', cents: 3000 }, { qty: 1, label: 'Boisson', cents: 450 }];

test('rule 23 — « Confirmation de séance » reads, byte for byte, what the plugin\'s renderer wrote', () => {
  for (const address of ['1 chemin du Lac\n20100 Sartène', '']) {
    for (const people of [1, 3]) {
      const args = {
        companyName: 'Solio', address, resourceName: 'Bain nordique', date: '2027-03-06', start: '19:00', end: '21:00', people, parts, extras, dueCents: 13700,
      };
      const old = legacy.renderSessionMail({ ...args });
      const facts = sessionFacts({ lang: 'fr', ...args });
      const now = renderLikeCore({ stableKey: 'session_booking_confirmation', lang: 'fr', vars: facts.vars, flags: facts.flags });
      assert.equal(now.subject, old.subject);
      assert.equal(now.text, old.text);
    }
  }
});

test('rule 23 — « Confirmation Mon bain » reads, byte for byte, what the plugin\'s renderer wrote — with or without people, supplement, gifts, extras and a remainder', () => {
  const included = [{ qty: 1, label: 'Séance de 2 heures' }, { qty: 2, label: 'Serviette' }];
  const cases = [
    { people: 2, supplement: null, gifts: [], extras: [], dueCents: 0 },
    { people: null, supplement: { label: 'Supplément soirée', cents: 1500 }, gifts: [{ label: 'Boisson offerte' }, { label: 'Heure offerte' }], extras, dueCents: 4950 },
    { people: 1, supplement: null, gifts: [{ label: 'Heure offerte' }], extras: [extras[1]], dueCents: 450 },
  ];
  for (const address of ['Le Domaine, 20100', '']) {
    for (const c of cases) {
      const args = {
        companyName: 'Solio', address, title: 'Bain nordique pour deux', resourceName: 'Bain nordique', date: '2027-03-06', start: '19:00', end: '21:00', included, number: 'BC-2026-0007', ...c,
      };
      const old = legacy.renderUseMail({ ...args });
      const facts = useFacts({
        lang: 'fr', ...args, view: { included, supplement: c.supplement, gifts: c.gifts, extras: c.extras },
      });
      const now = renderLikeCore({ stableKey: 'voucher_use_confirmation', lang: 'fr', vars: facts.vars, flags: facts.flags });
      assert.equal(now.subject, old.subject);
      assert.equal(now.text, old.text);
    }
  }
});

const voucherOf = (extra) => ({
  number: 'BC-2026-0007', amountCents: 12000, expiresOn: '2027-11-30', issuedAt: '2026-11-28T10:00:00.000Z', paymentMethod: 'card', recipientName: 'Marie', senderName: 'Paul', message: null, contents: null, vatLines: [{ ratePercent: 20, vatCents: 2000 }, { ratePercent: 10, vatCents: 0 }], ...extra, // date-literal-ok: frozen voucher fields read by a pure renderer
});

test('rule 23 — « Bon cadeau » reads, byte for byte, what the plugin\'s renderer wrote, in both languages, paid or offered, with or without parties, message and link', () => {
  const variants = [
    voucherOf({ message: 'Joyeux anniversaire' }),
    voucherOf({ paymentMethod: rules.OFFERED_METHOD, recipientName: '', senderName: '' }),
    voucherOf({ recipientName: 'Marie', senderName: '' }),
    voucherOf({ senderName: 'Paul', recipientName: '', message: 'Bon bain' }),
  ];
  for (const language of ['fr', 'en']) {
    for (const voucher of variants) {
      for (const link of [null, 'https://exemple.test/bon?x=1']) {
        const args = {
          voucher, title: 'Bain nordique', plainCode: 'ABCDEFGHJKLM3NPC', link, language,
        };
        const old = legacy.renderMail(args);
        const facts = voucherMailFacts(args);
        const now = renderLikeCore({ stableKey: 'voucher_receipt', lang: language, vars: facts.vars, flags: facts.flags });
        assert.equal(now.lang, language);
        assert.equal(now.subject, old.subject);
        assert.equal(now.text, old.text);
        assert.equal(facts.filename, old.filename);
      }
    }
  }
});

test('rule 23 — « Lien de paiement du bon » reads, byte for byte, what the plugin\'s renderer wrote, in both languages, with or without the terms', () => {
  for (const language of ['fr', 'en']) {
    for (const termsUrl of ['', 'https://exemple.test/cgv/?v=3']) {
      const args = {
        url: 'https://pay.test/l/1', language, label: 'Bain nordique', termsUrl,
      };
      const old = legacy.renderPaymentLinkMail({ ...args });
      const facts = paymentLinkFacts(args);
      const now = renderLikeCore({ stableKey: 'voucher_payment_link', lang: language, vars: facts.vars, flags: facts.flags });
      assert.equal(now.subject, old.subject);
      assert.equal(now.text, old.text);
    }
  }
});

// ── rule 19 — the facts in the language of the mail ──

test('rule 19 — the facts of a session are said in English: day, people, amounts, the English name of the resource', () => {
  const facts = sessionFacts({
    lang: 'en', money: (cents) => `€${cents / 100}`, companyName: 'Solio', address: 'Le Domaine\n20100', resourceName: 'Nordic bath', date: '2026-12-05', start: '18:00', end: '20:00', people: 2, parts: [{ label: '18:00 – 20:00 · evening', cents: 8000 }], extras: [], dueCents: 8000,
  });
  assert.equal(facts.vars.sessionWhen, 'Saturday 5 December 2026, from 18:00 to 20:00');
  assert.equal(facts.vars.sessionPeople, '2 people');
  assert.equal(facts.vars.sessionDate, '5 December 2026');
  assert.equal(facts.vars.sessionRecap, '18:00 – 20:00 · evening : €80\nPaid online: €80.');
  assert.equal(facts.vars.companyAddress, 'Le Domaine, 20100');
  const mail = renderLikeCore({ stableKey: 'session_booking_confirmation', lang: 'en', vars: facts.vars, flags: facts.flags });
  assert.equal(mail.subject, 'Your session on 5 December 2026 is booked');
  assert.match(mail.text, /^Hello,\n\nYour session is booked: Nordic bath\.\nOn Saturday 5 December 2026, from 18:00 to 20:00, for 2 people\.\n\nAddress: Le Domaine, 20100\n\n/);
  assert.match(mail.text, /See you soon at Solio\.$/);
});

test('rule 19 — an English side left empty sends the French for the automatic answers; the editor says so', () => {
  const noEnglish = { ...template('voucher_receipt'), subjectEn: '', bodyEn: '' };
  const facts = voucherMailFacts({ voucher: voucherOf(), title: 'Bain', plainCode: 'ABCDEFGHJKLM3NPC', language: 'en' });
  const mail = renderOutsideMail(noEnglish, { lang: 'en', vars: facts.vars, flags: facts.flags, onEnglishMissing: 'french' });
  assert.equal(mail.lang, 'fr');
  assert.match(mail.subject, /^Votre bon cadeau/);
  assert.equal(renderOutsideMail(noEnglish, { lang: 'en', vars: facts.vars, flags: facts.flags, onEnglishMissing: 'refuse' }).englishMissing, true);
});

// ── rule 21 — the preview on sample facts ──

test('rule 21 — every template of the section previews on sample facts, in both languages, with no variable left in the letter', () => {
  const database = require('../database');
  const templatesModel = require('../models/emailTemplatesModel');
  const { buildDraftPreview } = require('../utils/emailDraftPreview');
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
  assert.match(session.body, /Votre séance est réservée : Bain nordique\./);
  assert.match(session.body, /de 18:00 à 20:00, pour 2 personnes/);
});

test('rule 21 — the preview shows the draft laid over the stored template, and refuses an unknown name like the editor', () => {
  const database = require('../database');
  const templatesModel = require('../models/emailTemplatesModel');
  const { buildDraftPreview } = require('../utils/emailDraftPreview');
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
  const { buildController } = require('../controllers/emailTemplatesController');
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
  assert.deepEqual(ADDED.map((k) => by(k).sendModeLabel), ['Automatique — réponse à la réservation en ligne', 'Automatique — réponse à la réservation en ligne', 'Automatique — réponse à l’achat', 'Manuel (demande d’argent)']);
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
