// specs/plugins/plugins-phase-1-sdk.md rule 63 — the linen plugin's client calls `api.setLaundryDropOff`, which only a core
// of SDK 2.54.0 or later has: its manifest refuses an older SDK, and the core ships the method.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { readSourceManifest } = require('../shared/pluginManifest');
const { SDK_VERSION } = require('../plugins/sdk/version');
const { satisfies } = require('../shared/semverRange');
const { skipWithout } = require('../plugins/sdk/testing');

const CLIENT = path.join(__dirname, '..', '..', '..', 'client', 'src');
const LINEN_CLIENT = path.join(CLIENT, 'plugins', 'linen');

test('rule 63: the linen manifest refuses an SDK before 2.54.0 and admits the one this core ships', { skip: skipWithout(['linen']) || !fs.existsSync(CLIENT) }, () => {
  const { sdk } = readSourceManifest('linen');
  assert.equal(satisfies('2.53.0', sdk), false, `linen ${sdk} still loads on SDK 2.53.0`);
  assert.ok(satisfies(SDK_VERSION, sdk));
  assert.ok(satisfies(SDK_VERSION, '>=2.54.0'));
});

test('rule 63: the client api defines setLaundryDropOff and the linen card is the one calling it', { skip: skipWithout(['linen']) || !fs.existsSync(CLIENT) }, () => {
  assert.match(fs.readFileSync(path.join(CLIENT, 'services', 'pluginsApi.js'), 'utf8'), /setLaundryDropOff:\s*\(date, counts\)/);
  assert.match(fs.readFileSync(path.join(LINEN_CLIENT, 'PlanningLaundryCard.jsx'), 'utf8'), /api\.setLaundryDropOff\(/);
});
