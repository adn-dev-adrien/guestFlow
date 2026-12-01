// specs/gift-vouchers/gift-voucher-delete-and-hide-finished.md — a cancelled voucher is deleted from the page (soft: nothing leaves the database, the books never move)
// and the finished vouchers (exhausted, expired, cancelled) are hidden from the list unless asked for.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const rules = require('../voucherRules');
const { MIGRATIONS } = require('../migrations');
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

const cancel = (server, id) => server.call('POST', `/api/gift-vouchers/${id}/cancel`, {});
const remove = (server, id) => server.call('DELETE', `/api/gift-vouchers/${id}`);
const list = (server, query = '') => server.call('GET', `/api/gift-vouchers${query}`);
const numbers = (res) => res.body.items.map((i) => i.number);
const settle = (server, id, rid) => server.call('POST', `/api/gift-vouchers/${id}/refunds/${rid}/settle`, {});
const redeem = (api, id, amountCents) => api.movements.append({
  voucherId: id, kind: 'redeem', amountCents: -amountCents, actor: 'system', reservationId: 5, idempotencyKey: `redeem-${id}-${amountCents}`,
});

/** One voucher of each state the list knows, plus an offered one; → their ids by state. */
async function everyState({ server, api, clock }) {
  const active = await fx.issueManual(server);
  const started = await fx.issueManual(server);
  redeem(api, started.id, 1000);
  const exhausted = await fx.issueManual(server);
  redeem(api, exhausted.id, 15000);
  const expired = await fx.issueManual(server);
  api.vouchers.setExpiry(expired.id, rules.parisDate(new Date(clock.at.getTime() - 86400000)));
  const cancelled = await fx.issueManual(server);
  await cancel(server, cancelled.id);
  return {
    active: active.id, started: started.id, exhausted: exhausted.id, expired: expired.id, cancelled: cancelled.id,
  };
}

test('rules 1-2: only a cancelled voucher is deleted, and not while its refund is still owed', () => withAdmin(async ({ server, api, clock }) => {
  const ids = await everyState({ server, api, clock });
  for (const state of ['active', 'started', 'exhausted', 'expired']) {
    const res = await remove(server, ids[state]);
    assert.deepEqual([res.status, res.body.code, res.body.error], [409, 'VOUCHER_NOT_CANCELLED', 'Seul un bon annulé peut être supprimé.'], state);
    assert.equal((await server.call('GET', `/api/gift-vouchers/${ids[state]}`)).body.canDelete, false, state);
  }
  const owed = await server.call('GET', `/api/gift-vouchers/${ids.cancelled}`);
  assert.deepEqual([owed.body.canDelete, owed.body.deleteHint], [false, 'Marquer d’abord le remboursement effectué.']);
  const refused = await remove(server, ids.cancelled);
  assert.deepEqual([refused.status, refused.body.code, refused.body.error], [409, 'REFUND_STILL_OWED', 'Marquer d’abord le remboursement effectué.']);
  assert.equal(api.vouchers.find(ids.cancelled).deletedAt, null, 'a refusal deletes nothing');

  await settle(server, ids.cancelled, owed.body.refunds[0].id);
  const ready = await server.call('GET', `/api/gift-vouchers/${ids.cancelled}`);
  assert.deepEqual([ready.body.canDelete, ready.body.deleteHint], [true, null]);
  const done = await remove(server, ids.cancelled);
  assert.deepEqual([done.status, done.body], [200, { ok: true }]);
}));

test('rule 2: a voucher given away has no refund line and is deleted as soon as it is cancelled', () => withAdmin(async ({ server }) => {
  const given = await server.call('POST', '/api/gift-vouchers', { amountCents: 15000, outcome: 'offered', recipientFirstName: 'Marie', recipientLastName: 'Durand' });
  assert.equal(given.status, 201, JSON.stringify(given.body));
  await cancel(server, given.body.id);
  assert.equal((await server.call('GET', `/api/gift-vouchers/${given.body.id}`)).body.canDelete, true);
  assert.equal((await remove(server, given.body.id)).status, 200);
}));

