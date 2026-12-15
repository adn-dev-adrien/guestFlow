// specs/payments/quote-full-or-installments.md rules 24-29 — the installment mails: 7 days before each unpaid installment but the Acompte, 3 days after one still
// unpaid; once per installment and due date; not for a paid installment, a cancelled stay, a guest who arrived or a plan that was removed; `auto` by default,
// « Manuel » waits in « à valider »; each mail carries the Qonto link made at the send AND the transfer block of that installment.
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
const settingsModel = require('../domains/settings/models/settingsModel');
const { confirmDevisPayment } = require('../domains/devis/utils/devisPaymentConfirmation');
const { planNotices, runInstallmentNotices, syncQueue, defaultSendNotice } = require('../domains/payments/utils/installmentNoticeRunner');
const { templateAutoSends, anyTemplateAutoSends } = require('../domains/emails/utils/autoSendPolicy');
const { PAYMENT_STABLE_KEYS, EVENT_TRIGGERED_STABLE_KEYS, DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const { db, inDays } = f;
f.seed();
db.prepare("UPDATE app_settings SET directDepositEnabled = 0, quoteInstallmentsEnabled = 1, quoteValidityDays = 30, companyIban = 'FR7600000000000000000000001', companyBic = 'QNTOFRP1XXX' WHERE id = 1").run();
db.prepare("UPDATE clients SET email = 'camille@example.test' WHERE id = 1").run();

let week = 60;
/** A stay born from a devis paid by its Acompte: a plan of three installments, the first one paid. */
function stayWithPlan() {
  week += 1;
  const created = devisModel.create(f.stayBody({ startDate: inDays(200 + 7 * week), endDate: inDays(203 + 7 * week) }));
  devisModel.recordOfferSnapshot(created.data.id);
  const offer = devisModel.findById(created.data.id).paymentOffer;
  const done = confirmDevisPayment(db, { devisId: created.data.id, amountCents: Math.round(offer.installments[0].amount * 100), source: 'transfer', announce: false }, { emit() {} });
  assert.equal(done.ok, true, JSON.stringify(done));
  const plan = installmentsModel.listFor(done.reservationId);
  return { stayId: done.reservationId, plan, devisNumber: devisModel.findById(created.data.id).devisNumber };
}
const stable = (key) => emailTemplatesModel.findByStableKey(key);
const setMode = (key, mode) => db.prepare('UPDATE email_templates SET sendMode = ? WHERE stableKey = ?').run(mode, key);
const depsWith = (sendNotice) => ({
  database: db, templatesModel: emailTemplatesModel, logModel: emailLogModel, ledger: guestEmailSendsModel, queueModel: emailManualQueueModel, sendNotice,
});
const stubSender = () => { const sent = []; return { sent, send: async (entry) => { sent.push(entry); return { sent: true, emailLogId: 1, recipientEmail: 'camille@example.test' }; } }; };

test.beforeEach(() => {
  db.prepare('DELETE FROM guest_email_sends').run();
  db.prepare('DELETE FROM email_manual_queue').run();
  db.prepare('DELETE FROM email_log').run();
  setMode('installment_upcoming', 'auto');
  setMode('installment_overdue', 'auto');
});

test('rule 26 — both templates ship `auto`, are named exceptions (not payment keys), event-triggered for the date pass, and arm the 08:00 pass', () => {
  ['installment_upcoming', 'installment_overdue'].forEach((key) => {
    const template = DEFAULT_TEMPLATES.find((t) => t.stableKey === key);
    assert.equal(template.sendMode, 'auto');
    assert.ok(template.bodyEn && template.subjectEn, 'FR and EN');
    assert.equal(PAYMENT_STABLE_KEYS.includes(key), false);
    assert.ok(EVENT_TRIGGERED_STABLE_KEYS.includes(key));
    assert.equal(templateAutoSends(stable(key)), true);
  });
  const only = { listEnabled: () => [stable('installment_overdue')] };
  assert.equal(anyTemplateAutoSends(only), true, 'the installment mail alone arms the daily pass');
  setMode('installment_overdue', 'manual');
  assert.equal(templateAutoSends(stable('installment_overdue')), false, 'the operator can set it to « Manuel »');
});

test('rules 24-25 — the notice is due 7 days before an unpaid installment but the Acompte; the reminder 3 days after one still unpaid', () => {
  const { stayId, plan } = stayWithPlan();
  const [, second, third] = plan;
  const on = (today) => planNotices({ database: db, today }).filter((e) => e.reservationId === stayId).map((e) => `${e.stableKey}:${e.number}`);
  assert.deepEqual(on(addDaysToIsoDate(second.dueDate, -8)), [], 'too early');
  assert.deepEqual(on(addDaysToIsoDate(second.dueDate, -7)), ['installment_upcoming:2']);
  assert.deepEqual(on(addDaysToIsoDate(second.dueDate, -1)), ['installment_upcoming:2']);
  assert.deepEqual(on(second.dueDate), [], 'due today: neither the notice nor yet the reminder');
  assert.deepEqual(on(addDaysToIsoDate(second.dueDate, 3)), ['installment_overdue:2']);
  assert.deepEqual(on(addDaysToIsoDate(second.dueDate, 7)), [], 'a server down for a week does not chase an old plan');
  assert.ok(!on(addDaysToIsoDate(plan[0].dueDate, -7)).some((k) => k.endsWith(':1')), 'the Acompte is never announced');
  assert.ok(on(addDaysToIsoDate(third.dueDate, -7)).includes('installment_upcoming:3'));
});

test('rule 27 — sent once per installment: a second pass the same day, or the next one, sends nothing', async () => {
  const { stayId, plan } = stayWithPlan();
  const today = addDaysToIsoDate(plan[1].dueDate, -7);
  const sender = stubSender();
  const first = await runInstallmentNotices(depsWith(sender.send), { today });
  assert.ok(first.sent >= 1);
  assert.ok(sender.sent.some((e) => e.reservationId === stayId && e.stableKey === 'installment_upcoming' && e.occurrenceKey === `installment:${plan[1].id}`));
  const again = await runInstallmentNotices(depsWith(sender.send), { today });
  const next = await runInstallmentNotices(depsWith(sender.send), { today: addDaysToIsoDate(today, 1) });
  assert.equal(again.sent + next.sent, 0);
});

test('rule 27 — not sent when the installment is paid, the stay cancelled, the guest arrived or the plan removed', () => {
  const dueFor = (stay) => planNotices({ database: db, today: addDaysToIsoDate(stay.plan[1].dueDate, -7) }).filter((e) => e.reservationId === stay.stayId && e.number === 2);
  const exclusions = {
    paid: (s) => require('../domains/payments/utils/installmentPayment').recordInstallmentPayment({ db, emit() {} }, { installmentId: s.plan[1].id, paidDate: s.plan[1].dueDate, method: 'transfer' }),
    cancelled: (s) => db.prepare("UPDATE reservations SET kind = 'cancelled', cancelledAt = datetime('now') WHERE id = ?").run(s.stayId),
    arrived: (s) => db.prepare('UPDATE reservations SET startDate = ? WHERE id = ?').run(addDaysToIsoDate(s.plan[1].dueDate, -7), s.stayId),
    removed: (s) => installmentsModel.deletePlan(s.stayId),
  };
  Object.entries(exclusions).forEach(([name, exclude]) => {
    const stay = stayWithPlan();
    assert.equal(dueFor(stay).length, 1, `${name}: due before the exclusion`);
    exclude(stay);
    assert.deepEqual(dueFor(stay), [], name);
  });
});

test('rule 27 — a moved due date does not announce the notice a second time', async () => {
  const { plan } = stayWithPlan();
  const sender = stubSender();
  const today = addDaysToIsoDate(plan[1].dueDate, -7);
  await runInstallmentNotices(depsWith(sender.send), { today });
  const before = sender.sent.length;
  installmentsModel.updateRow(plan[1].id, { dueDate: addDaysToIsoDate(plan[1].dueDate, 10), dateEdited: 1 });
  await runInstallmentNotices(depsWith(sender.send), { today });
  assert.equal(sender.sent.length, before, 'moved past today+7: not due yet');
  await runInstallmentNotices(depsWith(sender.send), { today: addDaysToIsoDate(today, 10) });
  assert.equal(sender.sent.filter((e) => e.stableKey === 'installment_upcoming' && e.installmentId === plan[1].id).length, 1, 'once per installment, whatever its date');
});

test('rule 26 — « Manuel »: the entries wait in « à valider », leave it once paid, and are not queued again after a send', async () => {
  const { stayId, plan } = stayWithPlan();
  setMode('installment_upcoming', 'manual');
  const today = addDaysToIsoDate(plan[1].dueDate, -7);
  const sender = stubSender();
  const run = await runInstallmentNotices(depsWith(sender.send), { today });
  const template = stable('installment_upcoming');
  assert.ok(emailManualQueueModel.has(template.id, stayId, `installment:${plan[1].id}`));
  assert.equal(sender.sent.filter((e) => e.stableKey === 'installment_upcoming' && e.reservationId === stayId).length, 0, 'nothing leaves by itself');
  assert.ok(run.queued >= 1);
  require('../domains/payments/utils/installmentPayment').recordInstallmentPayment({ db, emit() {} }, { installmentId: plan[1].id, paidDate: today, method: 'transfer' });
  syncQueue(depsWith(null), { today });
  assert.equal(emailManualQueueModel.has(template.id, stayId, `installment:${plan[1].id}`), false, 'paid: it leaves the queue');
  db.prepare("UPDATE reservation_installments SET paid = 0, paidDate = NULL WHERE id = ?").run(plan[1].id);
  emailLogModel.insert({ templateId: template.id, reservationId: stayId, status: 'sent', channel: 'smtp', errorMessage: '', renderedSubject: 's', renderedBody: 'b', recipientEmail: 'x@x.fr', occurrenceKey: `installment:${plan[1].id}` });
  syncQueue(depsWith(null), { today });
  assert.equal(emailManualQueueModel.has(template.id, stayId, `installment:${plan[1].id}`), false, 'already sent: not proposed again');
});

test('rules 24, 25, 28 — the mail carries the card link made at the send AND the transfer block of THAT installment, in French and in English', async () => {
  const { stayId, plan, devisNumber } = stayWithPlan();
  const outbox = [];
  const emailServiceFactory = () => ({ send: async (message) => { outbox.push(message); } });
  const minted = [];
  const send = defaultSendNotice({
    database: db, templatesModel: emailTemplatesModel, logModel: emailLogModel, settingsModel, emailServiceFactory,
    // date-literal-ok: a link expiry only printed in the mail, compared with nothing
    ensureLink: async (reservationId, installmentId) => { minted.push([reservationId, installmentId]); return { url: 'https://pay.example.test/ech2', amountCents: plan[1].amountCents, expiresAt: '2030-01-01T10:00:00Z' }; },
  });
  const entry = (stableKey) => ({ stableKey, reservationId: stayId, installmentId: plan[1].id, number: 2, dueDate: plan[1].dueDate, occurrenceKey: `installment:${plan[1].id}` });

  assert.equal((await send(entry('installment_upcoming'))).sent, true);
  const upcoming = outbox.pop().text;
  assert.match(upcoming, /Votre séjour approche à grands pas/);
  assert.match(upcoming, /échéance 2/);
  assert.match(upcoming, /https:\/\/pay\.example\.test\/ech2/);
  assert.match(upcoming, new RegExp(`IBAN FR7600000000000000000000001.*${devisNumber} ECH2`));

  assert.equal((await send(entry('installment_overdue'))).sent, true);
  const overdue = outbox.pop().text;
  assert.match(overdue, /Sauf erreur de notre part, nous n'avons pas encore reçu votre échéance 2/);
  assert.match(overdue, /ne tenez pas compte de ce message/);
  assert.match(overdue, new RegExp(`${devisNumber} ECH2`));
  assert.deepEqual(minted, [[stayId, plan[1].id], [stayId, plan[1].id]], 'the link is made at each send (reused by the service while valid)');

  db.prepare("UPDATE clients SET emailLanguage = 'en' WHERE id = 1").run();
  assert.equal((await send(entry('installment_overdue'))).sent, true);
  assert.match(outbox.pop().text, /we have not yet received your instalment 2/);
  db.prepare("UPDATE clients SET emailLanguage = 'fr' WHERE id = 1").run();
});

test('rule 28 — without a payment provider the mail still leaves, with the transfer block alone', async () => {
  const { stayId, plan, devisNumber } = stayWithPlan();
  const outbox = [];
  const send = defaultSendNotice({
    database: db, templatesModel: emailTemplatesModel, logModel: emailLogModel, settingsModel, emailServiceFactory: () => ({ send: async (m) => { outbox.push(m); } }),
    ensureLink: async () => { throw new Error('no provider'); },
  });
  const result = await send({ stableKey: 'installment_upcoming', reservationId: stayId, installmentId: plan[1].id, number: 2, dueDate: plan[1].dueDate, occurrenceKey: `installment:${plan[1].id}` });
  assert.equal(result.sent, true);
  assert.doesNotMatch(outbox[0].text, /Par carte/);
  assert.match(outbox[0].text, new RegExp(`${devisNumber} ECH2`));
});
