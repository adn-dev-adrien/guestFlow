// specs/accounting/sale-invoice-billing-address.md rule 12 — `waitForFile`: the PDF is asked at once, then every `everyMs`, within one budget; never rejects, no timer left.
const test = require('node:test');
const assert = require('node:assert/strict');
const { waitForFile } = require('../domains/emails/utils/invoiceMail');

const tick = () => new Promise((resolve) => { setImmediate(resolve); });

test('asked at once after the issue, then every interval: a PDF rendered later is returned', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0;
  const read = async () => { calls += 1; if (calls < 3) throw new Error('not rendered'); return { bytes: 'pdf' }; };
  const done = waitForFile(Promise.resolve(), read, 30000, 10000);
  await tick();
  assert.equal(calls, 1, 'asked at once');
  t.mock.timers.tick(10000); await tick();
  assert.equal(calls, 2);
  t.mock.timers.tick(10000);
  assert.deepEqual(await done, { bytes: 'pdf' });
  assert.equal(calls, 3);
});

test('a PDF that never comes: null at the budget, asked every 10 s, and no timer is left', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0;
  const done = waitForFile(Promise.reject(new Error('issuer down')), async () => { calls += 1; throw new Error('pending'); }, 30000, 10000);
  await tick();
  for (let i = 0; i < 3; i += 1) { t.mock.timers.tick(10000); await tick(); }
  assert.equal(await done, null);
  const atDeadline = calls;
  assert.ok(atDeadline >= 3 && atDeadline <= 4, 'at 0 s, 10 s, 20 s (and the deadline tick)');
  t.mock.timers.tick(60000); await tick();
  assert.equal(calls, atDeadline, 'nothing polls after the deadline');
});

test('an issue that hangs holds the wait to the budget only', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const done = waitForFile(new Promise(() => {}), async () => ({ bytes: 'x' }), 30000, 10000);
  t.mock.timers.tick(30000);
  assert.equal(await done, null);
});

test('null from read means no invoice is due: the wait ends at once', async () => {
  assert.equal(await waitForFile(Promise.resolve(), async () => null, 30000, 10000), null);
});
