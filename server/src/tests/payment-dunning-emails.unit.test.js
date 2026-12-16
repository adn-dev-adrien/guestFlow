// Dunning emails (specs/payments/payment-schedule-and-cancellation.md §3.7 rule 41): the two payment anchors
// — `depositDueDate` and `balanceDueDate` — in both the manual queue and the auto-send cron.
//
// The point of anchoring on the échéance rather than on the arrival: a reminder must fire relative to
// the money's own deadline, and must stop firing the moment that money arrives.

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { performAutoEmailPass } = require('../domains/emails/utils/emailAutoSendRunner');
const { buildModel: buildTemplatesModel } = require('../domains/emails/models/emailTemplatesModel');
const { buildModel: buildLogModel } = require('../domains/emails/models/emailLogModel');
const { shimReadViews } = require('./readViewsFixture');

const DDL = `
  CREATE TABLE email_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT, stableKey TEXT UNIQUE, name TEXT NOT NULL,
    subject TEXT NOT NULL, body TEXT NOT NULL, dayOffset INTEGER NOT NULL,
    anchor TEXT NOT NULL DEFAULT 'start',
    sendMode TEXT NOT NULL DEFAULT 'manual', enabled INTEGER NOT NULL DEFAULT 1,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')), updatedAt TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE email_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, templateId INTEGER, reservationId INTEGER NOT NULL,
    sentAt TEXT NOT NULL DEFAULT (datetime('now')), status TEXT NOT NULL, channel TEXT NOT NULL DEFAULT 'smtp',
    errorMessage TEXT DEFAULT '', renderedSubject TEXT NOT NULL, renderedBody TEXT NOT NULL,
    recipientEmail TEXT NOT NULL DEFAULT '', occurrenceKey TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE reservation_installments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER NOT NULL, number INTEGER NOT NULL, dueDate TEXT NOT NULL,
    amountCents INTEGER NOT NULL, paid INTEGER NOT NULL DEFAULT 0, paidDate TEXT, paidMethod TEXT, requestedAt TEXT,
    dateEdited INTEGER NOT NULL DEFAULT 0, amountEdited INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE reservations (
    installmentsTarget REAL NOT NULL DEFAULT 0, installmentsPaidAmount REAL NOT NULL DEFAULT 0,
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL DEFAULT 'reservation',
    clientId INTEGER, propertyId INTEGER, startDate TEXT, endDate TEXT,
    checkInTime TEXT, checkOutTime TEXT,
    adults INTEGER DEFAULT 0, teens INTEGER DEFAULT 0, children INTEGER DEFAULT 0, babies INTEGER DEFAULT 0,
    singleBeds INTEGER, doubleBeds INTEGER, babyBeds INTEGER,
    finalPrice REAL, depositAmount REAL, depositDueDate TEXT, depositPaid INTEGER DEFAULT 0,
    balanceAmount REAL, balanceDueDate TEXT, balancePaid INTEGER DEFAULT 0,
    cautionAmount REAL, validUntil TEXT, devisStatus TEXT, convertedReservationId INTEGER,
    platform TEXT NOT NULL DEFAULT 'direct'
  );
  CREATE TABLE clients (id INTEGER PRIMARY KEY AUTOINCREMENT, firstName TEXT, lastName TEXT, email TEXT);
  CREATE TABLE properties (sortOrder INTEGER NOT NULL DEFAULT 0, id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, defaultCheckIn TEXT, defaultCheckOut TEXT);
  CREATE TABLE reservation_options (id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER, optionId INTEGER);
  CREATE TABLE options (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, titleEn TEXT, autoOptionType TEXT, displayToClient INTEGER DEFAULT 1);
  CREATE TABLE reservation_resources (reservationId INTEGER, resourceId INTEGER);
  CREATE TABLE resources (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, nameEn TEXT);
  CREATE TABLE property_option_defaults (propertyId INTEGER, optionId INTEGER, offered INTEGER DEFAULT 0, PRIMARY KEY (propertyId, optionId));
  CREATE TABLE reservation_custom_options (reservationId INTEGER, description TEXT, amount REAL, inComplement INTEGER DEFAULT 0, offered INTEGER DEFAULT 0, sortOrder INTEGER);
`;

const TODAY = '2026-08-19';

function fixture({ sendMode = 'auto' } = {}) {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(DDL);
  db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Le Lodge')").run();
  db.prepare("INSERT INTO clients (id, firstName, lastName, email) VALUES (1, 'Marie', 'Dupont', 'marie@example.com')").run();
  db.prepare(`INSERT INTO email_templates (id, stableKey, name, subject, body, anchor, dayOffset, sendMode)
              VALUES (10, 'deposit_reminder', 'Relance acompte', 'S', 'B', 'depositDueDate', 0, ?)`).run(sendMode);
  db.prepare(`INSERT INTO email_templates (id, stableKey, name, subject, body, anchor, dayOffset, sendMode)
              VALUES (11, 'balance_reminder', 'Relance solde', 'S', 'B', 'balanceDueDate', 3, ?)`).run(sendMode);
  // The two REQUESTS. They never surface themselves (EVENT_TRIGGERED_STABLE_KEYS), but a reminder is
  // only queued once its request has actually left (rule 40bis), so tests need them to exist.
  db.prepare(`INSERT INTO email_templates (id, stableKey, name, subject, body, anchor, dayOffset, sendMode)
              VALUES (20, 'deposit_request', 'Demande acompte', 'S', 'B', 'start', 0, 'manual')`).run();
  db.prepare(`INSERT INTO email_templates (id, stableKey, name, subject, body, anchor, dayOffset, sendMode)
              VALUES (21, 'balance_request', 'Demande solde', 'S', 'B', 'start', 0, 'manual')`).run();
  return db;
}

// Record that the operator actually asked this reservation for that money.
function markRequestSent(db, reservationId, type) {
  db.prepare(`INSERT INTO email_log (templateId, reservationId, status, renderedSubject, renderedBody)
              VALUES (?, ?, 'sent', 'S', 'B')`)
    .run(type === 'deposit' ? 20 : 21, reservationId);
}

function addReservation(db, { id, depositDueDate = null, depositPaid = 0, depositAmount = 274,
  balanceDueDate = null, balancePaid = 0, balanceAmount = 640, kind = 'reservation', platform = 'direct', propertyId = 1 }) {
  db.prepare(`INSERT INTO reservations
    (id, kind, clientId, propertyId, startDate, endDate, finalPrice,
     depositAmount, depositDueDate, depositPaid, balanceAmount, balanceDueDate, balancePaid, platform)
    VALUES (?, ?, 1, ?, '2026-09-18', '2026-09-25', 914, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, kind, propertyId, depositAmount, depositDueDate, depositPaid, balanceAmount, balanceDueDate, balancePaid, platform);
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
