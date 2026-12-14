// specs/emails/guest-email-texts-made-simple.md rule 36 — the CGV sentence is never printed ending on
// « ici : » and nothing. « À compléter » lists a template that prints {{cgvUrl}} outside its
// condition while there is no link.

const test = require('node:test');
const assert = require('node:assert/strict');

const { setup } = require('./emailTextsFixture');
const { buildController: buildReadiness } = require('../domains/emails/controllers/emailReadinessController');

const HAND_WRITTEN = [
  'Bonjour {{clientFirstName}},',
  '',
  'Vous retrouverez les conditions générales que vous avez acceptées ici : {{cgvUrl}}',
  '',
  'À bientôt,',
  '{{senderName}}',
].join('\n');

test('rule 36: « À compléter » names a template printing the link while there is none', () => {
  const { db } = setup();
  const settings = { companyName: 'Les Prés', companyPhone: '06 12 34 56 78', smtpFromName: 'Claire' };
  const ids = () => buildReadiness({ database: db, settingsModel: { read: () => settings } }).compute().items.map((i) => i.id);
  assert.ok(!ids().some((id) => id.startsWith('template.cgv:')), 'the neutral template guards it');
  db.prepare("UPDATE email_templates SET body = ? WHERE stableKey = 'reservation_confirmation'").run(HAND_WRITTEN);
  assert.ok(ids().some((id) => id.startsWith('template.cgv:')));
});
