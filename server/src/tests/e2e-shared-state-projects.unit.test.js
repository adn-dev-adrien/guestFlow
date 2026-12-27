// specs/tech/e2e-playwright-smoke-suite.md rule 20 — the specs that rewrite global state (VAT regime and rate,
// laundry schedule) run in projects of their own, after the main one, and the VAT ones in a chain.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { PROJECTS } = require(path.join(__dirname, '..', '..', '..', 'e2e', 'projects.js'));
const project = (name) => PROJECTS.find((p) => p.name === name);
const matches = (re, file) => (Array.isArray(re) ? re : [re]).some((r) => r.test(file));

test('rule 20: the main project ignores every spec that rewrites global state', () => {
  const ignore = project('chromium').testIgnore;
  for (const file of ['settings/vat-regime-switch.spec.js', 'finance/vat-franchise.spec.js', 'settings/vat-roundtrip.spec.js', 'linen/laundry-days.spec.js']) {
    assert.ok(matches(ignore, file), `${file} is not left to the main project`);
  }
  assert.ok(!matches(ignore, 'planning/laundry-extra-trip.spec.js'), 'the extra-trip spec stays in the main project');
});

test('rule 20: each of those specs has its own project, after the main one and the plugin toggles, the VAT ones in a chain', () => {
  assert.deepEqual(project('laundry-schedule').dependencies, ['complement-request'], 'test-suite-diet rule 2: one chain, the main project has four workers');
  assert.deepEqual(project('bank-reconciliation').dependencies, ['plugin-toggles'], 'online-payment reads a database with no provider connected');
  assert.deepEqual(project('vat-franchise').dependencies, ['vat-regime']);
  assert.deepEqual(project('vat-rate').dependencies, ['vat-franchise']);
  assert.ok(matches(project('laundry-schedule').testMatch, 'linen/laundry-days.spec.js'));
  assert.ok(matches(project('vat-rate').testMatch, 'settings/vat-roundtrip.spec.js'));
});

// Reading of 2026-11-16 (stabilisation loop t2): a spec that switches a plugin off rewrites global state too — run beside the specs of that plugin, it
// emptied /resource-planning under outside-visit and hourly-resources-client-picker in every parallel run.
test('rule 20: the specs that switch a plugin off run in « plugin-toggles », after the main one; the specs that use the plugin stay in the main one', () => {
  const ignore = project('chromium').testIgnore;
  const toggles = project('plugin-toggles');
  assert.deepEqual(toggles.dependencies, ['chromium']);
  for (const file of ['plugins/hourly-resources.spec.js', 'plugins/neat.spec.js', 'plugins/online-payment.spec.js', 'plugins/plugins-page.spec.js', 'plugins/booking-intake.spec.js']) {
    assert.ok(matches(ignore, `/repo/e2e/specs/${file}`), `${file} is not left to the main project`);
    assert.ok(matches(toggles.testMatch, `/repo/e2e/specs/${file}`), `${file} runs in plugin-toggles`);
  }
  for (const file of ['plugins/hourly-resources-client-picker.spec.js', 'planning/outside-visit.spec.js']) {
    assert.ok(!matches(ignore, `/repo/e2e/specs/${file}`), `${file} stays in the main project`);
  }
});

// Reading of 2026-12-09: the toggle specs rewrite global state for one another as well — online-payment.spec.js switching its plugin off
// beside gift-voucher-invoice.spec.js left the card sale with no invoicing in every local (multi-worker) run.
test('rule 20: « plugin-toggles » runs its specs one at a time, whatever the number of workers', () => {
  assert.equal(project('plugin-toggles').workers, 1);
});

// Reading of 2026-11-16 (stabilisation loop t3, P3-4): the support access request is a banner of every admin page until it is answered — filed beside
// the main project, it moved the tab strip mobile/page-tabs measures in the viewport.
test('rule 20: the support access flow runs in « support-access », after the plugin toggles, never in the main project', () => {
  const file = '/repo/e2e/specs/account-security/support-access.spec.js';
  assert.ok(matches(project('chromium').testIgnore, file), 'the support flow is not left to the main project');
  assert.ok(matches(project('support-access').testMatch, file));
  assert.deepEqual(project('support-access').dependencies, ['laundry-schedule'], 'test-suite-diet rule 2: after the laundry project, never beside it');
  assert.ok(!matches(project('chromium').testIgnore, '/repo/e2e/specs/account-security/hosting-h2.spec.js'), 'the rest of hosting-h2 stays in the main project');
});

// Reading of 2026-11-16 (loop t6): the request file outlives the run that wrote it, beside the database; the wipe clears it with the database,
// so a later run on a fresh database in the same folder does not open with the support banner up.
test('rule 20: the pre-run wipe clears the support access request beside the database', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const { execFileSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-wipe-'));
  const db = path.join(dir, 'e2e.db');
  ['', '-wal', '-shm'].forEach((suffix) => fs.writeFileSync(`${db}${suffix}`, ''));
  const request = path.join(dir, require('../domains/settings/utils/supportAccess').REQUEST_FILE);
  fs.writeFileSync(request, 'token');
  try {
    execFileSync(process.execPath, [path.join(__dirname, '..', '..', '..', 'e2e', 'wipe-db.js')], { env: { ...process.env, GUESTFLOW_E2E_DB_PATH: db }, stdio: 'pipe' });
    assert.equal(fs.existsSync(request), false, 'the support request is gone');
    assert.equal(fs.existsSync(db), false, 'the database is gone');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Reading of 2026-11-16 (loop t9, E9-1): the VAT chain ran beside bank-reconciliation, laundry-schedule and support-access. The regime switch is
// guarded by a fingerprint over the reservations of its period; reconciliation-assisted-matching and laundry-days create reservations, so one
// created between the preview and the click answered « stale » and the dialog stayed open. The chain starts once all three are done.
test('rule 20: the VAT chain starts after bank-reconciliation, laundry-schedule and support-access, never beside them — one chain since test-suite-diet rule 2', () => {
  const after = (name) => { const seen = new Set(); const walk = (n) => project(n).dependencies?.forEach((d) => { seen.add(d); walk(d); }); walk(name); return seen; };
  const before = after('vat-regime');
  for (const name of ['bank-reconciliation', 'bank-link-any-fiche', 'complement-request', 'laundry-schedule', 'support-access', 'plugin-toggles']) assert.ok(before.has(name), `${name} runs before the VAT chain`);
  // Every serialised project has exactly one parent: no two of them run beside each other now that the main project has four workers.
  for (const p of PROJECTS.filter((x) => x.name !== 'chromium')) assert.equal(p.dependencies.length, 1, `${p.name} has one parent`);
});

// specs/accounting/reconciliation-link-any-fiche.md — its spec seeds the same stored bank connection as reconciliation-assisted-matching and removes it
// afterwards, and creates a reservation: it runs alone, after that one and before the VAT chain.
test('reconciliation-link-any-fiche runs in « bank-link-any-fiche », after bank-reconciliation, never in the main project', () => {
  const file = '/repo/e2e/specs/plugins/reconciliation-link-any-fiche.spec.js';
  assert.ok(matches(project('chromium').testIgnore, file));
  assert.ok(matches(project('bank-link-any-fiche').testMatch, file));
  assert.ok(!matches(project('bank-reconciliation').testMatch, file));
  assert.deepEqual(project('bank-link-any-fiche').dependencies, ['bank-reconciliation']);
});
