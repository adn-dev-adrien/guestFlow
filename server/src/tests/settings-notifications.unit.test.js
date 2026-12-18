const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const settingsModel = require('../domains/settings/models/settingsModel');
const { shapeResponse } = require('../domains/settings/utils/settingsResponse');
const { testDb, settings } = require('./testDb');

/**
 * Booking-notification settings (specs/site/site-booking-notifications.md §5). Non-secret columns
 * `notificationsEnabled` (default ON) + `notificationRecipientEmail` (empty → falls back to the
 * SMTP sender), surfaced under a `notifications` block in the settings payload.
 */

function freshModel({ withColumns = true } = {}) {
  if (withColumns) {
    const db = testDb();
    settings(db);
    return { model: settingsModel.create(db), db };
  }
  const db = new Database(':memory:');
  // legacy schema: a pre-migration DB without the notification columns, the subject of the last test.
  // companyLogoPath is required because settingsModel.create() eagerly prepares an updateLogoStmt
  // against it at build time.
  db.exec(`CREATE TABLE app_settings (
    id INTEGER PRIMARY KEY,
    companyLogoPath TEXT DEFAULT '',
    smtpHost TEXT DEFAULT '',
    smtpFromEmail TEXT DEFAULT '',
    publicUrl TEXT DEFAULT '',
    createdAt TEXT, updatedAt TEXT
  )`);
  db.prepare('INSERT INTO app_settings (id) VALUES (1)').run();
  return { model: settingsModel.create(db), db };
}

test('defaults: notifications enabled ON, iCal channel ON, recipient empty on a fresh DB', () => {
  const { model } = freshModel();
  const notif = model.notificationSettings();
  assert.equal(notif.enabled, true, 'ON by default');
  assert.equal(notif.icalReservationEnabled, true, 'iCal channel ON by default');
  assert.equal(notif.recipientEmail, '');

  const shaped = shapeResponse(model.read());
  assert.equal(shaped.notifications.enabled, true);
  assert.equal(shaped.notifications.icalReservationEnabled, true);
  assert.equal(shaped.notifications.recipientEmail, '');
});

test('upsert persists the per-channel iCal toggle independently of the master switch', () => {
  const { model } = freshModel();
  model.upsert({ notifyIcalReservationEnabled: 0 });
  const notif = model.notificationSettings();
  assert.equal(notif.enabled, true, 'master untouched');
  assert.equal(notif.icalReservationEnabled, false, 'iCal channel OFF');
  assert.equal(shapeResponse(model.read()).notifications.icalReservationEnabled, false);
});

test('upsert persists the toggle + recipient and surfaces them', () => {
  const { model } = freshModel();
  model.upsert({ notificationsEnabled: 0, notificationRecipientEmail: 'owner@example.com' });

  const notif = model.notificationSettings();
  assert.equal(notif.enabled, false, 'switched OFF');
  assert.equal(notif.recipientEmail, 'owner@example.com');

  const shaped = shapeResponse(model.read());
  assert.equal(shaped.notifications.enabled, false);
  assert.equal(shaped.notifications.recipientEmail, 'owner@example.com');
});

test('recipient falls back to the SMTP sender, resolved by notificationSettings', () => {
  // specs/settings/settings-rationalization.md rule 12 — the model resolves the recipient itself.
  const { model } = freshModel();
  model.upsert({ smtpFromEmail: 'noreply@example.com' });
  const notif = model.notificationSettings();
  assert.equal(notif.recipientEmail, 'noreply@example.com', 'no override → the sending address');
  assert.equal(notif.fromEmail, 'noreply@example.com');
  assert.equal(shapeResponse(model.read()).notifications.recipientEmail, '', 'the override stays empty');
});

test('partial/old DB without the columns still defaults to enabled ON (no crash)', () => {
  const { model } = freshModel({ withColumns: false });
  // notificationsEnabled column absent → Number(undefined) !== 0 → ON (safe default).
  assert.equal(model.notificationSettings().enabled, true);
  assert.equal(model.notificationSettings().icalReservationEnabled, true, 'iCal channel safe-defaults ON');
  assert.equal(shapeResponse(model.read()).notifications.enabled, true);
});
