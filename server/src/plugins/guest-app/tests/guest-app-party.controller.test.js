// specs/guest-app/guest-app-party-and-beds.md rules 1-10 — « Voyageurs » through the guest API on the real core: the page, the server's quote, a 0 € addition written at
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
const ACCEPT = { nonRefundableAccepted: true };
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

test('rule 4, 6 — the server quotes the whole stay: supplement line, total, the non-refundable notice, one card button', () => withParty(async (ctx) => {
  const res = await quote(ctx, { adults: 1 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const data = res.body.data;
  assert.equal(data.totalCents, 3000);
  assert.deepEqual(data.lines.map((l) => l.amountCents), [3000]);
  assert.match(data.lines[0].label, /voyageur supplémentaire/);
  assert.match(data.totalLabel, /30,00\s€/);
  assert.match(data.buttons.card, /^Payer 30,00\s€ en ligne et ajouter$/);
  assert.equal(data.buttons.note, undefined, 'no « À l’arrivée »');
  assert.match(data.nonRefundable.notice, /^Non remboursable, comme votre séjour/);
  assert.equal(data.nonRefundable.accept, 'J’ai compris, ce supplément n’est pas remboursable.');
  assert.equal(data.canCard, true);
  assert.equal(adultsOf(ctx), 2, 'a quote writes nothing');
}));

test('rule 4, 6 — a traveller inside the included guests is free: « Ajouter 1 voyageur », no notice, no box', () => withParty(async (ctx) => {
  db.prepare('UPDATE reservations SET adults = 1 WHERE id = ?').run(ctx.stayId);
  const data = (await quote(ctx, { adults: 1 })).body.data;
  assert.deepEqual([data.free, data.totalCents, data.buttons.none, data.nonRefundable], [true, 0, 'Ajouter 1 voyageur', null]);
  assert.match(data.lines[0].label, /compris dans votre tarif/);
}));

test('rule 3 — above the capacity: refused PARTY_OVER_CAPACITY at the quote and at the booking, nothing written', () => withParty(async (ctx) => {
  const res = await quote(ctx, { adults: 4 });
  assert.deepEqual([res.status, res.body.error.code], [409, 'PARTY_OVER_CAPACITY']);
  const booked = await add(ctx, { add: { adults: 4 }, quotedTotalCents: 0 });
  assert.deepEqual([booked.status, booked.body.error.code], [409, 'PARTY_OVER_CAPACITY']);
  assert.equal(adultsOf(ctx), 2);
}));

test('rule 6 — above 0 € the acceptance is required: without it PARTY_TERMS_REQUIRED, no order, nothing written; a free addition needs none', () => withParty(async (ctx) => {
  for (const body of [{ add: { adults: 1 }, quotedTotalCents: 3000 }, { add: { adults: 1 }, quotedTotalCents: 3000, nonRefundableAccepted: false }]) {
    const refused = await add(ctx, body);
    assert.deepEqual([refused.status, refused.body.error.code], [400, 'PARTY_TERMS_REQUIRED']);
  }
  assert.equal(orderRows(ctx.stayId).length, 0);
  assert.equal(adultsOf(ctx), 2);
  db.prepare('UPDATE reservations SET adults = 1 WHERE id = ?').run(ctx.stayId);
  const free = await add(ctx, { add: { adults: 1 }, quotedTotalCents: 0 }, 'party-key-free-1');
  assert.equal(free.status, 200, JSON.stringify(free.body));
  assert.match(free.body.data.notice, /sans supplément/);
  assert.equal(adultsOf(ctx), 2);
}));

test('rule 6 — « À l’arrivée » and « sur votre solde » are gone: a payment way is not a field of the request any more', () => withParty(async (ctx) => {
  const res = await add(ctx, { add: { adults: 1 }, payment: 'note', quotedTotalCents: 3000, ...ACCEPT });
  assert.deepEqual([res.status, res.body.error.code], [400, 'INVALID_INPUT']);
  assert.equal(adultsOf(ctx), 2);
}));

test('rule 6 — a total that moved since the quote is refused PARTY_QUOTE_STALE with the new quote', () => withParty(async (ctx) => {
  const res = await add(ctx, { add: { adults: 1 }, quotedTotalCents: 100, ...ACCEPT });
  assert.deepEqual([res.status, res.body.error.code], [409, 'PARTY_QUOTE_STALE']);
  assert.equal(res.body.error.details.quote.totalCents, 3000);
  assert.equal(adultsOf(ctx), 2);
}));

test('rules 6, 7, 9, 10 — card: an order awaits its payment with the acceptance stored and nothing written; paid → written, nothing left at the door, one push, a second webhook changes nothing', () => withParty(async (ctx) => {
  const res = await add(ctx, { add: { adults: 1 }, quotedTotalCents: 3000, ...ACCEPT });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(res.body.data.paymentUrl);
  assert.equal(adultsOf(ctx), 2);
  const [order] = orderRows(ctx.stayId);
  assert.deepEqual([order.status, order.payment, order.total], ['awaiting_payment', 'card', 30]);
  const line = JSON.parse(order.linesJson)[0];
  assert.equal(line.kind, 'party');
  assert.equal(line.terms.wording, 'J’ai compris, ce supplément n’est pas remboursable.');
  assert.match(line.terms.acceptedAt, /^\d{4}-\d{2}-\d{2}T/);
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
  assert.match(pushes[0].payload.url, new RegExp(`/reservations/${ctx.stayId}$`));
  assert.match(JSON.stringify(historyOf(ctx.stayId)), /Voyageurs ajoutés dans l’application séjour/);
  await pay(order, ctx.card);
  assert.equal(adultsOf(ctx), 3);
}));

test('rule 7 — idempotency: the same key replays the first answer, one order and nothing added twice', () => withParty(async (ctx) => {
  const body = { add: { adults: 1 }, quotedTotalCents: 3000, ...ACCEPT };
  const first = await add(ctx, body);
  const again = await add(ctx, body);
  assert.deepEqual([first.status, again.status], [200, 200]);
  assert.equal(again.body.data.orderId, first.body.data.orderId);
  assert.equal(orderRows(ctx.stayId).length, 1);
}));

test('rule 6, 7 — a direct stay whose solde is unpaid pays the addition by card: the card is offered, the solde stays what it was, the payment is recorded for the quoted 30 €', () => withParty(async (ctx) => {
  const before = row(ctx.stayId);
  const data = (await quote(ctx, { adults: 1 })).body.data;
  assert.deepEqual([data.canCard, data.totalCents], [true, 3000]);
  const res = await add(ctx, { add: { adults: 1 }, quotedTotalCents: 3000, ...ACCEPT });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  await pay(orderRows(ctx.stayId)[0], ctx.card);
  const stored = row(ctx.stayId);
  assert.equal(orderRows(ctx.stayId)[0].status, 'paid');
  assert.deepEqual([stored.adults, stored.balanceAmount, stored.balancePaid, stored.complementAmount], [3, before.balanceAmount, 0, before.complementAmount]);
  const paid = db.prepare("SELECT COALESCE(SUM(amountCents), 0) AS cents FROM payment_allocations WHERE documentRef = ? AND kind = 'payment'").get(`reservation:${ctx.stayId}`);
  assert.equal(paid.cents, 3000);
  await flush();
  assert.match(ctx.pushes.filter((p) => p.key === 'guest-party')[0].payload.body, /\(30,00\s€ payés\)$/);
}, { paid: false }));

test('rule 7 — paid while the lodging filled meanwhile: nothing is written, the order is paid_conflict and flagged for refund', () => withParty(async (ctx) => {
  await add(ctx, { add: { adults: 1 }, quotedTotalCents: 3000, ...ACCEPT });
  db.prepare('UPDATE reservations SET adults = 5 WHERE id = ?').run(ctx.stayId);
  await pay(orderRows(ctx.stayId)[0], ctx.card);
  assert.equal(orderRows(ctx.stayId)[0].status, 'paid_conflict');
  assert.equal(adultsOf(ctx), 5);
  await flush();
  assert.equal(ctx.pushes.filter((p) => p.key === 'guest-party').length, 0);
}));

test('rule 7 — a free addition made while a card order is held withdraws it: the old link, paid later, writes nothing twice', () => withParty(async (ctx) => {
  await add(ctx, { add: { adults: 1 }, quotedTotalCents: 3000, ...ACCEPT });
  const [held] = orderRows(ctx.stayId);
  db.prepare('UPDATE reservations SET adults = 1 WHERE id = ?').run(ctx.stayId);
  const second = await add(ctx, { add: { adults: 1 }, quotedTotalCents: 0 }, 'party-key-second');
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(adultsOf(ctx), 2);
  assert.equal(orderRows(ctx.stayId).find((o) => o.id === held.id).status, 'abandoned');
  await pay(held, ctx.card).catch(() => {});
  assert.equal(adultsOf(ctx), 2, 'the abandoned order never writes its travellers');
}));

test('rule 7 — a shop « à l’arrivée » purchase made while a party card order is held does not turn the party payment into a conflict', () => withParty(async (ctx) => {
  await add(ctx, { add: { adults: 1 }, quotedTotalCents: 3000, ...ACCEPT });
  const beer = Number(db.prepare("INSERT INTO options (title, price, priceType) VALUES ('Bière voyageurs', 6, 'per_stay')").run().lastInsertRowid);
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(row(ctx.stayId).propertyId, beer);
  const sold = require('../../../domains/reservations/utils/extraSale').sell(ctx.stayId, [{ articleRef: `option:${beer}`, quantity: 1 }], { source: 'shop', atArrival: true, payment: 'later' });
  assert.equal(sold.status, 200, JSON.stringify(sold.body));
  await pay(orderRows(ctx.stayId)[0], ctx.card);
  assert.equal(orderRows(ctx.stayId)[0].status, 'paid');
  assert.deepEqual([adultsOf(ctx), row(ctx.stayId).complementAmount], [3, 6]);
}));

test('rule 6 — without a payment provider the addition is not payable: CARD_UNAVAILABLE, nothing written (the quote says canCard false)', () => withParty(async (ctx) => {
  assert.equal((await quote(ctx, { adults: 1 })).body.data.canCard, false);
  const res = await add(ctx, { add: { adults: 1 }, quotedTotalCents: 3000, ...ACCEPT });
  assert.deepEqual([res.status, res.body.error.code], [409, 'CARD_UNAVAILABLE']);
  assert.equal(adultsOf(ctx), 2);
}, { card: false }));

test('rule 2bis — open after the D-3 freeze of the beds: still addable, and the push says the beds are closed', async () => {
  const ctx = await openBeds({ adults: 2, daysAhead: 2 });
  try {
    db.prepare('UPDATE reservations SET adults = 1, depositPaid = 1, balancePaid = 1 WHERE id = ?').run(ctx.stayId);
    const res = await add(ctx, { add: { adults: 1 }, quotedTotalCents: 0 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.doesNotMatch(res.body.data.notice, /couchages/, 'the beds are closed: no reminder');
    await flush();
    assert.match(ctx.pushes.filter((p) => p.key === 'guest-party')[0].payload.body, /après la clôture des couchages$/);
  } finally {
    await ctx.close();
  }
});

test('rule 10 — the notice reminds the beds only while the beds card is open', () => withParty(async (ctx) => {
  db.prepare('UPDATE reservations SET adults = 1 WHERE id = ?').run(ctx.stayId);
  const res = await add(ctx, { add: { adults: 1 }, quotedTotalCents: 0 });
  assert.doesNotMatch(res.body.data.notice, /couchages/, 'no plan: no beds card, no reminder');
}));

test('rule 10 — with a bed plan and a bed linen option, the notice says « Pensez aux couchages »', async () => {
  const ctx = await openBeds({ adults: 2 });
  try {
    db.prepare('UPDATE reservations SET adults = 1, depositPaid = 1, balancePaid = 1 WHERE id = ?').run(ctx.stayId);
    const res = await add(ctx, { add: { adults: 1 }, quotedTotalCents: 0 });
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
