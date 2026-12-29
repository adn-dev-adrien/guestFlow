// specs/guest-app/guest-app-party-and-beds.md rules 12, 18-19, 22, 24, 27, 29 — the pure side of the bed plan: counters per bed type, the extra beds rule, the server's judgement of an
// assignment, the suggestion, the freeze at D-3 and the plan hash.
const test = require('node:test');
const assert = require('node:assert/strict');
const bedPlan = require('../bedPlan');
const words = require('../bedPlanWords');

let n = 0;
const ids = () => { n += 1; return `x${n}`; };
// La Granja's plan (rule 14).
const granja = () => bedPlan.validatePlan({
  floors: [
    { id: 'f1', name: '1er étage', rooms: [
      { id: 'marron', name: 'Chambre Marron', cots: 1, beds: [{ id: 'm1', type: 'double' }] },
      { id: 'verte', name: 'Chambre Verte', cots: 2, beds: [{ id: 'v1', type: 'double' }, { id: 'v2', type: 'bunk' }] },
      { id: 'rose', name: 'Chambre Rose', cots: 1, beds: [{ id: 'r1', type: 'double' }, { id: 'r2', type: 'single' }] },
    ] },
    { id: 'f2', name: 'Grenier', rooms: [
      { id: 'grenier', name: 'Chambre du grenier', cots: 0, beds: [{ id: 'g1', type: 'double' }] },
      { id: 'dortoir', name: 'Dortoir', cots: 0, beds: [{ id: 'd1', type: 'single' }, { id: 'd2', type: 'single' }, { id: 'd3', type: 'single' }, { id: 'e1', type: 'extra' }, { id: 'e2', type: 'extra' }] },
    ] },
  ],
}, 'bedPlan', ids).value;
const check = (beds, cots = {}, party = { travellers: 8, babyBeds: 0 }) => bedPlan.checkAssignment(granja(), { beds, cots }, party);

test('rule 12: an occupied double is one double, a single or extra bed one single, a bunk one single per occupied place', () => {
  const plan = granja();
  assert.deepEqual(bedPlan.countersOf(plan, { m1: 2, v1: 2, v2: 2, r2: 1, e1: 1 }), { singleBeds: 4, doubleBeds: 2 });
  assert.deepEqual(bedPlan.countersOf(plan, { v2: 1 }), { singleBeds: 1, doubleBeds: 0 });
  assert.deepEqual(bedPlan.countersOf(plan, {}), { singleBeds: 0, doubleBeds: 0 });
});

test('rule 11: a plan holds stable ids (kept when named, generated when not) and refuses what is out of the closed catalogue', () => {
  const kept = bedPlan.validatePlan({ floors: [{ id: 'keep', name: ' RDC ', rooms: [{ name: 'A', beds: [{ type: 'extra' }, { type: 'single', extra: true }] }] }] }, 'bedPlan', () => 'gen');
  assert.equal(kept.value.floors[0].id, 'keep');
  assert.equal(kept.value.floors[0].name, 'RDC');
  assert.deepEqual(kept.value.floors[0].rooms[0].beds.map((b) => [b.type, b.extra]), [['extra', true], ['single', true]]);
  assert.equal(bedPlan.validatePlan(null).value, null);
  assert.equal(bedPlan.validatePlan({ floors: [] }).value, null);
  const bad = bedPlan.validatePlan({ floors: [{ name: '', rooms: [{ name: 'A', cots: 4, beds: [{ type: 'hammock' }] }] }, { name: 'Grenier', rooms: [] }] });
  assert.deepEqual(Object.keys(bad.errors).sort(), ['bedPlan.floors.0.name', 'bedPlan.floors.0.rooms.0.beds.0.type', 'bedPlan.floors.0.rooms.0.cots']);
});

test('rule 19: extra beds are needed only when the travellers left outnumber the places of the regular beds entirely free — a double held by one counts as taken', () => {
  const plan = granja();
  // 14 regular places. 8 travellers, none placed: no extra bed.
  assert.equal(bedPlan.appointNeeded(plan, {}, 8), false);
  // 15 travellers: one more than the regular places.
  assert.equal(bedPlan.appointNeeded(plan, {}, 15), true);
  // 13 travellers, a double taken by one person: 12 still to place, 12 places entirely free — enough; with 14 travellers one is left over.
  assert.equal(bedPlan.appointNeeded(plan, { m1: 1 }, 13), false);
  assert.equal(bedPlan.appointNeeded(plan, { m1: 1 }, 14), true);
  // Two doubles each held by one: 12 still to place, 10 places entirely free.
  assert.equal(bedPlan.appointNeeded(plan, { m1: 1, v1: 1 }, 14), true);
});

