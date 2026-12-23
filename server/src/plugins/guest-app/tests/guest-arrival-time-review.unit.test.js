// specs/guest-app/guest-app-arrival-time.md rules 14, 15, 35, 40-42 — what the first review found in the guest app's side of the hour change: the lowered hour on the
// note, a lost answer replayed, the waiting card withdrawn, a payment not honoured shown to the staff, the standing deliveries, the hour the sheet saw, a bath moved alone
// by card, the pages of an arrival order without the shop, and the demo.
const test = require('node:test');
const assert = require('node:assert/strict');
const { skipWithout } = require('../../sdk/testing');
const fx = require('./guestArrivalFixtures');

const {
  db, earlyLine, fakeProvider, flush, openArrival, orderRows, row,
} = fx;
const { processPaidLink } = require('../../../domains/payments/utils/paymentPollRunner');
const { buildPaymentEffectDeps } = require('../../../domains/payments/utils/paymentEffectDeps');
const paymentLinksModel = require('../../../domains/payments/models/paymentLinksModel');
const createOrdersModel = require('../models/ordersModel');
const labels = require('../orderLabels');
const { defaultModules } = require('../modules');
const extraSale = require('../../../domains/reservations/utils/extraSale');

const URL = '/public/v1/guest';
const linkOf = (order) => db.prepare('SELECT * FROM payment_links WHERE id = ?').get(order.paymentLinkId);
const pay = (link, card) => {
  card.pay(link.providerLinkId);
  return processPaidLink({
    ...buildPaymentEffectDeps(), link: paymentLinksModel.findById(link.id), paidPayment: { paid: true, paymentId: `pay_${link.providerLinkId}`, paidAt: new Date().toISOString() },
  });
};
const keyed = (ctx, key) => (url, body) => fetch(`${ctx.base}${url}`, {
  method: 'POST', headers: { 'content-type': 'application/json', cookie: ctx.cookies.value, 'Idempotency-Key': key }, body: JSON.stringify(body),
}).then(async (res) => ({ status: res.status, body: await res.json() }));

const BATH = fx.addBath({ id: 79, price: 30 });
db.prepare("UPDATE resources SET hourlyEveningStart = '19:00', hourlyEveningRate = 40, heatUpMinutes = 0 WHERE id = ?").run(BATH);
fx.sell('resource', BATH);
for (let property = 9701; property <= 9720; property += 1) db.prepare('INSERT OR IGNORE INTO resource_properties (resourceId, propertyId) VALUES (?, ?)').run(BATH, property);
const sellBath = (ctx, start, end) => {
  const sold = extraSale.sell(ctx.stayId, [{ articleRef: `resource:${BATH}`, quantity: 1, sessions: [{ date: ctx.startDate, start, end }] }], { source: 'shop', now: ctx.at });
  assert.equal(sold.status, 200, JSON.stringify(sold));
};

async function within(options, fn) {
  const ctx = await openArrival(options);
  try {
    await fn(ctx);
  } finally {
    db.prepare('DELETE FROM reservation_resources WHERE resourceId = ?').run(BATH);
    await ctx.close();
  }
}

test('I3 — a lowered hour on the note: the quote and the label never go negative, the app\'s acceptedTotal is accepted', async () => {
  await within({}, async (ctx) => {
    const early = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '14:00' });
    assert.equal((await ctx.call('POST', `${URL}/arrival-time`, { time: '14:00', payment: 'note', acceptedTotal: early.body.data.total })).status, 200);
    const lower = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '17:00' });
    assert.deepEqual([lower.body.data.total, lower.body.data.totalLabel.replace(/\s/g, ' '), lower.body.data.canNote, lower.body.data.canCard], [0, '0 €', false, false], JSON.stringify(lower.body));
    const saved = await ctx.call('POST', `${URL}/arrival-time`, { time: '17:00', payment: 'none', acceptedTotal: lower.body.data.total });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(row(ctx.stayId).checkInTime, '17:00');
    assert.ok(earlyLine(ctx.stayId), 'from J-2 the surcharge stays due (early-late-booking rule 16): the line stays with the hour');
  });
});

