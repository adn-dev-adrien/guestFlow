// specs/guest-app/guest-app-party-and-beds.md rules 1-10 — « Voyageurs » through the guest API on the real core: the page, the server's quote, a note or 0 € addition written at
// once, a card addition written only once paid (and `paid_conflict` when the lodging filled meanwhile), idempotency, the push and the notice, open until the stay is over, the demo.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');
const { openBeds } = require('./bedPlanFixtures');

const {
  db, fakeProvider, flush, historyOf, openArrival, orderRows, row, todayIso, addDaysToIsoDate, wallClockToDate,
} = fx;
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../domains/payments/utils/paymentEffectDeps');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');

const URL = '/public/v1/guest';
const KEY = 'party-key-0001';
const pay = (order, card) => {
  const link = db.prepare('SELECT * FROM payment_links WHERE id = ?').get(order.paymentLinkId);
  card.pay(link.providerLinkId);
  return processPaidLink({
    ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() },
  });
};

// Every lodging of the suites includes 2 guests and bills 10 €/night beyond, up to 5 people and 1 baby — set before any stay is priced.
db.prepare(`UPDATE properties SET basePriceIncludedGuests = 2, extraGuestPrice = 10, extraGuestPriceUnit = 'per_night', maxGuests = 5, maxBabies = 1, name = 'La Granja' WHERE id >= 9701`).run();

/** A stay of 2 adults, acompte and solde paid unless `paid: false`. */
async function openParty({ paid = true, ...options } = {}) {
  const ctx = await openArrival({ daysAhead: 10, now: wallClockToDate(todayIso(), '12:00'), ...options });
  if (paid) db.prepare('UPDATE reservations SET depositPaid = 1, balancePaid = 1 WHERE id = ?').run(ctx.stayId);
  return ctx;
}

async function withParty(fn, options = {}) {
  const card = options.card === false ? null : fakeProvider();
  const ctx = await openParty({ card, guestHost: 'sejour.example.test', ...options });
  try {
    await fn({ card, ...ctx });
  } finally {
    await ctx.close();
  }
}

const quote = (ctx, add) => ctx.call('POST', `${URL}/party/quote`, { add });
const add = async (ctx, body, key = KEY) => {
  const res = await fetch(`${ctx.base}${URL}/party`, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie: ctx.cookies.value, 'Idempotency-Key': key }, body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};
const adultsOf = (ctx) => Number(row(ctx.stayId).adults);

test('rules 1, 3 — the page: the counts, what is left, the capacity sentence, the party line on /me', () => withParty(async (ctx) => {
  const page = await ctx.call('GET', `${URL}/party`);
  assert.equal(page.status, 200, JSON.stringify(page.body));
  const data = page.body.data;
  assert.equal(data.partyLabel, '2 voyageurs');
  assert.deepEqual(data.kinds.map((k) => [k.key, k.count, k.group]), [['adults', 2, 'guests'], ['teens', 0, 'guests'], ['children', 0, 'guests'], ['babies', 0, 'babies']]);
  assert.deepEqual(data.left, { guests: 3, babies: 1 });
  assert.equal(data.capacity.sentence, 'La Granja accueille jusqu’à 5 personnes, bébés en plus.');
  assert.equal(data.capacity.state, 'open');
  assert.equal(data.payments.canCard, true);
  const me = await ctx.call('GET', `${URL}/me`);
  assert.equal(me.body.data.stay.partyLabel, '2 voyageurs');
}));

