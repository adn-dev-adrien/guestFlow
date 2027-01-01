// specs/hosting/public-demo-mode.md rule 5 — a demo runs only the e-mail history purge and the VAT rate mirror.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startScheduledTasks } = require('../scheduledTasks');
const scheduler = require('../domains/emails/utils/emailAutoSendScheduler');

test('rule 5: only the purge and the mirror are scheduled, and no automatic sending starts', (t) => {
  const scheduled = [];
  t.mock.method(global, 'setInterval', (fn) => { scheduled.push(fn.name); return 0; });
  t.mock.method(global, 'setTimeout', (fn) => { scheduled.push(fn.name); return 0; });
  process.env.GUESTFLOW_DEMO = '1';
  t.after(() => { delete process.env.GUESTFLOW_DEMO; });

  startScheduledTasks();

  assert.deepEqual(scheduled, ['tickEmailHistoryPurge', 'tickVatRateMirror', 'tickEmailHistoryPurge']);
  assert.equal(scheduler.start(), false);
  assert.equal(scheduler.isRunning(), false);
});
