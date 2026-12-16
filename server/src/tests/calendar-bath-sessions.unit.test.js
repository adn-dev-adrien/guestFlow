// specs/planning/calendar-bath-sessions.md rules 1, 2, 5, 6, 10 — the hourly-resource sessions of the
// all-logements calendar, shaped by the server: outside bookings + stay sessions, no held slot, no cancelled stay.

process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';

const test = require('node:test');
const { mock } = require('node:test');

// The clock is pinned for the whole file (the model also gets `now` injected): the 2030 dates never meet the real today.
mock.timers.enable({ apis: ['Date'], now: new Date('2030-03-04T12:00:00') });
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');

const { create: createModel } = optionalPlugin(() => require('../plugins/hourly-resources/calendarItemsModel'));
const { createController } = optionalPlugin(() => require('../plugins/hourly-resources/controller'));
const { shimReadViews } = require('./readViewsFixture');

const skip = { skip: skipWithout(['hourly-resources']) };

function seed() {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`
    CREATE TABLE clients (id INTEGER PRIMARY KEY, firstName TEXT, lastName TEXT);
    CREATE TABLE properties (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE resources (id INTEGER PRIMARY KEY, name TEXT, showsPlanningCard INTEGER DEFAULT 0);
    CREATE TABLE reservations (id INTEGER PRIMARY KEY, kind TEXT, clientId INTEGER, propertyId INTEGER, startDate TEXT, endDate TEXT);
    CREATE TABLE reservation_resources (id INTEGER PRIMARY KEY, reservationId INTEGER, resourceId INTEGER, sessions TEXT);
    CREATE TABLE resource_bookings (id INTEGER PRIMARY KEY, resourceId INTEGER, reservationId INTEGER, clientId INTEGER,
      clientName TEXT, propertyId INTEGER, date TEXT, startTime TEXT, endTime TEXT);
    INSERT INTO clients VALUES (1, 'Jean', 'Dupont'), (2, NULL, NULL), (3, 'Madame', 'Ext');
    INSERT INTO properties VALUES (1, 'Estiva'), (2, 'Granja');
    INSERT INTO resources VALUES (1, 'Bain nordique', 1), (2, 'Sauna', 0);
    INSERT INTO reservations VALUES (10, 'reservation', 1, 1, '2030-03-01', '2030-03-08'), (11, 'quote', 1, 2, '2030-03-01', '2030-03-08'),
      (12, 'reservation', NULL, 2, '2030-03-01', '2030-03-08');
  `);
  return db;
}
const at = (iso) => () => new Date(iso);

test('rules 1, 2, 5 — outside bookings and stay sessions are shaped, sorted, with their path', skip, () => {
  const db = seed();
  db.exec(`
    INSERT INTO resource_bookings (id, resourceId, clientId, clientName, date, startTime, endTime) VALUES
      (1, 1, 1, NULL, '2030-03-05', '18:00', '19:00'),
      (2, 1, 3, NULL, '2030-03-05', '15:00', '17:00'),
      (3, 1, NULL, NULL, '2030-03-06', '10:00', '11:00'),
      (4, 1, 1, NULL, '2030-04-01', '10:00', '11:00');
    INSERT INTO reservation_resources (reservationId, resourceId, sessions) VALUES
      (10, 1, '[{"date":"2030-03-05","start":"20:00","end":"21:00"}]'),
      (11, 1, '[{"date":"2030-03-05","start":"09:00","end":"10:00"}]'),
      (12, 1, '[{"date":"2030-03-04","start":"09:00","end":"10:00"}]'),
      (10, 2, '[{"date":"2030-03-05","start":"07:00","end":"08:00"}]');
  `);
  const items = createModel(db, { now: at('2030-01-01T12:00:00') }).list({ from: '2030-03-01', to: '2030-03-31' });
  assert.deepEqual(items.map((i) => i.key), [
    'session-12-2030-03-04-09:00-1', 'booking-2', 'booking-1', 'session-10-2030-03-05-20:00-1', 'booking-3',
  ]);
  const [stayNoClient, extName, outside, stay, anon] = items;
  assert.deepEqual(outside, {
    key: 'booking-1', date: '2030-03-05', startTime: '18:00', endTime: '19:00', title: 'Bain nordique',
    label: 'Jean Dupont', sublabel: 'Hors séjour', past: false, path: '/passages/1',
  });
  assert.equal(extName.label, 'Madame Ext');
  assert.equal(anon.label, 'Client externe');
  assert.equal(stay.label, 'Jean Dupont');
  assert.equal(stay.sublabel, 'Estiva');
  assert.equal(stay.path, '/reservations/10');
  assert.equal(stayNoClient.label, 'Client');
  assert.equal(stayNoClient.sublabel, 'Granja');
});

