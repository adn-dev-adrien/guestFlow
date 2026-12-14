/**
 * Staging phase of a self-update (specs/hosting/self-update-and-releases.md §3.D).
 *
 * Everything here runs while the CURRENT version is still serving requests: download, integrity
 * check, extraction, dependency install, native rebuild, smoke test, database backup. Any failure
 * aborts with the running application untouched — which is the whole point of splitting staging from
 * the swap. In particular the `better-sqlite3` ABI check happens here, because that exact failure
 * has already taken production down when it was only discovered after the restart.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { isAllowedDownloadUrl, parseSha256Sums } = require('./releaseClient');
const { isValidVersion } = require('../../../shared/semver');
const { linkPersistentPaths } = require('./releaseLinks');
const { assertSumsSigned, releasePublicKeyFromEnv } = require('./releaseSignature');
const { assertLockfileProvenance } = require('./lockfileProvenance');

const execFileAsync = promisify(execFile);

const MAX_ARCHIVE_BYTES = 200 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const NPM_TIMEOUT_MS = 15 * 60 * 1000;

/**
 * Fetch a URL, following redirects by hand so that EVERY hop is checked against the host allowlist.
 * `redirect: 'follow'` would only let us inspect the final URL, which is one hop too late.
 */
async function fetchAllowed(url, { fetchImpl = fetch, headers = {} } = {}) {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isAllowedDownloadUrl(current)) {
      throw new Error(`FORBIDDEN_HOST:${current}`);
    }
    const res = await fetchImpl(current, { headers, redirect: 'manual' });
    const status = Number(res.status);
    if (status >= 300 && status < 400) {
      const location = typeof res.headers?.get === 'function' ? res.headers.get('location') : null;
      if (!location) throw new Error('REDIRECT_WITHOUT_LOCATION');
      current = new URL(location, current).toString();
      continue;
    }
    if (!res.ok) throw new Error(`HTTP_${status}`);
    return res;
  }
  throw new Error('TOO_MANY_REDIRECTS');
}

/** Download to `destFile`, refusing anything larger than `maxBytes`. Returns the byte count. */
async function downloadToFile({ url, destFile, maxBytes = MAX_ARCHIVE_BYTES, fetchImpl = fetch }) {
  const res = await fetchAllowed(url, { fetchImpl });
  const declared = Number(res.headers?.get?.('content-length') || 0);
  if (declared && declared > maxBytes) throw new Error('ARCHIVE_TOO_LARGE');

  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  let written = 0;
  const counter = new (require('stream').Transform)({
    transform(chunk, _enc, cb) {
      written += chunk.length;
      if (written > maxBytes) {
        cb(new Error('ARCHIVE_TOO_LARGE'));
        return;
      }
      cb(null, chunk);
    },
  });

  try {
    await pipeline(Readable.fromWeb(res.body), counter, fs.createWriteStream(destFile));
  } catch (err) {
    fs.rmSync(destFile, { force: true });
    throw err;
  }
  return written;
}

/** Fetch a small text asset (the checksums file) with the same host rules. */
async function fetchText({ url, fetchImpl = fetch }) {
  const res = await fetchAllowed(url, { fetchImpl });
  return res.text();
}

/** Fetch a small asset as raw bytes (what a signature is checked against). */
async function fetchBuffer({ url, fetchImpl = fetch }) {
  const res = await fetchAllowed(url, { fetchImpl });
  return Buffer.from(await res.arrayBuffer());
}

async function sha256File(file) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

/**
 * Every member path must sit under `<expectedRoot>/`: absolute paths and `..` traversal are refused
 * outright. `listing` is the output of `tar -tzf` — one name per line, identical on GNU tar and
 * bsdtar, which is why the paths are read from there and not from the verbose listing.
 */
function assertMemberPaths(listing, expectedRoot) {
  const names = String(listing).split('\n').map((l) => l.trim()).filter(Boolean);
  if (names.length === 0) throw new Error('EMPTY_ARCHIVE');
  for (const name of names) {
    if (name.startsWith('/') || name.startsWith('~')) throw new Error(`ARCHIVE_ABSOLUTE_MEMBER:${name}`);
    if (name.split('/').includes('..')) throw new Error(`ARCHIVE_TRAVERSAL_MEMBER:${name}`);
    if (name.split('/').includes('node_modules')) throw new Error(`ARCHIVE_NODE_MODULES_MEMBER:${name}`);
    const normalised = name.replace(/\/+$/, '');
    if (normalised !== expectedRoot && !name.startsWith(`${expectedRoot}/`)) {
      throw new Error(`ARCHIVE_UNEXPECTED_ROOT:${name}`);
    }
  }
  return true;
}

/**
 * No symlink and no hardlink may enter the release tree — a link is how an archive reaches outside
 * the directory it was extracted into. `listing` is the output of `tar -tvzf`, whose columns differ
 * between GNU tar and bsdtar; only the first character (the entry type) is read here, and that one
 * is the same everywhere.
 */
