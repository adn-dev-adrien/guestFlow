/**
 * Persistent state of the self-update engine (specs/hosting/self-update-and-releases.md §5).
 *
 * Unusually for a model, this one is backed by JSON files rather than SQLite, for two reasons that
 * the database cannot satisfy:
 *   1. the status has to survive the process being replaced mid-update, and be readable by the *new*
 *      process to report the outcome of the update that killed the previous one;
 *   2. `server/scripts/apply-update.sh` — a shell script running after we are dead — has to write to
 *      it, and shelling out to sqlite3 from there would add a dependency the VM may not have.
 *
 * Four files, each with a single writer:
 *   update-state.json   ← this process: last known release, last check, dismissal, history
 *   update-status.json  ← this process during staging, then the helper during the swap
 *   update.lock         ← this process: concurrency guard
 *   runtime-state.json  ← this process at boot: which version actually came up
 *
 * Every write is atomic (tmp file + rename) so a crash can never leave a half-written state that
 * would be read back as garbage.
 */

const fs = require('fs');
const path = require('path');
const { compareVersions } = require('../../../shared/semver');
const { resolvePaths } = require('../../../db/deploymentPaths');
const { isTerminal } = require('../constants/updatePhases');

const LOCK_STALE_MS = 30 * 60 * 1000;
const HISTORY_MAX = 5;
// The poll's window of release notes (specs/hosting/self-update-and-releases.md rules 12b, 20d): enough to
// cover any realistic gap between the installed version and the one on offer, small enough that the
// state file stays a few tens of kilobytes.
const RELEASES_MAX = 30;

// Phases where the swap has physically happened and only its *outcome* is still unwritten.
const SWAP_PHASES = new Set(['swapping', 'restarting', 'confirming', 'rolling_back']);

// The helper rewrites the status at every step and never stays silent longer than its 120 s health-check
// timeout plus a restart; a status untouched for this long belongs to a helper that is gone, whatever its PID
// now names (a reboot hands PIDs out again).
const HELPER_SILENCE_MS = 10 * 60 * 1000;

/**
 * `kill(pid, 0)` signals nothing. The helper runs as the application's own user, so EPERM means the PID
 * now belongs to another user's process: our helper is gone.
 */
function isProcessAlive(pid) {
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch {
    return false;
  }
}

/** Is the swap helper that wrote this status still at work (rule 30b)? */
function helperStillAtWork(status, isAlive = isProcessAlive, now = Date.now()) {
  if (!status || !status.helperPid || !isAlive(status.helperPid)) return false;
  const updatedAt = Date.parse(status.updatedAt);
  return Number.isNaN(updatedAt) || now - updatedAt < HELPER_SILENCE_MS;
}

/**
 * What a terminal status really says, given the version answering (rule 30d). `failed` /
 * `ROLLBACK_FAILED` while the `fromVersion` is the one serving means the rollback worked and only
 * its probe did not: it is a `rolled_back`, carrying the cause the helper recorded first.
 */
function normalizeOutcome(status, runningVersion) {
  const phase = status && status.phase;
  const errorCode = (status && status.errorCode) || null;
  if (phase === 'failed' && errorCode === 'ROLLBACK_FAILED'
    && status.fromVersion && status.fromVersion === runningVersion) {
    return { phase: 'rolled_back', errorCode: status.firstFailureCode || null };
  }
  return { phase, errorCode };
}

/**
 * The verdict the swap helper would have written, had it lived long enough — or null when the
 * status is not one it abandoned.
 *
 * PM2 tree-kills every descendant of the process it restarts, and the helper was one of them, so a
 * helper that dies mid-restart is not a freak event: it is what happened on every update installed
 * by a version that spawns it without `setsid --fork` (§3.E rule 28). Left alone, the status file
 * stays non-terminal forever, and the client overlay spins on it — through reloads — with no way
 * out. The version that actually came up settles it: the target means the swap worked; the version
 * we were coming *from*, with a failure already recorded, means the rollback worked.
 */
function concludeAbandonedSwap(status, runningVersion, isAlive = isProcessAlive, now = Date.now()) {
  if (!status || isTerminal(status.phase) || !SWAP_PHASES.has(status.phase)) return null;
  if (!runningVersion) return null;
  // A helper still alive is still verifying: its verdict is the only one that counts (rule 30b).
  if (helperStillAtWork(status, isAlive, now)) return null;
  if (!status.errorCode && status.targetVersion === runningVersion) return 'done';
  if (status.errorCode && status.fromVersion === runningVersion) return 'rolled_back';
  return null;
}

