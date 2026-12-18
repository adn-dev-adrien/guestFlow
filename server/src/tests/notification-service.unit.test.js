const test = require('node:test');
const assert = require('node:assert/strict');

const { buildNotificationService } = require('../domains/emails/utils/notificationService');
const { testDb, insertRow, property, client, option, reservation } = require('./testDb');

/**
 * Booking-notification service (specs/site/site-booking-notifications.md §3 rules 6–12).
 * Fully injected (db + settingsModel + email factory + logger) so we assert recipient/from/subject/
 * body/link and the skip + best-effort guarantees without any real SMTP.
 */

function seedDb() {
  const db = testDb();
  property(db, { id: 1, name: 'Le Gîte du Domaine' });
  client(db, { id: 1, firstName: 'Marie', lastName: 'Durand', email: 'marie@example.com', phone: '+33612345678' });
  option(db, { id: 6, title: 'Petit déjeuner' });
  option(db, { id: 8, title: 'Linge de lit' });
  insertRow(db, 'resources', { id: 2, name: 'Bain nordique' });
  insertRow(db, 'ical_sources', { id: 5, propertyId: 1, name: 'Airbnb', url: 'http://airbnb.test/ical', platformKey: 'airbnb', platformLabel: 'Airbnb' });
  // A site devis (id 99) + its lines.
  reservation(db, {
    id: 99, kind: 'devis', devisNumber: '2026-06-00042', clientId: 1, propertyId: 1, startDate: '2026-09-11', endDate: '2026-09-14',
    adults: 2, children: 0, teens: 0, babies: 0, finalPrice: 348, touristTaxTotal: 12,
  });
  insertRow(db, 'reservation_options', { reservationId: 99, optionId: 6, quantity: 2, totalPrice: 48, offered: 0 });
  insertRow(db, 'reservation_options', { reservationId: 99, optionId: 8, quantity: 2, totalPrice: 0, offered: 1 });
  insertRow(db, 'reservation_resources', { reservationId: 99, resourceId: 2, quantity: 1, totalPrice: 30, offered: 0 });
  // An iCal reservation (id 200).
  reservation(db, {
    id: 200, kind: 'reservation', clientId: 1, propertyId: 1, startDate: '2026-10-01', endDate: '2026-10-05', icalOriginalSummary: 'Jean (Airbnb)',
    platform: 'airbnb', sourcePlatformKey: 'airbnb', sourceIcalSourceId: 5,
  });
  return db;
}

function makeFakeSettings({ enabled = true, icalReservationEnabled = true, recipientEmail = 'owner@example.com', fromEmail = 'noreply@example.com', publicUrl = 'https://app.example.com', smtpConfigured = true } = {}) {
  return {
    notificationSettings: () => ({ enabled, icalReservationEnabled, recipientEmail, fromEmail, publicUrl }),
    smtpConfigured: () => smtpConfigured,
    decryptedSmtpSettings: () => ({ host: 'smtp', fromEmail }),
  };
}

function makeFakeFactory(sent, { isConfigured = true, throwOnSend = false } = {}) {
  return () => ({
    isConfigured,
    send: async (msg) => {
      if (throwOnSend) throw new Error('SMTP boom');
      sent.push(msg);
      return { ok: true };
    },
  });
}

const silentLogger = { warn() {}, error() {} };

test('notifyNewSiteDevis sends TO the configured recipient with details + devis link', async () => {
  const db = seedDb();
  const sent = [];
  const svc = buildNotificationService({ db, settingsModel: makeFakeSettings(), emailServiceFactory: makeFakeFactory(sent), logger: silentLogger });
  const res = await svc.notifyNewSiteDevis(99);
  assert.equal(res.sent, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'owner@example.com');
  assert.match(sent[0].subject, /Nouvelle demande de devis/);
  assert.match(sent[0].subject, /Le Gîte du Domaine/);
  assert.match(sent[0].text, /Marie Durand/);
  assert.match(sent[0].text, /Petit déjeuner/);
  assert.match(sent[0].text, /Linge de lit : offert/);
  assert.match(sent[0].text, /Bain nordique/);
  assert.match(sent[0].text, /https:\/\/app\.example\.com\/reservations\/new\?mode=devis&devisId=99/);
});

