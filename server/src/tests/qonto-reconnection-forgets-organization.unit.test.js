// specs/sas/sas-card-opens-tap-to-pay.md rule 3 — a new authorisation may name another organization: the kept one goes before the new
// tokens are stored, while a plain token refresh keeps it (the store forgets on empty tokens). Fictional data only.
const test = require('node:test');
const assert = require('node:assert/strict');

const { createQontoSettingsController } = require('../domains/payments/utils/qonto/qontoSettingsController');

test('the OAuth return empties the tokens before storing the new ones', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ access_token: 'new-a', refresh_token: 'new-r', expires_in: 3600 }), {
    status: 200, headers: { 'content-type': 'application/json' },
  }));
  const stored = [];
  const settings = new Proxy({
    storeQontoTokens: ({ refreshToken }) => { stored.push(refreshToken); },
    qontoTokens: () => ({ accessToken: '', refreshToken: '', expiresAt: null }),
    qontoCredentials: () => ({ clientId: 'id', clientSecret: 'secret' }),
  }, { get: (target, key) => target[key] || (() => '') });
  const controller = createQontoSettingsController({ settings, env: {} });
  await controller.qontoCallback(
    { query: { code: 'c', state: 's' }, session: { qontoOAuthState: 's' } },
    { redirect: () => {} },
  );
  assert.deepEqual(stored.slice(0, 2), ['', 'new-r']);
});
