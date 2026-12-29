/**
 * System / self-update endpoints (specs/hosting/self-update-and-releases.md §4.3).
 *
 * Everything the client needs is computed here and shipped ready to render: whether an update
 * exists, its release notes already parsed into sections, the French label of the current phase,
 * the history. The client polls and renders — it never compares a version or maps a status code.
 *
 * The whole surface is admin-only: `enforceRoleAccess` is deny-by-default for every other role, so
 * mounting under `/api/system` is enough — no allowlist entry to add, nothing to weaken.
 */

const fs = require('fs');
const path = require('path');
const { getAppVersion } = require('../utils/appVersion');
const { isNewerVersion, isValidVersion } = require('../../../shared/semver');
const { fetchReleaseFeed, splitSummary } = require('../utils/releaseClient');
const { resolvePaths, selfUpdateSupported, resolvePm2Binary, currentReleaseDir, freeBytes, availableMemoryBytes } = require('../../../db/deploymentPaths');
const { stageRelease, pruneReleases } = require('../utils/updateStaging');
const { buildHelperArgs, spawnHelper } = require('../utils/updateHelper');
const { createPreUpdateBackup, rotateBackups } = require('../../../db/dbBackup');
const { listenerUsesTls } = require('../utils/securityConfig');
const { phaseLabel, isTerminal, errorMessage } = require('../constants/updatePhases');
const updateStateModel = require('../models/updateStateModel');
const { normalizeOutcome } = updateStateModel;
const { pluginViews } = require('../ports/pluginHost');
const { isOperatorManaged } = require('../utils/pluginGovernance');
const { isBelowSchemaFloor, BELOW_FLOOR_MESSAGE } = require('../../../db/schemaFloor');

const CHECK_THROTTLE_MS = 10_000;
const REQUIRED_FREE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB — archive + node_modules + headroom
// `npm ci` peaked at ~330 MB of anonymous RSS when the OOM killer took it on 2026-08-28; 512 MB of
// MemAvailable + SwapFree is that peak plus room for the running app to breathe. Below it the update
// is refused BY NAME, instead of dying under the OOM killer and reporting « Command failed ».
const REQUIRED_FREE_MEMORY_BYTES = 512 * 1024 * 1024;
const KEEP_RELEASES = 3;

let lastManualCheckAt = 0;

// specs/hosting/hosting-h1-fleet-runtime.md rule 9 — on a hosted instance the operator updates from the
// console; the instance shows its version and nothing to press.
const MANAGED_LABEL = 'Mises à jour gérées par l’hébergeur';
const isManaged = (env = process.env) => env.GUESTFLOW_MANAGED === '1';
// specs/hosting/self-update-and-releases.md rule 51 — the E2E servers read no release feed. Honoured under
// NODE_ENV=test only: a production instance that inherits the flag by mistake keeps checking.
const outboundDisabled = (env = process.env) => env.GUESTFLOW_DISABLE_OUTBOUND === '1' && env.NODE_ENV === 'test';

function healthUrl(env = process.env) {
  const protocol = listenerUsesTls(env) ? 'https' : 'http';
  return `${protocol}://127.0.0.1:${env.PORT || 4000}/api/version`;
}

/**
 * The versions the operator is about to cross: everything published strictly after the installed
 * version and no later than the target, newest first (rule 20d).
 *
 * Each entry is split into the digest the dialog leads with and the detail it keeps folded (rule
 * 20c). Both decisions are the server's — which releases make up "what is about to be installed",
 * and which part of each one is shown, are not renderings. A release published before the digest
 * convention has an empty `summary` and everything in `notes`, exactly what those releases have
 * always displayed.
 */
function buildVersionSpan(state, current, latest) {
  if (!latest) return [];
  return state.releases
    .filter((entry) => entry
      && isNewerVersion(entry.version, current)
      && !isNewerVersion(entry.version, latest))
    .map((entry) => {
      const { summary, details } = splitSummary(entry.notes || []);
      return {
        version: entry.version,
        publishedAt: entry.publishedAt || null,
        summary,
        notes: details,
      };
    });
}

