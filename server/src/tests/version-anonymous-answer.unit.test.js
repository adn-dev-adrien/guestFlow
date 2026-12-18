// specs/hosting/hosting-h1-fleet-runtime.md rule 34 — `/api/version` fingerprints nothing for an anonymous caller: the release number only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildVersionHandler } = require('../domains/settings/controllers/versionController');

const call = (handler, headers = {}) => {
  let body;
  handler({ query: {}, headers }, { json: (b) => { body = b; } });
  return body;
};
const deps = {
  getVersion: () => '3.10.1', pluginHealth: () => ({}), env: 'production', commitSha: 'abc123', commitShaShort: 'abc', startedAt: 't', secret: 's3cret',
};

test('rule 34 — an anonymous caller gets the version and nothing else', () => {
  assert.deepEqual(call(buildVersionHandler({ ...deps, isSignedIn: () => false })), { version: '3.10.1' });
  assert.deepEqual(call(buildVersionHandler(deps), { 'x-guestflow-health': 'wrong' }), { version: '3.10.1' });
});

test('rule 34 — a signed-in session or the console\'s secret header gets the commit, the environment and the start time', () => {
  const signedIn = call(buildVersionHandler({ ...deps, isSignedIn: () => true }));
  assert.deepEqual([signedIn.commitSha, signedIn.env, signedIn.startedAt], ['abc123', 'production', 't']);
  const console_ = call(buildVersionHandler(deps), { 'x-guestflow-health': 's3cret' });
  assert.equal(console_.commitSha, 'abc123');
  assert.equal(console_.startedAt, 't');
});

test('rule 34 — a caller on the loopback (the reverse proxy on the same host) is anonymous like any other', () => {
  let body;
  const loopback = { query: {}, headers: {}, ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' } };
  buildVersionHandler({ ...deps, isSignedIn: () => false })(loopback, { json: (b) => { body = b; } });
  assert.deepEqual(body, { version: '3.10.1' });
});
