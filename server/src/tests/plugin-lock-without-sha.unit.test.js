// specs/plugins/plugin-repositories.md rule 11 — a locked plugin not yet published on its own names no SHA-256: the release
// builds it, and an index that lists that version all the same stops it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { lockFixture, load, ID } = require('./pluginLockFixture');

test('rule 11: without a SHA-256 the release builds the plugin, unless the index lists that version', async () => {
  const { publishedEntry } = await load('lib/pluginRegistry.mjs');
  const locked = { version: '1.0.0' };
  assert.equal(publishedEntry({}, ID, '1.0.0', [], locked), undefined);
  assert.equal(publishedEntry(null, ID, '1.0.0', [], locked), undefined);
  assert.throws(() => publishedEntry({ [ID]: [{ version: '1.0.0', sha256: 'abc' }] }, ID, '1.0.0', [], locked), /names no sha256: add abc/);
});

test('rule 9: the lock accepts an entry without SHA-256, and still refuses a malformed one', async (t) => {
  const { readLock } = await load('lib/pluginLockFiles.mjs');
  const f = lockFixture(t);
  await f.lay({ sha256: undefined });
  assert.equal(readLock(f.root)[ID].sha256, undefined);
  await f.lay({ sha256: 'xyz' }).catch(() => {});
  assert.throws(() => readLock(f.root), /sha256 must be 64 hex/);
});