test('rules 4, 7: a deletion marks the row with its author and removes nothing — order, movements, refunds stay, the number and the code stay taken', () => withAdmin(async ({ server, api, db }) => {
  const v = await fx.issueManual(server);
  const code = await fx.revealedCode(server, v.id);
  const cancelled = (await cancel(server, v.id)).body;
  await settle(server, v.id, cancelled.refunds[0].id);
  const counts = () => ['gift_voucher_orders', 'gift_voucher_movements', 'gift_voucher_refunds', 'gift_vouchers'].map((t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n);
  const before = counts();
  const movementsBefore = db.prepare('SELECT * FROM gift_voucher_movements ORDER BY id').all();
  await remove(server, v.id);
  assert.deepEqual(counts(), before);
  assert.deepEqual(db.prepare('SELECT * FROM gift_voucher_movements ORDER BY id').all(), movementsBefore, 'no movement touched (the ledger is append-only)');
  const row = db.prepare('SELECT deletedAt, deletedBy FROM gift_vouchers WHERE id = ?').get(v.id);
  assert.deepEqual([typeof row.deletedAt, row.deletedBy], ['string', 'user:7']);
  assert.equal(api.vouchers.findByNumber(v.number).id, v.id, 'the number stays taken');
  const next = await fx.issueManual(server);
  assert.notEqual(next.number, v.number);
  const { codeHash } = db.prepare('SELECT codeHash FROM gift_vouchers WHERE id = ?').get(v.id);
  assert.equal(api.vouchers.findByCodeHash(codeHash).id, v.id, 'the code stays known to the public check as for any cancelled voucher');
  assert.equal(code.length, 16);
}));

test('rule 5: a deleted voucher is gone from the list under every filter, from the search, from the detail and from every action', () => withAdmin(async ({ server }) => {
  const v = await fx.issueManual(server);
  const other = await fx.issueManual(server);
  const cancelled = (await cancel(server, v.id)).body;
  await settle(server, v.id, cancelled.refunds[0].id);
  assert.ok(numbers(await list(server, '?state=cancelled')).includes(v.number));
  await remove(server, v.id);
  for (const query of ['', '?finished=1', '?state=cancelled', `?q=${v.number}`, `?q=${v.number}&finished=1`, '?kind=lodging&finished=1']) {
    assert.ok(!numbers(await list(server, query)).includes(v.number), query);
  }
  assert.ok(numbers(await list(server)).includes(other.number));
  const calls = [
    ['GET', `/api/gift-vouchers/${v.id}`], ['DELETE', `/api/gift-vouchers/${v.id}`], ['POST', `/api/gift-vouchers/${v.id}/cancel`, {}], ['POST', `/api/gift-vouchers/${v.id}/extend`, {}],
    ['POST', `/api/gift-vouchers/${v.id}/adjust`, {}], ['POST', `/api/gift-vouchers/${v.id}/reveal`, {}], ['POST', `/api/gift-vouchers/${v.id}/resend`, {}],
    ['POST', `/api/gift-vouchers/${v.id}/refunds/${cancelled.refunds[0].id}/settle`, {}], ['GET', `/api/gift-vouchers/${v.id}/pdf`],
  ];
  for (const [method, path, body] of calls) {
    const res = await server.call(method, path, body);
    assert.deepEqual([res.status, res.body.code], [404, 'VOUCHER_NOT_FOUND'], `${method} ${path}`);
  }
}));

test('rule 6: the sales and the avoirs of the books are identical before and after the deletion', () => withAdmin(async ({ server, api, clock }) => {
  const v = await fx.issueManual(server, { amountCents: 15000 });
  await fx.issueManual(server, { amountCents: 8000 });
  const cancelled = (await cancel(server, v.id)).body;
  await settle(server, v.id, cancelled.refunds[0].id);
  const day = rules.parisDate(clock.at);
  const books = () => api.salesBetween({ from: day, to: day });
  const before = books();
  assert.ok(before.some((e) => e.role === 'refund') && before.length >= 3, 'the sale, its avoir and the other sale are in the books');
  await remove(server, v.id);
  assert.deepEqual(books(), before);
}));

test('rules 9-12, 14: « Tous » lists the active and started vouchers; finished=1 adds the three finished states; a chosen state ignores the flag', () => withAdmin(async ({ server, api, clock }) => {
  const ids = await everyState({ server, api, clock });
  const stateOf = (res) => res.body.items.map((i) => i.state).sort();
  assert.deepEqual(stateOf(await list(server)), ['active', 'started']);
  assert.deepEqual(stateOf(await list(server, '?finished=0')), ['active', 'started']);
  assert.deepEqual(stateOf(await list(server, '?finished=1')), ['active', 'cancelled', 'exhausted', 'expired', 'started']);
  for (const state of ['exhausted', 'expired', 'cancelled']) {
    assert.deepEqual(stateOf(await list(server, `?state=${state}`)), [state]);
    assert.deepEqual(stateOf(await list(server, `?state=${state}&finished=0`)), [state]);
  }
  assert.deepEqual(stateOf(await list(server, '?state=active&finished=1')), ['active'], 'a chosen unfinished state shows only itself');
  assert.equal((await list(server)).body.finishedCount, 3);
  assert.equal((await list(server, '?finished=1')).body.finishedCount, 3, 'the count does not depend on the switch');
  assert.equal(ids.cancelled > 0, true);
}));

test('rules 10, 14: finishedCount follows the search, the campaign and the kind; the outstanding balance ignores the switch and the deleted', () => withAdmin(async ({ server, api, clock }) => {
  const ids = await everyState({ server, api, clock });
  const all = await list(server);
  const number = (id) => api.vouchers.find(id).number;
  assert.equal((await list(server, `?q=${number(ids.exhausted)}`)).body.finishedCount, 1);
  assert.equal((await list(server, `?q=${number(ids.active)}`)).body.finishedCount, 0);
  assert.equal((await list(server, '?kind=resource')).body.finishedCount, 0);
  assert.equal((await list(server, '?kind=lodging')).body.finishedCount, 3);
  assert.equal((await list(server, '?campaignId=99999')).body.finishedCount, 0);
  // active 15000 + started 14000 + expired 15000 (a balance nobody can use still stands) — exhausted and cancelled hold none.
  assert.equal(all.body.outstandingCents, 44000);
  assert.equal((await list(server, '?finished=1')).body.outstandingCents, 44000);
  const owed = await server.call('GET', `/api/gift-vouchers/${ids.cancelled}`);
  await settle(server, ids.cancelled, owed.body.refunds[0].id);
  await remove(server, ids.cancelled);
  assert.equal((await list(server)).body.outstandingCents, 44000);
  assert.equal((await list(server)).body.finishedCount, 2, 'the deleted voucher is no longer counted');
}));

test('rule 9: the finished states are exhausted, expired and cancelled — nothing else', () => {
  assert.deepEqual([...rules.FINISHED_STATES], ['exhausted', 'expired', 'cancelled']);
  assert.deepEqual(rules.STATES.filter(rules.isFinished), ['exhausted', 'expired', 'cancelled']);
  assert.equal(rules.deleteRefusal({ state: 'cancelled', refunds: [] }), null);
  assert.equal(rules.deleteRefusal({ state: 'cancelled', refunds: [{ settledAt: 'x' }] }), null);
  assert.equal(rules.deleteRefusal({ state: 'cancelled', refunds: [{ settledAt: 'x' }, { settledAt: null }] }), 'REFUND_STILL_OWED');
  assert.equal(rules.deleteRefusal({ state: 'expired', refunds: [] }), 'VOUCHER_NOT_CANCELLED');
});

test('rule 4: the migration adds the two columns once, and no existing voucher is deleted', () => {
  const db = fx.freshDb();
  const sold = db.prepare('SELECT COUNT(*) AS n FROM gift_vouchers WHERE deletedAt IS NOT NULL OR deletedBy IS NOT NULL').get();
  assert.equal(sold.n, 0);
  const columns = () => db.prepare('PRAGMA table_info(gift_vouchers)').all().map((c) => c.name);
  assert.ok(columns().includes('deletedAt') && columns().includes('deletedBy'));
  const migration = MIGRATIONS.find((m) => m.name === 'gift_vouchers_deleted_v1');
  assert.doesNotThrow(() => migration.up(db), 'a second run changes nothing');
  assert.equal(columns().filter((c) => c === 'deletedAt').length, 1);
  const legacy = new Database(':memory:');
  legacy.exec('CREATE TABLE gift_vouchers (id INTEGER PRIMARY KEY, number TEXT)');
  legacy.prepare('INSERT INTO gift_vouchers (number) VALUES (?)').run('BC-0000-0001');
  migration.up(legacy);
  assert.deepEqual(legacy.prepare('SELECT deletedAt, deletedBy FROM gift_vouchers').get(), { deletedAt: null, deletedBy: null });
});
