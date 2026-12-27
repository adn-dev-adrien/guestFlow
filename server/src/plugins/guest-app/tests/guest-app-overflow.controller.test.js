// specs/guest-app/guest-app-party-and-beds.md section D (rules 32-38) — the overflow lodging offered on « Voyageurs » through the guest API on the real core: the card of the page, the
// one combined quote, the one card order, the linked reservation created once paid (or `paid_conflict` when the lodging was taken meanwhile), one link per stay, the push.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./overflowFixtures');

const {
  db, ANNEX, fakeProvider, flush, nameAnnex, openArrival, orderRows, row, todayIso, wallClockToDate,
} = fx;
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../domains/payments/utils/paymentEffectDeps');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');

const URL = '/public/v1/guest';
const pay = (order, card) => {
  const link = db.prepare('SELECT * FROM payment_links WHERE id = ?').get(order.paymentLinkId);
  card.pay(link.providerLinkId);
  return processPaidLink({
    ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() },
  });
};

db.prepare(`UPDATE properties SET basePriceIncludedGuests = 2, extraGuestPrice = 10, extraGuestPriceUnit = 'per_night', maxGuests = 5, maxBabies = 1, name = 'La Granja' WHERE id >= 9701 AND id < 9800`).run();
const rival = () => db.prepare("INSERT OR IGNORE INTO clients (id, firstName, lastName) VALUES (9899, 'Autre', 'Client')").run();

async function withOverflow(fn, { named = true, ...options } = {}) {
  const card = fakeProvider();
  db.prepare('DELETE FROM guest_overflow_links').run();
  db.prepare('DELETE FROM reservations WHERE propertyId = ?').run(ANNEX);
  const ctx = await openArrival({ daysAhead: 10, now: wallClockToDate(todayIso(), '12:00'), card, guestHost: 'sejour.example.test', ...options });
  db.prepare('UPDATE reservations SET depositPaid = 1, balancePaid = 1 WHERE id = ?').run(ctx.stayId);
  if (named) nameAnnex(ctx.propertyId);
  try {
    await fn({ card, ...ctx });
  } finally {
    await ctx.close();
  }
}
const quote = (ctx, body) => ctx.call('POST', `${URL}/party/quote`, body);
const book = (ctx, body, key = 'overflow-key-0001') => fetch(`${ctx.base}${URL}/party`, {
  method: 'POST', headers: { 'content-type': 'application/json', cookie: ctx.cookies.value, 'Idempotency-Key': key }, body: JSON.stringify(body),
}).then(async (res) => ({ status: res.status, body: await res.json() }));
const annexStays = () => db.prepare('SELECT * FROM reservations WHERE propertyId = ?').all(ANNEX);

test('rule 33 — the page offers the overflow lodging: name, description, capacity, its sentence; none when the Studio names none', () => withOverflow(async (ctx) => {
  const data = (await ctx.call('GET', `${URL}/party`)).body.data;
  assert.deepEqual([data.overflow.offered, data.overflow.free, data.overflow.name, data.overflow.maxGuests], [true, true, 'Annexe Granja', 2]);
  assert.equal(data.overflow.description, 'Chambre indépendante avec salle de bain privative');
  assert.equal(data.overflow.sentence, 'Chambre indépendante avec salle de bain privative : jusqu’à 2 personnes');
}));

test('rule 32 — no overflow lodging named: nothing offered', () => withOverflow(async (ctx) => {
  assert.equal((await ctx.call('GET', `${URL}/party`)).body.data.overflow.offered, false);
}, { named: false }));

test('rule 33 — the overflow lodging taken on a night: the card says so, and a quote with it is refused ANNEX_NOT_FREE', () => withOverflow(async (ctx) => {
  rival();
  const stay = row(ctx.stayId);
  fx.core.stay({ propertyId: ANNEX, clientId: 9899, startDate: stay.startDate });
  const data = (await ctx.call('GET', `${URL}/party`)).body.data;
  assert.deepEqual([data.overflow.offered, data.overflow.free], [true, false]);
  assert.equal(data.overflow.sentence, 'Annexe Granja n’est pas libre à vos dates.');
  const res = await quote(ctx, { add: { adults: 3 }, overflowPersons: 2 });
  assert.deepEqual([res.status, res.body.error.code], [409, 'ANNEX_NOT_FREE']);
}));

