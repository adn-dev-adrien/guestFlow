// specs/gift-vouchers/gift-voucher-delete-and-hide-finished.md rule 17 — the detail names why « Annuler le bon » is off (cancelHint), in the server's own words.
const test = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./giftVoucherFixtures');

async function withAdmin(fn) {
  const fixture = fx.buildApi();
  const server = await fx.start(fixture);
  try {
    await fn({ ...fixture, server });
  } finally {
    await server.close();
  }
}

const detail = async (server, id) => (await server.call('GET', `/api/gift-vouchers/${id}`)).body;

test('rule 17 — an expired voucher never used says it is expired, a used one says it served, others say nothing', () => withAdmin(async ({ server, api, clock }) => {
  const active = await fx.issueManual(server);
  const used = await fx.issueManual(server);
  api.movements.append({
    voucherId: used.id, kind: 'redeem', amountCents: -1000, actor: 'system', reservationId: 5, idempotencyKey: 'cancel-hint-redeemed',
  });
  const old = await fx.issueManual(server, { date: '2026-11-10' }); // date-literal-ok: the suite runs on its own clock, never the real today
  clock.at = new Date('2028-06-01T10:00:00Z'); // date-literal-ok: the suite runs on its own clock, never the real today
  const activeNow = await fx.issueManual(server);
  assert.deepEqual([(await detail(server, activeNow.id)).canCancel, (await detail(server, activeNow.id)).cancelHint], [true, null]);
  const expired = await detail(server, old.id);
  assert.deepEqual([expired.canCancel, expired.cancelHint], [false, 'Ce bon est expiré : il ne peut plus être annulé.']);
  const served = await detail(server, used.id);
  assert.equal(served.canCancel, false);
  assert.equal(served.cancelHint, 'Ce bon a déjà servi : il ne peut plus être annulé.');
  assert.ok(active.id);
}));

test('rule 17 — a cancelled voucher carries no cancel hint (its button is the deletion)', () => withAdmin(async ({ server }) => {
  const v = await fx.issueManual(server);
  await server.call('POST', `/api/gift-vouchers/${v.id}/cancel`, {});
  assert.equal((await detail(server, v.id)).cancelHint, null);
}));
