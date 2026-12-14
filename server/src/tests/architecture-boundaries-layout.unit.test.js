// specs/tech/architecture-boundaries.md rules 1, 11, 13 and 14 — the folders, the client API split, the rules of work and the
// architecture model match the contract.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', '..', '..');
const at = (...p) => path.join(ROOT, ...p);
const read = (...p) => fs.readFileSync(at(...p), 'utf8');

test('rule 1 — server business code lives in domains/ and shared/; the root layer folders are gone', () => {
  for (const gone of ['routes', 'controllers', 'models', 'utils', 'constants']) {
    assert.equal(fs.existsSync(at('server', 'src', gone)), false, `server/src/${gone}/ still exists`);
  }
  const domains = fs.readdirSync(at('server', 'src', 'domains')).sort();
  assert.deepEqual(domains, ['calendar', 'catalogue', 'clients', 'dashboard', 'devis', 'emails', 'finance', 'payments', 'pricing', 'reservations', 'settings']);
  assert.ok(fs.existsSync(at('server', 'src', 'shared')));
});

test('rule 11 — client/src/api.js is split into services/http.js and one service per domain, and nothing imports it', () => {
  assert.equal(fs.existsSync(at('client', 'src', 'api.js')), false);
  assert.ok(fs.existsSync(at('client', 'src', 'services', 'http.js')));
  for (const domain of ['settings', 'clients', 'catalogue', 'pricing', 'reservations', 'payments', 'finance', 'emails', 'devis', 'calendar', 'dashboard']) {
    assert.ok(fs.existsSync(at('client', 'src', 'services', `${domain}Api.js`)), `${domain}Api.js missing`);
  }
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(jsx?|mjs)$/.test(entry.name) && /^\s*(import\b[^\n]*\bfrom\s*|[^\n]*\brequire\(\s*)['"](\.\.?\/)+api['"]/m.test(fs.readFileSync(full, 'utf8'))) offenders.push(full);
    }
  };
  walk(at('client', 'src'));
  assert.deepEqual(offenders, []);
});

test('rule 13 — CLAUDE.md states the boundaries and the ratchet, with the detail in docs/agent/architecture-boundaries.md', () => {
  const claude = read('CLAUDE.md');
  assert.match(claude, /Never add a baseline entry to make a check pass/);
  assert.match(claude, /SQL only in `models\/`, `db\/`, `migrations\/`/);
  assert.match(claude, /No source file above 1 500 lines/);
  assert.match(claude, /page groups never import each other/);
  assert.ok(fs.existsSync(at('docs', 'agent', 'architecture-boundaries.md')));
});

test('rule 14 — model.mjs: one glob per server domain, the management app labelled React 19 · MUI 9, tasks/ with the scheduled passes', async () => {
  const model = await import(pathToFileURL(at('docs', 'architecture', 'model.mjs')).href);
  const byId = new Map(model.components.map((c) => [c.id, c]));
  for (const domain of ['settings', 'clients', 'catalogue', 'pricing', 'reservations', 'payments', 'finance', 'emails', 'devis', 'calendar']) {
    const c = byId.get(`api/${domain}`) || model.components.find((x) => x.id === domain && x.container === 'api');
    assert.ok(c, `no component for ${domain}`);
    assert.ok((c.paths || []).some((p) => p.includes(`domains/${domain}/`)), `${domain} is not one glob of its folder`);
  }
  assert.equal(model.containers.find((c) => c.id === 'management').tech, 'React 19 · MUI 9');
  const passes = model.components.find((c) => c.id === 'passes');
  assert.equal(passes.container, 'api');
  assert.ok(passes.paths.some((p) => p.includes('tasks/**')));
  assert.equal(model.precedence?.api, undefined);
});