/** The `GET /api/system/version` payload, built from local state only (no network call). */
function buildVersionInfo(model = updateStateModel, env = process.env) {
  const current = getAppVersion();
  if (isManaged(env)) {
    return {
      current,
      managed: true,
      managedLabel: MANAGED_LABEL,
      latest: null,
      updateAvailable: false,
      publishedAt: null,
      versions: [],
      versionsTruncated: false,
      lastCheckAt: null,
      dismissedVersion: null,
      selfUpdateSupported: false,
      selfUpdateReason: null,
      updateInProgress: false,
      lastFailure: null,
      history: [],
    };
  }
  if (model.settleTerminal) model.settleTerminal(current);
  const state = model.readState();
  const support = selfUpdateSupported(env);
  const latest = state.latestVersion;
  const versions = buildVersionSpan(state, current, latest);
  return {
    current,
    latest,
    updateAvailable: Boolean(latest) && isNewerVersion(latest, current),
    publishedAt: state.latestPublishedAt,
    versions,
    // The window stopped above the installed version: older versions exist and are not listed, and
    // the dialog says so rather than passing a partial list off as the whole span (rule 12b).
    versionsTruncated: Boolean(state.releasesTruncated) && versions.length === state.releases.length,
    lastCheckAt: state.lastCheckAt,
    dismissedVersion: state.dismissedVersion,
    managed: false,
    managedLabel: null,
    selfUpdateSupported: support.supported,
    selfUpdateReason: support.reason,
    updateInProgress: model.isLocked(),
    // The last few outcomes travel with the version payload: the settings card shows them next to
    // the installed version, and that spares the client a second call for one list.
    history: state.history,
    lastFailure: buildLastFailure(state.lastFailure, current),
  };
}

// ---------------------------------------------------------------------------------------------
// Updates of every kind (specs/plugins/plugin-updates-signalled.md §4.3)
// ---------------------------------------------------------------------------------------------

const NO_SITE_HINT = 'À installer depuis WordPress › Extensions';

const updateLine = (kind, id, name, from, to, extra = {}) => ({ kind, id, name, from, to, notes: [], url: null, hint: null, ...extra });

/** What `buildUpdates` reads outside the update state; tests replace any of them. */
const updateSources = (overrides = {}, env = process.env) => ({
  model: updateStateModel,
  env,
  views: pluginViews,
  managed: isOperatorManaged,
  // Lazy: the settings model opens the database.
  siteOrigin: () => require('../models/settingsModel').publicSiteOrigin(),
  ...overrides,
});

/** The plugin lines by name. None on a managed space; none, rather than an error, when the plugins cannot be read. */
function pluginUpdateLines({ views, managed }) {
  try {
    if (managed()) return [];
    return views()
      .filter((p) => p.update && p.update.installable)
      .map((p) => updateLine('plugin', p.id, p.name, p.version, p.update.version, { notes: p.update.changelog || [] }))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  } catch (err) {
    console.warn(`[update] plugins illisibles : ${err.message}`);
    return [];
  }
}

/** Rules 13-14: listed only when a site has called with a version older than the published one. */
function connectorUpdateLine(state, siteOrigin) {
  const seen = state.seenConnectorVersion;
  const latest = state.latestPlugin;
  if (!seen || !latest || !isNewerVersion(latest.version, seen)) return null;
  const origin = siteOrigin();
  return updateLine('connector', 'wordpress', 'Connecteur du site', seen, latest.version, {
    notes: latest.notes || [],
    url: origin ? `${origin}/wp-admin/plugins.php` : null,
    hint: origin ? null : NO_SITE_HINT,
  });
}

