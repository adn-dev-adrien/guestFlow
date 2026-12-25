// specs/pricing/closures-absences-split.md rule 15 (rule 13 made true, 2026-12-25): the conflicts read answers the refusal a save would give.
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');

const absencesModel = require('../domains/calendar/models/operatorAbsencesModel');
const { buildController } = require('../domains/calendar/controllers/operatorAbsencesController');
const { testDb, property } = require('./testDb');

const NOW = new Date('2026-12-24T12:00:00+01:00'); // date-literal-ok: the suite runs on its own clock

function setup() {
  const db = testDb();
  property(db, { id: 1 });
  const model = absencesModel.create(db);
  return { model, controller: buildController({ model, impactOf: () => ({ sessions: [], orders: [] }), now: () => NOW }) };
}

function call(handler, { params = {}, body = {}, query = {} } = {}) {
  const res = {
    statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; },
  };
  handler({ params, body, query }, res);
  return res;
}

const evening = { startAt: '2026-12-25T18:00', endAt: '2026-12-25T23:00' }; // date-literal-ok: the suite's own clock

test('rule 13 — a free future range has no refusal', () => {
  const { controller } = setup();
  assert.equal(call(controller.conflicts, { query: evening }).body.refusal, '');
});

test('rule 13 — a period already over and an overlap are named in the read', () => {
  const { controller, model } = setup();
  assert.equal(call(controller.conflicts, { query: { startAt: '2026-12-01T18:00', endAt: '2026-12-01T20:00' } }).body.refusal, 'La fin doit être dans le futur.'); // date-literal-ok: the suite's own clock
  model.insert({ label: 'A', ...evening });
  const found = call(controller.conflicts, { query: { startAt: '2026-12-25T22:00', endAt: '2026-12-26T01:00' } }).body; // date-literal-ok: the suite's own clock
  assert.equal(found.refusal, 'Cette période chevauche déjà une absence.');
});

test('rule 13 — the absence being edited does not overlap itself, and its untouched past range is not refused', () => {
  const { controller, model } = setup();
  const { id } = model.insert({ label: 'A', ...evening });
  assert.equal(call(controller.conflicts, { query: { ...evening, excludeId: String(id) } }).body.refusal, '');
  const past = model.insert({ label: 'B', startAt: '2026-12-01T18:00', endAt: '2026-12-01T20:00' }); // date-literal-ok: the suite's own clock
  const read = call(controller.conflicts, { query: { startAt: '2026-12-01T18:00', endAt: '2026-12-01T20:00', excludeId: String(past.id) } }).body; // date-literal-ok: the suite's own clock
  assert.equal(read.refusal, '');
});
