// specs/pricing/closures-absences-split.md rules 6, 8, 12 — the state, the period in words and the dialog's effect lines the
// server gives the closures and absences lists, on the Paris day.
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  closureStatus, nightsOf, closurePeriodLabel, closureEffects,
} = require('../domains/calendar/utils/closureView');
const { absenceStatus, durationLabel } = require('../domains/calendar/utils/operatorAbsenceRules');
const { seedClosures, call } = require('./closureConflictsFixture');

const TODAY = '2026-12-25'; // date-literal-ok: the suite's own clock

test('rule 6 — a closure is upcoming until its first night, current until the day it reopens, then past', () => {
  const status = (startDate, endDate) => closureStatus({ startDate, endDate }, TODAY);
  assert.equal(status('2026-12-26', '2026-12-28'), 'upcoming'); // date-literal-ok: edges around the suite's own day
  assert.equal(status('2026-12-25', '2026-12-28'), 'current'); // date-literal-ok: edges around the suite's own day
  assert.equal(status('2026-12-20', '2026-12-26'), 'current'); // date-literal-ok: edges around the suite's own day
  assert.equal(status('2026-12-20', '2026-12-25'), 'past', 'reopening today: the last night was yesterday'); // date-literal-ok: edges around the suite's own day
});

test('rule 6 — an absence is upcoming, current while it holds the moment, past from its end', () => {
  const status = (startAt, endAt) => absenceStatus({ startAt, endAt }, '2026-12-25T14:00'); // date-literal-ok: the suite's own clock
  assert.equal(status('2026-12-25T15:00', '2026-12-25T18:00'), 'upcoming'); // date-literal-ok: edges around the suite's own moment
  assert.equal(status('2026-12-25T14:00', '2026-12-25T18:00'), 'current'); // date-literal-ok: edges around the suite's own moment
  assert.equal(status('2026-12-25T10:00', '2026-12-25T14:00'), 'past'); // date-literal-ok: edges around the suite's own moment
});

test('rule 8 — the closure period in words and its nights, the year said when it is not the present one', () => {
  const closure = { startDate: '2027-02-01', endDate: '2027-03-01' }; // date-literal-ok: the suite's own data
  assert.equal(closurePeriodLabel(closure, TODAY), 'du lun. 1 févr. au dim. 28 févr. 2027 inclus');
  assert.equal(nightsOf(closure), 28);
  assert.equal(closurePeriodLabel({ startDate: '2026-12-30', endDate: '2027-01-03' }, TODAY), 'du mer. 30 déc. au sam. 2 janv. 2027 inclus'); // date-literal-ok: the suite's own data
  assert.equal(closurePeriodLabel({ startDate: '2026-12-30', endDate: '2026-12-31' }, TODAY), 'mer. 30 déc.', 'a single night: its day'); // date-literal-ok: the suite's own data
});

// specs/pricing/closures-absences-split.md rule 17 — the duration is worded « durée … ».
test('rule 8 — the absence duration: hours under a day, days above', () => {
  const of = (startAt, endAt) => durationLabel({ startAt, endAt });
  assert.equal(of('2026-12-25T11:00', '2026-12-25T22:00'), 'durée 11 h'); // date-literal-ok: the suite's own data
  assert.equal(of('2026-12-25T11:00', '2026-12-25T13:30'), 'durée 2 h 30'); // date-literal-ok: the suite's own data
  assert.equal(of('2027-01-25T09:00', '2027-01-31T18:00'), 'durée 6,4 jours'); // date-literal-ok: the suite's own data
  assert.equal(of('2027-01-25T09:00', '2027-01-26T09:00'), 'durée 1 jour'); // date-literal-ok: the suite's own data
});

test('rule 12 — closure effect lines: nights and scope, the same lines for one lodging', () => {
  const range = { startDate: '2027-02-01', endDate: '2027-02-04' }; // date-literal-ok: the suite's own data
  assert.deepEqual(closureEffects(range, TODAY), [
    '3 nuits fermées, du lun. 1 févr. au mer. 3 févr. 2027 inclus, pour tous les logements.',
    'Bloquées sur le site, les plateformes et l’iCal dès l’enregistrement.',
  ]);
  const one = closureEffects({ ...range, propertyName: 'Tente' }, TODAY);
  assert.equal(one.length, 2);
  assert.match(one[0], /pour Tente\.$/);
});

test('rules 6, 8, 12 — the closures endpoints carry the state, the period, the nights and the effects', () => {
  const { db } = seedClosures();
  const { buildController } = require('../domains/calendar/controllers/establishmentClosuresController');
  const model = require('../domains/calendar/models/establishmentClosuresModel').create(db);
  const controller = buildController({ database: db, model, onPricingChanged: () => {}, now: () => new Date('2026-12-25T00:30:00+01:00') }); // date-literal-ok: Paris just after midnight
  model.insert({ propertyId: null, label: 'Hiver', startDate: '2026-12-20', endDate: '2026-12-25' }); // date-literal-ok: the suite's own data
  model.insert({ propertyId: 2, label: 'Travaux', startDate: '2027-03-08', endDate: '2027-03-13' }); // date-literal-ok: the suite's own data
  const [winter, works] = call(controller.list).body;
  assert.deepEqual([winter.status, winter.nights], ['past', 5]);
  assert.deepEqual([works.status, works.nights, works.periodLabel], ['upcoming', 5, 'du lun. 8 mars au ven. 12 mars 2027 inclus']);
  const read = call(controller.conflicts, { query: { propertyId: '2', startDate: '2027-03-08', endDate: '2027-03-13' } }).body; // date-literal-ok: the suite's own data
  assert.match(read.effects[0], /pour Tente\.$/);
  assert.equal(read.effects.length, 2);
});
