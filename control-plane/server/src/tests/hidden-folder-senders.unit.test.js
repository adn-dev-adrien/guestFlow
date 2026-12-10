// specs/tech/express-5-upgrade.md rule 13 (control-plane sweep, loop 2 round 4 suites-ci-e8; reads rule 12) — every file the console sends by path goes through `{ root }`:
// Express 5 refuses an absolute path with a dot segment, so a console installed (or keeping its data) under a hidden folder answered 404 on the
// customer's export download, the plugin registry an instance reads and the console page itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const session = require('express-session');
const { createApp } = require('../app');
const { exportRoutes } = require('../routes/exports');
const { registryPublicRoutes } = require('../routes/registry');
const { makeContext } = require('./helpers');
const { listenLocal, closeServer, fetchLocal } = require('./listenLocal');

const hidden = () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-hidden-'));
  const dir = path.join(base, '.hidden', 'data');
  fs.mkdirSync(dir, { recursive: true });
  return { base, dir };
};
async function serve(app, fn) {
  const server = await listenLocal(app);
  try { await fn(`http://127.0.0.1:${server.address().port}`); } finally { await closeServer(server); }
}

test('rule 13 — the customer downloads an export archive kept under a hidden folder, under its plain name', async () => {
  const { base, dir } = hidden();
  const file = path.join(dir, 'aulnes-2026-12-10-0123456789ab.tar.gz');
  fs.writeFileSync(file, 'ARCHIVE');
  const app = express();
  app.use('/exports', exportRoutes({ now: () => new Date('2026-12-10T10:00:00Z'), models: { provisioning: { getExport: () => ({ path: file, expiresAt: '2099-01-01' }) } } })); // date-literal-ok: injected clock
  try {
    await serve(app, async (url) => {
      const res = await fetchLocal(`${url}/exports/tok`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-disposition'), /aulnes-2026-12-10\.tar\.gz/); // date-literal-ok: file name
      assert.equal(await res.text(), 'ARCHIVE');
    });
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('rule 13 — the registry serves its index, signature and packages from a data folder under a hidden folder', async () => {
  const { base, dir } = hidden();
  fs.writeFileSync(path.join(dir, 'index.json'), '{"plugins":[]}');
  fs.writeFileSync(path.join(dir, 'index.json.sig'), 'SIG');
  fs.writeFileSync(path.join(dir, 'linen-1.0.0.tgz'), 'TGZ');
  const registry = { indexFiles: () => ({ index: path.join(dir, 'index.json'), signature: path.join(dir, 'index.json.sig') }), packageFile: (name) => path.join(dir, name) };
  const app = express();
  app.use('/registry/v1', registryPublicRoutes({ registry }));
  try {
    await serve(app, async (url) => {
      assert.equal(await (await fetchLocal(`${url}/registry/v1/index.json`)).text(), '{"plugins":[]}');
      assert.equal(await (await fetchLocal(`${url}/registry/v1/index.json.sig`)).text(), 'SIG');
      const pkg = await fetchLocal(`${url}/registry/v1/packages/linen-1.0.0.tgz`);
      assert.equal(pkg.status, 200);
      assert.equal(await pkg.text(), 'TGZ');
    });
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('rule 13 — the console page is served from a client build under a hidden folder', async () => {
  const { base, dir } = hidden();
  fs.writeFileSync(path.join(dir, 'index.html'), '<title>Console</title>');
  const h = makeContext();
  const app = createApp(h.ctx, { sessionSecret: 'test', sessionStore: new session.MemoryStore(), clientDist: dir });
  try {
    await serve(app, async (url) => {
      const res = await fetchLocal(`${url}/clients/1`);
      assert.equal(res.status, 200);
      assert.match(await res.text(), /Console/);
    });
  } finally { h.cleanup(); fs.rmSync(base, { recursive: true, force: true }); }
});
