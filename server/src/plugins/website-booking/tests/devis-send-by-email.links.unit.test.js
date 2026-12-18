// specs/devis/devis-send-by-email.md rules 8-10 — the stay link of an app-typed devis follows the fiche (acompte when it carries one, the
// whole stay otherwise), « Payer l'acompte » comes with the installments, no provider = no link, and a devis against the stay rules still
// gets its link; a website devis keeps the website's plan.
const test = require('node:test');
const assert = require('node:assert/strict');
const f = require('./siteQuoteFixtures');
const pay = require('../../../domains/payments/utils/publicDevisPaymentLink');
const { todayIso } = require('../../../shared/localDate');

f.db.prepare('UPDATE app_settings SET quoteInstallmentsEnabled = 1 WHERE id = 1').run();
const appTyped = (label, deposit, stay) => {
  const { id } = f.siteDevis(label, { deposit, stay });
  f.db.prepare('UPDATE reservations SET requestOrigin = NULL WHERE id = ?').run(id);
  return id;
};
const far = (n) => ({ startDate: f.day(n), endDate: f.day(n + 3) });

test('rule 8 — the link type comes from the devis: acompte when it carries one, the whole stay otherwise', async () => {
  const withDeposit = appTyped('dsl-dep', 100);
  const without = appTyped('dsl-full', 0);
  await f.withProvider(f.fakeProvider(), async () => {
    assert.equal(f.siteQuote.canMint(withDeposit), 'deposit');
    assert.equal(f.siteQuote.canMint(without), 'full');
    assert.equal((await f.siteQuote.resolveLink(withDeposit)).type, 'deposit');
    assert.equal((await f.siteQuote.resolveLink(without)).type, 'full');
  });
});

test('rule 8 — with installments offered the mail carries « Payer l\'acompte » beside the full link', async () => {
  const id = appTyped('dsl-inst', 0, far(200));
  assert.ok(require('../../../domains/pricing/utils/quoteInstallmentDeposit').installmentDepositOf(f.db, id), 'the offer exists');
  await f.withProvider(f.fakeProvider(), async () => {
    const link = await f.siteQuote.resolveLink(id);
    assert.equal(link.type, 'full');
    assert.equal(link.installmentDeposit.type, 'installment-deposit');
    const { flags } = f.siteQuote.contextExtras({ devisId: id, lang: 'fr', link });
    assert.equal(flags.hasFullPaymentLink, true);
    assert.equal(flags.hasDepositInstallmentLink, true);
  });
});

test('rule 8 — a devis with an acompte AND installments: one full link beside « Payer l\'acompte », never two acompte links', async () => {
  const id = appTyped('dsl-dep-inst', 100, far(200));
  await f.withProvider(f.fakeProvider(), async () => {
    assert.equal(f.siteQuote.canMint(id), 'full');
    const link = await f.siteQuote.resolveLink(id);
    assert.equal(link.type, 'full');
    const { flags } = f.siteQuote.contextExtras({ devisId: id, lang: 'fr', link });
    assert.deepEqual([flags.hasDepositLink, flags.hasFullPaymentLink, flags.hasDepositInstallmentLink], [false, true, true]);
  });
});

test('rule 9 — without a provider no link is minted and the mail asks to reply', async () => {
  const id = appTyped('dsl-none', 100);
  await f.withProvider(null, async () => {
    assert.equal(f.siteQuote.canMint(id), null);
    assert.equal(await f.siteQuote.resolveLink(id), null);
    assert.equal(f.siteQuote.contextExtras({ devisId: id, lang: 'fr' }).flags.asksToReply, true);
  });
});

test('rule 10 — a devis under the minimum nights is sent by hand with its link; the automatic website mail still gets none', async () => {
  const app = appTyped('dsl-min-app', 100);
  const site = f.siteDevis('dsl-min-site', { deposit: 100 }).id;
  f.db.prepare('UPDATE pricing_rules SET minNights = 10 WHERE propertyId = ?').run(f.pid);
  try {
    assert.ok(pay.payRefusal(f.devisRow(app)), 'the stay rule is broken');
    assert.equal(f.siteQuote.siteQuoteRefusal(f.devisRow(app), f.siteQuote.loadClient(f.devisRow(app)), todayIso(), { manual: true }), null);
    await f.withProvider(f.fakeProvider(), async () => {
      assert.ok(await f.siteQuote.resolveLink(app), 'the app-typed devis gets its link');
      assert.equal(f.siteQuote.canMint(site), null, 'the automatic website mail keeps its refusal');
      assert.ok(f.siteQuote.canMint(site, { manual: true }), 'sent by hand, the website devis gets its link too');
    });
  } finally {
    f.db.prepare('UPDATE pricing_rules SET minNights = 1 WHERE propertyId = ?').run(f.pid);
  }
});

test('edge — a website devis keeps the website plan', async () => {
  const site = f.siteDevis('dsl-site', { deposit: 100 }).id;
  await f.withProvider(f.fakeProvider(), async () => {
    assert.equal(f.siteQuote.canMint(site), pay.planFor(f.devisRow(site)).linkType);
  });
});
