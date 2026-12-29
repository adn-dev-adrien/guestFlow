/**
 * specs/plugins/plugin-updates-signalled.md rule 13 — the connector version the website sends is kept, written only on change.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const updateStateModel = require('../domains/settings/models/updateStateModel');
const { createUpdateStateModel } = require('../domains/settings/models/updateStateModel');
const { resolvePaths } = require('../db/deploymentPaths');
const sdk = require('../plugins/sdk');

test('rule 13: the file is read and written only when the version changes', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-connector-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const model = createUpdateStateModel(resolvePaths({ DB_PATH: path.join(dir, 'data', 'guestflow.db') }));
  model.recordConnectorVersion('1.44.0');
  assert.equal(model.readState().seenConnectorVersion, '1.44.0');
  const reads = t.mock.method(fs, 'readFileSync');
  const writes = t.mock.method(fs, 'writeFileSync');
  model.recordConnectorVersion('1.44.0');
  assert.equal(reads.mock.callCount(), 0);
  assert.equal(writes.mock.callCount(), 0);
  model.recordConnectorVersion('1.45.0');
  assert.equal(writes.mock.callCount(), 1);
  assert.equal(model.readState().seenConnectorVersion, '1.45.0');
});

test('rule 13: the public API’s visitor context records the website’s version — not a malformed header nor the roostview caller', (t) => {
  const record = t.mock.method(updateStateModel, 'recordConnectorVersion', () => {});
  const call = (version, caller) => {
    let passed = false;
    const req = { publicApiCaller: caller, get: (name) => (name === 'x-guestflow-plugin' ? version : '') };
    sdk.middleware.visitorContext(req, {}, () => { passed = true; });
    assert.equal(passed, true);
    return req.visitor.pluginVersion;
  };
  call('', 'website');
  call('1.44', 'website');
  call('1.44.0', 'roostview');
  assert.equal(record.mock.callCount(), 0);
  assert.equal(call('1.44.0', 'website'), '1.44.0');
  assert.deepEqual(record.mock.calls.map((c) => c.arguments), [['1.44.0']]);
});

test('edge case: a state file that cannot be written never fails the public call', (t) => {
  t.mock.method(console, 'warn', () => {});
  t.mock.method(updateStateModel, 'recordConnectorVersion', () => { throw new Error('EACCES'); });
  let passed = false;
  sdk.middleware.visitorContext({ get: (name) => (name === 'x-guestflow-plugin' ? '1.44.0' : '') }, {}, () => { passed = true; });
  assert.equal(passed, true);
});
