// specs/pricing/hourly-absences.md rules 12-14 and 16 — the shop stays open during an absence and says from when the articles are available, no delivery
// time inside it (before, during or after), a card order paid late moved past it, and the orders to deliver listed to the operator. The stay shop runs on
// tomorrow's clock, with the absence of the request: 11:00-22:00 while the service is open 08:00-19:00.
const fx = require('./guestOrderFixtures');

const test = require('node:test');
const assert = require('node:assert/strict');
const { startBath, DAY } = require('./bathSessionFixtures');
const { deliveryTimes, serviceState } = require('../serviceHours');
const createServiceHoursModel = require('../models/serviceHoursModel');
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../domains/payments/utils/paymentEffectDeps');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');
const { toParisIso, wallClockToDate } = require('../../../domains/reservations/utils/stayWindow');

const {
  addBath, addOption, db, fakeProvider, hasHourly, isoPlus, openOrdering, seedStay, sell,
} = fx;

const absent = (database, startAt, endAt) => database.prepare('INSERT INTO operator_absences (startAt, endAt) VALUES (?, ?)').run(startAt, endAt);
const clear = () => db.prepare('DELETE FROM operator_absences').run();

const DRINK = addOption({ id: 401, title: 'Jus de pomme', price: 4 });
sell('option', DRINK, { needsStaff: 1, leadMinutes: 30 });
const CRATE = addOption({ id: 402, title: 'Panier en libre-service', price: 6 });
sell('option', CRATE, { needsStaff: 0 });
const BATH = addBath({ id: 71 });
sell('resource', BATH);
const lines = [{ kind: 'option', id: DRINK, quantity: 1 }];

const WEEK = [0, 1, 2, 3, 4, 5, 6];
const everyDay = (from, to) => Object.fromEntries(WEEK.map((day) => [day, [{ from, to }]]));
const D = isoPlus(1);
const NEXT = isoPlus(2);
const absenceOfTheDay = [{ startAt: `${D}T11:00`, endAt: `${D}T22:00` }];
const stay = { startDate: isoPlus(-1), endDate: isoPlus(4) };
const at = (date, time) => new Date(toInstant(date, time));
const toInstant = (date, time) => wallClockToDate(date, time).getTime();

// --- the pure rules -------------------------------------------------------------------------------------------------------------------------------------

const schedule = (over = {}) => ({
  unconstrained: false, weekly: everyDay('08:00', '19:00'), exceptions: [], closures: [], absences: absenceOfTheDay, ...over,
});
const reopening = (over = {}, time = '12:00') => serviceState({ now: at(D, time), stay, schedule: schedule(over), lang: 'fr' });
const reopensOn = (state) => state.nextOpening.slice(0, 16);

test('rule 12 — the reopening: the next opening after the absence, the absence end when the service is open then or no hours are stored', () => {
  assert.equal(reopensOn(reopening()), `${NEXT}T08:00`);
  assert.equal(reopensOn(reopening({ weekly: everyDay('08:00', '23:00') })), `${D}T22:00`);
  assert.equal(reopensOn(reopening({ unconstrained: true, weekly: {} })), `${D}T22:00`);
  assert.equal(reopensOn(reopening({ exceptions: [{ date: NEXT, closed: true }] })), `${isoPlus(3)}T08:00`);
  assert.equal(reopensOn(reopening({ absences: [...absenceOfTheDay, { startAt: `${NEXT}T07:00`, endAt: `${NEXT}T10:00` }] })), `${NEXT}T10:00`, 'a further absence');
});

test('rule 12bis — the notice names the reopening, in both languages, never the absence', () => {
  const fr = reopening();
  assert.match(fr.bannerLabel, /^Vos articles seront disponibles à partir du .+ à 8 h\. Vous pouvez commander dès maintenant\.$/);
  assert.doesNotMatch(fr.bannerLabel, /absen/i);
  const en = serviceState({ now: at(D, '12:00'), stay, schedule: schedule(), lang: 'en' });
  assert.match(en.bannerLabel, /^Your items will be available from .+ at 8:00\. You can order now\.$/);
});

