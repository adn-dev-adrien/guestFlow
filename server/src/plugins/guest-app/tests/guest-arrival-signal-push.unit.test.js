// specs/guest-app/guest-app-arrival-signal.md rules 11-14 — the staff's push: its own channel, its words, where it opens, and a failure that never reaches the guest.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./guestArrivalFixtures');
const bathFx = require('./bathSessionFixtures');
const registry = require('../../sdk/registry');
const { createContext } = require('../../sdk/createContext');
const signal = require('../arrivalSignal');

const {
  db, openArrival, wallClockToDate, todayIso, flush,
} = fx;
const API = '/public/v1/guest';
const at = (time) => wallClockToDate(todayIso(), time);
const post = (ctx) => ctx.call('POST', `${API}/arrival-signal`, {});
const arrivals = (ctx) => ctx.pushes.filter((p) => p.key === 'guest-arrived');

test('rule 11 — « Client arrivé » is its own channel, declared by the plugin', () => {
  registry.reset();
  const ctx = createContext('guest-app', {});
  ctx.pushChannel({ key: signal.PUSH_CHANNEL, label: 'Client arrivé' });
  assert.deepEqual(registry.ensure('guest-app').pushChannels.map((c) => c.key), ['guest-arrived']);
  registry.reset();
  assert.notEqual(signal.PUSH_CHANNEL, 'guest-arrival-time');
});

test('rule 12 — the words: the guest, the hour told and the hour planned; a bath says the session', () => {
  const signalledAt = at('16:42');
  assert.deepEqual(signal.pushOf({
    kind: 'stay', lodging: 'L’Estiva', name: 'Claire Morel', signalledAt, planned: '16:00',
  }), { title: 'Client arrivé — L’Estiva', body: 'Claire Morel · 16 h 42 (prévu 16 h)' });
  assert.deepEqual(signal.pushOf({
    kind: 'bath', lodging: 'Bain nordique', name: 'Claire', signalledAt, start: '18:00', end: '20:00',
  }), { title: 'Client arrivé — Bain nordique', body: 'Claire · séance 18 h – 20 h' });
});

test('rule 13 — a stay opens the arrival SAS, its fiche while the SAS plugin is off; a bath opens its passage’s SAS', () => {
  assert.equal(signal.pushUrl({ kind: 'stay', id: 12, isSasLive: () => true }), '/planning?sas=arrival&reservationId=12');
  assert.equal(signal.pushUrl({ kind: 'stay', id: 12, isSasLive: () => false }), '/reservations/12');
  assert.equal(signal.pushUrl({ kind: 'bath', id: 7, isSasLive: () => false }), '/passages/7?sas=arrival');
});

test('rules 11-13 — a stay’s signal pushes once on « guest-arrived », named by the stay, opening the SAS', async () => {
  db.prepare('DELETE FROM guest_arrival_signals').run();
  const ctx = await openArrival({ daysAhead: 0, now: at('16:42') });
  const live = registry.isLive;
  try {
    registry.isLive = (id) => (id === 'sas' ? true : live(id));
    await post(ctx);
    await flush();
    assert.equal(arrivals(ctx).length, 1);
    const [{ payload }] = arrivals(ctx);
    assert.match(payload.title, /^Client arrivé — .+/);
    assert.match(payload.body, /· 16 h 42 \(prévu 16 h\)$/);
    assert.equal(payload.url, `/planning?sas=arrival&reservationId=${ctx.stayId}`);
    assert.equal(ctx.pushes.filter((p) => p.key === 'guest-arrival-time').length, 0, 'rule 17: the hour’s push is another event');
  } finally { registry.isLive = live; await ctx.close(); }
});

test('rule 13 — the SAS plugin off: the push opens the fiche', async () => {
  db.prepare('DELETE FROM guest_arrival_signals').run();
  const ctx = await openArrival({ daysAhead: 0, now: at('16:42') });
  const live = registry.isLive;
  try {
    registry.isLive = (id) => (id === 'sas' ? false : live(id));
    await post(ctx);
    await flush();
    assert.equal(arrivals(ctx)[0].payload.url, `/reservations/${ctx.stayId}`);
  } finally { registry.isLive = live; await ctx.close(); }
});

test('rule 12 — a composed stay is named by its composer', async () => {
  db.prepare('DELETE FROM guest_arrival_signals').run();
  const composers = require('../../../domains/reservations/utils/stayComposers');
  const real = composers.displayOfStay;
  composers.displayOfStay = () => ({ stayName: 'Domaine entier', stayNameEn: 'Whole estate', propertyLabel: 'Lodge' });
  const ctx = await openArrival({ daysAhead: 0, now: at('16:42') });
  try {
    await post(ctx);
    await flush();
    assert.equal(arrivals(ctx)[0].payload.title, 'Client arrivé — Domaine entier');
  } finally { composers.displayOfStay = real; await ctx.close(); }
});

test('rules 12-13 — a bath session’s signal names the bath and its hours and opens the passage’s SAS', async () => {
  const ctx = await bathFx.startBath({ at: [bathFx.DAY, '18:40'] });
  try {
    await ctx.open();
    await post(ctx);
    await new Promise((resolve) => { setImmediate(resolve); });
    const [[key, payload]] = ctx.pushes.filter(([k]) => k === 'guest-arrived');
    assert.equal(key, 'guest-arrived');
    assert.deepEqual([payload.title, payload.body], ['Client arrivé — Bain nordique', 'Marie · séance 19 h – 21 h']);
    assert.equal(payload.url, `/passages/${bathFx.BOOKING_ID}?sas=arrival`);
  } finally { await ctx.close(); }
});

test('rule 14 — a push that fails never fails the guest’s request: the signal is stored and answered', async () => {
  db.prepare('DELETE FROM guest_arrival_signals').run();
  const ctx = await openArrival({ daysAhead: 0, now: at('16:42'), push: () => ({ sendToPref: async () => { throw new Error('push down'); } }) });
  try {
    const sent = await post(ctx);
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    await flush();
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_arrival_signals').get().n, 1);
  } finally { await ctx.close(); }
});

test('rule 14 — a push service that throws at once (not a rejected promise) is contained too', async () => {
  db.prepare('DELETE FROM guest_arrival_signals').run();
  const ctx = await openArrival({ daysAhead: 0, now: at('16:42'), push: () => { throw new Error('no push service'); } });
  try {
    assert.equal((await post(ctx)).status, 200);
    await flush();
  } finally { await ctx.close(); }
});

test('rule 14 — a failure while writing the push’s words (the stay’s name unreadable) is contained too: stored, answered, no push', async () => {
  db.prepare('DELETE FROM guest_arrival_signals').run();
  const ctx = await openArrival({ daysAhead: 0, now: at('16:42') });
  const original = signal.pushOf;
  signal.pushOf = () => { throw new Error('words unreadable'); };
  try {
    assert.equal((await post(ctx)).status, 200);
    await flush();
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guest_arrival_signals').get().n, 1);
    assert.equal(arrivals(ctx).length, 0);
  } finally { signal.pushOf = original; await ctx.close(); }
});
