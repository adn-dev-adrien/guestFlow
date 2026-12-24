// specs/guest-app/guest-app-party-and-beds.md rules 13, 15, 17-19, 24, 26-31 — « Couchages » through the guest API on the real core: offered with a plan and a bed linen option only, validated
// on the server, the counters written through the fiche, frozen at D-3, the message pushed once, the plan changed, the demo writing nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PLAN, SEND, db, flush, cotStock, getBeds, historyOf, meOf, openBeds, putBeds, row, wallClockToDate, addDaysToIsoDate, todayIso,
} = require('./bedPlanFixtures');

async function withBeds(args, fn) {
  const ctx = await openBeds(args);
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
  }
}
const assignmentRow = (id) => db.prepare('SELECT * FROM guest_bed_assignments WHERE reservationId = ?').get(id);

test('rule 13: no plan, or no bed linen option — no card, no page', async () => {
  await withBeds({ plan: null }, async (ctx) => {
    assert.equal((await meOf(ctx)).bedsCard, undefined);
    const res = await getBeds(ctx);
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'BEDS_NOT_OFFERED');
  });
  await withBeds({ linen: false }, async (ctx) => {
    assert.equal((await meOf(ctx)).bedsCard, undefined);
    assert.equal((await putBeds(ctx)).body.error.code, 'BEDS_NOT_OFFERED');
    assert.equal(assignmentRow(ctx.stayId), undefined);
  });
});

test('rule 15: the home card asks, then reads « répartis » once validated; the page carries the plan and a valid suggestion', () => withBeds({}, async (ctx) => {
  const card = (await meOf(ctx)).bedsCard;
  assert.equal(card.state, 'todo');
  assert.match(card.text, /^Qui dort où \? Placez vos 8 voyageurs/);
  assert.equal(card.cta, 'Répartir les couchages');
  const page = (await getBeds(ctx)).body.data;
  assert.equal(page.travellers, 8);
  assert.equal(page.floors[0].rooms[1].beds[1].places, 2);
  assert.equal(page.frozen, false);
  assert.equal(page.assignment, null);
  assert.equal((await putBeds(ctx, { beds: page.suggestion.beds, cots: page.suggestion.cots, message: '' })).status, 200, 'the suggestion is valid');
}));

