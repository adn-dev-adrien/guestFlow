// specs/tech/server-test-isolation.md rules 28 and 31 — a test's HTTP server listens on 127.0.0.1, never on every interface (loop 2 round 3 suites-ci-d3).
// On macOS a wildcard listener on port P and another process's 127.0.0.1:P coexist, and `fetch('http://127.0.0.1:P')` reaches the other one (a 404 in a
// concurrent run). Linux CI refuses that double bind, so only local runs flaked. `listenLocal.js` is the helper.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// start-shadow only occupies a port to prove the shadow refuses a busy one: it never fetches from it. This file spells the forbidden calls as probes.
const EXEMPT = new Set(['start-shadow.unit.test.js', path.basename(__filename)]);

// 2026-12-10 (loop 2 round 4 suites-ci-e7): every folder that holds test code — the core tests, each plugin's, the control-plane's — and every spelling
// of a listener on a free port: `listen(0, cb)`, `listen(0, onReady)`, `listen(0)` then `once('listening')`, `listen({ port: 0 })`.
const SERVER = path.join(__dirname, '..');
const PLUGIN_DIRS = path.join(SERVER, 'plugins');
const dirsWithTests = () => [
  __dirname,
  ...fs.readdirSync(PLUGIN_DIRS).map((folder) => path.join(PLUGIN_DIRS, folder, 'tests')),
  path.join(SERVER, '..', '..', 'control-plane', 'server', 'src', 'tests'),
  path.join(SERVER, '..', '..', 'control-plane', 'server', 'src', 'plugins'),
].filter((dir) => fs.existsSync(dir));
const jsFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'node_modules' ? [] : jsFiles(path.join(dir, e.name))) : /\.[cm]?js$/.test(e.name) && !EXEMPT.has(e.name) ? [path.join(dir, e.name)] : []));

/** → the `.listen(` calls of `source` that bind a free port (`0`) on every interface: no host in the arguments. */
function wildcardListens(source) {
  const found = [];
  for (const m of source.matchAll(/\.listen\(/g)) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < source.length && depth > 0; i += 1) {
      if (source[i] === '(' || source[i] === '{' || source[i] === '[') depth += 1;
      else if (source[i] === ')' || source[i] === '}' || source[i] === ']') depth -= 1;
    }
    const args = source.slice(m.index + m[0].length, i - 1);
    const onFreePort = /^\s*0\s*(?:,|$)/.test(args) || /^\s*\{[^}]*\bport\s*:\s*0\b/.test(args);
    const hasHost = /^\s*0\s*,\s*['"`](?:127\.0\.0\.1|localhost)['"`]/.test(args) || /\bhost\s*:\s*['"`](?:127\.0\.0\.1|localhost)['"`]/.test(args);
    if (onFreePort && !hasHost) found.push(args.trim().slice(0, 40));
  }
  return found;
}

test('rule 31: no test file of the core, of a plugin or of the control-plane binds a server on port 0 without a host', () => {
  const files = dirsWithTests().flatMap(jsFiles);
  assert.ok(files.length > 400, `${files.length} files read`);
  const offenders = files.filter((f) => wildcardListens(fs.readFileSync(f, 'utf8')).length).map((f) => path.relative(path.join(SERVER, '..', '..'), f));
  assert.deepEqual(offenders, [], 'listen(0, …) binds every interface: pass \'127.0.0.1\' or use listenLocal');
});

test('rule 31: the reader sees every spelling of a listener on a free port', () => {
  assert.equal(wildcardListens('app.listen(0, () => resolve());').length, 1);
  assert.equal(wildcardListens('app.listen(0, onReady);').length, 1);
  assert.equal(wildcardListens("const s = app.listen(0);\ns.once('listening', go);").length, 1);
  assert.equal(wildcardListens('server.listen({ port: 0 }, r);').length, 1);
  assert.equal(wildcardListens("server.listen(0, '127.0.0.1', resolve);").length, 0);
  assert.equal(wildcardListens("server.listen({ port: 0, host: '127.0.0.1' }, r);").length, 0);
  assert.equal(wildcardListens('server.listen(port, resolve);').length, 0, 'a chosen port is another rule');
});
