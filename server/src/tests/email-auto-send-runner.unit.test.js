// Cron pass — iterates enabled auto templates × matching reservations.
// See specs/emails/email-automation.md §3 rule 7. Rule 2 (send modes): only `auto` templates are sent by the
// pass; rule 12 (EMAIL_NOT_CONFIGURED): a send that cannot leave logs `failed` with that marker.

const test = require('node:test');
const assert = require('node:assert/strict');

const { performAutoEmailPass } = require('../domains/emails/utils/emailAutoSendRunner');
const { buildModel: buildTemplatesModel } = require('../domains/emails/models/emailTemplatesModel');
const { buildModel: buildLogModel }       = require('../domains/emails/models/emailLogModel');
const { testDb, insertRow, property, client, reservation } = require('./testDb');

function fixture({ autoTemplate = true } = {}) {
  const db = testDb();

  property(db, { id: 1, name: 'Villa A' });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont', email: 'jean@d.fr' });
  client(db, { id: 2, firstName: 'Marc', lastName: 'Nul', email: '' });
  // J-7 templates: ONE auto, ONE manual.
  insertRow(db, 'email_templates', { id: 10, name: 'Auto J-7', subject: 'A', body: 'B', dayOffset: -7, sendMode: autoTemplate ? 'auto' : 'manual', enabled: 1 });
  insertRow(db, 'email_templates', { id: 11, name: 'Man  J-7', subject: 'A', body: 'B', dayOffset: -7, sendMode: 'manual', enabled: 1 });
  insertRow(db, 'email_templates', { id: 12, name: 'OffAuto', subject: 'A', body: 'B', dayOffset: -7, sendMode: 'auto', enabled: 0 });

  // Reservations whose startDate + (-7) = today (2026-07-03 → +7 = 2026-07-10).
  reservation(db, { id: 100, kind: 'reservation', clientId: 1, propertyId: 1, startDate: '2026-07-10', endDate: '2026-07-13' });
  reservation(db, { id: 101, kind: 'reservation', clientId: 2, propertyId: 1, startDate: '2026-07-10', endDate: '2026-07-13' });
  // Devis - excluded by the runner's kind filter.
  reservation(db, { id: 200, kind: 'devis', clientId: 1, propertyId: 1, startDate: '2026-07-10', endDate: '2026-07-13' });
  // Doesn't match the offset today.
  reservation(db, { id: 300, kind: 'reservation', clientId: 1, propertyId: 1, startDate: '2026-07-20', endDate: '2026-07-23' });

  return {
    db,
    templatesModel: buildTemplatesModel(db),
    logModel:       buildLogModel(db),
    settingsModel:  {
      read() { return { companyName: 'Demo', companyPhone: '01', companyEmail: 'd@x' }; },
      decryptedSmtpSettings() { return { host: 'smtp', port: 587, secure: false, user: 'u', password: 'p', fromEmail: 'f@x', fromName: 'Demo' }; },
    },
  };
}

function fakeEmailServiceFactory(override = {}) {
  return () => ({
    isConfigured: true,
    send: override.sendImpl || (async () => {}),
    sendTest: async () => {},
  });
}

test('runner: ships an email for each matching reservation × enabled-auto template', async () => {
  const f = fixture();
  const sent = [];
  const res = await performAutoEmailPass({
    database: f.db,
    templatesModel: f.templatesModel,
    logModel: f.logModel,
    settingsModel: f.settingsModel,
    emailServiceFactory: fakeEmailServiceFactory({ sendImpl: async (msg) => { sent.push(msg); } }),
    today: '2026-07-03',
  });
  // 2 reservations match J-7 today, but only client 100 has an email → 1 sent, 1 failed.
  assert.equal(res.sentCount, 1);
  assert.equal(res.failedCount, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'jean@d.fr');
});

test('runner: ignores manual templates entirely', async () => {
  const f = fixture();
  let counter = 0;
  await performAutoEmailPass({
    database: f.db, templatesModel: f.templatesModel, logModel: f.logModel,
    settingsModel: f.settingsModel,
    emailServiceFactory: fakeEmailServiceFactory({ sendImpl: async () => { counter += 1; } }),
    today: '2026-07-03',
  });
  // The manual template `11` matches the same reservations but the cron must NOT send for it.
  const logsForManual = f.db.prepare('SELECT COUNT(*) AS n FROM email_log WHERE templateId = 11').get().n;
  assert.equal(logsForManual, 0);
  // Only the auto template ships → counter == 1 (the one client with an email).
  assert.equal(counter, 1);
});

test('runner: ignores disabled auto templates', async () => {
  const f = fixture();
  await performAutoEmailPass({
    database: f.db, templatesModel: f.templatesModel, logModel: f.logModel,
    settingsModel: f.settingsModel,
    emailServiceFactory: fakeEmailServiceFactory(),
    today: '2026-07-03',
  });
  const logsForDisabled = f.db.prepare('SELECT COUNT(*) AS n FROM email_log WHERE templateId = 12').get().n;
  assert.equal(logsForDisabled, 0);
});

test('runner: ignores devis rows (kind != "reservation")', async () => {
  const f = fixture();
  await performAutoEmailPass({
    database: f.db, templatesModel: f.templatesModel, logModel: f.logModel,
    settingsModel: f.settingsModel,
    emailServiceFactory: fakeEmailServiceFactory(),
    today: '2026-07-03',
  });
  const logsForDevis = f.db.prepare('SELECT COUNT(*) AS n FROM email_log WHERE reservationId = 200').get().n;
  assert.equal(logsForDevis, 0);
});

