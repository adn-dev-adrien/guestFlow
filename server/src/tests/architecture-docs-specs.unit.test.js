// specs/tech/architecture-docs-site.md rule 3 (specs are coupled to components by the paths cited in §4 and the INDEX `Code:` lines) and
// rule 4 (a dead §4 path fails for Approved/Implemented specs, only warns otherwise).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const spec = (status, cited) => `# Feature\n\n| Field | Value |\n|---|---|\n| **Status** | ${status} |\n\n## 3. Functional rules\n\n1. First rule.\n2. Second rule\n   continued.\n\n## 4. Architecture\n\n${cited}\n\n## 5. Data model\n\`ignored/after.js\`\n`;

test('rule 3 — a spec is read: title, status, numbered rules, the paths §4 cites (and only §4)', async () => {
  const { parseSpec } = await load('scripts/architecture/specs.mjs');
  const s = parseSpec('specs/clients/clients.md', spec('Implemented', '| `routes` | `server/src/routes/clients.js` | T | x |\n| controllers | `controllers/clientsController.js` | T | y |'));
  assert.equal(s.id, 'clients/clients');
  assert.equal(s.status, 'Implemented');
  assert.deepEqual(s.rules.map((r) => r.id), ['1', '2']);
  assert.match(s.rules[1].text, /Second rule continued/);
  assert.deepEqual(s.cited.map((c) => c.token), ['server/src/routes/clients.js', 'controllers/clientsController.js']);
});

test('rule 3 — INDEX.md `Code:` paths are read per spec id', async () => {
  const { parseIndexCode } = await load('scripts/architecture/specs.mjs');
  const code = parseIndexCode('clients', '# x\n\n- `clients` — summary. Code: `server/src/models/clientsModel.js`, `client/src/pages/ClientsPage.jsx`.\n- `other` — no code here.\n');
  assert.deepEqual(code, { 'clients/clients': ['server/src/models/clientsModel.js', 'client/src/pages/ClientsPage.jsx'] });
});

test('rule 3 — a cited path resolves to a file, a folder, a glob, or a layer-relative path', async () => {
  const { buildTree, resolveCited } = await load('scripts/architecture/specs.mjs');
  const tree = buildTree(['server/src/routes/clients.js', 'server/src/models/a.js', 'server/src/models/b.js', 'client/src/pages/ClientsPage.jsx']);
  assert.deepEqual(resolveCited('server/src/routes/clients.js', tree), ['server/src/routes/clients.js']);
  assert.deepEqual(resolveCited('server/src/models/', tree).sort(), ['server/src/models/a.js', 'server/src/models/b.js']);
  assert.deepEqual(resolveCited('server/src/models/*.js', tree).sort(), ['server/src/models/a.js', 'server/src/models/b.js']);
  assert.deepEqual(resolveCited('routes/clients.js', tree), ['server/src/routes/clients.js']);
  assert.deepEqual(resolveCited('ClientsPage.jsx', tree), ['client/src/pages/ClientsPage.jsx']);
  assert.deepEqual(resolveCited('server/src/routes/gone.js', tree), []);
});

test('rule 4 — a dead root path in an Implemented or Approved spec fails the check with the spec, the path and the fix', async () => {
  const { parseSpec, buildTree } = await load('scripts/architecture/specs.mjs');
  const { checkSpecs } = await load('scripts/architecture/check.mjs');
  const tree = buildTree(['server/src/routes/clients.js']);
  for (const status of ['Implemented', 'Approved']) {
    const r = checkSpecs([parseSpec('fixture/x/dead.md', spec(status, '`server/src/routes/gone.js`'))], tree);
    assert.equal(r.errors.length, 1, status);
    assert.match(r.errors[0], /fixture\/x\/dead\.md/);
    assert.match(r.errors[0], /server\/src\/routes\/gone\.js/);
    assert.match(r.errors[0], /current path/);
  }
  assert.deepEqual(checkSpecs([parseSpec('fixture/x/ok.md', spec('Implemented', '`server/src/routes/clients.js`'))], tree).errors, []);
});