test('M3 — a free or note save replayed under the same Idempotency-Key answers the first result and writes nothing twice', async () => {
  await within({}, async (ctx) => {
    const send = keyed(ctx, 'arrival-key-note-1');
    const first = await send(`${URL}/arrival-time`, { time: '14:00', payment: 'note', acceptedTotal: 40 });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const history = () => db.prepare('SELECT COUNT(*) AS n FROM reservation_history WHERE reservationId = ?').get(ctx.stayId).n;
    const written = history();
    const again = await send(`${URL}/arrival-time`, { time: '14:00', payment: 'note', acceptedTotal: 40 });
    assert.deepEqual([again.status, again.body], [200, first.body], 'the lost answer comes back as it was');
    assert.equal(history(), written);
    const free = keyed(ctx, 'arrival-key-free-1');
    const one = await free(`${URL}/arrival-time`, { time: '18:00', payment: 'none', acceptedTotal: 0 });
    const two = await free(`${URL}/arrival-time`, { time: '18:00', payment: 'none', acceptedTotal: 0 });
    assert.deepEqual([one.status, two.status, two.body], [200, 200, one.body]);
  });
});

test('I4 — any successful change withdraws the arrival order still awaited, and its link', async () => {
  const card = fakeProvider();
  await within({ card, guestHost: 'sejour.example.test' }, async (ctx) => {
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '14:00' });
    await ctx.call('POST', `${URL}/arrival-time`, { time: '14:00', payment: 'card', acceptedTotal: quote.body.data.total });
    assert.equal(orderRows(ctx.stayId)[0].status, 'awaiting_payment');
    const free = await ctx.call('POST', `${URL}/arrival-time`, { time: '18:00', payment: 'none', acceptedTotal: 0 });
    assert.equal(free.status, 200, JSON.stringify(free.body));
    assert.equal(orderRows(ctx.stayId)[0].status, 'abandoned');
    const me = await ctx.call('GET', `${URL}/me`);
    assert.equal(me.body.data.arrivalTime.state, 'said', 'no waiting payment left on the card');
  });
});

test('I6 — a paid arrival order that could not be honoured shows in the staff list with an hour\'s words; the others stay out', async () => {
  const card = fakeProvider();
  await within({ card, guestHost: 'sejour.example.test' }, async (ctx) => {
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '14:00' });
    await ctx.call('POST', `${URL}/arrival-time`, { time: '14:00', payment: 'card', acceptedTotal: quote.body.data.total });
    const model = createOrdersModel(db);
    assert.deepEqual(model.listForStaff({ all: true }).filter((o) => o.reservationId === ctx.stayId), [], 'awaiting: nothing to show');
    db.prepare('UPDATE reservations SET checkInDone = 1 WHERE id = ?').run(ctx.stayId);
    await pay(linkOf(orderRows(ctx.stayId)[0]), card);
    await flush();
    const listed = model.listForStaff({ all: true }).filter((o) => o.reservationId === ctx.stayId);
    assert.deepEqual(listed.map((o) => o.status), ['paid_conflict']);
    assert.equal(labels.lineLabel(listed[0].lines[0]), 'Arrivée anticipée · 14 h');
    assert.match(ctx.pushes.at(-1).payload.body, /heure ou séance plus disponible, heure non enregistrée : à rembourser$/);
    assert.doesNotMatch(ctx.pushes.at(-1).payload.body, /article ou prix/);
  });
});

test('I8 — the hour the sheet read is checked: another hour on the fiche answers CURRENT_CHANGED with the fresh list, nothing written', async () => {
  await within({}, async (ctx) => {
    const read = await ctx.call('GET', `${URL}/arrival-time`);
    assert.equal(read.body.data.arrival.current, '16:00');
    db.prepare("UPDATE reservations SET checkInTime = '19:00' WHERE id = ?").run(ctx.stayId);
    const refused = await ctx.call('POST', `${URL}/arrival-time`, { time: '17:00', payment: 'none', acceptedTotal: 0, expectedCurrent: { time: '16:00' } });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal(refused.body.error.code, 'CURRENT_CHANGED');
    assert.equal(refused.body.error.details.arrival.current, '19:00');
    assert.ok(refused.body.error.details.arrival.times.some((t) => t.time === '19:00' && t.label));
    assert.equal(row(ctx.stayId).checkInTime, '19:00');
    const kept = await ctx.call('POST', `${URL}/arrival-time`, { time: '17:00', payment: 'none', acceptedTotal: 0, expectedCurrent: { time: '19:00' } });
    assert.equal(kept.status, 200, JSON.stringify(kept.body));
  });
});