test('notifyNewSiteDevis lists planning-card options « à planifier » (specs/site/public-planning-options.md)', async () => {
  const db = seedDb();
  db.prepare('UPDATE options SET showsPlanningCard = 1 WHERE id = 6').run(); // Petit déjeuner is a planning option
  const sent = [];
  const svc = buildNotificationService({ db, settingsModel: makeFakeSettings(), emailServiceFactory: makeFakeFactory(sent), logger: silentLogger });
  await svc.notifyNewSiteDevis(99);
  assert.match(sent[0].text, /À planifier avec le client/);
  assert.match(sent[0].text, /- Petit déjeuner ×2/);
  // Linge de lit (id 8, not a planning option) must NOT be in the à-planifier section.
  assert.equal(/À planifier[\s\S]*Linge de lit/.test(sent[0].text), false);
});

test('empty recipient falls back to the SMTP sender', async () => {
  const db = seedDb();
  const sent = [];
  const svc = buildNotificationService({ db, settingsModel: makeFakeSettings({ recipientEmail: '' }), emailServiceFactory: makeFakeFactory(sent), logger: silentLogger });
  await svc.notifyNewSiteDevis(99);
  assert.equal(sent[0].to, 'noreply@example.com');
});

test('empty publicUrl → email has no link', async () => {
  const db = seedDb();
  const sent = [];
  const svc = buildNotificationService({ db, settingsModel: makeFakeSettings({ publicUrl: '' }), emailServiceFactory: makeFakeFactory(sent), logger: silentLogger });
  await svc.notifyNewSiteDevis(99);
  assert.doesNotMatch(sent[0].text, /Ouvrir le devis/);
});

test('toggle OFF → nothing sent', async () => {
  const db = seedDb();
  const sent = [];
  const svc = buildNotificationService({ db, settingsModel: makeFakeSettings({ enabled: false }), emailServiceFactory: makeFakeFactory(sent), logger: silentLogger });
  const res = await svc.notifyNewSiteDevis(99);
  assert.equal(res.sent, false);
  assert.equal(res.skipped, 'disabled');
  assert.equal(sent.length, 0);
});

test('SMTP not configured → nothing sent', async () => {
  const db = seedDb();
  const sent = [];
  const svc = buildNotificationService({ db, settingsModel: makeFakeSettings({ smtpConfigured: false }), emailServiceFactory: makeFakeFactory(sent), logger: silentLogger });
  const res = await svc.notifyNewSiteDevis(99);
  assert.equal(res.sent, false);
  assert.equal(res.skipped, 'smtp_not_configured');
});

test('a send error is swallowed (best-effort, never throws)', async () => {
  const db = seedDb();
  const sent = [];
  const svc = buildNotificationService({ db, settingsModel: makeFakeSettings(), emailServiceFactory: makeFakeFactory(sent, { throwOnSend: true }), logger: silentLogger });
  const res = await svc.notifyNewSiteDevis(99);
  assert.equal(res.sent, false);
  assert.equal(res.skipped, 'error');
});

test('notifyNewIcalReservation sends platform + guest + reservation link', async () => {
  const db = seedDb();
  const sent = [];
  const svc = buildNotificationService({ db, settingsModel: makeFakeSettings(), emailServiceFactory: makeFakeFactory(sent), logger: silentLogger });
  const res = await svc.notifyNewIcalReservation(200);
  assert.equal(res.sent, true);
  assert.match(sent[0].subject, /Nouvelle réservation Airbnb/);
  assert.match(sent[0].text, /Jean \(Airbnb\)/);
  assert.match(sent[0].text, /https:\/\/app\.example\.com\/reservations\/200/);
});

test('per-channel toggle OFF → notifyNewIcalReservation skipped (ical_disabled), no send', async () => {
  const db = seedDb();
  const sent = [];
  const svc = buildNotificationService({ db, settingsModel: makeFakeSettings({ icalReservationEnabled: false }), emailServiceFactory: makeFakeFactory(sent), logger: silentLogger });
  const res = await svc.notifyNewIcalReservation(200);
  assert.equal(res.sent, false);
  assert.equal(res.skipped, 'ical_disabled');
  assert.equal(sent.length, 0);
});

