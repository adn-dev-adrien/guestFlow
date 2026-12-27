// specs/guest-app/guest-app-party-and-beds.md rules 11, 17, 22, 24, 28 — « Couchages » through the guest API after the amendment of 2026-12-26: a double holds two, the draft is completed
// for the travellers still missing without touching what is placed, the annotations reach the page.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PLAN, db, getBeds, openBeds, putBeds,
} = require('./bedPlanFixtures');

async function withBeds(args, fn) {
  const ctx = await openBeds(args);
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
  }
}
const suggest = (ctx, body) => ctx.call('POST', '/public/v1/guest/beds/suggest', body);

test('rule 17, 24: a double holding one person is refused BEDS_INVALID, nothing stored', () => withBeds({ adults: 8 }, async (ctx) => {
  const res = await putBeds(ctx, { beds: { m1: 1, v1: 2, v2: 2, r1: 2, r2: 1 }, cots: {}, message: '' });
  assert.deepEqual([res.status, res.body.error.code, res.body.error.message], [400, 'BEDS_INVALID', 'Un lit double accueille 2 personnes.']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_bed_assignments WHERE reservationId = ?').get(ctx.stayId).n, 0);
}));

test('rule 17: a stay of a single person may take a double', () => withBeds({ adults: 1 }, async (ctx) => {
  const page = (await getBeds(ctx)).body.data;
  assert.equal(page.doubleHoldsOne, true);
  assert.equal((await putBeds(ctx, { beds: { m1: 1 }, cots: {}, message: '' })).status, 200);
}));

test('rules 22, 28: the draft is completed for the travellers missing — what is placed stays, only free beds are filled', () => withBeds({ adults: 6 }, async (ctx) => {
  const res = await suggest(ctx, { beds: { v1: 2 }, cots: {} });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.beds, { v1: 2, m1: 2, r1: 2 });
  const filled = await putBeds(ctx, { beds: res.body.data.beds, cots: res.body.data.cots, message: '' });
  assert.equal(filled.status, 200, JSON.stringify(filled.body));
  // Two travellers added later: the stored assignment is the base of the next suggestion.
  db.prepare('UPDATE reservations SET adults = 8 WHERE id = ?').run(ctx.stayId);
  const page = (await getBeds(ctx)).body.data;
  assert.deepEqual(page.assignment.beds, { v1: 2, m1: 2, r1: 2 });
  assert.deepEqual(page.suggestion.beds, { v1: 2, m1: 2, r1: 2, g1: 2 });
}));

test('rule 28: a draft that names a bed the plan does not hold, or a malformed one, is not completed', () => withBeds({ adults: 4 }, async (ctx) => {
  assert.equal((await suggest(ctx, { beds: { gone: 2 }, cots: {} })).status, 400);
  assert.equal((await suggest(ctx, { beds: { m1: 'x' }, cots: {} })).status, 400);
  assert.equal((await suggest(ctx, { cots: {} })).status, 400);
}));

test('rule 11: the annotations of a room and of a bed are on the page', () => {
  const plan = JSON.parse(JSON.stringify(PLAN));
  plan.floors[1].rooms[0].note = 'Lit bébé non adapté au grenier';
  plan.floors[0].rooms[1].beds[1].note = 'Lit du haut à partir de 6 ans';
  return withBeds({ plan }, async (ctx) => {
    const page = (await getBeds(ctx)).body.data;
    assert.equal(page.floors[1].rooms[0].note, 'Lit bébé non adapté au grenier');
    assert.equal(page.floors[0].rooms[1].beds[1].note, 'Lit du haut à partir de 6 ans');
    assert.equal(page.floors[0].rooms[0].note, null);
  });
});
