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
const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.user = { id: 1, roles: ['admin'] }; next(); });
app.use('/api/reservations', require('../routes/reservations'));
let server;
let base;
test.before(async () => { server = await listenLocal(app); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => { server.closeAllConnections(); server.close(); });
const del = async (path) => {
  const res = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(10_000), method: 'DELETE' });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

test('rule 35 — DELETE refund on a superseded copy is 409 and the refund is kept', async () => {
  const before = db.prepare('SELECT COUNT(*) c FROM reservation_refunds').get().c;
  const res = await del('/api/reservations/1/refunds/1');
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'RESERVATION_SUPERSEDED');
  assert.equal(db.prepare('SELECT COUNT(*) c FROM reservation_refunds').get().c, before);
});

test('rule 35 — DELETE refund / penalty on a malformed stay id is 404 from stayId', async () => {
  assert.equal((await del('/api/reservations/abc/refunds/1')).status, 404);
  assert.equal((await del('/api/reservations/abc/platform-penalties/1')).status, 404);
});

test('rule 35 — DELETE refund on a cancelled stay is not refused by the guard', async () => {
  const res = await del('/api/reservations/2/refunds/999');
  assert.notEqual(res.body.code, 'RESERVATION_CANCELLED');
  assert.notEqual(res.body.code, 'RESERVATION_SUPERSEDED');
});
