// specs/guest-app/guest-bath-session-move.md rules 10-14 — the evening of a moved session, wherever the stay bills it (the session's own line, the SAS's component,
// a supplement line), against the arrival SAS and an awaited card payment; the history, the push and the durations of a move.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;
const fx = require('./guestArrivalFixtures');
const { db, fakeProvider, flush, openArrival, orderRows, row } = fx;
const extraSale = require('../../../domains/reservations/utils/extraSale');
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../domains/payments/utils/paymentEffectDeps');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');
const schedulingModel = require('../../hourly-resources/schedulingModel');
const reservationsModel = require('../../../domains/reservations/models/reservationsModel');

const BATH = fx.addBath({ id: 277, price: 30 });
db.prepare("UPDATE resources SET showsPlanningCard = 1, hourlyEveningStart = '19:00', hourlyEveningRate = 40, heatUpMinutes = 0, openTime = '08:00', closeTime = '22:00' WHERE id = ?").run(BATH);
fx.sell('resource', BATH);
for (let p = 9701; p <= 9720; p += 1) db.prepare('INSERT OR IGNORE INTO resource_properties (resourceId, propertyId) VALUES (?, ?)').run(BATH, p);
const URL = `/public/v1/guest/shop/resources/${BATH}/shifts`;
const end = (start) => `${String(Number(start.slice(0, 2)) + 1).padStart(2, '0')}:00`;

async function withStay(sessions, run, options = {}) {
  const card = fakeProvider();
  const ctx = await openArrival({ card, guestHost: 's.example.test', daysAhead: 3, ...options });
  const day = (d) => fx.addDaysToIsoDate(ctx.startDate, d);
  try {
    for (const [d, start] of sessions) {
      const sold = extraSale.sell(ctx.stayId, [{ articleRef: `resource:${BATH}`, quantity: 1, sessions: [{ date: day(d), start, end: end(start) }] }], { source: 'shop', now: ctx.at });
      assert.equal(sold.status, 200, JSON.stringify(sold.body));
    }
    const target = async (d, start, to) => {
      const answer = await ctx.call('GET', `${URL}?date=${day(d)}&start=${start}`);
      return answer.body.data.days.find((x) => x.date === day(d)).slots.find((s) => s.start === to);
    };
    const move = (d, start, to, extra = {}) => ctx.call('POST', URL, { date: day(d), start, to, ...extra });
    const price = () => Math.round(row(ctx.stayId).finalPrice * 100);
    const sasOwes = () => schedulingModel.create(db).storedSupplements(reservationsModel.getByIdWithDetails(ctx.stayId)).reduce((sum, s) => sum + s.amount, 0);
    await run({ ...ctx, card, day, target, move, price, sasOwes });
  } finally {
    db.prepare('DELETE FROM reservation_resources WHERE resourceId = ?').run(BATH);
    await ctx.close();
  }
}

function pay(order, card) {
  const link = db.prepare('SELECT * FROM payment_links WHERE id = ?').get(order.paymentLinkId);
  card.pay(link.providerLinkId);
  return processPaidLink({ ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() } });
}

test('rule 11 — a session sold in the evening, not collected: its line goes down with the day, and back it is billed once', () => withStay([[0, '20:00']], async (s) => {
  const sold = s.price();
  const down = await s.target(0, '20:00', '17:00');
  assert.match(down.priceLabel, /baisse de 10/);
  assert.equal((await s.move(0, '20:00', '17:00', { acceptedTotal: 0 })).status, 200);
  assert.equal(s.price(), sold - 1000);
  assert.equal(s.sasOwes(), 0);
  assert.equal((await s.target(0, '17:00', '20:00')).supplement, 10);
  assert.equal((await s.move(0, '17:00', '20:00', { payment: 'note', acceptedTotal: 10 })).status, 200);
  assert.equal(s.price(), sold, 'the same evening, once');
  assert.equal(s.sasOwes(), 0, 'the arrival SAS bills it no more');
}));

test('rule 11 — an evening the SAS put on the line and collected is kept, and nothing is owed back', () => withStay([[0, '17:00']], async (s) => {
  db.prepare('UPDATE reservation_resources SET sessions = ?, totalPrice = 40, inComplement = 1, components = ? WHERE reservationId = ?').run(
    JSON.stringify([{ date: s.day(0), start: '20:00', end: '21:00' }]),
    JSON.stringify([{ kind: 'base', hours: 1, unitPrice: 30, cents: 3000 }, { kind: 'evening', cents: 1000 }, { kind: 'free', minutes: 0, cents: 0 }]), s.stayId,
  );
  db.prepare('UPDATE reservations SET complementPaid = 1, finalPrice = finalPrice + 10 WHERE id = ?').run(s.stayId);
  const before = s.price();
  assert.match((await s.target(0, '20:00', '17:00')).priceLabel, /pas remboursable/);
  assert.equal((await s.move(0, '20:00', '17:00', { acceptedTotal: 0 })).status, 200);
  assert.equal(s.price(), before);
  assert.equal((await s.target(0, '17:00', '20:00')).supplement, 0);
}));