test('rule 4 — Draft and Superseded specs only warn; a file said to be gone, another repository and runtime output are not citations', async () => {
  const { parseSpec, buildTree } = await load('scripts/architecture/specs.mjs');
  const { checkSpecs } = await load('scripts/architecture/check.mjs');
  const tree = buildTree(['server/src/routes/clients.js']);
  for (const status of ['Draft', 'Superseded']) {
    const r = checkSpecs([parseSpec('fixture/x/d.md', spec(status, '`server/src/routes/gone.js`'))], tree);
    assert.deepEqual(r.errors, [], status);
    assert.equal(r.warnings.length, 1, status);
  }
  const quiet = checkSpecs([parseSpec('fixture/x/q.md', spec('Implemented', 'The old `server/src/routes/gone.js` was removed.\n| solio-site | `scripts/audience-report/report.py` | New | x |\n`e2e/.auth/admin.json`'))], tree);
  assert.deepEqual([quiet.errors, quiet.warnings], [[], []]);
});

const fx = async () => {
  const { parseSpec, parseIndexCitations, buildTree } = await load('scripts/architecture/specs.mjs');
  const { checkSpecs } = await load('scripts/architecture/check.mjs');
  return { parseSpec, parseIndexCitations, buildTree, checkSpecs };
};
const TREE = ['README.md', 'package.json', 'server/src/routes/clients.js', 'server/src/utils/pricing.js', 'control-plane/server/src/utils/pricing.js', 'server/src/plugins/acme-demo/index.js', 'server/src/plugins/acme-demo/tests/a.unit.test.js'];

test('rule 4 — an abbreviated path in an Implemented or Approved §4 fails and names the root-anchored path', async () => {
  const { parseSpec, buildTree, checkSpecs } = await fx();
  const tree = buildTree(TREE);
  for (const status of ['Implemented', 'Approved']) {
    const r = checkSpecs([parseSpec('fixture/x/abbr.md', spec(status, '`routes/clients.js`'))], tree);
    assert.equal(r.errors.length, 1, status);
    assert.match(r.errors[0], /fixture\/x\/abbr\.md/);
    assert.match(r.errors[0], /`routes\/clients\.js`/);
    assert.match(r.errors[0], /write it from the root: `server\/src\/routes\/clients\.js`/);
  }
  const dead = checkSpecs([parseSpec('fixture/x/none.md', spec('Implemented', '`routes/gone.js`'))], tree);
  assert.equal(dead.errors.length, 1);
  assert.match(dead.errors[0], /matches no file/);
});

test('rule 4 — an abbreviated name that several layers share fails and lists the candidates', async () => {
  const { parseSpec, buildTree, checkSpecs } = await fx();
  const r = checkSpecs([parseSpec('fixture/x/amb.md', spec('Implemented', '`utils/pricing.js` and `index.js`'))], buildTree(TREE));
  assert.equal(r.errors.length, 2);
  assert.match(r.errors[0], /could be 2 paths \(server\/src\/utils\/pricing\.js, control-plane\/server\/src\/utils\/pricing\.js\)/);
});

test('rule 4 — the same abbreviated path in a Draft or Superseded spec only warns', async () => {
  const { parseSpec, buildTree, checkSpecs } = await fx();
  const tree = buildTree(TREE);
  for (const status of ['Draft', 'Superseded']) {
    const r = checkSpecs([parseSpec('fixture/x/d.md', spec(status, '`routes/clients.js`'))], tree);
    assert.deepEqual(r.errors, [], status);
    assert.equal(r.warnings.length, 1, status);
    assert.match(r.warnings[0], /server\/src\/routes\/clients\.js/);
  }
});

test('rule 4 — a struck-through abbreviated path is a gone citation and passes', async () => {
  const { parseSpec, buildTree, checkSpecs } = await fx();
  const r = checkSpecs([parseSpec('fixture/x/s.md', spec('Implemented', '~~`routes/gone.js`~~ and ~~`server/src/routes/old.js`~~'))], buildTree(TREE));
  assert.deepEqual([r.errors, r.warnings], [[], []]);
});

