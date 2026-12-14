require('./isolatedDb');
// specs/emails/site-quote-email.md rule 14d (loop r3, R3-4) — through the real poll lifecycle, an unpaid mail link that lapsed
// ends settled (deactivated, last look done), whatever `lastPolledAt` says, and the request is then purged; while it is open
// the request is kept.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./siteQuoteFixtures');
const { runPaymentPoll } = require('../../../domains/payments/utils/paymentPollRunner');
const devisModel = require('../../../domains/devis/models/devisModel');

test('R3-4: an unpaid mail link keeps the request while open and releases it once lapsed and settled', async () => {
  f.resetPending(); f.setMode('auto');
  const { id } = f.siteDevis('purge-life');
  const { deps, sent } = f.senderDeps();
  const provider = f.fakeProvider();
  await f.withProvider(provider, () => f.flush(deps, f.afterWindow()));
  assert.equal(sent.length, 1);
  const link = () => f.db.prepare('SELECT status, remoteCancelPendingAt, lastLookAt, expiresAt FROM payment_links WHERE reservationId = ?').get(id);
  const minted = link();
  assert.equal(minted.status, 'open');
  const pollDeps = { database: f.db, paymentLinksModel: f.paymentLinksModel, provider, devisModel };
  await runPaymentPoll({ ...pollDeps, force: true, now: new Date() });
  assert.equal(devisModel.purgePublicRequest(id).deleted, false, 'open link');
  const end = Date.parse(minted.expiresAt);
  await runPaymentPoll({ ...pollDeps, now: new Date(end + 5 * 60000) });
  await runPaymentPoll({ ...pollDeps, now: new Date(end + 3 * 3600000) });
  const settled = link();
  assert.equal(settled.status, 'expired');
  assert.equal(settled.remoteCancelPendingAt, null);
  assert.equal(settled.lastLookAt, null);
  assert.equal(devisModel.purgePublicRequest(id).deleted, true, 'lapsed and settled');
});
