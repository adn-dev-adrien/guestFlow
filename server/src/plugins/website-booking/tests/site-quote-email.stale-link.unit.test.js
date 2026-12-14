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

// Loop r4, R4-4 — a voucher the update holds (or drops) changes what the link must charge (bucket minus the prepaid reduction)
// while the devis's own acompte does not move, so devisModel.retireStaleLinks never sees it: the controller judges the open links by
// what the site's « Payer » would charge (publicDevisPaymentLink.amountCentsFor). The voucher is held AFTER prepaidSources.releaseFor
// (the controller's `holdPrepaid`), exactly as in production: stubbing a held voucher for the whole update would let the model's own
// branch retire the link and hide a missing controller check.
const prepaid = require('../../../domains/finance/utils/prepaidSources');

async function withVoucher(startCents, work) {
  const keep = { held: prepaid.heldCentsFor, reduction: prepaid.reductionCents, release: prepaid.releaseFor };
  let cents = startCents;
  prepaid.heldCentsFor = () => cents;
  prepaid.reductionCents = (_id, asked) => Math.min(cents, asked);
  prepaid.releaseFor = (...args) => { const out = keep.release(...args); if (withVoucher.afterRelease != null) cents = withVoucher.afterRelease; return out; };
  try { return await work((next) => { cents = next; withVoucher.afterRelease = null; }); } finally {
    withVoucher.afterRelease = null;
    prepaid.heldCentsFor = keep.held; prepaid.reductionCents = keep.reduction; prepaid.releaseFor = keep.release;
  }
}

async function mailedWithVoucher(label, cents) {
  return withVoucher(cents, async () => mailedDevis(label));
}

async function updateHolding(m, label, startCents, afterReleaseCents) {
  return withVoucher(startCents, async () => {
    withVoucher.afterRelease = afterReleaseCents;
    const out = await f.withProvider(m.provider, async () => {
      const r = f.request(`${label}@example.fr`, { stay: m.stay, body: { publicToken: m.token, message: 'Avec un bon cadeau' } });
      await settle();
      await settle();
      return r;
    });
    assert.equal(out.body.data.updated, true);
    return out;
  });
}

test('R4-4: an in-place update that only adds a held voucher retires the mail link still at the un-reduced amount', async () => {
  const m = await mailedDevis('sl-voucher');
  const link = openMailLinks(m.id)[0];
  await updateHolding(m, 'sl-voucher', 0, 1000);
  assert.equal(openMailLinks(m.id).length, 0, 'the link at the old amount is no longer payable');
  const after = f.db.prepare('SELECT status, cancelReason FROM payment_links WHERE id = ?').get(link.id);
  assert.equal(after.status, 'cancelled');
  assert.equal(after.cancelReason, 'amount-changed');
  assert.equal(f.logRows(m.id).length, 1, 'one mail only (rule 23)');
});

test('R4-4: an in-place update that drops the held voucher retires the reduced mail link', async () => {
  const m = await mailedWithVoucher('sl-voucher-gone', 1000);
  const link = openMailLinks(m.id)[0];
  await updateHolding(m, 'sl-voucher-gone', 1000, 0);
  assert.equal(openMailLinks(m.id).length, 0, 'the reduced link no longer matches what Payer charges');
  const after = f.db.prepare('SELECT status, cancelReason FROM payment_links WHERE id = ?').get(link.id);
  assert.equal(after.status, 'cancelled');
  assert.equal(after.cancelReason, 'amount-changed');
  assert.equal(f.logRows(m.id).length, 1, 'one mail only (rule 23)');
});

test('R4-4: a link already at the amount the plan asks is kept open', async () => {
  const { id, provider } = await mailedDevis('sl-voucher-kept');
  const link = openMailLinks(id)[0];
  await f.withProvider(provider, () => withVoucher(1000, async () => {
    f.db.prepare('UPDATE payment_links SET amountCents = amountCents - 1000 WHERE id = ?').run(link.id);
    await f.siteQuote.retireMismatchedLinks(id);
  }));
  assert.equal(openMailLinks(id).length, 1, 'the right link stays open');
});
