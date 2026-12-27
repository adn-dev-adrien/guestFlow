// specs/tech/architecture-boundaries.md rules 16 and 17 — the 1 500-line cap reaches integrations/ and control-plane/, and docs:check names what a branch adds to the shared kit.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
const file = (lines) => ({ resolved: [], lines, tables: { read: [], write: [] }, sql: 0 });

test('rule 16 — the cap fails a 1 501-line WordPress connector or control-plane file and passes 1 500', async () => {
  const { boundaryViolations } = await load('scripts/architecture/check.mjs');
  const v = boundaryViolations({
    model: { components: [], layers: {}, tableOwners: {} },
    analysis: { files: {
      'integrations/wordpress/guestflow-booking/blocks/booking/view.js': file(1501), 'control-plane/server/src/controllers/c.js': file(1501), 'control-plane/client/src/P.jsx': file(1501),
      'integrations/wordpress/guestflow-booking/assets/ok.js': file(1500),
    } },
    mapping: { owner: new Map() },
  });
  assert.deepEqual([...v.keys()].sort(), ['size:control-plane/client/src/P.jsx', 'size:control-plane/server/src/controllers/c.js', 'size:integrations/wordpress/guestflow-booking/blocks/booking/view.js']);
});

test('rule 16 — the booking block and its parts hold every function once and stay under the cap', () => {
  const dir = path.join(ROOT, 'integrations', 'wordpress', 'guestflow-booking');
  const files = ['blocks/booking/view.js', 'assets/booking-start-parts.js', 'assets/booking-options-parts.js', 'assets/booking-extras-parts.js'];
  const texts = files.map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));
  texts.forEach((t, i) => assert.ok(t.split('\n').length <= 1500, `${files[i]} is over the cap`));
  const defined = texts.flatMap((t) => [...t.matchAll(/^ {2,4}function (\w+)\(/gm)].map((m) => m[1]));
  ['renderStatus', 'init', 'build', 'optionLine', 'renderGroup', 'renderSupplements', 'applyOptionLimits', 'paintVoucher', 'voucherOutcome', 'frDateParam', 'stayFromUrl']
    .forEach((name) => assert.equal(defined.filter((n) => n === name).length, 1, `${name} is defined once`));
  const php = fs.readFileSync(path.join(dir, 'includes', 'class-gf-blocks.php'), 'utf8');
  ['start', 'options', 'extras'].forEach((part) => {
    assert.match(php, new RegExp(`wp_register_script\\('gf-booking-${part}', GF_BOOKING_URL \\. 'assets/booking-${part}-parts\\.js'`));
    assert.ok(php.includes(`'gf-booking-${part}'`), part);
  });
  assert.match(php, /\$name === 'booking' \? \['gf-runtime', 'gf-voucher-code', 'gf-pow', 'gf-booking-start', 'gf-booking-options', 'gf-booking-extras'\]/);
});

test('rule 17 — docs:check lists the added client files whose owner is the shared kit, tests and other owners left out', async () => {
  const { kitAdditions } = await load('scripts/architecture/check.mjs');
  const mapping = { owner: new Map([['client/src/components/Mystery.jsx', 'management/ui-kit'], ['client/src/components/SettingsX.jsx', 'settings-ui'], ['client/src/components/__tests__/Mystery.test.jsx', 'management/ui-kit'], ['server/src/a.js', 'management/ui-kit'], ['client/src/utils/zz.js', 'management/ui-kit']]) };
  assert.deepEqual(kitAdditions({ added: [...mapping.owner.keys(), 'client/src/unmapped.js'], mapping }), ['client/src/components/Mystery.jsx', 'client/src/utils/zz.js']);
});

test('rule 17 — addedSince reads the files the branch adds and says nothing about an unknown ref', async () => {
  const { addedSince } = await load('scripts/architecture/build.mjs');
  assert.deepEqual(addedSince('refs/heads/no-such-ref-at-all'), []);
  assert.ok(Array.isArray(addedSince('HEAD')));
});

test('rule 17 — with the real mapping, a kit component counts as a kit addition and a page-group file does not', async () => {
  const { kitAdditions } = await load('scripts/architecture/check.mjs');
  const { loadAll } = await load('scripts/architecture/build.mjs');
  const { runChecks } = await load('scripts/architecture/check.mjs');
  const { mapping } = runChecks(await loadAll());
  const kit = 'client/src/components/ConfirmDialog.jsx';
  const group = 'client/src/components/FoldToggle.jsx';
  assert.equal(mapping.owner.get(kit), 'management/ui-kit');
  assert.deepEqual(kitAdditions({ added: [group, kit], mapping }), [kit]);
});
