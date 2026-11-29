require('./isolatedDb');
// specs/emails/site-quote-email.md rules 23, 24 (loop r4, emails-r4-1 / wordpress-site-8, Adrien 2026-11-29) — of the requests from
// one address still waiting for their quote mail, only the MOST RECENT is sent; the others are given up, logged `failed`.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./siteQuoteFixtures');

const setDue = (id, ms) => f.db.prepare('UPDATE site_quote_mails SET dueAt = ? WHERE reservationId = ?').run(new Date(ms).toISOString(), id);

test('rule 24: two requests from one address due in the same tick — the newer is sent, the older is superseded', async () => {
  f.resetPending();
  f.setMode('auto');
  const older = f.siteDevis('latest-a').id;
  const newer = f.siteDevis('latest-a').id;
  setDue(older, Date.now() + 1 * f.MINUTE);
  setDue(newer, Date.now() + 6 * f.MINUTE);
  const provider = f.fakeProvider();
  const { deps, sent } = f.senderDeps();
  await f.withProvider(provider, () => f.flush(deps, f.afterWindow()));
  assert.equal(sent.filter((m) => m.to === 'latest-a@example.fr').length, 1);
  assert.ok(f.logRows(newer).some((r) => r.status === 'sent'), 'the newest request leaves');
  assert.deepEqual(f.logRows(older).map((r) => r.errorMessage), ['SUPERSEDED']);
  assert.equal(provider.calls.length, 1, 'the superseded one minted nothing');
  assert.equal(f.entry(older), null);
  assert.equal(f.emailManualQueueModel.has(f.templateId(), older), false);
});

test('rule 24: an older request already due waits for a newer one still inside its window — superseded once the newer has left', async () => {
  f.resetPending();
  f.setMode('auto');
  const older = f.siteDevis('latest-b').id;
  const newer = f.siteDevis('latest-b').id;
  const now = Date.now();
  setDue(older, now - 5 * f.MINUTE);
  setDue(newer, now + 10 * f.MINUTE);
  const { deps, sent } = f.senderDeps();
  await f.withProvider(null, () => f.flush(deps, now));
  assert.equal(sent.length, 0, 'nothing leaves yet');
  assert.deepEqual(f.logRows(older), [], 'the older one is neither sent nor given up while the newer is pending');
  assert.ok(f.entry(older) && f.entry(newer), 'both keep their entry');
  await f.withProvider(null, () => f.flush(deps, now + 11 * f.MINUTE));
  assert.equal(sent.filter((m) => m.to === 'latest-b@example.fr').length, 1);
  assert.ok(f.logRows(newer).some((r) => r.status === 'sent'));
  assert.deepEqual(f.logRows(older).map((r) => r.errorMessage), ['SUPERSEDED']);
});

test('rule 24: requests from different addresses do not supersede each other', async () => {
  f.resetPending();
  f.setMode('auto');
  const a = f.siteDevis('latest-c').id;
  const other = f.siteDevis('latest-d').id;
  const { deps, sent } = f.senderDeps();
  await f.withProvider(null, () => f.flush(deps, f.afterWindow()));
  assert.ok(f.logRows(a).some((r) => r.status === 'sent'));
  assert.ok(f.logRows(other).some((r) => r.status === 'sent'));
  assert.equal(sent.length, 2);
});

test('rule 24: the history shows a superseded request in French', async () => {
  f.resetPending();
  f.setMode('auto');
  const older = f.siteDevis('latest-e').id;
  f.siteDevis('latest-e');
  const { deps } = f.senderDeps();
  await f.withProvider(null, () => f.flush(deps, f.afterWindow()));
  const { controller } = f.manualController(deps);
  const out = f.res();
  controller.history({ query: { reservationId: String(older) } }, out);
  const row = out.body.rows.find((r) => r.status === 'failed');
  assert.match(row.errorLabel, /demande plus récente/);
});
