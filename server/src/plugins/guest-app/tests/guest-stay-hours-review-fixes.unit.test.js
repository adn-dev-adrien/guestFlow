// specs/guest-app/guest-app-early-late-booking.md rules 4, 15, 16 — through the real routes: the refund notice names the last refundable day (J-3), a lowering of hours still on the note
// says « Retiré de la note », ONE hours order follows the note (updated, then removed), a card order keeps only the hour the guest changed, a one-night stay keeps its arrival part.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');
const arrivalTime = require('../arrivalTime');

const {
  db, fakeProvider, openArrival, orderRows, row, todayIso, addDaysToIsoDate, wallClockToDate,
} = fx;
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../domains/payments/utils/paymentEffectDeps');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');

const URL = '/public/v1/guest';
const refundable = () => ({ daysAhead: 10, now: wallClockToDate(addDaysToIsoDate(todayIso(), 5), '12:00') });
const hoursOrders = (stayId) => orderRows(stayId).filter((order) => order.payment === 'note' && order.linesJson.includes('"kind":"arrivalTime"'));

function addLateOption(propertyId) {
  const id = Number(db.prepare(`INSERT INTO options (title, priceType, price, autoOptionType, autoEnabled, autoPricingMode, autoFullNightThreshold)
    VALUES ('Départ tardif', 'per_stay', 0, 'late_check_out', 1, 'proportional', '17:00')`).run().lastInsertRowid);
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(propertyId, id);
  return id;
}

test('rule 16 — the notice names J-3, the last refundable day (the server refuses from J-2)', async () => {
  const ctx = await openArrival(refundable());
  try {
    const { body } = await ctx.call('GET', `${URL}/arrival-time`);
    assert.equal(body.data.refundNotice, `Annulable et remboursable jusqu’au ${arrivalTime.longDate(addDaysToIsoDate(ctx.startDate, -3), 'fr')} ; ensuite, plus de remboursement.`);
  } finally { await ctx.close(); }
});

test('rules 15-16 — hours on the note: one order that follows them, a lowering says « Retiré de la note », then the order goes', async () => {
  const ctx = await openArrival(refundable());
  try {
    addLateOption(row(ctx.stayId).propertyId);
    const book = async (hours) => {
      const quoted = await ctx.call('POST', `${URL}/arrival-time/quote`, hours);
      assert.equal(quoted.status, 200, JSON.stringify(quoted.body));
      const saved = await ctx.call('POST', `${URL}/arrival-time`, { ...hours, payment: quoted.body.data.total > 0 ? 'note' : 'none', acceptedTotal: quoted.body.data.total });
      assert.equal(saved.status, 200, JSON.stringify(saved.body));
      return quoted.body.data;
    };
    await book({ time: '14:00', checkOutTime: '12:00' });
    assert.equal(hoursOrders(ctx.stayId).length, 1);
    const both = hoursOrders(ctx.stayId)[0].total;
    await book({ time: '15:00', checkOutTime: '12:00' });
    assert.equal(hoursOrders(ctx.stayId).length, 1, 'one order, not one per change');
    assert.ok(hoursOrders(ctx.stayId)[0].total < both, 'its amount follows the lowering');

    const lowering = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '16:00', checkOutTime: '10:00' });
    assert.equal(lowering.status, 200, JSON.stringify(lowering.body));
    assert.equal(lowering.body.data.refundLabel, undefined);
    assert.match(lowering.body.data.takenOffLabel, /€/);
    await book({ time: '16:00', checkOutTime: '10:00' });
    assert.equal(hoursOrders(ctx.stayId).length, 0, 'nothing left on the note: the order goes');
  } finally { await ctx.close(); }
});

test('rule 16 — a card order keeps only the hour the guest changed: an operator change of the other end during the hold is not reverted', async () => {
  const card = fakeProvider();
  const ctx = await openArrival({ card, guestHost: 'sejour.example.test', ...refundable() });
  try {
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '14:00' });
    const res = await ctx.call('POST', `${URL}/arrival-time`, { time: '14:00', payment: 'card', acceptedTotal: quote.body.data.total });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const [order] = orderRows(ctx.stayId);
    const line = JSON.parse(order.linesJson)[0];
    assert.deepEqual([line.time, line.checkOutTime], ['14:00', null]);
    db.prepare("UPDATE reservations SET checkOutTime = '11:00' WHERE id = ?").run(ctx.stayId);
    const link = db.prepare('SELECT * FROM payment_links WHERE id = ?').get(order.paymentLinkId);
    card.pay(link.providerLinkId);
    await processPaidLink({
      ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() },
    });
    assert.deepEqual([row(ctx.stayId).checkInTime, row(ctx.stayId).checkOutTime], ['14:00', '11:00']);
  } finally { await ctx.close(); }
});

test('rule 4 — a one-night stay keeps the arrival part on the arrival day; a longer stay loses it on the eve of the departure', () => {
  const night = { startDate: '2099-07-06', endDate: '2099-07-07', validated: false };
  assert.equal(arrivalTime.arrivalPartShows({ ...night, today: '2099-07-06' }), true);
  assert.equal(arrivalTime.arrivalPartShows({ ...night, today: '2099-07-06', validated: true }), false);
  assert.equal(arrivalTime.arrivalPartShows({ startDate: '2099-07-06', endDate: '2099-07-08', validated: false, today: '2099-07-07' }), false);
});

test('rule 7 — a booked hour reads « Déjà réservée », a dearer one « + difference », a cheaper one « − what goes back » while refundable and no price after, a free one « Incluse »', () => {
  const entry = (extra) => ({ state: 'early', surchargeCents: 0, owedCents: 0, current: false, ...extra });
  assert.equal(arrivalTime.timeView(entry({ surchargeCents: 12500, current: true })).priceLabel, 'Déjà réservée');
  assert.match(arrivalTime.timeView(entry({ surchargeCents: 18750, owedCents: 6250 })).priceLabel, /^\+ /);
  assert.match(arrivalTime.timeView(entry({ surchargeCents: 5000 }), 'fr', { billedCents: 12500, refundable: true }).priceLabel, /^− 75\s€$/);
  assert.equal(arrivalTime.timeView(entry({ surchargeCents: 5000 }), 'fr', { billedCents: 12500, refundable: false }).priceLabel, null);
  assert.equal(arrivalTime.timeView({ state: 'included', surchargeCents: 0, owedCents: 0 }).priceLabel, 'Incluse');
});
