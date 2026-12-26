// specs/guest-app/guest-app-party-and-beds.md rules 11, 17, 22, 24, 28 — the pure side of the amendment of 2026-12-26: a double always holds two (but for a lodging with a single person
// to place), the suggestion keeps what is placed and fills only the free beds for the travellers still missing, the annotations of a room and of a bed.
const test = require('node:test');
const assert = require('node:assert/strict');
const bedPlan = require('../bedPlan');

const plan = () => bedPlan.validatePlan({
  floors: [{ id: 'f1', name: 'Étage', rooms: [
    { id: 'a', name: 'A', cots: 1, note: '  Lit bébé non adapté au grenier ', beds: [{ id: 'a1', type: 'double', note: 'Matelas ferme' }, { id: 'a2', type: 'bunk' }] },
    { id: 'b', name: 'B', cots: 1, beds: [{ id: 'b1', type: 'double' }, { id: 'b2', type: 'single' }, { id: 'b3', type: 'extra' }] },
  ] }],
}).value;
const check = (beds, party, cots = {}) => bedPlan.checkAssignment(plan(), { beds, cots }, { babyBeds: 0, ...party });

test('rule 17, 24: a double holding one person is refused — except in a lodging with a single person to place', () => {
  assert.equal(check({ a1: 1, a2: 2 }, { travellers: 3 }).reason, 'double');
  assert.deepEqual(check({ a1: 2, a2: 1 }, { travellers: 3 }).beds, { a1: 2, a2: 1 });
  assert.deepEqual(check({ b1: 1 }, { travellers: 1 }).beds, { b1: 1 });
  assert.equal(bedPlan.doubleHoldsOne(1), true);
  assert.equal(bedPlan.doubleHoldsOne(2), false);
});

test('rule 17: a bunk holds 1 or 2, a single or an extra bed 1', () => {
  assert.deepEqual(check({ a1: 2, a2: 1 }, { travellers: 3 }).beds.a2, 1);
  assert.deepEqual(check({ a1: 2, a2: 2 }, { travellers: 4 }).beds.a2, 2);
  assert.equal(check({ b2: 2 }, { travellers: 2 }).reason, 'places');
});

test('rules 22, 28: the suggestion keeps what is placed and fills only the free beds, never one person in a double', () => {
  const kept = bedPlan.suggest(plan(), 5, 0, { beds: { a1: 2 }, cots: {} });
  assert.deepEqual(kept.beds, { a1: 2, b1: 2, a2: 1 });
  assert.equal(bedPlan.checkAssignment(plan(), { beds: kept.beds, cots: kept.cots }, { travellers: 5, babyBeds: 0 }).beds.a1, 2);
  // 3 left with one double and a single free: the double takes 2, the bunk 1 — not one person in the double.
  assert.deepEqual(bedPlan.suggest(plan(), 3, 0).beds, { a1: 2, a2: 1 });
  // Only doubles free and one traveller left: left unplaced (the guest picks a single or asks for more beds).
  const onlyDoubles = bedPlan.validatePlan({ floors: [{ id: 'f', name: 'F', rooms: [{ id: 'r', name: 'R', cots: 0, beds: [{ id: 'd', type: 'double' }] }] }] }).value;
  assert.deepEqual(bedPlan.suggest(onlyDoubles, 3, 0, { beds: { d: 2 } }).beds, { d: 2 });
  assert.deepEqual(bedPlan.suggest(onlyDoubles, 1, 0).beds, { d: 1 }, 'a single person to place may take a double');
});

test('rule 28: the suggestion adds the cots still missing and keeps the ones placed', () => {
  assert.deepEqual(bedPlan.suggest(plan(), 2, 2, { beds: {}, cots: { a: 1 } }).cots, { a: 1, b: 1 });
});

test('rule 11: an annotation of a room and of a bed is trimmed, kept up to 120 characters, shown on the bed list; an empty one is dropped', () => {
  const p = plan();
  assert.equal(p.floors[0].rooms[0].note, 'Lit bébé non adapté au grenier');
  assert.equal(p.floors[0].rooms[0].beds[0].note, 'Matelas ferme');
  assert.equal('note' in p.floors[0].rooms[1], false);
  assert.equal(bedPlan.bedsOf(p).find((b) => b.id === 'a1').note, 'Matelas ferme');
  const long = bedPlan.validatePlan({ floors: [{ name: 'F', rooms: [{ name: 'R', note: 'x'.repeat(121), beds: [{ type: 'single', note: 'y'.repeat(121) }] }] }] });
  assert.deepEqual(Object.keys(long.errors).sort(), ['bedPlan.floors.0.rooms.0.beds.0.note', 'bedPlan.floors.0.rooms.0.note']);
});

test('rule 29: an annotation never changes what an assignment stands on', () => {
  const noted = plan();
  const bare = JSON.parse(JSON.stringify(noted));
  delete bare.floors[0].rooms[0].note;
  delete bare.floors[0].rooms[0].beds[0].note;
  assert.equal(bedPlan.planHash(noted), bedPlan.planHash(bare));
});
