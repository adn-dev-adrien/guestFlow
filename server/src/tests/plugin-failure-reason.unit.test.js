// specs/plugins/plugins-phase-1-sdk.md rule 4 (amended 2026-12-26, settings-12) — a plugin in « Erreur » carries the reason it gave,
// for the operator; an healthy one carries none.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../plugins/sdk/testing');

if (!requirePlugins(['website-booking', 'google-vacation-rentals'])) return;
const h = require('./pluginPackagesFixture');

const R = { id: 'website-booking' };
const D = {
  id: 'google-vacation-rentals',
  requires: [{ id: 'website-booking', range: '^1.0.0' }],
  serverCode: "module.exports = { id: 'google-vacation-rentals', register(ctx) { ctx.migrations([{ name: 'gvr-1', up: () => { throw new Error('disk full'); } }]); } };",
};

test('rule 4: a failed plugin card carries the plugin\'s own message, a healthy one none', async () => {
  const s = h.realSetup([R, D]);
  const pkg = s.state.store.bundled()['google-vacation-rentals'];
  s.model.install('google-vacation-rentals', { version: '1.0.0', source: 'bundled', manifest: pkg.manifest, sha256: pkg.sha256 });
  s.state.incompatible['google-vacation-rentals'] = { code: 'REQUIREMENT_MISSING', message: 'Nécessite website-booking.' };
  await h.call(s.ctrl.install, { params: { id: 'website-booking' } });
  const list = await h.call(s.ctrl.list, { params: {}, query: {} });
  const failed = list.body.find((p) => p.id === 'google-vacation-rentals');
  assert.equal(failed.state, 'failed');
  assert.match(failed.failureReason, /disk full/);
  const healthy = list.body.find((p) => p.id === 'website-booking');
  assert.equal(healthy.failureReason, null);
});
