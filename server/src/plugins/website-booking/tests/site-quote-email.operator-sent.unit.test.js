require('./isolatedDb');
// specs/emails/site-quote-email.md rule 14d and specs/site/public-request-abuse-and-grouping.md rule 36 (rules 10, 21 amended; loop r3, RL3-7) —
// a quote the operator sent by hand is an operator act: the request is no longer « untouched » (the next request only adds its
// message; the 30-day purge keeps it).
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./siteQuoteFixtures');

test('RL3-7: a manual send stamps operatorSeenAt — the next same-stay request is message-only, the purge keeps the devis', async () => {
  f.resetPending();
  f.setMode('manual');
  const first = f.request('os-sent@example.fr');
  const id = first.body.data.requestId;
  const stay = { startDate: f.devisRow(id).startDate, endDate: f.devisRow(id).endDate };
  f.db.prepare('UPDATE reservations SET validUntil = ? WHERE id = ?').run(f.day(20), id);
  assert.equal(f.devisRow(id).operatorSeenAt, null);
  const { deps } = f.senderDeps();
  const { controller, mails } = f.manualController(deps);
  const out = f.res();
  await f.withProvider(null, () => controller.send({ body: { reservationId: id, templateId: f.templateId() }, query: {} }, out));
  assert.equal(out.body.ok, true, JSON.stringify(out.body));
  assert.equal(mails.length, 1);
  assert.ok(f.devisRow(id).operatorSeenAt, 'stamped by the send');

  const before = f.devisRow(id).adults;
  const again = f.request('os-sent@example.fr', { stay, body: { publicToken: first.body.data.publicToken, adults: 5, message: 'Plus nombreux' } });
  assert.equal(again.body.data.messageAdded, true, 'only the message is appended');
  assert.equal(f.devisRow(id).adults, before, 'the devis is not rewritten');

  f.db.prepare("UPDATE reservations SET createdAt = datetime('now', '-40 days') WHERE id = ?").run(id);
  assert.equal(require('../../../domains/devis/models/devisModel').purgePublicRequest(id).deleted, false);
});
