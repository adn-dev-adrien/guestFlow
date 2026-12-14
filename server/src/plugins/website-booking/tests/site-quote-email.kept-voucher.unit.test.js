require('./isolatedDb');
// specs/emails/site-quote-email.md rule 14d (loop r4, R4-4) — an open public link is judged by what the site's « Payer » would
// charge (amountCentsFor), whoever re-prices: a link already at that amount stays when the voucher is kept (an in-place update
// or an operator's re-save), a link at another amount is cancelled locally at once even when the provider cannot be reached.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./siteQuoteFixtures');
const prepaid = require('../../../domains/finance/utils/prepaidSources');
const devisModel = require('../../../domains/devis/models/devisModel');

const settle = () => new Promise((resolve) => setImmediate(resolve));
const openMailLinks = (id) => f.db.prepare("SELECT * FROM payment_links WHERE reservationId = ? AND status = 'open' AND origin = 'site-quote-mail'").all(id);

async function withHeldVoucher(cents, work) {
  const held = prepaid.heldCentsFor;
  const reduction = prepaid.reductionCents;
  prepaid.heldCentsFor = () => cents;
  prepaid.reductionCents = (_id, asked) => Math.min(cents, asked);
  try { return await work(); } finally { prepaid.heldCentsFor = held; prepaid.reductionCents = reduction; }
}

// The quote mail goes while a 10 EUR voucher is held: its link is already the reduced one.
async function mailedWithVoucher(label) {
  return withHeldVoucher(1000, async () => {
    f.resetPending();
    f.setMode('auto');
    const first = f.request(`${label}@example.fr`);
    const id = first.body.data.requestId;
    f.db.prepare('UPDATE reservations SET validUntil = ? WHERE id = ?').run(f.day(20), id);
    const provider = f.fakeProvider();
    const { deps } = f.senderDeps();
    await f.withProvider(provider, () => f.flush(deps, f.afterWindow()));
    const link = openMailLinks(id)[0];
    assert.ok(link, 'the mail minted its link');
    return { id, token: first.body.data.publicToken, provider, link, stay: { startDate: f.devisRow(id).startDate, endDate: f.devisRow(id).endDate } };
  });
}

test('R4-4: a voucher kept through an in-place update leaves the mail link at the reduced amount open', async () => {
  const { id, token, provider, link, stay } = await mailedWithVoucher('kv-update');
  await f.withProvider(provider, () => withHeldVoucher(1000, async () => {
    f.request('kv-update@example.fr', { stay, body: { publicToken: token, message: 'pareil' } });
    await settle();
    await settle();
  }));
  const after = f.db.prepare('SELECT status, cancelReason FROM payment_links WHERE id = ?').get(link.id);
  assert.equal(after.status, 'open', `link left ${after.status} / ${after.cancelReason}`);
});

test('R4-4: an operator re-save of a devis that holds a voucher keeps the reduced mail link', async () => {
  const { id, provider, link } = await mailedWithVoucher('kv-save');
  await f.withProvider(provider, () => withHeldVoucher(1000, async () => {
    devisModel.__retireStaleLinks(id);
    await settle();
  }));
  assert.equal(f.db.prepare('SELECT status FROM payment_links WHERE id = ?').get(link.id).status, 'open');
});

test('R4-4: a retirement the provider cannot confirm still cancels the link locally, marked for the poll, with its history entry', async () => {
  const { id, provider, link } = await mailedWithVoucher('kv-unreachable');
  provider.getPayment = async () => { throw new Error('offline'); };
  provider.deactivateLink = async () => { throw new Error('offline'); };
  provider.cancelLink = async () => { throw new Error('offline'); };
  const retired = await f.withProvider(provider, () => withHeldVoucher(0, async () => {
    f.db.prepare('UPDATE payment_links SET amountCents = amountCents - 500 WHERE id = ?').run(link.id);
    const ids = await f.siteQuote.retireMismatchedLinks(id);
    await settle();
    return ids;
  }));
  assert.deepEqual(retired, [link.id]);
  const after = f.db.prepare('SELECT status, cancelReason, remoteCancelPendingAt FROM payment_links WHERE id = ?').get(link.id);
  assert.equal(after.status, 'cancelled');
  assert.equal(after.cancelReason, 'amount-changed');
  assert.ok(after.remoteCancelPendingAt, 'the poll retries the remote cancellation');
  const history = devisModel.getHistory(id);
  assert.match(JSON.stringify(history), /retiré : montant du devis modifié/);
});

test('R4-4: only the plan\'s own link type is judged by amount; the other type is retired and basket links are left alone', async () => {
  const { id, provider, link } = await mailedWithVoucher('kv-types');
  const other = link.type === 'deposit' ? 'full' : 'deposit';
  const clone = (extra) => f.db.prepare(
    "INSERT INTO payment_links (reservationId, type, amountCents, status, origin, url, provider, providerLinkId, basketJson) VALUES (?, ?, ?, 'open', ?, ?, 'qonto', ?, ?)",
  ).run(id, extra.type, link.amountCents, extra.origin, `https://pay.example.test/x${extra.type}${extra.basket ? 'b' : ''}`, `X${extra.type}${extra.basket ? 'b' : ''}`, extra.basket ? '{"items":[]}' : null).lastInsertRowid;
  const otherId = clone({ type: other, origin: 'public-payment' });
  const basketId = clone({ type: link.type, origin: 'public-payment', basket: true });
  const retired = await f.withProvider(provider, () => withHeldVoucher(1000, async () => {
    const ids = await f.siteQuote.retireMismatchedLinks(id);
    await settle();
    return ids;
  }));
  assert.deepEqual(retired, [otherId]);
  assert.equal(f.db.prepare('SELECT status FROM payment_links WHERE id = ?').get(link.id).status, 'open');
  assert.equal(f.db.prepare('SELECT status FROM payment_links WHERE id = ?').get(basketId).status, 'open');
});
