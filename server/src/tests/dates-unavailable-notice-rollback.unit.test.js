// specs/hosting/self-update-and-releases.md rule 43, reading of 2026-11-01, and specs/payments/payment-link-lifecycle.md rule 45 (audit
// R11 console N1) — a rollback to v3.19.0 must not offer « Dates plus disponibles » for every stay on its arrival day:
// the template is seeded on the `datesTaken` anchor, which that release's queue never reads.
const test = require('node:test');
const assert = require('node:assert/strict');

const { DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const { templateWhen } = require('../domains/emails/utils/templateWhen');
const { localIsoDate } = require('../shared/localDate');
const { freshDb, seedProperty } = require('./guestEmailSequenceFixtures');
const { floorQueue } = require('./rollbackFloorQueue');

const KEY = 'dates_unavailable_notice';
const today = localIsoDate(new Date());

function dbWithArrivalToday() {
  const db = freshDb();
  const propertyId = seedProperty(db);
  db.prepare("INSERT INTO clients (id, firstName, lastName) VALUES (1, 'A', 'B')").run();
  db.prepare("INSERT INTO reservations (clientId, propertyId, startDate, endDate, kind) VALUES (1, ?, ?, date(?, '+3 days'), 'reservation')").run(propertyId, today, today);
  return db;
}

test('rule 43 (R11 N1) - the registry seeds the notice on an anchor v3.19.0 does not read', () => {
  const def = DEFAULT_TEMPLATES.find((t) => t.stableKey === KEY);
  assert.equal(def.anchor, 'datesTaken');
});

test('rule 43 (R11 N1) - v3.19.0 queue logic over a seeded install offers no notice for a stay arriving today', () => {
  const db = dbWithArrivalToday();
  assert.equal(db.prepare('SELECT anchor FROM email_templates WHERE stableKey = ?').get(KEY).anchor, 'datesTaken');
  assert.ok(!floorQueue(db, today).includes(KEY));
});

test('rule 43 (R11 N1) - control: the same queue does offer it while the row sits on start', () => {
  const db = dbWithArrivalToday();
  db.prepare("UPDATE email_templates SET anchor = 'start' WHERE stableKey = ?").run(KEY);
  assert.ok(floorQueue(db, today).includes(KEY));
});

test('rule 43 (R11 N1) - the operator still reads the fixed sentence, with a label for the new anchor', () => {
  const when = templateWhen({ stableKey: KEY, anchor: 'datesTaken', dayOffset: 0 });
  assert.equal(when.editable, false);
  assert.equal(when.label, 'Quand les dates sont prises');
  assert.equal(when.anchorLabel, 'la prise des dates');
});
