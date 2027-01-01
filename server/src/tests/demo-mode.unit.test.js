// specs/hosting/public-demo-mode.md rules 1 and 3 — the switch, and nothing leaving the machine.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const nodemailer = require('nodemailer');
const undici = require('undici');
const { isDemo, applyDemoEnv, installOutboundGuard, BLOCKED_CODE } = require('../shared/demoMode');

test('rule 1: demo mode is on only when GUESTFLOW_DEMO is exactly 1', () => {
  assert.equal(isDemo({ GUESTFLOW_DEMO: '1' }), true);
  for (const value of [undefined, '', '0', 'true', 'yes', ' 1']) assert.equal(isDemo({ GUESTFLOW_DEMO: value }), false, String(value));
});

test('the demo keeps its uploads and secrets beside its database, whatever the environment says', () => {
  const db = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'demo-paths-')), 'demo.db');
  const env = {};
  applyDemoEnv(db, env);
  assert.equal(env.GUESTFLOW_UPLOADS_DIR, `${db}.data/uploads`);
  assert.equal(env.GUESTFLOW_LOCAL_ENV, `${db}.data/env.local`);
  assert.ok(fs.existsSync(env.GUESTFLOW_UPLOADS_DIR));
  const inherited = { GUESTFLOW_UPLOADS_DIR: '/srv/real/uploads', GUESTFLOW_LOCAL_ENV: '/srv/real/env', API_RATELIMIT_MAX: '50' };
  applyDemoEnv(db, inherited);
  assert.deepEqual(inherited, { ...env, API_RATELIMIT_MAX: '50' });
  assert.equal(env.API_RATELIMIT_MAX, '1000');
});

const codeOf = (err) => (err && (err.cause ? codeOf(err.cause) : `${err.code} ${err.message}`)) || 'connected';
const request = (mod, url) => new Promise((resolve) => {
  mod.get(url, (res) => { res.resume(); resolve('connected'); }).on('error', (e) => resolve(codeOf(e)));
});

test('rule 3: fetch, http, https, net, tls, undici and nodemailer only reach the loopback', async () => {
  installOutboundGuard({ logger: { warn() {} } });
  // 192.0.2.0/24 is reserved for documentation: nothing answers there if the guard were to let it through.
  const url = 'https://192.0.2.1/';
  const outcomes = {
    fetch: await fetch(url).then(() => 'connected', codeOf),
    http: await request(http, 'http://192.0.2.1/'),
    https: await request(https, url),
    agent: await new Promise((resolve) => { https.get(url, { agent: new https.Agent() }, () => resolve('connected')).on('error', (e) => resolve(codeOf(e))); }),
    undici: await undici.request(url).then(() => 'connected', codeOf),
    smtp: await nodemailer.createTransport({ host: '192.0.2.1', port: 587 }).sendMail({ from: 'a@example.com', to: 'b@example.com', text: 'x' }).then(() => 'connected', (e) => e.message),
  };
  for (const [name, outcome] of Object.entries(outcomes)) assert.match(outcome, new RegExp(BLOCKED_CODE), name);

  const server = http.createServer((req, res) => res.end('ok')).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address();
  assert.equal(await (await fetch(`http://127.0.0.1:${port}`)).text(), 'ok');
  assert.equal(await request(http, `http://localhost:${port}`), 'connected');
  server.closeAllConnections();
  server.close();
});
