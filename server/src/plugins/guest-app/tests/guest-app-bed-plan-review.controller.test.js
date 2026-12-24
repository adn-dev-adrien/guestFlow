// specs/guest-app/guest-app-party-and-beds.md rules 20-24, 2 — the review fixes of the beds: a surplus of cots booked beyond the plan's is installed by the staff (never placed,
// never blocks the validation), the counters and the assignment are written together, and a lodging with no capacity ceiling is bounded by the places of its plan.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PLAN, cotStock, db, getBeds, openBeds, putBeds, row,
} = require('./bedPlanFixtures');

async function withBeds(args, fn) {
  const ctx = await openBeds(args);
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
  }
}
const URL = '/public/v1/guest';

test('rule 22 — cots booked beyond the plan\'s: only what the plan holds is to be placed, the surplus is said, and the validation passes', () => withBeds({ adults: 8, babies: 5, babyBeds: 5 }, async (ctx) => {
  cotStock(10);
  db.prepare('UPDATE properties SET maxBabies = 6 WHERE id = ?').run(ctx.propertyId);
  const page = (await getBeds(ctx)).body.data;
  assert.deepEqual([page.babyBeds, page.cotsToPlace], [5, 4]);
  assert.equal(page.cotsSurplusSentence, '1 lit bébé sera installé par nos soins.');
  assert.equal(Object.values(page.suggestion.cots).reduce((a, n) => a + n, 0), 4);
  const refused = await putBeds(ctx, { beds: page.suggestion.beds, cots: { marron: 1, verte: 2, rose: 1, grenier: 1 }, message: '' });
  assert.equal(refused.status, 400, 'a cot placed where the plan has none');
  const done = await putBeds(ctx, { beds: page.suggestion.beds, cots: page.suggestion.cots, message: '' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
}));

test('rule 22 — no surplus when the plan holds every cot booked', () => withBeds({ adults: 8, babies: 2, babyBeds: 2 }, async (ctx) => {
  const page = (await getBeds(ctx)).body.data;
  assert.deepEqual([page.cotsToPlace, page.cotsSurplusSentence], [2, null]);
}));

test('rule 24 — the counters and the assignment are written together: a failure of the assignment leaves the counters as they were', () => withBeds({ adults: 8 }, async (ctx) => {
  const before = [row(ctx.stayId).singleBeds, row(ctx.stayId).doubleBeds];
  db.prepare("CREATE TRIGGER fail_bed_assignment BEFORE INSERT ON guest_bed_assignments BEGIN SELECT RAISE(ABORT, 'boom'); END").run();
  try {
    const res = await putBeds(ctx, { beds: { m1: 2, v1: 2, v2: 2, r1: 2 }, cots: {}, message: '' }).catch(() => null);
    assert.equal(res, null, 'the failure is an error, never an answer');
  } finally {
    db.prepare('DROP TRIGGER fail_bed_assignment').run();
  }
  assert.deepEqual([row(ctx.stayId).singleBeds, row(ctx.stayId).doubleBeds], before, 'the counters were rolled back');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_bed_assignments WHERE reservationId = ?').get(ctx.stayId).n, 0);
  assert.equal((await putBeds(ctx, { beds: { m1: 2, v1: 2, v2: 2, r1: 2 }, cots: {}, message: '' })).status, 200, 'and the next validation goes through');
}));

test('rule 2 — a lodging with no capacity ceiling is bounded by the places of its plan (regular and extra beds); without a plan, only the per-request limit', () => withBeds({ adults: 15 }, async (ctx) => {
  db.prepare('UPDATE properties SET maxGuests = 0 WHERE id = ?').run(ctx.propertyId);
  const places = PLAN.floors.flatMap((f) => f.rooms.flatMap((r) => r.beds)).reduce((a, b) => a + ({ double: 2, single: 1, bunk: 2, extra: 1 })[b.type], 0);
  assert.equal(places, 16);
  const page = await ctx.call('GET', `${URL}/party`);
  assert.equal(page.body.data.left.guests, 1);
  const over = await ctx.call('POST', `${URL}/party/quote`, { add: { adults: 2 } });
  assert.deepEqual([over.status, over.body.error.code], [409, 'PARTY_OVER_CAPACITY']);
  const fits = await ctx.call('POST', `${URL}/party/quote`, { add: { adults: 1 } });
  assert.equal(fits.status, 200, JSON.stringify(fits.body));
  require('../models/lodgingsModel')(db).save(ctx.propertyId, { bedPlan: null });
  const free = await ctx.call('POST', `${URL}/party/quote`, { add: { adults: 3 } });
  assert.equal(free.status, 200, 'no plan, no ceiling: nothing bounds it but the request limit');
  assert.equal((await ctx.call('GET', `${URL}/party`)).body.data.left.guests, null);
}));
