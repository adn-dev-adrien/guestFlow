// specs/sas/sas-card-opens-tap-to-pay.md — `getOrganization` also returns the organization's name. HTTP stubbed.
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildQontoClient } = require('../domains/payments/utils/qonto/qontoClient');

test('the organization is read with its web slug and its name', async () => {
  const fetchImpl = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ organization: { slug: 'acme-1', name: ' ACME ' } }), headers: { get: () => null } });
  const client = buildQontoClient({ sandbox: false, clientId: 'cid', clientSecret: 'sec', fetchImpl, retry: { maxAttempts: 1 } });
  assert.deepEqual(await client.getOrganization({ accessToken: 'at' }), { slug: 'acme-1', name: 'ACME' });
});
