// specs/emails/guest-email-texts-made-simple.md §3.L rules 53–55 — every email has a section on the page:
// « Dates plus disponibles », and one section per template of the operator's own (subject `subject:#<id>`,
// written, exported and imported like a shipped subject).

const test = require('node:test');
const assert = require('node:assert/strict');

const { setup, call } = require('./emailTextsFixture');
const { buildController } = require('../domains/emails/controllers/emailTextsController');
const { buildController: buildTemplates } = require('../domains/emails/controllers/emailTemplatesController');
const emailTemplatesModel = require('../domains/emails/models/emailTemplatesModel');
const { SECTIONS, sectionOf, sectionOfStableKey } = require('../domains/emails/utils/templateTokens');

const translator = { isAvailable: () => false };

function own(db, { name, subject = 'Sujet', dayOffset = -3 }) {
  const cols = db.prepare('PRAGMA table_info(email_templates)').all().map((c) => c.name);
  for (const col of ['subjectEn', 'bodyEn']) if (!cols.includes(col)) db.exec(`ALTER TABLE email_templates ADD COLUMN ${col} TEXT`);
  return db.prepare(`INSERT INTO email_templates (name, subject, body, dayOffset, sendMode, enabled, anchor)
    VALUES (?, ?, 'Corps', ?, 'manual', 1, 'start')`).run(name, subject, dayOffset).lastInsertRowid;
}

test('rule 54: « Dates plus disponibles » is a section, right after the payment emails', () => {
  const ids = SECTIONS.map((s) => s.id);
  assert.equal(ids[ids.indexOf('payment') + 1], 'dates-taken');
  const section = SECTIONS.find((s) => s.id === 'dates-taken');
  assert.equal(section.title, 'Dates plus disponibles');
  assert.equal(section.when, 'Envoyé quand les dates sont prises');
  assert.deepEqual(section.stableKeys, ['dates_unavailable_notice']);
  assert.equal(sectionOfStableKey('dates_unavailable_notice'), 'dates-taken');
});

test('rule 53: sectionOf names the fixed section, else `template-<id>` — an email of no fixed section included', () => {
  assert.equal(sectionOf({ id: 4, stableKey: 'arrival_reminder_1d' }), 'j2');
  assert.equal(sectionOf({ id: 9, stableKey: null }), 'template-9');
  assert.equal(sectionOf({ id: 3, stableKey: 'voucher_receipt' }), 'template-3');
  assert.equal(sectionOf({ id: 21, stableKey: 'balance_received' }), 'template-21');
});

test('rules 53, 54: every template of the list says where its texts are, « Dates plus disponibles » and the operator’s own included', async () => {
  const { db } = setup();
  const id = own(db, { name: 'Bienvenue' });
  const controller = buildTemplates(emailTemplatesModel.buildModel(db), { read: () => ({}) });
  const { body } = await call(controller.list, { query: {} });
  const byKey = Object.fromEntries(body.map((t) => [t.stableKey || `#${t.id}`, t.textsSection]));
  assert.equal(byKey.dates_unavailable_notice, 'dates-taken');
  assert.equal(byKey[`#${id}`], `template-${id}`);
  assert.deepEqual(body.filter((t) => !t.textsSection).map((t) => t.stableKey || t.id), []);
  const one = await call(controller.getOne, { params: { id } });
  assert.equal(one.body.textsSection, `template-${id}`);
  assert.equal(one.body.when.sentence, 'Envoyé 3 jours avant l’arrivée');
});

test('rules 54, 55: the page lists « Dates plus disponibles » in its place and the operator’s own emails after the shipped ones, flagged custom', async () => {
  const { db } = setup();
  const late = own(db, { name: 'Après le séjour', dayOffset: 5 });
  const early = own(db, { name: 'Avant le séjour', dayOffset: -9 });
  const { body } = await call(buildController({ database: db, translator }).list, {});
  const ids = body.sections.map((s) => s.id);
  assert.equal(ids[ids.indexOf('payment') + 1], 'dates-taken');
  assert.deepEqual(ids.slice(-2), [`template-${early}`, `template-${late}`]);
  const section = body.sections.find((s) => s.id === `template-${early}`);
  assert.equal(section.custom, true);
  assert.equal(section.title, 'Avant le séjour');
  assert.equal(section.when, 'Envoyé 9 jours avant l’arrivée');
  assert.deepEqual(section.templates, [{ id: early, stableKey: null, name: 'Avant le séjour' }]);
  assert.deepEqual(section.items.map((i) => i.key), [`subject:#${early}`]);
  assert.equal(body.sections.find((s) => s.id === 'j2').custom, undefined);
  assert.deepEqual(body.sections.find((s) => s.id === 'dates-taken').items.map((i) => i.key), ['subject:dates_unavailable_notice']);
});