/** The `GET /api/system/updates` payload: GuestFlow, then the plugins, then the connector. */
function buildUpdates(overrides) {
  const sources = updateSources(overrides);
  const info = buildVersionInfo(sources.model, sources.env);
  let items = [];
  let pluginCount = 0;
  if (!info.updateInProgress) {
    const plugins = pluginUpdateLines(sources);
    pluginCount = plugins.length;
    items = [
      info.updateAvailable ? updateLine('core', 'guestflow', 'GuestFlow', info.current, info.latest) : null,
      ...plugins,
      connectorUpdateLine(sources.model.readState(), sources.siteOrigin),
    ].filter(Boolean);
  }
  const count = items.length;
  return { count, title: `${count} mise${count > 1 ? 's' : ''} à jour`, pluginCount, canUpdateAll: pluginCount > 1, items };
}

/** What the home subject `plugin-updates` summarises: the offered versions and the ones put off. */
function buildPluginUpdatesAttention(overrides) {
  const sources = updateSources(overrides);
  return {
    items: sources.model.isLocked() ? [] : pluginUpdateLines(sources),
    postponed: sources.model.readState().postponedPlugins,
  };
}

const NOT_VERIFIED_MESSAGE = 'La nouvelle version n’a pas été vérifiée.';

/**
 * What the operator may count on (rule 30c): a rolled-back run → « La A.B.C a repris ; rien n'est perdu » ;
 * a run that failed before any swap → « La A.B.C reste installée ; rien n'a été modifié » ; nothing when the
 * serving version does not prove either.
 */
function reassurance(failure, running) {
  if (!failure.from || failure.from !== running) return '';
  if (failure.rolledBack) return ` La ${failure.from} a repris ; rien n’est perdu.`;
  if (failure.swapped === false) return ` La ${failure.from} reste installée ; rien n’a été modifié.`;
  return '';
}

/** The reason of a failed or rolled-back run, in French. A rolled-back run without a recorded cause says it was not verified. */
function failureReason(outcome, rawMessage) {
  if (outcome.phase === 'rolled_back' && !outcome.errorCode) return NOT_VERIFIED_MESSAGE;
  return errorMessage(outcome.errorCode, rawMessage) || NOT_VERIFIED_MESSAGE;
}

/** The unacknowledged failure, worded for the home card and the Settings badge (rule 30c). */
function buildLastFailure(failure, running) {
  if (!failure) return null;
  const rolledBack = Boolean(failure.rolledBack);
  const reason = failure.errorCode || failure.errorMessage
    ? failureReason({ phase: rolledBack ? 'rolled_back' : 'failed', errorCode: failure.errorCode }, failure.errorMessage)
    : NOT_VERIFIED_MESSAGE;
  return {
    from: failure.from,
    to: failure.to,
    at: failure.at,
    title: rolledBack ? `Mise à jour ${failure.to} annulée` : `Mise à jour ${failure.to} échouée`,
    detail: `${reason}${reassurance(failure, running)}`,
    retryLabel: failure.to ? `Réessayer la ${failure.to}` : null,
    logTail: Array.isArray(failure.logTail) ? failure.logTail : [],
  };
}

/** The `GET /api/system/update/status` payload. */
function buildStatus(model = updateStateModel) {
  if (model.settleTerminal) model.settleTerminal(getAppVersion());
  const raw = model.readStatus();
  const outcome = normalizeOutcome(raw, getAppVersion());
  const status = { ...raw, phase: outcome.phase, errorCode: outcome.errorCode };
  const rolledBackProven = raw.phase !== outcome.phase;
  const label = rolledBackProven
    ? `Mise à jour annulée : la ${raw.fromVersion} a repris`
    : phaseLabel(status.phase, status.targetVersion);
  const error = rolledBackProven
    ? `${failureReason(outcome, null)}${reassurance({ from: raw.fromVersion, rolledBack: true }, getAppVersion())}`
    : errorMessage(status.errorCode, status.errorMessage || null);
  return {
    phase: status.phase,
    label,
    terminal: isTerminal(status.phase),
    fromVersion: status.fromVersion || null,
    targetVersion: status.targetVersion || null,
    startedAt: status.startedAt || null,
    updatedAt: status.updatedAt || null,
    errorCode: status.errorCode || null,
    error,
    logTail: status.phase === 'failed' || status.phase === 'rolled_back'
      ? model.readLogTail(status.logFile)
      : [],
  };
}

