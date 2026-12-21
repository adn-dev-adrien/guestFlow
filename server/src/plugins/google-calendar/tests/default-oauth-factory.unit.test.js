const test = require('node:test');
const assert = require('node:assert/strict');
const { buildController } = require('../controller');

// The other suites inject their own `oauthFactory`: this one runs the default, the way the plugin is wired.
test('listCalendars: the default OAuth client reads the plugin settings', async () => {
  let reads = 0;
  const settings = {
    googleConnected: () => true,
    googleTokens: () => { reads += 1; return { refreshToken: '' }; },
  };
  const res = { status() { return this; }, json() { return this; } };
  await buildController({ settings, sync: {} }).listCalendars({}, res);
  assert.equal(reads, 1);
});
