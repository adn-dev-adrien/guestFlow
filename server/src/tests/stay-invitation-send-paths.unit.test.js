// specs/emails/stay-confirmation-calendar-invitation.md rules 4 and 8 — every path that sends the stay confirmation carries its invitation, the « Annulation » mail carries
// the cancel only after a sent confirmation, and no other mail carries anything.
const test = require('node:test');
const assert = require('node:assert/strict');

const guestEmailSendsModel = require('../domains/emails/models/guestEmailSendsModel');
const emailTemplatesModel = require('../domains/emails/models/emailTemplatesModel');
const emailLogModel = require('../domains/emails/models/emailLogModel');
const emailPreferencesModel = require('../domains/emails/models/emailPreferencesModel');
const { sendReservationTemplateEmail, buildConfirmationSender } = require('../domains/reservations/utils/reservationEmailSender');
const { sendSequenceMail } = require('../domains/emails/utils/guestEmailSequenceRunner');
const { stayDedupKey, MAIL } = require('../domains/reservations/utils/guestEmailSequence');
const { buildController: buildEmails } = require('../domains/emails/controllers/emailsController');
const {
  freshDb, seedProperty, seedClient, seedReservation, settingsStub, mailer,
} = require('./guestEmailSequenceFixtures');

const HOUSE = {
  companyAddress: '215 Côte de Japperenard\n07290 Satillieu', companyEmail: 'contact@domainesolio.com', companyPosition: '45.1615892, 4.6299588',
};

function setup({ client = {}, property = {}, reservation = {} } = {}) {
  const db = freshDb();
  seedProperty(db, { defaultCheckIn: '16:00', defaultCheckOut: '11:00', ...property });
  seedClient(db, client);
  const reservationId = seedReservation(db, { checkInTime: '16:00', checkOutTime: '11:00', ...reservation });
  const mail = mailer();
  const settings = settingsStub(HOUSE);
  const deps = {
    database: db,
    templatesModel: emailTemplatesModel.buildModel(db),
    logModel: emailLogModel.buildModel(db),
    settingsModel: settings,
    emailServiceFactory: mail.factory,
  };
  return { db, deps, mail, reservationId };
}

const lines = (message) => message.icalEvent.content.replace(/\r\n /g, '').split('\r\n');
const confirm = (deps, reservationId, stableKey = 'reservation_confirmation') => sendReservationTemplateEmail({ ...deps, reservationId, stableKey });

test('rule 4 — the confirmation sent after a payment carries a request, on the stay UID, SEQUENCE 0', async () => {
  const { deps, mail, reservationId } = setup();
  assert.equal((await confirm(deps, reservationId)).sent, true);
  const [message] = mail.sent;
  assert.equal(message.icalEvent.method, 'REQUEST');
  assert.match(message.icalEvent.filename, /^sejour-la-granja-\d{4}-\d{2}-\d{2}\.ics$/);
  const ics = lines(message);
  assert.ok(ics.includes(`UID:stay-${reservationId}@guestflow`) && ics.includes('SEQUENCE:0'));
  assert.ok(ics.includes('SUMMARY:Séjour à La Granja · Domaine Solio'));
  assert.ok(ics.some((l) => /^DTSTART;TZID=Europe\/Paris:\d{8}T160000$/.test(l)) && ics.some((l) => /^DTEND;TZID=Europe\/Paris:\d{8}T110000$/.test(l)));
  assert.ok(ics.some((l) => l.startsWith('ATTENDEE;') && l.endsWith('mailto:camille@example.fr')));
});

test('rule 5 — « Renvoyer » moves the same event: SEQUENCE 1 after one sent confirmation, a failed one is not counted', async () => {
  const { deps, mail, db, reservationId } = setup();
  await confirm(deps, reservationId);
  const failing = { ...deps, emailServiceFactory: () => ({ send: async () => { throw new Error('connection refused'); } }) };
  assert.equal((await confirm(failing, reservationId)).sent, false);
  await confirm(deps, reservationId);
  assert.equal(mail.sent.length, 2);
  assert.ok(lines(mail.sent[0]).includes('SEQUENCE:0'));
  assert.ok(lines(mail.sent[1]).includes('SEQUENCE:1'), 'one sent row before, the failed one ignored');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM email_log WHERE status = 'failed'").get().n, 1);
});

test('rule 4 — the guest sequence pass sends it too (payment confirmation sender and the 08:00 pass share the runner)', async () => {
  const { db, deps, mail, reservationId } = setup();
  const sender = buildConfirmationSender({ ...deps, ledger: guestEmailSendsModel.buildModel(db), preferences: emailPreferencesModel.buildModel(db) });
  const done = await sender(reservationId);
  assert.equal(done.sent, true, JSON.stringify(done));
  assert.equal(mail.sent[0].icalEvent.method, 'REQUEST');
  assert.ok(lines(mail.sent[0]).includes(`UID:stay-${reservationId}@guestflow`));
});