/**
 * Create the update log and write its header, so the file exists from the first second of the run.
 * Best-effort: a log that cannot be written must never abort an update that would otherwise work.
 */
function openUpdateLog(logFile, { current, targetVersion, startedAt, memory, free }) {
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    fs.writeFileSync(logFile, [
      `=== GuestFlow update ${current} → ${targetVersion} ===`,
      `started   ${startedAt}`,
      `memory    ${memory === null ? 'inconnue' : `${Math.round(memory / 1e6)} Mo disponibles`}`,
      `disk      ${free === null ? 'inconnu' : `${Math.round(free / 1e9)} Go libres`}`,
      '',
    ].join('\n'));
  } catch { /* a missing log is not a reason to refuse the update */ }
}

/** Append a line to the update log, best-effort. */
function appendUpdateLog(logFile, text) {
  try { fs.appendFileSync(logFile, `${text}\n`); } catch { /* best-effort */ }
}

/** Terminal outcome reached inside this process (a staging failure): record it here and now. */
function finishInProcess(model, phase, errorCode, message) {
  const status = model.readStatus();
  model.writeStatus({ phase, errorCode: errorCode || null, errorMessage: message || null, historyRecorded: true });
  model.recordHistory({
    from: status.fromVersion || null,
    to: status.targetVersion || null,
    result: phase,
    at: new Date().toISOString(),
    startedAt: status.startedAt || null,
    errorCode: errorCode || null,
    runningVersion: getAppVersion(),
  });
  model.recordFailure({
    from: status.fromVersion || null,
    to: status.targetVersion || null,
    at: new Date().toISOString(),
    startedAt: status.startedAt || null,
    errorCode: errorCode || null,
    errorMessage: message || null,
    rolledBack: false,
    swapped: false,
    logTail: model.readLogTail(status.logFile),
  });
  model.releaseLock();
}

/**
 * Poll GitHub and store the result. Never throws: an unreachable GitHub leaves the last known state
 * in place (rule 14). Returns the normalised release, or null.
 *
 * A page that came back without a usable target — the newest publish missing an asset — counts as
 * a failed check, not as "there is nothing published any more". Wiping the known offer because the
 * next release was published badly would take the update away from an operator who could still
 * install the one they were already being offered.
 */
async function runVersionCheck({ model = updateStateModel, fetchImpl = fetch, env = process.env } = {}) {
  if (isManaged(env) || outboundDisabled(env)) return null;
  const feed = await fetchReleaseFeed({ fetchImpl });
  const previous = model.readState().latestVersion;
  if (!feed || !feed.release) {
    // Keep the previous answer; only stamp that we tried when we have never succeeded.
    if (!previous) model.writeState({ lastCheckAt: new Date().toISOString() });
    return null;
  }
  const { release } = feed;
  model.recordCheck(feed);
  if (release.version !== previous && isNewerVersion(release.version, getAppVersion())) {
    console.log(`[update] nouvelle version disponible : ${getAppVersion()} → ${release.version}`);
  }
  return release;
}

/**
 * Boot hook: stamp the running version (this is how the swap helper proves the right code came up),
 * turn a finished update into a history entry, and prune old releases.
 */
function initOnBoot({ model = updateStateModel } = {}) {
  const version = getAppVersion();
  try {
    model.writeRuntimeState(version);
    const recorded = model.reconcileOnBoot(version);
    if (recorded) {
      console.log(`[update] mise à jour ${recorded.from} → ${recorded.to} : ${recorded.result}`);
    }
    if (selfUpdateSupported().supported) {
      const paths = resolvePaths();
      const deleted = pruneReleases({
        releasesDir: paths.releasesDir,
        keep: KEEP_RELEASES,
        protectDirs: [currentReleaseDir(paths)].filter(Boolean),
      });
      if (deleted.length) console.log(`[update] anciennes versions supprimées : ${deleted.join(', ')}`);
    }
  } catch (err) {
    // The update engine must never keep the application from booting.
    console.error('[update] initialisation impossible:', err.message);
  }
}

