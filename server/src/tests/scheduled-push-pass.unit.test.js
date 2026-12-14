// specs/resources/resource-ignition-and-session-push.md §4.1 (rules 10-13) — the generic pass the lodging arrival / departure, the breakfast and the
// resources' pushes share: send then stamp, the first pass after boot stamps without sending, one throwing event never stops the others.

const test = require('node:test');
const assert = require('node:assert/strict');

const { runScheduledPushPass } = require('../domains/emails/utils/scheduledPushPass');
const { runArrivalDeparturePush } = require('../domains/emails/utils/arrivalDeparturePushRunner');
const { runBreakfastPush } = require('../domains/emails/utils/breakfastPushRunner');

function stubPush({ failFor } = {}) {
  const calls = [];
  return {
    calls,
    sendToPref: async (pref, payload) => {
      if (failFor && payload.title === failFor) throw new Error('boom');
      calls.push({ pref, payload });
    },
  };
}

const eventOf = (title, stamps) => ({ pref: 'p', label: title, payload: { title }, stamp: () => stamps.push(title) });
const silent = { warn: () => {} };

test('sends each event to its preference, then stamps it', async () => {
  const stamps = [];
  const push = stubPush();
  const result = await runScheduledPushPass({ pushService: push, events: [eventOf('a', stamps), eventOf('b', stamps)], logger: silent });
  assert.deepEqual(result, { sent: 2, stamped: 2 });
  assert.deepEqual(push.calls.map((c) => c.payload.title), ['a', 'b']);
  assert.deepEqual(stamps, ['a', 'b']);
});

test('firstRun stamps without sending (rule 11: a restart never floods)', async () => {
  const stamps = [];
  const push = stubPush();
  const result = await runScheduledPushPass({ pushService: push, events: [eventOf('a', stamps), eventOf('b', stamps)], firstRun: true, logger: silent });
  assert.deepEqual(result, { sent: 0, stamped: 2 });
  assert.equal(push.calls.length, 0);
  assert.deepEqual(stamps, ['a', 'b']);
});

test('a throwing event is logged and does not stop the others; it is not stamped', async () => {
  const stamps = [];
  const warned = [];
  const push = stubPush({ failFor: 'bad' });
  const result = await runScheduledPushPass({
    pushService: push, events: [eventOf('a', stamps), eventOf('bad', stamps), eventOf('c', stamps)], logger: { warn: (...args) => warned.push(args) }, logPrefix: '[t]',
  });
  assert.deepEqual(result, { sent: 2, stamped: 2 });
  assert.deepEqual(stamps, ['a', 'c']);
  assert.equal(warned.length, 1);
  assert.deepEqual(warned[0], ['[t]', 'bad', 'boom']);
});

test('a throwing stamp is isolated too', async () => {
  const stamps = [];
  const events = [{ pref: 'p', label: 'x', payload: { title: 'x' }, stamp: () => { throw new Error('db'); } }, eventOf('y', stamps)];
  const result = await runScheduledPushPass({ pushService: stubPush(), events, logger: silent });
  assert.deepEqual(result, { sent: 2, stamped: 1 });
  assert.deepEqual(stamps, ['y']);
});

test('no events: nothing happens', async () => {
  assert.deepEqual(await runScheduledPushPass({ pushService: stubPush() }), { sent: 0, stamped: 0 });
});

test('the lodging and breakfast runners go through this pass (one engine, not three copies)', () => {
  const fs = require('fs');
  const path = require('path');
  const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'domains', 'emails', 'utils', file), 'utf8');
  assert.match(read('arrivalDeparturePushRunner.js'), /require\('\.\/scheduledPushPass'\)/);
  assert.match(read('breakfastPushRunner.js'), /require\('\.\/scheduledPushPass'\)/);
  assert.equal(typeof runArrivalDeparturePush, 'function');
  assert.equal(typeof runBreakfastPush, 'function');
});
