// specs/plugins/plugins-list-detail.md rule 3 — a manifest names one of the four themes, or none (« Autres »).
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateManifest, PLUGIN_GROUPS } = require('../shared/pluginManifest');

const base = {
  id: 'demo', name: 'Demo', version: '1.0.0', description: '', icon: 'Extension', surfaces: [], requires: [], guestflow: '*', sdk: '*',
};

test('a known theme, or no theme, is accepted', () => {
  PLUGIN_GROUPS.forEach((g) => assert.deepEqual(validateManifest({ ...base, group: g.id }), [], g.id));
  assert.deepEqual(validateManifest(base), []);
});

test('an unknown theme is refused', () => {
  assert.deepEqual(validateManifest({ ...base, group: 'misc' }), ['Thème invalide.']);
});
