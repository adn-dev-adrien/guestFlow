require('./isolatedDb');
// specs/emails/site-quote-email.md rule 14d (loop r3, R3-5) — a request that changes the devis in place retires the open link
// the quote mail minted when it no longer charges what the saved devis asks (the old URL stays in the visitor's inbox); a link
// still at the right amount stays. The devis model's re-pricing (devisModel.retireStaleLinks) already does it, at once: this suite
// pins it for the mail's own link, the finding having read the code without running it.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./siteQuoteFixtures');

const settle = () => new Promise((resolve) => setImmediate(resolve));
const openMailLinks = (id) => f.db.prepare("SELECT * FROM payment_links WHERE reservationId = ? AND status = 'open' AND origin = 'site-quote-mail'").all(id);

async function mailedDevis(label) {
  f.resetPending();
  f.setMode('auto');
  const first = f.request(`${label}@example.fr`);
  const id = first.body.data.requestId;
  f.db.prepare('UPDATE reservations SET validUntil = ? WHERE id = ?').run(f.day(20), id);
  const provider = f.fakeProvider();
  const { deps } = f.senderDeps();
  await f.withProvider(provider, () => f.flush(deps, f.afterWindow()));
  assert.equal(openMailLinks(id).length, 1, 'the mail minted its link');
  return { id, token: first.body.data.publicToken, provider, stay: { startDate: f.devisRow(id).startDate, endDate: f.devisRow(id).endDate } };
}

test('R3-5: an in-place update that moves the amount retires the mail link at the provider; no new mail goes', async () => {
  const { id, token, provider, stay } = await mailedDevis('sl-moved');
  const link = openMailLinks(id)[0];
  f.db.prepare('UPDATE payment_links SET amountCents = amountCents + 1000 WHERE id = ?').run(link.id);
  const out = await f.withProvider(provider, async () => {
    const r = f.request('sl-moved@example.fr', { stay, body: { publicToken: token, adults: 3 } });
    await settle();
    await settle();
    return r;
  });
  assert.equal(out.body.data.updated, true);
  assert.equal(openMailLinks(id).length, 0, 'the old link is no longer payable');
  assert.notEqual(f.db.prepare('SELECT status FROM payment_links WHERE id = ?').get(link.id).status, 'open');
  assert.equal(f.logRows(id).length, 1, 'one mail only (rule 23)');
  const fresh = await f.withProvider(provider, () => f.siteQuote.resolveLink(id));
  assert.notEqual(fresh.url, link.url, 'a new link is minted on demand');
});

test('R3-5: a link still at the amount the saved devis asks stays open', async () => {
  const { id, token, provider, stay } = await mailedDevis('sl-same');
  const out = await f.withProvider(provider, async () => {
    const r = f.request('sl-same@example.fr', { stay, body: { publicToken: token, adults: 3, message: 'Nous serons trois' } });
    await settle();
    await settle();
    return r;
  });
  assert.equal(out.body.data.updated, true);
  assert.equal(openMailLinks(id).length, 1);
});
