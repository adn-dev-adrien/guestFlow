/**
 * specs/tech/owner-read-views.md rule 17 item 9 — the emails domain publishes its views, the devis and the plugins read the log and the
 * templates through them, the lower domains read the e-mail tables through ports the owner answers, and nothing outside the emails
 * domain names one of its tables in a literal FROM or JOIN.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { bootstrap } = require('../db/bootstrap');
const { views } = require('../domains/emails/models/readViews');
const { normalisePlan } = require('../../scripts/query-plan-compare.cjs');
const paymentsEmails = require('../domains/payments/ports/emails');
const reservationsEmails = require('../domains/reservations/ports/emails');

const freshDb = () => bootstrap(new Database(':memory:'));
const columnsOf = (db, name) => db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name);
const plan = (db, sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail).join('\n');

const NARROW = {
  email_log: ['id', 'templateId', 'reservationId', 'sentAt', 'status', 'occurrenceKey', 'mailKey'],
  email_templates: ['id', 'stableKey'],
  email_manual_queue: ['templateId', 'reservationId', 'occurrenceKey'],
};
const NO_VIEW = ['translation_entries', 'translation_values', 'push_subscriptions', 'user_push_prefs'];

// owner-read-views rule 1
test('the emails publish one read view per table their readers use, none for the tables nobody outside reads', () => {
  assert.deepEqual(views.map((v) => v.name).sort(), Object.keys(NARROW).map((t) => `read_${t}`).sort());
  for (const table of NO_VIEW) assert.ok(!views.some((v) => v.name === `read_${table}`), table);
});

// owner-read-views rule 3
test('each view carries the columns its readers name, all of them real columns of the table', () => {
  const db = freshDb();
  for (const [table, columns] of Object.entries(NARROW)) {
    assert.deepEqual(columnsOf(db, `read_${table}`), columns, table);
    for (const column of columns) assert.ok(columnsOf(db, table).includes(column), `${table}.${column}`);
  }
});

// owner-read-views rule 9a: the three correlated NOT EXISTS / EXISTS of the devis and the website booking sit in a NOT EXISTS or in a CASE
// of the select list; SQLite never turns them into a semi-join, so the plan is the same through the view.
test('the NOT EXISTS over the log kept through the view has the plan it has on the table', () => {
  const db = freshDb();
  const onViews = `SELECT r.id FROM reservations r WHERE r.kind = 'devis'
    AND NOT EXISTS (SELECT 1 FROM read_email_log l WHERE l.reservationId = r.id AND l.templateId NOT IN (SELECT id FROM read_email_templates WHERE stableKey = 'site_quote'))`;
  const viewPlan = plan(db, onViews);
  assert.ok(!/CO-ROUTINE|MATERIALIZE/.test(viewPlan), viewPlan);
  const onTables = onViews.replace(/read_(email_log|email_templates)/g, '$1');
  assert.equal(normalisePlan(viewPlan, onViews), normalisePlan(plan(db, onTables), onTables));
});

function seedStay(db) {
  const property = db.prepare("INSERT INTO properties (name) VALUES ('Le Lodge')").run().lastInsertRowid;
  const client = db.prepare("INSERT INTO clients (lastName, firstName) VALUES ('Martin', 'Léa')").run().lastInsertRowid;
  // date-literal-ok: the stay is only read back, no rule compares it with today
  return db.prepare("INSERT INTO reservations (clientId, propertyId, startDate, endDate, kind) VALUES (?, ?, '2027-01-10', '2027-01-12', 'reservation')").run(client, property).lastInsertRowid;
}

const logMail = (db, templateId, reservationId, occurrenceKey = '') => db.prepare(
  "INSERT INTO email_log (templateId, reservationId, status, renderedSubject, renderedBody, occurrenceKey, mailKey) VALUES (?, ?, 'sent', 's', 'b', ?, 'k')",
).run(templateId, reservationId, occurrenceKey);

test('a mail logged in the table is read back through the views', () => {
  const db = freshDb();
  const stay = seedStay(db);
  const template = db.prepare("SELECT id FROM email_templates WHERE stableKey = 'balance_request'").get().id;
  logMail(db, template, stay, 'installment:1');
  db.prepare('INSERT INTO email_manual_queue (templateId, reservationId, occurrenceKey) VALUES (?, ?, ?)').run(template, stay, 'installment:2');
  assert.equal(db.prepare('SELECT occurrenceKey FROM read_email_log WHERE reservationId = ?').get(stay).occurrenceKey, 'installment:1');
  assert.equal(db.prepare('SELECT stableKey FROM read_email_templates WHERE id = ?').get(template).stableKey, 'balance_request');
  assert.equal(db.prepare('SELECT occurrenceKey FROM read_email_manual_queue WHERE reservationId = ?').get(stay).occurrenceKey, 'installment:2');
});

test('the payments read the log and the manual queue of the installment notices through their emails port', () => {
  const db = freshDb();
  const stay = seedStay(db);
  const template = db.prepare("SELECT id FROM email_templates WHERE stableKey = 'installment_upcoming'").get().id;
  assert.equal(paymentsEmails.findEmailLogByTemplateIdAndReservationId(db, '', template, stay, 'installment:1'), undefined);
  logMail(db, template, stay, 'installment:1');
  assert.ok(paymentsEmails.findEmailLogByTemplateIdAndReservationId(db, '', template, stay, 'installment:1'));
  db.prepare('INSERT INTO email_manual_queue (templateId, reservationId, occurrenceKey) VALUES (?, ?, ?)').run(template, stay, 'installment:1');
  assert.deepEqual(paymentsEmails.listEmailManualQueueByTemplateId(db, template), [{ reservationId: stay, occurrenceKey: 'installment:1' }]);
});

test('the reservations read the confirmation template, the occurrence log and the payment deadline candidates through their emails port', () => {
  const db = freshDb();
  const stay = seedStay(db);
  const template = db.prepare("SELECT id FROM email_templates WHERE stableKey = 'balance_request'").get().id;
  assert.equal(reservationsEmails.findEmailTemplatesByStableKey(db, 'balance_request').id, template);
  assert.equal(reservationsEmails.findEmailLogByReservationIdAndOccurrenceKey(db, stay, 'dates-taken:1'), undefined);
  logMail(db, template, stay, 'dates-taken:1');
  assert.ok(reservationsEmails.findEmailLogByReservationIdAndOccurrenceKey(db, stay, 'dates-taken:1').id);
  require('../domains/catalogue/utils/platformNameFormat').registerDirectChannelSql(db);
  assert.deepEqual(reservationsEmails.listPaymentDeadlineCandidates(db, '2027-01-01'), []); // date-literal-ok: a day with no candidate
});

// owner-read-views rule 5
test('nothing outside the {d} domain names an e-mail table in a literal FROM or JOIN (docs:check also catches dynamic names)', () => {
  const root = path.join(__dirname, '..');
  const tables = ['email_log', 'email_manual_queue', 'email_templates', 'translation_entries', 'translation_values', 'push_subscriptions', 'user_push_prefs'].join('|');
  const pattern = new RegExp(`\\b(FROM|JOIN)\\s+(${tables})\\b`);
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!['node_modules', 'tests', '__tests__', 'emails'].includes(entry.name)) walk(file);
      } else if (entry.name.endsWith('.js') && pattern.test(fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''))) {
        offenders.push(path.relative(root, file));
      }
    }
  };
  walk(path.join(root, 'domains'));
  walk(path.join(root, 'plugins'));
  assert.deepEqual(offenders, []);
});
