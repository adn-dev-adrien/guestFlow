/**
 * specs/tech/owner-read-views.md rule 17 item 4 — the catalogue domain publishes its views; a join through them keeps the plan of
 * the join on the tables, the boot readers keep reading the tables, and no foreign model reads a catalogue table any more.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const { bootstrap } = require('../db/bootstrap');
const { views } = require('../domains/catalogue/models/readViews');
const { normalisePlan } = require('../../scripts/query-plan-compare.cjs');
const catalogueFacts = require('../domains/settings/ports/catalogueFacts');
const clientStays = require('../domains/clients/ports/clientStays');

const freshDb = () => bootstrap(new Database(':memory:'));
const columnsOf = (db, name) => db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name);
const plan = (db, sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail).join('\n');

const WHOLE_TABLE = ['properties', 'options', 'resources', 'pricing_rules', 'property_options', 'property_option_defaults', 'property_option_prices', 'property_option_bath_mats', 'property_resource_prices', 'resource_properties'];

test('the catalogue publishes one read view per table its readers use', () => {
  assert.deepEqual(views.map((v) => v.name).sort(), [...WHOLE_TABLE, 'linen_priced_items'].map((t) => `read_${t}`).sort());
});

// owner-read-views rule 3: the whole row of a property, an option or a resource reaches the screens, the e-mail graphs and the pricing articles.
test('read_properties, read_options, read_resources and the junction tables carry every column of their table', () => {
  const db = freshDb();
  for (const table of WHOLE_TABLE) assert.deepEqual(columnsOf(db, `read_${table}`).sort(), columnsOf(db, table).sort(), table);
});

test('read_linen_priced_items carries the three columns its reader names', () => {
  assert.deepEqual(columnsOf(freshDb(), 'read_linen_priced_items'), ['id', 'label', 'price']);
});

test('a stay line joined to its option through the view has the plan of the join on the tables', () => {
  const db = freshDb();
  const onViews = `SELECT res.id FROM reservations res
    WHERE res.kind = 'reservation' AND NOT EXISTS (
      SELECT 1 FROM reservation_options ro2 JOIN read_options o2 ON o2.id = ro2.optionId
      WHERE ro2.reservationId = res.id AND o2.countsAsBedLinen = 1)`;
  const onTables = onViews.replace(/read_options/g, 'options');
  const viewPlan = plan(db, onViews);
  assert.ok(!/CO-ROUTINE|MATERIALIZE/.test(viewPlan), viewPlan);
  assert.equal(normalisePlan(viewPlan, onViews), normalisePlan(plan(db, onTables), onTables));
});

test('a resource filtered by the lodgings it is linked to keeps its plan through the views', () => {
  const db = freshDb();
  const onViews = `SELECT r.id FROM read_resources r
    WHERE EXISTS (SELECT 1 FROM read_resource_properties rp WHERE rp.resourceId = r.id AND rp.propertyId = 1)
       OR NOT EXISTS (SELECT 1 FROM read_resource_properties rp WHERE rp.resourceId = r.id)`;
  const onTables = onViews.replace(/read_(resources|resource_properties)/g, '$1');
  assert.equal(normalisePlan(plan(db, onViews), onViews), normalisePlan(plan(db, onTables), onTables));
});

// A statement text that also exists on master, read back through the view.
test('a row written to a catalogue table is read back through its view', () => {
  const db = freshDb();
  const property = db.prepare("INSERT INTO properties (name) VALUES ('Le Lodge')").run().lastInsertRowid;
  const option = db.prepare("INSERT INTO options (title, priceType, price) VALUES ('Bois', 'per_stay', 30)").run().lastInsertRowid;
  const resource = db.prepare("INSERT INTO resources (name, priceType, price) VALUES ('Bain', 'per_hour', 10)").run().lastInsertRowid;
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(property, option);
  assert.equal(db.prepare('SELECT * FROM read_properties WHERE id = ?').get(property).name, 'Le Lodge');
  assert.equal(db.prepare('SELECT * FROM read_options WHERE id = ?').get(option).title, 'Bois');
  assert.equal(db.prepare('SELECT * FROM read_resources WHERE id = ?').get(resource).name, 'Bain');
  assert.deepEqual(db.prepare('SELECT propertyId FROM read_property_options WHERE optionId = ? ORDER BY propertyId').all(option), [{ propertyId: Number(property) }]);
});

test('the settings read the catalogue counts through the catalogueFacts port, the owner answering from its tables', () => {
  const db = freshDb();
  db.prepare("INSERT INTO properties (name) VALUES ('A')").run();
  db.prepare("INSERT INTO options (title, priceType, price) VALUES ('Actif', 'per_stay', 1)").run();
  // date-literal-ok: an archive stamp nothing compares with today
  db.prepare("INSERT INTO options (title, priceType, price, archivedAt) VALUES ('Rangé', 'per_stay', 1, '2026-01-01')").run();
  db.prepare("INSERT INTO resources (name, priceType, price) VALUES ('R', 'per_hour', 1)").run();
  const count = (sql) => db.prepare(sql).get().n;
  assert.equal(catalogueFacts.countProperties(db), count('SELECT COUNT(*) AS n FROM properties'));
  // The count is the Options tab's (settings-rationalization rule 43): per-property early / late options and the unoffered insurance are left out.
  assert.equal(catalogueFacts.countActiveOptions(db), count("SELECT COUNT(*) AS n FROM options WHERE archivedAt IS NULL AND COALESCE(autoOptionType, '') NOT IN ('early_check_in', 'late_check_out') AND COALESCE(isCancellationInsurance, 0) <> 1"));
  assert.equal(catalogueFacts.countResources(db), count('SELECT COUNT(*) AS n FROM resources'));
  assert.deepEqual(catalogueFacts.propertiesForTerms(db, 'ORDER BY id').map((p) => p.name), ['A']);
});

test('the client fiche reads the stays and the property name through the clientStays port, the reservations answering', () => {
  const db = freshDb();
  const property = db.prepare("INSERT INTO properties (name) VALUES ('Le Lodge')").run().lastInsertRowid;
  const client = db.prepare("INSERT INTO clients (lastName, firstName) VALUES ('Martin', 'Léa')").run().lastInsertRowid;
  // date-literal-ok: the stay is only read back, no rule compares it with today
  db.prepare("INSERT INTO reservations (clientId, propertyId, startDate, endDate, kind) VALUES (?, ?, '2027-01-10', '2027-01-12', 'reservation')").run(client, property);
  assert.equal(clientStays.listReservationRowsOfClient(db, client)[0].propertyName, 'Le Lodge');
  assert.deepEqual(clientStays.listDevisRowsOfClient(db, client), []);
});

// The views are created after the boot steps: a boot step reads the tables.
test('the boot translation collection reads the tables: an option present before a restart is catalogued at that boot', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-read-views-catalogue-'));
  try {
    const file = path.join(dir, 'guestflow.db');
    const first = bootstrap(new Database(file));
    first.prepare("INSERT INTO options (title, priceType, price, category) VALUES ('Bois de chauffage', 'per_stay', 30, 'Confort')").run();
    first.close();
    const second = bootstrap(new Database(file));
    const entries = second.prepare("SELECT sourceText FROM translation_entries WHERE kind IN ('option.title', 'category')").all().map((r) => r.sourceText).sort();
    second.close();
    assert.ok(entries.includes('Bois de chauffage') && entries.includes('Confort'), entries.join(', '));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('no model, port or plugin outside the catalogue domain names a catalogue table in a literal FROM or JOIN (docs:check also catches dynamic names)', () => {
  const root = path.join(__dirname, '..');
  const tables = [...WHOLE_TABLE, 'linen_priced_items', 'documents', 'breakfast_fallback_done'].join('|');
  const pattern = new RegExp(`\\b(FROM|JOIN)\\s+(${tables})\\b`);
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!['node_modules', 'tests', 'catalogue'].includes(entry.name) && !file.includes(`${path.sep}apps${path.sep}`)) walk(file);
      } else if (entry.name.endsWith('.js') && pattern.test(fs.readFileSync(file, 'utf8'))) {
        offenders.push(path.relative(root, file));
      }
    }
  };
  walk(path.join(root, 'domains'));
  walk(path.join(root, 'plugins'));
  assert.deepEqual(offenders, []);
});