function assertNoLinkMembers(listing) {
  for (const line of String(listing).split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const type = trimmed[0];
    if (type === 'l' || type === 'h') throw new Error(`ARCHIVE_LINK_MEMBER:${trimmed}`);
  }
  return true;
}

/** Both member checks, in one call. Pure, so the whole rule set is unit-testable. */
function assertArchiveMembers({ names, verbose, expectedRoot }) {
  assertNoLinkMembers(verbose);
  return assertMemberPaths(names, expectedRoot);
}

/** List, validate, then extract — in that order, always. */
async function extractArchive({ archiveFile, destDir, expectedRoot }) {
  const options = { maxBuffer: 32 * 1024 * 1024 };
  const [{ stdout: names }, { stdout: verbose }] = await Promise.all([
    execFileAsync('tar', ['-tzf', archiveFile], options),
    execFileAsync('tar', ['-tvzf', archiveFile], options),
  ]);
  assertArchiveMembers({ names, verbose, expectedRoot });
  fs.mkdirSync(destDir, { recursive: true });
  await execFileAsync('tar', ['-xzf', archiveFile, '-C', destDir, '--strip-components=1', '--no-same-owner'], options);
}

/** The extracted tree must actually look like a GuestFlow release of the expected version. */
function assertReleaseLayout(releaseDir, expectedVersion) {
  const required = [
    path.join(releaseDir, 'package.json'),
    path.join(releaseDir, 'server', 'src', 'index.js'),
    path.join(releaseDir, 'server', 'package.json'),
    path.join(releaseDir, 'client', 'build', 'index.html'),
  ];
  for (const file of required) {
    if (!fs.existsSync(file)) throw new Error(`RELEASE_LAYOUT_MISSING:${path.relative(releaseDir, file)}`);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(releaseDir, 'package.json'), 'utf8'));
  if (pkg.version !== expectedVersion) {
    throw new Error(`RELEASE_VERSION_MISMATCH:${pkg.version}`);
  }
  return true;
}

// Not secrets: how to reach the registry from behind a proxy.
const PASS_THROUGH_ENV = ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS'];

/**
 * The environment of every npm / node child of an install: nothing of the parent's but PATH and the
 * proxy settings, so no secret (`CP_*`, `GUESTFLOW_*`, session or encryption keys) reaches a lifecycle
 * script of the release. The npm cache is `cacheDir`, outside the release, so updates stay warm.
 */
function installEnv(homeDir, cacheDir) {
  const env = {
    PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
    HOME: homeDir,
    npm_config_cache: cacheDir,
    npm_config_update_notifier: 'false',
    npm_config_fund: 'false',
    npm_config_audit: 'false',
  };
  for (const name of PASS_THROUGH_ENV) if (process.env[name]) env[name] = process.env[name];
  return env;
}

const NPM_CACHE_MAX_BYTES = 300 * 1024 * 1024;

function directoryBytes(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    total += entry.isDirectory() ? directoryBytes(full) : fs.lstatSync(full).size;
  }
  return total;
}

/** The npm cache only makes updates faster: past `maxBytes` it is emptied rather than left to grow forever. */
function pruneNpmCache(cacheDir, maxBytes = NPM_CACHE_MAX_BYTES) {
  if (!fs.existsSync(cacheDir) || directoryBytes(cacheDir) <= maxBytes) return false;
  fs.rmSync(cacheDir, { recursive: true, force: true });
  return true;
}

/**
 * Install production dependencies and make sure the native module actually loads.
 *
 * Guarantees (rule 40), and their limit. Before anything runs, the lockfile must resolve every package
 * from the public npm registry with an integrity hash (`assertLockfileProvenance`): no git, file, link
 * or http dependency and no alias, so no `prepare` script and no look-alike `sharp`; a release
 * declaring `workspaces` is refused, and `--workspaces=false` keeps npm on the checked lockfile. Then `npm ci --omit=dev
 * --ignore-scripts` runs with a minimal environment (`installEnv`). Packages from the registry can
 * still ship install scripts of their own, but none runs: scripts are skipped, and `better-sqlite3`
 * (N-API prebuilds) and `sharp` (prebuilt optional packages) need none. What this does NOT do: the
 * install still runs as the installer's own user, so it is not a sandbox against a compromised
 * registry package's *code at load time*, only against install-time execution.
 */
async function installDependencies({ releaseDir, execFileImpl = execFileAsync }) {
  const serverDir = path.join(releaseDir, 'server');
  assertLockfileProvenance(serverDir);
  const homeDir = path.join(releaseDir, '.install-home');
  const cacheDir = path.join(path.dirname(releaseDir), '.npm-cache');
  fs.rmSync(homeDir, { recursive: true, force: true });
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
  const options = { cwd: serverDir, timeout: NPM_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024, env: installEnv(homeDir, cacheDir) };
  try {
    await execFileImpl('npm', ['ci', '--omit=dev', '--ignore-scripts', '--workspaces=false'], options);
    await execFileImpl(process.execPath, ['-e', 'require(process.argv[1])', path.join(serverDir, 'node_modules', 'better-sqlite3')], options);
  } finally {
    fs.rmSync(homeDir, { recursive: true, force: true });
    try {
      pruneNpmCache(cacheDir);
    } catch (err) {
      console.warn(`[update] npm cache not pruned: ${err.message}`);
    }
  }
}

