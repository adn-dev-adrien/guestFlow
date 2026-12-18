// Dunning emails (specs/payments/payment-schedule-and-cancellation.md §3.7 rule 41): the two payment anchors
// — `depositDueDate` and `balanceDueDate` — in both the manual queue and the auto-send cron.
//
// The point of anchoring on the échéance rather than on the arrival: a reminder must fire relative to
// the money's own deadline, and must stop firing the moment that money arrives.

const test = require('node:test');
const assert = require('node:assert/strict');

const { performAutoEmailPass } = require('../domains/emails/utils/emailAutoSendRunner');
const { buildModel: buildTemplatesModel } = require('../domains/emails/models/emailTemplatesModel');
const { buildModel: buildLogModel } = require('../domains/emails/models/emailLogModel');
const { testDb, insertRow, property, client, reservation } = require('./testDb');

const TODAY = '2026-08-19';

function fixture({ sendMode = 'auto' } = {}) {
  const db = testDb();
  property(db, { id: 1, name: 'Le Lodge' });
  property(db, { id: 2, name: 'Autre' });
  client(db, { id: 1, firstName: 'Marie', lastName: 'Dupont', email: 'marie@example.com' });
  const template = (id, stableKey, name, anchor, dayOffset, mode) => insertRow(db, 'email_templates', {
    id, stableKey, name, subject: 'S', body: 'B', anchor, dayOffset, sendMode: mode,
  });
  template(10, 'deposit_reminder', 'Relance acompte', 'depositDueDate', 0, sendMode);
  template(11, 'balance_reminder', 'Relance solde', 'balanceDueDate', 3, sendMode);
  // The two REQUESTS. They never surface themselves (EVENT_TRIGGERED_STABLE_KEYS), but a reminder is
  // only queued once its request has actually left (rule 40bis), so tests need them to exist.
  template(20, 'deposit_request', 'Demande acompte', 'start', 0, 'manual');
  template(21, 'balance_request', 'Demande solde', 'start', 0, 'manual');
  return db;
}

// Record that the operator actually asked this reservation for that money.
function markRequestSent(db, reservationId, type) {
  insertRow(db, 'email_log', {
    templateId: type === 'deposit' ? 20 : 21, reservationId, status: 'sent', renderedSubject: 'S', renderedBody: 'B',
  });
}

function addReservation(db, { id, depositDueDate = null, depositPaid = 0, depositAmount = 274,
  balanceDueDate = null, balancePaid = 0, balanceAmount = 640, kind = 'reservation', platform = 'direct', propertyId = 1 }) {
  reservation(db, {
    id, kind, clientId: 1, propertyId, startDate: '2026-09-18', endDate: '2026-09-25', finalPrice: 914,
    depositAmount, depositDueDate, depositPaid, balanceAmount, balanceDueDate, balancePaid, platform,
  });
}

const emailServiceFactory = (sent) => () => ({
  isConfigured: true,
  send: async (msg) => { sent.push(msg); },
  sendTest: async () => {},
});

const settingsModel = {
  // The cron only sends from a template in « auto » mode
  // (specs/emails/no-automatic-email-without-approval.md §3 rule 11) — these tests are about what it does
  // once allowed.
  read: () => ({ companyName: 'Solio', companyPhone: '01', companyEmail: 'x@y' }),
  decryptedSmtpSettings: () => ({ host: 'smtp', port: 587, secure: false, user: 'u', password: 'p', fromEmail: 'f@x', fromName: 'Solio' }),
};

const runPass = (db, sent) => performAutoEmailPass({
  database: db,
  templatesModel: buildTemplatesModel(db),
  logModel: buildLogModel(db),
  settingsModel,
  emailServiceFactory: emailServiceFactory(sent),
  today: TODAY,
});

// Lodgify counted as a direct sale, as productisation_v1 sets it on Solio (specs/plugins/plugins-phase-p-productisation.md rule 19).
require('../domains/catalogue/utils/platformNameFormat').setDirectChannels(['lodgify']);