test('rule 55: a shipped email of no fixed section has its own section too, before « Mes modèles », its subject written by id', async () => {
  const { db } = setup();
  const mine = own(db, { name: 'Bienvenue' });
  const shipped = db.prepare("SELECT id FROM email_templates WHERE stableKey = 'balance_received'").get();
  assert.ok(shipped, 'the fixture seeds « Solde reçu »');
  const controller = buildController({ database: db, translator });
  const { body } = await call(controller.list, {});
  const ids = body.sections.map((s) => s.id);
  const section = body.sections.find((s) => s.id === `template-${shipped.id}`);
  assert.equal(section.custom, false);
  assert.equal(section.title, 'Solde reçu');
  assert.deepEqual(section.templates, [{ id: shipped.id, stableKey: 'balance_received', name: 'Solde reçu' }]);
  assert.ok(ids.indexOf(`template-${shipped.id}`) < ids.indexOf(`template-${mine}`));
  assert.ok(ids.indexOf('cancellation') < ids.indexOf(`template-${shipped.id}`));
  const ok = await call(controller.save, { body: { changes: { [`subject:#${shipped.id}`]: { fr: 'Solde reçu, merci' } } } });
  assert.equal(ok.status, 200);
  assert.equal(db.prepare('SELECT subject FROM email_templates WHERE id = ?').get(shipped.id).subject, 'Solde reçu, merci');
  const fixed = db.prepare("SELECT id FROM email_templates WHERE stableKey = 'arrival_reminder_1d'").get();
  const refused = await call(controller.save, { body: { changes: { [`subject:#${fixed.id}`]: { fr: 'Détourné' } } } });
  assert.notEqual(refused.status, 200);
});

test('rule 55: the subject of an own email is written through PUT /api/email-texts, validated like a shipped one', async () => {
  const { db } = setup();
  const id = own(db, { name: 'Bienvenue' });
  const controller = buildController({ database: db, translator });
  const ok = await call(controller.save, { body: { changes: { [`subject:#${id}`]: { fr: 'Bonjour {{clientFirstName}}', en: 'Hello' } } } });
  assert.equal(ok.status, 200);
  const row = db.prepare('SELECT subject, subjectEn FROM email_templates WHERE id = ?').get(id);
  assert.deepEqual({ ...row }, { subject: 'Bonjour {{clientFirstName}}', subjectEn: 'Hello' });
  const unknown = await call(controller.save, { body: { changes: { [`subject:#${id}`]: { fr: 'Bonjour {{inconnu}}' } } } });
  assert.equal(unknown.status, 422);
  assert.equal(unknown.body.key, `subject:#${id}`);
  const empty = await call(controller.save, { body: { changes: { [`subject:#${id}`]: { fr: '  ' } } } });
  assert.equal(empty.status, 422);
  assert.equal(db.prepare('SELECT subject FROM email_templates WHERE id = ?').get(id).subject, 'Bonjour {{clientFirstName}}');
  const gone = await call(controller.save, { body: { changes: { 'subject:#9999': { fr: 'x' } } } });
  assert.equal(gone.status, 422);
});

test('rule 55: a shipped template is never reached through the `#<id>` key', async () => {
  const { db, templateId } = setup();
  const shipped = templateId('arrival_reminder_1d');
  const before = db.prepare('SELECT subject FROM email_templates WHERE id = ?').get(shipped).subject;
  const res = await call(buildController({ database: db, translator }).save, { body: { changes: { [`subject:#${shipped}`]: { fr: 'Détourné' } } } });
  assert.equal(res.status, 422);
  assert.equal(db.prepare('SELECT subject FROM email_templates WHERE id = ?').get(shipped).subject, before);
});

test('rule 55: the CSV file carries the subject of an own email — name in « email », `subject:#<id>` in « clé » — and imports it back', async () => {
  const { db } = setup();
  const a = own(db, { name: 'Bienvenue' });
  const b = own(db, { name: 'Bienvenue' });
  const controller = buildController({ database: db, translator });
  const out = await call(controller.exportCsv, {});
  const lines = out.body.split('\r\n');
  assert.ok(lines.some((l) => l.startsWith('Bienvenue;') && l.includes(`;subject:#${a};`)));
  assert.ok(lines.some((l) => l.startsWith('Bienvenue;') && l.includes(`;subject:#${b};`)));
  const csv = `email;clé;français;english\r\nBienvenue;subject:#${a};Salut;Hi\r\nBienvenue;subject:#${b};Coucou;\r\nBienvenue;subject:#${a};Doublon;\r\nBienvenue;subject:#4242;Fantôme;\r\n`;
  const plan = await call(controller.importCsv, { body: csv, query: {} });
  assert.deepEqual(plan.body.changed.map((c) => c.key), [`subject:#${a}`, `subject:#${b}`]);
  assert.deepEqual(plan.body.refused.map((r) => r.message), ['Clé en double', 'Clé inconnue : subject:#4242']);
  await call(controller.importCsv, { body: csv, query: { confirm: 'true' } });
  assert.equal(db.prepare('SELECT subject FROM email_templates WHERE id = ?').get(a).subject, 'Salut');
  assert.equal(db.prepare('SELECT subject FROM email_templates WHERE id = ?').get(b).subject, 'Coucou');
});

test('rule 55: « N à traduire » counts an own subject that has no English', async () => {
  const { db } = setup();
  own(db, { name: 'Bienvenue' });
  const before = (await call(buildController({ database: db, translator }).list, {})).body.toTranslate;
  db.prepare('UPDATE email_templates SET subjectEn = ? WHERE stableKey IS NULL').run('Welcome');
  const after = (await call(buildController({ database: db, translator }).list, {})).body.toTranslate;
  assert.equal(before - after, 1);
});
