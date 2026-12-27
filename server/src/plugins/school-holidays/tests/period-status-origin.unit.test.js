// specs/pricing/closures-absences-split.md rule 6 — the state of a school holiday today and where its dates come from.
const test = require('node:test');
const assert = require('node:assert/strict');

const { periodStatus, periodOrigin, zoneLabels } = require('../periodView');

const row = (a, b, c) => ({
  zoneA_start: a && a[0], zoneA_end: a && a[1], zoneB_start: b && b[0], zoneB_end: b && b[1], zoneC_start: c && c[0], zoneC_end: c && c[1],
});
const TODAY = '2027-02-15'; // date-literal-ok: the suite's own clock

test('rule 6 — upcoming until the first zone leaves, current through the last day off of the last zone, then past', () => {
  assert.equal(periodStatus(row(['2027-02-20', '2027-03-08']), TODAY), 'upcoming'); // date-literal-ok: the suite's own data, judged against its fixed TODAY
  assert.equal(periodStatus(row(['2027-02-06', '2027-02-22'], ['2027-02-20', '2027-03-08']), TODAY), 'current', 'one zone back is not enough'); // date-literal-ok: the suite's own data, judged against its fixed TODAY
  assert.equal(periodStatus(row(['2027-02-06', '2027-02-15'], ['2027-02-13', '2027-02-15']), TODAY), 'current', 'its last day off is today'); // date-literal-ok: the suite's own data, judged against its fixed TODAY
  assert.equal(periodStatus(row(['2027-02-06', '2027-02-14'], ['2027-02-13', '2027-02-14']), TODAY), 'past', 'its last day off was yesterday'); // date-literal-ok: the suite's own data, judged against its fixed TODAY
  assert.equal(periodStatus(row(null, null, ['2027-02-13', '2027-03-01']), TODAY), 'current', 'a single zone is enough'); // date-literal-ok: the suite's own data, judged against its fixed TODAY
});

test('rule 6 — origin: official, edited by hand after the import, or added by hand', () => {
  assert.equal(periodOrigin({ externalRef: 'ref', isLocked: 0 }), 'official');
  assert.equal(periodOrigin({ externalRef: 'ref', isLocked: 1 }), 'locked');
  assert.equal(periodOrigin({ externalRef: null, isLocked: 0 }), 'manual');
});

// specs/pricing/closures-absences-split.md rule 17.
test('rule 8 — each zone reads from its first day to its last day off, both included; a year only when it is not the present one; a single day once', () => {
  assert.deepEqual(zoneLabels(row(['2027-01-02', '2027-01-17'], null, ['2027-02-13', '2027-02-28']), TODAY), { A: '2 janv. → 17 janv.', B: null, C: '13 févr. → 28 févr.' }); // date-literal-ok: the suite's own data, judged against its fixed TODAY
  assert.deepEqual(zoneLabels(row(['2026-12-19', '2027-01-03']), TODAY), { A: '19 déc. 2026 → 3 janv.', B: null, C: null }, 'a start in the previous year'); // date-literal-ok: the suite's own data, judged against its fixed TODAY
  assert.deepEqual(zoneLabels(row(['2027-12-18', '2028-01-02']), TODAY).A, '18 déc. → 2 janv. 2028', 'an end in the next year'); // date-literal-ok: the suite's own data, judged against its fixed TODAY
  assert.deepEqual(zoneLabels(row(['2028-07-03', '2028-07-03']), TODAY).A, '3 juil. 2028', 'a one-day entry, said once'); // date-literal-ok: the suite's own data, judged against its fixed TODAY
  assert.equal(zoneLabels(row(['2028-02-05', '2028-02-20']), TODAY).A, '5 févr. → 20 févr. 2028'); // date-literal-ok: the suite's own data, judged against its fixed TODAY
});
