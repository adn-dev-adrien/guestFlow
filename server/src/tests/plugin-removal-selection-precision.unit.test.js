// specs/plugins/plugin-removal-resilience.md rule 33 — the selection ignores what cannot execute (comments, spec paths, a literal schema call) and keeps everything that can.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const selection = () => import(path.join(ROOT, 'scripts', 'plugin-removal-selection.mjs'));

function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-precision-'));
  const write = (_root, file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  write(root, 'server/src/plugins/fx-a/manifest.json', JSON.stringify({ id: 'fx-a' }));
  write(root, 'server/src/plugins/fx-c/manifest.json', JSON.stringify({ id: 'fx-c' }));
  fs.mkdirSync(path.join(root, 'server/src/tests'), { recursive: true });
  Object.entries(files).forEach(([file, text]) => write(root, file, text));
  return root;
}
const selected = async (files) => {
  const { selectTests } = await selection();
  const root = tree(files);
  try {
    return selectTests(root, ['fx-a'], {}).map((e) => e.file).sort();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
};

// specs/plugins/plugin-removal-resilience.md rule 33
test('rule 33: a plugin named only in a comment or in a spec path is not reached; in code, in a string with `//` or after a regex it is', async () => {
  const out = await selected({
    'server/src/tests/line-comment.unit.test.js': "// fx-a is mentioned here\nassert.ok(1);",
    'server/src/tests/block-comment.unit.test.js': "/**\n * fx-a again\n */\nassert.ok(1); /* fx-a */",
    'server/src/tests/spec-path.unit.test.js': `test('${['specs', 'plugins', 'fx-a', 'notes.md'].join('/')} rule 3: x', () => {});`,
    'server/src/tests/real-code.unit.test.js': "// note\nget('/api/plugins/fx-a/install');",
    'server/src/tests/url-in-string.unit.test.js': "const u = 'http://host/fx-a'; // trailing",
    'server/src/tests/after-regex.unit.test.js': "const re = /a:\\/\\//; use('fx-a');",
  });
  assert.deepEqual(out, ['src/tests/after-regex.unit.test.js', 'src/tests/real-code.unit.test.js', 'src/tests/url-in-string.unit.test.js']);
});

// specs/plugins/plugin-removal-resilience.md rule 33 (b)
test('rule 33 (b): a surviving plugin whose production code names the removed one only in a comment keeps its tests out', async () => {
  const out = await selected({
    'server/src/plugins/fx-c/index.js': "/** works with fx-a when present */\nmodule.exports = {};",
    'server/src/plugins/fx-c/tests/own.unit.test.js': 'assert.ok(1);',
  });
  assert.deepEqual(out, []);
  const live = await selected({
    'server/src/plugins/fx-c/index.js': "module.exports = (registry) => registry.isLive('fx-a');",
    'server/src/plugins/fx-c/tests/own.unit.test.js': 'assert.ok(1);',
  });
  assert.deepEqual(live, ['src/plugins/fx-c/tests/own.unit.test.js']);
});

// specs/plugins/plugin-removal-resilience.md rule 33 (c)
test('rule 33 (c): applyPluginSchema with a literal id is not generic (the literal is read by (a)); a variable id, or a literal naming the removed plugin, selects', async () => {
  const out = await selected({
    'server/src/tests/schema-literal.unit.test.js': "applyPluginSchema(db, 'fx-c');",
    'server/src/tests/schema-import-only.unit.test.js': "const { applyPluginSchema } = require('../plugins/sdk/testing');",
    'server/src/tests/schema-variable.unit.test.js': 'applyPluginSchema(db, id);',
    'server/src/tests/schema-one-arg.unit.test.js': 'applyPluginSchema(db);',
    'server/src/tests/schema-removed.unit.test.js': "applyPluginSchema(db, 'fx-a');",
  });
  assert.deepEqual(out, ['src/tests/schema-one-arg.unit.test.js', 'src/tests/schema-removed.unit.test.js', 'src/tests/schema-variable.unit.test.js']);
});

// specs/plugins/plugin-removal-resilience.md rule 33
test('rule 33: stripComments keeps string and template literals and drops only comments', async () => {
  const { stripComments } = await selection();
  assert.equal(stripComments("a('x//y'); // c\nb(`t /* k */ ${1}`); /* z */ c"), "a('x//y'); \nb(`t /* k */ ${1}`);   c");
});
