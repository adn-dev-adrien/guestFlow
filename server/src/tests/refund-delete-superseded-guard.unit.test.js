// specs/planning/calendar-property-parity.md rule 35 (loop r4 R4-7) — DELETE of a refund (and of a platform penalty) is guarded like its POST:
// a duplicate set aside answers 409 RESERVATION_SUPERSEDED and keeps the refund; a cancelled stay still deletes (rule 25).
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const { listenLocal } = require('./listenLocal');
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const db = require('../database');

db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Granja')").run();
db.prepare("INSERT INTO clients (id, firstName, lastName, email) VALUES (1, 'Camille', 'Martin', 'camille@example.com')").run();
for (const [id, kind] of [[1, 'superseded'], [2, 'cancelled']]) {
  db.prepare(`INSERT INTO reservations (id, kind, clientId, propertyId, startDate, endDate, platform, adults, finalPrice, totalPrice, reservationNumber)
    VALUES (?, ?, 1, 1, '2099-04-13', '2099-04-17', 'direct', 2, 300, 300, ?)`).run(id, kind, `2099${id}`);
}
db.prepare("INSERT INTO reservation_refunds (id, reservationId, totalTtc, refundDate, method) VALUES (1, 1, 10, '2099-01-01', 'transfer')").run();
db.prepare("INSERT INTO reservation_refunds (id, reservationId, totalTtc, refundDate, method) VALUES (2, 2, 10, '2099-01-01', 'transfer')").run();
const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.user = { id: 1, roles: ['admin'] }; next(); });
app.use('/api/reservations', require('../domains/reservations/routes/reservations'));
let server;
let base;
test.before(async () => { server = await listenLocal(app); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => { server.closeAllConnections(); server.close(); });
const del = async (path) => {
  const res = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(10_000), method: 'DELETE' });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

test('rule 35 — DELETE refund on a superseded copy is 409 and the refund is kept', async () => {
  const res = await del('/api/reservations/1/refunds/1');
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'RESERVATION_SUPERSEDED');
  assert.ok(db.prepare('SELECT id FROM reservation_refunds WHERE id = 1').get());
});

// Regression lock: master already answered 404 for a malformed id; the body now comes from stayId (no code).
test('rule 35 — DELETE refund / penalty on a malformed stay id is 404 from stayId', async () => {
  for (const path of ['/api/reservations/abc/refunds/1', '/api/reservations/abc/platform-penalties/1']) {
    const res = await del(path);
    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'Réservation non trouvée');
    assert.equal(res.body.code, undefined);
  }
});

test('rule 35 — DELETE refund on a cancelled stay still deletes it (rule 25)', async () => {
  const res = await del('/api/reservations/2/refunds/2');
  assert.equal(res.status, 200);
  assert.equal(db.prepare('SELECT id FROM reservation_refunds WHERE id = 2').get(), undefined);
});
