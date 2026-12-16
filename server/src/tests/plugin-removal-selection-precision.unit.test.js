// specs/plugins/plugin-removal-resilience.md rule 33 — the selection ignores what cannot execute (comments, spec paths, a literal schema call) and keeps everything that can.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
// The comment strip and the test extraction parse with @babel/parser from client/node_modules; a server-only install
// (the weekly `server` job) has none, and those paths then fall back by design (raw source, no extraction).
const NO_PARSER = (() => { try { require.resolve('@babel/parser', { paths: [path.join(__dirname, '..', '..', '..', 'client')] }); return false; } catch { return 'needs @babel/parser from client/node_modules (not installed by a server-only job)'; } })();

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
test('rule 33: a plugin named only in a comment or in a spec path is not reached; in code, in a string with `//` or after a regex it is', { skip: NO_PARSER }, async () => {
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
test('rule 33 (b): a surviving plugin whose production code names the removed one only in a comment keeps its tests out', { skip: NO_PARSER }, async () => {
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
test('rule 33 (c): applyPluginSchema with a literal id is not generic (the literal is read by (a)); a variable, concatenated or interpolated id, or a literal naming the removed plugin, selects', async () => {
  const out = await selected({
    'server/src/tests/schema-literal.unit.test.js': "applyPluginSchema(db, 'fx-c');",
    'server/src/tests/schema-import-only.unit.test.js': "const { applyPluginSchema } = require('../plugins/sdk/testing');",
    'server/src/tests/schema-variable.unit.test.js': 'applyPluginSchema(db, id);',
    'server/src/tests/schema-one-arg.unit.test.js': 'applyPluginSchema(db);',
    'server/src/tests/schema-removed.unit.test.js': "applyPluginSchema(db, 'fx-a');",
    'server/src/tests/schema-concat.unit.test.js': "applyPluginSchema(db, 'p-' + id);",
    'server/src/tests/schema-template.unit.test.js': 'applyPluginSchema(db, `p-${id}`);',
    'server/src/tests/schema-plain-template.unit.test.js': 'applyPluginSchema(db, `fx-c`);',
  });
  assert.deepEqual(out, ['src/tests/schema-concat.unit.test.js', 'src/tests/schema-one-arg.unit.test.js', 'src/tests/schema-removed.unit.test.js', 'src/tests/schema-template.unit.test.js', 'src/tests/schema-variable.unit.test.js']);
});

// specs/plugins/plugin-removal-resilience.md rule 33
test('rule 33: stripComments keeps string and template literals and drops only comments', { skip: NO_PARSER }, async () => {
  const { stripComments } = await selection();
  assert.equal(stripComments("a('x//y'); // c\nb(`t /* k */ ${1}`); /* z */ c"), "a('x//y');  \nb(`t /* k */ ${1}`);   c");
});

// specs/plugins/plugin-removal-resilience.md rule 33
test('rule 33: a quote, a backtick or a star inside a regular expression, or a nested template, never hides the code after it', { skip: NO_PARSER }, async () => {
  const { stripComments } = await selection();
  const traps = {
    quote: "s.replace(/'/g, 'x'); fetch('http://h/api/laundry'); // c",
    backtick: "const r = /`/;\nuse('fx-a'); // c",
    nested: "const u = `${`http://h/api/laundry`}`;\nuse('fx-a'); // c",
    star: "const u = base.replace(/\\/*$/, '');\nuse('fx-a'); // c",
  };
  Object.entries(traps).forEach(([name, code]) => {
    const out = stripComments(code);
    assert.match(out, /fx-a|\/api\/laundry/, name);
    assert.doesNotMatch(out, /\/\/ c/, `${name}: the comment itself is dropped`);
  });
  const out = await selected({
    'server/src/tests/quote.unit.test.js': traps.quote.replace('/api/laundry', '/api/fx-a'),
    'server/src/tests/backtick.unit.test.js': traps.backtick,
    'server/src/tests/nested.unit.test.js': traps.nested.replace('/api/laundry', '/api/fx-a'),
    'server/src/tests/star.unit.test.js': traps.star,
  });
  assert.deepEqual(out, ['src/tests/backtick.unit.test.js', 'src/tests/nested.unit.test.js', 'src/tests/quote.unit.test.js', 'src/tests/star.unit.test.js']);
});

// specs/plugins/plugin-removal-resilience.md rule 33
test('rule 33: a source that does not parse is read raw (over-selects, never under-selects)', async () => {
  const { stripComments } = await selection();
  const broken = "const a = ; // fx-a\n}}}";
  assert.equal(stripComments(broken), broken);
});

test('rule 33 (c): a test that boots the whole app, in process or through the input-shape child, is a generic read', async () => {
  const files = await selected({
    'server/src/tests/boots-app.unit.test.js': "const app = require('../index');",
    'server/src/tests/shape-app.unit.test.js': "const { startApp } = require('./shapeFixture');",
    'server/src/tests/shapeFixture.js': "const { fork } = require('child_process'); fork(require('path').join(__dirname, 'inputShapeAppChild.js'));",
    'server/src/tests/spawns-app.unit.test.js': "spawn(process.execPath, ['-r', X, 'src/index.js'], { cwd });",
    'server/src/tests/plain.unit.test.js': "const x = require('./other');",
  });
  assert.ok(files.includes('src/tests/boots-app.unit.test.js'));
  assert.ok(files.includes('src/tests/shape-app.unit.test.js'));
  assert.ok(files.includes('src/tests/spawns-app.unit.test.js'), 'the app started as a separate process on src/index.js');
  assert.ok(!files.includes('src/tests/plain.unit.test.js'));
});

test('rule 33 (c): a test that loads a script module reading the plugin set is selected through it', async () => {
  const files = await selected({
    'scripts/gate/recompute.js': "const shipped = new Set(listPlugins());",
    'server/src/tests/gate.unit.test.js': "const { recompute } = require('../../../scripts/gate/recompute');",
    'server/src/tests/plain-script.unit.test.js': "require('../../../scripts/gate/other');",
    'scripts/gate/other.js': "module.exports = 1;",
  });
  assert.ok(files.includes('src/tests/gate.unit.test.js'));
  assert.ok(!files.includes('src/tests/plain-script.unit.test.js'));
});

test('rule 33: a tree whose own path holds `src` still has its script modules followed', async () => {
  const { selectTests } = await selection();
  const outer = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-src-'));
  const root = path.join(outer, 'src', 'repo');
  try {
    const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); };
    write('server/src/plugins/fx-a/manifest.json', JSON.stringify({ id: 'fx-a' }));
    write('scripts/gate/recompute.js', 'const shipped = new Set(listPlugins());');
    write('server/src/tests/gate.unit.test.js', "require('../../../scripts/gate/recompute');");
    assert.ok(selectTests(root, ['fx-a'], {}).map((e) => e.file).includes('src/tests/gate.unit.test.js'));
  } finally {
    fs.rmSync(outer, { recursive: true, force: true });
  }
});