// ---------------------------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------------------------

function getVersion(req, res) {
  res.json(buildVersionInfo());
}

function refuseManaged(res) {
  return res.status(403).json({ error: 'MANAGED_BY_HOST', message: `${MANAGED_LABEL}.` });
}

async function checkNow(req, res) {
  if (isManaged()) return refuseManaged(res);
  const now = Date.now();
  const elapsed = now - lastManualCheckAt;
  if (elapsed < CHECK_THROTTLE_MS) {
    const retryAfter = Math.ceil((CHECK_THROTTLE_MS - elapsed) / 1000);
    return res.status(429).set('Retry-After', String(retryAfter)).json({
      error: 'TOO_MANY_REQUESTS',
      message: `Nouvelle vérification possible dans ${retryAfter} s.`,
    });
  }
  lastManualCheckAt = now;
  await runVersionCheck();
  return res.json(buildVersionInfo());
}

function getUpdateStatus(req, res) {
  res.json(buildStatus());
}

function dismissUpdate(req, res) {
  if (isManaged()) return refuseManaged(res);
  const version = req.body?.version;
  if (!isValidVersion(version)) {
    return res.status(400).json({ error: 'INVALID_VERSION', message: 'Version invalide.' });
  }
  const state = updateStateModel.dismissVersion(version);
  return res.json({ dismissedVersion: state.dismissedVersion });
}

function getUpdates(req, res) {
  res.json(buildUpdates());
}

function getPluginUpdatesAttention(req, res) {
  res.json(buildPluginUpdatesAttention());
}

/** « Plus tard » on the home card: keeps exactly the versions it named. */
function postponePluginUpdates(req, res, overrides) {
  const sources = updateSources(overrides);
  if (sources.managed()) return refuseManaged(res);
  const versions = req.body?.versions;
  const known = new Set(sources.views().map((p) => p.id));
  const entries = versions && typeof versions === 'object' && !Array.isArray(versions) ? Object.entries(versions) : [];
  if (!entries.length || !entries.every(([id, v]) => known.has(id) && typeof v === 'string' && isValidVersion(v))) {
    return res.status(400).json({ error: 'INVALID_VERSIONS', message: 'Versions invalides.' });
  }
  sources.model.postponePluginVersions(Object.fromEntries(entries));
  return res.json(buildUpdates(sources));
}

function dismissPluginUpdates(req, res) {
  return postponePluginUpdates(req, res);
}

function acknowledgeFailure(req, res) {
  if (isManaged()) return refuseManaged(res);
  updateStateModel.acknowledgeFailure();
  return res.json({ acknowledged: true });
}

