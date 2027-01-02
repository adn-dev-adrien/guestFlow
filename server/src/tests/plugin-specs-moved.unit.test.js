// specs/plugins/plugin-specs-in-their-repositories.md — the tools of GuestFlow once a spec lives in a plugin's repository.
// The real scripts are copied into a throwaway repository and run there. Fixture paths are built by `spec()` so that the
// coverage script does not read them as citations of this file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..', '..', '..');
const load = (name) => import(pathToFileURL(path.join(ROOT, 'scripts', name)).href);
const spec = (name) => ['specs', `${name}.md`].join('/');

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const write = (root, file, content) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), content);
};
const commit = (root) => { git(root, 'add', '-A'); git(root, 'commit', '-qm', 'c'); };

const doc = (rules, header = '') => `# T\n\n| **Status** | Implemented |\n${header}\n## 3. Functional rules\n\n${rules.map((n) => `${n}. R.`).join('\n')}\n`;
const splitRow = '| **Split with** | `guestflow-plugin-fx-sas`: rules 3, 7-9 |\n';
const movedLine = '- `moved-away` — gone. Code: `scripts/lib/movedSpecs.mjs`. Repo: `guestflow-plugin-fx-sas`.\n';
const splitLine = '- `halved` — split. Repo: `guestflow-plugin-fx-sas`.\n';

/** A GuestFlow tree holding one split spec and the index line of a moved one, committed, then `change` committed on top. */
function tree(t, change, scripts = ['check-spec-coverage.mjs', 'spec-rule-citations.mjs', 'rewrite-spec-paths.mjs', 'lib/movedSpecs.mjs', 'lib/pluginLockFiles.mjs']) {
  // realpath: the copied scripts compare their own resolved URL with argv before running.
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-moved-specs-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const file of scripts) write(root, `scripts/${file}`, fs.readFileSync(path.join(ROOT, 'scripts', file), 'utf8'));
  write(root, spec('a/halved'), doc(['1'], splitRow));
  write(root, spec('a/INDEX'), `${movedLine}${splitLine}`);
  git(root, 'init', '-q');
  commit(root);
  git(root, 'branch', 'base');
  change(root);
  commit(root);
  return root;
}
const run = (root, script, ...args) => spawnSync(process.execPath, [path.join(root, 'scripts', script), ...args], { cwd: root, encoding: 'utf8' });
const gate = (root) => run(root, 'check-spec-coverage.mjs', '--changed', '--base', 'base');

test('rule 7: one parser reads the index line of a moved spec, connector included', async () => {
  const { movedSpecsIn } = await load('lib/movedSpecs.mjs');
  const text = `${movedLine}- \`booking\` — form. Repo: \`guestflow-wordpress\`.\n- \`stays\` — here. Code: \`x.js\`.\n`;
  assert.deepEqual(movedSpecsIn('a', text), [
    { name: 'moved-away', path: spec('a/moved-away'), repo: 'guestflow-plugin-fx-sas' },
    { name: 'booking', path: spec('a/booking'), repo: 'guestflow-wordpress' },
  ]);
});

test('rules 4, 8: the same path and the bare name of a moved spec are accepted; an unknown name is refused', (t) => {
  const cite = (name) => (root) => {
    write(root, 'server/src/tests/x.unit.test.js', `// ${spec(`a/${name}`)} rule 4\n// ${spec('a/halved')} rule 1\n// ${name} rule 12\n`);
  };
  const ok = gate(tree(t, cite('moved-away')));
  assert.equal(ok.status, 0, ok.stderr);
  const unknown = gate(tree(t, cite('nowhere')));
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /nowhere\.md règle 4 \(spec inconnue\)/);
});

test('rule 8: a path of a moved spec is not stale, and the path rewrite leaves it alone and does not report it', (t) => {
  const text = `// see ${spec('a/moved-away')}\n`;
  const root = tree(t, (r) => write(r, 'code.js', text));
  assert.equal(gate(root).status, 0);
  write(root, 'note.md', `[m](${spec('a/moved-away')}) and ${spec('old/moved-away')}\n`);
  const done = run(root, 'rewrite-spec-paths.mjs', 'code.js', 'note.md');
  assert.doesNotMatch(done.stdout, /point to no spec/);
  assert.equal(fs.readFileSync(path.join(root, 'code.js'), 'utf8'), text);
  assert.equal(fs.readFileSync(path.join(root, 'note.md'), 'utf8'), `[m](${spec('a/moved-away')}) and ${spec('a/moved-away')}\n`);
});

