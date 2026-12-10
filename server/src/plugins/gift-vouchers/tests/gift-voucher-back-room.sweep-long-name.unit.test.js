// specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 20 (G7) — the vertical budget of the voucher's back, swept over the 81 realistic backs
// whose company mark is « long name, no logo » (title × parties × message × contents): the validity is always printed, the contents keep at least their first line
// with the period, and a typed message keeps its first line. The other two marks have a suite each (server-test-isolation rule 15: one file, 81 renders).
const test = require('node:test');
const assert = require('node:assert/strict');
const { sweep } = require('./backRoomFixtures');

test('81 backs with « long name, no logo »: the validity is always printed, the contents keep their first line with the period, and a typed message keeps its first line', async () => {
  const { count, missing } = await sweep('long name, no logo');
  assert.equal(count, 81);
  assert.deepEqual(missing.validity, [], 'validity 81/81');
  assert.deepEqual(missing.contents, [], 'contents ≥ 1 line 81/81');
  assert.deepEqual(missing.period, [], 'the period is visible on every back');
  assert.deepEqual(missing.message, [], 'a typed message keeps its first line');
});
