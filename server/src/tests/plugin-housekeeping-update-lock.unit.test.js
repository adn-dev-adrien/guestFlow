const test = require('node:test');
const assert = require('node:assert/strict');

const h = require('./pluginPackagesFixture');
const host = require('../plugins/host');
const { buildModel } = require('../domains/settings/models/pluginsModel');

// specs/plugins/plugins-phase-4-registry.md rule 65: the housekeeping never prunes a package while an update holds the lock.
function run(updating) {
  const m = h.manifest('xa', '1.0.0');
  const model = buildModel(h.freshDb());
  model.install('xa', { id: 'xa', version: '1.0.0', source: 'registry', manifest: m });
  const pruned = [];
  const s = host.state();
  const saved = { mode: s.mode, store: s.store, updating: s.updating };
  Object.assign(s, { mode: 'packages', updating, store: { prune: (id, keep) => pruned.push([id, keep]), readCurrent: () => '1.0.0', setCurrent() {} } });
  try {
    host.housekeeping({ model, ids: ['xa'], copyOf: () => null });
  } finally {
    Object.assign(s, saved);
  }
  return pruned;
}

test('housekeeping prunes the packages when no update runs', () => {
  assert.deepEqual(run(false), [['xa', ['1.0.0']]]);
});

test('housekeeping leaves the packages alone while an update holds the lock', () => {
  assert.deepEqual(run(true), []);
});
