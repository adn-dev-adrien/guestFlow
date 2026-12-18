// specs/platforms/ical-cancellation-approval.md rule 16 (audit R2 E) — the booking-pace ledger row is written
// only when the stay is really deleted: a kept (cancelled) stay is already counted as a cancelled row.
const test = require('node:test');
const assert = require('node:assert/strict');

const icalCancellationModel = require('../domains/calendar/models/icalCancellationModel');
const { testDb, insertRow, property, client, reservation } = require('./testDb');

function seed({ paid }) {
  const db = testDb();
  property(db, { id: 1, name: 'Gite' });
  client(db, { id: 1, firstName: 'Jean', lastName: 'Dupont' });
  insertRow(db, 'ical_sources', { id: 1, propertyId: 1, name: 'Airbnb', url: 'http://x.test/a.ics', platformKey: 'airbnb', platformLabel: 'Airbnb' });
  const stay = reservation(db, {
    kind: 'reservation', propertyId: 1, clientId: 1, startDate: '2099-06-01', endDate: '2099-06-04', platform: 'Airbnb', sourceType: 'ical',
    sourceIcalSourceId: 1, finalPrice: 300, balancePaid: paid ? 1 : 0,
  });
  const alert = insertRow(db, 'ical_cancellation_alerts', { reservationId: stay, sourceId: 1, eventUid: 'E1' });
  return { db, stay, alert };
}
const ledger = (db) => db.prepare('SELECT COUNT(*) c FROM booking_pace_cancellations').get().c;

test('rule 16 — approving the cancellation of a stay that carries money writes no pace ledger row', () => {
  const { db, alert } = seed({ paid: true });
  const result = icalCancellationModel.buildModel(db).approve(alert);
  assert.equal(result.outcome, 'approved_kept');
  assert.equal(ledger(db), 0);
});

test('rule 16 — approving the cancellation of a stay with no money still writes its ledger row', () => {
  const { db, alert } = seed({ paid: false });
  const result = icalCancellationModel.buildModel(db).approve(alert);
  assert.equal(result.outcome, 'approved');
  assert.equal(ledger(db), 1);
});
