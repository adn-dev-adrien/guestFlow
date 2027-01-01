// Is this file a demo database? (specs/hosting/public-demo-mode.md rules 2 and 13): it holds the demo
// account. Opened read-only, so a database that is not one is left as it was.

const fs = require('fs');
const Database = require('better-sqlite3');
const { findUsers } = require('../models/seedE2eModel');
const { DEMO_CREDENTIALS } = require('../../../shared/demoMode');

function isDemoDatabase(dbPath) {
  if (!fs.existsSync(dbPath)) return false;
  let db;
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true });
    return Boolean(findUsers(db, DEMO_CREDENTIALS.email));
  } catch {
    return false; // not a database, or one without a users table
  } finally {
    if (db) db.close();
  }
}

module.exports = { isDemoDatabase };