test('rule 4 — an abbreviated path on an INDEX.md `Code:` line fails for an Implemented spec and warns for a Draft one', async () => {
  const { parseSpec, parseIndexCitations, buildTree, checkSpecs } = await fx();
  const tree = buildTree(TREE);
  const cited = parseIndexCitations('fixture', '# x\n\n- `done` — summary. Code: `routes/clients.js`, `server/src/routes/clients.js`, ~~`routes/gone.js`~~.\n- `wip` — summary. Code: `routes/clients.js`.\n');
  const specs = [parseSpec('specs/fixture/done.md', spec('Implemented', '')), parseSpec('specs/fixture/wip.md', spec('Draft', ''))];
  const r = checkSpecs(specs, tree, cited);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /specs\/fixture\/INDEX\.md \(fixture\/done\)/);
  assert.match(r.errors[0], /Code:/);
  assert.match(r.errors[0], /server\/src\/routes\/clients\.js/);
  assert.equal(r.warnings.length, 1);
});

test('rule 4 exemption — a bare name that is a tracked file at the repository root counts as anchored', async () => {
  const { parseSpec, buildTree, checkSpecs } = await fx();
  const tree = buildTree(TREE);
  assert.deepEqual(checkSpecs([parseSpec('fixture/x/r.md', spec('Implemented', '`README.md` and `package.json`'))], tree).errors, []);
  assert.equal(checkSpecs([parseSpec('fixture/x/r2.md', spec('Implemented', '`release.sh`'))], tree).errors.length, 1, 'an untracked root file name stays a failure');
});

test('rule 4 exemption — a single-segment layer label of TEMPLATE §4 is a label, a longer abbreviation is not', async () => {
  const { parseSpec, buildTree, checkSpecs } = await fx();
  const tree = buildTree(TREE);
  const labels = ['pages', 'components', 'hooks', 'services', 'utils', 'constants', 'styles', 'routes', 'controllers', 'models', 'middleware', 'tasks'].map((l) => `\`${l}/\``).join(' ');
  assert.deepEqual(checkSpecs([parseSpec('fixture/x/l.md', spec('Implemented', labels))], tree).errors, []);
  assert.equal(checkSpecs([parseSpec('fixture/x/l2.md', spec('Implemented', '`plugins/acme-demo/`'))], tree).errors.length, 1);
});

test('rule 4 exemption — another repository (solio-site, Sowel) and the host deploy files are not tracked paths', async () => {
  const { parseSpec, buildTree, checkSpecs } = await fx();
  const tree = buildTree(TREE);
  const text = '`integrations/wordpress/solio-site/mu-plugins/gf-x.php` `sowel-plugin-acme/specs/001/spec.md` `current/` `releases/` `data/` `uploads/gf/` `ecosystem.config.js` `prometheus.yml` `manifest.txt` `seed.json`';
  const r = checkSpecs([parseSpec('fixture/x/e.md', spec('Implemented', text))], tree);
  assert.deepEqual([r.errors, r.warnings], [[], []]);
});

test('rule 4 exemption — an extension, a scoped package and a module.member reference are not paths', async () => {
  const { parseSpec, buildTree, checkSpecs } = await fx();
  const tree = buildTree(TREE);
  const r = checkSpecs([parseSpec('fixture/x/n.md', spec('Implemented', '`.js` `.user.js` `@acme/sdk/index.js` `utils/occupancy.validateAvailability` `models/bookingLinesModel.getStoredItemDates`'))], tree);
  assert.deepEqual([r.errors, r.warnings], [[], []]);
});

test('rule 4 exemption — a bare glob that matches a file passes, but a glob matching nothing fails in an Implemented spec and is quiet in a Draft', async () => {
  const { parseSpec, buildTree, checkSpecs } = await fx();
  const tree = buildTree(TREE);
  assert.deepEqual(checkSpecs([parseSpec('fixture/x/g.md', spec('Implemented', '`*.unit.test.js`'))], tree).errors, []);
  const none = checkSpecs([parseSpec('fixture/x/g2.md', spec('Implemented', '`Nothing*.test.js`'))], tree);
  assert.equal(none.errors.length, 1);
  assert.match(none.errors[0], /matches no file/);
  const draft = checkSpecs([parseSpec('fixture/x/g3.md', spec('Draft', '`Nothing*.test.js`'))], tree);
  assert.deepEqual([draft.errors, draft.warnings], [[], []]);
  assert.equal(checkSpecs([parseSpec('fixture/x/g4.md', spec('Implemented', '`server/src/plugins/*/gone.js`'))], tree).errors.length, 1, 'a root glob matching nothing still fails');
  assert.deepEqual(checkSpecs([parseSpec('fixture/x/g5.md', spec('Implemented', '`server/src/plugins/*/` and `server/src/plugins/*/index.js`'))], tree).errors, [], 'a root glob that matches passes, folders included');
});

