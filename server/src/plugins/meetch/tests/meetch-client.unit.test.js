// specs/plugins/meetch-cancellation-insurance.md §4.1 — bearer header, base per environment, timeout, error mapping.
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildMeetchClient, resolveBase, PREPROD_BASE } = require('../client');

const reply = (status, body) => ({ ok: status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });

function stub(answer) {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return typeof answer === 'function' ? answer(url, init) : answer; };
  return { calls, fetchImpl };
}

test('base: pre-production constant, typed production base, MEETCH_API_BASE overrides both', () => {
  assert.equal(resolveBase({ environment: 'preprod', env: {} }), PREPROD_BASE);
  assert.equal(resolveBase({ environment: 'production', productionApiBase: 'https://api.meetch.example/v1/', env: {} }), 'https://api.meetch.example/v1');
  assert.equal(resolveBase({ environment: 'production', productionApiBase: 'https://x', env: { MEETCH_API_BASE: 'http://127.0.0.1:9/v1/' } }), 'http://127.0.0.1:9/v1');
  assert.equal(resolveBase({ environment: 'production', env: {} }), '');
});

test('listProducts sends the bearer key and drops deleted products', async () => {
  const { calls, fetchImpl } = stub(reply(200, { products: [
    { id: 'p1', title: 'Premium', insurance_company: 'Acme', police_contract_number: 'POL-1' },
    { id: 'p2', title: 'Old', deleted: true },
  ] }));
  const client = buildMeetchClient({ apiKey: 'k', environment: 'preprod', fetchImpl, env: {} });
  assert.deepEqual(await client.listProducts(), [{ id: 'p1', title: 'Premium', insurer: 'Acme', policyNumber: 'POL-1' }]);
  assert.equal(calls[0].url, `${PREPROD_BASE}/products`);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer k');
});

test('computePricing queries the amount; a non-number or negative price is a refusal', async () => {
  const ok = stub(reply(200, { price: 6.8, taxes: 0.12 }));
  const client = buildMeetchClient({ apiKey: 'k', fetchImpl: ok.fetchImpl, env: {} });
  assert.deepEqual(await client.computePricing('prod 1', 1000), { price: 6.8, taxes: 0.12 });
  assert.equal(ok.calls[0].url, `${PREPROD_BASE}/products/prod%201/pricing/compute?amount=1000`);
  for (const price of ['x', -3, null]) {
    const bad = buildMeetchClient({ apiKey: 'k', fetchImpl: stub(reply(200, { price })).fetchImpl, env: {} });
    await assert.rejects(bad.computePricing('p', 10), (e) => e.status === 422);
  }
});

test('errors carry the HTTP status and Meetch\'s code and message; a non-JSON body is tolerated', async () => {
  const json = buildMeetchClient({ apiKey: 'k', env: {}, fetchImpl: stub(reply(401, { error: { status: 401, message: 'Missing API key', code: null } })).fetchImpl });
  await assert.rejects(json.listProducts(), (e) => e.status === 401 && e.meetchMessage === 'Missing API key' && /Missing API key/.test(e.message));
  const coded = buildMeetchClient({ apiKey: 'k', env: {}, fetchImpl: stub(reply(422, { error: { message: 'Bad premium', code: 10200 } })).fetchImpl });
  await assert.rejects(coded.createSubscription({}), (e) => e.status === 422 && e.code === 10200);
  const html = buildMeetchClient({ apiKey: 'k', env: {}, fetchImpl: stub(reply(502, '<html>bad gateway</html>')).fetchImpl });
  await assert.rejects(html.listProducts(), (e) => e.status === 502 && e.meetchMessage === '');
});

test('a Meetch that does not answer ends in a 504 within the budget', async () => {
  const fetchImpl = (url, init) => new Promise((_, reject) => { init.signal.addEventListener('abort', () => reject(new Error('aborted'))); });
  const client = buildMeetchClient({ apiKey: 'k', env: {}, fetchImpl, timeoutMs: 20 });
  await assert.rejects(client.listProducts(), (e) => e.status === 504 && e.code === 'MEETCH_TIMEOUT');
});

test('findByOrderReference returns the live match only; update and cancel hit the reference', async () => {
  const find = stub(reply(200, { subscriptions: [
    { reference: 'A', order_reference: 'R1', status: 'archived' }, { reference: 'B', order_reference: 'R1', status: 'active' },
  ] }));
  const client = buildMeetchClient({ apiKey: 'k', fetchImpl: find.fetchImpl, env: {} });
  assert.equal((await client.findByOrderReference('R1')).reference, 'B');
  assert.match(find.calls[0].url, /\/subscriptions\?order_reference=R1&status=active%2Cwaiting_payment$/);
  const put = stub(reply(200, {}));
  await buildMeetchClient({ apiKey: 'k', fetchImpl: put.fetchImpl, env: {} }).updateSubscription('B', { items: [] });
  assert.equal(put.calls[0].init.method, 'PUT');
  const del = stub(reply(200, { delete: true }));
  await buildMeetchClient({ apiKey: 'k', fetchImpl: del.fetchImpl, env: {} }).cancelSubscription('B');
  assert.equal(del.calls[0].init.method, 'DELETE');
});

test('no production base: refused before any call', async () => {
  const { calls, fetchImpl } = stub(reply(200, {}));
  const client = buildMeetchClient({ apiKey: 'k', environment: 'production', fetchImpl, env: {} });
  await assert.rejects(client.listProducts());
  assert.equal(calls.length, 0);
});
