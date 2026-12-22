// specs/guest-app/guest-app-baby-bed-offer.md rules 5-7 — the guest books cots from « Mon séjour »: written through the fiche's save (cots, supplement line, price, history),
// the stock re-checked at write time, every refusal leaving the fiche as it was, nothing sent to the staff.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  openBaby, book, meOf, db, row, historyOf, cotStock,
} = require('./babyBedFixtures');

const lineOf = (id) => db.prepare("SELECT ro.* FROM reservation_options ro JOIN options o ON o.id = ro.optionId WHERE ro.reservationId = ? AND o.autoOptionType = 'baby_bed'").get(id);
const historyTexts = (id) => JSON.stringify(historyOf(id));

async function withBaby(args, fn) {
  const ctx = await openBaby(args);
  try {
    await fn(ctx);
  } finally {
    await ctx.close();
  }
}

test('rule 5: one cot is written through the fiche — count, supplement line, price, history — and nothing is pushed', () => withBaby({ babies: 2, cots: 2 }, async (ctx) => {
  const before = row(ctx.stayId).finalPrice;
  const res = await book(ctx, 1);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const data = res.body.data;
  assert.deepEqual([data.booked, data.babyBeds], [1, 1]);
  assert.match(data.confirmation, /^Lit bébé réservé · 5,00\s€ ajoutés à votre note$/);
  assert.equal(row(ctx.stayId).babyBeds, 1);
  assert.equal(row(ctx.stayId).finalPrice, before + 5);
  assert.equal(lineOf(ctx.stayId).totalPrice, 5);
  assert.match(historyTexts(ctx.stayId), /Lit bébé réservé dans l’application séjour/);
  assert.equal(ctx.pushes.length, 0, 'no push, no mail to the staff');
}));

test('rule 6: two babies, two cots free — book 1, the card stays for the second, then it is gone', () => withBaby({ babies: 2, cots: 2 }, async (ctx) => {
  const first = await book(ctx, 1);
  assert.equal(first.body.data.babyBedOffer.max, 1, 'one cot left: the stepper is gone');
  assert.equal((await meOf(ctx)).babyBedOffer.max, 1);
  const second = await book(ctx, 1);
  assert.equal(second.status, 200);
  assert.equal(second.body.data.babyBedOffer, null);
  assert.equal(row(ctx.stayId).babyBeds, 2);
  assert.equal(lineOf(ctx.stayId).totalPrice, 10);
  assert.equal((await meOf(ctx)).babyBedOffer, undefined);
}));

test('rule 4: several cots at once, not capped by the babies', () => withBaby({ babies: 1, cots: 3 }, async (ctx) => {
  const res = await book(ctx, 3);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(row(ctx.stayId).babyBeds, 3);
  assert.match(res.body.data.confirmation, /^3 lits bébé réservés · 15,00\s€ ajoutés à votre note$/);
}));

test('rule 6: a Booking stay bills nothing — « offert »', () => withBaby({ babies: 1, cots: 2, platform: 'Booking' }, async (ctx) => {
  const before = row(ctx.stayId).finalPrice;
  const res = await book(ctx, 1);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.confirmation, 'Lit bébé réservé · offert');
  assert.equal(row(ctx.stayId).finalPrice, before);
  assert.equal(row(ctx.stayId).babyBeds, 1);
}));

test('rule 7: more than the free cots — refused with what is left, nothing written', () => withBaby({ babies: 1, cots: 2 }, async (ctx) => {
  const before = JSON.stringify(row(ctx.stayId));
  const res = await book(ctx, 3);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'COTS_UNAVAILABLE');
  assert.equal(res.body.error.message, 'Il ne reste que 2 lits bébé pour vos dates.');
  assert.equal(res.body.error.details.left, 2);
  assert.equal(JSON.stringify(row(ctx.stayId)), before);
}));

test('rule 7: the stock taken meanwhile — the offer closes with its sentence, nothing written', () => withBaby({ babies: 1, cots: 2 }, async (ctx) => {
  assert.ok((await meOf(ctx)).babyBedOffer);
  cotStock(0);
  const before = JSON.stringify(row(ctx.stayId));
  const res = await book(ctx, 1);
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'OFFER_CLOSED');
  assert.equal(JSON.stringify(row(ctx.stayId)), before);
}));

test('rule 7: babies lowered by the operator, or already covered — the offer closes, nothing written', () => withBaby({ babies: 1, cots: 2 }, async (ctx) => {
  db.prepare('UPDATE reservations SET babies = 0 WHERE id = ?').run(ctx.stayId);
  const res = await book(ctx, 1);
  assert.deepEqual([res.status, res.body.error.code], [409, 'OFFER_CLOSED']);
  assert.equal(row(ctx.stayId).babyBeds, 0);
}));

test('a bad count is refused before anything is judged', () => withBaby({ babies: 1, cots: 2 }, async (ctx) => {
  for (const count of [0, -1, 1.5, '1', null]) {
    const res = await book(ctx, count);
    assert.equal(res.status, 400, `count ${JSON.stringify(count)}`);
  }
  const extra = await ctx.call('POST', '/public/v1/guest/baby-bed', { count: 1, price: 0 });
  assert.equal(extra.status, 400);
  assert.equal(row(ctx.stayId).babyBeds, 0);
}));

test('rule 6: the confirmation follows the language', () => withBaby({ babies: 1, cots: 2 }, async (ctx) => {
  const res = await ctx.call('POST', '/public/v1/guest/baby-bed?lang=en', { count: 1 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.confirmation, 'Baby cot booked · €5.00 added to your bill');
}));

test('rule 8: a demo stay counts no baby — no offer on `/me`, the write answers OFFER_CLOSED and nothing is written', async () => {
  const { startApi } = require('./guestAppFixtures');
  const { livePlugins } = require('./guestOrderFixtures');
  const createDemoLinkModel = require('../models/demoLinkModel');
  const createLodgingsModel = require('../models/lodgingsModel');
  db.prepare('DELETE FROM guest_sessions').run();
  db.prepare('DELETE FROM guest_demo_links').run();
  const before = JSON.stringify(db.prepare('SELECT id, babyBeds, finalPrice FROM reservations ORDER BY id').all());
  const ctx = await startApi(db, { commit: require('../../../domains/reservations/utils/extraSale'), guestHost: 'sejour.example.test' });
  const teardown = livePlugins(ctx.api, {});
  try {
    createLodgingsModel(db).save(1, { enabled: true });
    const link = createDemoLinkModel(db).ensure(new Date());
    assert.equal((await ctx.call('POST', '/public/v1/guest/sessions/demo', { demoToken: link.token })).status, 200);
    assert.equal((await ctx.call('GET', '/public/v1/guest/me')).body.data.babyBedOffer, undefined);
    const res = await ctx.call('POST', '/public/v1/guest/baby-bed', { count: 1 });
    assert.deepEqual([res.status, res.body.error.code], [409, 'OFFER_CLOSED']);
    assert.equal(JSON.stringify(db.prepare('SELECT id, babyBeds, finalPrice FROM reservations ORDER BY id').all()), before);
  } finally {
    await ctx.close();
    teardown();
  }
});