test('rule 4 — a changelog.d fragment is never a citation (the release deletes it), but a file merely named build.* or dist.* still is', async () => {
  const { parseSpec, buildTree } = await load('scripts/architecture/specs.mjs');
  const { checkSpecs } = await load('scripts/architecture/check.mjs');
  const tree = buildTree(['server/src/routes/clients.js']);
  const fragment = checkSpecs([parseSpec('fixture/x/f.md', spec('Implemented', '`changelog.d/changed--ci-lite-local-proof.md`'))], tree);
  assert.deepEqual([fragment.errors, fragment.warnings], [[], []]);
  for (const token of ['scripts/architecture/build.mjs', 'scripts/build.sh', 'scripts/dist.mjs']) {
    const r = checkSpecs([parseSpec('fixture/x/b.md', spec('Implemented', `\`${token}\``))], tree);
    assert.equal(r.errors.length, 1, token);
  }
  const output = checkSpecs([parseSpec('fixture/x/o.md', spec('Implemented', '`client/build/index.html` and `server/node_modules/x/y.js`'))], tree);
  assert.deepEqual(output.errors, []);
});

test('rule 4 — a dead root path stays dead even when another layer holds a file with the same tail', async () => {
  const { parseSpec, buildTree, resolveCited } = await load('scripts/architecture/specs.mjs');
  const { checkSpecs } = await load('scripts/architecture/check.mjs');
  const tree = buildTree(['control-plane/server/src/routes/fleet.js']);
  assert.equal(resolveCited('server/src/routes/fleet.js', tree).length, 1, 'abbreviated resolution still uses the suffix');
  const r = checkSpecs([parseSpec('fixture/x/t.md', spec('Implemented', '`server/src/routes/fleet.js`'))], tree);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /server\/src\/routes\/fleet\.js/);
  const ok = checkSpecs([parseSpec('fixture/x/t2.md', spec('Implemented', '`control-plane/server/src/routes/fleet.js` and `control-plane/server/src/routes/`'))], tree);
  assert.deepEqual(ok.errors, []);
  const glob = checkSpecs([parseSpec('fixture/x/t3.md', spec('Implemented', '`control-plane/server/src/**/fleet.js` and `server/src/**/fleet.js`'))], tree);
  assert.equal(glob.errors.length, 1);
});

test('rule 4 — a gone-marker only silences the tokens of its own clause: « migrated », « replaces », « was » are not markers', async () => {
  const { parseSpec, buildTree } = await load('scripts/architecture/specs.mjs');
  const { checkSpecs } = await load('scripts/architecture/check.mjs');
  const tree = buildTree(['server/src/routes/clients.js']);
  const dead = (text) => checkSpecs([parseSpec('fixture/x/g.md', spec('Implemented', text))], tree).errors.length;
  assert.equal(dead('`server/src/old/migrate.js` was migrated to the new layout.'), 1);
  assert.equal(dead('`server/src/old/a.js` replaces the previous one.'), 1);
  assert.equal(dead('The file `server/src/old/b.js` was written first.'), 1);
  assert.equal(dead('`server/src/old/c.js` is the entry point; `server/src/old/d.js` was removed.'), 1, 'the marker of the second clause does not cover the first');
  assert.equal(dead('| `server/src/old/e.js` | T | the new entry | and `server/src/old/f.js` removed |'), 1, 'another table cell');
  assert.equal(dead('`server/src/old/g.js` (removed)'), 0);
  assert.equal(dead('Removed: `server/src/old/h.js`'), 0);
  assert.equal(dead('~~`server/src/old/i.js`~~'), 0);
});