test('rule 1 — a cancelled stay (kind quote) and a resource with no planning card show nothing', skip, () => {
  const db = seed();
  db.exec(`
    INSERT INTO resource_bookings (id, resourceId, reservationId, clientId, date, startTime, endTime) VALUES (1, 1, 11, 1, '2030-03-05', '10:00', '11:00');
    INSERT INTO reservation_resources (reservationId, resourceId, sessions) VALUES
      (11, 1, '[{"date":"2030-03-05","start":"09:00","end":"10:00"}]'),
      (10, 2, '[{"date":"2030-03-05","start":"07:00","end":"08:00"}]');
  `);
  assert.deepEqual(createModel(db).list({ from: '2030-03-01', to: '2030-03-31' }), []);
});

test('rule 1 — a stay session stored both as a booking row and in the sessions JSON counts once', skip, () => {
  const db = seed();
  db.exec(`
    INSERT INTO resource_bookings (id, resourceId, reservationId, date, startTime, endTime) VALUES (1, 1, 10, '2030-03-05', '20:00', '21:00');
    INSERT INTO reservation_resources (reservationId, resourceId, sessions) VALUES (10, 1, '[{"date":"2030-03-05","start":"20:00","end":"21:00"}]');
  `);
  const items = createModel(db).list({ from: '2030-03-01', to: '2030-03-31' });
  assert.equal(items.length, 1);
  assert.equal(items[0].path, '/reservations/10');
  assert.equal(items[0].label, 'Jean Dupont');
});

test('rule 6 — past: an earlier day, or today once the end time has passed', skip, () => {
  const db = seed();
  db.exec(`
    INSERT INTO resource_bookings (id, resourceId, clientId, date, startTime, endTime) VALUES
      (1, 1, 1, '2030-03-04', '23:00', '23:30'),
      (2, 1, 1, '2030-03-05', '14:00', '15:00'),
      (3, 1, 1, '2030-03-05', '15:00', '17:00'),
      (4, 1, 1, '2030-03-06', '08:00', '09:00');
  `);
  const items = createModel(db, { now: at('2030-03-05T15:00:00') }).list({ from: '2030-03-01', to: '2030-03-31' });
  assert.deepEqual(items.map((i) => [i.key, i.past]), [
    ['booking-1', true], ['booking-2', true], ['booking-3', false], ['booking-4', false],
  ]);
});

function res() {
  return { statusCode: 200, body: undefined, status(c) { this.statusCode = c; return this; }, json(p) { this.body = p; return this; } };
}
const controllerOver = (items) => createController({ bookings: () => ({}), calendarItems: () => ({ list: () => items }) });
const item = (path) => ({ key: 'k', date: '2030-03-05', startTime: '15:00', endTime: '16:00', title: 'Bain nordique', label: 'A', sublabel: 'Hors séjour', past: false, path });

test('rules 5, 10 — reception gets no path on an outside booking, the stay path stays', skip, () => {
  const c = controllerOver([item('/passages/3'), item('/reservations/9')]);
  const rec = res();
  c.calendarItems({ query: { from: '2030-03-01', to: '2030-03-31' }, user: { roles: ['reception'] } }, rec);
  assert.deepEqual(rec.body.items.map((i) => i.path), [null, '/reservations/9']);
  const admin = res();
  c.calendarItems({ query: { from: '2030-03-01', to: '2030-03-31' }, user: { roles: ['admin'] } }, admin);
  assert.deepEqual(admin.body.items.map((i) => i.path), ['/passages/3', '/reservations/9']);
});

test('rule 2 — a missing, inverted or too wide range is refused before the DB is read', skip, () => {
  let read = false;
  const c = createController({ bookings: () => ({}), calendarItems: () => { read = true; return { list: () => [] }; } });
  for (const query of [{}, { from: '2030-03-31', to: '2030-03-01' }, { from: '0001-01-01', to: '9999-12-31' }]) {
    const r = res();
    c.calendarItems({ query, user: { roles: ['admin'] } }, r);
    assert.equal(r.statusCode, 400);
  }
  assert.equal(read, false);
});
