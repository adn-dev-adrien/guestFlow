/**
 * specs/tech/owner-read-views.md rule 17 item 6 (part 1) — the reservations domain publishes its views; a join or a NOT EXISTS through them
 * keeps the plan it has on the tables, the lower domains read the stays through ports the owner answers, and no domain model outside the
 * reservations still names one of its tables. The plugins and the enforcement come with the second part.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { bootstrap } = require('../db/bootstrap');
const { views } = require('../domains/reservations/models/readViews');
const { normalisePlan } = require('../../scripts/query-plan-compare.cjs');
const foreignTables = require('../domains/settings/ports/foreignTables');
const catalogueReservations = require('../domains/catalogue/ports/reservations');
const pricingReservations = require('../domains/pricing/ports/reservations');
const clientStays = require('../domains/clients/ports/clientStays');

const freshDb = () => bootstrap(new Database(':memory:'));
const columnsOf = (db, name) => db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name);
const plan = (db, sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail).join('\n');

const WHOLE_TABLE = ['reservations', 'reservation_nights', 'reservation_options', 'reservation_custom_options', 'reservation_resources', 'reservation_history'];
const NARROW = {
  cancellation_compensations: ['id', 'reservationId', 'status', 'expectedAmount', 'expectedDate', 'receivedAmount', 'receivedDate', 'origin'],
  refund_nettings: ['avoirId', 'refundId'],
  property_arrival_facts: ['propertyId', 'address', 'accessFr', 'accessCodeEncrypted', 'wifiName'],
};
const NO_VIEW = ['repair_amounts', 'departure_line_deletes', 'line_id_sequence', 'reservation_number_retired'];

test('the reservations publish one read view per table their readers use, none for the tables nobody outside reads', () => {
  assert.deepEqual(views.map((v) => v.name).sort(), [...WHOLE_TABLE, ...Object.keys(NARROW)].map((t) => `read_${t}`).sort());
  for (const table of NO_VIEW) assert.ok(!views.some((v) => v.name === `read_${table}`), table);
});

// owner-read-views rule 3: the whole stay row, its lines and its history reach the fiche, the e-mail graphs, the quotes and the statements.
test('the stay, its lines and its history carry every column of their table', () => {
  const db = freshDb();
  for (const table of WHOLE_TABLE) assert.deepEqual(columnsOf(db, `read_${table}`).sort(), columnsOf(db, table).sort(), table);
});

test('the three narrow views carry the columns their readers name', () => {
  const db = freshDb();
  for (const [table, columns] of Object.entries(NARROW)) {
    assert.deepEqual(columnsOf(db, `read_${table}`), columns, table);
    for (const column of columns) assert.ok(columnsOf(db, table).includes(column), `${table}.${column}`);
  }
});

test('a stay joined to its client and property through the views has the plan of the join on the tables', () => {
  const db = freshDb();
  // date-literal-ok: a plan, no row compared with today
  const WINDOW_START = '2027-01-01', WINDOW_END = '2027-02-01'; // date-literal-ok: a plan, no row compared with today
  const onViews = `SELECT r.id FROM read_reservations r JOIN read_clients c ON c.id = r.clientId LEFT JOIN read_properties p ON p.id = r.propertyId
    WHERE r.kind = 'reservation' AND r.startDate < '${WINDOW_END}' AND r.endDate > '${WINDOW_START}' ORDER BY r.startDate LIMIT 20`;
  const onTables = onViews.replace(/read_/g, '');
  const viewPlan = plan(db, onViews);
  assert.ok(!/CO-ROUTINE|MATERIALIZE/.test(viewPlan), viewPlan);
  assert.equal(normalisePlan(viewPlan, onViews), normalisePlan(plan(db, onTables), onTables));
});

// owner-read-views rule 9a: the three correlated EXISTS the rewrite met are all NOT EXISTS, which SQLite never turns into a semi-join: same plan.
test('the NOT EXISTS over a stay or its history keep their plan through the views', () => {
  const db = freshDb();
  const statements = [
    `SELECT r.id FROM read_reservations r WHERE r.id = 1 AND r.kind = 'devis'
       AND NOT EXISTS (SELECT 1 FROM read_reservation_history h WHERE h.reservationId = r.id AND h.eventType NOT IN ('create', 'public_update'))`,
    'SELECT COUNT(*) AS n FROM payment_links l WHERE l.status = \'paid\' AND NOT EXISTS (SELECT 1 FROM read_reservations r WHERE r.id = l.reservationId)',
    'DELETE FROM email_log WHERE NOT EXISTS (SELECT 1 FROM read_reservations r WHERE r.id = email_log.reservationId)',
  ];
  for (const onViews of statements) {
    const onTables = onViews.replace(/read_(reservations|reservation_history)/g, '$1');
    assert.equal(normalisePlan(plan(db, onViews), onViews), normalisePlan(plan(db, onTables), onTables), onViews);
  }
});

// A statement text that also exists on master, read back through the view.
test('a stay and its lines written to the tables are read back through the views', () => {
  const db = freshDb();
  const property = db.prepare("INSERT INTO properties (name) VALUES ('Le Lodge')").run().lastInsertRowid;
  const client = db.prepare("INSERT INTO clients (lastName, firstName) VALUES ('Martin', 'Léa')").run().lastInsertRowid;
  // date-literal-ok: the stay is only read back, no rule compares it with today
  const stay = db.prepare("INSERT INTO reservations (clientId, propertyId, startDate, endDate, kind) VALUES (?, ?, '2027-01-10', '2027-01-12', 'reservation')").run(client, property).lastInsertRowid;
  db.prepare("INSERT INTO reservation_custom_options (reservationId, description, amount) VALUES (?, 'Bois', 12)").run(stay);
  db.prepare("INSERT INTO reservation_history (reservationId, eventType, changedFields) VALUES (?, 'create', '[]')").run(stay);
  assert.equal(db.prepare('SELECT * FROM read_reservations WHERE id = ?').get(stay).propertyId, Number(property));
  assert.equal(db.prepare('SELECT amount FROM read_reservation_custom_options WHERE reservationId = ?').get(stay).amount, 12);
  assert.equal(db.prepare('SELECT eventType FROM read_reservation_history WHERE reservationId = ?').get(stay).eventType, 'create');
});

test('the settings read the stays through the foreignTables port: the privatization count and the terms accepted on a converted devis', () => {
  const db = freshDb();
  // date-literal-ok: fixture, only read back or planned, no rule compares it with today
  assert.throws(() => foreignTables.countUpcomingPrivatizations(db, '2027-01-01'), /privatizations/);
  // date-literal-ok: the stays are only read back, no rule compares them with today
  const property = db.prepare("INSERT INTO properties (name) VALUES ('Le Lodge')").run().lastInsertRowid;
  const client = db.prepare("INSERT INTO clients (lastName, firstName) VALUES ('Martin', 'Léa')").run().lastInsertRowid;
  // date-literal-ok: fixture, only read back or planned, no rule compares it with today
  const stay = db.prepare("INSERT INTO reservations (clientId, propertyId, startDate, endDate, kind) VALUES (?, ?, '2027-01-10', '2027-01-12', 'reservation')").run(client, property).lastInsertRowid;
  // date-literal-ok: fixture, only read back or planned, no rule compares it with today
  const devis = db.prepare("INSERT INTO reservations (clientId, propertyId, startDate, endDate, kind, convertedReservationId) VALUES (?, ?, '2027-01-10', '2027-01-12', 'devis', ?)").run(client, property, stay).lastInsertRowid; // date-literal-ok: only read back
  const version = db.prepare("INSERT INTO terms_versions (activity, version, markdownFr, markdownEn, htmlFr, htmlEn, variablesJson, contentHash, publishedAt) VALUES ('lodging', 1, '', '', '', '', '{}', 'h', 'now')").run().lastInsertRowid;
  db.prepare("INSERT INTO terms_acceptances (reservationId, termsVersionId, acceptedAt) VALUES (?, ?, 'now')").run(devis, version);
  const found = foreignTables.findTermsAcceptanceOfStay(db, { id: stay, activity: 'lodging' });
  assert.equal(found.version, 1);
  assert.equal(found.contentHash, 'h');
  assert.equal(foreignTables.findTermsAcceptanceOfStay(db, { id: 999, activity: 'lodging' }), undefined);
});

test('the catalogue reads the stays through its reservations port, the owner answering', () => {
  const db = freshDb();
  const property = db.prepare("INSERT INTO properties (name) VALUES ('Le Lodge')").run().lastInsertRowid;
  const client = db.prepare("INSERT INTO clients (lastName, firstName) VALUES ('Martin', 'Léa')").run().lastInsertRowid;
  const resource = db.prepare("INSERT INTO resources (name, priceType, price) VALUES ('Bain', 'per_hour', 10)").run().lastInsertRowid;
  // date-literal-ok: the stay is only read back, no rule compares it with today
  const stay = db.prepare("INSERT INTO reservations (clientId, propertyId, startDate, endDate, kind, babyBeds) VALUES (?, ?, '2027-01-10', '2027-01-12', 'reservation', 1)").run(client, property).lastInsertRowid;
  db.prepare('INSERT INTO reservation_resources (reservationId, resourceId, quantity, sessions) VALUES (?, ?, 2, ?)').run(stay, resource, '[]');
  assert.equal(catalogueReservations.findBabyBedsOfStay(db, stay).babyBeds, 1);
  assert.deepEqual(catalogueReservations.listClientIdsOfProperty(db, property), [{ clientId: Number(client) }]);
  assert.equal(catalogueReservations.listStoredResourceLines(db, stay)[0].quantity, 2);
  assert.equal(catalogueReservations.listStaysUsingResource(db, resource)[0].propertyName, 'Le Lodge');
  // date-literal-ok: fixture, only read back or planned, no rule compares it with today
  assert.equal(catalogueReservations.listCotsHeldRows(db, { startDate: '2027-01-01', endDate: '2027-02-01' })[0].count, 1); // date-literal-ok: a window around the stay
  assert.equal(catalogueReservations.listResourceHeldRows(db, { resourceId: resource, startDate: '2027-01-01', endDate: '2027-02-01' })[0].count, 2); // date-literal-ok: a window around the stay
  const { stmt, forReservationStmt } = catalogueReservations.prepareBreakfastReads(db);
  assert.deepEqual(stmt.all('2027-02-01', '2027-02-01'), []); // date-literal-ok: a window outside the stay
  assert.equal(forReservationStmt.get(stay), undefined);
});

test('the pricing reads the stay rows and lines through its reservations port, the owner answering', () => {
  const db = freshDb();
  // date-literal-ok: the stay is only read back, no rule compares it with today
  const property = db.prepare("INSERT INTO properties (name) VALUES ('Le Lodge')").run().lastInsertRowid;
  const client = db.prepare("INSERT INTO clients (lastName, firstName) VALUES ('Martin', 'Léa')").run().lastInsertRowid;
  // date-literal-ok: fixture, only read back or planned, no rule compares it with today
  const stay = db.prepare("INSERT INTO reservations (clientId, propertyId, startDate, endDate, kind, depositAmount, touristTaxTotal) VALUES (?, ?, '2027-01-10', '2027-01-12', 'reservation', 40, 6)").run(client, property).lastInsertRowid;
  db.prepare("INSERT INTO reservation_custom_options (reservationId, description, amount) VALUES (?, 'Bois', 12)").run(stay);
  assert.equal(pricingReservations.stayRow(db, stay).depositAmount, 40);
  assert.equal(pricingReservations.bucketAmountsOf(db, stay).depositAmount, 40);
  assert.equal(pricingReservations.stayTaxFacts(db, stay).touristTaxTotal, 6);
  assert.equal(pricingReservations.listStayLinesWithRowid(db, stay, '').custom[0].amount, 12);
  assert.equal(pricingReservations.sumPricedExtrasCents(db, stay, ''), 1200);
});

test('the clients read the stays through the clientStays port: orphans, kept devis, ids without a stay, the delete guard', () => {
  const db = freshDb();
  const clientOf = (name) => db.prepare('INSERT INTO clients (lastName, firstName) VALUES (?, ?)').run(name, 'X').lastInsertRowid;
  const property = db.prepare("INSERT INTO properties (name) VALUES ('Le Lodge')").run().lastInsertRowid;
  const orphan = clientOf('Seul');
  const booked = clientOf('Reserve');
  const quoted = clientOf('Devis');
  // date-literal-ok: the stays are only counted, no rule compares them with today
  const stay = db.prepare("INSERT INTO reservations (clientId, propertyId, startDate, endDate, kind, depositPaid) VALUES (?, ?, '2027-01-10', '2027-01-12', 'reservation', 1)").run(booked, property).lastInsertRowid;
  // date-literal-ok: fixture, only read back or planned, no rule compares it with today
  db.prepare("INSERT INTO reservations (clientId, propertyId, startDate, endDate, kind) VALUES (?, ?, '2027-01-10', '2027-01-12', 'devis')").run(quoted, property); // date-literal-ok: only counted
  assert.deepEqual(clientStays.listOrphanClients(db, '').map((c) => c.id), [Number(orphan)]);
  assert.ok(clientStays.isOrphanClient(db, orphan, ''));
  assert.ok(!clientStays.isOrphanClient(db, booked, ''));
  assert.equal(clientStays.countOrphanClients(db, '').count, 1);
  assert.equal(clientStays.countClientsKeptForTheirDevis(db).count, 1);
  assert.deepEqual(clientStays.listOrphanClientIds(db, ''), [Number(orphan)]);
  assert.deepEqual(clientStays.listClientIdsWithoutStay(db, [orphan, booked, quoted]), [Number(orphan)]);
  assert.equal(clientStays.listOpenDevisRows(db).length, 1);
  assert.ok(clientStays.findReservationsPaidFlag(db, '?', [stay]));
  assert.ok(!clientStays.findCancelledReservations(db, '?', [stay]));
  assert.deepEqual(clientStays.listConvertedDevisAmong(db, '?', [stay]), []);
});

test('no domain model outside the reservations names a reservations table in a literal FROM or JOIN (docs:check also catches dynamic names)', () => {
  const root = path.join(__dirname, '..');
  const tables = [...WHOLE_TABLE, ...Object.keys(NARROW), ...NO_VIEW].join('|');
  const pattern = new RegExp(`\\b(FROM|JOIN)\\s+(${tables})\\b`);
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!['node_modules', 'tests', 'reservations'].includes(entry.name)) walk(file);
      } else if (entry.name.endsWith('.js') && pattern.test(fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''))) {
        offenders.push(path.relative(root, file));
      }
    }
  };
  walk(path.join(root, 'domains'));
  assert.deepEqual(offenders, []);
});