test('rule 12ter — closed when the reopening is not before the check-out; one minute after it, open', () => {
  assert.equal(reopening({}, '09:00').bannerLabel, undefined, 'no notice before the absence');
  const leaving = (endDate, checkOutTime, lang = 'fr') => serviceState({ now: at(D, '12:00'), stay: { startDate: stay.startDate, endDate, checkOutTime }, schedule: schedule(), lang });
  assert.equal(leaving(NEXT, '10:00').closed, undefined);
  assert.equal(leaving(NEXT, '08:01').closed, undefined, 'one minute after the reopening');
  assert.equal(leaving(NEXT, '08:00').closed, true, 'equal to the reopening');
  assert.equal(leaving(D, '23:00').bannerLabel, 'La boutique est fermée jusqu’à votre départ.');
  assert.equal(leaving(D, '23:00', 'en').bannerLabel, 'The shop is closed until your departure.');
  const none = serviceState({ now: at(D, '12:00'), stay, schedule: schedule({ weekly: {} }), lang: 'fr' });
  assert.equal(none.closed, true, 'no reopening within the lookahead');
});

test('rules 12, 12bis — absent on 25 December 2026 from 11:00 to 22:00, service 08:00-19:00: the articles are announced for Saturday 26 at 8', () => {
  const christmas = serviceState({
  // date-literal-ok: the spec's own case, every instant is handed to a pure function — nothing reads today.
    now: at('2026-12-25', '14:00'), stay: { startDate: '2026-12-23', endDate: '2026-12-28' }, lang: 'fr', schedule: schedule({ absences: [{ startAt: '2026-12-25T11:00', endAt: '2026-12-25T22:00' }] }),
  });
  assert.equal(christmas.bannerLabel, 'Vos articles seront disponibles à partir du sam. 26 déc. à 8 h. Vous pouvez commander dès maintenant.');
});

test('rule 13 — 30 min lead at 09:00: delivery offered up to 11:00, then from the reopening, with or without service hours', () => {
  const offered = (over) => deliveryTimes({ now: at(D, '09:00'), stay, leadMinutes: 30, schedule: schedule(over) })
    .filter((m) => m.date === D || m.date === NEXT).map((m) => `${m.date === D ? 'D' : 'N'} ${m.minutes / 60}`);
  const stored = offered();
  assert.deepEqual(stored.filter((t) => t.startsWith('D')), ['D 9.5', 'D 10', 'D 10.5', 'D 11']);
  assert.equal(stored.find((t) => t.startsWith('N')), 'N 8.5', 'the reopening plus the lead');
  const free = offered({ unconstrained: true, weekly: {} }).filter((t) => t.startsWith('D'));
  assert.ok(free.includes('D 11') && free.includes('D 22.5') && !free.includes('D 11.5') && !free.includes('D 22'), free.join(', '));
});

// --- the stay shop ---------------------------------------------------------------------------------------------------------------------------------------

const hoursModel = createServiceHoursModel(db);
hoursModel.save(null, { weekly: everyDay('08:00', '19:00'), exceptions: [] });

async function withShop(time, fn, { end = 4, absences = absenceOfTheDay } = {}) {
  clear();
  const stayId = seedStay({ start: -1, end });
  const card = fakeProvider();
  const ctx = await openOrdering(stayId, { card, guestHost: 'sejour.example.test', now: at(D, time) });
  try {
    absences.forEach((a) => absent(db, a.startAt, a.endAt));
    await fn({ stayId, card, ...ctx });
  } finally {
    await ctx.close();
    clear();
  }
}

const offeredAt = (date, time) => toParisIso(at(date, time));