test('rule 35 — +3 with 2 at the overflow lodging: one total = main supplement for 1 + the overflow lodging, lines naming their lodging', () => withOverflow(async (ctx) => {
  const res = await quote(ctx, { add: { adults: 3 }, overflowPersons: 2 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const { data } = res.body;
  const labels = data.lines.map((l) => l.label);
  assert.match(labels[0], /voyageur supplémentaire.* · La Granja$/);
  assert.ok(labels.some((l) => /^Annexe Granja pour 2 personnes · 3 nuits × 120,00\s€$/.test(l)), labels.join(' | '));
  assert.ok(labels.includes('Taxe de séjour à Annexe Granja'));
  assert.equal(data.lines[0].amountCents, 3000);
  assert.equal(data.totalCents, data.lines.reduce((n, l) => n + l.amountCents, 0));
  assert.equal(data.totalCents, 3000 + 36000 + 900);
  assert.equal(data.canCard, true);
  assert.equal(Number(row(ctx.stayId).adults), 2, 'a quote writes nothing');
}));

test('rule 34 — persons above the overflow lodging capacity or above the added travellers: refused', () => withOverflow(async (ctx) => {
  assert.equal((await quote(ctx, { add: { adults: 3 }, overflowPersons: 3 })).status, 409);
  assert.equal((await quote(ctx, { add: { adults: 1 }, overflowPersons: 2 })).status, 409);
}));

test('rule 36 — card: an order awaits its payment, nothing is written; paid → main travellers + the linked reservation, the link stored once, one push naming the overflow lodging', () => withOverflow(async (ctx) => {
  const total = (await quote(ctx, { add: { adults: 3 }, overflowPersons: 2 })).body.data.totalCents;
  const res = await book(ctx, { add: { adults: 3 }, overflowPersons: 2, quotedTotalCents: total, nonRefundableAccepted: true });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const order = orderRows(ctx.stayId)[0];
  assert.deepEqual([order.status, order.payment, order.total], ['awaiting_payment', 'card', total / 100]);
  assert.equal(Number(row(ctx.stayId).adults), 2);
  assert.equal(annexStays().length, 0);
  await pay(order, ctx.card);
  assert.equal(orderRows(ctx.stayId)[0].status, 'paid');
  assert.equal(Number(row(ctx.stayId).adults), 3);
  const [annex] = annexStays();
  assert.deepEqual([Number(annex.adults), annex.clientId, annex.startDate, annex.balancePaid], [2, row(ctx.stayId).clientId, row(ctx.stayId).startDate, 1]);
  const link = db.prepare('SELECT * FROM guest_overflow_links WHERE reservationId = ?').all(ctx.stayId);
  assert.deepEqual(link.map((l) => l.overflowReservationId), [annex.id]);
  await pay(orderRows(ctx.stayId)[0], ctx.card).catch(() => {});
  assert.equal(annexStays().length, 1, 'a second webhook creates nothing');
  await flush();
  const pushes = ctx.pushes.filter((p) => p.key === 'guest-party');
  assert.equal(pushes.length, 1);
  assert.match(pushes[0].payload.body, /^La Granja · \+3 voyageurs dont 2 à Annexe Granja \(399,00\s€ payés\)$/);
  const after = (await ctx.call('GET', `${URL}/party`)).body.data;
  assert.equal(after.overflow.offered, false, 'one overflow reservation per stay');
}));

test('rule 36 — the overflow lodging taken while the card was open: paid_conflict, nothing written, flagged for refund', () => withOverflow(async (ctx) => {
  const total = (await quote(ctx, { add: { adults: 3 }, overflowPersons: 2 })).body.data.totalCents;
  await book(ctx, { add: { adults: 3 }, overflowPersons: 2, quotedTotalCents: total, nonRefundableAccepted: true });
  rival();
  const stay = row(ctx.stayId);
  fx.core.stay({ propertyId: ANNEX, clientId: 9899, startDate: stay.startDate });
  await pay(orderRows(ctx.stayId)[0], ctx.card);
  assert.equal(orderRows(ctx.stayId)[0].status, 'paid_conflict');
  assert.equal(Number(row(ctx.stayId).adults), 2);
  assert.equal(annexStays().length, 1, 'only the rival stay');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM guest_overflow_links').get().n, 0);
}));

test('rule 35 — the overflow lodging needs the non-refundable acceptance: refused without it', () => withOverflow(async (ctx) => {
  const total = (await quote(ctx, { add: { adults: 3 }, overflowPersons: 2 })).body.data.totalCents;
  const res = await book(ctx, { add: { adults: 3 }, overflowPersons: 2, quotedTotalCents: total });
  assert.equal(res.status, 400);
  assert.equal(annexStays().length, 0);
}));
