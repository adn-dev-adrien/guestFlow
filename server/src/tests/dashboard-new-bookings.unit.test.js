const test = require('node:test');
const assert = require('node:assert/strict');

const registry = require('../plugins/sdk/registry');
const newBookings = require('../domains/reservations/utils/newBookings');
const reservationsModel = require('../domains/reservations/models/reservationsModel');
const { buildController } = require('../domains/dashboard/controllers/dashboardController');
const { createContext } = require('../plugins/sdk/createContext');
const { SDK_VERSION } = require('../plugins/sdk/version');
const { shimReadViews } = require('./readViewsFixture');

// specs/planning/dashboard-ical-new-reservations.md (amendment 2026-12-01) — rules 12, 14, 15: the contributors of the live plugins
// (`ctx.newBookings`, SDK 2.52.0), merged with the stays into one list, newest first, every row carrying its own path.

// A stored UTC timestamp `minutes` ago, so no calendar date is written in the file.
const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString().slice(0, 19).replace('T', ' ');

const session = (key, createdAt, over = {}) => ({
  kind: 'session', key, to: `/passages/${key.split(':')[1]}`, clientName: 'Claire Martin', propertyName: 'Bain nordique',
  date: 'd', startTime: '18:00', endTime: '20:00', people: 2, platformLabel: 'Site', createdAt, ...over,
});
const stay = (id, createdAt) => ({ kind: 'stay', key: `reservation:${id}`, to: `/reservations/${id}`, reservationId: id, createdAt });

function declare(id, list, { live = true } = {}) {
  registry.ensure(id).newBookings = list;
  return live;
}

test.beforeEach(() => { registry.reset(); registry.configure({ isActive: (id) => !id.startsWith('off-'), allows: () => true }); });
test.after(() => registry.reset());

test('SDK 2.52.0 — ctx.newBookings declares one function per plugin', () => {
  assert.ok(require('semver').gte(SDK_VERSION, '2.52.0'));
  const ctx = createContext('plug-a', { db: null });
  assert.throws(() => ctx.newBookings('nope'), /needs a function/);
  ctx.newBookings(() => []);
  assert.throws(() => ctx.newBookings(() => []), /already declared/);
  assert.equal(typeof registry.get('plug-a').newBookings, 'function');
});

test('rule 15 — only live plugins contribute', () => {
  declare('plug-a', () => [session('plug-a:1', ago(120))]);
  declare('off-plug', () => [session('off-plug:1', ago(60))]);
  assert.deepEqual(newBookings.list({ since: 'x' }).map((r) => r.key), ['plug-a:1']);
});

test('rule 15 — a throwing contributor is skipped and logged, the others still answer', () => {
  const logged = [];
  declare('plug-bad', () => { throw new Error('boom'); });
  declare('plug-a', () => [session('plug-a:1', ago(120))]);
  const rows = newBookings.list({ since: 'x' }, { error: (...args) => logged.push(args.join(' ')) });
  assert.deepEqual(rows.map((r) => r.key), ['plug-a:1']);
  assert.match(logged[0], /plug-bad.*boom/);
});

test('the contributor receives the window start', () => {
  let got;
  declare('plug-a', (window) => { got = window; return []; });
  const since = ago(720);
  newBookings.list({ since });
  assert.deepEqual(got, { since });
});

test('rule 12 — the controller mixes stays and sessions, newest first; a tie keeps stays first, newest id first', () => {
  const tie = ago(0);
  const listNewBookings = () => [session('hourly-resources:4', tie), session('hourly-resources:3', ago(180))];
  const controller = buildController({
    reservationsModel: { listNewReservations: () => [stay(10, tie), stay(9, tie), stay(8, ago(90))] },
    listNewBookings,
  });
  let body;
  controller.newReservations({}, { json: (b) => { body = b; } });
  assert.deepEqual(body.alerts.map((r) => r.key), ['reservation:10', 'reservation:9', 'hourly-resources:4', 'reservation:8', 'hourly-resources:3']);
});

test('rule 12 — the controller asks the contributors for the last 24 hours', () => {
  let got;
  const controller = buildController({ reservationsModel: { listNewReservations: () => [] }, listNewBookings: (w) => { got = w; return []; } });
  controller.newReservations({}, { json: () => {} });
  const age = Date.now() - new Date(`${got.since.replace(' ', 'T')}Z`).getTime();
  assert.ok(Math.abs(age - 24 * 3600 * 1000) < 60 * 1000, got.since);
});

test('rule 14 — a stay row carries kind, key and the path of its fiche', () => {
  const Database = require('better-sqlite3');
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`CREATE TABLE clients (id INTEGER PRIMARY KEY, firstName TEXT, lastName TEXT);
    CREATE TABLE properties (sortOrder INTEGER NOT NULL DEFAULT 0, id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE ical_sources (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE reservations (id INTEGER PRIMARY KEY, kind TEXT, propertyId INTEGER, clientId INTEGER, startDate TEXT, endDate TEXT, platform TEXT,
      sourceType TEXT, sourcePlatformKey TEXT, sourceIcalSourceId INTEGER, requestOrigin TEXT, convertedReservationId INTEGER, createdAt TEXT);`);
  db.prepare("INSERT INTO reservations (id, kind, sourceType, platform, createdAt) VALUES (5, 'reservation', 'manual', 'direct', datetime('now'))").run();
  const [row] = reservationsModel.create(db).listNewReservations();
  assert.equal(row.kind, 'stay');
  assert.equal(row.key, 'reservation:5');
  assert.equal(row.to, '/reservations/5');
});

test('rule 15 — with no plugin the card is exactly the stays', () => {
  const stays = [stay(1, ago(120))];
  const controller = buildController({ reservationsModel: { listNewReservations: () => stays } });
  let body;
  controller.newReservations({}, { json: (b) => { body = b; } });
  assert.deepEqual(body.alerts, stays);
});
