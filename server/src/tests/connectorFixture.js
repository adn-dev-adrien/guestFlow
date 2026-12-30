// A throwaway repository shaped like guestflow-wordpress, and the lock entry naming it. Shared by the connector-*.unit.test.js files.
const fs = require('node:fs');
const path = require('node:path');
const { git, write, commit } = require('./pluginLockFixture');

const PHP = (version) => `<?php\n/**\n * Version:           ${version}\n */\ndefine('GF_BOOKING_VERSION', '${version}');\n`;
const README = (version) => `=== GuestFlow Booking ===\nStable tag: ${version}\n\n== Changelog ==\n\n= ${version} =\n* Une ligne.\n`;
const PASSING = "require('node:test')('ok', () => {});\n";

/** Writes the connector's files in `repo` (git-initialised) and returns its commit. */
function connectorRepo(repo, { version = '1.44.0', releaseKey = 'AAAA', extra = {} } = {}) {
  fs.mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  write(repo, 'guestflow-booking/guestflow-booking.php', PHP(version));
  write(repo, 'guestflow-booking/readme.txt', README(version));
  write(repo, 'guestflow-booking/includes/class-gf-updater.php', `<?php\n    private const RELEASE_PUBLIC_KEY = '${releaseKey}';\n`);
  write(repo, 'INSTALL.md', '# Install\n');
  write(repo, 'README.md', 'not laid\n');
  write(repo, 'tests/server/connector.test.js', PASSING);
  write(repo, 'tests/client/notes.md', 'x\n');
  Object.entries(extra).forEach(([file, content]) => write(repo, file, content));
  return commit(repo);
}

const connectorEntry = (commitSha, over = {}) => ({ repo: 'adn-dev-adrien/guestflow-wordpress', version: '1.44.0', commit: commitSha, ...over });

const setConnectorLock = (root, entry, plugins = {}) => write(root, 'scripts/plugins.lock.json',
  `${JSON.stringify({ plugins, ...(entry ? { connectors: { wordpress: entry } } : {}) })}\n`);

const readIn = (root, file) => fs.readFileSync(path.join(root, file), 'utf8');

module.exports = { PHP, README, connectorRepo, connectorEntry, setConnectorLock, readIn };
