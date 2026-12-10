// specs/tech/express-5-upgrade.md rule 11 — the built client's page is served from a build under a hidden folder (loop dec2 plugins-misc-b3).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const { buildClientIndexHandler } = require('../middleware/clientIndex');

test('the admin page is served from a build under a dot-folder, with a deep link', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-clientindex-'));
  const build = path.join(base, '.hidden', 'client', 'build');
  fs.mkdirSync(build, { recursive: true });
  fs.writeFileSync(path.join(build, 'index.html'), '<html>app</html>');
  const app = express();
  app.get(/^\/(?!api).*/, buildClientIndexHandler(path.join(build, 'index.html')));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/reservations/12`);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), '<html>app</html>');
  } finally {
    await new Promise((resolve) => { server.close(resolve); });
    fs.rmSync(base, { recursive: true, force: true });
  }
});
