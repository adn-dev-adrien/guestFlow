// specs/tech/architecture-docs-site.md rule 5 — sequence diagrams are checked, not trusted: an unknown participant, a missing file and a
// function no longer exported each fail; the four first flows are present and verified against the real code.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { skipWithoutWholeCatalogue } = require('../plugins/sdk/testing');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

const model = (steps, participants = ['guest', 'server/src/a.js']) => ({
  people: [{ id: 'guest' }], externals: [{ id: 'qonto' }], containers: [{ id: 'api' }], components: [{ id: 'x', container: 'api' }],
  sequences: [{ id: 's', participants, steps }],
});
const tree = { fileSet: new Set(['server/src/a.js']) };
const analysis = { files: { 'server/src/a.js': { exports: ['go'], functions: ['go', 'helper'] } } };

test('rule 5 — a consistent sequence passes (ids, files, exported and declared functions)', async () => {
  const { checkSequences } = await load('scripts/architecture/check.mjs');
  assert.deepEqual(checkSequences(model([{ from: 'guest', to: 'server/src/a.js', text: 'calls', fn: 'go' }, { from: 'server/src/a.js', to: 'guest', text: 'back', fn: 'helper', file: 'server/src/a.js' }]), analysis, tree), []);
});

test('rule 5 — an unknown participant fails', async () => {
  const { checkSequences } = await load('scripts/architecture/check.mjs');
  const errors = checkSequences(model([], ['guest', 'nobody']), analysis, tree);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /"nobody" is neither a model id nor a file/);
});

test('rule 5 — a missing file fails', async () => {
  const { checkSequences } = await load('scripts/architecture/check.mjs');
  const errors = checkSequences(model([{ from: 'guest', to: 'api', text: 'x', fn: 'go', file: 'server/src/gone.js' }], ['guest', 'api']), analysis, tree);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /server\/src\/gone\.js does not exist/);
});

test('rule 5 — a function no longer exported by its file fails, naming the message', async () => {
  const { checkSequences } = await load('scripts/architecture/check.mjs');
  const errors = checkSequences(model([{ from: 'guest', to: 'server/src/a.js', text: 'calls it', fn: 'renamed' }]), analysis, tree);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /message 1 \("calls it"\)/);
  assert.match(errors[0], /no longer exports or declares renamed\(\)/);
});

test('rule 5 — a message between non-participants, or naming a function without a file, fails', async () => {
  const { checkSequences } = await load('scripts/architecture/check.mjs');
  assert.equal(checkSequences(model([{ from: 'guest', to: 'qonto', text: 'x' }]), analysis, tree).length, 1);
  assert.match(checkSequences(model([{ from: 'guest', to: 'guest', text: 'x', fn: 'go' }]), analysis, tree)[0], /no file/);
});

test('rule 5 — the four first flows exist and verify against the real code', { skip: skipWithoutWholeCatalogue() }, async () => {
  const m = await load('docs/architecture/model.mjs');
  assert.deepEqual(m.sequences.map((s) => s.id), ['direct-booking', 'online-payment', 'ical-import', 'self-update']);
  const { loadAll } = await load('scripts/architecture/build.mjs');
  const { checkSequences } = await load('scripts/architecture/check.mjs');
  const data = await loadAll(ROOT);
  assert.deepEqual(checkSequences(data.model, data.analysis, data.tree), []);
  assert.ok(m.sequences.every((s) => s.steps.some((st) => st.fn)), 'each flow names real functions');
});

test('rule 5 — when the caller is a file, it must reference the function (call or import) or define it; an HTTP hop is exempt', async () => {
  const { checkSequences } = await load('scripts/architecture/check.mjs');
  const files = new Set(['server/src/a.js', 'server/src/caller.js']);
  const two = (refs, extra = {}) => ({
    tree: { fileSet: files },
    analysis: { files: { 'server/src/a.js': { exports: ['go'], functions: ['go'], refs: [] }, 'server/src/caller.js': { exports: [], functions: ['own'], refs } } },
    m: model([{ from: 'server/src/caller.js', to: 'server/src/a.js', text: 'calls it', fn: 'go', ...extra }], ['server/src/caller.js', 'server/src/a.js']),
  });
  const bad = two(['other']);
  const errors = checkSequences(bad.m, bad.analysis, bad.tree);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /server\/src\/caller\.js never calls or imports go\(\)/);
  const good = two(['go']);
  assert.deepEqual(checkSequences(good.m, good.analysis, good.tree), []);
  const http = two(['other'], { http: true });
  assert.deepEqual(checkSequences(http.m, http.analysis, http.tree), []);
});

test('rule 5 — the extraction records what a file references: calls, property reads and destructured imports', async () => {
  const { analyseSource } = await load('scripts/architecture/extract.mjs');
  const a = analyseSource('server/src/c.js', "const { alpha, beta: renamed } = require('./x');\nconst y = require('./y');\nfunction own() { return y.gamma() + other.delta + alpha(); }\n// commented()\nmodule.exports = { own };\n");
  for (const n of ['alpha', 'beta', 'gamma', 'delta', 'own']) assert.ok(a.refs.includes(n), n);
  assert.ok(!a.refs.includes('commented'));
});

test('rule 5 — the iCal flow parses with parseIcsEvents and judges with heldStays and classifyBookingEvent, not withdrawForStay', async () => {
  const m = await load('docs/architecture/model.mjs');
  const seq = m.sequences.find((s) => s.id === 'ical-import');
  const fns = seq.steps.map((st) => st.fn);
  for (const fn of ['parseIcsEvents', 'heldStays', 'classifyBookingEvent']) assert.ok(fns.includes(fn), fn);
  assert.ok(!fns.includes('parseIcalDate'));
  const judge = seq.steps.find((st) => st.fn === 'classifyBookingEvent');
  assert.match(judge.text, /Judges/);
  const withdraw = seq.steps.find((st) => st.fn === 'withdrawForStay');
  assert.match(withdraw.text, /payment links/);
});
