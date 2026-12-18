// specs/devis/devis-send-by-email.md rules 11, 13 — an accepted send makes the devis « Envoyé » and records its offer; a failed send changes
// nothing; the second send is « Votre devis mis à jour ».
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('../plugins/website-booking/tests/siteQuoteFixtures');

f.db.prepare('UPDATE app_settings SET quoteInstallmentsEnabled = 1 WHERE id = 1').run();
const appTyped = (label, stay) => {
  const { id } = f.siteDevis(label, { deposit: 100, stay });
  f.db.prepare('UPDATE reservations SET requestOrigin = NULL WHERE id = ?').run(id);
  return id;
};
const sendBy = async (controller, id) => {
  const out = f.res();
  await f.withProvider(null, () => controller.send({ body: { reservationId: id, templateId: f.templateId() }, query: {} }, out));
  return out;
};

test('rule 11 — accepted send: status sent, offer snapshot recorded, mail logged', async () => {
  const id = appTyped('dsa-ok', { startDate: f.day(200), endDate: f.day(203) });
  assert.notEqual(f.devisRow(id).devisStatus, 'sent');
  const { deps } = f.senderDeps();
  const { controller, mails } = f.manualController(deps);
  const out = await sendBy(controller, id);
  assert.equal(out.body.ok, true, JSON.stringify(out.body));
  assert.equal(mails.length, 1);
  assert.equal(f.devisRow(id).devisStatus, 'sent');
  assert.ok(f.devisRow(id).quoteOfferSnapshot, 'the printed offer is recorded');
  assert.equal(f.logRows(id).filter((r) => r.status === 'sent').length, 1);
});

test('rule 11 — failed send: status and snapshot untouched, logged failed', async () => {
  const id = appTyped('dsa-fail');
  const before = f.devisRow(id);
  const failing = require('../domains/emails/controllers/emailsController').buildController({
    database: f.db, templatesModel: f.emailTemplatesModel, logModel: require('../domains/emails/models/emailLogModel'),
    settingsModel: f.senderDeps().deps.settingsModel, emailServiceFactory: () => ({ async send() { throw new Error('SMTP down'); } }),
    manualQueueModel: f.emailManualQueueModel, paymentLinksModel: f.paymentLinksModel,
  });
  const out = f.res();
  await f.withProvider(null, () => failing.send({ body: { reservationId: id, templateId: f.templateId() }, query: {} }, out));
  assert.notEqual(out.body.ok, true);
  assert.equal(f.devisRow(id).devisStatus, before.devisStatus);
  assert.equal(f.devisRow(id).quoteOfferSnapshot, before.quoteOfferSnapshot);
  assert.equal(f.logRows(id).filter((r) => r.status === 'failed').length, 1);
});

test('rule 13 — the second send is « Votre devis mis à jour »', async () => {
  const id = appTyped('dsa-twice');
  const { controller } = f.manualController(f.senderDeps().deps);
  assert.equal((await sendBy(controller, id)).body.ok, true);
  assert.equal((await sendBy(controller, id)).body.ok, true);
  const subjects = f.logRows(id).filter((r) => r.status === 'sent').map((r) => r.renderedSubject);
  assert.equal(subjects.length, 2);
  assert.match(subjects[0], /^Votre devis de séjour/);
  assert.equal(subjects[1], 'Votre devis mis à jour');
});

test('an accepted devis keeps its status when mailed again', async () => {
  const id = appTyped('dsa-accepted');
  f.db.prepare("UPDATE reservations SET devisStatus = 'accepted' WHERE id = ?").run(id);
  const { controller } = f.manualController(f.senderDeps().deps);
  assert.equal((await sendBy(controller, id)).body.ok, true);
  assert.equal(f.devisRow(id).devisStatus, 'accepted');
});
