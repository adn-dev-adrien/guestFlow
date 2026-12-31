// specs/tech/server-test-isolation.md rule 32 (suites-ci-e6) — the outside-booking fiche is never read before it is drawn. The file is read, not
// run: the client flake only shows under load.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { skipWithout } = require('../plugins/sdk/testing');

const ROOT = path.join(__dirname, '..', '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// specs/plugins/plugin-removal-resilience.md rule 35 — the file lives in the hourly-resources client folder, which a tree without that plugin does not hold.
test('server-test-isolation rule 32: the fiche is opened only once its client card is drawn', { skip: skipWithout(['hourly-resources']) }, () => {
  const source = read('client/src/plugins/hourly-resources/__tests__/OutsideBookingPage.client-record.test.jsx');
  const opened = source.slice(source.indexOf('async function opened'), source.indexOf('\n}\n', source.indexOf('async function opened')));
  assert.match(opened, /findByRole\('button', \{ name: 'Changer le client' \}/);
});
