// specs/guest-app/guest-bath-session-move.md rules 3, 8 — what a moved session leaves behind: a heating record never holds another session, a « Démarrer » tick
// follows the session it belongs to.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const createArrivalTimesModel = require('../models/arrivalTimesModel');
const sdk = require('../../sdk');

const lock = sdk.coreModule('sessionMoveLock');
const DAY = '2099-07-07';

function model() {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE guest_bath_shifts (reservationId INTEGER, resourceId INTEGER, date TEXT, originalStart TEXT, currentStart TEXT)');
  return createArrivalTimesModel(db);
}

test('rule 3 — a heating record whose session is gone is dropped; a free move onto its hour drops it too', () => {
  const shifts = model();
  shifts.recordMove(1, { resourceId: 2, date: DAY, start: '17:00', to: '18:00', heating: true });
  shifts.pruneShifts(1, 2, [{ date: DAY, start: '18:00' }]);
  assert.equal(shifts.hasShift(1, 2, DAY, '18:00'), true, 'its session is still there');
  shifts.recordMove(1, { resourceId: 2, date: '2099-07-08', start: '10:00', toDate: DAY, to: '18:00' });
  assert.equal(shifts.hasShift(1, 2, DAY, '18:00'), false);
  shifts.recordMove(1, { resourceId: 2, date: DAY, start: '17:00', to: '18:00', heating: true });
  shifts.pruneShifts(1, 2, [{ date: DAY, start: '20:00' }]);
  assert.equal(shifts.hasShift(1, 2, DAY, '18:00'), false);
});

test('rule 8 — a posted tick names the session it comes from, and a session without one gives none', () => {
  const next = [{ date: DAY, start: '21:00', ignitionDone: true }, { date: DAY, start: '19:00' }];
  lock.settleTicks([{ resourceId: 1, sessions: next }], { storedOf: () => [{ date: DAY, start: '18:00', ignitionDone: true }, { date: DAY, start: '20:00' }] });
  assert.deepEqual(next.map((s) => Boolean(s.ignitionDone)), [true, false]);
  const stray = [{ date: DAY, start: '19:00', ignitionDone: true }];
  lock.settleTicks([{ resourceId: 1, sessions: stray }], { storedOf: () => [{ date: DAY, start: '18:00' }] });
  assert.equal(stray[0].ignitionDone, undefined);
});
