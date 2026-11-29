require('./isolatedDb');
// specs/emails/site-quote-email.md rules 14d, 14f, 23 (loop r3, second pass of RL3-1/RL3-6/RL3-7) — « Marquer comme envoyé » and
// « Ignorer » are operator acts too; the link variable is read as the renderer reads it; a capped address shows a French reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./siteQuoteFixtures');

function queued(label) {
  f.resetPending();
  f.setMode('manual');
  const id = f.request(`${label}@example.fr`).body.data.requestId;
  const { deps } = f.senderDeps();
  return { id, controller: f.manualController(deps).controller };
}

test('RL3-7: « Marquer comme envoyé » stamps operatorSeenAt', () => {
  const { id, controller } = queued('oa-marked');
  assert.equal(f.devisRow(id).operatorSeenAt, null);
  const out = f.res();
  controller.markSent({ params: { templateId: String(f.templateId()), reservationId: String(id) }, query: {} }, out);
  assert.equal(out.body.ok, true, JSON.stringify(out.body));
  assert.ok(f.devisRow(id).operatorSeenAt);
});

test('RL3-7: « Ignorer » stamps operatorSeenAt', () => {
  const { id, controller } = queued('oa-ack');
  const out = f.res();
  controller.acknowledge({ params: { templateId: String(f.templateId()), reservationId: String(id) }, query: {} }, out);
  assert.equal(out.body.ok, true, JSON.stringify(out.body));
  assert.ok(f.devisRow(id).operatorSeenAt);
});

test('RL3-6: {{ paymentLink }} with spaces counts as carrying the link', () => {
  assert.equal(f.siteQuote.textCarriesLink('Payez : {{ paymentLink }}'), true);
  assert.equal(f.siteQuote.textCarriesLink('Payez : {{paymentLink}}'), true);
  assert.equal(f.siteQuote.textCarriesLink('Payez : {{paymentLinkAmount}}'), false);
});

test('RL3-1: a capped address shows a French reason in the history, with no raw template subject', async () => {
  f.resetPending();
  f.setMode('auto');
  const first = f.siteDevis('oa-cap').id;
  const { deps } = f.senderDeps();
  await f.withProvider(f.fakeProvider(), () => f.flush(deps, f.afterWindow()));
  assert.ok(f.logRows(first).some((r) => r.status === 'sent'));
  const droppedId = f.siteDevis('oa-cap').id;
  await f.withProvider(f.fakeProvider(), () => f.flush(deps, f.afterWindow()));
  const { controller } = f.manualController(deps);
  const out = f.res();
  controller.history({ query: { reservationId: String(droppedId) } }, out);
  const row = out.body.rows.find((r) => r.status === 'failed');
  assert.match(row.errorLabel, /déjà été envoyé à cette adresse/);
  assert.doesNotMatch(row.renderedSubject, /\{\{/);
});
