// specs/guest-app/guest-app-bath-session-access.md rule 4 — the one-shot migration of the website confirmation: « Réglé en ligne » moves under `{{#if hasSessionPaid}}` only where the stored text is still,
// byte for byte, the previous default (French and English); a reworded template is left as is; a second run changes nothing.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { runSessionPaidLineMigration, PREVIOUS } = require('../migrations/migrateSessionPaidLine');
const { DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');

const KEY = 'session_booking_confirmation';
const shipped = DEFAULT_TEMPLATES.find((t) => t.stableKey === KEY);

function dbWith(body, bodyEn) {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE email_templates (id INTEGER PRIMARY KEY AUTOINCREMENT, stableKey TEXT UNIQUE, name TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, subjectEn TEXT NOT NULL DEFAULT '', bodyEn TEXT NOT NULL DEFAULT '', updatedAt TEXT)`);
  db.prepare('INSERT INTO email_templates (stableKey, name, subject, body, bodyEn) VALUES (?, ?, ?, ?, ?)').run(KEY, KEY, 's', body, bodyEn);
  return db;
}

test('rule 4: the shipped default prints the payment only under hasSessionPaid; the previous default printed it always', () => {
  assert.match(shipped.body, /\{\{#if hasSessionPaid\}\}- Réglé en ligne : \{\{sessionPaid\}\}/);
  assert.doesNotMatch(PREVIOUS.body, /hasSessionPaid/);
  assert.match(PREVIOUS.body, /- Réglé en ligne : \{\{sessionPaid\}\}/);
});

test('rule 4: an untouched template is rewritten (French and English), a second run changes nothing', () => {
  const db = dbWith(PREVIOUS.body, PREVIOUS.bodyEn);
  assert.equal(runSessionPaidLineMigration(db), 1);
  const row = db.prepare('SELECT body, bodyEn FROM email_templates').get();
  assert.deepEqual([row.body, row.bodyEn], [shipped.body, shipped.bodyEn]);
  assert.equal(runSessionPaidLineMigration(db), 0);
});

test('rule 4: a reworded template is left as the operator wrote it', () => {
  const db = dbWith(`${PREVIOUS.body}\nPS`, PREVIOUS.bodyEn);
  assert.equal(runSessionPaidLineMigration(db), 0);
  assert.equal(db.prepare('SELECT body FROM email_templates').get().body, `${PREVIOUS.body}\nPS`);
});