/**
 * The parsed sections of one known version, from a state read (rule 20d). Consumers that need a
 * single version's changelog — the WordPress plugin manifest, a test — ask for it by version rather
 * than reaching into the window and assuming an order.
 */
function notesForVersion(state, version) {
  const entry = (state && Array.isArray(state.releases) ? state.releases : [])
    .find((item) => item && item.version === version);
  return entry ? entry.notes : null;
}

const EMPTY_STATE = {
  latestVersion: null,
  latestPublishedAt: null,
  // Every published version in the poll's window, newest first, notes only: the span the dialog
  // reads to tell the operator what the installed version is about to cross (rule 20d).
  releases: [],
  releasesTruncated: false,
  // The WordPress plugin asset published alongside that release — the plugin polls for it through
  // the public API (specs/site/wordpress-plugin-self-update.md).
  latestPlugin: null,
  // specs/plugins/plugin-updates-signalled.md rules 5, 13 — the plugin versions put off with « Plus tard », and the
  // connector version the website last sent.
  postponedPlugins: {},
  seenConnectorVersion: null,
  // The one the signed registry index lists (specs/site/wordpress-connector-repository.md rule 3); `readState` answers the newer.
  indexPlugin: null,
  lastCheckAt: null,
  dismissedVersion: null,
  // The last failed / rolled-back run, kept until acknowledged or until a later run ends `done` (rule 30c).
  lastFailure: null,
  acknowledgedRun: null,
  history: [],
};

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** The first connector that accepts an archive of its own repository (specs/site/wordpress-connector-repository.md rule 4). */
const BRIDGE_CONNECTOR = '1.45.0';

/**
 * The newer of the last release's connector and the index's; at the same version the index's, which carries its notes.
 * A site older than the bridge refuses the index's address: it is told of the release's only.
 */
function newestPlugin({ latestPlugin, latestPublishedAt, indexPlugin, seenConnectorVersion }) {
  const readsIndex = !seenConnectorVersion || compareVersions(seenConnectorVersion, BRIDGE_CONNECTOR) >= 0;
  if (indexPlugin && readsIndex && (!latestPlugin || compareVersions(indexPlugin.version, latestPlugin.version) >= 0)) return indexPlugin;
  return latestPlugin && latestPublishedAt ? { ...latestPlugin, publishedAt: latestPublishedAt } : latestPlugin;
}