test('I7 — the standing orders of the arrival day delivered before the new hour move to the next slot, and the answer says so', async () => {
  await within({}, async (ctx) => {
    const day = ctx.startDate;
    const insert = db.prepare(`INSERT INTO guest_orders (reservationId, sessionId, payment, status, linesJson, total, deliverAt, createdAt, collectAt, confirmedAt)
      VALUES (?, (SELECT max(id) FROM guest_sessions), 'note', 'confirmed', ?, 6, ?, ?, 'arrival', ?)`);
    const lines = JSON.stringify([{ kind: 'option', id: 9901, title: 'Cidre', quantity: 1 }]);
    insert.run(ctx.stayId, lines, `${day}T14:30:00.000Z`, new Date().toISOString(), new Date().toISOString());
    const saved = await ctx.call('POST', `${URL}/arrival-time`, { time: '19:00', payment: 'none', acceptedTotal: 0 });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const [order] = orderRows(ctx.stayId);
    assert.equal(order.deliverMoved, 1);
    assert.ok(!order.deliverAt || Date.parse(order.deliverAt) >= Date.parse(`${day}T19:00:00`), order.deliverAt);
    assert.equal(saved.body.data.notes.length, 1, JSON.stringify(saved.body));
    assert.match(saved.body.data.notes[0], /Livraison décalée.*19 h/);
  });
});

test('I7 — no delivery slot left after the new hour: the order stays as it was and the answer says it is to be arranged', async () => {
  await within({}, async (ctx) => {
    db.prepare(`INSERT INTO guest_orders (reservationId, sessionId, payment, status, linesJson, total, deliverAt, createdAt, collectAt, confirmedAt)
      VALUES (?, (SELECT max(id) FROM guest_sessions), 'note', 'confirmed', ?, 6, ?, ?, 'arrival', ?)`)
      .run(ctx.stayId, JSON.stringify([{ kind: 'option', id: 9901, title: 'Cidre', quantity: 1 }]), `${ctx.startDate}T14:30:00.000Z`, new Date().toISOString(), new Date().toISOString());
    db.prepare('INSERT INTO guest_app_service_exceptions (date, propertyId, closed) VALUES (?, NULL, 1)').run(ctx.startDate);
    const saved = await ctx.call('POST', `${URL}/arrival-time`, { time: '20:00', payment: 'none', acceptedTotal: 0 });
    db.prepare('DELETE FROM guest_app_service_exceptions').run();
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const [order] = orderRows(ctx.stayId);
    assert.equal(order.deliverAt, `${ctx.startDate}T14:30:00.000Z`);
    assert.match(saved.body.data.notes[0], /à convenir avec l’équipe/);
  });
});

test('M1, M2 — a bath moved alone by card: worded as a bath move, no arrival card pending, the fiche\'s hour at payment kept', { skip: skipWithout(['hourly-resources']) }, async () => {
  const card = fakeProvider();
  await within({ card, guestHost: 'sejour.example.test', daysAhead: 1 }, async (ctx) => {
    sellBath(ctx, '18:00', '19:00');
    const shifted = await ctx.call('POST', `${URL}/shop/resources/${BATH}/shifts`, {
      date: ctx.startDate, start: '18:00', to: '19:00', payment: 'card', acceptedTotal: 10,
    });
    assert.equal(shifted.status, 200, JSON.stringify(shifted.body));
    const [order] = orderRows(ctx.stayId);
    const line = JSON.parse(order.linesJson)[0];
    assert.equal(line.bathOnly, true);
    assert.equal(labels.lineLabel(line), 'Bain 18 h → 19 h');
    assert.equal((await ctx.call('GET', `${URL}/me`)).body.data.arrivalTime.state, 'say', 'the home card is not concerned');
    db.prepare("UPDATE reservations SET checkInTime = '17:30' WHERE id = ?").run(ctx.stayId);
    await pay(linkOf(order), card);
    assert.equal(row(ctx.stayId).checkInTime, '17:30', 'the operator\'s hour stands: only the bath moved');
    assert.equal(orderRows(ctx.stayId)[0].status, 'paid');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_arrival_times WHERE reservationId = ?').get(ctx.stayId).n, 0, 'no answer to the arrival question');
  });
});

