// specs/guest-app/guest-app-party-and-beds.md rules 40-42 — the three-sleeper bunk (places, linen counts, suggestion) and the floor name asked from two floors only.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  checkAssignment, countersOf, suggest, validatePlan,
} = require('../bedPlan');
const { lines } = require('../bedPlanWords');

const bed = (id, type) => ({ id, type, extra: false });
const room = (beds) => ({ id: 'r', name: 'Dortoir', cots: 0, beds });
const PLAN = { floors: [{ id: 'f', name: '', rooms: [room([bed('s', 'single'), bed('b2', 'bunk'), bed('b3', 'bunk3'), bed('d', 'double')])] }] };

test('a bunk of three takes 1 to 3 persons, each counted as one single; 4 is refused', () => {
  [1, 2, 3].forEach((n) => {
    assert.deepEqual(countersOf(PLAN, { b3: n }), { singleBeds: n, doubleBeds: 0 });
    assert.deepEqual(checkAssignment(PLAN, { beds: { b3: n }, cots: {} }, { travellers: n, babyBeds: 0 }), { beds: { b3: n }, cots: {} });
  });
  assert.equal(checkAssignment(PLAN, { beds: { b3: 4 }, cots: {} }, { travellers: 4, babyBeds: 0 }).reason, 'places');
});

test('the suggestion fills it after the doubles and before the bunk of two', () => {
  assert.deepEqual(suggest(PLAN, 5, 0).beds, { d: 2, b3: 3 });
  assert.deepEqual(suggest(PLAN, 8, 0).beds, {
    d: 2, b3: 3, b2: 2, s: 1,
  });
});

test('the fiche line names it', () => {
  assert.equal(lines({
    rooms: PLAN.floors[0].rooms, beds: PLAN.floors[0].rooms[0].beds.map((b) => ({ ...b, roomId: 'r' })), occ: { b3: 3 }, cots: {},
  })[0].text, 'superposés 3 couchages ×3');
});

test('a single floor needs no name and keeps one already typed; two floors need both', () => {
  const floor = (name) => ({ name, rooms: [{ name: 'A', beds: [{ type: 'bunk3' }] }] });
  assert.equal(validatePlan({ floors: [floor('')] }).value.floors[0].name, '');
  assert.equal(validatePlan({ floors: [floor('RDC')] }).value.floors[0].name, 'RDC');
  assert.deepEqual(Object.keys(validatePlan({ floors: [floor(''), floor('')] }).errors), ['bedPlan.floors.0.name', 'bedPlan.floors.1.name']);
});
