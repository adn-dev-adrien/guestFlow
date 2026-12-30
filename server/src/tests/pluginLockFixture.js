// A temporary git repository holding a copy of scripts/ and a fake plugin laid by the real laying command
// (specs/plugins/plugin-repositories.md rule 12b). Shared by the plugin-lock-*.unit.test.js files.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const ID = 'zz-fake';
const DIR = 'server/src/plugins/zz-fake';

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
const write = (root, file, content) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), content);
};
const commit = (root, message = 'c') => { git(root, 'add', '-A'); git(root, 'commit', '-qm', message, '--allow-empty'); return git(root, 'rev-parse', 'HEAD'); };
const setLock = (root, plugins) => write(root, 'scripts/plugins.lock.json', `${JSON.stringify({ plugins })}\n`);

/** `import()` of a script of the repository under test, or of this one. */
const load = (script, root = ROOT) => import(pathToFileURL(path.join(root, 'scripts', script)).href);

/**
 * → { root, lay() }. `files`: committed at the base beside scripts/; `plugin`: the fake plugin's repository content
 * (`server/…`, `client/…`). `lay()` locks it, commits the lock, lays it and returns the entry. Until then the lock is empty.
 */
function lockFixture(t, { files = {}, plugin = {}, copy = [] } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-plugin-lock-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'core');
  const repo = path.join(dir, ID);
  fs.mkdirSync(repo);
  git(repo, 'init', '-q');
  write(repo, 'manifest.json', JSON.stringify({ id: ID, version: '1.0.0', guestflow: '>=1.0.0', sdk: '^1.0.0', changelog: {} }));
  write(repo, 'server/index.js', 'module.exports = {};\n');
  Object.entries(plugin).forEach(([file, content]) => write(repo, file, content));
  const sha = commit(repo);

  fs.mkdirSync(root);
  git(root, 'init', '-q', '-b', 'master');
  fs.cpSync(path.join(ROOT, 'scripts'), path.join(root, 'scripts'), { recursive: true });
  copy.forEach((file) => fs.cpSync(path.join(ROOT, file), path.join(root, file), { recursive: true }));
  write(root, 'client/src/plugins/index.js', '\n');
  write(root, 'server/src/plugins/index.js', '\n');
  Object.entries(files).forEach(([file, content]) => write(root, file, content));
  setLock(root, {});
  commit(root, 'base');
  git(root, 'branch', 'base');

  const entry = { repo: `adn-dev-adrien/guestflow-plugin-${ID}`, version: '1.0.0', commit: sha, sha256: 'a'.repeat(64) };
  const lay = async (over = {}) => {
    setLock(root, { [ID]: { ...entry, ...over } });
    commit(root, 'lock');
    const { fetchPlugins } = await load('fetch-plugins.mjs');
    fetchPlugins({ root, urlOf: () => repo });
    return entry;
  };
  const run = (script, ...args) => spawnSync(process.execPath, [path.join(root, 'scripts', script), ...args], { cwd: root, encoding: 'utf8' });
  return { root, lay, run };
}

module.exports = { lockFixture, load, git, write, commit, setLock, ROOT, ID, DIR };
