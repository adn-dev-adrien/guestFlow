// specs/plugins/plugins-phase-4-registry.md rule 35 (reading of 2026-12-09, audit plugins-misc-3) — a name added to a core
// module since the previous tag must be recorded in coreModuleHistory.json above that tag's SDK, else the floor test
// assumes the module's own SDK and lets a plugin call it on a core that lacks it.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'scripts', 'check-plugin-versions.mjs')).href);

const HISTORY = { added: [
  { version: '2.60.0', modules: [], names: { stayWindow: ['old'] } },
  { version: '2.67.0', modules: ['newModule'], names: { arrivalTimeChange: ['stayWidePrices'] } },
] };

test('rule 35: a name added since the tag and not recorded above the tag SDK is reported', async () => {
  const { coreUnrecorded } = await load();
  const before = { arrivalTimeChange: ['apply'], stayWindow: ['old'] };
  const after = { arrivalTimeChange: ['apply', 'stayWidePrices', 'composedStayName'], stayWindow: ['old', 'windowOfSession'] };
  assert.deepEqual(coreUnrecorded(before, after, HISTORY, { sdkBefore: '2.66.0' }).sort(), ['arrivalTimeChange#composedStayName', 'stayWindow#windowOfSession']);
});

test('rule 35: a recorded name, a recorded new module and an unchanged contract pass; a new module unrecorded is reported', async () => {
  const { coreUnrecorded } = await load();
  const before = { arrivalTimeChange: ['apply'] };
  assert.deepEqual(coreUnrecorded(before, { arrivalTimeChange: ['apply', 'stayWidePrices'], newModule: ['x'] }, HISTORY, { sdkBefore: '2.66.0' }), []);
  assert.deepEqual(coreUnrecorded(before, before, HISTORY, { sdkBefore: '2.66.0' }), []);
  assert.deepEqual(coreUnrecorded(before, { ...before, other: ['y'] }, HISTORY, { sdkBefore: '2.66.0' }), ['other']);
});

test('rule 35: a record at or below the tag SDK does not cover a name added after it', async () => {
  const { coreUnrecorded } = await load();
  assert.deepEqual(coreUnrecorded({ stayWindow: [] }, { stayWindow: ['old'] }, HISTORY, { sdkBefore: '2.66.0' }), ['stayWindow#old']);
});

test('the shipped history records every name the contract gained since v4.23.0 (SDK 2.66)', async () => {
  const { coreUnrecorded } = await load();
  const { execFileSync } = require('child_process');
  let before;
  try { before = JSON.parse(execFileSync('git', ['show', 'v4.23.0:server/src/plugins/sdk/coreModules.json'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); } catch { return; }
  assert.deepEqual(coreUnrecorded(before, require('../plugins/sdk/coreModules.json'), require('../plugins/sdk/coreModuleHistory.json'), { sdkBefore: '2.66.0' }), []);
});
