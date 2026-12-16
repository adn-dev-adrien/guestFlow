// specs/tech/architecture-boundaries.md rules 2, 4, 5, 6, 9, 10 and 12 — the boundary checks of `docs:check` and the ratchet that
// freezes today's violations: what is new fails, what is stale fails, the baseline only shrinks.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { skipWithoutWholeCatalogue } = require('../plugins/sdk/testing');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const model = {
  components: [
    { id: 'pricing', container: 'api' }, { id: 'reservations', container: 'api' }, { id: 'persistence', container: 'api' },
    { id: 'utils-x', container: 'api' }, { id: 'p1', container: 'management' }, { id: 'p2', container: 'management' }, { id: 'kit', container: 'management' },
  ],
  layers: {
    server: [{ ids: ['api/pricing'] }, { ids: ['api/reservations'] }],
    management: [{ ids: ['management/kit'] }, { ids: ['management/p1', 'management/p2'], peers: false }],
  },
  tableOwners: { reservations: 'api/reservations', migrations: 'api/persistence' },
};
const file = (over = {}) => ({ resolved: [], lines: 10, tables: { read: [], write: [] }, sql: 0, ...over });
const build = (fileMap, owners) => ({
  model,
  analysis: { files: fileMap },
  mapping: { owner: new Map(Object.entries(owners)) },
});

test('rule 2 — an upward import between ranked components is a violation, counted per component pair', async () => {
  const { boundaryViolations } = await load('scripts/architecture/check.mjs');
  const v = boundaryViolations(build({
    'server/src/pricing/a.js': file({ resolved: ['server/src/reservations/b.js'] }),
    'server/src/reservations/b.js': file(),
  }, { 'server/src/pricing/a.js': 'api/pricing', 'server/src/reservations/b.js': 'api/reservations' }));
  assert.deepEqual([...v.keys()], ['import:api/pricing->api/reservations']);
  assert.equal(v.get('import:api/pricing->api/reservations').value, 1);
});

test('rule 2 — a downward import and an import inside one component pass', async () => {
  const { boundaryViolations } = await load('scripts/architecture/check.mjs');
  const v = boundaryViolations(build({
    'server/src/reservations/b.js': file({ resolved: ['server/src/pricing/a.js', 'server/src/reservations/c.js'] }),
    'server/src/reservations/c.js': file(),
    'server/src/pricing/a.js': file(),
  }, { 'server/src/reservations/b.js': 'api/reservations', 'server/src/reservations/c.js': 'api/reservations', 'server/src/pricing/a.js': 'api/pricing' }));
  assert.equal(v.size, 0);
});

test('rule 10 — a page group importing another page group fails, and importing the kit passes', async () => {
  const { boundaryViolations } = await load('scripts/architecture/check.mjs');
  const owners = { 'client/src/p1.jsx': 'management/p1', 'client/src/p2.jsx': 'management/p2', 'client/src/k.js': 'management/kit' };
  const v = boundaryViolations(build({
    'client/src/p1.jsx': file({ resolved: ['client/src/p2.jsx', 'client/src/k.js'] }),
    'client/src/p2.jsx': file(),
    'client/src/k.js': file({ resolved: ['client/src/p1.jsx'] }),
  }, owners));
  assert.deepEqual([...v.keys()].sort(), ['import:management/kit->management/p1', 'import:management/p1->management/p2']);
});

test('rule 4 — a two-file import cycle fails on both files; a chain without a cycle passes', async () => {
  const { boundaryViolations } = await load('scripts/architecture/check.mjs');
  const owners = { 'server/src/a.js': 'api/utils-x', 'server/src/b.js': 'api/utils-x', 'server/src/c.js': 'api/utils-x' };
  const cyc = boundaryViolations(build({
    'server/src/a.js': file({ resolved: ['server/src/b.js'] }), 'server/src/b.js': file({ resolved: ['server/src/a.js'] }), 'server/src/c.js': file({ resolved: ['server/src/a.js'] }),
  }, owners));
  assert.deepEqual([...cyc.keys()].sort(), ['cycle:server/src/a.js', 'cycle:server/src/b.js']);
  const chain = boundaryViolations(build({
    'server/src/a.js': file({ resolved: ['server/src/b.js'] }), 'server/src/b.js': file({ resolved: ['server/src/c.js'] }), 'server/src/c.js': file(),
  }, owners));
  assert.equal(chain.size, 0);
});

test('rule 5 — an UPDATE of a table outside its owner fails; the owner, a migration and database.js pass', async () => {
  const { boundaryViolations } = await load('scripts/architecture/check.mjs');
  const w = { tables: { read: [], write: ['reservations'] } };
  const v = boundaryViolations(build({
    'server/src/pricing/foreign.js': file(w),
    'server/src/reservations/models/own.js': file(w),
    'server/src/migrations/001-x.js': file(w),
    'server/src/database.js': file(w),
    'server/src/utils/backfillReservations.js': file(w),
  }, {
    'server/src/pricing/foreign.js': 'api/pricing', 'server/src/reservations/models/own.js': 'api/reservations', 'server/src/migrations/001-x.js': 'api/utils-x',
    'server/src/database.js': 'api/persistence', 'server/src/utils/backfillReservations.js': 'api/persistence',
  }));
  assert.deepEqual([...v.keys()], ['write:server/src/pricing/foreign.js:reservations']);
});