test('rules 5, 9: a split is accepted and its other half cited; a name taken without the split row is refused', (t) => {
  const ok = gate(tree(t, (root) => write(root, 'server/src/tests/x.unit.test.js', `// ${spec('a/halved')} rules 1, 3, 8\n`)));
  assert.equal(ok.status, 0, ok.stderr);
  const beyond = gate(tree(t, (root) => write(root, 'server/src/tests/x.unit.test.js', `// ${spec('a/halved')} rule 12\n`)));
  assert.match(beyond.stderr, /halved\.md règle 12 \(règle inexistante\)/);
  const wide = gate(tree(t, (root) => {
    write(root, spec('a/halved'), doc(['1'], splitRow.replace('7-9', '7-90')));
    write(root, 'server/src/tests/x.unit.test.js', `// ${spec('a/halved')} rule ${60}\n`);
  }));
  assert.equal(wide.status, 0, wide.stderr);
  const both = gate(tree(t, (root) => write(root, spec('a/halved'), doc(['1', '8'], splitRow))));
  assert.match(both.stderr, /règle\(s\) 8 écrite\(s\) ici/);
  const taken = gate(tree(t, (root) => write(root, spec('a/moved-away'), doc([]))));
  assert.equal(taken.status, 1);
  assert.match(taken.stderr, /« moved-away » au dépôt guestflow-plugin-fx-sas/);
});

test('rule 10: a relative link to a moved spec is refused, GitHub would not find it', (t) => {
  const linked = gate(tree(t, (root) => write(root, spec('a/halved'), `${doc(['1'], splitRow)}\nSee [it](moved-away.md).\n`)));
  assert.equal(linked.status, 1);
  assert.match(linked.stderr, /moved-away\.md » ne désigne aucun fichier/);
});

test('rule 7: a laid plugin may cite a spec or a rule GuestFlow does not hold: a warning, not a refusal', (t) => {
  const entry = (version) => JSON.stringify({ plugins: { 'fx-sas': { repo: 'adn-dev-adrien/guestflow-plugin-fx-sas', version, commit: 'a'.repeat(40) } } });
  const root = tree(t, (r) => {
    write(r, 'scripts/plugins.lock.json', entry('1.0.0'));
    commit(r);
    git(r, 'branch', '-f', 'base');
    write(r, 'scripts/plugins.lock.json', entry('1.1.0'));
    write(r, '.gitignore', 'server/src/plugins/fx-sas/\n');
    write(r, 'server/src/plugins/fx-sas/.plugin-lock.json', JSON.stringify({ files: { 'server/src/plugins/fx-sas/tests/x.unit.test.js': '' } }));
    write(r, 'server/src/plugins/fx-sas/tests/x.unit.test.js', `// ${spec('a/only-in-the-plugin')} rule 1\n// ${spec('a/halved')} rule ${37}\n`);
  });
  const done = gate(root);
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stderr, /⚠ .*only-in-the-plugin/);
  assert.match(done.stderr, new RegExp(`⚠ .*règle ${37}`));
});

test('rule 7: the architecture check asks no file for a moved spec and still judges its Code: paths', async () => {
  const { parseIndexCitations, buildTree } = await load('architecture/specs.mjs');
  const { checkSpecs } = await load('architecture/check.mjs');
  const files = buildTree(['scripts/lib/movedSpecs.mjs']);
  const judged = (line) => checkSpecs([], files, parseIndexCitations('a', line)).errors;
  assert.deepEqual(judged(movedLine), []);
  assert.match(judged(movedLine.replace('movedSpecs.mjs', 'dead.mjs')).join(), /dead\.mjs/);
  assert.match(judged(movedLine.replace(/ Repo:.*/, '')).join(), /matches no spec/);
  const moved = Object.keys(parseIndexCitations('a', movedLine))[0];
  const citing = (id) => checkSpecs([{ id: 'a/stays', path: 'a/stays', status: 'Implemented', cited: [{ token: `specs/${id}.md` }] }], files, parseIndexCitations('a', movedLine)).errors;
  assert.deepEqual(citing(moved), [], 'rule 8: §4 may cite a moved spec');
  assert.deepEqual(judged(movedLine.replace(/Code:.*?(?= Repo:)/, '')), [], 'a moved line may name no code');
  assert.match(citing('a/nowhere').join(), /matches no file/);
});

test('rule 13: a clone laid in GuestFlow brings no specs/, so neither the package nor the archive can hold one', async (t) => {
  const { fetchPlugins } = await load('fetch-plugins.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-moved-specs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clone = path.join(dir, 'alpha');
  write(clone, 'manifest.json', JSON.stringify({ id: 'alpha', version: '1.0.0' }));
  write(clone, 'server/index.js', '');
  write(clone, 'client/index.js', '');
  write(clone, spec('a/only-in-the-clone'), doc(['1']));
  const root = path.join(dir, 'core');
  write(root, 'scripts/plugins.lock.json', JSON.stringify({ plugins: { alpha: { repo: 'adn-dev-adrien/guestflow-plugin-alpha', version: '1.0.0', commit: 'b'.repeat(40) } } }));
  git(root, 'init', '-q');
  fetchPlugins({ root, locals: { alpha: clone } });
  const laid = fs.readdirSync(root, { recursive: true }).map(String);
  assert.ok(laid.includes(path.join('server', 'src', 'plugins', 'alpha', 'index.js')));
  assert.deepEqual(laid.filter((file) => /specs|only-in-the-clone/.test(file)), []);
});