test('rule 24: the server judges occupancy, the total, the extra beds, the cots — and tells a plan that moved', () => {
  assert.deepEqual(check({ m1: 2, v1: 2, v2: 2, r1: 2 }).beds, { m1: 2, v1: 2, v2: 2, r1: 2 });
  assert.equal(check({ m1: 3, v1: 2, v2: 2, r1: 1 }).reason, 'places');
  assert.equal(check({ m1: 2, v1: 2, v2: 2 }).reason, 'total');
  assert.equal(check({ m1: 2, v1: 2, v2: 2, r1: 2, d1: 1 }).reason, 'total');
  assert.equal(check({ m1: 'a' }).reason, 'shape');
  assert.equal(check({ gone: 2 }).refusal, 'planChanged');
  // Extra beds while regular beds are entirely free: refused.
  assert.equal(check({ m1: 2, v1: 2, v2: 2, e1: 1, e2: 1 }).reason, 'appoint');
  // 15 persons need an extra bed once every regular place is taken.
  const full = { m1: 2, v1: 2, v2: 2, r1: 2, r2: 1, g1: 2, d1: 1, d2: 1, d3: 1, e1: 1 };
  assert.equal(check(full, {}, { travellers: 15, babyBeds: 0 }).beds.e1, 1);
  // An extra bed holding someone while regular places are still entirely free: refused.
  assert.equal(check({ m1: 2, v1: 2, v2: 1, r2: 1, e1: 1, e2: 1 }, {}, { travellers: 8, babyBeds: 0 }).reason, 'appoint');
});

test('rule 21: the cots placed equal the stay\'s and stay within each room\'s maximum', () => {
  const beds = { m1: 2, v1: 2, v2: 2, r1: 2 };
  assert.deepEqual(check(beds, { verte: 2 }, { travellers: 8, babyBeds: 2 }).cots, { verte: 2 });
  assert.equal(check(beds, { verte: 3 }, { travellers: 8, babyBeds: 3 }).reason, 'cots');
  assert.equal(check(beds, { verte: 1 }, { travellers: 8, babyBeds: 2 }).reason, 'cots');
  assert.equal(check(beds, { grenier: 1 }, { travellers: 8, babyBeds: 1 }).reason, 'cots');
});

test('rule 22: the suggestion fills the regular beds first (doubles by two, never one person in a double, bunks, singles), the extra beds last, the cots in plan order', () => {
  const plan = granja();
  assert.deepEqual(bedPlan.suggest(plan, 5, 0).beds, { m1: 2, v1: 2, v2: 1 });
  const long = bedPlan.suggest(plan, 15, 2);
  assert.equal(long.beds.e1, 1);
  assert.equal(bedPlan.checkAssignment(plan, long, { travellers: 15, babyBeds: 2 }).beds.e1, 1, 'the suggestion is itself valid');
  assert.deepEqual(long.cots, { marron: 1, verte: 1 });
});

test('rule 27: the beds close at the end of the day three days before the arrival (Europe/Paris)', () => {
  assert.equal(bedPlan.lastOpenDay('2020-12-27'), '2020-12-24');
  assert.equal(bedPlan.isFrozen('2020-12-27', new Date('2020-12-24T22:58:00Z')), false, '23:58 in Paris on the 24th is still open');
  assert.equal(bedPlan.isFrozen('2020-12-27', new Date('2020-12-24T23:01:00Z')), true, 'after midnight Paris the beds are closed');
  assert.equal(bedPlan.isFrozen('2020-12-27', new Date('2020-12-20T10:00:00Z')), false);
});

test('rule 29: the hash follows the structure of the plan, not its names', () => {
  const plan = granja();
  const renamed = JSON.parse(JSON.stringify(plan));
  renamed.floors[0].rooms[0].name = 'Chambre Bleue';
  assert.equal(bedPlan.planHash(renamed), bedPlan.planHash(plan));
  const retyped = JSON.parse(JSON.stringify(plan));
  retyped.floors[0].rooms[0].beds[0].type = 'single';
  assert.notEqual(bedPlan.planHash(retyped), bedPlan.planHash(plan));
});

test('rule 30: one line per room — « lit double ×2, superposés ×2, lit bébé ×1 »', () => {
  const plan = granja();
  const given = { rooms: bedPlan.roomsOf(plan), beds: bedPlan.bedsOf(plan), occ: { v1: 2, v2: 2, e1: 1 }, cots: { verte: 1 } };
  assert.deepEqual(words.lines(given), [
    { roomId: 'verte', room: 'Chambre Verte', text: 'lit double ×2, superposés ×2, lit bébé ×1' },
    { roomId: 'dortoir', room: 'Dortoir', text: 'lit d’appoint ×1' },
  ]);
});
