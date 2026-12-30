const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, option } = require('./testDb');
const migration = require('../migrations/purchaseReminderMigration');

// specs/options/option-purchase-reminder.md rule 2.
test('the live manual options of « Restauration » are switched on once; a replay keeps a switch turned off', () => {
  const db = testDb();
  db.exec('DROP VIEW read_options; ALTER TABLE options DROP COLUMN purchaseReminder; ALTER TABLE user_push_prefs DROP COLUMN purchaseReminder');
  const board = option(db, { title: 'Planche M', category: 'Restauration' });
  option(db, { title: 'Petit déjeuner', category: 'Restauration', autoOptionType: 'breakfast' });
  option(db, { title: 'Ancienne planche', category: 'Restauration', archivedAt: '2026-01-01' }); // date-literal-ok: any past day
  option(db, { title: 'Ménage', category: 'Services' });

  assert.equal(migration.run(db), 1);
  const on = () => db.prepare('SELECT id FROM options WHERE purchaseReminder = 1').all().map((r) => r.id);
  assert.deepEqual(on(), [board]);

  db.prepare('UPDATE options SET purchaseReminder = 0').run();
  assert.equal(migration.run(db), 0);
  assert.deepEqual(on(), []);
});
