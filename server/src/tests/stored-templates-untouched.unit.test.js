// specs/resources/outside-booking-fiche-page.md rule 47 (loop dec3 genericity-5) — production keeps its mails word for word: a database that already holds customised templates
// (with « bain » in them) comes out of the seed and of every boot migration of this change with the same bodies; only the shipped sentence of the voucher link is swapped (payment-failure-fallback rule 16).
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { ensureDefaultEmailTemplates } = require('../domains/emails/models/defaultEmailTemplatesSeed');
const { run: voucherLinkValidity } = require('../migrations/voucherLinkValidityMigration');

function database() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE email_templates (id INTEGER PRIMARY KEY AUTOINCREMENT, stableKey TEXT UNIQUE, name TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, dayOffset INTEGER NOT NULL,
    sendMode TEXT NOT NULL DEFAULT 'manual', enabled INTEGER NOT NULL DEFAULT 1, anchor TEXT NOT NULL DEFAULT 'start', subjectEn TEXT, bodyEn TEXT)`);
  return db;
}
const insert = (db, stableKey, body, bodyEn) => db.prepare(
  "INSERT INTO email_templates (stableKey, name, subject, body, dayOffset, sendMode, anchor, subjectEn, bodyEn) VALUES (?, 'Modèle du gîte', 'Votre bain', ?, 0, 'manual', 'outsideStay', 'Your bath', ?)",
).run(stableKey, body, bodyEn);

test('rule 47 — customised templates that say « bain » are the same after the seed and the migration', () => {
  const db = database();
  const custom = {
    session_booking_confirmation: ['Bonjour,\nVotre bain nordique est réservé. Dans votre sac : un maillot de bain.\nOuvrir Mon bain : {{sessionAppUrl}}', 'Your nordic bath is booked.'],
    voucher_use_confirmation: ['Votre bain est confirmé.', 'Your bath is confirmed.'],
    voucher_payment_link: ['Lien pour votre bain : {{paymentLink}}\nLe lien reste valable 2 h.', 'Link for your bath: {{paymentLink}}'],
    guest_app_link: ['Ouvrez Mon bain pour votre séance.', 'Open Mon bain.'],
  };
  Object.entries(custom).forEach(([key, [fr, en]]) => insert(db, key, fr, en));
  const before = db.prepare('SELECT stableKey, name, subject, body, subjectEn, bodyEn FROM email_templates ORDER BY stableKey').all();
  ensureDefaultEmailTemplates(db, { logger: { log() {} } });
  assert.deepEqual(voucherLinkValidity(db), { updated: false });
  const after = db.prepare('SELECT stableKey, name, subject, body, subjectEn, bodyEn FROM email_templates WHERE stableKey IN (?, ?, ?, ?) ORDER BY stableKey').all(...Object.keys(custom));
  assert.deepEqual(after, before);
});

test('rule 47 — the shipped link sentence is the only thing the migration changes in a stored template', () => {
  const db = database();
  insert(db, 'voucher_payment_link', 'Bain\nLe lien reste valable une heure. Fin', 'The link stays valid for one hour. End');
  assert.deepEqual(voucherLinkValidity(db), { updated: true });
  const row = db.prepare("SELECT body, bodyEn FROM email_templates WHERE stableKey = 'voucher_payment_link'").get();
  assert.deepEqual([row.body, row.bodyEn], ['Bain\nLe lien reste valable {{linkValidity}}. Fin', 'The link stays valid for {{linkValidity}}. End']);
});
