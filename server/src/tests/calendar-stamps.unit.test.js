// specs/planning/calendar-property-parity.md rule 37 — a range's stamp changes with what the range serves, and
// GET /api/calendar/stamps answers one per range so an open calendar learns which months to fetch again.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const { listenLocal } = require('./listenLocal');
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const db = require('../database');
const calendarModel = require('../domains/calendar/models/calendarModel');
const { todayIso } = require('../shared/localDate');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');

const TODAY = todayIso();
const day = (offset) => addDaysToIsoDate(TODAY, offset);
const FROM = day(-10);
const TO = day(30);
const RANGE = `${FROM}:${TO}`;

db.prepare("INSERT INTO properties (id, name) VALUES (1, 'Granja')").run();
db.prepare("INSERT INTO properties (id, name) VALUES (2, 'Estiva')").run();
db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'Camille', 'Martin')").run();
const insertStay = (id, startDate, endDate, propertyId = 1) => db.prepare(`
  INSERT INTO reservations (id, kind, clientId, propertyId, startDate, endDate, platform, adults, finalPrice, totalPrice)
  VALUES (?, 'reservation', 1, ?, ?, ?, 'Airbnb', 2, 300, 300)
`).run(id, propertyId, startDate, endDate);
insertStay(1, day(5), day(8));
insertStay(2, day(10), day(12), 2);

const stamp = (args = {}) => calendarModel.listRange({ from: FROM, to: TO, ...args }).stamp;

test('rule 37 — the same data gives the same stamp, a 16-character hex string', () => {
  assert.match(stamp(), /^[0-9a-f]{16}$/);
  assert.equal(stamp(), stamp());
});

test('rule 37 — the stamp changes with a departure SAS, a date edit, a new stay and a closure', () => {
  const seen = [stamp()];
  const changed = (what) => {
    const next = stamp();
    assert.ok(!seen.includes(next), `${what} changes the stamp`);
    seen.push(next);
  };
  db.prepare("UPDATE reservations SET departureSasDoneAt = ? WHERE id = 1").run(`${TODAY} 07:00:00`);
  changed('a departure SAS');
  db.prepare('UPDATE reservations SET endDate = ? WHERE id = 1').run(day(9));
  changed('a date edit');
  insertStay(3, day(14), day(16));
  changed('a new stay');
  db.prepare("INSERT INTO establishment_closures (id, propertyId, label, startDate, endDate) VALUES (1, NULL, 'Hiver', ?, ?)").run(day(20), day(22));
  changed('a closure');
});

test('rule 37 — a change on another logement leaves a logement\'s stamp alone', () => {
  const before = stamp({ propertyId: 2 });
  insertStay(4, day(1), day(2), 1);
  assert.equal(stamp({ propertyId: 2 }), before);
});

const app = express();
app.use((req, _res, next) => { req.user = { id: 1, roles: ['admin'] }; next(); });
app.use('/api/calendar', require('../domains/calendar/routes/calendar'));
let server;
let base;
test.before(async () => {
  server = await listenLocal(app);
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.closeAllConnections(); server.close(); });

const get = async (query) => {
  const res = await fetch(`${base}/api/calendar/stamps?${query}`, { signal: AbortSignal.timeout(10_000) });
  return { status: res.status, body: await res.json() };
};

test('rule 37 — the endpoint answers one stamp per range, equal to the one /api/calendar serves', async () => {
  const other = `${day(11)}:${day(40)}`;
  const { status, body } = await get(`ranges=${RANGE},${other}`);
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(body.stamps), [RANGE, other]);
  assert.equal(body.stamps[RANGE], stamp());
  const res = await fetch(`${base}/api/calendar?from=${FROM}&to=${TO}`);
  assert.equal((await res.json()).stamp, body.stamps[RANGE]);
});

test('rule 37 — the endpoint restricts to a logement when asked', async () => {
  const { body } = await get(`ranges=${RANGE}&propertyId=2`);
  assert.equal(body.stamps[RANGE], stamp({ propertyId: 2 }));
});

test('rule 37 — the endpoint refuses what /api/calendar refuses, in French', async () => {
  const cases = [
    [`ranges=${FROM}`, 'Les dates doivent être au format AAAA-MM-JJ.'],
    ['ranges=2026-13-01:2026-13-02', 'Les dates doivent être au format AAAA-MM-JJ.'],
    [`ranges=${TO}:${FROM}`, 'La date de début doit précéder la date de fin.'],
    [`ranges=${FROM}:${day(401)}`, 'La période ne peut pas dépasser 400 jours.'],
    [`ranges=${RANGE}&propertyId=999`, 'Logement inconnu.'],
  ];
  for (const [query, error] of cases) {
    const { status, body } = await get(query);
    assert.equal(status, 400, query);
    assert.equal(body.error, error, query);
  }
});

test('rule 37 — more than 36 ranges is refused, 36 is served', async () => {
  const ranges = (count) => Array.from({ length: count }, (_, i) => `${day(i)}:${day(i + 1)}`).join(',');
  const refused = await get(`ranges=${ranges(37)}`);
  assert.equal(refused.status, 400);
  assert.equal(refused.body.error, 'Trop de périodes demandées.');
  const served = await get(`ranges=${ranges(36)}`);
  assert.equal(served.status, 200);
  assert.equal(Object.keys(served.body.stamps).length, 36);
});

test('rule 37 — the reception role may read the stamps, like the calendar they hash', () => {
  const { isReceptionAllowed } = require('../middleware/enforceRoleAccess').__test;
  assert.equal(isReceptionAllowed('GET', '/calendar'), true);
  assert.equal(isReceptionAllowed('GET', '/calendar/stamps'), true);
  assert.equal(isReceptionAllowed('POST', '/calendar/stamps'), false);
});
