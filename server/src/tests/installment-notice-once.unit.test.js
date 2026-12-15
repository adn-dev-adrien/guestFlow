// specs/payments/quote-full-or-installments.md rule 27 — the notice is once per installment whatever its date; a mail the operator sent by hand while the template
// was « Manuel » counts as sent for the automatic pass; the reminder re-arms on a new due date, in the automatic ledger AND in the « à valider » queue.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const f = require('./ledgerFixture');
const devisModel = require('../domains/devis/models/devisModel');
const installmentsModel = require('../domains/payments/models/installmentsModel');
const emailTemplatesModel = require('../domains/emails/models/emailTemplatesModel');
const emailLogModel = require('../domains/emails/models/emailLogModel');
const emailManualQueueModel = require('../domains/emails/models/emailManualQueueModel');
const guestEmailSendsModel = require('../domains/emails/models/guestEmailSendsModel');
const { confirmDevisPayment } = require('../domains/devis/utils/devisPaymentConfirmation');
const { runInstallmentNotices, syncQueue } = require('../domains/payments/utils/installmentNoticeRunner');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const { db, inDays } = f;
f.seed();
db.prepare("UPDATE app_settings SET directDepositEnabled = 0, quoteInstallmentsEnabled = 1, quoteValidityDays = 30 WHERE id = 1").run();
db.prepare("UPDATE clients SET email = 'camille@example.test' WHERE id = 1").run();

let week = 120;
function stayWithPlan() {
  week += 1;
  const created = devisModel.create(f.stayBody({ startDate: inDays(200 + 7 * week), endDate: inDays(203 + 7 * week) }));
  devisModel.recordOfferSnapshot(created.data.id);
  const offer = devisModel.findById(created.data.id).paymentOffer;
  const done = confirmDevisPayment(db, { devisId: created.data.id, amountCents: Math.round(offer.installments[0].amount * 100), source: 'transfer', announce: false }, { emit() {} });
  assert.equal(done.ok, true, JSON.stringify(done));
  return { stayId: done.reservationId, plan: installmentsModel.listFor(done.reservationId) };
}
const stable = (key) => emailTemplatesModel.findByStableKey(key);
const setMode = (key, mode) => db.prepare('UPDATE email_templates SET sendMode = ? WHERE stableKey = ?').run(mode, key);
const depsWith = (sendNotice) => ({ database: db, templatesModel: emailTemplatesModel, logModel: emailLogModel, ledger: guestEmailSendsModel, queueModel: emailManualQueueModel, sendNotice });
const stub = () => { const sent = []; return { sent, send: async (entry) => { sent.push(entry); return { sent: true, emailLogId: 1, recipientEmail: 'camille@example.test' }; } }; };
const logSent = (key, stayId, occurrenceKey, sentAt) => {
  const row = emailLogModel.insert({ templateId: stable(key).id, reservationId: stayId, status: 'sent', channel: 'smtp', errorMessage: '', renderedSubject: 's', renderedBody: 'b', recipientEmail: 'x@x.fr', occurrenceKey });
  if (sentAt) db.prepare('UPDATE email_log SET sentAt = ? WHERE id = ?').run(sentAt, row.id);
};

test.beforeEach(() => {
  db.prepare('DELETE FROM guest_email_sends').run();
  db.prepare('DELETE FROM email_manual_queue').run();
  db.prepare('DELETE FROM email_log').run();
  setMode('installment_upcoming', 'auto');
  setMode('installment_overdue', 'auto');
});

test('rule 27 — the upcoming notice moved to a new date and due again is NOT sent a second time', async () => {
  const { plan } = stayWithPlan();
  const sender = stub();
  const first = addDaysToIsoDate(plan[1].dueDate, -7);
  await runInstallmentNotices(depsWith(sender.send), { today: first });
  installmentsModel.updateRow(plan[1].id, { dueDate: addDaysToIsoDate(plan[1].dueDate, 10), dateEdited: 1 });
  await runInstallmentNotices(depsWith(sender.send), { today: addDaysToIsoDate(first, 10) });
  assert.equal(sender.sent.filter((e) => e.stableKey === 'installment_upcoming' && e.installmentId === plan[1].id).length, 1);
});

test('rule 27 — the reminder still re-arms on a new due date (automatic ledger)', async () => {
  const { plan } = stayWithPlan();
  const sender = stub();
  const day1 = addDaysToIsoDate(plan[1].dueDate, 3);
  await runInstallmentNotices(depsWith(sender.send), { today: day1 });
  const moved = addDaysToIsoDate(plan[1].dueDate, 20);
  installmentsModel.updateRow(plan[1].id, { dueDate: moved, dateEdited: 1 });
  await runInstallmentNotices(depsWith(sender.send), { today: addDaysToIsoDate(moved, 3) });
  assert.equal(sender.sent.filter((e) => e.stableKey === 'installment_overdue' && e.installmentId === plan[1].id).length, 2);
});

test('rule 27 — a notice the operator sent by hand (« Manuel ») is already sent for the automatic pass', async () => {
  const { stayId, plan } = stayWithPlan();
  logSent('installment_upcoming', stayId, `installment:${plan[1].id}`);
  const sender = stub();
  await runInstallmentNotices(depsWith(sender.send), { today: addDaysToIsoDate(plan[1].dueDate, -7) });
  assert.equal(sender.sent.filter((e) => e.stableKey === 'installment_upcoming' && e.installmentId === plan[1].id).length, 0);
});

test('rule 27 — « Manuel »: the reminder sent by hand for the old date does not hide the one of the new date', () => {
  const { stayId, plan } = stayWithPlan();
  setMode('installment_overdue', 'manual');
  const template = stable('installment_overdue');
  const key = `installment:${plan[1].id}`;
  const oldDay = addDaysToIsoDate(plan[1].dueDate, 3);
  logSent('installment_overdue', stayId, key, `${oldDay} 09:00:00`);
  syncQueue(depsWith(null), { today: oldDay });
  assert.equal(emailManualQueueModel.has(template.id, stayId, key), false, 'sent for this date: not proposed again');
  const moved = addDaysToIsoDate(plan[1].dueDate, 20);
  installmentsModel.updateRow(plan[1].id, { dueDate: moved, dateEdited: 1 });
  syncQueue(depsWith(null), { today: addDaysToIsoDate(moved, 3) });
  assert.equal(emailManualQueueModel.has(template.id, stayId, key), true, 'the new due date re-arms the entry');
});