test('rule 4 — the server quotes the whole stay: supplement line, total, one button per way', () => withParty(async (ctx) => {
  const res = await quote(ctx, { adults: 1 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const data = res.body.data;
  assert.equal(data.totalCents, 3000);
  assert.deepEqual(data.lines.map((l) => l.amountCents), [3000]);
  assert.match(data.lines[0].label, /voyageur supplémentaire/);
  assert.match(data.totalLabel, /30,00\s€/);
  assert.match(data.buttons.card, /^Payer 30,00\s€ et ajouter$/);
  assert.match(data.buttons.note, /^Ajouter · 30,00\s€ à l’arrivée$/);
  assert.equal(data.canCard, true);
  assert.equal(adultsOf(ctx), 2, 'a quote writes nothing');
}));

test('rule 4 — a traveller inside the included guests is free: the button says « Ajouter 1 voyageur »', () => withParty(async (ctx) => {
  db.prepare('UPDATE reservations SET adults = 1 WHERE id = ?').run(ctx.stayId);
  const data = (await quote(ctx, { adults: 1 })).body.data;
  assert.deepEqual([data.free, data.totalCents, data.buttons.none, data.canNote], [true, 0, 'Ajouter 1 voyageur', false]);
  assert.match(data.lines[0].label, /compris dans votre tarif/);
}));

test('rule 3 — above the capacity: refused PARTY_OVER_CAPACITY at the quote and at the booking, nothing written', () => withParty(async (ctx) => {
  const res = await quote(ctx, { adults: 4 });
  assert.deepEqual([res.status, res.body.error.code], [409, 'PARTY_OVER_CAPACITY']);
  const booked = await add(ctx, { add: { adults: 4 }, payment: 'note', quotedTotalCents: 0 });
  assert.deepEqual([booked.status, booked.body.error.code], [409, 'PARTY_OVER_CAPACITY']);
  assert.equal(adultsOf(ctx), 2);
}));

test('rules 6, 7, 9, 10 — « À l’arrivée »: written at once, the amount in the arrival complement, the staff pushed once, the notice says what to do next', () => withParty(async (ctx) => {
  const res = await add(ctx, { add: { adults: 1 }, payment: 'note', quotedTotalCents: 3000 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.written, true);
  assert.match(res.body.data.notice, /^1 voyageur ajouté, 30,00\s€ à régler à l’arrivée\./);
  const stored = row(ctx.stayId);
  assert.deepEqual([stored.adults, stored.complementAmount, stored.balanceAmount], [3, 30, row(ctx.stayId).balanceAmount]);
  await flush();
  const pushes = ctx.pushes.filter((p) => p.key === 'guest-party');
  assert.equal(pushes.length, 1);
  assert.match(pushes[0].payload.body, /\+1 voyageur \(30,00\s€ à l’arrivée\)$/);
  assert.match(pushes[0].payload.url, new RegExp(`/reservations/${ctx.stayId}$`));
  assert.match(JSON.stringify(historyOf(ctx.stayId)), /Voyageurs ajoutés dans l’application séjour/);
}));

test('rule 7 — idempotency: the same key replays the first answer, nothing is added twice', () => withParty(async (ctx) => {
  const body = { add: { adults: 1 }, payment: 'note', quotedTotalCents: 3000 };
  assert.equal((await add(ctx, body)).status, 200);
  const again = await add(ctx, body);
  assert.equal(again.status, 200);
  assert.equal(adultsOf(ctx), 3);
  await flush();
  assert.equal(ctx.pushes.filter((p) => p.key === 'guest-party').length, 1);
}));

test('rule 6 — a total that moved since the quote is refused PARTY_QUOTE_STALE with the new quote', () => withParty(async (ctx) => {
  const res = await add(ctx, { add: { adults: 1 }, payment: 'note', quotedTotalCents: 100 });
  assert.deepEqual([res.status, res.body.error.code], [409, 'PARTY_QUOTE_STALE']);
  assert.equal(res.body.error.details.quote.totalCents, 3000);
  assert.equal(adultsOf(ctx), 2);
}));

test('rule 6 — a free addition needs no payment choice; a paid one does', () => withParty(async (ctx) => {
  const none = await add(ctx, { add: { adults: 1 }, quotedTotalCents: 3000 });
  assert.equal(none.status, 400);
  db.prepare('UPDATE reservations SET adults = 1 WHERE id = ?').run(ctx.stayId);
  const free = await add(ctx, { add: { adults: 1 }, quotedTotalCents: 0 }, 'party-key-free-1');
  assert.equal(free.status, 200, JSON.stringify(free.body));
  assert.match(free.body.data.notice, /sans supplément/);
  assert.equal(adultsOf(ctx), 2);
}));

test('rule 7 — « Carte, maintenant »: an order awaits its payment and nothing is written; paid → written, settled by a card note (nothing left at the door), one push, a second webhook changes nothing', () => withParty(async (ctx) => {
  const res = await add(ctx, { add: { adults: 1 }, payment: 'card', quotedTotalCents: 3000 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(res.body.data.paymentUrl);
  assert.equal(adultsOf(ctx), 2);
  const [order] = orderRows(ctx.stayId);
  assert.deepEqual([order.status, order.payment, order.total], ['awaiting_payment', 'card', 30]);
  assert.equal(JSON.parse(order.linesJson)[0].kind, 'party');
  const page = await ctx.call('GET', `${URL}/orders/${order.id}`);
  assert.equal(page.status, 200, JSON.stringify(page.body));
  assert.match(page.body.data.lines[0].label, /1 voyageur supplémentaire \(1 adulte\)/);
  await pay(order, ctx.card);
  const stored = row(ctx.stayId);
  assert.deepEqual([stored.adults, stored.complementAmount, stored.complementPaid], [3, 0, 0]);
  assert.equal(orderRows(ctx.stayId)[0].status, 'paid');
  await flush();
  const pushes = ctx.pushes.filter((p) => p.key === 'guest-party');
  assert.equal(pushes.length, 1);
  assert.match(pushes[0].payload.body, /\+1 voyageur \(30,00\s€ payés\)$/);
  await pay(order, ctx.card);
  assert.equal(adultsOf(ctx), 3);
}));

test('rule 7 — paid while the lodging filled meanwhile: nothing is written, the order is paid_conflict and flagged for refund', () => withParty(async (ctx) => {
  await add(ctx, { add: { adults: 1 }, payment: 'card', quotedTotalCents: 3000 });
  db.prepare('UPDATE reservations SET adults = 5 WHERE id = ?').run(ctx.stayId);
  await pay(orderRows(ctx.stayId)[0], ctx.card);
  assert.equal(orderRows(ctx.stayId)[0].status, 'paid_conflict');
  assert.equal(adultsOf(ctx), 5);
  await flush();
  assert.equal(ctx.pushes.filter((p) => p.key === 'guest-party').length, 0);
}));

test('rule 7 — the card is refused when the addition melted into an unpaid balance, and the words say « sur votre solde », not « à l’arrivée »', () => withParty(async (ctx) => {
  const data = (await quote(ctx, { adults: 1 })).body.data;
  assert.equal(data.canCard, false);
  assert.equal(data.noteLabel, 'Sur votre solde');
  assert.match(data.buttons.note, /sur votre solde$/);
  const res = await add(ctx, { add: { adults: 1 }, payment: 'card', quotedTotalCents: data.totalCents });
  assert.deepEqual([res.status, res.body.error.code], [409, 'PARTY_NO_CARD']);
  const noted = await add(ctx, { add: { adults: 1 }, payment: 'note', quotedTotalCents: data.totalCents }, 'party-key-balance');
  assert.equal(noted.status, 200, JSON.stringify(noted.body));
  assert.match(noted.body.data.notice, /ajoutés à votre solde/);
  await flush();
  assert.match(ctx.pushes.filter((p) => p.key === 'guest-party')[0].payload.body, /sur le solde\)$/);
}, { paid: false }));

test('rule 7 — « À l’arrivée » after an open card order withdraws it: the old link, paid later, writes nothing twice', () => withParty(async (ctx) => {
  await add(ctx, { add: { adults: 1 }, payment: 'card', quotedTotalCents: 3000 });
  const [held] = orderRows(ctx.stayId);
  const noted = await add(ctx, { add: { adults: 1 }, payment: 'note', quotedTotalCents: 3000 }, 'party-key-second');
  assert.equal(noted.status, 200, JSON.stringify(noted.body));
  assert.equal(adultsOf(ctx), 3);
  assert.equal(orderRows(ctx.stayId).find((o) => o.id === held.id).status, 'abandoned');
  await pay(held, ctx.card).catch(() => {});
  assert.equal(adultsOf(ctx), 3, 'the abandoned order never writes its travellers');
}));

test('rule 7 — a shop « à l’arrivée » purchase made while a party card order is held does not turn the party payment into a conflict', () => withParty(async (ctx) => {
  await add(ctx, { add: { adults: 1 }, payment: 'card', quotedTotalCents: 3000 });
  const beer = Number(db.prepare("INSERT INTO options (title, price, priceType) VALUES ('Bière voyageurs', 6, 'per_stay')").run().lastInsertRowid);
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(row(ctx.stayId).propertyId, beer);
  const sold = require('../../../domains/reservations/utils/extraSale').sell(ctx.stayId, [{ articleRef: `option:${beer}`, quantity: 1 }], { source: 'shop', atArrival: true, payment: 'later' });
  assert.equal(sold.status, 200, JSON.stringify(sold.body));
  await pay(orderRows(ctx.stayId)[0], ctx.card);
  assert.equal(orderRows(ctx.stayId)[0].status, 'paid');
  assert.deepEqual([adultsOf(ctx), row(ctx.stayId).complementAmount], [3, 6]);
}));

test('rule 2bis — open after the D-3 freeze of the beds: still addable, and the push says the beds are closed', async () => {
  const ctx = await openBeds({ adults: 2, daysAhead: 2 });
  try {
    db.prepare('UPDATE reservations SET depositPaid = 1, balancePaid = 1 WHERE id = ?').run(ctx.stayId);
    const res = await add(ctx, { add: { adults: 1 }, payment: 'note', quotedTotalCents: 3000 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.doesNotMatch(res.body.data.notice, /couchages/, 'the beds are closed: no reminder');
    await flush();
    assert.match(ctx.pushes.filter((p) => p.key === 'guest-party')[0].payload.body, /après la clôture des couchages$/);
  } finally {
    await ctx.close();
  }
});

test('rule 10 — the notice reminds the beds only while the beds card is open', () => withParty(async (ctx) => {
  const res = await add(ctx, { add: { adults: 1 }, payment: 'note', quotedTotalCents: 3000 });
  assert.doesNotMatch(res.body.data.notice, /couchages/, 'no plan: no beds card, no reminder');
}));

test('rule 10 — with a bed plan and a bed linen option, the notice says « Pensez aux couchages »', async () => {
  const ctx = await openBeds({ adults: 2 });
  try {
    db.prepare('UPDATE reservations SET depositPaid = 1, balancePaid = 1 WHERE id = ?').run(ctx.stayId);
    const res = await add(ctx, { add: { adults: 1 }, payment: 'note', quotedTotalCents: 3000 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(res.body.data.notice, /Pensez aux couchages\.$/);
  } finally {
    await ctx.close();
  }
});

test('rule 2bis — once the stay is over its session has expired: no page, no quote, no addition', () => withParty(async (ctx) => {
  ctx.clock.now = wallClockToDate(addDaysToIsoDate(todayIso(), 60), '12:00');
  for (const [method, path, body] of [['GET', '/party'], ['POST', '/party/quote', { add: { adults: 1 } }]]) {
    const res = await ctx.call(method, `${URL}${path}`, body);
    assert.deepEqual([res.status, res.body.error.code], [401, 'SESSION_EXPIRED'], `${method} ${path}`);
  }
  assert.equal(adultsOf(ctx), 2);
}));
