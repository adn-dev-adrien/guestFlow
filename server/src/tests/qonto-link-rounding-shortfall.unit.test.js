const test = require('node:test');
const assert = require('node:assert');
const { buildQontoClient } = require('../domains/payments/utils/qonto/qontoClient');

// A fake Qonto that sums the raw TTC of every line and rounds once: the behaviour seen in production
// on 2026-12-23 (58.33 @20 + 15.45 @10 → 86,99 €), not the per-line half-up the builder models.
function fakeQonto({ fixedCents = null, deactivateFails = false } = {}) {
  const calls = [];
  let n = 0;
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : null });
    if (url.endsWith('/deactivate')) {
      if (deactivateFails) return { ok: false, status: 503, text: async () => '{}', headers: { get: () => null } };
      return { ok: true, status: 200, text: async () => JSON.stringify({ payment_link: { status: 'canceled' } }), headers: { get: () => null } };
    }
    const items = JSON.parse(opts.body).payment_link.items;
    const raw = items.reduce((s, it) => s + Math.round(Number(it.unit_price.value) * 100) * (100 + Number(it.vat_rate)), 0) / 100;
    const cents = fixedCents != null ? fixedCents : Math.round(raw);
    n += 1;
    const link = { id: `pl_${n}`, url: `https://pay/${n}`, status: 'open', amount: { value: (cents / 100).toFixed(2), currency: 'EUR' } };
    return { ok: true, status: 200, text: async () => JSON.stringify({ payment_link: link }), headers: { get: () => null } };
  };
  const client = buildQontoClient({ sandbox: false, clientId: 'cid', clientSecret: 'sec', fetchImpl, retry: { maxAttempts: 1 } });
  return { client, calls };
}

const BASKET = [
  { title: 'Bain nordique · soirée · semaine', amountCents: 5833, vatRate: 20 },
  { title: 'Planche s — 1-2 pers.', amountCents: 1545, vatRate: 10 },
];

test('mixed-rate shortfall: the first link is deactivated, the second carries a 0 % Ajustement and the exact amount', async () => {
  const { client, calls } = fakeQonto();
  const link = await client.createPaymentLink({ accessToken: 't', items: BASKET, expectedTotalCents: 8700 });
  assert.strictEqual(link.id, 'pl_2');
  assert.strictEqual(link.amountValue, '87.00');
  assert.deepStrictEqual(calls.map((c) => c.method), ['POST', 'PATCH', 'POST']);
  assert.ok(calls[1].url.endsWith('/payment_links/pl_1/deactivate'));
  const last = calls[2].body.payment_link.items;
  assert.deepStrictEqual(last[2], { title: 'Ajustement', quantity: 1, unit_price: { value: '0.01', currency: 'EUR' }, vat_rate: '0' });
});

test('an existing Ajustement line is raised, never duplicated', async () => {
  const { client, calls } = fakeQonto();
  const items = [...BASKET, { title: 'Ajustement', amountCents: 2, vatRate: 0 }];
  const link = await client.createPaymentLink({ accessToken: 't', items, expectedTotalCents: 8702 });
  assert.strictEqual(link.amountValue, '87.02');
  const last = calls[2].body.payment_link.items;
  assert.strictEqual(last.filter((it) => it.title === 'Ajustement').length, 1);
  assert.strictEqual(last[2].unit_price.value, '0.03');
});

test('an exact first answer makes one call only', async () => {
  const { client, calls } = fakeQonto();
  await client.createPaymentLink({ accessToken: 't', items: [BASKET[0]], expectedTotalCents: 7000 });
  assert.strictEqual(calls.length, 1);
});

test('an overcharge is refused and its link deactivated: never a link above the amount', async () => {
  const { client, calls } = fakeQonto();
  await assert.rejects(
    client.createPaymentLink({ accessToken: 't', items: BASKET, expectedTotalCents: 8698 }),
    (err) => err.body.code === 'AMOUNT_MISMATCH' && err.body.charged === 8699,
  );
  assert.deepStrictEqual(calls.map((c) => c.method), ['POST', 'PATCH']);
});

test('a second wrong answer is refused, both links deactivated, even when a deactivation fails', async () => {
  const { client, calls } = fakeQonto({ fixedCents: 8699, deactivateFails: true });
  await assert.rejects(
    client.createPaymentLink({ accessToken: 't', items: BASKET, expectedTotalCents: 8700 }),
    (err) => err.body.code === 'AMOUNT_MISMATCH',
  );
  assert.strictEqual(calls.filter((c) => c.url.endsWith('/deactivate')).length, 2);
});