test('rules 12, 12bis — during the absence the shop stays open with its notice, and every article is ordered', async () => {
  await withShop('12:00', async ({ call }) => {
    const shop = (await call('GET', '/public/v1/guest/shop')).body.data;
    assert.equal(shop.open, true);
    assert.equal(shop.service.away, true);
    assert.match(shop.service.bannerLabel, /^Vos articles seront disponibles à partir du .+ à 8 h\./);
    const items = shop.categories.flatMap((c) => c.items);
    [DRINK, CRATE].forEach((id) => assert.equal(items.find((item) => item.id === id).unavailableReason, undefined));
    const picker = (await call('POST', '/public/v1/guest/shop/delivery-slots', { lines: [{ kind: 'option', id: DRINK }] })).body.data;
    assert.equal(picker.bannerLabel, shop.service.bannerLabel);
    assert.equal(picker.asap, null);
    const times = picker.days.flatMap((d) => d.times).map((t) => t.at);
    assert.equal(times[0], offeredAt(NEXT, '08:30'));
    const quote = await call('POST', '/public/v1/guest/orders/quote', { lines, deliverAt: offeredAt(NEXT, '08:30') });
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    const placed = await call('POST', '/public/v1/guest/orders', { lines, deliverAt: offeredAt(NEXT, '08:30'), payment: 'note' });
    assert.equal(placed.status, 200, JSON.stringify(placed.body));
    const own = await call('POST', '/public/v1/guest/orders', { lines: [{ kind: 'option', id: CRATE, quantity: 1 }], payment: 'note' });
    assert.equal(own.status, 200, 'an article nobody prepares is sold as usual');
  });
});

test('rule 12ter — leaving before the reopening: the shop refuses every article, prepared or not, in both languages', async () => {
  await withShop('12:00', async ({ call }) => {
    const shop = (await call('GET', '/public/v1/guest/shop')).body.data;
    assert.equal(shop.service.bannerLabel, 'La boutique est fermée jusqu’à votre départ.');
    const items = shop.categories.flatMap((c) => c.items);
    [DRINK, CRATE].forEach((id) => assert.equal(items.find((item) => item.id === id).unavailableReason, 'Boutique fermée'));
    const picker = (await call('POST', '/public/v1/guest/shop/delivery-slots', { lines: [{ kind: 'option', id: DRINK }] })).body.data;
    assert.equal(picker.needed, false);
    for (const id of [DRINK, CRATE]) {
      const order = [{ kind: 'option', id, quantity: 1 }];
      for (const res of [await call('POST', '/public/v1/guest/orders/quote', { lines: order }), await call('POST', '/public/v1/guest/orders', { lines: order, payment: 'note' })]) {
        assert.deepEqual([res.status, res.body.error.code, res.body.error.message], [409, 'SHOP_CLOSED', 'La boutique est fermée jusqu’à votre départ.'], JSON.stringify(res.body));
      }
    }
  }, { end: 2, absences: [{ startAt: `${D}T11:00`, endAt: `${NEXT}T12:00` }] });
});

test('rule 12ter — the closed shop still takes a cart of bath sessions, never an article beside them', { skip: !hasHourly }, async () => {
  await withShop('12:00', async ({ call }) => {
    const items = (await call('GET', '/public/v1/guest/shop')).body.data.categories.flatMap((c) => c.items);
    assert.equal(items.find((item) => item.id === BATH && item.kind === 'resource').unavailableReason, undefined);
    const session = { kind: 'resource', id: BATH, sessions: [{ date: D, start: '21:00', end: '22:00' }] };
    const alone = await call('POST', '/public/v1/guest/orders/quote', { lines: [session] });
    assert.equal(alone.status, 200, JSON.stringify(alone.body));
    const mixed = await call('POST', '/public/v1/guest/orders/quote', { lines: [session, ...lines] });
    assert.equal(mixed.body.error.code, 'SHOP_CLOSED');
  }, { end: 2, absences: [{ startAt: `${D}T11:00`, endAt: `${NEXT}T12:00` }] });
});

test('rule 13 — a delivery time inside the absence is refused by the server', async () => {
  await withShop('09:00', async ({ call }) => {
    const shop = (await call('GET', '/public/v1/guest/shop')).body.data;
    assert.equal(shop.service.bannerLabel, undefined, 'no notice before it starts');
    const inside = await call('POST', '/public/v1/guest/orders', { lines, deliverAt: offeredAt(D, '12:00'), payment: 'note' });
    assert.deepEqual([inside.status, inside.body.error.code], [409, 'DELIVERY_TIME_UNAVAILABLE'], JSON.stringify(inside.body));
    const before = await call('POST', '/public/v1/guest/orders', { lines, deliverAt: offeredAt(D, '11:00'), payment: 'note' });
    assert.equal(before.status, 200, JSON.stringify(before.body));
  });
});

