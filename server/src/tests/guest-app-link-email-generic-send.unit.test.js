// specs/guest-app/guest-app-link-email.md rule 6 — the generic « Envoyer un e-mail » of the stay (template picker, manual send dialog, history « Renvoyer ») carries the stay's REAL
// « Mon séjour » link and says its dates; with no link it refuses 409 instead of sending an example address; only the Modèles draft preview shows the made-up one.
const test = require('node:test');
const assert = require('node:assert/strict');

const eventBus = require('../plugins/sdk/eventBus');

const REAL = 'https://sejour.example.test/s/REALREALREALREALREALRE';
const plugin = { tokens: {}, flags: {} };
eventBus.emailContext = () => plugin;

const { freshDb, seedProperty, seedClient, seedReservation, settingsStub, mailer } = require('./guestEmailSequenceFixtures');
const { call } = require('./emailTextsFixture');
const { buildController: buildEmails } = require('../domains/emails/controllers/emailsController');
const emailTemplatesModel = require('../domains/emails/models/emailTemplatesModel');
const emailLogModel = require('../domains/emails/models/emailLogModel');
const emailPreferencesModel = require('../domains/emails/models/emailPreferencesModel');
const guestEmailSendsModel = require('../domains/emails/models/guestEmailSendsModel');

function setup() {
  const db = freshDb();
  db.prepare('INSERT INTO app_settings (id) VALUES (1)').run();
  seedProperty(db, { id: 1, name: 'Le Gîte', nameArticle: 'au', nameArticleConfirmed: 1 });
  seedClient(db, { id: 1, email: 'ada@example.com' });
  const reservationId = seedReservation(db, { startDate: '2099-12-12', endDate: '2099-12-15' });
  const mail = mailer();
  const stub = settingsStub({});
  const settingsModel = { ...stub, read: () => ({ ...stub.read(), companyEmail: 'contact@lespres.fr' }), smtpConfigured: () => true };
  const templatesModel = emailTemplatesModel.buildModel(db);
  const emails = buildEmails({
    database: db,
    templatesModel,
    logModel: emailLogModel.buildModel(db),
    settingsModel,
    emailServiceFactory: mail.factory,
    ledger: guestEmailSendsModel.buildModel(db),
    preferences: emailPreferencesModel.buildModel(db),
  });
  return { db, mail, emails, reservationId, templateId: templatesModel.findByStableKey('guest_app_link').id };
}

test('rule 6 — a send with the stay link carries it, with the dates of the stay, never the example address', async () => {
  plugin.tokens = { stayAppUrl: REAL };
  plugin.flags = { hasStayApp: true };
  const { emails, mail, reservationId, templateId } = setup();
  const res = await call(emails.send, { body: { reservationId, templateId } });
  assert.equal(res.status, 200);
  assert.equal(mail.sent.length, 1);
  assert.ok(String(mail.sent[0].text).includes(REAL));
  assert.equal(String(mail.sent[0].text).includes('sejour.example.com'), false);
  assert.match(String(mail.sent[0].text), /votre séjour du \w+ 12 au \w+ 15 décembre/);
});

test('rule 6 — a stay with no link of its own is refused 409 in French and nothing leaves', async () => {
  plugin.tokens = { stayAppUrl: 'https://acces.example.test/gate-key' };
  plugin.flags = { hasStayApp: false };
  const { db, emails, mail, reservationId, templateId } = setup();
  const res = await call(emails.send, { body: { reservationId, templateId } });
  assert.equal(res.status, 409);
  assert.deepEqual(res.body, { error: 'LINK_REFUSED', message: 'Ce séjour n’a pas de lien Mon séjour : l’e-mail n’est pas envoyé.' });
  assert.equal(mail.sent.length, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM email_log').get().n, 0);
  const preview = await call(emails.preview, { query: { reservationId, templateId } });
  assert.equal(preview.body.refusal.error, 'LINK_REFUSED', 'the dialog says why before the click');
});

test('rule 6 — only the Modèles draft preview shows the example address', async () => {
  plugin.tokens = {};
  plugin.flags = { hasStayApp: false };
  const { emails, templateId } = setup();
  const draft = emails.buildPreview ? emails.buildPreview(1, templateId, {}, 'fr', { sample: true }) : null;
  assert.ok(draft && draft.body.includes('https://sejour.example.com/s/'));
  assert.equal(draft.refusal, null);
});
