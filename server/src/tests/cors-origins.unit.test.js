// specs/hosting/security-hardening.md CORS rule 1 — production trusts no origin unless CORS_ORIGINS names it; dev and test keep the Vite client.
const test = require('node:test');
const assert = require('node:assert/strict');
const { corsOrigins } = require('../domains/settings/utils/securityConfig');
const { createSameOriginWrites } = require('../middleware/sameOriginWrites');

test('CORS rule 1 — unset CORS_ORIGINS: the dev client outside production, nobody in production', () => {
  assert.deepEqual(corsOrigins({}), ['http://localhost:3000']);
  assert.deepEqual(corsOrigins({ NODE_ENV: 'test' }), ['http://localhost:3000']);
  assert.deepEqual(corsOrigins({ NODE_ENV: 'production' }), []);
});

test('CORS rule 1 — CORS_ORIGINS wins in every environment, trimmed', () => {
  assert.deepEqual(corsOrigins({ NODE_ENV: 'production', CORS_ORIGINS: ' https://a.example , https://b.example' }), ['https://a.example', 'https://b.example']);
});

test('CORS rule 1 — with an empty list the app\'s own pages still write, another site does not', () => {
  const guard = createSameOriginWrites({ allowedOrigins: corsOrigins({ NODE_ENV: 'production' }) });
  const run = (origin) => {
    let outcome = 'next';
    const req = { method: 'POST', protocol: 'https', host: 'gf.example', get: (h) => (h === 'origin' ? origin : '') };
    guard(req, { status: () => ({ json: () => { outcome = 'refused'; } }) }, () => {});
    return outcome;
  };
  assert.equal(run('https://gf.example'), 'next');
  assert.equal(run('http://localhost:3000'), 'refused');
});
