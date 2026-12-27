/**
 * specs/tech/owner-read-views.md rule 17 item 10 — the calendar domain publishes the three views the plugins read; every core reader of its
 * tables sits below it and asks through a port the owner answers (settings, catalogue, pricing, reservations, finance, emails), the tourist-tax
 * predicates come back as the owner's SQL text, and nothing outside the calendar names one of its tables in a literal FROM or JOIN.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { bootstrap } = require('../db/bootstrap');
const { views } = require('../domains/calendar/models/readViews');
const { normalisePlan } = require('../../scripts/query-plan-compare.cjs');
const foreignTables = require('../domains/settings/ports/foreignTables');
const catalogueCalendar = require('../domains/catalogue/ports/calendar');
const pricingCalendar = require('../domains/pricing/ports/calendar');
const reservationsCalendar = require('../domains/reservations/ports/calendar');
const financeCalendar = require('../domains/finance/ports/calendar');
const emailsCalendar = require('../domains/emails/ports/calendar');

const freshDb = () => bootstrap(new Database(':memory:'));
const columnsOf = (db, name) => db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name);
const plan = (db, sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail).join('\n');

const NARROW = {
  ical_sources: ['id', 'propertyId', 'url', 'platformKey', 'isActive', 'disabled', 'listingId'],
  platforms: ['name', 'commissionPercent', 'commissionAccountNumber', 'hasVatOnCommission', 'commissionVatRegime'],
  establishment_closures: ['id', 'propertyId', 'label', 'startDate', 'endDate'],
};
const NO_VIEW = ['calendar_notes', 'dates_taken_notices', 'ical_cancellation_alerts', 'ical_date_drift_alerts', 'ical_import_events',
  'ical_export_ranges', 'ical_export_tombstones', 'ical_superseded_events', 'ical_tokens', 'booking_pace_cancellations'];

// owner-read-views rule 1
test('the calendar publishes one read view per table the plugins read, none for the tables nobody outside reads', () => {
  assert.deepEqual(views.map((v) => v.name).sort(), Object.keys(NARROW).map((t) => `read_${t}`).sort());
  for (const table of NO_VIEW) assert.ok(!views.some((v) => v.name === `read_${table}`), table);
});

// owner-read-views rule 3
test('each view carries the columns the plugins name, all of them real columns of the table', () => {
  const db = freshDb();
  for (const [table, columns] of Object.entries(NARROW)) {
    assert.deepEqual(columnsOf(db, `read_${table}`), columns, table);
    for (const column of columns) assert.ok(columnsOf(db, table).includes(column), `${table}.${column}`);
  }
});

// owner-read-views rule 9
test('an iCal feed joined to its stay through the views has the plan of the join on the tables', () => {
  const db = freshDb();
  const onViews = `SELECT r.id FROM read_reservations r JOIN read_properties p ON p.id = r.propertyId JOIN read_ical_sources s ON s.id = r.sourceIcalSourceId
    WHERE r.kind = 'reservation' AND r.sourceType = 'ical' AND (lower(s.platformKey) = 'booking' OR (lower(s.platformKey) = 'lodgify' AND s.isActive = 1))`;
  const viewPlan = plan(db, onViews);
  assert.ok(!/CO-ROUTINE|MATERIALIZE/.test(viewPlan), viewPlan);
  const onTables = onViews.replace(/read_(reservations|properties|ical_sources)/g, '$1');
  assert.equal(normalisePlan(viewPlan, onViews), normalisePlan(plan(db, onTables), onTables));
});

function seedStay(db) {
  const property = db.prepare("INSERT INTO properties (name) VALUES ('Le Lodge')").run().lastInsertRowid;
  const client = db.prepare("INSERT INTO clients (lastName, firstName) VALUES ('Martin', 'Léa')").run().lastInsertRowid;
  // date-literal-ok: the stay is only read back, no rule compares it with today
  const stay = db.prepare("INSERT INTO reservations (clientId, propertyId, startDate, endDate, kind) VALUES (?, ?, '2027-01-10', '2027-01-12', 'reservation')").run(client, property).lastInsertRowid;
  return { property, stay };
}

test('a platform, a feed and a closure written to the tables are read back through the views', () => {
  const db = freshDb();
  const { property } = seedStay(db);
  db.prepare("INSERT INTO platforms (name, commissionPercent) VALUES ('Booking', 15)").run();
  db.prepare("INSERT INTO ical_sources (propertyId, name, url, platformKey, platformLabel) VALUES (?, 'Booking', 'https://example.test/a.ics', 'booking', 'Booking')").run(property);
  db.prepare("INSERT INTO establishment_closures (propertyId, startDate, endDate) VALUES (?, '2027-02-01', '2027-02-05')").run(property); // date-literal-ok: only read back
  assert.equal(db.prepare("SELECT commissionPercent FROM read_platforms WHERE name = 'Booking'").get().commissionPercent, 15);
  assert.equal(db.prepare('SELECT platformKey FROM read_ical_sources WHERE propertyId = ?').get(property).platformKey, 'booking');
  assert.equal(db.prepare('SELECT endDate FROM read_establishment_closures WHERE propertyId = ?').get(property).endDate, '2027-02-05'); // date-literal-ok: only read back
});

test('the settings count the platforms and the closures through the foreignTables port', () => {
  const db = freshDb();
  const before = foreignTables.countPlatforms(db);
  db.prepare("INSERT INTO platforms (name) VALUES ('Booking')").run();
  db.prepare("INSERT INTO establishment_closures (startDate, endDate) VALUES ('2027-02-01', '2027-02-05')").run(); // date-literal-ok: only counted
  assert.equal(foreignTables.countPlatforms(db), before + 1);
  assert.equal(foreignTables.countClosuresFrom(db, '2027-02-03'), 1); // date-literal-ok: a day inside the closure
  assert.equal(foreignTables.countClosuresFrom(db, '2027-03-01'), 0); // date-literal-ok: a day after the closure
});

test('the catalogue reads the platform lookups, the closures and the feeds of a property through its calendar port', () => {
  const db = freshDb();
  const { property } = seedStay(db);
  db.prepare("INSERT INTO platforms (name, countsAsDirect, collectsTouristTax) VALUES ('Lodgify', 1, 0)").run();
  db.prepare("INSERT INTO ical_sources (propertyId, name, url, platformKey, platformLabel, platformColor, isActive) VALUES (?, 'Lodgify', 'https://example.test/a.ics', 'lodgify', 'Lodgify', '#123456', 1)").run(property);
  db.prepare("INSERT INTO establishment_closures (propertyId, startDate, endDate) VALUES (?, '2027-02-01', '2027-02-05')").run(property); // date-literal-ok: only read back
  assert.ok(catalogueCalendar.directChannelNames(db).includes('Lodgify'));
  assert.deepEqual(catalogueCalendar.choreFreeChannelRows(db), []);
  assert.ok(catalogueCalendar.guestContactRows(db).some((r) => r.name === 'Lodgify'));
  assert.equal(catalogueCalendar.taxRowByName(db, 'lodgify').c, 0);
  assert.equal(catalogueCalendar.taxRowByIcalSource(db, 'lodgify').c, 0);
  assert.equal(catalogueCalendar.listActiveIcalSourceColors(db)[0].platformColor, '#123456');
  assert.equal(catalogueCalendar.listClosureRangesOfProperty(db, property).length, 1);
  assert.equal(catalogueCalendar.listIcalSourcesOfProperty(db, property)[0].platformKey, 'lodgify');
  assert.ok(catalogueCalendar.listPlatformIdsAndNames(db).some((r) => r.name === 'Lodgify'));
});

test('the pricing reads the direct channels and takes the owner\'s tourist-tax predicates as SQL text', () => {
  const db = freshDb();
  db.prepare("INSERT INTO platforms (name, countsAsDirect) VALUES ('Lodgify', 1)").run();
  assert.ok(pricingCalendar.listDirectPlatformNames(db).some((r) => r.name === 'Lodgify'));
  for (const text of [pricingCalendar.weRemitPlatformSql(), pricingCalendar.taxOnArrivalPlatformSql(), financeCalendar.platformCollectsSql()]) {
    assert.match(text, /FROM platforms pl/);
    assert.match(text, /FROM ical_sources s JOIN platforms pl|JOIN platforms pl ON lower\(pl\.name\) = lower\(s\.platformLabel\)/);
    db.prepare(`SELECT 1 FROM read_reservations r WHERE ${text}`).all();
  }
});

test('the reservations read the platform commission, the dates-taken notices and the new reservations through their calendar port', () => {
  const db = freshDb();
  const { stay } = seedStay(db);
  db.prepare("INSERT INTO platforms (name, commissionPercent) VALUES ('Booking', 15)").run();
  assert.equal(reservationsCalendar.findPlatformCommission(db, 'Booking').commissionPercent, 15);
  assert.equal(reservationsCalendar.findPlatforms(db, 'booking').name, 'Booking');
  assert.equal(reservationsCalendar.findDatesTakenNoticesByReservationIdAndConvertedReservationId(db, stay, null), undefined);
  db.prepare("INSERT INTO dates_taken_notices (reservationId, noticeStatus) VALUES (?, 'sent')").run(stay);
  assert.ok(reservationsCalendar.findDatesTakenNoticesByReservationIdAndConvertedReservationId(db, stay, null));
  assert.equal(reservationsCalendar.listDatesTakenNoticesByAcknowledgedAtAndKind(db, '2027-01-01')[0].reservationId, stay); // date-literal-ok: a day before the stay ends
  assert.ok(Array.isArray(reservationsCalendar.listNewReservationRows(db)));
});

test('the finance reads the closures, the booking-pace ledger and the iCal label lookup through its calendar port', () => {
  const db = freshDb();
  const { property } = seedStay(db);
  db.prepare("INSERT INTO establishment_closures (propertyId, startDate, endDate) VALUES (?, '2027-02-01', '2027-02-05')").run(property); // date-literal-ok: only read back
  assert.equal(financeCalendar.listClosures(db).length, 1);
  assert.deepEqual(financeCalendar.listPaceCancellations(db, property), []);
  assert.deepEqual(financeCalendar.listPaceCancellationDays(db, ''), []);
  db.prepare("INSERT INTO ical_sources (propertyId, name, url, platformKey, platformLabel) VALUES (?, 'Booking', 'https://example.test/a.ics', 'booking', 'Booking')").run(property);
  assert.equal(financeCalendar.prepareIcalLabelOfKey(db).get('booking').platformLabel, 'Booking');
});

test('the emails read a reservation with the name of its feed through their calendar port', () => {
  const db = freshDb();
  const { property, stay } = seedStay(db);
  const source = db.prepare("INSERT INTO ical_sources (propertyId, name, url, platformKey, platformLabel) VALUES (?, 'Flux Booking', 'https://example.test/a.ics', 'booking', 'Booking')").run(property).lastInsertRowid;
  db.prepare('UPDATE reservations SET sourceIcalSourceId = ? WHERE id = ?').run(source, stay);
  const row = emailsCalendar.reservationRow(db, stay);
  assert.equal(row.sourceName, 'Flux Booking');
  assert.equal(row.propertyName, 'Le Lodge');
});

// owner-read-views rule 5
test('nothing outside the {d} domain names a calendar table in a literal FROM or JOIN (docs:check also catches dynamic names)', () => {
  const root = path.join(__dirname, '..');
  const tables = ['calendar_notes', 'establishment_closures', 'platforms', 'dates_taken_notices', 'ical_cancellation_alerts', 'ical_date_drift_alerts',
    'ical_import_events', 'ical_export_ranges', 'ical_export_tombstones', 'ical_superseded_events', 'ical_sources', 'ical_tokens', 'booking_pace_cancellations'].join('|');
  const pattern = new RegExp(`\\b(FROM|JOIN)\\s+(${tables})\\b`);
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!['node_modules', 'tests', '__tests__', 'calendar'].includes(entry.name)) walk(file);
      } else if (entry.name.endsWith('.js') && pattern.test(fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''))) {
        offenders.push(path.relative(root, file));
      }
    }
  };
  walk(path.join(root, 'domains'));
  walk(path.join(root, 'plugins'));
  assert.deepEqual(offenders, []);
});
