// specs/hosting/public-demo-mode.md rules 2, 6-11 — the real server on a seeded demo: what it refuses, what stays writable.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const { tempDir, runSeed, startServer } = require('./demoServerFixture');

const dir = tempDir();
const dbPath = path.join(dir, 'demo.db');
let server;
let cookie = '';

async function call(method, url, body, headers = {}) {
  const res = await fetch(server.base + url, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), cookie, ...headers },
    body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, body: json, robots: res.headers.get('x-robots-tag') };
}

test.before(async () => {
  const seeded = runSeed(['--db', dbPath]);
  assert.equal(seeded.status, 0, seeded.stdout + seeded.stderr);
  server = await startServer({ GUESTFLOW_DEMO: '1', DB_PATH: dbPath });
  const login = await call('POST', '/api/auth/login', { email: 'demo@example.com', password: 'Demo-2026!' });
  assert.equal(login.status, 200);
});
test.after(() => server && server.stop());

test('rule 2: a demo refuses to boot on a database without the demo account, and does not create it', async () => {
  const missing = path.join(dir, 'real.db');
  const refused = await startServer({ GUESTFLOW_DEMO: '1', DB_PATH: missing });
  assert.equal(refused.exited, 1);
  assert.match(refused.log(), /does not hold the demo account/);
  assert.equal(fs.existsSync(missing), false);
});

test('rule 1: GUESTFLOW_DEMO set in the secrets file alone stops the boot instead of half-applying', async () => {
  const env = path.join(dir, 'real.env.local');
  fs.writeFileSync(env, 'GUESTFLOW_DEMO=1\n');
  const refused = await startServer({ DB_PATH: path.join(dir, 'other.db'), GUESTFLOW_LOCAL_ENV: env });
  await refused.stop();
  assert.equal(refused.exited, 1);
  assert.match(refused.log(), /belongs in the process environment/);
});

test('rule 6: every protected family answers 403 demo_blocked, whatever the spelling of the path', async () => {
  const refused = [
    ['POST', '/api/auth/change-password'], ['POST', '/API/Auth/Change-Password/'], ['POST', '/api/auth/forgot'],
    ['POST', '/api/auth/reset'], ['POST', '/api/auth/2fa/start'], ['GET', '/api/auth/support?token=x'],
    ['PUT', '/api/users/me'], ['POST', '/api/users'], ['PUT', '/API/USERS/1/'], ['PUT', '/api//users/1'], ['DELETE', '/api/users/1'],
    ['POST', '/api/plugins/neat/install'], ['POST', '/api/Plugins/sas/deactivate/'], ['DELETE', '/api/plugins/sas'],
    ['PUT', '/api/plugins/weather-alerts/settings'], ['PUT', '/api/onboarding/plugins'],
    ['POST', '/api/system/update/start'], ['POST', '/api/system/version/check'], ['POST', '/api/push/subscribe'],
    ['POST', '/api/support-access/1/decide'], ['POST', '/api/settings/smtp-test'], ['POST', '/api/settings/smtp-detect/'],
    ['POST', '/api/properties/1/ical-sources'], ['PUT', '/api/properties/1/ical-sources/1'], ['POST', '/api/properties/1/ical-sources/sync-all'],
    ['PUT', '/api/ical-listings/1/sources/airbnb'], ['POST', '/api/ical-listings/1/sources/airbnb/sync'],
  ];
  for (const [method, url] of refused) {
    const res = await call(method, url, method === 'GET' || method === 'HEAD' ? undefined : {});
    assert.equal(res.status, 403, `${method} ${url}`);
    if (method !== 'HEAD') assert.deepEqual(res.body, { error: 'Désactivé dans la démo', code: 'demo_blocked' }, `${method} ${url}`);
  }
});

