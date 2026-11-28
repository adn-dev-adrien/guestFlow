const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// specs/hosting/self-update-and-releases.md rule 58 — a lockfile's root version follows its package.json.

const ROOT = path.join(__dirname, '..', '..', '..');
const read = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));

for (const dir of ['.', 'server', 'client']) {
  test(`rule 58: ${dir === '.' ? 'the root' : dir} package-lock.json carries the version of its package.json, twice`, () => {
    const { version } = read(path.join(dir, 'package.json'));
    const lock = read(path.join(dir, 'package-lock.json'));
    assert.equal(lock.version, version);
    assert.equal(lock.packages[''].version, version);
  });
}

test('rule 58: the release skill bumps the lockfile roots with the package.json files and stages them', () => {
  const skill = fs.readFileSync(path.join(ROOT, '.claude', 'skills', 'guestflow-release', 'SKILL.md'), 'utf8');
  assert.match(skill, /npm version X\.Y\.Z --no-git-tag-version/);
  assert.match(skill, /git add package\.json server\/package\.json client\/package\.json package-lock\.json server\/package-lock\.json client\/package-lock\.json/);
});