test('rule 24: a validation stores the assignment and writes the counters through the fiche, history kept', () => withBeds({}, async (ctx) => {
  const res = await putBeds(ctx, { beds: { m1: 1, v1: 2, v2: 2, r1: 2, r2: 1 }, cots: {}, message: '' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.counters, { singleBeds: 3, doubleBeds: 3 });
  assert.deepEqual([row(ctx.stayId).singleBeds, row(ctx.stayId).doubleBeds], [3, 3]);
  assert.match(JSON.stringify(historyOf(ctx.stayId)), /Couchages répartis dans l’application séjour/);
  assert.equal(assignmentRow(ctx.stayId).planHash.length, 16);
  const card = (await meOf(ctx)).bedsCard;
  assert.equal(card.state, 'done');
  assert.match(card.text, /^✓ 8 voyageurs répartis dans 3 chambres$/);
  assert.equal((await getBeds(ctx)).body.data.assignment.beds.m1, 1);
}));

test('the beds guard of the fiche does not refuse the counts of a validated plan (extra beds above the property counters), the operator keeps editing', () => withBeds({ adults: 12 }, async (ctx) => {
  db.prepare('UPDATE properties SET singleBeds = 2, doubleBeds = 2 WHERE id = ?').run(ctx.propertyId);
  const beds = { m1: 2, v1: 2, v2: 2, r1: 2, r2: 1, g1: 2, d1: 1 };
  const res = await putBeds(ctx, { beds, cots: {}, message: '' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([row(ctx.stayId).singleBeds, row(ctx.stayId).doubleBeds], [4, 4]);
}));

test('rules 18-19, 24: every refusal leaves the fiche and the assignment as they were', () => withBeds({}, async (ctx) => {
  const before = [row(ctx.stayId).singleBeds, row(ctx.stayId).doubleBeds];
  const refused = async (body, status, code) => {
    const res = await putBeds(ctx, body);
    assert.equal(res.status, status, JSON.stringify(res.body));
    assert.equal(res.body.error.code, code);
  };
  await refused({ beds: { m1: 2, v1: 2, v2: 2 }, cots: {}, message: '' }, 400, 'BEDS_INVALID');
  await refused({ beds: { m1: 3, v1: 2, v2: 2, r1: 1 }, cots: {}, message: '' }, 400, 'BEDS_INVALID');
  await refused({ beds: { m1: 2, v1: 2, v2: 2, e1: 1, e2: 1 }, cots: {}, message: '' }, 400, 'BEDS_INVALID');
  await refused({ beds: { m1: 2, v1: 2, v2: 2, ghost: 2 }, cots: {}, message: '' }, 409, 'BEDS_PLAN_CHANGED');
  await refused({ beds: SEND.beds, cots: {}, message: 'x'.repeat(501) }, 400, 'INVALID_INPUT');
  await refused({ beds: SEND.beds, cots: {}, extra: 1 }, 400, 'INVALID_INPUT');
  assert.deepEqual([row(ctx.stayId).singleBeds, row(ctx.stayId).doubleBeds], before);
  assert.equal(assignmentRow(ctx.stayId), undefined);
}));

test('rule 21: the cots of the stay are placed room by room', () => withBeds({ babies: 2, babyBeds: 2 }, async (ctx) => {
  cotStock(2);
  assert.equal((await getBeds(ctx)).body.data.babyBeds, 2);
  assert.equal((await putBeds(ctx, { beds: SEND.beds, cots: { verte: 1 }, message: '' })).body.error.code, 'BEDS_INVALID');
  assert.equal((await putBeds(ctx, { beds: SEND.beds, cots: { verte: 1, marron: 1 }, message: '' })).status, 200);
  assert.deepEqual((await getBeds(ctx)).body.data.assignment.cots, { verte: 1, marron: 1 });
}));

test('rule 26: a message new or changed rings the staff once; none, or the same again, rings nothing', () => withBeds({}, async (ctx) => {
  await putBeds(ctx, SEND);
  await flush();
  assert.equal(ctx.pushes.length, 0, 'no message, no push');
  await putBeds(ctx, { ...SEND, message: 'Mamie se lève tôt' });
  await flush();
  assert.equal(ctx.pushes.length, 1);
  assert.equal(ctx.pushes[0].key, 'guest-party');
  assert.match(ctx.pushes[0].payload.body, /couchages : « Mamie se lève tôt »$/);
  assert.equal(ctx.pushes[0].payload.url, `/reservations/${ctx.stayId}`);
  await putBeds(ctx, { ...SEND, message: 'Mamie se lève tôt' });
  await flush();
  assert.equal(ctx.pushes.length, 1, 'the same message again');
  await putBeds(ctx, { ...SEND, message: 'Un enfant dort avec ses parents' });
  await flush();
  assert.equal(ctx.pushes.length, 2);
}));

test('rule 27: open until 23:59 (Paris) of the day three days before the arrival, then BEDS_FROZEN and a read-only page', async () => {
  const stayStart = addDaysToIsoDate(todayIso(), 10);
  const lastDay = addDaysToIsoDate(stayStart, -3);
  const open = await openBeds({ daysAhead: 10, now: wallClockToDate(lastDay, '23:58') });
  try {
    assert.equal((await getBeds(open)).body.data.frozen, false);
    assert.equal((await putBeds(open)).status, 200);
  } finally { await open.close(); }
  const frozen = await openBeds({ daysAhead: 10, now: wallClockToDate(addDaysToIsoDate(lastDay, 1), '00:01') });
  try {
    const page = (await getBeds(frozen)).body.data;
    assert.equal(page.frozen, true);
    assert.match(page.frozenSentence, /^Figé depuis le \d+ \S+ : les lits sont en préparation\.$/);
    const res = await putBeds(frozen);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'BEDS_FROZEN');
    const card = (await meOf(frozen)).bedsCard;
    assert.equal(card.state, 'closed');
    assert.equal(card.cta, null);
  } finally { await frozen.close(); }
});

test('rules 28-29: travellers added after a validation read « à placer »; a plan changed in the Studio asks again and the old assignment is discarded at the next validation', () => withBeds({}, async (ctx) => {
  await putBeds(ctx, SEND);
  db.prepare('UPDATE reservations SET adults = 10 WHERE id = ?').run(ctx.stayId);
  let card = (await meOf(ctx)).bedsCard;
  assert.equal(card.state, 'partial');
  assert.equal(card.text, '2 voyageurs à placer');
  assert.equal(card.cta, 'Compléter la répartition');
  const countersBefore = [row(ctx.stayId).singleBeds, row(ctx.stayId).doubleBeds];
  const changed = JSON.parse(JSON.stringify(PLAN));
  changed.floors[0].rooms[0].beds[0].type = 'single';
  require('../models/lodgingsModel')(db).save(ctx.propertyId, { bedPlan: changed });
  card = (await meOf(ctx)).bedsCard;
  assert.equal(card.state, 'redo');
  assert.deepEqual([row(ctx.stayId).singleBeds, row(ctx.stayId).doubleBeds], countersBefore, 'the counters keep their values');
  const page = (await getBeds(ctx)).body.data;
  assert.equal(page.assignment, null);
  assert.equal(page.planChanged, true);
  assert.equal((await putBeds(ctx, { beds: { m1: 1, v1: 2, v2: 2, r1: 2, r2: 1, g1: 2 }, cots: {}, message: '' })).status, 200);
  assert.equal((await meOf(ctx)).bedsCard.state, 'done');
}));

test('edge case: a party reduced below the placed count discards the assignment (counters untouched)', () => withBeds({}, async (ctx) => {
  await putBeds(ctx, SEND);
  db.prepare('UPDATE reservations SET adults = 6 WHERE id = ?').run(ctx.stayId);
  assert.equal((await meOf(ctx)).bedsCard.state, 'todo');
  assert.equal((await getBeds(ctx)).body.data.assignment, null);
}));

test('rule 30: the fiche reads one line per room, the message and the date; a moved plan says it is stale', () => withBeds({ babies: 1, babyBeds: 1 }, async (ctx) => {
  cotStock(1);
  const staffRead = () => ctx.call('GET', `/api/guest-app/reservations/${ctx.stayId}/beds`);
  assert.deepEqual((await staffRead()).body, { beds: null });
  assert.equal((await putBeds(ctx, { beds: SEND.beds, cots: { verte: 1 }, message: 'Mamie se lève tôt' })).status, 200);
  const { beds } = (await staffRead()).body;
  assert.deepEqual(beds.lines.map((l) => [l.room, l.text]), [
    ['Chambre Marron', 'lit double ×2'],
    ['Chambre Verte', 'lit double ×2, superposés ×2, lit bébé ×1'],
    ['Chambre Rose', 'lit double ×2'],
  ]);
  assert.equal(beds.message, 'Mamie se lève tôt');
  assert.equal(beds.stale, false);
  assert.ok(beds.validatedAt);
  const changed = JSON.parse(JSON.stringify(PLAN));
  changed.floors[0].rooms[0].beds.push({ id: 'm2', type: 'single', extra: false });
  require('../models/lodgingsModel')(db).save(ctx.propertyId, { bedPlan: changed });
  assert.deepEqual([(await staffRead()).body.beds.stale, (await staffRead()).body.beds.lines], [true, []]);
}));