test('M2 — starting a bath move by card keeps a pending arrival-hour card unless both touch the same session', { skip: skipWithout(['hourly-resources']) }, async () => {
  const card = fakeProvider();
  await within({ card, guestHost: 'sejour.example.test', daysAhead: 1 }, async (ctx) => {
    sellBath(ctx, '18:00', '19:00');
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '14:00' });
    await ctx.call('POST', `${URL}/arrival-time`, { time: '14:00', payment: 'card', acceptedTotal: quote.body.data.total });
    const shifted = await ctx.call('POST', `${URL}/shop/resources/${BATH}/shifts`, {
      date: ctx.startDate, start: '18:00', to: '19:00', payment: 'card', acceptedTotal: 10,
    });
    assert.equal(shifted.status, 200, JSON.stringify(shifted.body));
    assert.deepEqual(orderRows(ctx.stayId).map((o) => o.status), ['awaiting_payment', 'awaiting_payment'], 'the hour payment is still awaited');
    const hourWithSameBath = await ctx.call('POST', `${URL}/arrival-time`, {
      time: '19:00',
      bathShifts: [{
        resourceId: BATH, date: ctx.startDate, start: '18:00', to: '19:00',
      }],
      payment: 'card',
      acceptedTotal: 10,
    });
    if (hourWithSameBath.status === 200) assert.equal(orderRows(ctx.stayId).find((o) => JSON.parse(o.linesJson)[0].bathOnly).status, 'abandoned', 'the same session: the older bath payment is withdrawn');
  });
});

// specs/guest-app/guest-app-arrival-time.md rule 44
test('M5 — without the shop module, an arrival order is still read and abandoned, and the bath terms still read; the shop\'s own pages stay closed', async () => {
  const card = fakeProvider();
  await within({ card, guestHost: 'sejour.example.test' }, async (ctx) => {
    require('../models/lodgingsModel')(db).save(ctx.propertyId, { enabled: true, modules: defaultModules().map((m) => (m.key === 'shop' ? { ...m, on: false } : m)) });
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '14:00' });
    const started = await ctx.call('POST', `${URL}/arrival-time`, { time: '14:00', payment: 'card', acceptedTotal: quote.body.data.total });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const page = await ctx.call('GET', `${URL}/orders/${started.body.data.orderId}`);
    assert.equal(page.status, 200, JSON.stringify(page.body));
    assert.equal((await ctx.call('GET', `${URL}/terms/cgv`)).body.error.code, 'MODULE_OFF');
    db.prepare("INSERT INTO guest_orders (reservationId, sessionId, payment, status, linesJson, total, createdAt, collectAt) VALUES (?, (SELECT max(id) FROM guest_sessions), 'note', 'confirmed', '[{\"kind\":\"option\",\"id\":1,\"title\":\"x\",\"quantity\":1}]', 1, ?, 'departure')").run(ctx.stayId, new Date().toISOString());
    const shopOrder = db.prepare('SELECT max(id) AS id FROM guest_orders').get().id;
    assert.equal((await ctx.call('GET', `${URL}/orders/${shopOrder}`)).body.error.code, 'MODULE_OFF');
    const gone = await ctx.call('POST', `${URL}/orders/${started.body.data.orderId}/abandon`);
    assert.equal(gone.status, 200, JSON.stringify(gone.body));
    assert.equal(orderRows(ctx.stayId)[0].status, 'abandoned');
  });
});

