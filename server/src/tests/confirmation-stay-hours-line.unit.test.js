// specs/guest-app/guest-app-early-late-booking.md rule 23 — the stored confirmation template gets the stay-hours line once, after its default « Départ » line, in both languages;
// a template rewritten by hand is left alone; a second boot changes nothing.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../database');
const migration = require('../migrations/stayHoursConfirmationMigration');
const ledger = require('../db/migrationLedger');

const row = () => db.prepare("SELECT id, body, bodyEn FROM email_templates WHERE stableKey = 'reservation_confirmation'").get();

test('the default body and bodyEn gain the conditional paragraph once', () => {
  db.prepare("DELETE FROM migrations WHERE name = ?").run(migration.NAME);
  db.prepare('UPDATE email_templates SET body = ?, bodyEn = ? WHERE id = ?').run('Bonjour\n- Départ : le {{departureDateLabel}} avant {{checkOutLabel}}\nFin', 'Hello\n- Departure: {{departureDateLabel}} before {{checkOutLabel}}\nEnd', row().id);
  migration.run(db);
  const after = row();
  assert.match(after.body, /avant \{\{checkOutLabel\}\}\n\{\{#if hasStayHoursParagraph\}\}\{\{stayHoursParagraph\}\}\n\{\{\/if\}\}Fin/);
  assert.match(after.bodyEn, /before \{\{checkOutLabel\}\}\n\{\{#if hasStayHoursParagraph\}\}\{\{stayHoursParagraph\}\}\n\{\{\/if\}\}End/);
  assert.equal(ledger.isRecorded(db, migration.NAME), true);
  migration.run(db);
  assert.deepEqual({ ...row() }, { ...after });
});

test('a template rewritten by hand is left alone', () => {
  db.prepare('DELETE FROM migrations WHERE name = ?').run(migration.NAME);
  db.prepare('UPDATE email_templates SET body = ?, bodyEn = ? WHERE id = ?').run('Mon texte à moi', 'My own text', row().id);
  migration.run(db);
  assert.deepEqual([row().body, row().bodyEn], ['Mon texte à moi', 'My own text']);
});
