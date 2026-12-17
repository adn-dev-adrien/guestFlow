// specs/linen/bathrobe-stay-option.md §10 (LOW d, memoisation e) — an internal default still counts adults + teens when the only row of the article holds the sessions' units;
// the sessions' handouts are read once per request by the ledger.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const handoutsModule = require('../../../domains/reservations/utils/equipmentHandouts');
const { createBathrobeUnits } = require('../bathrobeUnits');
const { shimReadViews } = require('../../../tests/readViewsFixture');

const ROBE = 70;

function makeDb() {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`
    CREATE TABLE reservations (id INTEGER PRIMARY KEY, kind TEXT, propertyId INTEGER, startDate TEXT, endDate TEXT, adults INTEGER DEFAULT 0, teens INTEGER DEFAULT 0);
    CREATE TABLE options (id INTEGER PRIMARY KEY, title TEXT, countsAsBathrobe INTEGER DEFAULT 0, displayToClient INTEGER DEFAULT 1);
    CREATE TABLE reservation_options (id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER, optionId INTEGER, quantity REAL DEFAULT 1, offered INTEGER DEFAULT 0);
    CREATE TABLE property_option_defaults (propertyId INTEGER, optionId INTEGER, offered INTEGER DEFAULT 0);
  `);
  db.prepare("INSERT INTO options (id, title, countsAsBathrobe, displayToClient) VALUES (?, 'Peignoir', 1, 0)").run(ROBE);
  db.prepare('INSERT INTO property_option_defaults (propertyId, optionId) VALUES (10, ?)').run(ROBE);
  return db;
}
const addStay = (db, id, rows) => {
  db.prepare("INSERT INTO reservations (id, kind, propertyId, startDate, endDate, adults, teens) VALUES (?, 'reservation', 10, '2026-06-01', '2026-06-04', 2, 1)").run(id); // date-literal-ok: nothing compares it with today
  if (rows !== null) db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity) VALUES (?, ?, ?)').run(id, ROBE, rows);
};

function withHandouts(rows, run) {
  const original = handoutsModule.list;
  handoutsModule.list = () => rows;
  try { return run(); } finally { handoutsModule.list = original; }
}

test('an internal default counts adults + teens when the only row holds the sessions\' units', () => {
  const db = makeDb();
  addStay(db, 1, 2);
  const units = withHandouts([{ date: '2026-06-02', units: 2, optionId: ROBE, reservationId: 1 }], () => createBathrobeUnits(db).stayUnits()); // date-literal-ok: nothing compares it with today
  assert.equal(units.get(1).units, 3);
});

test('a row that holds stay bathrobes still wins over the default', () => {
  const db = makeDb();
  addStay(db, 1, 5);
  const units = withHandouts([{ date: '2026-06-02', units: 2, optionId: ROBE, reservationId: 1 }], () => createBathrobeUnits(db).stayUnits()); // date-literal-ok: nothing compares it with today
  assert.equal(units.get(1).units, 3, 'the row 5 − 2 managed = 3, not the default');
  addStay(db, 2, 7);
  assert.equal(withHandouts([], () => createBathrobeUnits(db).stayUnits()).get(2).units, 7);
});

test('the sessions\' handouts are read once per createBathrobeUnits scope', () => {
  const db = makeDb();
  addStay(db, 1, 2);
  let reads = 0;
  const original = handoutsModule.list;
  handoutsModule.list = () => { reads += 1; return []; };
  try {
    const units = createBathrobeUnits(db);
    const scope = units.scope();
    assert.deepEqual(units.dropOffForWindow('2026-06-01', '2026-06-08', scope), { bathrobes: 2 }); // date-literal-ok: nothing compares it with today
    units.dropOffForWindow('2026-06-08', '2026-06-15', scope); // date-literal-ok: nothing compares it with today
    units.dropOffForWindow('2026-06-15', '2026-06-22', scope); // date-literal-ok: nothing compares it with today
    assert.equal(reads, 1);
    units.dropOffForWindow('2026-06-01', '2026-06-08'); // date-literal-ok: nothing compares it with today
    assert.equal(reads, 2, 'without a scope each call reads afresh');
  } finally { handoutsModule.list = original; }
});