test('runner: skips reservations already in a sent state', async () => {
  const f = fixture();
  // Pre-existing sent row for template 10 × reservation 100.
  f.logModel.insert({ templateId: 10, reservationId: 100, status: 'sent', renderedSubject: 'X', renderedBody: 'Y', recipientEmail: 'jean@d.fr' });

  const sent = [];
  const res = await performAutoEmailPass({
    database: f.db, templatesModel: f.templatesModel, logModel: f.logModel,
    settingsModel: f.settingsModel,
    emailServiceFactory: fakeEmailServiceFactory({ sendImpl: async (m) => sent.push(m) }),
    today: '2026-07-03',
  });
  // Only the missing-email reservation should still attempt → fails (no email).
  assert.equal(sent.length, 0);
  assert.equal(res.sentCount, 0);
  assert.equal(res.skippedCount, 1, 'skipped the already-sent pair');
  assert.equal(res.failedCount, 1, 'failed on the no-email reservation');
});

test('runner: nodemailer throw → status=failed with error message', async () => {
  const f = fixture();
  const res = await performAutoEmailPass({
    database: f.db, templatesModel: f.templatesModel, logModel: f.logModel,
    settingsModel: f.settingsModel,
    emailServiceFactory: () => ({
      isConfigured: true,
      send: async () => { throw new Error('boom'); },
    }),
    today: '2026-07-03',
  });
  // Both reservations fail — but for different reasons (no-email vs boom).
  assert.equal(res.failedCount, 2);
  const rows = f.db.prepare('SELECT reservationId, status, errorMessage FROM email_log').all();
  const byRes = Object.fromEntries(rows.map((r) => [r.reservationId, r]));
  assert.equal(byRes[100].errorMessage, 'boom');
  assert.equal(byRes[101].errorMessage, 'CLIENT_NO_EMAIL');
});

test('runner: EMAIL_NOT_CONFIGURED bubbles through with the right errorMessage marker', async () => {
  const f = fixture();
  await performAutoEmailPass({
    database: f.db, templatesModel: f.templatesModel, logModel: f.logModel,
    settingsModel: f.settingsModel,
    emailServiceFactory: () => ({
      isConfigured: false,
      send: async () => { const e = new Error('EMAIL_NOT_CONFIGURED'); e.code = 'EMAIL_NOT_CONFIGURED'; throw e; },
    }),
    today: '2026-07-03',
  });
  const row = f.db.prepare("SELECT errorMessage FROM email_log WHERE reservationId = 100").get();
  assert.equal(row.errorMessage, 'EMAIL_NOT_CONFIGURED');
});
// ---------------------------------------------------------------------------------------------
// No « auto » template — specs/settings/settings-rationalization.md rule 17b (the template's own mode is the
// only switch). The pass must not merely refrain from sending: it must not render, not connect, not
// log. What it leaves behind is what the operator will find in « E-mails à envoyer ».
// ---------------------------------------------------------------------------------------------

test('no « auto » template: the pass does nothing at all', async () => {
  const f = fixture({ autoTemplate: false });
  let serviceBuilt = false;
  const res = await performAutoEmailPass({
    database: f.db, templatesModel: f.templatesModel, logModel: f.logModel,
    settingsModel: f.settingsModel,
    emailServiceFactory: () => { serviceBuilt = true; return { isConfigured: true, send: async () => {} }; },
    today: '2026-07-03',
  });

  assert.equal(res.blocked, true);
  assert.equal(res.sentCount, 0);
  assert.equal(res.failedCount, 0);
  assert.equal(res.skippedCount, 0);
  assert.deepEqual(res.results, []);
  // No SMTP transport was ever built — the pass returned before touching the mail layer.
  assert.equal(serviceBuilt, false);
  // And no trace in the history: nothing was attempted, so there is nothing to report as failed.
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM email_log').get().n, 0);
});

test('the same fixture sends once its template is switched to « auto »', async () => {
  // Same data, same day — only the template's mode changes. Guards against a guard that
  // accidentally depends on something else (a date, a dedup row, a settings column).
  const manual = fixture({ autoTemplate: false });
  const first = await performAutoEmailPass({
    database: manual.db, templatesModel: manual.templatesModel, logModel: manual.logModel,
    settingsModel: manual.settingsModel,
    emailServiceFactory: fakeEmailServiceFactory(),
    today: '2026-07-03',
  });
  assert.equal(first.sentCount, 0);

  const auto = fixture({ autoTemplate: true });
  const sent = [];
  const second = await performAutoEmailPass({
    database: auto.db, templatesModel: auto.templatesModel, logModel: auto.logModel,
    settingsModel: auto.settingsModel,
    emailServiceFactory: fakeEmailServiceFactory({ sendImpl: async (msg) => { sent.push(msg); } }),
    today: '2026-07-03',
  });
  assert.equal(second.blocked, undefined);
  assert.equal(second.sentCount, 1);
  assert.equal(sent.length, 1);
});

test('a templates model that cannot be read sends nothing', async () => {
  const f = fixture();
  const res = await performAutoEmailPass({
    database: f.db,
    templatesModel: { listEnabled: () => { throw new Error('boom'); } },
    logModel: f.logModel,
    settingsModel: f.settingsModel,
    emailServiceFactory: fakeEmailServiceFactory(),
    today: '2026-07-03',
  });
  assert.equal(res.blocked, true);
  assert.equal(res.sentCount, 0);
});