// specs/guest-app/guest-app-arrival-time.md rule 43
test('I5 — a bath moved on a started stay with an evening difference is saved: the hour kept, the difference collected at the departure', { skip: skipWithout(['hourly-resources']) }, async () => {
  await within({ daysAhead: 0, now: fx.wallClockToDate(fx.todayIso(), '15:00') }, async (ctx) => {
    // The stay has started: the API's clock is on the arrival day, not the day before (the fixture's default).
    sellBath(ctx, '18:00', '19:00');
    db.prepare("UPDATE reservations SET checkInDone = 1, arrivalSasDoneAt = '2026-01-01' WHERE id = ?").run(ctx.stayId); // date-literal-ok: a recorded value or a pure function's input, never compared with today
    const listed = await ctx.call('GET', `${URL}/shop/resources/${BATH}/shifts?date=${ctx.startDate}&start=18:00`);
    const target = listed.body.data.days.find((day) => day.date === ctx.startDate).slots.find((slot) => slot.supplement === 10);
    assert.ok(target, JSON.stringify(listed.body.data.days.find((day) => day.date === ctx.startDate)));
    const saved = await ctx.call('POST', `${URL}/shop/resources/${BATH}/shifts`, {
      date: ctx.startDate, start: '18:00', to: target.start, payment: 'note', acceptedTotal: 10,
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(row(ctx.stayId).checkInTime, '16:00');
    assert.equal(row(ctx.stayId).endOfStayComplementAmount > 0, true, 'owed at the departure');
    assert.equal(JSON.parse(db.prepare('SELECT sessions FROM reservation_resources WHERE reservationId = ?').get(ctx.stayId).sessions)[0].start, target.start);
  });
});

test('push naming — a composed stay is named by its composer, not by its lead lodging', async () => {
  await within({}, async (ctx) => {
    const composers = require('../../../domains/catalogue/utils/stayComposers');
    const real = composers.displayOfStay;
    composers.displayOfStay = () => ({ stayName: 'Domaine entier', stayNameEn: 'Whole estate', propertyLabel: 'Lodge' });
    try {
      assert.equal((await ctx.call('POST', `${URL}/arrival-time`, { time: '18:00', payment: 'none', acceptedTotal: 0 })).status, 200);
      await flush();
      assert.equal(ctx.pushes.at(-1).payload.title, 'Heure d’arrivée — Domaine entier');
    } finally {
      composers.displayOfStay = real;
    }
  });
});

test('terms of a bath shift — the published `resource` terms are named by the quote, refused unaccepted on the hour save, recorded once, and not asked again on a bath moved alone', { skip: skipWithout(['hourly-resources']) }, async () => {
  const registry = require('../../sdk/registry');
  const termsModel = require('../../../domains/settings/models/termsModel');
  await within({ daysAhead: 1 }, async (ctx) => {
    registry.ensure('hourly-resources').termsActivities.push({ key: 'resource', label: 'Bain nordique et activités', seed: null });
    db.prepare('DELETE FROM terms_acceptances').run();
    db.prepare("DELETE FROM terms_versions WHERE activity = 'resource'").run();
    const version = termsModel.publishVersion({
      activity: 'resource', markdownFr: '# v1', markdownEn: '# v1', htmlFr: '<h2>v1</h2>', htmlEn: '<h2>v1 EN</h2>', variables: {}, contentHash: 'hash-arrival-v1', publishedAt: new Date().toISOString(),
    });
    sellBath(ctx, '16:00', '17:00');
    const bathShifts = [{
      resourceId: BATH, date: ctx.startDate, start: '16:00', to: '17:00',
    }];
    const quote = await ctx.call('POST', `${URL}/arrival-time/quote`, { time: '17:00', bathShifts });
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    assert.deepEqual(quote.body.data.termsRequired.map((t) => [t.activity, t.versionId, t.url]), [['resource', version.id, '/terms/resource']]);
    const refused = await ctx.call('POST', `${URL}/arrival-time`, { time: '17:00', bathShifts, payment: 'none', acceptedTotal: 0 });
    assert.deepEqual([refused.status, refused.body.error.code], [422, 'TERMS_NOT_ACCEPTED']);
    assert.equal(row(ctx.stayId).checkInTime, '16:00', 'nothing written');
    const accepted = [{ activity: 'resource', versionId: version.id }];
    const saved = await ctx.call('POST', `${URL}/arrival-time`, {
      time: '17:00', bathShifts, payment: 'none', acceptedTotal: 0, acceptedTerms: accepted,
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM terms_acceptances WHERE reservationId = ? AND activity = 'resource'").get(ctx.stayId).n, 1);
    sellBath(ctx, '19:00', '20:00');
    const again = await ctx.call('POST', `${URL}/shop/resources/${BATH}/shifts`, {
      date: ctx.startDate, start: '19:00', to: '20:00', payment: 'none', acceptedTotal: 0,
    });
    assert.equal(again.status, 200, 'once per version and per stay: nothing more is asked');
  });
});
