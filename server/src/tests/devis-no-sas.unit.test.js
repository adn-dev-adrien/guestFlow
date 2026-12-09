// specs/devis/devis-accept-to-reservation.md rule 11 — the SAS (arrival, departure, preview or commit) refuses a devis
// with 404 RESERVATION_NOT_FOUND (getByIdWithDetails only loads reservation / cancelled / superseded) and writes nothing: its sessions
// step can never place bath sessions on a quote. A lock on that loader, not a new guard.
process.env.DB_PATH = ':memory:';
const { listenLocal } = require('./listenLocal');
const test = require('node:test');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');
const assert = require('node:assert/strict');
const express = require('express');

const db = require('../database');
const sasController = optionalPlugin(() => require('../plugins/sas/controller'));
// Read at request time, so a tree without the sas plugin only fails the tests that call it (they skip).
const sasHandler = (name) => (req, res) => sasController[name](req, res);

db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Granja')").run();
db.prepare("INSERT INTO clients (id, firstName, lastName, email) VALUES (1, 'Camille', 'Martin', 'camille@example.com')").run();
db.prepare(`INSERT INTO reservations (id, kind, clientId, propertyId, startDate, endDate, platform, adults, finalPrice, totalPrice, reservationNumber)
  VALUES (1, 'devis', 1, 1, '2099-04-13', '2099-04-17', 'direct', 2, 300, 300, 'D1')`).run();

const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.user = { id: 1, roles: ['admin'] }; next(); });
for (const [suffix, handler] of [['arrival', 'commitArrival'], ['arrival/preview', 'previewArrival'], ['departure', 'commitDeparture'], ['departure/preview', 'previewDeparture']]) {
  app.post(`/api/reservations/:id/sas/${suffix}`, sasHandler(handler));
}
let server;
let base;
test.before(async () => { server = await listenLocal(app); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => { server.closeAllConnections(); server.close(); });

test('rule 11 — the four SAS endpoints refuse a devis and write nothing', { skip: skipWithout(['sas']) }, async () => {
  const before = JSON.stringify(db.prepare('SELECT * FROM reservations').all());
  for (const suffix of ['arrival', 'arrival/preview', 'departure', 'departure/preview']) {
    const res = await fetch(`${base}/api/reservations/1/sas/${suffix}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(10_000) });
    assert.equal(res.status, 404, suffix);
    assert.equal((await res.json()).error, 'RESERVATION_NOT_FOUND', suffix);
  }
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM reservations').all()), before);
});