async function startUpdate(req, res) {
  if (isManaged()) return refuseManaged(res);
  const model = updateStateModel;
  const current = getAppVersion();
  const targetVersion = req.body?.targetVersion;

  // specs/hosting/self-update-and-releases.md rule 57 — judged first, before the host and « newer than the running version »: the floor is a property of the database.
  if (isValidVersion(targetVersion) && isBelowSchemaFloor(require('../../../database'), targetVersion)) {
    return res.status(422).json({ error: 'BELOW_SCHEMA_FLOOR', message: BELOW_FLOOR_MESSAGE });
  }

  const support = selfUpdateSupported();
  if (!support.supported) {
    return res.status(412).json({ error: 'SELF_UPDATE_UNSUPPORTED', message: support.reason });
  }
  if (!isValidVersion(targetVersion) || !isNewerVersion(targetVersion, current)) {
    return res.status(400).json({ error: 'INVALID_TARGET', message: 'Cette version ne peut pas être installée.' });
  }
  const known = model.readState().latestVersion;
  if (known !== targetVersion) {
    return res.status(400).json({
      error: 'UNKNOWN_TARGET',
      message: "Cette version n'est pas celle publiée : relancez une vérification.",
    });
  }
  if (!model.acquireLock(targetVersion)) {
    return res.status(409).json({ error: 'UPDATE_IN_PROGRESS', message: 'Une mise à jour est déjà en cours.' });
  }

  const paths = resolvePaths();
  const free = freeBytes(paths.deployRoot);
  if (free !== null && free < REQUIRED_FREE_BYTES) {
    model.releaseLock();
    return res.status(507).json({
      error: 'INSUFFICIENT_STORAGE',
      message: `Espace disque insuffisant (${Math.round(free / 1e9)} Go libres, 2 Go requis).`,
    });
  }

  const memory = availableMemoryBytes();
  if (memory !== null && memory < REQUIRED_FREE_MEMORY_BYTES) {
    model.releaseLock();
    return res.status(507).json({
      error: 'INSUFFICIENT_MEMORY',
      message: `Mémoire insuffisante (${Math.round(memory / 1e6)} Mo disponibles, `
        + `${Math.round(REQUIRED_FREE_MEMORY_BYTES / 1e6)} Mo requis). Swap ou RAM à ajouter.`,
    });
  }

  const startedAt = new Date().toISOString();
  const logFile = path.join(paths.logsDir, `update-${targetVersion}-${startedAt.replace(/[:.]/g, '-')}.log`);
  // Open the log HERE, not in the helper. A staging failure never reaches the helper, and until this
  // line existed the operator was told « Voir le journal de mise à jour » about a file that had
  // never been created (2026-08-28).
  openUpdateLog(logFile, { current, targetVersion, startedAt, memory, free });
  model.startStatus({ fromVersion: current, targetVersion, logFile, startedAt });

  // Answer immediately; the work continues in the background and is followed through the status
  // endpoint — the response would not survive the restart anyway.
  res.status(202).json({ started: true, targetVersion });

  runUpdate({ model, paths, current, targetVersion, startedAt, logFile }).catch((err) => {
    console.error('[update] échec inattendu:', err);
    finishInProcess(model, 'failed', 'UNEXPECTED', err.message);
  });
  return undefined;
}

/** Staging, backup, then hand over to the detached helper. Runs after the HTTP response. */
async function runUpdate({ model, paths, current, targetVersion, startedAt, logFile }) {
  try {
    // Re-fetch: the cached notes are for display, but the asset URLs must be fresh.
    model.writeStatus({ phase: 'checking' });
    const feed = await fetchReleaseFeed({});
    const release = feed ? feed.release : null;
    if (!release || release.version !== targetVersion) {
      finishInProcess(model, 'failed', 'RELEASE_UNAVAILABLE', "La release demandée n'est plus disponible sur GitHub.");
      return;
    }

    await stageRelease({
      release,
      paths,
      onPhase: (phase) => model.writeStatus({ phase }),
      log: (line) => appendUpdateLog(logFile, line),
    });

    model.writeStatus({ phase: 'backup' });
    const backupFile = await createPreUpdateBackup({ backupsDir: paths.backupsDir, targetVersion });
    rotateBackups(paths.backupsDir);
    appendUpdateLog(logFile, `sauvegarde de la base : OK, ${path.basename(String(backupFile || ''))}`);

    const args = buildHelperArgs({
      paths,
      targetVersion,
      fromVersion: current,
      previousDir: currentReleaseDir(paths),
      pm2Binary: resolvePm2Binary(),
      healthUrl: healthUrl(),
      logFile,
      startedAt,
    });
    model.writeStatus({ phase: 'swapping' });
    appendUpdateLog(logFile, 'bascule : lancement de l’assistant de mise à jour');
    spawnHelper(args);
    // From here the helper owns the status file. We keep the lock: the restart is imminent, and a
    // second trigger in that window must be refused.
  } catch (err) {
    // The staging errors encode their detail after a colon (`ARCHIVE_ABSOLUTE_MEMBER:<name>`), so the
    // prefix is the code — but ONLY when it is one we declared. A generic failure like
    // `Command failed: npm ci …` used to be truncated to « Command failed » and its cause thrown
    // away, which is exactly what hid an OOM kill on 2026-08-28. Keep the whole message.
    const raw = String(err.message || '');
    const prefix = raw.split(':')[0];
    const code = isKnownStagingCode(prefix) ? prefix : 'STAGING_FAILED';
    appendUpdateLog(logFile, `ÉCHEC (${code})`);
    appendUpdateLog(logFile, raw);
    if (err.stderr) appendUpdateLog(logFile, `--- stderr ---\n${String(err.stderr).trim()}`);
    finishInProcess(model, 'failed', code, stagingErrorMessage(code, raw));
  }
}

