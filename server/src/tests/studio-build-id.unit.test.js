// specs/guest-app/guest-app-studio-subject-interface.md rule 23 — the Studio's build id is the plugin's version, so the
// same sources build the same package (specs/plugins/plugins-phase-4-registry.md rule 27).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { skipWithout } = require('../plugins/sdk/testing');

const studio = path.join(__dirname, '..', 'plugins', 'guest-app', 'apps', 'studio');
const skip = skipWithout(['guest-app']);

test('rule 23: the Studio build id never comes from the clock', { skip }, () => {
  const config = fs.readFileSync(path.join(studio, 'vite.config.js'), 'utf8');
  assert.doesNotMatch(config, /Date\.now|new Date|Math\.random/);
});

test('rule 23: the Studio build id defaults to the guest-app manifest version', { skip }, () => {
  const config = fs.readFileSync(path.join(studio, 'vite.config.js'), 'utf8');
  assert.match(config, /process\.env\.STUDIO_BUILD_ID\s*\|\|[\s\S]*?new URL\('\.\.\/\.\.\/manifest\.json', import\.meta\.url\)[\s\S]*?\.version;/);
});
