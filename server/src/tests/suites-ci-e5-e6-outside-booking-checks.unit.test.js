// specs/tech/e2e-playwright-smoke-suite.md rule 26 (loop 2 round 4 suites-ci-e5) and, for the client half, specs/tech/server-test-isolation.md rule 32 (suites-ci-e6) — the checks of the
// outside-booking fiche that must never be swallowed or read before they are drawn. Both files are read, not run: the E2E needs a browser, and the
// client flake only shows under load.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { skipWithout } = require('../plugins/sdk/testing');

const ROOT = path.join(__dirname, '..', '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('e2e-playwright-smoke-suite rule 26: the new-client check types an address of its own per run and its last check is asserted, never swallowed', () => {
  const spec = read('e2e/specs/planning/outside-booking-fiche.spec.js');
  assert.doesNotMatch(spec, /client\.nouveau@example\.test/, 'a fixed address opens « Client existant » on a kept DB');
  assert.match(spec, /client\.nouveau\.\$\{TAG\}@example\.test/);
  assert.match(spec, /\/api\/resource-bookings\?resourceId=\$\{visit\.resourceId\}&date=\$\{day\}/, 'the list needs its resource, or it answers 400');
  assert.doesNotMatch(spec, /\.catch\(\(\) => null\)/, 'a refused answer is never swallowed');
  assert.doesNotMatch(spec, /if \(created\)/, 'the last check always runs');
});

// specs/plugins/plugin-removal-resilience.md rule 35 — the file lives in the hourly-resources client folder, which a tree without that plugin does not hold.
test('server-test-isolation rule 32: the fiche is opened only once its client card is drawn', { skip: skipWithout(['hourly-resources']) }, () => {
  const source = read('client/src/plugins/hourly-resources/__tests__/OutsideBookingPage.client-record.test.jsx');
  const opened = source.slice(source.indexOf('async function opened'), source.indexOf('\n}\n', source.indexOf('async function opened')));
  assert.match(opened, /findByRole\('button', \{ name: 'Changer le client' \}/);
});
