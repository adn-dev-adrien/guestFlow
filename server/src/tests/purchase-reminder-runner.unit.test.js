const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb } = require('./testDb');
const { runPurchaseReminderPush } = require('../domains/emails/utils/purchaseReminderPushRunner');
const { buildModel: buildLog } = require('../domains/emails/models/purchaseReminderLogModel');

// specs/options/option-purchase-reminder.md rules 7-12 — the clock is injected, in the process's own local time.
const at = (day, time) => new Date(`${day}T${time}:00`);
const MEAL = '2027-03-11'; // date-literal-ok: a Thursday, the clock is injected
const line = (over = {}) => ({ source: 'stay', key: 5, optionId: 1, quantity: 1, date: MEAL, client: 'Dupont', place: 'Gîte', url: '/reservations/5', ...over });

function harness() {
  const db = testDb();
  const state = { lines: [], outside: [], pushes: [] };
  const deps = {
    logModel: buildLog(db),
    optionsModel: { purchaseReminderOptions: () => [{ id: 1, title: 'Planche M' }, { id: 2, title: 'Le repas des trappeurs' }] },
    linesModel: { dueLines: () => state.lines },
    optionPurchases: () => state.outside,
    pushService: { sendToPref: async (pref, payload) => { state.pushes.push({ pref, ...payload }); } },
  };
  return { db, state, run: (day, time) => runPurchaseReminderPush({ ...deps, now: at(day, time) }) };
}

test('rule 7 — nothing at 08:59 two days before, one push at 09:00, with its text and link', async () => {
  const { state, run } = harness();
  state.lines = [line()];
  await run('2027-03-09', '08:59'); // date-literal-ok: injected clock
  assert.equal(state.pushes.length, 0);
  await run('2027-03-09', '09:00'); // date-literal-ok: injected clock
  assert.deepEqual(state.pushes.map(({ pref, title, body, url }) => ({ pref, title, body, url })), [
    { pref: 'purchaseReminder', title: 'À acheter pour jeudi 11/03', body: 'Planche M × 1 — Dupont · Gîte', url: '/reservations/5' },
  ]);
  await run('2027-03-09', '09:01'); // date-literal-ok: injected clock
  assert.equal(state.pushes.length, 1, 'once only');
});

test('rules 8, 9 — a late sale or a restart sends at once, at any hour; a past day stays silent', async () => {
  const { state, run } = harness();
  state.lines = [line()];
  await run('2027-03-10', '00:10'); // date-literal-ok: injected clock
  state.lines = [line({ key: 6 })];
  await run(MEAL, '22:00');
  state.lines = [line({ key: 7 })];
  await run('2027-03-12', '09:00'); // date-literal-ok: injected clock
  assert.deepEqual(state.pushes.map((p) => p.title), ['À acheter pour demain', 'À acheter pour aujourd’hui']);
});

test('rules 10, 11, 12 — several articles make one push, lines of one article are summed, an added article is announced alone, a quantity change is not', async () => {
  const { state, run } = harness();
  state.lines = [line(), line({ quantity: 2 })];
  await run('2027-03-09', '09:00'); // date-literal-ok: injected clock
  assert.equal(state.pushes[0].body, 'Planche M × 3 — Dupont · Gîte');
  state.lines = [line({ quantity: 9 }), line({ optionId: 2, quantity: 4 }), line({ optionId: 3 })];
  await run('2027-03-09', '10:00'); // date-literal-ok: injected clock
  assert.equal(state.pushes.length, 2);
  assert.equal(state.pushes[1].body, 'Le repas des trappeurs × 4 — Dupont · Gîte', 'an option without the switch never appears');
  assert.notEqual(state.pushes[0].tag, state.pushes[1].tag);
});

test('rule 10 — a moved stay is announced again, two days give two pushes, a session and a stay of one number stay apart', async () => {
  const { state, run } = harness();
  state.lines = [line({ date: '2027-03-10' }), line()]; // date-literal-ok: injected clock
  state.outside = [line({ source: 'hourly-resources', place: 'Bain nordique', url: '/passages/5' })];
  await run('2027-03-09', '09:00'); // date-literal-ok: injected clock
  assert.equal(state.pushes.length, 3);
  state.lines = [line({ date: '2027-03-25' })]; // date-literal-ok: injected clock
  state.outside = [];
  await run('2027-03-23', '09:00'); // date-literal-ok: injected clock
  assert.equal(state.pushes.length, 4);
});

test('log rows older than 60 days are pruned', async () => {
  const { db, state, run } = harness();
  state.lines = [line()];
  await run(MEAL, '09:00');
  await run('2027-06-01', '09:00'); // date-literal-ok: injected clock
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM purchase_reminder_log').get().n, 0);
});
