const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// specs/tech/tests-on-the-full-schema.md rule 4 — a template key hashes what shapes the template. The installed
// dependencies and the build output of a plugin's apps shape nothing: hashing them cost 11 s per process (tests-ci-4).
const { pluginKey } = require('./testDb');

test('the template key of a plugin ignores its node_modules and dist folders', () => {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'testdb-key-'));
  try {
    const plugin = path.join(src, 'plugins', 'demo');
    fs.mkdirSync(path.join(plugin, 'apps', 'guest', 'node_modules', 'dep'), { recursive: true });
    fs.mkdirSync(path.join(plugin, 'apps', 'guest', 'dist'), { recursive: true });
    fs.writeFileSync(path.join(plugin, 'index.js'), 'a');
    const before = pluginKey(['demo'], src);
    fs.writeFileSync(path.join(plugin, 'apps', 'guest', 'node_modules', 'dep', 'x.js'), 'x');
    fs.writeFileSync(path.join(plugin, 'apps', 'guest', 'dist', 'bundle.js'), 'x');
    assert.equal(pluginKey(['demo'], src), before);
    fs.writeFileSync(path.join(plugin, 'index.js'), 'b');
    assert.notEqual(pluginKey(['demo'], src), before, 'a source file still counts');
  } finally {
    fs.rmSync(src, { recursive: true, force: true });
  }
});
