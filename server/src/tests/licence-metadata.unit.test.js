// Loop r1 R27 / R34 (2026-11-28; CLAUDE.md « no AGPL/GPL header in a proprietary file », LICENSE §1 and §6) — the licence the repository states is the one its files carry:
// the WordPress connector (GPLv2 or later, LICENSE §6) says so in its own header, every package manifest is UNLICENSED and the server one is private,
// the guest app's two OFL fonts ship their licence, and LICENSE §1 names the switch by version, as README does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { skipWithout } = require('../plugins/sdk/testing');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const WP = 'integrations/wordpress/guestflow-booking';

test('R27 — the WordPress plugin header and readme state GPLv2 or later with its address', () => {
  const header = read(`${WP}/guestflow-booking.php`).split('*/')[0];
  assert.match(header, /^ \* License:\s+GPLv2 or later$/m);
  assert.match(header, /^ \* License URI:\s+https:\/\/www\.gnu\.org\/licenses\/gpl-2\.0\.html$/m);
  const readme = read(`${WP}/readme.txt`);
  assert.match(readme, /^License: GPLv2 or later$/m);
  assert.match(readme, /^License URI: https:\/\/www\.gnu\.org\/licenses\/gpl-2\.0\.html$/m);
});

test('R27 — every tracked package.json is UNLICENSED and private, so nothing of the repository can be published to a registry', () => {
  const manifests = [];
  const walk = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).forEach((entry) => {
    if (['node_modules', '.git', 'dist', 'build', 'coverage', 'worktrees'].includes(entry.name)) return;
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(rel);
    else if (entry.name === 'package.json') manifests.push(rel);
  });
  walk('.');
  assert.ok(manifests.includes('server/package.json') && manifests.includes('package.json'), manifests.join(', '));
  manifests.forEach((file) => {
    const manifest = JSON.parse(read(file));
    assert.equal(manifest.license, 'UNLICENSED', file);
    assert.equal(manifest.private, true, file);
  });
});

test('R27 — the guest app ships the OFL text of Karla and of Marcellus beside the fonts', { skip: skipWithout(['guest-app']) }, () => {
  const dir = 'server/src/plugins/guest-app/apps/guest/public/fonts';
  [['Karla-OFL.txt', 'Karla'], ['Marcellus-OFL.txt', 'Marcellus']].forEach(([file, name]) => {
    const text = read(`${dir}/${file}`);
    assert.match(text, new RegExp(`^Copyright .*${name}`, 'm'), file);
    assert.match(text, /SIL OPEN FONT LICENSE Version 1\.1/, file);
  });
});

test('R34 — LICENSE §1 names the boundary by version (4.6.0 on, 4.5.0 and before AGPL v3), the same as README', () => {
  const scope = read('LICENSE').split(/\n2\. /)[0].replace(/\s+/g, ' ');
  assert.match(scope, /from version 4\.6\.0 onwards/);
  assert.match(scope, /Versions up to and including 4\.5\.0/);
  assert.match(scope, /GNU Affero General Public License v3/);
  assert.doesNotMatch(scope, /published after 2026-11-26/, 'three releases were tagged that day: the date alone decides nothing');
  const readme = read('README.md').replace(/\s+/g, ' ');
  assert.match(readme, /applies from v4\.6\.0; versions up to and including v4\.5\.0 were released under the AGPL v3/);
});
