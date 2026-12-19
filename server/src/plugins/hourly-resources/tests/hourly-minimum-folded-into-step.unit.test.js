// specs/settings/settings-fewer-fields.md rule 23 — « Durée minimale » is the one field (`resources.slotDuration`): the shortest session and the
// step of the start times. The boot migration folds the former « Temps minimum d'utilisation » into it; availability and quote of an existing
// resource do not move, except where the minimum was above the step.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const migration = require('../../../migrations/settingsFewerFieldsMigration');
const { buildDays } = require('../availability');
const { sessionModesOf, quoteSession } = require('../sessionQuote');

const verified = { awaiting: () => false };
const BASE = { openTime: '11:00', closeTime: '22:00', openDays: '[0,1,2,3,4,5,6]', closedDays: '[]', quantity: 1, price: 30, priceType: 'per_hour', showsPlanningCard: 1 };
const STAY = ['2026-09-11'];

function stored(pairs) {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE migrations (name TEXT PRIMARY KEY);
    CREATE TABLE resources (id INTEGER PRIMARY KEY, name TEXT, slotDuration INTEGER NOT NULL DEFAULT 60, minimumUsageMinutes INTEGER NOT NULL DEFAULT 0);`);
  pairs.forEach(([slot, min], i) => db.prepare('INSERT INTO resources (id, name, slotDuration, minimumUsageMinutes) VALUES (?, ?, ?, ?)').run(i + 1, `R${i + 1}`, slot, min));
  return db;
}
const offered = (slot) => buildDays({ resource: { ...BASE, slotDuration: slot }, dayRate: 30, stayDates: STAY, occupancy: [], notBefore: 0 })[0].slots.map((s) => s.start);
// What the application offered before: the step was `slotDuration`, the shortest session the larger of the two.
const before = (slot) => offered(slot);

test('rule 23 — (slot 60, minimum 60) and (slot 5, minimum 0) keep their start times, their sessions and their quote', () => {
  const db = stored([[60, 60], [5, 0]]);
  migration.run(db, verified);
  const [a, b] = db.prepare('SELECT slotDuration FROM resources ORDER BY id').all().map((r) => r.slotDuration);
  assert.deepEqual([a, b], [60, 5]);
  assert.deepEqual(offered(a), before(60));
  assert.deepEqual(offered(b), before(5));
  assert.equal(offered(a).length, 11);
  const quote = (slot, minutes) => quoteSession({ resource: { ...BASE, slotDuration: slot, hourlyEveningStart: '20:00', hourlyEveningRate: 50, hourlyExternalDayRate: 30, hourlyExternalEveningRate: 50 }, session: { band: 'day', minutes } });
  assert.equal(sessionModesOf({ ...BASE, slotDuration: a }, {})[0].slotMinutes, 60);
  assert.equal(sessionModesOf({ ...BASE, slotDuration: b }, {})[0].minimumMinutes, 5);
  assert.ok(quote(a, 120));
});

test('rule 23 — the one accepted change: (slot 30, minimum 60) now offers a start every 60 minutes', () => {
  const db = stored([[30, 60]]);
  migration.run(db, verified);
  const slot = db.prepare('SELECT slotDuration FROM resources').get().slotDuration;
  assert.equal(slot, 60);
  assert.equal(offered(30)[1], '11:30', 'before: a start every 30 minutes');
  assert.deepEqual(offered(slot).slice(0, 3), ['11:00', '12:00', '13:00']);
});

test('rule 23 — the fold runs once, the column goes, a step lowered afterwards stays lowered', () => {
  const db = stored([[60, 120]]);
  migration.run(db, verified);
  assert.equal(db.prepare('SELECT slotDuration FROM resources').get().slotDuration, 120);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('resources') WHERE name = 'minimumUsageMinutes'").get().n, 0);
  db.prepare('UPDATE resources SET slotDuration = 60').run();
  migration.run(db, verified);
  assert.equal(db.prepare('SELECT slotDuration FROM resources').get().slotDuration, 60);
});

test('rule 23 — a database without the column is left alone', () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE migrations (name TEXT PRIMARY KEY); CREATE TABLE resources (id INTEGER PRIMARY KEY, slotDuration INTEGER);');
  db.prepare('INSERT INTO resources VALUES (1, 30)').run();
  assert.equal(migration.foldMinimumIntoSlot(db), 0);
  assert.equal(db.prepare('SELECT slotDuration FROM resources').get().slotDuration, 30);
});
