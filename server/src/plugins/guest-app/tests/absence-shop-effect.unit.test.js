// specs/pricing/closures-absences-split.md rule 12 — the shop's line of the absence dialog: from when the orders are delivered again.
const test = require('node:test');
const assert = require('node:assert/strict');

const { impactOf } = require('../absenceImpact');

const orders = { scheduledToDeliver: () => [] };
const WEEK = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((day) => [day, [{ from: '08:00', to: '19:00' }]]));
const schedule = { unconstrained: false, weekly: WEEK, exceptions: [], closures: [], absences: [] };
const effectOf = (range, sched = schedule) => impactOf(range, { orders, bookingOf: () => null, scheduleOf: () => sched }).effects;

test('rule 12 — the reopening is the end of the absence when the service is open then', () => {
  assert.deepEqual(effectOf({ startAt: '2027-01-25T09:00', endAt: '2027-01-31T14:00' }), // date-literal-ok: the suite's own data
    ['Boutique : commandes acceptées, livrées à partir du dim. 31 janv. à 14 h.']);
});

test('rule 12 — an end after the service closes reopens the next morning; no hours stored: the end itself', () => {
  assert.match(effectOf({ startAt: '2027-01-25T09:00', endAt: '2027-01-25T22:00' })[0], /mar\. 26 janv\. à 8 h\.$/); // date-literal-ok: the suite's own data
  assert.match(effectOf({ startAt: '2027-01-25T09:00', endAt: '2027-01-25T22:00' }, { ...schedule, unconstrained: true })[0], /lun\. 25 janv\. à 22 h\.$/); // date-literal-ok: the suite's own data
});

test('rule 12 — an absence being shortened is read at its typed dates, not its stored ones', () => {
  const stored = { ...schedule, absences: [{ id: 7, startAt: '2027-01-25T09:00', endAt: '2027-01-31T14:00' }] }; // date-literal-ok: the suite's own data
  assert.match(effectOf({ startAt: '2027-01-25T09:00', endAt: '2027-01-27T14:00', excludeId: 7 }, stored)[0], /mer\. 27 janv\. à 14 h\.$/); // date-literal-ok: the suite's own data
  assert.match(effectOf({ startAt: '2027-01-25T09:00', endAt: '2027-01-27T14:00' }, stored)[0], /dim\. 31 janv\. à 14 h\.$/, 'another absence still counts'); // date-literal-ok: the suite's own data
});
