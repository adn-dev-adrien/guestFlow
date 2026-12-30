// specs/site/wordpress-connector-repository.md rules 3, 4 — `latestPlugin` is the newer of the index's connector and the last
// GuestFlow release's.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createUpdateStateModel } = require('../domains/settings/models/updateStateModel');

function model(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-connector-state-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return createUpdateStateModel({ stateFile: path.join(dir, 'state.json') });
}
const release = (version) => ({ release: { version: '9.0.0', publishedAt: null, plugin: { version, url: `r-${version}` } }, releases: [] });
const listed = (version) => ({ version, url: `i-${version}`, sha256: 'x', publishedAt: 'p', notes: [] });

test('rule 3: the newer of the two sources answers, the index at the same version', (t) => {
  const state = model(t);
  state.recordCheck(release('1.45.0'));
  assert.equal(state.readState().latestPlugin.url, 'r-1.45.0');
  state.recordIndexConnector(listed('1.44.0'));
  assert.equal(state.readState().latestPlugin.url, 'r-1.45.0');
  state.recordIndexConnector(listed('1.45.0'));
  assert.equal(state.readState().latestPlugin.url, 'i-1.45.0');
  state.recordIndexConnector(listed('1.100.0'));
  assert.deepEqual(state.readState().latestPlugin, { version: '1.100.0', url: 'i-1.100.0', publishedAt: 'p', notes: [] });
});

test('rule 3: a later release check keeps the index\'s, and the choice is never written as the release\'s', (t) => {
  const state = model(t);
  state.recordIndexConnector(listed('1.46.0'));
  state.recordCheck(release('1.45.0'));
  state.dismissVersion('9.0.0');
  assert.equal(state.readState().latestPlugin.url, 'i-1.46.0');
  state.recordIndexConnector(null);
  assert.equal(state.readState().latestPlugin.url, 'r-1.45.0');
});

test('rule 4: a site older than the bridge is told of the release\'s connector, whatever the index lists', (t) => {
  const state = model(t);
  state.recordCheck(release('1.45.0'));
  state.recordIndexConnector(listed('1.46.0'));
  state.recordConnectorVersion('1.44.0');
  assert.equal(state.readState().latestPlugin.url, 'r-1.45.0');
  state.recordConnectorVersion('1.45.0');
  assert.equal(state.readState().latestPlugin.url, 'i-1.46.0');
});
