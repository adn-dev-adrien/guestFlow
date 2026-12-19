// specs/settings/settings-fewer-fields.md rule 22 — cleaning and linen per property: the boot migration carries a stored answer that the
// options do not say onto an option of the property, so the e-mails say the same after as before; what it cannot carry stays in its column.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const migration = require('../migrations/settingsFewerFieldsMigration');
const { classifyOptions } = require('../domains/emails/utils/stayContentContext');

const verified = { awaiting: () => false };
const FLAGS = [['cleaningIncluded', 'cleaning'], ['towelsProvided', 'towels'], ['bedLinenProvided', 'bedLinen']];

function db() {
  const d = new Database(':memory:');
  d.exec(`
    CREATE TABLE migrations (name TEXT PRIMARY KEY);
    CREATE TABLE options (id INTEGER PRIMARY KEY, title TEXT, seedKey TEXT, category TEXT, autoOptionType TEXT, displayToClient INTEGER DEFAULT 1, archivedAt TEXT);
    CREATE TABLE properties (id INTEGER PRIMARY KEY, name TEXT, pendingFacts TEXT NOT NULL DEFAULT '', cleaningIncluded INTEGER, towelsProvided INTEGER, bedLinenProvided INTEGER);
    CREATE TABLE property_options (propertyId INTEGER, optionId INTEGER, PRIMARY KEY (propertyId, optionId));
    CREATE TABLE property_option_defaults (propertyId INTEGER, optionId INTEGER, offered INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (propertyId, optionId));
    INSERT INTO options (id, title, autoOptionType) VALUES (1, 'Ménage de fin de séjour', 'cleaning'), (2, 'Linge de toilette', 'bathroom_linen'), (3, 'Linge de lit', 'bed_linen');
  `);
  return d;
}
const property = (d, id, flags, { applicable = [1, 2, 3], offered = [], pendingFacts = '' } = {}) => {
  d.prepare('INSERT INTO properties (id, name, cleaningIncluded, towelsProvided, bedLinenProvided, pendingFacts) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, `Logement ${id}`, ...flags, pendingFacts);
  applicable.forEach((o) => d.prepare('INSERT INTO property_options VALUES (?, ?)').run(id, o));
  offered.forEach((o) => d.prepare('INSERT INTO property_option_defaults VALUES (?, ?, 1)').run(id, o));
};
// What the e-mails read once the columns are gone (the stay content reads `classifyOptions(...).included`).
const included = (d, id) => {
  const defaults = d.prepare('SELECT optionId, offered FROM property_option_defaults WHERE propertyId = ?').all(id);
  const optionMeta = Object.fromEntries(d.prepare('SELECT * FROM options').all().map((o) => [o.id, o]));
  return classifyOptions([], { defaults, optionMeta }).included;
};
// What they read before: the stored answer wins, NULL leaves it to the options.
const beforeAnswer = (flag, viaOptions) => (flag == null ? viaOptions : Number(flag) === 1);

test('rule 22 — flag empty, or equal to the options: the e-mails read the same before and after, nothing is written', () => {
  const d = db();
  property(d, 1, [null, null, null]);
  property(d, 2, [null, null, null], { offered: [1, 3] });
  property(d, 3, [1, 0, 1], { offered: [1, 3] });
  const before = [1, 2, 3].map((id) => included(d, id));
  const rows = d.prepare('SELECT * FROM property_option_defaults').all();
  migration.run(d, verified);
  assert.deepEqual([1, 2, 3].map((id) => included(d, id)), before);
  assert.deepEqual(d.prepare('SELECT * FROM property_option_defaults').all(), rows);
  assert.deepEqual(d.prepare('PRAGMA table_info(properties)').all().map((c) => c.name), ['id', 'name', 'pendingFacts']);
});

test('rule 22 — flag « included » the options do not say: the option of the property is offered by default, the e-mails say the same', () => {
  const d = db();
  property(d, 1, [1, 1, 1], { offered: [] });
  property(d, 2, [null, null, 1], { offered: [1] });
  const viaOptions = [1, 2].map((id) => included(d, id));
  const expected = [1, 2].map((id, i) => FLAGS.map(([column, role]) => beforeAnswer(d.prepare(`SELECT ${column} FROM properties WHERE id = ?`).get(id)[column], viaOptions[i].has(role))));
  migration.run(d, verified);
  assert.deepEqual([1, 2].map((id) => FLAGS.map(([, role]) => included(d, id).has(role))), expected);
  assert.deepEqual(d.prepare('SELECT optionId, offered FROM property_option_defaults WHERE propertyId = 2 ORDER BY optionId').all(), [{ optionId: 1, offered: 1 }, { optionId: 3, offered: 1 }]);
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('properties') WHERE name = 'bedLinenProvided'").get().n, 0);
});

test('rule 22 — an answer with no option of that kind on the property, or against an option that includes it, stays in its column', () => {
  const d = db();
  property(d, 1, [null, null, 1], { applicable: [1, 2] });
  property(d, 2, [0, null, null], { offered: [1] });
  const log = console.error;
  const said = [];
  console.error = (m) => said.push(m);
  try {
    assert.equal(migration.run(d, verified).kept, true);
  } finally { console.error = log; }
  assert.ok(said.some((m) => /Logement 1: bedLinenProvided kept \(no option of that kind/.test(m)));
  assert.ok(said.some((m) => /Logement 2: cleaningIncluded kept \(an option includes it/.test(m)));
  assert.ok(d.prepare("SELECT 1 FROM pragma_table_info('properties') WHERE name = 'cleaningIncluded'").get());
  assert.equal(d.prepare('SELECT COUNT(*) AS n FROM property_option_defaults WHERE propertyId = 1').get().n, 0);
});

test('rule 22 — the pending answers of the three facts go, the deposit stays pending; a second run changes nothing', () => {
  const d = db();
  property(d, 1, [null, null, null], { pendingFacts: 'caution,cleaning,towels,linen' });
  property(d, 2, [null, null, null], { pendingFacts: 'cleaning' });
  migration.run(d, verified);
  assert.deepEqual(d.prepare('SELECT pendingFacts FROM properties ORDER BY id').all(), [{ pendingFacts: 'caution' }, { pendingFacts: '' }]);
  assert.equal(migration.run(d, verified).dropped, 0);
});
