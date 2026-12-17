// specs/linen/bathrobe-stay-option.md rules 12-19 — the bathrobe, eighth linen type: the stay's units (rows minus the units its sessions manage), the sessions' own,
// the laundry's windows and the stock engine reading ONE figure.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const handoutsModule = require('../../../domains/reservations/utils/equipmentHandouts');
const { createBathrobeUnits } = require('../bathrobeUnits');
const laundryModel = require('../laundryModel');
const { simulateInventory, ALL_TYPES } = require('../linenInventory');
const { constantSchedule } = require('./laundry-schedule-fixtures');
const { shimReadViews } = require('../../../tests/readViewsFixture');

const ROBE = 70;

function makeDb() {
  const db = new Database(':memory:');
  shimReadViews(db);
  db.exec(`
    CREATE TABLE reservations (id INTEGER PRIMARY KEY, kind TEXT, propertyId INTEGER, startDate TEXT, endDate TEXT,
      singleBeds INTEGER DEFAULT 0, doubleBeds INTEGER DEFAULT 0, babyBeds INTEGER DEFAULT 0, adults INTEGER DEFAULT 0, teens INTEGER DEFAULT 0, children INTEGER DEFAULT 0, babies INTEGER DEFAULT 0);
    CREATE TABLE options (id INTEGER PRIMARY KEY, title TEXT, countsAsBedLinen INTEGER DEFAULT 0, countsAsBathroomLinen INTEGER DEFAULT 0, countsAsBathMat INTEGER DEFAULT 0,
      countsAsBathrobe INTEGER DEFAULT 0, displayToClient INTEGER DEFAULT 1,
      linenIncludesSingle INTEGER DEFAULT 1, linenIncludesDouble INTEGER DEFAULT 1, linenIncludesBaby INTEGER DEFAULT 1,
      towelLargePerPerson INTEGER DEFAULT 1, towelMediumPerPerson INTEGER DEFAULT 0, towelSmallPerPerson INTEGER DEFAULT 1);
    CREATE TABLE reservation_options (id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER, optionId INTEGER, quantity REAL DEFAULT 1, offered INTEGER DEFAULT 0, cardPersons REAL);
    CREATE TABLE property_option_defaults (propertyId INTEGER, optionId INTEGER, offered INTEGER DEFAULT 0);
  `);
  db.prepare("INSERT INTO options (id, title, countsAsBathrobe) VALUES (?, 'Peignoir', 1)").run(ROBE);
  return db;
}
const addStay = (db, id, endDate, { adults = 2, teens = 1, rows = null, offered = 0, startDate = '2026-06-01' } = {}) => { // date-literal-ok: nothing compares it with today
  db.prepare("INSERT INTO reservations (id, kind, propertyId, startDate, endDate, adults, teens) VALUES (?, 'reservation', 10, ?, ?, ?, ?)").run(id, startDate, endDate, adults, teens);
  if (rows !== null) db.prepare('INSERT INTO reservation_options (reservationId, optionId, quantity, offered) VALUES (?, ?, ?, ?)').run(id, ROBE, rows, offered);
};

function withHandouts(rows, run) {
  const original = handoutsModule.list;
  handoutsModule.list = () => rows;
  try { return run(); } finally { handoutsModule.list = original; }
}

test('rule 13: a stay\'s bathrobes are its rows (offered ones included) minus the units its sessions manage', () => {
  const db = makeDb();
  addStay(db, 1, '2026-06-04', { rows: 4 }); // date-literal-ok: nothing compares it with today
  addStay(db, 2, '2026-06-04', { rows: 2, offered: 1 }); // date-literal-ok: nothing compares it with today
  addStay(db, 3, '2026-06-04', { rows: 3 }); // date-literal-ok: nothing compares it with today
  const units = withHandouts([{ date: '2026-06-02', units: 3, optionId: ROBE, reservationId: 3 }, { date: '2026-06-03', units: 1, optionId: ROBE, reservationId: 1 }], () => createBathrobeUnits(db).stayUnits()); // date-literal-ok: nothing compares it with today
  assert.deepEqual([...units].map(([id, v]) => [id, v.units]), [[1, 3], [2, 2]], 'a stay whose row only holds its sessions\' units has no stay bathrobe');
});

test('rule 13: an internal property default counts adults + teens, a visible one never conjures bathrobes', () => {
  const db = makeDb();
  addStay(db, 1, '2026-06-04'); // date-literal-ok: nothing compares it with today
  db.prepare('INSERT INTO property_option_defaults (propertyId, optionId) VALUES (10, ?)').run(ROBE);
  assert.equal(createBathrobeUnits(db).stayUnits().size, 0);
  db.prepare('UPDATE options SET displayToClient = 0 WHERE id = ?').run(ROBE);
  assert.equal(withHandouts([], () => createBathrobeUnits(db).stayUnits()).get(1).units, 3);
});