test('rule 6 — SQL in a utils file or a models folder outside a domain fails; in a domain\'s models, db/, migrations/ or a plugin it passes', async () => {
  const { boundaryViolations } = await load('scripts/architecture/check.mjs');
  const sql = file({ sql: 3 });
  const v = boundaryViolations(build({
    'server/src/utils/loose.js': sql,
    'server/src/domains/reservations/models/m.js': sql,
    'server/scripts/models/m.js': sql,
    'server/src/db/bootstrap.js': sql,
    'server/src/migrations/002.js': sql,
    'server/src/plugins/x/store.js': sql,
  }, Object.fromEntries(['server/src/utils/loose.js', 'server/src/domains/reservations/models/m.js', 'server/scripts/models/m.js', 'server/src/db/bootstrap.js', 'server/src/migrations/002.js', 'server/src/plugins/x/store.js'].map((f) => [f, 'api/utils-x']))));
  assert.deepEqual([...v.entries()].map(([k, x]) => [k, x.value]), [['sql:server/src/utils/loose.js', 3], ['sql:server/scripts/models/m.js', 3]]);
});

test('rule 6 — the extractor counts prepare, pragma and exec on a database handle, not a RegExp exec', async () => {
  const { sqlCalls } = await load('scripts/architecture/extract.mjs');
  assert.equal(sqlCalls("db.prepare('x'); this.db.exec('y'); getDb().pragma('z'); tx.exec('w'); /a/.exec(s); re.exec(s); feedback.exec(1);"), 4);
});

test('rule 9 — a 1 501-line file fails, 1 500 passes, client files count, tests-free analysed set only', async () => {
  const { boundaryViolations } = await load('scripts/architecture/check.mjs');
  const v = boundaryViolations(build({
    'server/src/utils/big.js': file({ lines: 1501 }), 'client/src/Big.jsx': file({ lines: 1501 }), 'server/src/utils/ok.js': file({ lines: 1500 }),
  }, {}));
  assert.deepEqual([...v.entries()].map(([k, x]) => [k, x.value]).sort(), [['size:client/src/Big.jsx', 1501], ['size:server/src/utils/big.js', 1501]]);
});

test('rule 12 — a violation absent from the baseline fails; a frozen one passes; growing past the frozen count fails', async () => {
  const { checkBaseline } = await load('scripts/architecture/check.mjs');
  const viol = new Map([['size:server/src/utils/big.js', { value: 1600, hint: 'h' }]]);
  assert.equal(checkBaseline(viol, {}).length, 1);
  assert.match(checkBaseline(viol, {})[0], /never add an entry/);
  assert.deepEqual(checkBaseline(viol, { 'size:server/src/utils/big.js': 1600 }), []);
  assert.deepEqual(checkBaseline(viol, { 'size:server/src/utils/big.js': 1700 }), []);
  assert.match(checkBaseline(viol, { 'size:server/src/utils/big.js': 1550 })[0], /grew from 1550 to 1600/);
});

test('rule 12 — a baseline entry that no longer happens fails and says to remove it', async () => {
  const { checkBaseline } = await load('scripts/architecture/check.mjs');
  const errors = checkBaseline(new Map(), { 'cycle:server/src/gone.js': 1 });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /cycle:server\/src\/gone\.js/);
  assert.match(errors[0], /remove it from the baseline/);
});

test('rule 12 — docs:baseline refuses to add or raise an entry unless --allow-new, and lowers or drops the rest', async () => {
  const { nextBaseline } = await load('scripts/architecture/check.mjs');
  const viol = new Map([['size:a.js', { value: 1600 }], ['size:b.js', { value: 1800 }], ['sql:new.js', { value: 1 }]]);
  const current = { 'size:a.js': 1700, 'size:b.js': 1700, 'cycle:stale.js': 1 };
  const refused = nextBaseline(current, viol);
  assert.deepEqual(refused.refused.sort(), ['size:b.js', 'sql:new.js']);
  const shrink = nextBaseline(current, new Map([['size:a.js', { value: 1600 }]]));
  assert.deepEqual(shrink, { entries: { 'size:a.js': 1600 }, refused: [] });
  assert.deepEqual(nextBaseline(current, viol, { allowNew: true }).entries, { 'size:a.js': 1600, 'size:b.js': 1800, 'sql:new.js': 1 });
});

test('rules 2 and 10 — layers and table owners must name real components, and every core table needs an owner', async () => {
  const { checkBoundaryModel } = await load('scripts/architecture/check.mjs');
  const bad = { ...model, layers: { server: [{ ids: ['api/nope'] }] }, tableOwners: { reservations: 'api/reservations', ghost: 'api/pricing' } };
  const analysis = { tables: [{ name: 'reservations', scope: 'core', definedIn: 'server/src/schema.sql' }, { name: 'clients', scope: 'core', definedIn: 'server/src/schema.sql' }] };
  const errors = checkBoundaryModel(bad, analysis);
  assert.ok(errors.some((e) => /api\/nope/.test(e)));
  assert.ok(errors.some((e) => /table "clients".*no owner/s.test(e)));
  assert.ok(errors.some((e) => /"ghost"/.test(e)));
  assert.deepEqual(checkBoundaryModel(model, { tables: [{ name: 'reservations', scope: 'core', definedIn: 'server/src/schema.sql' }, { name: 'migrations', scope: 'core', definedIn: 'server/src/schema.sql' }] }), []);
});

test('rule 12 — docs:check passes on the real repository with the committed baseline', { skip: skipWithoutWholeCatalogue() }, () => {
  const { spawnSync } = require('node:child_process');
  const r = spawnSync(process.execPath, ['scripts/architecture/build.mjs', '--check'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
});
