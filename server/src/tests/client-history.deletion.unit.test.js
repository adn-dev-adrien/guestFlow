// specs/resources/outside-booking-client-record.md rule 17c — the history names the person, so it goes with the client whatever path deletes him.
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../database');

const historyCount = (id) => db.prepare('SELECT COUNT(*) AS n FROM client_history WHERE clientId = ?').get(id).n;

test('rule 17c — deleting a client deletes his history rows, and only his', () => {
  const gone = db.prepare("INSERT INTO clients (firstName, lastName, email) VALUES ('Effacé', 'Historique', 'efface@example.test')").run().lastInsertRowid;
  const kept = db.prepare("INSERT INTO clients (firstName, lastName, email) VALUES ('Gardé', 'Historique', 'garde@example.test')").run().lastInsertRowid;
  const add = db.prepare("INSERT INTO client_history (clientId, eventType, source, changesJson) VALUES (?, 'update', 'À la main', '[]')");
  add.run(gone); add.run(gone); add.run(kept);
  db.prepare('DELETE FROM clients WHERE id = ?').run(gone);
  assert.equal(historyCount(gone), 0);
  assert.equal(historyCount(kept), 1);
});