test('rules 17-19: a session is dirty at the end of its day and reaches the window of the next morning; each bathrobe is counted once', () => {
  const db = makeDb();
  addStay(db, 1, '2026-06-04', { rows: 5 }); // date-literal-ok: nothing compares it with today
  const sessions = [{ date: '2026-06-02', units: 3, optionId: ROBE, reservationId: 1 }, { date: '2026-06-08', units: 2, optionId: ROBE, reservationId: null }]; // date-literal-ok: nothing compares it with today
  const model = laundryModel.buildModel(db);
  withHandouts(sessions, () => {
    assert.deepEqual(model.dropOffBathrobeForWindow('2026-06-02', '2026-06-04'), { bathrobes: 3 + 2 }, 'the stay: 5 − 3 managed = 2, the session of the 2nd reaches the 3rd'); // date-literal-ok: nothing compares it with today
    assert.deepEqual(model.dropOffBathrobeForWindow('2026-06-04', '2026-06-09'), { bathrobes: 2 }, 'an outside session on the 8th joins the 9th'); // date-literal-ok: nothing compares it with today
    assert.deepEqual(model.dropOffBathrobeForWindow('2026-06-09', '2026-06-16'), { bathrobes: 0 }); // date-literal-ok: nothing compares it with today
  });
});

test('rule 19: the plugin that declares sessions absent or off — nothing is handed out', () => {
  const db = makeDb();
  addStay(db, 1, '2026-06-04', { rows: 2 }); // date-literal-ok: nothing compares it with today
  assert.deepEqual(laundryModel.buildModel(db).dropOffBathrobeForWindow('2026-06-02', '2026-06-09'), { bathrobes: 2 }); // date-literal-ok: nothing compares it with today
});

test('rule 13: the stock engine and the laundry\'s windows give the same figure', () => {
  const db = makeDb();
  addStay(db, 1, '2026-06-04', { rows: 5 }); // date-literal-ok: nothing compares it with today
  addStay(db, 2, '2026-06-11', { rows: 1, startDate: '2026-06-08' }); // date-literal-ok: nothing compares it with today
  const sessions = [{ date: '2026-06-02', units: 3, optionId: ROBE, reservationId: 1 }, { date: '2026-06-08', units: 2, optionId: ROBE, reservationId: null }]; // date-literal-ok: nothing compares it with today
  withHandouts(sessions, () => {
    const units = createBathrobeUnits(db);
    const reservations = db.prepare('SELECT * FROM reservations').all();
    const schedule = constantSchedule(2, 1); // Tuesday
    const result = simulateInventory({
      stock: { bathrobe: 20 }, reservations, options: [], reservationOptions: [], propertyDefaults: [], schedule, from: '2026-06-01', to: '2026-06-23', // date-literal-ok: nothing compares it with today
      bathrobeByReservation: units.stayUnits(), sessionHandouts: units.handouts().map(({ date, units: u }) => ({ date, units: u })),
    });
    const model = laundryModel.buildModel(db);
    let previous = null;
    for (const day of result.days.filter((d) => d.isTripDay)) {
      if (previous) assert.equal(day.dropped.bathrobe, model.dropOffBathrobeForWindow(previous, day.date).bathrobes, `trip of ${day.date}`);
      previous = day.date;
    }
    assert.ok(result.days.filter((d) => d.isTripDay).reduce((n, d) => n + d.dropped.bathrobe, 0) > 0);
    assert.ok(ALL_TYPES.includes('bathrobe'));
  });
});

test('rule 14: an untracked bathrobe (stock 0) never reports a shortage', () => {
  const db = makeDb();
  addStay(db, 1, '2026-06-04', { rows: 5 }); // date-literal-ok: nothing compares it with today
  const result = withHandouts([], () => simulateInventory({
    stock: { bathrobe: 0 }, reservations: db.prepare('SELECT * FROM reservations').all(), options: [], reservationOptions: [], propertyDefaults: [],
    schedule: constantSchedule(2, 1), from: '2026-06-01', to: '2026-06-10', bathrobeByReservation: createBathrobeUnits(db).stayUnits(), // date-literal-ok: nothing compares it with today
  }));
  assert.equal(result.shortagesByType.bathrobe.firstDate, null);
});

test('rule 14: a short stock reports the bathrobes missing', () => {
  const db = makeDb();
  addStay(db, 1, '2026-06-04', { rows: 5 }); // date-literal-ok: nothing compares it with today
  const result = withHandouts([], () => simulateInventory({
    stock: { bathrobe: 3 }, reservations: db.prepare('SELECT * FROM reservations').all(), options: [], reservationOptions: [], propertyDefaults: [],
    schedule: constantSchedule(2, 1), from: '2026-06-01', to: '2026-06-10', bathrobeByReservation: createBathrobeUnits(db).stayUnits(), // date-literal-ok: nothing compares it with today
  }));
  assert.equal(result.shortagesByType.bathrobe.maxMissing, 2);
});
