// specs/payments/online-payment-notices.md rules 9 and 10 (loop r1 C4, R16) — the « Solde reçu » receipt names the amount the stay's balance
// stood for (a plan: what the plan collected, never « 0 € »), and a manual send is refused while the balance is not closed.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('./ledgerFixture');
const { buildController } = require('../domains/emails/controllers/emailsController');
const { DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
const { loadReservationGraph } = require('../domains/reservations/utils/reservationEmailGraph');
const { renderTemplate } = require('../domains/emails/utils/emailTemplateRenderer');
const { runBalanceReceivedAmountMigration } = require('../migrations/migrateBalanceReceivedAmount');
const { buildModel: buildInstallmentsModel } = require('../domains/payments/models/installmentsModel');
const { balanceReceivedRefusal } = require('../domains/payments/utils/paymentsReceived');

const { db } = f;
f.seed();
const shipped = () => DEFAULT_TEMPLATES.find((t) => t.stableKey === 'balance_received');

function planStay({ paid }) {
  const id = f.createStay();
  const installments = buildInstallmentsModel(db);
  const rows = installments.replacePlan(id, [
    { number: 1, dueDate: f.inDays(100), amountCents: 12000 }, { number: 2, dueDate: f.inDays(130), amountCents: 13000 },
  ], 25000);
  for (const row of rows.slice(0, paid)) {
    db.prepare("UPDATE reservation_installments SET paid = 1, paidDate = date('now') WHERE id = ?").run(row.id);
  }
  db.prepare('UPDATE reservations SET balanceAmount = 0 WHERE id = ?').run(id); // a plan stay has no balance of its own (plan rule 5)
  db.prepare('UPDATE reservations SET installmentsPaidAmount = ? WHERE id = ?').run(rows.slice(0, paid).reduce((s, r) => s + r.amountCents, 0) / 100, id);
  return id;
}

const render = (id, lang) => {
  const graph = loadReservationGraph(db, id);
  const ctx = buildContext({ ...graph, settings: { companyName: 'GF' }, lang });
  const t = shipped();
  return renderTemplate({ subject: lang === 'en' ? t.subjectEn : t.subject, body: lang === 'en' ? t.bodyEn : t.body }, ctx).body;
};

test('rule 9 — the receipt of a plan whose last échéance is paid names the plan\'s amount, French and English', () => {
  const id = planStay({ paid: 2 });
  assert.match(render(id, 'fr'), /solde de votre séjour .* : 250[ ,]00? ?€|250 €/);
  assert.doesNotMatch(render(id, 'fr'), /: 0 €|: 0,00/);
  assert.match(render(id, 'en'), /received the balance for your stay at [^:\n]*: €250\./);
  assert.doesNotMatch(render(id, 'en'), /stay at [^:\n]*: €0\b/);
});

test('rule 9 — the AUTOMATIC receipt of a plan whose last échéance is paid leaves with the plan\'s amount, and the manual guard does not touch it', async () => {
  const { buildGatedStayMailSender } = require('../domains/reservations/utils/reservationEmailSender');
  const id = planStay({ paid: 2 });
  db.prepare("UPDATE clients SET email = 'camille@example.test' WHERE id = 1").run();
  assert.equal(balanceReceivedRefusal(db, planStay({ paid: 1 })).error, 'BALANCE_NOT_PAID', 'the manual guard refuses an open plan…');
  const smtp = [];
  const rows = [];
  const sender = buildGatedStayMailSender({
    database: db, stableKey: 'balance_received',
    templatesModel: { findByStableKey: () => ({ ...shipped(), id: 7, enabled: 1, sendMode: 'auto' }) },
    queueModel: { add: () => {} },
    logModel: { insert: (row) => { rows.push(row); return { id: rows.length }; }, existsFor: () => false },
    settingsModel: { read: () => ({}), decryptedSmtpSettings: () => ({}) },
    emailServiceFactory: () => ({ send: async (message) => { smtp.push(message); } }),
  });
  const open = planStay({ paid: 1 });
  assert.equal((await sender(open)).sent, true, '…and the automatic path, the payment\'s own event, is not subject to it');
  smtp.length = 0;
  assert.equal((await sender(id)).sent, true);
  assert.equal(smtp.length, 1);
  assert.match(smtp[0].text || smtp[0].html || '', /250/);
  assert.doesNotMatch(smtp[0].text || smtp[0].html || '', /: 0 €|: 0,00/);
});

test('rule 9 — a plain balance still names its balance', () => {
  const id = f.createStay();
  db.prepare('UPDATE reservations SET balanceAmount = 187.5, balancePaid = 1 WHERE id = ?').run(id);
  assert.match(render(id, 'fr'), /187/);
});

test('rule 9 — the migration rewrites the previous shipped default only, once', () => {
  const t = shipped();
  const row = db.prepare("SELECT id FROM email_templates WHERE stableKey = 'balance_received'").get();
  const before = t.body.split('{{balanceReceivedAmount}}').join('{{balanceAmount}}');
  const beforeEn = t.bodyEn.split('{{balanceReceivedAmount}}').join('{{balanceAmount}}');
  db.prepare('UPDATE email_templates SET body = ?, bodyEn = ? WHERE id = ?').run(before, beforeEn, row.id);
  assert.equal(runBalanceReceivedAmountMigration(db), 2);
  assert.equal(db.prepare('SELECT body FROM email_templates WHERE id = ?').get(row.id).body, t.body);
  assert.equal(runBalanceReceivedAmountMigration(db), 0, 'idempotent');
  db.prepare('UPDATE email_templates SET body = ? WHERE id = ?').run(`${before}\nMon mot.`, row.id);
  assert.equal(runBalanceReceivedAmountMigration(db), 0, 'a reworded body is left alone');
  db.prepare('UPDATE email_templates SET body = ? WHERE id = ?').run(t.body, row.id);
});

test('rule 10 — a manual « Solde reçu » is refused while the balance is open, allowed once paid or the plan complete', () => {
  assert.equal(balanceReceivedRefusal(db, f.createStay()).error, 'BALANCE_NOT_PAID');
  const paid = f.createStay();
  db.prepare('UPDATE reservations SET balancePaid = 1 WHERE id = ?').run(paid);
  assert.equal(balanceReceivedRefusal(db, paid), null);
  assert.equal(balanceReceivedRefusal(db, planStay({ paid: 1 })).error, 'BALANCE_NOT_PAID', 'one échéance still open');
  assert.equal(balanceReceivedRefusal(db, planStay({ paid: 2 })), null, 'the last échéance paid');
});

test('rule 10 — the preview carries the refusal and the send answers 409; a paid stay is not refused', async () => {
  const templatesModel = require('../domains/emails/models/emailTemplatesModel');
  const logModel = require('../domains/emails/models/emailLogModel');
  const settingsModel = require('../domains/settings/models/settingsModel');
  const controller = buildController({
    database: db, templatesModel, logModel, settingsModel,
    emailServiceFactory: () => ({ isConfigured: true, send: async () => ({ accepted: ['x'] }), sendTest: async () => ({}) }),
  });
  const templateId = db.prepare("SELECT id FROM email_templates WHERE stableKey = 'balance_received'").get().id;
  const reply = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });

  const open = f.createStay();
  const previewOpen = reply();
  await controller.preview({ query: { reservationId: open, templateId } }, previewOpen);
  assert.equal(previewOpen.body.refusal.error, 'BALANCE_NOT_PAID');
  const sent = reply();
  await controller.send({ body: { reservationId: open, templateId } }, sent);
  assert.equal(sent.statusCode, 409);
  assert.equal(sent.body.error, 'BALANCE_NOT_PAID');

  const paid = f.createStay();
  db.prepare('UPDATE reservations SET balancePaid = 1 WHERE id = ?').run(paid);
  const previewPaid = reply();
  await controller.preview({ query: { reservationId: paid, templateId } }, previewPaid);
  assert.equal(previewPaid.body.refusal, null);
});
