const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

process.env.GUESTFLOW_ENCRYPTION_KEY = process.env.GUESTFLOW_ENCRYPTION_KEY || crypto.randomBytes(32).toString('base64');

const settingsModel = require('../domains/settings/models/settingsModel');
const { isEncrypted } = require('../domains/settings/utils/encryption');
const { testDb, settings } = require('./testDb');

function makeDb() {
  const db = testDb();
  settings(db);
  return db;
}

test('migrateEncryption encrypts a legacy cleartext value exactly once', () => {
  const db = makeDb();
  const model = settingsModel.create(db);
  // Simulate a value written before encryption existed.
  db.prepare('UPDATE app_settings SET smtpPasswordEncrypted = ? WHERE id = 1').run('legacy-password');

  model.migrateEncryption();
  const afterFirst = db.prepare('SELECT smtpPasswordEncrypted AS c FROM app_settings WHERE id = 1').get().c;
  assert.ok(isEncrypted(afterFirst));
  assert.equal(model.decryptedSmtpSettings().password, 'legacy-password');

  // Idempotent: a second run does not double-encrypt.
  model.migrateEncryption();
  const afterSecond = db.prepare('SELECT smtpPasswordEncrypted AS c FROM app_settings WHERE id = 1').get().c;
  assert.equal(afterSecond, afterFirst);
  assert.equal(model.decryptedSmtpSettings().password, 'legacy-password');
});

test('empty credential stays empty (no encryption of blank)', () => {
  const db = makeDb();
  const model = settingsModel.create(db);
  model.upsert({ smtpPasswordEncrypted: '' });
  const stored = db.prepare('SELECT smtpPasswordEncrypted AS t FROM app_settings WHERE id = 1').get().t;
  assert.equal(stored, '');
  assert.equal(model.read().smtpPasswordSet, false);
});
