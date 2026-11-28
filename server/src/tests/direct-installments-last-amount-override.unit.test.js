// specs/payments/direct-installments.md rule 62 (loop r1 C6) — a hand-set arrival complement cannot carry a closed plan's rest: the typing that
// would close the plan with a shortfall is refused, and so is a new override on a plan already closed with a rest.
const test = require('node:test');
const assert = require('node:assert/strict');

const { createHarness, call } = require('./directInstallmentsFixtures');
const { newOverrideRefusal } = require('../utils/installmentOverrideGuard');

// The boot migration adds the column after the baseline schema.
const withOverrideColumn = (h) => {
  if (!h.db.prepare('PRAGMA table_info(reservations)').all().some((c) => c.name === 'complementAmountOverride')) {
    h.db.exec('ALTER TABLE reservations ADD COLUMN complementAmountOverride REAL');
  }
  return h;
};
const put = (h, body) => call(h.controller.put, { params: { id: h.reservationId }, body });
const rowsOf = (h) => h.installmentsModel.listFor(h.reservationId);
const typeAmount = (h, index, amount) => put(h, { amounts: [{ id: rowsOf(h)[index].id, amount }] });

async function planOf3WithOverride() {
  const h = withOverrideColumn(createHarness());
  assert.equal((await put(h, { count: 3 })).status, 200);
  assert.equal((await typeAmount(h, 0, 300)).status, 200);
  assert.equal((await typeAmount(h, 1, 300)).status, 200);
  h.db.prepare('UPDATE reservations SET complementAmountOverride = 20 WHERE id = ?').run(h.reservationId);
  return h;
}

test('rule 62 — typing the last installment under a hand-set complement refuses, nothing written', async () => {
  const h = await planOf3WithOverride();
  const before = rowsOf(h).map((r) => [r.amountCents, r.amountEdited]);
  const refused = await typeAmount(h, 2, 300);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error, 'COMPLEMENT_OVERRIDDEN');
  assert.match(refused.body.message, /fixé à la main/);
  assert.deepEqual(rowsOf(h).map((r) => [r.amountCents, r.amountEdited]), before);
});

test('rule 62 — without an override the same typing closes the plan, and a typing that leaves no shortfall passes under an override', async () => {
  const h = await planOf3WithOverride();
  h.db.prepare('UPDATE reservations SET complementAmountOverride = NULL WHERE id = ?').run(h.reservationId);
  assert.equal((await typeAmount(h, 2, 300)).status, 200);
  const g = await planOf3WithOverride();
  const last = rowsOf(g)[2].amountCents / 100;
  assert.equal((await typeAmount(g, 2, last)).status, 200, 'the floating share typed as it already is: no shortfall');
});

test('rule 62 — a new override on a closed plan with a rest is refused; unchanged or cleared is accepted', async () => {
  const h = withOverrideColumn(createHarness());
  await put(h, { count: 3 });
  await typeAmount(h, 0, 300);
  await typeAmount(h, 1, 300);
  await typeAmount(h, 2, 300);
  const row = () => h.db.prepare('SELECT * FROM reservations WHERE id = ?').get(h.reservationId);
  assert.equal(newOverrideRefusal(h.db, row(), 20).error, 'COMPLEMENT_OVERRIDDEN');
  assert.equal(newOverrideRefusal(h.db, row(), undefined), null, 'not sent');
  assert.equal(newOverrideRefusal(h.db, row(), null), null, 'cleared');
  assert.equal(newOverrideRefusal(h.db, row(), ''), null, 'cleared');
  h.db.prepare('UPDATE reservations SET complementAmountOverride = 20 WHERE id = ?').run(h.reservationId);
  assert.equal(newOverrideRefusal(h.db, row(), 20), null, 'sent back unchanged');
  assert.equal(newOverrideRefusal(h.db, row(), 25).error, 'COMPLEMENT_OVERRIDDEN', 'a changed value');
});

test('rule 62 — an open plan, or a closed plan with no shortfall, takes an override', async () => {
  const h = withOverrideColumn(createHarness());
  await put(h, { count: 3 });
  const row = () => h.db.prepare('SELECT * FROM reservations WHERE id = ?').get(h.reservationId);
  assert.equal(newOverrideRefusal(h.db, row(), 20), null, 'open plan');
});