test('per-channel iCal toggle does NOT affect the site-devis email', async () => {
  const db = seedDb();
  const sent = [];
  const svc = buildNotificationService({ db, settingsModel: makeFakeSettings({ icalReservationEnabled: false }), emailServiceFactory: makeFakeFactory(sent), logger: silentLogger });
  const res = await svc.notifyNewSiteDevis(99);
  assert.equal(res.sent, true);
  assert.equal(sent.length, 1);
});

test('missing row → skipped not_found, no send, no throw', async () => {
  const db = seedDb();
  const sent = [];
  const svc = buildNotificationService({ db, settingsModel: makeFakeSettings(), emailServiceFactory: makeFakeFactory(sent), logger: silentLogger });
  const res = await svc.notifyNewSiteDevis(123456);
  assert.equal(res.sent, false);
  assert.equal(res.skipped, 'not_found');
});

// ── Web Push trigger (specs/guest-app/pwa-push-notifications.md §3.3) ──────────────────

function stubPush() {
  const calls = [];
  return { calls, sendToPref: async (pref, payload) => { calls.push({ pref, payload }); } };
}

test('notifyNewIcalReservation fires a « newReservation » push (independent of email settings)', async () => {
  const db = seedDb();
  const sent = [];
  const push = stubPush();
  // Email channel OFF — the push must still fire.
  const svc = buildNotificationService({ db, settingsModel: makeFakeSettings({ enabled: false }), emailServiceFactory: makeFakeFactory(sent), pushService: push, logger: silentLogger });
  await svc.notifyNewIcalReservation(200);
  assert.equal(sent.length, 0, 'email suppressed (disabled)');
  assert.equal(push.calls.length, 1);
  assert.equal(push.calls[0].pref, 'newReservation');
  assert.match(push.calls[0].payload.title, /Nouvelle réservation/);
  assert.match(push.calls[0].payload.body, /Jean \(Airbnb\) · Le Gîte du Domaine/);
  // The body now carries the stay dates + the number of nights (2026-10-01 → 2026-10-05 = 4 nights).
  assert.match(push.calls[0].payload.body, /du 01\/10\/2026 au 05\/10\/2026 · 4 nuits/);
  assert.equal(push.calls[0].payload.url, '/reservations/200');
});

test('notifyNewSiteDevis fires a « newReservation » push', async () => {
  const db = seedDb();
  const sent = [];
  const push = stubPush();
  const svc = buildNotificationService({ db, settingsModel: makeFakeSettings(), emailServiceFactory: makeFakeFactory(sent), pushService: push, logger: silentLogger });
  await svc.notifyNewSiteDevis(99);
  assert.equal(push.calls.length, 1);
  assert.equal(push.calls[0].pref, 'newReservation');
  assert.match(push.calls[0].payload.title, /Nouvelle demande de devis/);
  assert.match(push.calls[0].payload.body, /Marie Durand · Le Gîte du Domaine/);
});

// specs/guest-app/pwa-push-notifications.md rule 16
test('a throwing push service never breaks the email path (isolation)', async () => {
  const db = seedDb();
  const sent = [];
  const push = { sendToPref: async () => { throw new Error('push boom'); } };
  const svc = buildNotificationService({ db, settingsModel: makeFakeSettings(), emailServiceFactory: makeFakeFactory(sent), pushService: push, logger: silentLogger });
  const res = await svc.notifyNewIcalReservation(200);
  assert.equal(res.sent, true, 'email still sent despite push throwing');
  assert.equal(sent.length, 1);
});

// Audit R43 « noted » (2026-11-10) — the operator mail writes the stay's days as the screens do, never ISO.
test('the new iCal reservation mail names the stay as DD/MM/YYYY', async () => {
  const db = seedDb();
  const sent = [];
  const svc = buildNotificationService({ db, settingsModel: makeFakeSettings(), emailServiceFactory: makeFakeFactory(sent), pushService: stubPush(), logger: silentLogger });
  await svc.notifyNewIcalReservation(200);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /Séjour : du 01\/10\/2026 au 05\/10\/2026/);
  assert.doesNotMatch(sent[0].text, /\d{4}-\d{2}-\d{2}/);
});
