// specs/emails/email-history-rolling-window.md rule 9 (2026-10-27 spec review): an e-mail written after the
// arrival — the J+1 of a long stay, a season e-mail — stays in the history (and is not purged) for the
// same 3 days as any other, counted from the day it was written.

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildModel } = require('../domains/emails/models/emailLogModel');
const { testDb, reservation } = require('./testDb');

function setup() {
  const db = testDb();
  const model = buildModel(db);
  // A 7-night stay: arrival 10/07, departure 17/07; its J+1 leaves on 18/07.
  reservation(db, { id: 1, startDate: '2027-07-10', endDate: '2027-07-17' });
  const add = (sentAt) => {
    const row = model.insert({ templateId: null, reservationId: 1, status: 'sent', renderedSubject: 'S', renderedBody: 'B' });
    db.prepare('UPDATE email_log SET sentAt = ? WHERE id = ?').run(sentAt, row.id);
    return row.id;
  };
  return { db, model, add };
}

test('a J+1 sent after a 7-night stay is in the history the day it leaves and for 3 days after', () => {
  const { model, add } = setup();
  const id = add('2027-07-18 06:00:00');
  for (const today of ['2027-07-18', '2027-07-21']) {
    assert.deepEqual(model.history({ today }).rows.map((r) => r.id), [id], today);
  }
  assert.equal(model.history({ today: '2027-07-22' }).total, 0);
});

test('the purge keeps the J+1 while it is current, then removes it; the J-7 still follows the arrival', () => {
  const { db, model, add } = setup();
  const j7 = add('2027-07-03 06:00:00');
  const j1 = add('2027-07-18 06:00:00');
  assert.equal(model.purgeRealizedStays('2027-07-18'), 1);
  assert.deepEqual(db.prepare('SELECT id FROM email_log').all().map((r) => r.id), [j1]);
  assert.ok(j7);
  assert.equal(model.purgeRealizedStays('2027-07-22'), 1);
});

test('a season e-mail written months after the stay is visible the day it is written', () => {
  const { model, add } = setup();
  const id = add('2027-11-15 07:00:00');
  assert.deepEqual(model.history({ today: '2027-11-15' }).rows.map((r) => r.id), [id]);
});
