// specs/guest-app/guest-app-party-and-beds.md rules 37-38 — the overflow lodging's bed plan as an extra tab of « Couchages »: offered once a linked reservation exists, assigned with its
// persons (one person may sleep alone in a double), its validation writing the linked reservation's counters and not the main stay's, frozen with the main stay; the link on both fiches.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./bedPlanFixtures');
const { ANNEX, seedAnnex } = require('./overflowFixtures');

const {
  db, openBeds, row,
} = fx;
const overflowOffer = require('../../../domains/reservations/utils/overflowOffer');
const { todayIso } = require('../../../shared/localDate');

const ANNEX_PLAN = { floors: [{ id: 'a1', name: 'Annexe', rooms: [{ id: 'chambre', name: 'Chambre', cots: 0, beds: [{ id: 'an1', type: 'double', extra: false }] }] }] };

async function withLinked(persons, fn, options = {}) {
  const ctx = await openBeds({ adults: 4, ...options });
  try {
    seedAnnex();
    db.prepare('DELETE FROM guest_overflow_links').run();
    db.prepare('DELETE FROM reservations WHERE propertyId = ?').run(ANNEX);
    db.prepare('INSERT OR IGNORE INTO property_options (propertyId, optionId) SELECT ?, id FROM options WHERE countsAsBedLinen = 1').run(ANNEX);
    require('../models/lodgingsModel')(db).save(ANNEX, { bedPlan: ANNEX_PLAN });
    const add = { adults: persons };
    const facts = overflowOffer.facts(ctx.stayId, { overflowPropertyId: ANNEX, add, persons });
    const done = overflowOffer.book(ctx.stayId, { overflowPropertyId: ANNEX, add, persons, paid: { amountCents: facts.overflow.totalCents, paidDate: todayIso(), ref: 'x' } });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    db.prepare('INSERT INTO guest_overflow_links (reservationId, overflowReservationId, createdAt) VALUES (?, ?, ?)').run(ctx.stayId, done.body.overflowReservationId, new Date().toISOString());
    await fn({ ...ctx, linkedId: done.body.overflowReservationId });
  } finally {
    await ctx.close();
  }
}
const get = (ctx) => ctx.call('GET', '/public/v1/guest/beds/overflow');
const put = (ctx, beds) => ctx.call('PUT', '/public/v1/guest/beds/overflow', { beds, cots: {}, message: '' });

test('rule 37 — no linked reservation: no tab', async () => {
  const ctx = await openBeds({ adults: 4 });
  try {
    db.prepare('DELETE FROM guest_overflow_links').run();
    const res = await get(ctx);
    assert.deepEqual([res.status, res.body.error.code], [404, 'BEDS_NOT_OFFERED']);
  } finally {
    await ctx.close();
  }
});

test('rule 37 — the tab shows the overflow lodging\'s plan for its persons; validated, it writes the linked reservation\'s counters and not the main stay\'s', () => withLinked(2, async (ctx) => {
  const view = await get(ctx);
  assert.equal(view.status, 200, JSON.stringify(view.body));
  assert.deepEqual([view.body.data.name, view.body.data.travellers, view.body.data.floors[0].rooms[0].beds[0].id], ['Annexe Granja', 2, 'an1']);
  const mainBefore = [row(ctx.stayId).singleBeds, row(ctx.stayId).doubleBeds];
  const saved = await put(ctx, { an1: 2 });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.data.counters, { singleBeds: 0, doubleBeds: 1 });
  assert.deepEqual([row(ctx.linkedId).singleBeds, row(ctx.linkedId).doubleBeds], [0, 1]);
  assert.deepEqual([row(ctx.stayId).singleBeds, row(ctx.stayId).doubleBeds], mainBefore);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM guest_bed_assignments WHERE reservationId = ?').get(ctx.linkedId).n, 1);
  assert.equal((await get(ctx)).body.data.assignment.beds.an1, 2);
}));

test('rule 37 — one person at the overflow lodging may sleep alone in the double', () => withLinked(1, async (ctx) => {
  assert.equal((await get(ctx)).body.data.doubleHoldsOne, true, 'the tab lets the editor tap the double for one');
  const saved = await put(ctx, { an1: 1 });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(row(ctx.linkedId).doubleBeds, 1);
}));

test('rule 37 — « Suggérer » on the tab completes the draft from the overflow lodging\'s plan; a bed of another plan is refused', () => withLinked(2, async (ctx) => {
  const out = await ctx.call('POST', '/public/v1/guest/beds/overflow/suggest', { beds: {} });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.deepEqual(out.body.data, { beds: { an1: 2 }, cots: {} });
  assert.equal((await get(ctx)).body.data.doubleHoldsOne, false);
  const foreign = await ctx.call('POST', '/public/v1/guest/beds/overflow/suggest', { beds: { m1: 2 } });
  assert.equal(foreign.status, 400);
}));

test('rule 24 — an assignment that does not place every person is refused BEDS_INVALID', () => withLinked(2, async (ctx) => {
  const res = await put(ctx, {});
  assert.deepEqual([res.status, res.body.error.code], [400, 'BEDS_INVALID']);
}));

test('rule 37 — frozen with the main stay (D-3): refused BEDS_FROZEN', () => withLinked(2, async (ctx) => {
  const res = await put(ctx, { an1: 2 });
  assert.deepEqual([res.status, res.body.error.code], [409, 'BEDS_FROZEN']);
}, { daysAhead: 2 }));

test('rule 38 — both fiches show the link', () => withLinked(2, async (ctx) => {
  const main = (await ctx.call('GET', `/api/guest-app/reservations/${ctx.stayId}/overflow-link`)).body.link;
  assert.deepEqual([main.kind, main.reservationId, main.name], ['overflow', ctx.linkedId, 'Annexe Granja']);
  const linked = (await ctx.call('GET', `/api/guest-app/reservations/${ctx.linkedId}/overflow-link`)).body.link;
  assert.deepEqual([linked.kind, linked.reservationId], ['main', ctx.stayId]);
  assert.equal((await ctx.call('GET', '/api/guest-app/reservations/999999/overflow-link')).body.link, null);
}));
