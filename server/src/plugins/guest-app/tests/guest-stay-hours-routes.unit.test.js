// specs/guest-app/guest-app-early-late-booking.md rule 10, rule 15, rule 17, rule 18, rule 22 — both hours through the real routes: one quote, one save, written on the fiche, the answer recorded,
// the order on « Ma note » like a shop purchase, the price asked again when it moved.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');

const { db, openArrival, row } = fx;
const URL = '/public/v1/guest';

function addLateOption(propertyId) {
  const id = Number(db.prepare(`INSERT INTO options (title, priceType, price, autoOptionType, autoEnabled, autoPricingMode, autoFullNightThreshold)
    VALUES ('Départ tardif', 'per_stay', 0, 'late_check_out', 1, 'proportional', '17:00')`).run().lastInsertRowid);
  db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(propertyId, id);
  return id;
}

test('the departure list, one quote for both hours, one save written on the fiche and recorded', async () => {
  const ctx = await openArrival();
  try {
    addLateOption(row(ctx.stayId).propertyId);
    const list = await ctx.call('GET', `${URL}/arrival-time`);
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.equal(list.body.data.answered, false);
    const departure = Object.fromEntries(list.body.data.departure.times.map((t) => [t.time, t]));
    assert.equal(departure['12:00'].included, false);
    assert.equal(departure['10:00'].included, true);

    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '14:00', checkOutTime: '12:00' });
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    assert.equal(quote.body.data.lines.length, 2);
    const { total } = quote.body.data;

    const stale = await ctx.call('POST', `${URL}/arrival-time`, { time: '14:00', checkOutTime: '12:00', payment: 'note', acceptedTotal: total + 1 });
    assert.deepEqual([stale.status, stale.body.error.code], [409, 'PRICE_CHANGED']);

    const done = await ctx.call('POST', `${URL}/arrival-time`, {
      time: '14:00', checkOutTime: '12:00', payment: 'note', acceptedTotal: total, expectedCurrent: { time: '16:00', checkOutTime: '10:00' },
    });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.deepEqual([row(ctx.stayId).checkInTime, row(ctx.stayId).checkOutTime], ['14:00', '12:00']);

    const again = await ctx.call('GET', `${URL}/arrival-time`);
    assert.equal(again.body.data.answered, true);
    assert.equal(again.body.data.arrival.current, '14:00');
    assert.equal(again.body.data.departure.current, '12:00');
  } finally { await ctx.close(); }
});

test('the hours order is on « Mes commandes » like a shop purchase, with its two labels', async () => {
  const ctx = await openArrival();
  try {
    addLateOption(row(ctx.stayId).propertyId);
    const { body } = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '14:00', checkOutTime: '12:00' });
    const saved = await ctx.call('POST', `${URL}/arrival-time`, { time: '14:00', checkOutTime: '12:00', payment: 'note', acceptedTotal: body.data.total });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const orders = await ctx.call('GET', `${URL}/orders`);
    assert.equal(orders.status, 200, JSON.stringify(orders.body));
    const text = JSON.stringify(orders.body.data);
    assert.match(text, /Arrivée anticipée · 14 h/);
    assert.match(text, /Départ tardif · 12 h/);
  } finally { await ctx.close(); }
});
