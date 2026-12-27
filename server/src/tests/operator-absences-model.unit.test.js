// Also proves specs/pricing/establishment-closures.md rule 23.
// specs/pricing/hourly-absences.md rules 1, 3, 4, 15 — the absences' storage, what blocks a session, and the endpoints' refusals.
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const absencesModel = require('../domains/calendar/models/operatorAbsencesModel');
const { buildController } = require('../domains/calendar/controllers/operatorAbsencesController');
const { periodLabel } = require('../domains/calendar/utils/operatorAbsenceRules');
const { testDb, property } = require('./testDb');

const NOW = new Date('2026-12-24T12:00:00+01:00'); // date-literal-ok: the suite runs on its own clock

function setup(impactOf = () => ({ sessions: [], orders: [] })) {
  const db = testDb();
  property(db, { id: 1 });
  const model = absencesModel.create(db);
  return { db, model, controller: buildController({ model, impactOf, now: () => NOW }) };
}

function call(handler, { params = {}, body = {}, query = {} } = {}) {
  const res = {
    statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; },
  };
  handler({ params, body, query }, res);
  return res;
}

const evening = { label: 'dîner dehors', startAt: '2026-12-25T18:00', endAt: '2026-12-25T23:00' }; // date-literal-ok: the suite's own clock

test('rule 1 — a saved absence is listed with its period, the label capitalised and « Absence » by default', () => {
  const { controller } = setup();
  assert.equal(call(controller.create, { body: evening }).statusCode, 200);
  assert.equal(call(controller.create, { body: { startAt: '2026-12-26T22:00', endAt: '2026-12-28T08:30' } }).statusCode, 200); // date-literal-ok: the suite's own clock
  const [first, second] = call(controller.list).body;
  assert.deepEqual([first.label, first.periodLabel, first.status], ['Dîner dehors', 'ven. 25 déc. 18 h → 23 h', 'upcoming']);
  assert.deepEqual([second.label, second.periodLabel], ['Absence', 'sam. 26 déc. 22 h → lun. 28 déc. 8 h 30']);
});

test('the period says the year of a date outside the present one', () => {
  assert.match(periodLabel({ startAt: '2027-01-02T10:00', endAt: '2027-01-02T12:00' }, '2026-12-24'), /2027/); // date-literal-ok: the suite's own clock
});

test('rule 1 — refused: missing or unreal moments, an end before the start, an end in the past', () => {
  const { controller } = setup();
  const refused = (body) => {
    const res = call(controller.create, { body });
    assert.deepEqual([res.statusCode, res.body.code], [400, 'INVALID_RANGE'], JSON.stringify(body));
    return res.body.error;
  };
  refused({});
  refused({ startAt: '2026-12-25T25:00', endAt: '2026-12-25T23:00' }); // date-literal-ok: the suite's own clock
  refused({ startAt: '2026-02-30T10:00', endAt: '2026-12-25T23:00' }); // date-literal-ok: the suite's own clock
  refused({ startAt: '2026-12-25T23:00', endAt: '2026-12-25T23:00' }); // date-literal-ok: the suite's own clock
  assert.equal(refused({ startAt: '2026-12-24T08:00', endAt: '2026-12-24T11:00' }), 'La fin doit être dans le futur.'); // date-literal-ok: the suite's own clock
  const label = call(controller.create, { body: { ...evening, label: ['x'] } });
  assert.deepEqual([label.statusCode, label.body.code], [400, 'INVALID_LABEL']);
});

test('rule 3 — two absences may not overlap (409); touching ones may, and an absence never overlaps itself', () => {
  const { controller } = setup();
  const { id } = call(controller.create, { body: evening }).body;
  const overlap = call(controller.create, { body: { startAt: '2026-12-25T22:00', endAt: '2026-12-26T01:00' } }); // date-literal-ok: the suite's own clock
  assert.deepEqual([overlap.statusCode, overlap.body.code], [409, 'ABSENCE_OVERLAP']);
  assert.equal(call(controller.create, { body: { startAt: '2026-12-25T23:00', endAt: '2026-12-26T01:00' } }).statusCode, 200); // date-literal-ok: the suite's own clock
  assert.equal(call(controller.update, { params: { id }, body: { ...evening, startAt: '2026-12-25T17:00' } }).statusCode, 200); // date-literal-ok: the suite's own clock
});

test('rule 4 — a past absence keeps its times when renamed, but cannot be moved within the past; unknown ids are 404', () => {
  const { model, controller } = setup();
  const past = { startAt: '2026-12-01T18:00', endAt: '2026-12-01T20:00' }; // date-literal-ok: the suite's own clock
  const { id } = model.insert({ label: 'Hier', ...past });
  assert.equal(call(controller.list).body[0].status, 'past');
  assert.equal(call(controller.update, { params: { id }, body: { label: 'Avant', ...past } }).statusCode, 200);
  assert.equal(call(controller.update, { params: { id }, body: { label: 'Avant', ...past, endAt: '2026-12-01T21:00' } }).statusCode, 400); // date-literal-ok: the suite's own clock
  assert.equal(call(controller.update, { params: { id: 999 }, body: evening }).statusCode, 404);
  assert.equal(call(controller.delete, { params: { id } }).statusCode, 200);
  assert.equal(call(controller.delete, { params: { id } }).statusCode, 404);
});

test('rule 15 — a closure of every lodging blocks from its start date 00:00 to its end date 00:00; a lodging’s own does not', () => {
  const { db, model } = setup();
  const closure = db.prepare('INSERT INTO establishment_closures (propertyId, label, startDate, endDate) VALUES (?, ?, ?, ?)');
  closure.run(null, 'Congés', '2026-12-30', '2027-01-02'); // date-literal-ok: the suite's own clock
  closure.run(1, 'Travaux', '2026-12-30', '2027-01-02'); // date-literal-ok: the suite's own clock
  model.insert(evening);
  assert.deepEqual(model.blockingRanges({ from: '2026-12-24', to: '2027-01-01' }), [ // date-literal-ok: the suite's own clock
    { startAt: evening.startAt, endAt: evening.endAt },
    { startAt: '2026-12-30T00:00', endAt: '2027-01-02T00:00' }, // date-literal-ok: the suite's own clock
  ]);
  assert.deepEqual(model.blockingRanges({ from: '2027-03-01', to: '2027-03-02' }), [], 'long over'); // date-literal-ok: the suite's own clock
});

test('rule 16 — the conflicts read asks what is booked in the range, a past one included, and refuses a non-range', () => {
  const asked = [];
  const { controller } = setup((range) => { asked.push(range); return { sessions: [], orders: [] }; });
  const range = { startAt: '2026-12-01T18:00', endAt: '2026-12-01T20:00' }; // date-literal-ok: the suite's own clock
  assert.deepEqual(call(controller.conflicts, { query: range }).body, { sessions: [], orders: [], titles: {}, effects: ['Nuits : toujours réservables.'], refusal: 'La fin doit être dans le futur.' });
  assert.deepEqual(asked, [range]);
  assert.equal(call(controller.conflicts, { query: { startAt: range.endAt, endAt: range.startAt } }).statusCode, 400);
});

test('rule 16 — with no plugin loaded, the port answers empty lists', () => {
  assert.deepEqual(require('../domains/calendar/ports/absenceImpact').impactOf({}), { sessions: [], orders: [], effects: [] });
});