/** Staging failures the operator can act on, in French. */
const STAGING_MESSAGES = {
    FORBIDDEN_HOST: "Le téléchargement pointait vers un hôte non autorisé : mise à jour refusée.",
    ARCHIVE_TOO_LARGE: "L'archive dépasse la taille maximale autorisée.",
    CHECKSUM_MISSING: "L'empreinte SHA-256 de l'archive est absente de la release.",
    CHECKSUM_MISMATCH: "L'archive téléchargée ne correspond pas à son empreinte SHA-256 : mise à jour refusée.",
    LOCKFILE_UNTRUSTED: "Le fichier de verrouillage des dépendances de la release pointe hors du registre npm : mise à jour refusée.",
    SIGNATURE_MISSING: "La release n'est pas signée alors qu'une clé de signature est configurée : mise à jour refusée.",
    SIGNATURE_INVALID: "La signature de la release ne correspond pas à la clé configurée : mise à jour refusée.",
    SIGNATURE_KEY_INVALID: "La clé publique de signature des releases est illisible : mise à jour refusée.",
    ARCHIVE_LINK_MEMBER: "L'archive contient un lien symbolique : mise à jour refusée.",
    ARCHIVE_ABSOLUTE_MEMBER: "L'archive contient un chemin absolu : mise à jour refusée.",
    ARCHIVE_TRAVERSAL_MEMBER: "L'archive contient un chemin remontant (« .. ») : mise à jour refusée.",
    ARCHIVE_UNEXPECTED_ROOT: "L'archive n'a pas la structure attendue : mise à jour refusée.",
    RELEASE_LAYOUT_MISSING: "L'archive ne contient pas une version complète de GuestFlow.",
    RELEASE_VERSION_MISMATCH: "L'archive ne correspond pas à la version annoncée.",
  EMPTY_ARCHIVE: "L'archive téléchargée est vide.",
};

function isKnownStagingCode(code) {
  return Object.prototype.hasOwnProperty.call(STAGING_MESSAGES, code);
}

/**
 * `detail` is the raw error. For an unrecognised failure it is the only thing that says what went
 * wrong, so it goes in the message the operator reads rather than being dropped.
 */
function stagingErrorMessage(code, detail = '') {
  if (STAGING_MESSAGES[code]) return STAGING_MESSAGES[code];
  const trimmed = String(detail).trim().split('\n')[0].slice(0, 300);
  return trimmed
    ? `L'installation de la nouvelle version a échoué : ${trimmed}`
    : "L'installation de la nouvelle version a échoué. Voir le journal de mise à jour.";
}

module.exports = {
  getVersion,
  checkNow,
  getUpdateStatus,
  startUpdate,
  dismissUpdate,
  getUpdates,
  getPluginUpdatesAttention,
  dismissPluginUpdates,
  acknowledgeFailure,
  runVersionCheck,
  initOnBoot,
  // Exposed for tests.
  __test: {
    buildUpdates, buildPluginUpdatesAttention, postponePluginUpdates, buildVersionInfo, buildStatus, healthUrl, stagingErrorMessage, isKnownStagingCode, MANAGED_LABEL,
    CHECK_THROTTLE_MS, REQUIRED_FREE_BYTES, REQUIRED_FREE_MEMORY_BYTES,
  },
};
