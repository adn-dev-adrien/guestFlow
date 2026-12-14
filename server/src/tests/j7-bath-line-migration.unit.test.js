// specs/emails/guest-email-sequence.md rule 38 (loop R2, RR2-18) — the J-7 reminder never calls the bath session « offerte » / « complimentary »: the shipped default and the guest-app
// paragraph are clean, and a stored template that still carries the old phrase is brought to the same wording, once, touching nothing else.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { runJ7BathLineMigration } = require('../migrations/migrateJ7BathLine');
const sequence = require('../domains/emails/utils/guestEmailSequenceTemplates');

const SENTINEL = '2000-01-01 00:00:00';
const fresh = (body, bodyEn) => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE email_templates (id INTEGER PRIMARY KEY, stableKey TEXT, body TEXT, bodyEn TEXT, updatedAt TEXT)');
  db.prepare("INSERT INTO email_templates (stableKey, body, bodyEn, updatedAt) VALUES ('arrival_reminder_7d', ?, ?, ?)").run(body, bodyEn, SENTINEL);
  return db;
};

test('the shipped J-7 default never says offerte / complimentary', () => {
  assert.doesNotMatch(sequence.J7_BODY, /offert/i);
  assert.doesNotMatch(sequence.J7_BODY_EN, /complimentary/i);
});

test('a stored J-7 with the old phrase loses « offerte » / « complimentary », once; the rest of the text is untouched', () => {
  const db = fresh('Bonjour,\nprogrammer votre séance de bain nordique offerte, avec la plancha offerte.', 'Hello,\nbook your complimentary nordic bath session, and the complimentary grill.');
  assert.equal(runJ7BathLineMigration(db), 1);
  const row = db.prepare('SELECT body, bodyEn, updatedAt FROM email_templates').get();
  assert.equal(row.body, 'Bonjour,\nprogrammer votre séance de bain nordique, avec la plancha offerte.');
  assert.equal(row.bodyEn, 'Hello,\nbook your nordic bath session, and the complimentary grill.');
  assert.notEqual(row.updatedAt, SENTINEL);
  db.prepare('UPDATE email_templates SET updatedAt = ?').run(SENTINEL);
  assert.equal(runJ7BathLineMigration(db), 0, 'a second run changes nothing');
  assert.equal(db.prepare('SELECT updatedAt FROM email_templates').get().updatedAt, SENTINEL);
});

test('a template already clean, or without English, is left alone', () => {
  const db = fresh('votre séance de bain nordique, ok', null);
  assert.equal(runJ7BathLineMigration(db), 0);
});
