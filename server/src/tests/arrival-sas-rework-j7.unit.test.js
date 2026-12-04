// specs/sas/arrival-sas-rework.md rule 18 — the J-7 presents the stay app in three short lines; the stored long paragraph is rewritten once, and only when it still is the
// seeded one (an operator's own wording is never touched).
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { runJ7StayAppLineMigration, FR_BLOCK, EN_BLOCK } = require('../utils/migrateJ7StayAppLine');

const SENTINEL = '2000-01-01 00:00:00';
const fresh = (body, bodyEn) => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE email_templates (id INTEGER PRIMARY KEY, stableKey TEXT, body TEXT, bodyEn TEXT, updatedAt TEXT)');
  db.prepare("INSERT INTO email_templates (stableKey, body, bodyEn, updatedAt) VALUES ('arrival_reminder_7d', ?, ?, ?)").run(body, bodyEn, SENTINEL);
  return db;
};
const LONG_FR = 'Bonjour {{firstName}},\n\n{{#if hasStayApp}}Votre séjour tient dans une application (rien à installer) : {{stayAppUrl}}\nVous y trouverez :\n{{/if}}{{#if hasStayAppBath}}- la séance de bain à programmer dès maintenant\n{{/if}}{{#if hasStayApp}}- le livret, et quelques autres surprises.\n\n{{/if}}Une question ? Écrivez-nous.\n';
const LONG_EN = 'Hello {{firstName}},\n\n{{#if hasStayApp}}Your stay fits in an app (nothing to install): {{stayAppUrl}}\nYou will find:\n{{/if}}{{#if hasStayAppBath}}- the bath session to book now\n{{/if}}{{#if hasStayApp}}- the guide, and a few other surprises.\n\n{{/if}}Any question? Write to us.\n';

test('the seeded long paragraph becomes the three short lines, FR and EN; the rest of the e-mail is untouched', () => {
  const db = fresh(LONG_FR, LONG_EN);
  assert.equal(runJ7StayAppLineMigration(db), 1);
  const row = db.prepare('SELECT body, bodyEn, updatedAt FROM email_templates').get();
  assert.equal(row.body, `Bonjour {{firstName}},\n\n${FR_BLOCK}Une question ? Écrivez-nous.\n`);
  assert.equal(row.bodyEn, `Hello {{firstName}},\n\n${EN_BLOCK}Any question? Write to us.\n`);
  assert.match(row.body, /Petit déjeuner, repas, bain nordique, portail et domotique : tout se règle depuis votre téléphone\.\n\{\{stayAppUrl\}\}\nPartagez-la avec tout votre groupe\./);
  assert.notEqual(row.updatedAt, SENTINEL);
});

test('idempotent: a second run changes nothing, not even updatedAt', () => {
  const db = fresh(LONG_FR, LONG_EN);
  runJ7StayAppLineMigration(db);
  db.prepare('UPDATE email_templates SET updatedAt = ?').run(SENTINEL);
  assert.equal(runJ7StayAppLineMigration(db), 0);
  assert.equal(db.prepare('SELECT updatedAt FROM email_templates').get().updatedAt, SENTINEL);
});

test('an operator\'s own wording (no seeded marker) is never touched', () => {
  const own = 'Bonjour,\n\n{{#if hasStayApp}}Notre appli : {{stayAppUrl}}\n\n{{/if}}Une question ?\n';
  const db = fresh(own, own);
  assert.equal(runJ7StayAppLineMigration(db), 0);
  assert.equal(db.prepare('SELECT body FROM email_templates').get().body, own);
});

test('no J-7 template, nothing to do', () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE email_templates (id INTEGER PRIMARY KEY, stableKey TEXT, body TEXT, bodyEn TEXT, updatedAt TEXT)');
  assert.equal(runJ7StayAppLineMigration(db), 0);
});