test('money that arrived is never chased, even on the exact deadline', async () => {
  const db = fixture();
  addReservation(db, { id: 100, depositDueDate: TODAY, depositPaid: 1 });
  addReservation(db, { id: 101, balanceDueDate: '2026-08-16', balancePaid: 1 });
  // Nothing owed at all: a 0 € échéance is not an unpaid one.
  addReservation(db, { id: 102, depositDueDate: TODAY, depositAmount: 0 });
  const sent = [];
  const out = await runPass(db, sent);
  assert.equal(out.sentCount, 0);
  assert.equal(sent.length, 0);
  db.close();
});

test('a devis is never dunned by the reservation anchors', async () => {
  const db = fixture();
  addReservation(db, { id: 200, kind: 'devis', depositDueDate: TODAY });
  const sent = [];
  assert.equal((await runPass(db, sent)).sentCount, 0);
  db.close();
});

// specs/payments/payment-schedule-and-cancellation.md rule 42
test('manual mode: the same anchors drive the pending queue', () => {
  const db = fixture({ sendMode: 'manual' });
  addReservation(db, { id: 100, depositDueDate: TODAY });
  addReservation(db, { id: 101, balanceDueDate: '2026-08-16' });
  // Another logement: a paid stay on the same nights would hold them (specs/payments/payment-link-lifecycle.md rule 65).
  addReservation(db, { id: 102, depositDueDate: TODAY, depositPaid: 1, propertyId: 2 }); // paid → out
  markRequestSent(db, 100, 'deposit');
  markRequestSent(db, 101, 'balance');
  markRequestSent(db, 102, 'deposit');
  const pending = buildLogModel(db).listPending({ today: TODAY });
  assert.deepEqual(
    pending.map((p) => [p.reservationId, p.templateId]).sort((a, b) => a[0] - b[0]),
    [[100, 10], [101, 11]],
  );
  db.close();
});

// ── 2026-08-20 amendment: money is proposed, never sent by a cron ─────────────────────────────

test('a reminder is not queued until its own request has actually left (rule 40bis)', () => {
  const db = fixture({ sendMode: 'manual' });
  addReservation(db, { id: 100, depositDueDate: TODAY });
  const logModel = buildLogModel(db);
  assert.deepEqual(
    logModel.listPending({ today: TODAY }), [],
    'the guest was never asked — the reminder would render a payment link that does not exist',
  );
  markRequestSent(db, 100, 'deposit');
  assert.deepEqual(logModel.listPending({ today: TODAY }).map((p) => p.reservationId), [100]);
  db.close();
});

test('a platform booking never enters the queue on a payment anchor (rule 40ter)', () => {
  const db = fixture({ sendMode: 'manual' });
  addReservation(db, { id: 100, balanceDueDate: '2026-08-16', platform: 'Airbnb' });
  addReservation(db, { id: 101, depositDueDate: TODAY, platform: 'Booking' });
  addReservation(db, { id: 102, balanceDueDate: '2026-08-16', platform: 'Lodgify' }); // own channel
  [100, 101, 102].forEach((id) => { markRequestSent(db, id, 'deposit'); markRequestSent(db, id, 'balance'); });
  assert.deepEqual(
    buildLogModel(db).listPending({ today: TODAY }).map((p) => p.reservationId), [102],
    'the cron has filtered the channel since PR #458; going manual must not reopen that door',
  );
  db.close();
});

test('a reservation with no deadline on the anchor is never scheduled', async () => {
  const db = fixture();
  addReservation(db, { id: 100, depositDueDate: null, balanceDueDate: null });
  const sent = [];
  assert.equal((await runPass(db, sent)).sentCount, 0);
  assert.equal(buildLogModel(db).listPending({ today: TODAY }).length, 0);
  db.close();
});

// ── Channel filter (specs/platforms/platform-payout-due-date.md §3.3 rules 33-34) ───────────────────────

// specs/platforms/platform-payout-due-date.md rules 33 + 34

// specs/payments/direct-installments.md rule 43 (hard guard of rule 44) — whatever its stored mode, a template that
// asks for money is never sent by the 08:00 pass: the reminders only ever wait in the « à valider » queue.
test('a payment template in « auto » mode is never sent by the pass, on any anchor', async () => {
  const db = fixture();
  addReservation(db, { id: 100, depositDueDate: TODAY, balanceDueDate: '2026-08-16' });
  const sent = [];
  const out = await runPass(db, sent);
  assert.equal(out.sentCount, 0);
  assert.deepEqual(sent, []);
  db.close();
});
