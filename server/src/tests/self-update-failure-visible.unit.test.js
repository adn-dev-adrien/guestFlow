const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createUpdateStateModel, concludeAbandonedSwap, normalizeOutcome } = require('../domains/settings/models/updateStateModel');
const { resolvePaths } = require('../db/deploymentPaths');
const { getAppVersion } = require('../domains/settings/utils/appVersion');
const { __test: { buildVersionInfo, buildStatus } } = require('../domains/settings/controllers/systemController');
const { CORE_SUMMARIES } = require('../domains/dashboard/utils/dashboardAttention');
const { phaseLabel, isTerminal } = require('../domains/settings/constants/updatePhases');

// specs/hosting/self-update-and-releases.md rules 30b, 30c, 30d — a failure the operator can see.

const RUNNING = getAppVersion();
const alive = () => true;
const gone = () => false;

function freshModel() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-failvis-'));
  const model = createUpdateStateModel(resolvePaths({ DB_PATH: path.join(dir, 'data', 'guestflow.db') }));
  return { dir, model, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function writeFailedStatus(model, extra = {}) {
  // date-literal-ok: a run identity stamp, never compared with today
  model.startStatus({ fromVersion: RUNNING, targetVersion: '99.0.0', startedAt: '2026-11-30T10:00:00Z' });
  model.writeStatus({ phase: 'failed', errorCode: 'ROLLBACK_FAILED', firstFailureCode: 'HEALTHCHECK_TIMEOUT', historyRecorded: false, ...extra });
}

test('the new phases are labelled and non-terminal', () => {
  assert.match(phaseLabel('confirming'), /Vérification que la nouvelle version répond/);
  assert.match(phaseLabel('confirming', '4.11.0'), /la 4\.11\.0 répond… \(jusqu’à 2 min\)/);
  assert.match(phaseLabel('rolling_back'), /retour à la version précédente/);
  assert.equal(isTerminal('confirming'), false);
  assert.equal(isTerminal('rolling_back'), false);
});

test('rule 30b: the boot does not conclude while the helper is alive', () => {
  const status = { phase: 'confirming', fromVersion: '1.0.0', targetVersion: '1.1.0', errorCode: null, helperPid: 4242 };
  assert.equal(concludeAbandonedSwap(status, '1.1.0', alive), null);
});

test('rule 30b: the boot concludes when the helper is gone, or left no pid', () => {
  const status = { phase: 'confirming', fromVersion: '1.0.0', targetVersion: '1.1.0', errorCode: null, helperPid: 4242 };
  assert.equal(concludeAbandonedSwap(status, '1.1.0', gone), 'done');
  assert.equal(concludeAbandonedSwap({ ...status, helperPid: undefined }, '1.1.0', alive), 'done');
  const rolling = { ...status, phase: 'rolling_back', errorCode: 'HEALTHCHECK_TIMEOUT' };
  assert.equal(concludeAbandonedSwap(rolling, '1.0.0', gone), 'rolled_back');
});

test('rule 30b: reconcileOnBoot writes nothing while the helper lives, then settles once it is gone', () => {
  const { model, cleanup } = freshModel();
  // date-literal-ok: a run identity stamp, never compared with today
  model.startStatus({ fromVersion: '1.0.0', targetVersion: '1.1.0', startedAt: '2026-11-30T10:00:00Z' });
  model.writeStatus({ phase: 'confirming', helperPid: 4242 });
  assert.equal(model.reconcileOnBoot('1.1.0', new Date(), alive), null);
  assert.equal(model.readStatus().phase, 'confirming');
  assert.equal(model.readState().history.length, 0);
  model.reconcileOnBoot('1.1.0', new Date(), gone);
  assert.equal(model.readStatus().phase, 'done');
  assert.equal(model.readState().history[0].result, 'done');
  cleanup();
});

test('rule 30d: ROLLBACK_FAILED while the fromVersion serves is a rolled_back with the original cause', () => {
  const status = { phase: 'failed', errorCode: 'ROLLBACK_FAILED', firstFailureCode: 'HEALTHCHECK_TIMEOUT', fromVersion: '1.0.0' };
  assert.deepEqual(normalizeOutcome(status, '1.0.0'), { phase: 'rolled_back', errorCode: 'HEALTHCHECK_TIMEOUT' });
  assert.deepEqual(normalizeOutcome(status, '1.1.0'), { phase: 'failed', errorCode: 'ROLLBACK_FAILED' });
});

test('rule 30d: the status endpoint and the history say rolled_back, and reassure', () => {
  const { model, cleanup } = freshModel();
  writeFailedStatus(model);
  const payload = buildStatus(model);
  assert.equal(payload.phase, 'rolled_back');
  assert.equal(payload.errorCode, 'HEALTHCHECK_TIMEOUT');
  assert.match(payload.label, new RegExp(`la ${RUNNING.replace(/\./g, '\\.')} a repris`));
  assert.match(payload.error, /rien n’est perdu/);
  assert.doesNotMatch(payload.error, /peut être arrêtée/);
  assert.equal(model.readState().history[0].result, 'rolled_back');
  cleanup();
});

test('rule 30d: without a recorded first cause the wording stays honest', () => {
  const { model, cleanup } = freshModel();
  writeFailedStatus(model, { firstFailureCode: null });
  assert.match(buildStatus(model).error, /n’a pas été vérifiée/);
  cleanup();
});

test('rule 30c: a failure is kept, worded by the server, cleared by acknowledge, and not resurrected', () => {
  const { model, cleanup } = freshModel();
  writeFailedStatus(model);
  const info = buildVersionInfo(model, {});
  assert.equal(info.lastFailure.title, 'Mise à jour 99.0.0 annulée');
  assert.match(info.lastFailure.detail, /La nouvelle version n’a pas répondu dans le délai imparti\./);
  assert.match(info.lastFailure.detail, new RegExp(`La ${RUNNING.replace(/\./g, '\\.')} a repris ; rien n’est perdu\\.`));
  assert.equal(info.lastFailure.from, RUNNING);
  model.acknowledgeFailure();
  assert.equal(buildVersionInfo(model, {}).lastFailure, null);
  // The helper rewriting the status after a boot settled it must not bring the card back.
  model.writeStatus({ historyRecorded: false });
  assert.equal(buildVersionInfo(model, {}).lastFailure, null);
  cleanup();
});

test('rule 30c: a later run that ends done clears the failure', () => {
  const { model, cleanup } = freshModel();
  writeFailedStatus(model);
  assert.ok(buildVersionInfo(model, {}).lastFailure);
  // date-literal-ok: a run identity stamp, never compared with today
  model.startStatus({ fromVersion: RUNNING, targetVersion: '99.1.0', startedAt: '2026-12-01T10:00:00Z' });
  model.writeStatus({ phase: 'done', historyRecorded: false });
  assert.equal(buildVersionInfo(model, {}).lastFailure, null);
  cleanup();
});

test('rule 30c: the home subject update-failed shows, and update-available steps aside for the same version', () => {
  const lastFailure = { from: '4.10.1', to: '4.11.0', title: 'Mise à jour 4.11.0 annulée', detail: 'x', logTail: [] };
  const info = { updateAvailable: true, latest: '4.11.0', current: '4.10.1', dismissedVersion: null, updateInProgress: false, lastFailure };
  assert.deepEqual(CORE_SUMMARIES['update-failed'](info),
    { count: 1, title: 'Mise à jour 4.11.0 annulée', detail: 'x', severity: 'urgent' });
  assert.equal(CORE_SUMMARIES['update-available'](info), null);
  assert.ok(CORE_SUMMARIES['update-available']({ ...info, latest: '4.12.0' }));
  assert.equal(CORE_SUMMARIES['update-failed']({ ...info, lastFailure: null }), null);
  assert.equal(CORE_SUMMARIES['update-failed']({ ...info, updateInProgress: true }), null);
});

// ----- review 2026-11-30 -----

const { isProcessAlive, HELPER_SILENCE_MS } = require('../domains/settings/models/updateStateModel');
const { awaitingVerification } = require('../domains/settings/utils/updateVerification');

test('rule 30b: a PID owned by another user (EPERM) is not our helper', () => {
  const original = process.kill;
  process.kill = () => { const err = new Error('EPERM'); err.code = 'EPERM'; throw err; };
  try {
    assert.equal(isProcessAlive(4242), false);
  } finally {
    process.kill = original;
  }
});

test('rule 30b: a helper silent for longer than its longest wait is gone, whatever its PID names now', () => {
  const now = Date.now();
  const status = { phase: 'confirming', fromVersion: '1.0.0', targetVersion: '1.1.0', errorCode: null, helperPid: 4242 };
  const fresh = { ...status, updatedAt: new Date(now - 60 * 1000).toISOString() };
  const stale = { ...status, updatedAt: new Date(now - HELPER_SILENCE_MS - 1000).toISOString() };
  assert.equal(concludeAbandonedSwap(fresh, '1.1.0', alive, now), null);
  assert.equal(concludeAbandonedSwap(stale, '1.1.0', alive, now), 'done');
});

test('rule 30b: a helper alive at boot that dies without a verdict is concluded on the next read', () => {
  const { model, cleanup } = freshModel();
  // date-literal-ok: a run identity stamp, never compared with today
  model.startStatus({ fromVersion: '1.0.0', targetVersion: '1.1.0', startedAt: '2026-11-30T10:00:00Z' });
  model.writeStatus({ phase: 'confirming', helperPid: 4242 });
  model.reconcileOnBoot('1.1.0', new Date(), alive);
  assert.equal(model.readStatus().phase, 'confirming');
  model.settleTerminal('1.1.0', new Date(), gone);
  assert.equal(model.readStatus().phase, 'done');
  assert.equal(model.readState().history.length, 1);
  cleanup();
});

test('rule 30b: the lock outlives the boot while the helper is still at work, and goes with its verdict', () => {
  const { model, cleanup } = freshModel();
  assert.equal(model.acquireLock('1.1.0'), true);
  // date-literal-ok: a run identity stamp, never compared with today
  model.startStatus({ fromVersion: '1.0.0', targetVersion: '1.1.0', startedAt: '2026-11-30T10:00:00Z' });
  model.writeStatus({ phase: 'rolling_back', errorCode: 'HEALTHCHECK_TIMEOUT', helperPid: 4242 });
  model.reconcileOnBoot('1.0.0', new Date(), alive);
  assert.equal(model.isLocked(), true);
  model.writeStatus({ phase: 'rolled_back', helperPid: 4242 });
  model.settleTerminal('1.0.0', new Date(), alive);
  assert.equal(model.isLocked(), false);
  cleanup();
});

test('rules 31, 57: a release being confirmed or rolled back still awaits its verification', () => {
  for (const phase of ['confirming', 'rolling_back']) {
    assert.equal(awaitingVerification({ status: { phase, targetVersion: '1.1.0' }, version: '1.1.0' }), true, phase);
  }
});

test('rule 30c: a failure before any swap says the installed version stayed, and is not « annulée »', () => {
  const { model, cleanup } = freshModel();
  // date-literal-ok: a run identity stamp, never compared with today
  model.recordFailure({ from: RUNNING, to: '99.0.0', at: '2026-11-30T10:00:00Z', errorCode: 'HEALTHCHECK_TIMEOUT', rolledBack: false, swapped: false, logTail: [] });
  const { lastFailure } = buildVersionInfo(model, {});
  assert.equal(lastFailure.title, 'Mise à jour 99.0.0 échouée');
  assert.match(lastFailure.detail, new RegExp(`La ${RUNNING.replace(/\./g, '\\.')} reste installée ; rien n’a été modifié\\.`));
  assert.equal(lastFailure.retryLabel, 'Réessayer la 99.0.0');
  cleanup();
});
