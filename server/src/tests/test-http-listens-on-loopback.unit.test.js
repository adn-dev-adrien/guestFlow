// specs/tech/server-test-isolation.md rule 28 — a test's HTTP server listens on 127.0.0.1, never on every interface (loop 2 round 3 suites-ci-d3).
// On macOS a wildcard listener on port P and another process's 127.0.0.1:P coexist, and `fetch('http://127.0.0.1:P')` reaches the other one (a 404 in a
// concurrent run). Linux CI refuses that double bind, so only local runs flaked. `listenLocal.js` is the helper.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// start-shadow only occupies a port to prove the shadow refuses a busy one: it never fetches from it.
const EXEMPT = new Set(['start-shadow.unit.test.js']);

const files = fs.readdirSync(__dirname).filter((f) => /\.test\.js$/.test(f) && !EXEMPT.has(f));

test('rule 28: no test file binds a server on port 0 without a host', () => {
  const offenders = files.filter((f) => /\.listen\(\s*0\s*,\s*(?:\(|async\b|function\b|resolve\b|done\b)/.test(fs.readFileSync(path.join(__dirname, f), 'utf8')));
  assert.deepEqual(offenders, [], 'listen(0, …) binds every interface: pass \'127.0.0.1\' or use listenLocal');
});
