// specs/emails/session-confirmation-warm-and-calendar.md rule 7 — the one-shot migration: a stored confirmation is rewritten to the warm text only where it is still, byte for byte, the previous
// default (subject and body, French and English); a reworded one is left as is; running twice changes nothing more.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { runSessionConfirmationWarmTextMigration, PREVIOUS } = require('../migrations/migrateSessionConfirmationWarmText');
const { DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');

const KEYS = ['session_booking_confirmation', 'voucher_use_confirmation'];
const shipped = (key) => DEFAULT_TEMPLATES.find((t) => t.stableKey === key);

function dbWithPreviousDefaults() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE email_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT, stableKey TEXT UNIQUE, name TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, dayOffset INTEGER NOT NULL DEFAULT 0,
    sendMode TEXT NOT NULL DEFAULT 'auto', enabled INTEGER NOT NULL DEFAULT 1, anchor TEXT NOT NULL DEFAULT 'outsideStay', subjectEn TEXT NOT NULL DEFAULT '', bodyEn TEXT NOT NULL DEFAULT '',
    createdAt TEXT DEFAULT (datetime('now')), updatedAt TEXT DEFAULT (datetime('now')))`);
  for (const key of KEYS) {
    const previous = PREVIOUS[key];
    db.prepare('INSERT INTO email_templates (stableKey, name, subject, body, subjectEn, bodyEn) VALUES (?, ?, ?, ?, ?, ?)').run(key, key, previous.subject, previous.body, previous.subjectEn, previous.bodyEn);
  }
  return db;
}
const rowOf = (db, key) => db.prepare('SELECT * FROM email_templates WHERE stableKey = ?').get(key);

test('rule 7 — the previous defaults are what the registry shipped before: the old French opening and the old subject', () => {
  assert.equal(PREVIOUS.session_booking_confirmation.subject, 'Votre séance du {{sessionDate}} est réservée');
  assert.match(PREVIOUS.session_booking_confirmation.body, /^Bonjour,\n\nVotre séance est réservée : \{\{resourceName\}\}\./);
  assert.match(PREVIOUS.voucher_use_confirmation.bodyEn, /^Hello,\n\nYour session is booked: \{\{resourceName\}\} \(\{\{voucherTitle\}\}\)\./);
});

test('rule 7 — an untouched template is rewritten, subject and body, French and English', () => {
  const db = dbWithPreviousDefaults();
  assert.equal(runSessionConfirmationWarmTextMigration(db), 2);
  for (const key of KEYS) {
    const row = rowOf(db, key);
    for (const field of ['subject', 'body', 'subjectEn', 'bodyEn']) assert.equal(row[field], shipped(key)[field], `${key}.${field}`);
  }
});

test('rule 7 — the send mode, the enabled flag and the name are left as they are', () => {
  const db = dbWithPreviousDefaults();
  db.prepare("UPDATE email_templates SET enabled = 0, name = 'Mon nom' WHERE stableKey = 'session_booking_confirmation'").run();
  runSessionConfirmationWarmTextMigration(db);
  const row = rowOf(db, 'session_booking_confirmation');
  assert.equal(row.enabled, 0);
  assert.equal(row.name, 'Mon nom');
  assert.equal(row.sendMode, 'auto');
});

test('rule 7 — a template the operator reworded is left as is, even in one field of the four', () => {
  for (const field of ['subject', 'body', 'subjectEn', 'bodyEn']) {
    const db = dbWithPreviousDefaults();
    const reworded = `${PREVIOUS.session_booking_confirmation[field]} Merci !`;
    db.prepare(`UPDATE email_templates SET ${field} = ? WHERE stableKey = 'session_booking_confirmation'`).run(reworded);
    assert.equal(runSessionConfirmationWarmTextMigration(db), 1, `only the other template moves (${field})`);
    assert.equal(rowOf(db, 'session_booking_confirmation')[field], reworded);
    assert.equal(rowOf(db, 'voucher_use_confirmation').body, shipped('voucher_use_confirmation').body, 'the untouched one is rewritten');
  }
});

test('rule 7 — idempotent: a second run rewrites nothing and changes nothing', () => {
  const db = dbWithPreviousDefaults();
  runSessionConfirmationWarmTextMigration(db);
  const after = KEYS.map((key) => rowOf(db, key));
  assert.equal(runSessionConfirmationWarmTextMigration(db), 0);
  assert.deepEqual(KEYS.map((key) => rowOf(db, key)), after);
});

test('rule 7 — a database with neither template (or one already on the new defaults) is a no-op', () => {
  const db = dbWithPreviousDefaults();
  runSessionConfirmationWarmTextMigration(db);
  db.prepare("DELETE FROM email_templates WHERE stableKey = 'voucher_use_confirmation'").run();
  assert.equal(runSessionConfirmationWarmTextMigration(db), 0);
  const empty = new Database(':memory:');
  empty.exec('CREATE TABLE email_templates (id INTEGER PRIMARY KEY, stableKey TEXT, subject TEXT, body TEXT, subjectEn TEXT, bodyEn TEXT, updatedAt TEXT)');
  assert.equal(runSessionConfirmationWarmTextMigration(empty), 0);
});
