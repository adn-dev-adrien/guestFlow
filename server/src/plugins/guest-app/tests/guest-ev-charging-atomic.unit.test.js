// specs/guest-app/guest-app-ev-charging.md rule 11a — the close is one unit: a failure after the charge was closed undoes the close.
const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('./evChargingFixtures');

test('rule 11a — a failure while the next charge opens leaves the first payer’s charge open, nothing half-written', () => {
  const { evCharging, charges, tick } = build();
  evCharging.setPayer({ reservationId: 1 });
  tick(60, 4);
  const open = charges.open;
  charges.open = () => { throw new Error('disk full'); };
  try {
    assert.throws(() => evCharging.setPayer({ reservationId: 2 }), /disk full/);
  } finally {
    charges.open = open;
  }
  const current = charges.current();
  assert.equal(current.reservationId, 1);
  assert.equal(current.endedAt, null);
  assert.equal(current.lineId, null);
});