/**
 * The full staging sequence. `onPhase(phase)` is called before each step so the caller can publish
 * progress. `log(line)` receives one line per step with its result (download, SHA-256, signature,
 * extraction, dependencies), so the update log says what was done and not only what failed
 * (specs/hosting/self-update-and-releases.md rule 55). Returns the promoted release directory.
 */
async function stageRelease({
  release,
  paths,
  onPhase = () => {},
  log = () => {},
  fetchImpl = fetch,
  installImpl = installDependencies,
  releasePublicKey = releasePublicKeyFromEnv(),
}) {
  if (!isValidVersion(release.version)) throw new Error('INVALID_VERSION');
  const { version } = release;
  const expectedRoot = `guestflow-${version}`;
  const tmpArchive = path.join(paths.tmpDir, `${expectedRoot}.tar.gz`);
  const partialDir = path.join(paths.releasesDir, `${version}.partial`);
  const finalDir = path.join(paths.releasesDir, version);
  const note = (line) => { try { log(line); } catch { /* a log that cannot be written never stops an update */ } };
  let step = 'préparation';

  fs.rmSync(partialDir, { recursive: true, force: true });
  fs.mkdirSync(paths.tmpDir, { recursive: true });
  fs.mkdirSync(paths.releasesDir, { recursive: true });

  try {
    step = 'téléchargement';
    onPhase('downloading');
    const bytes = await downloadToFile({ url: release.archive.url, destFile: tmpArchive, fetchImpl });
    note(`téléchargement : OK, ${release.archive.name}, ${bytes} octets`);

    onPhase('verifying');
    step = 'signature';
    const sumsBytes = await fetchBuffer({ url: release.checksums.url, fetchImpl });
    const signed = await assertSumsSigned({
      sums: sumsBytes,
      signature: release.checksumsSignature,
      publicKey: releasePublicKey,
      fetchSignature: (asset) => fetchText({ url: asset.url, fetchImpl }),
    });
    note(signed ? 'signature : OK, SHA256SUMS signé par la clé configurée' : 'signature : non vérifiée, aucune clé de signature configurée');
    step = 'SHA-256';
    const sums = parseSha256Sums(sumsBytes.toString('utf8'));
    const expected = sums[release.archive.name];
    if (!expected) throw new Error('CHECKSUM_MISSING');
    const actual = await sha256File(tmpArchive);
    if (actual !== expected) throw new Error('CHECKSUM_MISMATCH');
    note(`SHA-256 : OK, ${actual}`);

    step = 'extraction';
    onPhase('extracting');
    await extractArchive({ archiveFile: tmpArchive, destDir: partialDir, expectedRoot });
    assertReleaseLayout(partialDir, version);
    note(`extraction : OK, structure de la version ${version} vérifiée`);

    // An archive carries code only. Point the new tree at the secrets, uploads and certificates
    // that must survive the swap — before it can ever be booted without them.
    linkPersistentPaths({ releaseDir: partialDir, paths });

    step = 'dépendances (npm ci)';
    onPhase('installing');
    await installImpl({ releaseDir: partialDir });
    note('dépendances (npm ci) : OK');

    // Promote only once everything above succeeded: `releases/<version>` existing means "usable".
    step = 'mise en place';
    fs.rmSync(finalDir, { recursive: true, force: true });
    fs.renameSync(partialDir, finalDir);
    note(`mise en place : OK, releases/${version}`);
    return finalDir;
  } catch (err) {
    note(`${step} : ÉCHEC`);
    fs.rmSync(partialDir, { recursive: true, force: true });
    throw err;
  } finally {
    fs.rmSync(tmpArchive, { force: true });
  }
}

/** Keep the `keep` most recent release directories (plus whatever `current` points at). */
function pruneReleases({ releasesDir, keep = 3, protectDirs = [] }) {
  let entries;
  try {
    entries = fs.readdirSync(releasesDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && isValidVersion(e.name))
      .map((e) => e.name);
  } catch {
    return [];
  }
  const { compareVersions } = require('../../../shared/semver');
  const ordered = entries.sort((a, b) => compareVersions(b, a));
  const protectedSet = new Set(protectDirs.map((d) => path.basename(d)));
  const deleted = [];
  for (const name of ordered.slice(keep)) {
    if (protectedSet.has(name)) continue;
    try {
      fs.rmSync(path.join(releasesDir, name), { recursive: true, force: true });
      deleted.push(name);
    } catch {
      // Disk hygiene must never fail an update.
    }
  }
  return deleted;
}

module.exports = {
  MAX_ARCHIVE_BYTES,
  fetchAllowed,
  downloadToFile,
  fetchText,
  fetchBuffer,
  sha256File,
  assertArchiveMembers,
  assertMemberPaths,
  assertNoLinkMembers,
  extractArchive,
  assertReleaseLayout,
  linkPersistentPaths,
  installDependencies,
  stageRelease,
  pruneReleases,
  pruneNpmCache,
};