test('rule 11 — a supplement put on the note is not billed again by the arrival SAS', () => withStay([[0, '17:00']], async (s) => {
  assert.equal((await s.move(0, '17:00', '20:00', { payment: 'note' })).status, 200);
  assert.equal(s.sasOwes(), 0);
}));

test('rules 9, 11 — a card paid after another session went to the evening bills its own evening', () => withStay([[0, '17:00'], [1, '17:00']], async (s) => {
  const before = s.price();
  assert.equal((await s.move(0, '17:00', '20:00', { payment: 'card' })).status, 200);
  assert.equal((await s.move(1, '17:00', '20:00', { payment: 'note' })).status, 200);
  await pay(orderRows(s.stayId)[0], s.card);
  assert.equal(orderRows(s.stayId)[0].status, 'paid');
  assert.equal(s.price(), before + 2000);
}));

test('rules 9, 11 — two cards paid, two evenings billed', () => withStay([[0, '17:00'], [1, '17:00']], async (s) => {
  const before = s.price();
  await s.move(0, '17:00', '20:00', { payment: 'card' });
  await s.move(1, '17:00', '20:00', { payment: 'card' });
  for (const order of orderRows(s.stayId)) await pay(order, s.card);
  assert.equal(s.price(), before + 2000);
}));

test('rule 11 — an offered supplement covers its own session only', () => withStay([[0, '17:00'], [1, '17:00']], async (s) => {
  await s.move(0, '17:00', '20:00', { payment: 'note' });
  db.prepare('UPDATE reservation_custom_options SET offered = 1 WHERE reservationId = ?').run(s.stayId);
  assert.equal((await s.target(1, '17:00', '20:00')).supplement, 10);
}));

test('rule 14 — the history names the sessions and no hour that did not change', () => withStay([[0, '17:00']], async (s) => {
  await s.move(0, '17:00', '18:00');
  const entry = db.prepare('SELECT changedFields FROM reservation_history WHERE reservationId = ? ORDER BY id DESC').all(s.stayId).map((h) => h.changedFields).find((text) => text.includes('Séance'));
  assert.match(entry, /17:00/);
  assert.match(entry, /18:00 — Client — Mon séjour/);
  assert.doesNotMatch(entry, /Heure arrivée/);
}));

test('rule 13 — a first answer equal to the planned hour still tells the bath moved with it', () => withStay([[0, '17:00']], async (s) => {
  const answer = await s.call('POST', '/public/v1/guest/arrival-time', { time: '18:00', payment: 'none', bathShifts: [{ resourceId: BATH, date: s.startDate, start: '17:00', to: '18:00' }] });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  await flush();
  const bodies = s.pushes.map((p) => p.payload.body);
  assert.equal(bodies.length, 1);
  assert.match(bodies[0], /Arrivée confirmée à 18 h · Bain 17 h → 18 h/);
}, { checkInTime: '18:00' }));

test('rule 1 — a duration that is not a multiple of the listed slot moves too', () => withStay([], async (s) => {
  db.prepare('UPDATE resources SET slotDuration = 30, minimumUsageMinutes = 60 WHERE id = ?').run(BATH);
  try {
    const sold = extraSale.sell(s.stayId, [{ articleRef: `resource:${BATH}`, quantity: 1.5, sessions: [{ date: s.startDate, start: '17:00', end: '18:30' }] }], { source: 'shop', now: s.at });
    assert.equal(sold.status, 200, JSON.stringify(sold.body));
    const answer = await s.call('GET', `${URL}?date=${s.startDate}&start=17:00`);
    assert.equal(answer.body.data.movable, true, answer.body.data.message);
    const slot = answer.body.data.days.flatMap((d) => d.slots)[0];
    assert.equal((Number(slot.end.slice(0, 2)) * 60 + Number(slot.end.slice(3))) - (Number(slot.start.slice(0, 2)) * 60 + Number(slot.start.slice(3))), 90);
  } finally { db.prepare('UPDATE resources SET slotDuration = 60, minimumUsageMinutes = 60 WHERE id = ?').run(BATH); }
}));