test('rule 14 — a card order opened before the absence is honoured when paid', async () => {
  await withShop('09:00', async ({ call, card, stayId }) => {
    const placed = await call('POST', '/public/v1/guest/orders', { lines, deliverAt: offeredAt(D, '11:00'), payment: 'card' });
    assert.equal(placed.status, 200, JSON.stringify(placed.body));
    const { orderId } = placed.body.data;
    const link = db.prepare('SELECT * FROM payment_links WHERE id = ?').get(db.prepare('SELECT paymentLinkId FROM guest_orders WHERE id = ?').get(orderId).paymentLinkId);
    card.pay(link.providerLinkId);
    await processPaidLink({
      ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() },
    });
    const order = db.prepare('SELECT status, deliverAt FROM guest_orders WHERE id = ? AND reservationId = ?').get(orderId, stayId);
    assert.equal(order.status, 'paid');
  });
});

test('rule 16 — the orders to deliver inside the absence are listed with the guest and the order', async () => {
  await withShop('09:00', async ({ api, stayId }) => {
    const orderId = Number(db.prepare(`INSERT INTO guest_orders (reservationId, payment, status, linesJson, total, deliverAt, createdAt) VALUES (?, 'note', 'confirmed', '[]', 4, ?, ?)`)
      .run(stayId, at(D, '15:00').toISOString(), new Date().toISOString()).lastInsertRowid);
    const found = api.absenceImpact({ startAt: `${D}T11:00`, endAt: `${D}T22:00` }).orders.filter((o) => o.key === `order-${orderId}`);
    assert.equal(found.length, 1, JSON.stringify(found));
    assert.match(found[0].label, / 15 h · Marie Le Goff-Durand$/);
    assert.equal(found[0].url, `/commandes-app?order=${orderId}`);
    assert.deepEqual(api.absenceImpact({ startAt: `${D}T16:00`, endAt: `${D}T22:00` }).orders.filter((o) => o.key === `order-${orderId}`), []);
    db.prepare('DELETE FROM guest_orders WHERE id = ?').run(orderId);
  });
});

// --- « Mon bain » ----------------------------------------------------------------------------------------------------------------------------------------

test('rules 12bis, 13 — « Mon bain » stays open with the notice, and offers no time inside the absence', async () => {
  const ctx = await startBath({ at: [DAY, '19:30'] });
  try {
    await ctx.open();
    absent(ctx.db, `${DAY}T19:00`, `${DAY}T20:00`);
    const shop = (await ctx.call('GET', '/public/v1/guest/shop')).body.data;
    assert.equal(shop.open, true);
    assert.match(shop.service.bannerLabel, /^Vos articles seront disponibles à partir du .+ à 20 h\./);
    const picker = (await ctx.call('POST', '/public/v1/guest/shop/delivery-slots', { lines: [{ kind: 'option', id: 10 }] })).body.data;
    assert.equal(picker.bannerLabel, shop.service.bannerLabel);
    const times = picker.days.flatMap((d) => d.times).map((t) => t.label);
    assert.ok(times.length && times.every((label) => Number(label.split(' ')[0]) >= 20), times.join(', '));
    const quote = await ctx.call('POST', '/public/v1/guest/orders/quote', { lines: [{ kind: 'option', id: 11, quantity: 1 }] });
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    ctx.db.prepare('DELETE FROM operator_absences').run();
    assert.equal((await ctx.call('GET', '/public/v1/guest/shop')).body.data.service.openNow, true);
    absent(ctx.db, `${DAY}T19:00`, `${DAY}T21:00`);
    const closed = (await ctx.call('GET', '/public/v1/guest/shop')).body.data;
    assert.equal(closed.service.bannerLabel, 'La boutique est fermée jusqu’à votre départ.');
    assert.ok(closed.categories.flatMap((c) => c.items).every((item) => item.unavailableReason === 'Boutique fermée'));
    const refused = await ctx.call('POST', '/public/v1/guest/orders/quote', { lines: [{ kind: 'option', id: 11, quantity: 1 }] });
    assert.deepEqual([refused.status, refused.body.error.code], [409, 'SHOP_CLOSED'], JSON.stringify(refused.body));
  } finally {
    await ctx.close();
  }
});
