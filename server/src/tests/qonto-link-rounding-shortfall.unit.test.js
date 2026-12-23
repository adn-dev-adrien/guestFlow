// specs/payments/payment-links-vat.md rule 12 — a wrong amount from Qonto is remade once with the taxable items at their TTC at 0 %, never with an Ajustement line.
const test = require('node:test');
const assert = require('node:assert');
const { buildQontoClient } = require('../domains/payments/utils/qonto/qontoClient');

// A fake Qonto that sums the raw TTC of every line and rounds once: the behaviour seen in production
// on 2026-12-23 (58.33 @20 + 15.45 @10 → 86,99 €), here used as a basket the builder did not predict.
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
const TAX = { title: 'Taxe de séjour', amountCents: 120, vatRate: 0 };
const lines = (call) => call.body.payment_link.items.map((it) => [it.title, it.unit_price.value, it.vat_rate]);

test('a wrong first answer: the link is deactivated, remade once at 0 % TTC with no Ajustement', async () => {
  const { client, calls } = fakeQonto();
  const link = await client.createPaymentLink({ accessToken: 't', items: BASKET, expectedTotalCents: 8700 });
  assert.strictEqual(link.id, 'pl_2');
  assert.strictEqual(link.amountValue, '87.00');
  assert.deepStrictEqual(calls.map((c) => c.method), ['POST', 'PATCH', 'POST']);
  assert.ok(calls[1].url.endsWith('/payment_links/pl_1/deactivate'));
  assert.deepStrictEqual(lines(calls[2]), [['Bain nordique · soirée · semaine', '70.00', '0'], ['Planche s — 1-2 pers.', '17.00', '0']]);
});

test('the builder\'s grossCents is the TTC of the remade item, never sent on the wire', async () => {
  const { client, calls } = fakeQonto();
  const items = [
    { title: 'Bain', amountCents: 5833, vatRate: 20, grossCents: 7000 },
    { title: 'Planche', amountCents: 1545, vatRate: 10, grossCents: 1700 },
  ];
  const link = await client.createPaymentLink({ accessToken: 't', items, expectedTotalCents: 8700 });
  assert.strictEqual(link.amountValue, '87.00');
  assert.ok(calls.every((c) => !c.body || c.body.payment_link.items.every((it) => !('grossCents' in it) && !('gross_cents' in it))));
  assert.deepStrictEqual(lines(calls[2]), [['Bain', '70.00', '0'], ['Planche', '17.00', '0']]);
});

test('the 0 % tax line is never moved by the remake', async () => {
  const { client, calls } = fakeQonto();
  await client.createPaymentLink({ accessToken: 't', items: [...BASKET, TAX], expectedTotalCents: 8820 });
  assert.deepStrictEqual(lines(calls[2]).pop(), ['Taxe de séjour', '1.20', '0']);
  assert.ok(lines(calls[2]).every(([title]) => title !== 'Ajustement'));
});

test('an exact first answer makes one call only', async () => {
  const { client, calls } = fakeQonto();
  await client.createPaymentLink({ accessToken: 't', items: [BASKET[0]], expectedTotalCents: 7000 });
  assert.strictEqual(calls.length, 1);
});

test('a basket with nothing taxable is not remade: refused and deactivated', async () => {
  const { client, calls } = fakeQonto({ fixedCents: 999 });
  await assert.rejects(
    client.createPaymentLink({ accessToken: 't', items: [TAX], expectedTotalCents: 120 }),
    (err) => err.body.code === 'AMOUNT_MISMATCH',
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
  assert.ok(calls.every((c) => !c.body || lines(c).every(([title]) => title !== 'Ajustement')));
});
