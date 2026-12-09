// specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 15 — the three core columns of the estate's guest-facing facts exist after the startup migrations,
// with the defaults an existing row needs (an empty list, empty texts).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DB_PATH = process.env.DB_PATH || path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-estate-cols-')), 'c.db');
const silent = console.log;
console.log = () => {};
const db = require('../database');
console.log = silent;

test('rule 15: guestContactsJson, arrivalName and arrivalGooglePlaceId exist, defaulting to an empty list and empty texts', () => {
  const columns = new Map(db.prepare('PRAGMA table_info(app_settings)').all().map((c) => [c.name, c]));
  assert.equal(columns.get('guestContactsJson').dflt_value, "'[]'");
  assert.equal(columns.get('arrivalName').dflt_value, "''");
  assert.equal(columns.get('arrivalGooglePlaceId').dflt_value, "''");
  ['guestContactsJson', 'arrivalName', 'arrivalGooglePlaceId'].forEach((name) => assert.equal(columns.get(name).notnull, 1, name));
});