test('rule 4 — « E-mails à envoyer » / the manual send of the fiche carries it, through the emails controller', async () => {
  const { db, deps, mail, reservationId } = setup();
  const controller = buildEmails({
    ...deps, settingsModel: { ...deps.settingsModel, smtpConfigured: () => true }, ledger: guestEmailSendsModel.buildModel(db), preferences: emailPreferencesModel.buildModel(db), manualQueueModel: null,
  });
  const templateId = db.prepare("SELECT id FROM email_templates WHERE stableKey = 'reservation_confirmation'").get().id;
  const res = await new Promise((resolve) => {
    const out = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { resolve({ status: this.statusCode, body }); return this; } };
    Promise.resolve(controller.send({ body: { reservationId, templateId }, params: {}, query: {}, user: { id: 1, role: 'admin' } }, out));
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(mail.sent.length, 1);
  assert.match(mail.sent[0].icalEvent.filename, /^sejour-la-granja-/);
  assert.ok(lines(mail.sent[0]).some((l) => l.startsWith('SUMMARY:Séjour à ')));
});

test('rule 4 — a sequence mail that is not the confirmation carries no invitation', async () => {
  const { db, deps, mail, reservationId } = setup();
  const plan = { stableKey: MAIL.J7, dedupKey: stayDedupKey(MAIL.J7, reservationId), reservationId, clientId: 1 };
  const done = await sendSequenceMail({
    ...deps, ledger: guestEmailSendsModel.buildModel(db), preferences: emailPreferencesModel.buildModel(db),
  }, plan);
  assert.equal(done.sent, true, JSON.stringify(done));
  assert.equal(mail.sent[0].icalEvent, undefined);
});

test('rule 4 — a template switched off, or a client without an address, sends no invitation', async () => {
  const off = setup();
  off.db.prepare("UPDATE email_templates SET enabled = 0 WHERE stableKey = 'reservation_confirmation'").run();
  assert.equal((await confirm(off.deps, off.reservationId)).sent, false);
  assert.equal(off.mail.sent.length, 0);
  const none = setup({ client: { email: '' } });
  assert.equal((await confirm(none.deps, none.reservationId)).reason, 'no-email');
  assert.equal(none.mail.sent.length, 0);
});

test('rule 5 — no hour on the fiche nor on the property: the confirmation leaves without invitation', async () => {
  const { deps, mail, reservationId } = setup({ property: { defaultCheckIn: null, defaultCheckOut: null }, reservation: { checkInTime: null, checkOutTime: null } });
  assert.equal((await confirm(deps, reservationId)).sent, true);
  assert.equal(mail.sent[0].icalEvent, undefined);
});

test('rule 8 — the Annulation mail carries the cancel after a sent confirmation, SEQUENCE above every request', async () => {
  const { deps, mail, reservationId } = setup();
  await confirm(deps, reservationId);
  await confirm(deps, reservationId);
  assert.equal((await confirm(deps, reservationId, 'cancellation_notice')).sent, true);
  const cancel = mail.sent[2];
  assert.equal(cancel.icalEvent.method, 'CANCEL');
  const ics = lines(cancel);
  assert.ok(ics.includes('METHOD:CANCEL') && ics.includes('STATUS:CANCELLED'));
  assert.ok(ics.includes(`UID:stay-${reservationId}@guestflow`) && ics.includes('SEQUENCE:2'));
  assert.equal(ics.includes('BEGIN:VALARM'), false);
});

test('rule 8 — a stay whose confirmation never left: the notice goes with nothing for the calendar', async () => {
  const { deps, mail, reservationId } = setup();
  assert.equal((await confirm(deps, reservationId, 'cancellation_notice')).sent, true);
  assert.equal(mail.sent[0].icalEvent, undefined);
});

test('rule 8 — a failed confirmation is no confirmation: the notice carries no cancel', async () => {
  const { deps, mail, reservationId } = setup();
  const failing = { ...deps, emailServiceFactory: () => ({ send: async () => { throw new Error('refused'); } }) };
  await confirm(failing, reservationId);
  await confirm(deps, reservationId, 'cancellation_notice');
  assert.equal(mail.sent[0].icalEvent, undefined);
});

test('rule 8 — a confirmation marked sent by hand left elsewhere, with no invitation: the notice carries no cancel', async () => {
  const { db, deps, mail, reservationId } = setup();
  const confirmation = db.prepare("SELECT id FROM email_templates WHERE stableKey = 'reservation_confirmation'").get();
  deps.logModel.insert({ templateId: confirmation.id, reservationId, status: 'sent', channel: 'manual', renderedSubject: 's', renderedBody: 'b', recipientEmail: 'camille@exemple.fr' });
  await confirm(deps, reservationId, 'cancellation_notice');
  assert.equal(mail.sent[0].icalEvent, undefined);
});

test('rule 4 — any other template (a payment request) carries nothing', async () => {
  const { deps, mail, reservationId } = setup();
  await confirm(deps, reservationId, 'deposit_request');
  assert.equal(mail.sent.length, 1);
  assert.equal(mail.sent[0].icalEvent, undefined);
});

test('an invitation that cannot be built never costs the guest the mail', async () => {
  const { deps, mail, reservationId } = setup();
  const broken = { ...deps, logModel: { ...deps.logModel, sentCountFor: () => { throw new Error('boom'); } } };
  const quiet = console.error;
  console.error = () => {};
  try {
    assert.equal((await confirm(broken, reservationId)).sent, true);
  } finally {
    console.error = quiet;
  }
  assert.equal(mail.sent[0].icalEvent, undefined);
});
