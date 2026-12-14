require('./isolatedDb');
// specs/payments/quote-full-or-installments.md rule 16 — the offer the guest holds is frozen once the quote mail was ACCEPTED: a send that fails (SMTP refusal)
// overwrites nothing, and the PDF alone (attachment built, then the send) records nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./siteQuoteFixtures');

const snapshotOf = (id) => f.db.prepare('SELECT quoteOfferSnapshot FROM reservations WHERE id = ?').get(id).quoteOfferSnapshot;
const OLD = JSON.stringify({ full: { amount: 1, dueDate: '2000-01-01' }, total: 1, installments: null, printedAt: '2020-01-01T00:00:00.000Z' });

test('rule 16 — a quote mail the SMTP refused leaves the offer the guest holds untouched', async () => {
  f.setMode('auto');
  const { id } = f.siteDevis('snap-fail');
  f.db.prepare('UPDATE reservations SET quoteOfferSnapshot = ? WHERE id = ?').run(OLD, id);
  const { deps } = f.senderDeps({ failWith: 'SMTP down' });
  await f.withProvider(null, () => f.siteQuote.deliver(id, deps)).catch(() => {});
  assert.equal(snapshotOf(id), OLD, 'a failed send overwrites nothing');
  await f.siteQuote.pdfOf(id);
  assert.equal(snapshotOf(id), OLD, 'building the attachment records nothing either');
});

test('rule 16 — the mail accepted records the offer it printed', async () => {
  f.setMode('auto');
  const { id } = f.siteDevis('snap-ok');
  f.db.prepare('UPDATE reservations SET quoteOfferSnapshot = ? WHERE id = ?').run(OLD, id);
  const { deps, sent } = f.senderDeps();
  const result = await f.withProvider(null, () => f.siteQuote.deliver(id, deps));
  assert.equal(result.sent, true, JSON.stringify(result));
  assert.equal(sent.length, 1);
  assert.notEqual(snapshotOf(id), OLD);
  assert.ok(JSON.parse(snapshotOf(id)).printedAt > '2020-01-01');
});