function createUpdateStateModel(paths = resolvePaths()) {
  // ---- last known release + operator decisions -------------------------------------------------

  /** The state as the file holds it: what a write merges into, so the choice `readState` makes is never stored. */
  function storedState() {
    const raw = readJson(paths.stateFile, null);
    if (!raw || typeof raw !== 'object') return { ...EMPTY_STATE };
    return {
      ...EMPTY_STATE,
      ...raw,
      releases: Array.isArray(raw.releases) ? raw.releases.slice(0, RELEASES_MAX) : [],
      history: Array.isArray(raw.history) ? raw.history.slice(0, HISTORY_MAX) : [],
    };
  }

  function readState() {
    const state = storedState();
    return { ...state, latestPlugin: newestPlugin(state) };
  }

  function writeState(patch) {
    const next = { ...storedState(), ...patch };
    writeJsonAtomic(paths.stateFile, next);
    return next;
  }

  /**
   * Store the result of a successful poll. `feed` is what `fetchReleaseFeed` returned: the target
   * release (or null when the newest publish is unusable) plus the notes of every version in the
   * window.
   */
  function recordCheck(feed, now = new Date()) {
    const release = feed ? feed.release : null;
    return writeState({
      lastCheckAt: now.toISOString(),
      latestVersion: release ? release.version : null,
      latestPublishedAt: release ? release.publishedAt : null,
      latestPlugin: release ? release.plugin : null,
      releases: feed && Array.isArray(feed.releases) ? feed.releases.slice(0, RELEASES_MAX) : [],
      releasesTruncated: Boolean(feed && feed.truncated),
    });
  }

  /** `connector`: what the index just read lists, or null. Never called when it cannot be read: the last one stays. */
  function recordIndexConnector(connector) {
    const { version, url, publishedAt, notes } = connector || {};
    return writeState({ indexPlugin: connector ? { version, url, publishedAt, notes } : null });
  }

  function dismissVersion(version) {
    return writeState({ dismissedVersion: version });
  }

  function postponePluginVersions(versions) {
    return writeState({ postponedPlugins: { ...readState().postponedPlugins, ...versions } });
  }

  // Called on every public call of the website: the file is read and written only when the version changes.
  let connectorSeen = null;
  function recordConnectorVersion(version) {
    if (connectorSeen === version) return;
    if (readState().seenConnectorVersion !== version) writeState({ seenConnectorVersion: version });
    connectorSeen = version;
  }

  /**
   * Newest first, capped at HISTORY_MAX. Returns the entry when it changed the history, else null.
   *
   * One line per update *run*, keyed on its `startedAt`. The flag in the status file cannot carry
   * that on its own: the helper rewrites the whole document when it finishes, `historyRecorded`
   * included, so a boot that already concluded the update would otherwise log it a second time. A
   * later boot reporting a *different* outcome for the same run replaces the line rather than
   * adding one — a rollback must never leave a stale "done" standing next to it.
   */
  function recordHistory(entry) {
    const state = readState();
    const sameRun = entry.startedAt
      ? state.history.find((e) => e.startedAt === entry.startedAt)
      : null;
    if (sameRun && sameRun.result === entry.result) return null;
    const rest = sameRun ? state.history.filter((e) => e !== sameRun) : state.history;
    writeState({ history: [entry, ...rest].slice(0, HISTORY_MAX) });
    return entry;
  }

  /**
   * Keep the failed run on the books (rule 30c). `entry` is `{ from, to, at, startedAt, errorCode,
   * errorMessage, rolledBack, logTail }`; the wording is built when read, by the controller.
   */
  function recordFailure(entry) {
    // The helper rewrites the status after a boot already settled it; a failure the operator has read
    // must not come back with that second pass.
    if (entry.startedAt && entry.startedAt === readState().acknowledgedRun) return readState();
    return writeState({ lastFailure: entry });
  }

  /** A later successful install: nothing left to read. */
  function clearFailure() {
    return writeState({ lastFailure: null });
  }

  /** « J'ai compris » — remembers which run was read so a re-settled status cannot resurrect it. */
  function acknowledgeFailure() {
    const failure = readState().lastFailure;
    return writeState({ lastFailure: null, acknowledgedRun: failure ? failure.startedAt || null : null });
  }

  // ---- live status -----------------------------------------------------------------------------

  function readStatus() {
    const raw = readJson(paths.statusFile, null);
    if (!raw || typeof raw !== 'object' || typeof raw.phase !== 'string') {
      return { phase: 'idle' };
    }
    return raw;
  }

  function writeStatus(patch) {
    const current = readStatus();
    const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
    writeJsonAtomic(paths.statusFile, next);
    return next;
  }

  // `startedAt` identifies the run: the caller passes the same value to the helper, so the status
  // file and `apply-update.sh` agree on it and the history can be keyed on it.
  function startStatus({ fromVersion, targetVersion, logFile, startedAt }) {
    const next = {
      phase: 'checking',
      fromVersion,
      targetVersion,
      logFile: logFile || null,
      startedAt: startedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      errorCode: null,
      errorMessage: null,
      historyRecorded: false,
    };
    writeJsonAtomic(paths.statusFile, next);
    return next;
  }

  // ---- concurrency lock ------------------------------------------------------------------------

  function readLock() {
    return readJson(paths.lockFile, null);
  }

  function isLockStale(lock, now = Date.now()) {
    if (!lock || !lock.startedAt) return true;
    const startedAt = Date.parse(lock.startedAt);
    if (Number.isNaN(startedAt)) return true;
    return now - startedAt > LOCK_STALE_MS;
  }

  /** True when an update is genuinely running right now. */
  function isLocked(now = Date.now()) {
    const lock = readLock();
    return Boolean(lock) && !isLockStale(lock, now);
  }

  function acquireLock(targetVersion) {
    if (isLocked()) return false;
    writeJsonAtomic(paths.lockFile, {
      pid: process.pid,
      targetVersion,
      startedAt: new Date().toISOString(),
    });
    return true;
  }

  function releaseLock() {
    try {
      fs.rmSync(paths.lockFile, { force: true });
    } catch {
      // Nothing to do: a leftover lock goes stale on its own after LOCK_STALE_MS.
    }
  }

  // ---- boot -------------------------------------------------------------------------------------

  /** Stamp which version actually came up — how the helper proves the swap worked. */
  function writeRuntimeState(version, now = new Date()) {
    writeJsonAtomic(paths.runtimeStateFile, {
      version,
      pid: process.pid,
      bootedAt: now.toISOString(),
    });
  }

  /**
   * Called once at boot: conclude a swap the helper never reported, turn a finished update into a
   * history entry exactly once, and drop the lock the dead process could not release itself.
   */
  function reconcileOnBoot(runningVersion, now = new Date(), isAlive = isProcessAlive) {
    let status = readStatus();

    // We are the proof the helper was waiting for. If it never got to write the outcome, write it —
    // but only once the helper is gone: while it lives, its verdict is the only one (rule 30b).
    // `concludedBy: 'boot'` says the verdict is ours, not the helper's: the helper's own write replaces the whole file without it, which is
    // how a step waiting for the helper's verification tells the two apart (utils/updateVerification.js).
    status = concludeIfAbandoned(status, runningVersion, isAlive, now);

    if (!isTerminal(status.phase) || status.phase === 'idle') {
      // A non-terminal phase at boot means the process died mid-update. While the helper is still at
      // work the run is not over: the lock stays, so no second run can start and be overwritten by its
      // verdict; settleTerminal drops it once that verdict is written. Otherwise the lock must not outlive us.
      if (status.phase !== 'idle' && !(SWAP_PHASES.has(status.phase) && helperStillAtWork(status, isAlive, now.getTime()))) releaseLock();
      return null;
    }
    return settleTerminal(runningVersion, now, isAlive);
  }

  /** Write the verdict of a swap whose helper is gone without writing it, and return the status (rule 30b). */
  function concludeIfAbandoned(status, runningVersion, isAlive = isProcessAlive, now = new Date()) {
    const verdict = concludeAbandonedSwap(status, runningVersion, isAlive, now.getTime());
    return verdict ? writeStatus({ phase: verdict, concludedBy: 'boot' }) : status;
  }

  /**
   * Turn a terminal status into its history line and, for a failure, the unacknowledged
   * `lastFailure` — exactly once. Called at boot and whenever the status is read, because a helper
   * that outlives the boot writes its verdict after it (rule 30b).
   */
  function settleTerminal(runningVersion, now = new Date(), isAlive = isProcessAlive) {
    // A helper alive at boot that died afterwards without a verdict is concluded here, on the next read.
    const status = concludeIfAbandoned(readStatus(), runningVersion, isAlive, now);
    if (!isTerminal(status.phase) || status.phase === 'idle') return null;
    releaseLock();
    if (status.historyRecorded) return null;
    const outcome = normalizeOutcome(status, runningVersion);
    const entry = {
      from: status.fromVersion || null,
      to: status.targetVersion || null,
      result: outcome.phase,
      at: status.updatedAt || now.toISOString(),
      startedAt: status.startedAt || null,
      errorCode: outcome.errorCode,
      runningVersion,
    };
    const recorded = recordHistory(entry);
    if (outcome.phase === 'done') {
      clearFailure();
    } else {
      recordFailure({
        from: entry.from,
        to: entry.to,
        at: entry.at,
        startedAt: entry.startedAt,
        errorCode: outcome.errorCode,
        errorMessage: status.errorMessage || null,
        rolledBack: Boolean(entry.from) && entry.from === runningVersion,
        swapped: true,
        logTail: readLogTail(status.logFile),
      });
    }
    writeStatus({ historyRecorded: true });
    return recorded;
  }

  /** Last lines of the helper log, for the failure card in the UI. */
  function readLogTail(logFile, maxLines = 50) {
    if (!logFile) return [];
    try {
      return fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).slice(-maxLines);
    } catch {
      return [];
    }
  }

  return {
    paths,
    readState,
    writeState,
    recordCheck,
    recordIndexConnector,
    dismissVersion,
    postponePluginVersions,
    recordConnectorVersion,
    recordHistory,
    readStatus,
    writeStatus,
    startStatus,
    readLock,
    isLocked,
    isLockStale,
    acquireLock,
    releaseLock,
    writeRuntimeState,
    reconcileOnBoot,
    settleTerminal,
    recordFailure,
    clearFailure,
    acknowledgeFailure,
    readLogTail,
    HISTORY_MAX,
    LOCK_STALE_MS,
    RELEASES_MAX,
  };
}

module.exports = createUpdateStateModel();
module.exports.createUpdateStateModel = createUpdateStateModel;
module.exports.concludeAbandonedSwap = concludeAbandonedSwap;
module.exports.normalizeOutcome = normalizeOutcome;
module.exports.isProcessAlive = isProcessAlive;
module.exports.notesForVersion = notesForVersion;
module.exports.SWAP_PHASES = SWAP_PHASES;
module.exports.HELPER_SILENCE_MS = HELPER_SILENCE_MS;
