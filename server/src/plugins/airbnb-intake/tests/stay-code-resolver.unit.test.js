// specs/platforms/airbnb-scheduled-messages.md rule 3, §4.2 — the stay a confirmation code names, and at most one mail pass per 5 minutes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStayCodeResolver } = require('../stayCodeResolver');

const ROWS = [
  { id: 1, kind: 'reservation', platform: 'Airbnb', cancelledAt: null, code: 'HMTEST1234' },
  { id: 2, kind: 'reservation', platform: 'Airbnb', cancelledAt: '2026-12-01', code: 'HMCANCEL12' }, // date-literal-ok: only its presence counts
  { id: 3, kind: 'reservation', platform: 'Booking.com', cancelledAt: null, code: 'HMBOOKING1' },
  { id: 4, kind: 'devis', platform: 'Airbnb', cancelledAt: null, code: 'HMDEVIS123' },
  { id: 5, kind: 'reservation', platform: 'airbnb 2', cancelledAt: null, code: 'HMSECOND12' },
];
const findByCode = (code) => ROWS.filter((r) => r.code === code);

const make = (over = {}) => createStayCodeResolver({ findByCode, runPass: async () => {}, ...over });

test('a non-cancelled Airbnb reservation is found by its code, a renamed or second Airbnb channel too', () => {
  const resolver = make();
  assert.equal(resolver.resolve('HMTEST1234'), 1);
  assert.equal(resolver.resolve('HMSECOND12'), 5);
});

test('cancelled, non-Airbnb, not a reservation, unknown and malformed codes all give null', () => {
  const resolver = make();
  for (const code of ['HMCANCEL12', 'HMBOOKING1', 'HMDEVIS123', 'HMUNKNOWN1', 'hmtest1234', 'HMTEST123', 'HMTEST12345', '', null, undefined, 'HM TEST 12']) {
    assert.equal(resolver.resolve(code), null, String(code));
  }
});

test('a malformed code never reaches the lookup', () => {
  const asked = [];
  make({ findByCode: (code) => { asked.push(code); return []; } }).resolve('nope');
  assert.deepEqual(asked, []);
});

test('refresh runs the mail pass at most once per 5 minutes, whatever the codes', async () => {
  let passes = 0;
  let at = 1_000_000;
  const resolver = make({ runPass: async () => { passes += 1; }, now: () => at });
  await resolver.refresh();
  await resolver.refresh();
  at += 4 * 60 * 1000;
  await resolver.refresh();
  assert.equal(passes, 1);
  at += 61 * 1000;
  await resolver.refresh();
  assert.equal(passes, 2);
});

test('a failing pass is logged and never thrown at the guest', async () => {
  const lines = [];
  const resolver = make({ runPass: async () => { throw new Error('IMAP down'); }, log: (line) => lines.push(line) });
  await resolver.refresh();
  assert.deepEqual(lines, ['stay code refresh failed: IMAP down']);
});
