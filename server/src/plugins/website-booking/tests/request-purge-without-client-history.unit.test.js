require('./isolatedDb');
// specs/resources/outside-booking-client-record.md rule 25 (reads rule 17) and specs/plugins/plugins-phase-4-registry.md rules 10-12 (loop 2 round 4 plugins-misc-e3) — the daily purge
// of site requests never names `client_history`: on 4.25 a core trigger deletes a client's history with him, and on an older core
// (which a registry can pair with this plugin version, its floor being SDK 2.56) the table does not exist and a hand-written DELETE aborted the job.
const test = require('node:test');
const assert = require('node:assert/strict');
const { shimReadViews } = require('../../../tests/readViewsFixture');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { runRequestPurge } = require('../requestPurge');

test('rule 25 — the purge runs on a schema without client_history: no error, every old request and its client purged', () => {
  const db = new Database(':memory:');
  db.exec(`
    -- legacy schema: the test proves the purge runs on a schema without client_history (an older core)
    CREATE TABLE clients (id INTEGER PRIMARY KEY, firstName TEXT);
    -- legacy schema: same older core
    CREATE TABLE reservations (id INTEGER PRIMARY KEY, kind TEXT, requestOrigin TEXT, devisStatus TEXT, convertedReservationId INTEGER, operatorSeenAt TEXT, createdAt TEXT, clientId INTEGER);
  `);
  shimReadViews(db);
  require('../requestStore').ensureTables(db);
  const make = (id) => {
    db.prepare('INSERT INTO clients (id, firstName) VALUES (?, ?)').run(id, `C${id}`);
    db.prepare("INSERT INTO reservations (id, kind, requestOrigin, devisStatus, createdAt, clientId) VALUES (?, 'devis', 'public', 'draft', '2020-01-01 10:00:00', ?)").run(id, id); // date-literal-ok: far older than the keep window
    db.prepare("INSERT INTO public_request_stays (reservationId, fingerprint, createdClientId, lastRequestAt) VALUES (?, 'f', ?, '2020-01-01 10:00:00')").run(id, id); // date-literal-ok: far older than the keep window
  };
  [12, 13].forEach(make);
  const devisModel = { purgePublicRequest: (id) => { db.prepare('DELETE FROM reservations WHERE id = ?').run(id); return { deleted: true, clientId: id }; } };
  const clientsModel = { cleanupOrphansByIds: (ids) => ({ deletedCount: ids.map((id) => db.prepare('DELETE FROM clients WHERE id = ?').run(id).changes).reduce((a, b) => a + b, 0) }) };
  const out = runRequestPurge({ db, devisModel, clientsModel });
  assert.deepEqual(out, { deleted: 2, clientsDeleted: 2 });
  assert.deepEqual(db.prepare('SELECT id FROM clients').all(), []);
});

test('rule 25 — the purge source names client_history only to leave it out of the tables that keep a client', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'requestPurge.js'), 'utf8');
  assert.doesNotMatch(source, /DELETE FROM client_history/);
  assert.match(source, /NOT IN \('clients', 'client_history'\)/);
});