test('rule 6: the routes of a plugin with an outside connection are not there', async () => {
  for (const [method, url] of [
    ['GET', '/api/settings/website-connection'], ['GET', '/api/settings/gate-connector/secrets'], ['POST', '/api/airbnb-intake/test-mailbox'],
    ['GET', '/api/booking-intake/userscript.user.js'], ['GET', '/api/google-calendar/oauth/authorize'],
    ['GET', '/api/payments/qonto/credentials'], ['POST', '/api/payments/qonto/webhook'], ['PUT', '/api/neat/settings'], ['PUT', '/api/meetch/settings'],
  ]) {
    const res = await call(method, url, method === 'GET' ? undefined : {});
    assert.ok([403, 404].includes(res.status), `${method} ${url}: ${res.status}`);
  }
});

test('rule 6: no upload gets through, multipart or raw', async () => {
  const uploads = [
    ['POST', '/api/properties', 'multipart/form-data; boundary=x'], ['PUT', '/api/properties/1', 'Multipart/Form-Data; boundary=x'],
    ['POST', '/api/gift-vouchers/visuals', 'multipart/form-data; boundary=x'], ['POST', '/api/translations/import', 'text/csv'],
    ['POST', '/api/clients', 'application/octet-stream'],
  ];
  for (const [method, url, type] of uploads) {
    const res = await call(method, url, '--x--', { 'content-type': type });
    assert.equal(res.status, 403, `${method} ${url} ${type}`);
  }
});

test('rule 7: saving the settings keeps the stored sending server and saves the rest', async () => {
  const saved = await call('PUT', '/api/settings', { smtp: { host: 'smtp.attacker.example', user: 'x' }, company: { name: 'Nouveau nom' } });
  assert.equal(saved.status, 200);
  const { body } = await call('GET', '/api/settings');
  assert.equal(body.smtp.host, '');
  assert.equal(body.company.name, 'Nouveau nom');
});

test('rule 7: a save of the sending server alone is refused, not silently dropped', async () => {
  assert.equal((await call('PUT', '/api/settings', { smtp: { fromName: 'x' } })).status, 403);
});

test('rule 6: an oversized body is refused', async () => {
  assert.equal((await call('POST', '/api/clients', { firstName: 'A', lastName: 'B', notes: 'x'.repeat(40000) })).status, 403);
});

test('rule 15: no tariff recipe of a real establishment is reachable', async () => {
  assert.equal((await call('GET', '/api/tariff-recipes')).status, 404);
});

test('rules 8 and 9: the public trees are not there, and nothing is to be indexed', async () => {
  for (const url of ['/public/v1/properties', '/Public/v1/gate/keys', '/connector/accounting/receipts']) {
    const res = await call('GET', url);
    assert.equal(res.status, 404, url);
    assert.equal(res.robots, 'noindex, nofollow', url);
  }
  assert.equal((await call('GET', '/api/auth/options')).robots, 'noindex, nofollow');
});

test('rule 23: the login offers no reset, and the home suggests no second step', async () => {
  assert.equal((await call('GET', '/api/auth/options')).body.forgotPassword, false);
  assert.equal((await call('GET', '/api/auth/2fa/status')).body.nudge, false);
});

test('rule 10: the rest is writable', async () => {
  const created = await call('POST', '/api/clients', { firstName: 'Nouvelle', lastName: 'Cliente', email: 'nouvelle@example.com' });
  assert.equal(created.status, 200);
  assert.equal((await call('DELETE', `/api/clients/${created.body.id}`)).status, 200);
});

test('rule 11: wrong passwords are limited per address, and never lock the account for the others', async () => {
  let status;
  for (let i = 0; i < 11; i += 1) {
    status = (await call('POST', '/api/auth/login', { email: 'demo@example.com', password: 'wrong' })).status;
  }
  assert.equal(status, 429);
  // Another server process: a fresh address counter, the account already attacked 25 times.
  const roomy = await startServer({ GUESTFLOW_DEMO: '1', DB_PATH: dbPath, LOGIN_RATELIMIT_MAX: '100' });
  const login = (password) => fetch(`${roomy.base}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'demo@example.com', password }),
  });
  for (let i = 0; i < 25; i += 1) await login('wrong');
  const right = await login('Demo-2026!');
  await roomy.stop();
  assert.equal(right.status, 200);
});
